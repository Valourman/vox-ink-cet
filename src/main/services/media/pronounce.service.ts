import { createHash } from 'node:crypto'
import {
  existsSync,
  readdirSync,
  statSync,
  unlinkSync
} from 'node:fs'
import { mkdir, open, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { buildAudioUrl } from '../../../shared/audio-url'
import { swallow } from '../../../shared/swallow'
import type {
  PronounceAccent,
  PronounceCacheStats,
  PronounceKind,
  PronounceResolveResult,
  PronounceSentenceProvider
} from '../../../shared/types/domain'
import { getPronunciationCacheDir } from '../../utils/paths'
import {
  buildSentenceProviderOrder,
  buildWordProviderOrder,
  DEFAULT_EDGE_VOICE_UK,
  DEFAULT_EDGE_VOICE_US,
  hasValidAudioHeader,
  isValidAudioBuffer,
  MAX_AUDIO_BYTES,
  MIN_AUDIO_BYTES,
  resetTtsCircuits,
  synthesizeViaWaterfall
} from './tts-providers'

const MAX_TEXT_LENGTH = 500
const MAX_CACHE_FILES = 5000
const MAX_CACHE_BYTES = 180 * 1024 * 1024
const PRUNE_RATIO = 0.1
const PREFETCH_MAX_ITEMS = 6
const PREFETCH_CONCURRENCY = 2
const NEGATIVE_CACHE_TTL_MS = 60 * 1000
const NEGATIVE_CACHE_MAX = 400
const HEADER_PEEK_BYTES = 16

export interface ResolvePronounceOptions {
  kind?: PronounceKind
  provider?: PronounceSentenceProvider
  voice?: string
}

const inFlight = new Map<string, Promise<PronounceResolveResult>>()
const negativeCache = new Map<string, number>()
let isPruning = false

/**
 * 规范化待发音文本：压缩空白、首尾去空、剥除控制字符，上限 500 字符。
 */
export function normalizePronounceText(raw: string): string {
  if (typeof raw !== 'string') return ''
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  let cleaned = ''
  for (let i = 0; i < collapsed.length; i += 1) {
    const code = collapsed.charCodeAt(i)
    if (code >= 32 && code !== 127) {
      cleaned += collapsed[i]
    }
  }
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_LENGTH)
}

export { isValidAudioBuffer }

function sanitizeScopeSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
  return cleaned || 'default'
}

function resolveCacheScope(
  kind: PronounceKind,
  accent: PronounceAccent,
  provider: PronounceSentenceProvider,
  voice?: string
): string {
  if (kind === 'word') return 'default'
  if (provider === 'edge') {
    const targetVoice = voice?.trim() || (accent === 'uk' ? DEFAULT_EDGE_VOICE_UK : DEFAULT_EDGE_VOICE_US)
    return `edge_${sanitizeScopeSegment(targetVoice)}`
  }
  if (provider === 'ai') {
    const targetVoice = voice?.trim() || (accent === 'uk' ? 'fable' : 'alloy')
    return `ai_${sanitizeScopeSegment(targetVoice)}`
  }
  return sanitizeScopeSegment(provider)
}

function getCacheKey(
  normalized: string,
  accent: PronounceAccent,
  kind: PronounceKind,
  scope: string
): string {
  return `v2:${kind}:${accent}:${scope}:${normalized.toLowerCase()}`
}

function getV2CacheFilePath(
  normalized: string,
  accent: PronounceAccent,
  kind: PronounceKind,
  scope: string
): string {
  const hash = createHash('sha256')
    .update(getCacheKey(normalized, accent, kind, scope))
    .digest('hex')
    .slice(0, 32)
  return join(getPronunciationCacheDir(), 'v2', kind, accent, scope, `${hash}.mp3`)
}

/**
 * 兼容旧版单词有道真人缓存路径（仅 word 复用，sentence 严格隔离以杜绝旧有道脏例句缓存）。
 */
function getLegacyWordCacheFilePath(normalized: string, accent: PronounceAccent): string {
  const hash = createHash('sha256')
    .update(`${accent}:${normalized.toLowerCase()}`)
    .digest('hex')
    .slice(0, 32)
  return join(getPronunciationCacheDir(), accent, `${hash}.mp3`)
}

/**
 * 异步轻量校验缓存文件：仅 stat + 读取前 16 字节检查音频魔数，不阻塞主进程事件循环。
 */
async function isCacheFileValidAsync(filePath: string): Promise<boolean> {
  let fh: Awaited<ReturnType<typeof open>> | null = null
  try {
    const st = await stat(filePath)
    if (!st.isFile() || st.size < MIN_AUDIO_BYTES || st.size > MAX_AUDIO_BYTES) {
      return false
    }
    fh = await open(filePath, 'r')
    const head = Buffer.alloc(HEADER_PEEK_BYTES)
    const { bytesRead } = await fh.read(head, 0, HEADER_PEEK_BYTES, 0)
    if (bytesRead < 4) return false
    return hasValidAudioHeader(head.subarray(0, bytesRead))
  } catch {
    return false
  } finally {
    if (fh) {
      await fh.close().catch(swallow('pronounce.closeHandle'))
    }
  }
}

