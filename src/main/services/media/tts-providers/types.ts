import type { PronounceAccent, PronounceResolveSource } from '../../../../shared/types/domain'

export type TtsProviderId =
  | 'youdao-dict'
  | 'google-tts'
  | 'edge-neural'
  | 'baidu-tts'
  | 'openai-tts'

export interface TtsSynthesizeRequest {
  text: string
  accent: PronounceAccent
  voice?: string
  timeoutMs?: number
}

export interface TtsSynthesizeResult {
  buffer: Buffer
  source: Exclude<PronounceResolveSource, 'cache' | 'unavailable'>
  provider: TtsProviderId
  voiceTag: string
}

export interface EdgeNeuralVoicePreset {
  id: string
  label: string
  accent: PronounceAccent
}

export const EDGE_NEURAL_VOICES: readonly EdgeNeuralVoicePreset[] = [
  { id: 'en-US-AriaNeural', label: 'Aria（美式女声·自然）', accent: 'us' },
  { id: 'en-US-AndrewNeural', label: 'Andrew（美式男声·播音）', accent: 'us' },
  { id: 'en-US-JennyNeural', label: 'Jenny（美式女声·亲和）', accent: 'us' },
  { id: 'en-US-GuyNeural', label: 'Guy（美式男声·新闻）', accent: 'us' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia（英式女声·自然）', accent: 'uk' },
  { id: 'en-GB-RyanNeural', label: 'Ryan（英式男声·清晰）', accent: 'uk' },
  { id: 'en-GB-LibbyNeural', label: 'Libby（英式女声·柔和）', accent: 'uk' }
] as const

export const DEFAULT_EDGE_VOICE_US = 'en-US-AriaNeural'
export const DEFAULT_EDGE_VOICE_UK = 'en-GB-SoniaNeural'

export const MIN_AUDIO_BYTES = 512
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024

export const DEFAULT_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

/**
 * 校验音频缓冲区头部魔数与体积范围，拦截 HTML/JSON 错误页与截断文件。
 */
export function isValidAudioBuffer(buf: Buffer): boolean {
  if (!Buffer.isBuffer(buf)) return false
  if (buf.length < MIN_AUDIO_BYTES || buf.length > MAX_AUDIO_BYTES) return false
  return hasValidAudioHeader(buf)
}

/**
 * 仅依据头部字节（至少 8 字节）快速校验音频格式魔数，供磁盘缓存轻量检查复用。
 */
export function hasValidAudioHeader(head: Buffer): boolean {
  if (!Buffer.isBuffer(head) || head.length < 4) return false

  const headPreview = head.subarray(0, Math.min(head.length, 16)).toString('utf8').trimStart()
  if (headPreview.startsWith('<') || headPreview.startsWith('{')) {
    return false
  }

  // ID3 标签（MP3）
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) return true
  // MP3 帧同步头（11 位全 1）
  if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return true
  // OggS
  if (head[0] === 0x4f && head[1] === 0x67 && head[2] === 0x67 && head[3] === 0x53) return true
  // RIFF (WAV)
  if (head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46) return true
  // MP4 / M4A ftyp box
  if (
    head.length >= 8 &&
    head[4] === 0x66 &&
    head[5] === 0x74 &&
    head[6] === 0x79 &&
    head[7] === 0x70
  ) {
    return true
  }

  return false
}

/**
 * 剥除 MP3 开头的 ID3v2 标签，用于多段分片 MP3 无缝拼接。
 */
export function stripMp3Id3v2(buf: Buffer): Buffer {
  if (buf.length >= 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    // ID3v2 synchsafe 整数大小（不含 10 字节头）
    const tagSize =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f)
    const offset = 10 + tagSize
    if (offset < buf.length) {
      return buf.subarray(offset)
    }
  }
  return buf
}

/**
 * 将长英文例句按标点或词边界切分为不超过 maxLen 的自然分片，避免截断单词。
 */
export function splitTextIntoChunks(text: string, maxLen: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  if (clean.length <= maxLen) return [clean]

  const chunks: string[] = []
  let remaining = clean

  while (remaining.length > maxLen) {
    const windowStr = remaining.slice(0, maxLen)
    let cutIdx = -1

    // 1. 优先在句末标点后切分
    for (let i = windowStr.length - 1; i >= Math.floor(maxLen * 0.4); i -= 1) {
      const ch = windowStr[i]
      if (ch === '.' || ch === '!' || ch === '?') {
        cutIdx = i + 1
        break
      }
    }

    // 2. 其次在逗号/分号/冒号后切分
    if (cutIdx < 0) {
      for (let i = windowStr.length - 1; i >= Math.floor(maxLen * 0.35); i -= 1) {
        const ch = windowStr[i]
        if (ch === ',' || ch === ';' || ch === ':') {
          cutIdx = i + 1
          break
        }
      }
    }

    // 3. 退回词间空格
    if (cutIdx < 0) {
      const spaceIdx = windowStr.lastIndexOf(' ')
      if (spaceIdx > 0) {
        cutIdx = spaceIdx
      }
    }

    // 4. 极端无空格长串硬切
    if (cutIdx <= 0) {
      cutIdx = maxLen
    }

    const piece = remaining.slice(0, cutIdx).trim()
    if (piece) chunks.push(piece)
    remaining = remaining.slice(cutIdx).trim()
  }

  if (remaining) {
    chunks.push(remaining)
  }
  return chunks
}