function isCacheTargetFile(name: string): boolean {
  return name.endsWith('.mp3') || name.endsWith('.tmp')
}

async function collectCacheFilesAsync(
  rootDir: string,
  onlyMp3: boolean
): Promise<Array<{ path: string; size: number; mtimeMs: number }>> {
  const results: Array<{ path: string; size: number; mtimeMs: number }> = []
  if (!existsSync(rootDir)) return results

  const stack: string[] = [rootDir]
  while (stack.length > 0) {
    const current = stack.pop()!
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
      } else if (entry.isFile()) {
        const matched = onlyMp3 ? entry.name.endsWith('.mp3') : isCacheTargetFile(entry.name)
        if (!matched) continue
        try {
          const st = await stat(fullPath)
          if (st.isFile()) {
            results.push({ path: fullPath, size: st.size, mtimeMs: st.mtimeMs })
          }
        } catch {
          // 忽略并发删除导致的 stat 异常
        }
      }
    }
  }
  return results
}

function collectCacheFilesSync(rootDir: string): Array<{ path: string; size: number }> {
  const results: Array<{ path: string; size: number }> = []
  if (!existsSync(rootDir)) return results

  const stack: string[] = [rootDir]
  while (stack.length > 0) {
    const current = stack.pop()!
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
      } else if (entry.isFile() && isCacheTargetFile(entry.name)) {
        try {
          const st = statSync(fullPath)
          if (st.isFile()) {
            results.push({ path: fullPath, size: st.size })
          }
        } catch {
          // 忽略并发变动
        }
      }
    }
  }
  return results
}

async function pruneCacheIfNeeded(): Promise<void> {
  if (isPruning) return
  isPruning = true
  try {
    const cacheDir = getPronunciationCacheDir()
    const entries = await collectCacheFilesAsync(cacheDir, true)
    const totalBytes = entries.reduce((sum, item) => sum + item.size, 0)

    if (entries.length <= MAX_CACHE_FILES && totalBytes <= MAX_CACHE_BYTES) {
      return
    }

    entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
    const minDeleteCount = Math.max(1, Math.ceil(entries.length * PRUNE_RATIO))
    let remainingCount = entries.length
    let remainingBytes = totalBytes

    for (let i = 0; i < entries.length; i += 1) {
      const mustDeleteByRatio = i < minDeleteCount
      const stillOverLimit =
        remainingCount > MAX_CACHE_FILES || remainingBytes > MAX_CACHE_BYTES
      if (!mustDeleteByRatio && !stillOverLimit) break

      const target = entries[i]!
      try {
        await unlink(target.path)
        remainingCount -= 1
        remainingBytes -= target.size
      } catch {
        // 忽略删除失败
      }
    }
  } catch {
    // 配额清理失败不影响正常发音
  } finally {
    isPruning = false
  }
}

function schedulePrune(): void {
  setTimeout(() => {
    void pruneCacheIfNeeded()
  }, 0)
}

function isNegativelyCached(key: string): boolean {
  const expireAt = negativeCache.get(key)
  if (!expireAt) return false
  if (Date.now() < expireAt) return true
  negativeCache.delete(key)
  return false
}

function markNegativeCache(key: string): void {
  if (negativeCache.size >= NEGATIVE_CACHE_MAX) {
    const oldest = negativeCache.keys().next().value
    if (oldest !== undefined) negativeCache.delete(oldest)
  }
  negativeCache.set(key, Date.now() + NEGATIVE_CACHE_TTL_MS)
}