interface ElectronNetLike {
  fetch?: (input: string, init?: RequestInit) => Promise<Response>
}

interface ElectronSessionLike {
  defaultSession?: {
    resolveProxy?: (url: string) => Promise<string>
  }
}

interface ElectronModuleLike {
  app?: { isReady?: () => boolean }
  net?: ElectronNetLike
  session?: ElectronSessionLike
}

function loadElectronModule(): ElectronModuleLike | null {
  try {
    // 运行时惰性加载，保证非 Electron 环境（如脚本/单测）无缝回退
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('electron') as ElectronModuleLike
    return mod ?? null
  } catch {
    return null
  }
}

/**
 * 在 Electron 主进程优先使用 `electron.net.fetch(...)`（保留对象 `this` 绑定并自动感知系统代理），
 * 非 Electron 环境优雅降级至 Node 全局 `fetch`。
 * 注意：将发起请求与读取完整响应体（`res.arrayBuffer()`）纳入同一 `AbortController` 超时作用域，
 * 防止响应头返回后响应体卡死导致 `inFlight` 永久挂起。
 */
export async function fetchAudioBufferWithProxy(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<Buffer | null> {
  const { timeoutMs = 3500, signal: outerSignal, ...init } = options
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`))
  }, timeoutMs)

  const onOuterAbort = (): void => {
    controller.abort(outerSignal?.reason)
  }
  if (outerSignal) {
    if (outerSignal.aborted) {
      clearTimeout(timer)
      controller.abort(outerSignal.reason)
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true })
    }
  }

  try {
    const electron = loadElectronModule()
    const requestInit: RequestInit = {
      ...init,
      signal: controller.signal
    }
    const res =
      electron?.net?.fetch && electron?.app?.isReady?.()
        ? await electron.net.fetch(url, requestInit)
        : await globalThis.fetch(url, requestInit)

    if (!res.ok) {
      try {
        await res.body?.cancel()
      } catch {
        // ignore cancel error
      }
      return null
    }

    const buf = Buffer.from(await res.arrayBuffer())
    return isValidAudioBuffer(buf) ? buf : null
  } finally {
    clearTimeout(timer)
    if (outerSignal) {
      outerSignal.removeEventListener('abort', onOuterAbort)
    }
  }
}

export interface ParsedHttpProxy {
  host: string
  port: number
}

/**
 * 解析目标 URL 在系统代理设置下的 HTTP 代理（用于纯 Node TLS WebSocket 走 CONNECT 隧道）。
 */
export async function resolveHttpProxyForUrl(targetUrl: string): Promise<ParsedHttpProxy | null> {
  try {
    const electron = loadElectronModule()
    if (electron?.app?.isReady?.() && electron.session?.defaultSession?.resolveProxy) {
      const rule = await electron.session.defaultSession.resolveProxy(targetUrl)
      if (typeof rule === 'string' && rule.trim()) {
        const parts = rule.split(';').map((s) => s.trim())
        for (const part of parts) {
          const matched = /^(?:PROXY|HTTPS)\s+([^:\s]+):(\d+)$/i.exec(part)
          if (matched) {
            const port = Number(matched[2])
            if (Number.isInteger(port) && port > 0 && port <= 65535) {
              return { host: matched[1], port }
            }
          }
          if (/^DIRECT$/i.test(part)) {
            return null
          }
        }
      }
    }
  } catch {
    // 忽略 Electron 代理查询失败，回退环境变量
  }

  const envProxy =
    process.env['HTTPS_PROXY'] ||
    process.env['https_proxy'] ||
    process.env['HTTP_PROXY'] ||
    process.env['http_proxy']
  if (envProxy) {
    try {
      const parsed = new URL(envProxy.includes('://') ? envProxy : `http://${envProxy}`)
      const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80))
      if (parsed.hostname && Number.isInteger(port) && port > 0 && port <= 65535) {
        return { host: parsed.hostname, port }
      }
    } catch {
      // 忽略格式异常的代理环境变量
    }
  }

  return null
}