async function synthesizeAndCache(
  normalized: string,
  accent: PronounceAccent,
  kind: PronounceKind,
  provider: PronounceSentenceProvider,
  voice: string | undefined,
  filePath: string,
  cacheKey: string
): Promise<PronounceResolveResult> {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`

  try {
    const order =
      kind === 'sentence'
        ? buildSentenceProviderOrder(provider)
        : buildWordProviderOrder(provider)
    const allowProbeFirst = kind === 'sentence' && provider !== 'auto'

    const synthesized = await synthesizeViaWaterfall(
      order,
      { text: normalized, accent, voice },
      allowProbeFirst
    )

    if (!synthesized) {
      markNegativeCache(cacheKey)
      return { audioUrl: null, cached: false, source: 'unavailable' }
    }

    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(tmpPath, synthesized.buffer)
    await rename(tmpPath, filePath)
    negativeCache.delete(cacheKey)
    schedulePrune()

    return {
      audioUrl: buildAudioUrl(filePath),
      cached: false,
      source: synthesized.source,
      provider: synthesized.provider
    }
  } catch {
    await unlink(tmpPath).catch(swallow('pronounce.unlinkTmp'))
    markNegativeCache(cacheKey)
    return { audioUrl: null, cached: false, source: 'unavailable' }
  }
}

/**
 * 解析单词或例句发音音频 URL：
 * - 单词优先命中本地缓存（含兼容旧版真人词典缓存），未命中走有道真人词典 + 多源自然 TTS 兜底；
 * - 例句使用独立 `v2/sentence/` 命名空间，走多源自然 TTS 瀑布流（含熔断冷却与系统代理适配）；
 * - 任何异常或超时均静默返回 `source: 'unavailable'`，由前端优雅降级。
 */
export async function resolvePronunciation(
  text: string,
  accent: PronounceAccent,
  options: ResolvePronounceOptions = {}
): Promise<PronounceResolveResult> {
  try {
    const normalized = normalizePronounceText(text)
    if (!normalized) {
      return { audioUrl: null, cached: false, source: 'unavailable' }
    }

    const kind: PronounceKind = options.kind ?? 'word'
    const provider: PronounceSentenceProvider = options.provider ?? 'auto'
    const scope = resolveCacheScope(kind, accent, provider, options.voice)
    const filePath = getV2CacheFilePath(normalized, accent, kind, scope)

    if (await isCacheFileValidAsync(filePath)) {
      return {
        audioUrl: buildAudioUrl(filePath),
        cached: true,
        source: 'cache',
        provider: scope
      }
    }

    // 清理损坏的 v2 缓存文件
    if (existsSync(filePath)) {
      await unlink(filePath).catch(swallow('pronounce.unlinkCache'))
    }

    // 单词向后兼容复用旧版有道真人缓存，避免重复拉取
    if (kind === 'word') {
      const legacyPath = getLegacyWordCacheFilePath(normalized, accent)
      if (await isCacheFileValidAsync(legacyPath)) {
        return {
          audioUrl: buildAudioUrl(legacyPath),
          cached: true,
          source: 'cache',
          provider: 'youdao-dict'
        }
      }
    }

    const key = getCacheKey(normalized, accent, kind, scope)
    if (isNegativelyCached(key)) {
      return { audioUrl: null, cached: false, source: 'unavailable' }
    }

    const pending = inFlight.get(key)
    if (pending) {
      return await pending
    }

    const promise = synthesizeAndCache(
      normalized,
      accent,
      kind,
      provider,
      options.voice,
      filePath,
      key
    ).finally(() => {
      inFlight.delete(key)
    })
    inFlight.set(key, promise)
    return await promise
  } catch {
    return { audioUrl: null, cached: false, source: 'unavailable' }
  }
}

/**
 * 静默后台预取发音（去重最多前 6 条，并发度 2，支持单词与例句）。
 */
export async function prefetchPronunciations(
  texts: string[],
  accent: PronounceAccent,
  options: ResolvePronounceOptions = {}
): Promise<void> {
  try {
    const unique: string[] = []
    const seen = new Set<string>()
    for (const raw of texts) {
      const normalized = normalizePronounceText(raw)
      if (!normalized) continue
      const key = normalized.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      unique.push(normalized)
      if (unique.length >= PREFETCH_MAX_ITEMS) break
    }

    if (unique.length === 0) return

    let cursor = 0
    const workerCount = Math.min(PREFETCH_CONCURRENCY, unique.length)
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < unique.length) {
        const currentIndex = cursor
        cursor += 1
        const item = unique[currentIndex]
        if (!item) continue
        await resolvePronunciation(item, accent, options)
      }
    })
    await Promise.all(workers)
  } catch {
    // 预取静默失败
  }
}

/**
 * 统计 `pronounce-cache/` 下全部 `.mp3` 与 `.tmp` 发音缓存文件数量与总字节数（含旧版与 v2 目录）。
 */
export function getPronounceCacheStats(): PronounceCacheStats {
  const cacheDir = getPronunciationCacheDir()
  const files = collectCacheFilesSync(cacheDir)
  let byteSize = 0
  for (const f of files) {
    byteSize += f.size
  }
  return { count: files.length, byteSize, cacheDir }
}

/**
 * 清理 `pronounce-cache/` 下全部发音缓存文件，并重置负缓存与上游熔断状态。
 */
export function clearPronounceCache(): { cleared: number } {
  const cacheDir = getPronunciationCacheDir()
  const files = collectCacheFilesSync(cacheDir)
  let cleared = 0

  for (const f of files) {
    try {
      unlinkSync(f.path)
      cleared += 1
    } catch {
      // 忽略清理异常
    }
  }

  negativeCache.clear()
  resetTtsCircuits()
  return { cleared }
}

export const pronounceService = {
  normalizePronounceText,
  isValidAudioBuffer,
  resolvePronunciation,
  prefetchPronunciations,
  getPronounceCacheStats,
  clearPronounceCache
}
