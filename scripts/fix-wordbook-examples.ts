#!/usr/bin/env tsx
/**
 * 离线批量补全与校验 `resources/wordbooks.json` 中缺失中文译文（及可选缺失例句）的词条。
 *
 * 特性：
 * 1. 复用项目本地配置中的 LLM 凭证（优先级：CLI --api-key > 环境变量 > DB settings 表非加密配置）；
 *    绝不在任何日志或输出中泄露 API Key。
 * 2. 支持断点续跑缓存（`.tmp/wordbook-zh-cache.json`，按英文例句内容去重，避免重复翻译同一句）。
 * 3. 对大模型返回的每一条译文执行严格质检（禁止 AI 括号元注释、题号前缀、无标点截断、孤立引号、极端中英比）。
 * 4. 支持 `--dry-run` 只做全量质检与待补全统计，不调用模型、不写盘。
 *
 * 用法：
 *   npx tsx scripts/fix-wordbook-examples.ts --dry-run
 *   npx tsx scripts/fix-wordbook-examples.ts [--api-key <key>] [--base-url <url>] [--model <model>] [--batch-size 20] [--fill-missing-examples]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { cleanApiKey } from '../src/shared/key-sanitizer'
import { normalizeBaseUrl } from '../src/main/services/llm/openai.provider'

interface WordbookWordItem {
  word: string
  phonetic: string
  pos: string
  definition: string
  examFreq: number
  isHighFreq: boolean
  exampleEn?: string
  exampleZh?: string
  sourcePaper?: string
}

interface WordbooksPayload {
  version: number
  generatedAt: string
  books: Array<{
    id: string
    title: string
    subtitle: string
    level: string
    totalWords: number
  }>
  entries: Record<string, WordbookWordItem[]>
}

interface LlmCredentials {
  baseUrl: string
  apiKey: string
  model: string
}

interface CacheFile {
  version: 1
  translations: Record<string, string>
  generatedExamples: Record<string, { exampleEn: string; exampleZh: string }>
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const WORDBOOKS_PATH = join(ROOT, 'resources', 'wordbooks.json')
const CACHE_PATH = join(ROOT, '.tmp', 'wordbook-zh-cache.json')
const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1'
const DEFAULT_MODEL = 'deepseek-chat'
const DEFAULT_BATCH_SIZE = 20

const ZH_LEAKED_NOTE_RE =
  /[（(]\s*(?:注[：:]|承上句|此句|序号|原文|合并|接上句|此处)[^）)]*[）)]|(?:注[：:]|承上句|合并翻译|此处原文|原文缺失|按对应拆分|保持连贯)/
const ZH_QUESTION_PREFIX_RE =
  /^(?:第\s*\d+\s*题|问题\s*\d+|对话\s*\d+|短文\s*\d+|讲座\s*\d+|第一篇|第二篇|第三篇|[男女WM]\s*[:：]|问\s*[:：])/
const ZH_DIRTY_RE = /_{2,}|\{\{|\}\}|\uFFFD|<[^>]+>|\*\*|…|\.\.\.|[\t\r\n]/
const ZH_FRAGMENT_TAIL_RE = /[。！？]\s*(?:的|地|得|了|着|过|吗|呢|吧)[\u4e00-\u9fff]{1,10}[。！？]$/
const ZH_DUP_CLAUSE_RE = /([\u4e00-\u9fff]{5,})[，。、\s]*\1/

function defaultAppDataDbPath(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
    return join(appData, 'cet6-listening-trainer', 'cet6.db')
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'cet6-listening-trainer', 'cet6.db')
  }
  const configHome = process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config')
  return join(configHome, 'cet6-listening-trainer', 'cet6.db')
}

function readArg(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name)
  if (idx < 0) return undefined
  const val = argv[idx + 1]
  if (val === undefined || val.startsWith('--')) {
    throw new Error(`${name} 缺少参数值`)
  }
  return val
}

function readDbSettings(dbPath: string): {
  baseUrl?: string
  model?: string
  apiKey?: string
  encryptedKeyPresent: boolean
} {
  if (!existsSync(dbPath)) return { encryptedKeyPresent: false }
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    const get = (key: string): string | undefined => {
      const row = db.prepare<[string], { value: string }>('SELECT value FROM settings WHERE key = ?').get(key)
      return row?.value
    }
    const baseUrl = get('ai.baseUrl')
    const model = get('ai.model')
    const rawKey = get('ai.apiKey')
    if (!rawKey) return { baseUrl, model, encryptedKeyPresent: false }
    if (rawKey.startsWith('enc:')) {
      // Electron safeStorage 加密密钥在纯 Node 下无法读取
      return { baseUrl, model, encryptedKeyPresent: true }
    }
    if (rawKey.startsWith('b64:')) {
      try {
        const decoded = Buffer.from(rawKey.slice(4), 'base64').toString('utf8')
        return { baseUrl, model, apiKey: decoded, encryptedKeyPresent: false }
      } catch {
        return { baseUrl, model, encryptedKeyPresent: false }
      }
    }
    return { baseUrl, model, apiKey: rawKey, encryptedKeyPresent: false }
  } catch {
    return { encryptedKeyPresent: false }
  } finally {
    db.close()
  }
}

function resolveCredentials(argv: string[]): {
  credentials: LlmCredentials | null
  reason?: string
} {
  const dbCandidates = [defaultAppDataDbPath(), join(ROOT, 'data', 'cet6.db')]
  let dbBaseUrl: string | undefined
  let dbModel: string | undefined
  let dbApiKey: string | undefined
  let sawEncrypted = false

  for (const p of dbCandidates) {
    const info = readDbSettings(p)
    if (!dbBaseUrl && info.baseUrl) dbBaseUrl = info.baseUrl
    if (!dbModel && info.model) dbModel = info.model
    if (!dbApiKey && info.apiKey) dbApiKey = info.apiKey
    if (info.encryptedKeyPresent) sawEncrypted = true
  }

  const baseUrl = (
    readArg(argv, '--base-url') ||
    process.env.LLM_BASE_URL ||
    process.env.OPENAI_BASE_URL ||
    dbBaseUrl ||
    DEFAULT_BASE_URL
  ).trim()

  const model = (
    readArg(argv, '--model') ||
    process.env.LLM_MODEL ||
    process.env.OPENAI_MODEL ||
    dbModel ||
    DEFAULT_MODEL
  ).trim()

  const rawKey =
    readArg(argv, '--api-key') ||
    process.env.LLM_API_KEY ||
    process.env.OPENAI_API_KEY ||
    process.env.DEEPSEEK_API_KEY ||
    dbApiKey ||
    ''

  const apiKey = cleanApiKey(rawKey)
  if (!apiKey) {
    const hint = sawEncrypted
      ? '本地数据库中的 ai.apiKey 使用了 Electron safeStorage (enc:) 加密，纯 Node 离线脚本无法直接解密；请通过 --api-key 或环境变量 LLM_API_KEY / DEEPSEEK_API_KEY / OPENAI_API_KEY 传入'
      : '未找到可用的 LLM API Key，请通过 --api-key 或环境变量 LLM_API_KEY / DEEPSEEK_API_KEY / OPENAI_API_KEY 传入'
    return { credentials: null, reason: hint }
  }

  return { credentials: { baseUrl, apiKey, model } }
}

function loadCache(): CacheFile {
  if (existsSync(CACHE_PATH)) {
    try {
      const parsed = JSON.parse(readFileSync(CACHE_PATH, 'utf8')) as Partial<CacheFile>
      return {
        version: 1,
        translations: parsed.translations ?? {},
        generatedExamples: parsed.generatedExamples ?? {}
      }
    } catch {
      // 缓存损坏时重新初始化
    }
  }
  return { version: 1, translations: {}, generatedExamples: {} }
}

function saveCache(cache: CacheFile): void {
  mkdirSync(dirname(CACHE_PATH), { recursive: true })
  writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), 'utf8')
}

function sanitizeAndValidateZh(textEn: string, rawZh: string | undefined): string | null {
  if (!rawZh) return null
  const zh = rawZh
    .replace(/[（(]\s*(?:注[：:]|承上句|此句|序号|原文|合并|接上句|此处)[^）)]*[）)]\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (!zh || !/[\u4e00-\u9fff]/.test(zh)) return null
  if (ZH_LEAKED_NOTE_RE.test(zh)) return null
  if (ZH_QUESTION_PREFIX_RE.test(zh)) return null
  if (ZH_DIRTY_RE.test(zh)) return null
  if (ZH_FRAGMENT_TAIL_RE.test(zh)) return null
  if (ZH_DUP_CLAUSE_RE.test(zh)) return null
  if (/^[”’」』）)，、。？！；：]/.test(zh)) return null
  const firstOpen = zh.indexOf('“')
  const firstClose = zh.indexOf('”')
  if (firstClose >= 0 && (firstOpen < 0 || firstClose < firstOpen)) return null
  if (!/[。！？…”’"」』）)!?.]$/.test(zh)) return null

  const enWords = (textEn.match(/[A-Za-z]+/g) ?? []).length
  const zhChars = (zh.match(/[\u4e00-\u9fff]/g) ?? []).length
  const ratio = zhChars / Math.max(1, enWords)
  if (enWords >= 8 && ratio < 0.75) return null
  if (enWords >= 5 && ratio > 3.6 && zhChars >= 30) return null

  return zh
}

function extractJsonArray(raw: string): unknown[] {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  const parsed = JSON.parse(cleaned) as unknown
  if (Array.isArray(parsed)) return parsed
  if (parsed && typeof parsed === 'object') {
    for (const key of ['items', 'results', 'translations', 'data']) {
      const val = (parsed as Record<string, unknown>)[key]
      if (Array.isArray(val)) return val
    }
  }
  throw new Error('模型输出不是合法 JSON 数组')
}

async function translateBatch(
  creds: LlmCredentials,
  batch: Array<{ id: number; word: string; exampleEn: string }>
): Promise<Map<number, string>> {
  const endpoint = normalizeBaseUrl(creds.baseUrl)
  const systemPrompt = `你是严谨的大学英语四六级（CET-4/CET-6）双语词典编辑。
请将输入的英文例句逐条翻译成自然、准确、地道的简体中文。
严格规则：
1. 输出纯 JSON 数组，每个元素格式为 {"id": 1, "zh": "自然流畅的中文译文"}，与输入 id 严格一一对应。
2. 译文必须忠实对应英文原句并自然收尾（带中文句末标点），严禁夹带任何括号元注释（如“（注：...）”）、题号前缀或多余解释。
3. 直接返回 JSON 数组，不要输出任何额外说明文字。`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 90_000)
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.apiKey}`
      },
      body: JSON.stringify({
        model: creds.model,
        temperature: 0.15,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(batch) }
        ]
      }),
      signal: controller.signal
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 240)}`)
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const content = json.choices?.[0]?.message?.content ?? ''
    const arr = extractJsonArray(content)
    const out = new Map<number, string>()
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const id = Number(obj.id)
      const zh = typeof obj.zh === 'string' ? obj.zh : ''
      if (Number.isInteger(id) && zh.trim()) {
        out.set(id, zh.trim())
      }
    }
    return out
  } finally {
    clearTimeout(timer)
  }
}

async function generateExamplesBatch(
  creds: LlmCredentials,
  batch: Array<{ id: number; word: string; definition: string }>
): Promise<Map<number, { exampleEn: string; exampleZh: string }>> {
  const endpoint = normalizeBaseUrl(creds.baseUrl)
  const systemPrompt = `你是严谨的大学英语四六级（CET-4/CET-6）词书编审专家。
请为每个输入词条编写 1 句地道、简洁、符合四六级真题风格的英文例句及准确中文翻译。
严格规则：
1. 输出纯 JSON 数组，每个元素格式为 {"id": 1, "exampleEn": "完整英文句子。", "exampleZh": "自然准确的中文翻译。"}。
2. exampleEn 长度控制在 45–130 字符，必须为完整陈述句或自然问句（首字母大写、标点结尾），且必须自然包含该目标词（或其常见屈折形式）。
3. exampleZh 严禁夹带任何括号元注释或多余说明。
4. 直接返回 JSON 数组，不要输出任何额外解释。`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 90_000)
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.apiKey}`
      },
      body: JSON.stringify({
        model: creds.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(batch) }
        ]
      }),
      signal: controller.signal
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 240)}`)
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const content = json.choices?.[0]?.message?.content ?? ''
    const arr = extractJsonArray(content)
    const out = new Map<number, { exampleEn: string; exampleZh: string }>()
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const id = Number(obj.id)
      const en = typeof obj.exampleEn === 'string' ? obj.exampleEn.replace(/\s+/g, ' ').trim() : ''
      const zh = typeof obj.exampleZh === 'string' ? obj.exampleZh.replace(/\s+/g, ' ').trim() : ''
      if (Number.isInteger(id) && en.length >= 35 && en.length <= 165 && /[.!?]["”’']?$/.test(en)) {
        const cleanZh = sanitizeAndValidateZh(en, zh)
        if (cleanZh) {
          out.set(id, { exampleEn: en, exampleZh: cleanZh })
        }
      }
    }
    return out
  } finally {
    clearTimeout(timer)
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const dryRun = argv.includes('--dry-run')
  const fillMissingExamples = argv.includes('--fill-missing-examples')
  const batchSize = Math.max(1, Math.min(40, Number(readArg(argv, '--batch-size')) || DEFAULT_BATCH_SIZE))

  if (!existsSync(WORDBOOKS_PATH)) {
    throw new Error(`找不到词书文件：${WORDBOOKS_PATH}`)
  }

  const payload = JSON.parse(readFileSync(WORDBOOKS_PATH, 'utf8')) as WordbooksPayload
  const cache = loadCache()

  // 1. 复检全部已有例句与译文，统计待补译的唯一英文例句与缺例句词条
  const uniqueMissingZhEn = new Map<string, string>() // exampleEn -> representative word
  const missingExWords = new Map<string, { word: string; definition: string; bookId: string }>()
  let totalEntries = 0
  let totalWithEx = 0
  let totalWithValidZh = 0
  let badExistingZhCleared = 0
  let cacheHits = 0

  for (const book of payload.books) {
    for (const entry of payload.entries[book.id] ?? []) {
      totalEntries += 1
      if (!entry.exampleEn || !entry.exampleEn.trim()) {
        const cachedGen = cache.generatedExamples[entry.word.toLowerCase()]
        if (fillMissingExamples && cachedGen) {
          entry.exampleEn = cachedGen.exampleEn
          entry.exampleZh = cachedGen.exampleZh
          entry.sourcePaper = book.level === 'CET4' ? 'CET-4 考纲例句' : 'CET-6 考纲例句'
          totalWithEx += 1
          totalWithValidZh += 1
          cacheHits += 1
        } else if (!missingExWords.has(entry.word.toLowerCase())) {
          missingExWords.set(entry.word.toLowerCase(), {
            word: entry.word,
            definition: entry.definition,
            bookId: book.id
          })
        }
        continue
      }

      totalWithEx += 1
      if (entry.exampleZh) {
        const validated = sanitizeAndValidateZh(entry.exampleEn, entry.exampleZh)
        if (validated) {
          entry.exampleZh = validated
          totalWithValidZh += 1
          continue
        }
        delete entry.exampleZh
        badExistingZhCleared += 1
      }

      const cachedZh = cache.translations[entry.exampleEn]
      const validCachedZh = cachedZh ? sanitizeAndValidateZh(entry.exampleEn, cachedZh) : null
      if (validCachedZh) {
        entry.exampleZh = validCachedZh
        totalWithValidZh += 1
        cacheHits += 1
      } else if (!uniqueMissingZhEn.has(entry.exampleEn)) {
        uniqueMissingZhEn.set(entry.exampleEn, entry.word)
      }
    }
  }

  console.log(
    `[fix-wordbook-examples] 扫描汇总：总词条=${totalEntries} | 含例句=${totalWithEx} | 已有有效译文=${totalWithValidZh} | 清除不达标译文=${badExistingZhCleared} | 缓存命中=${cacheHits}`
  )
  console.log(
    `[fix-wordbook-examples] 待补全：缺失译文唯一例句=${uniqueMissingZhEn.size} 句，缺例句词条=${missingExWords.size} 词`
  )

  if (dryRun) {
    console.log('[fix-wordbook-examples] dry-run 模式结束，未调用模型、未修改文件。')
    return
  }

  const needLlm = uniqueMissingZhEn.size > 0 || (fillMissingExamples && missingExWords.size > 0)
  if (needLlm) {
    const { credentials, reason } = resolveCredentials(argv)
    if (!credentials) {
      throw new Error(reason ?? '缺少可用 LLM API Key')
    }
    console.log(
      `[fix-wordbook-examples] 使用模型=${credentials.model}（baseUrl=${credentials.baseUrl}），批大小=${batchSize}`
    )

    // 2. 批量翻译缺失中文译文的唯一例句
    const zhTasks = Array.from(uniqueMissingZhEn.entries()).map(([exampleEn, word], idx) => ({
      id: idx + 1,
      word,
      exampleEn
    }))
    let zhOk = 0
    let zhFail = 0

    for (let i = 0; i < zhTasks.length; i += batchSize) {
      const slice = zhTasks.slice(i, i + batchSize)
      let resMap: Map<number, string> | null = null
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          resMap = await translateBatch(credentials, slice)
          break
        } catch (err) {
          console.warn(
            `[fix-wordbook-examples] 翻译批次 ${i + 1}-${i + slice.length} 第 ${attempt} 次失败：${err instanceof Error ? err.message : String(err)}`
          )
          if (attempt < 2) await new Promise((r) => setTimeout(r, 1500))
        }
      }
      if (resMap) {
        for (const task of slice) {
          const rawZh = resMap.get(task.id)
          const validZh = sanitizeAndValidateZh(task.exampleEn, rawZh)
          if (validZh) {
            cache.translations[task.exampleEn] = validZh
            zhOk += 1
          } else {
            zhFail += 1
          }
        }
        saveCache(cache)
      } else {
        zhFail += slice.length
      }
      console.log(
        `  翻译进度：${Math.min(i + batchSize, zhTasks.length)}/${zhTasks.length}（成功 ${zhOk}，未通过/失败 ${zhFail}）`
      )
    }

    // 3. 可选：为无例句词条批量生成双语考纲例句
    if (fillMissingExamples && missingExWords.size > 0) {
      const exTasks = Array.from(missingExWords.values()).map((item, idx) => ({
        id: idx + 1,
        word: item.word,
        definition: item.definition
      }))
      let exOk = 0
      for (let i = 0; i < exTasks.length; i += batchSize) {
        const slice = exTasks.slice(i, i + batchSize)
        try {
          const resMap = await generateExamplesBatch(credentials, slice)
          for (const task of slice) {
            const gen = resMap.get(task.id)
            if (gen) {
              cache.generatedExamples[task.word.toLowerCase()] = gen
              exOk += 1
            }
          }
          saveCache(cache)
        } catch (err) {
          console.warn(
            `[fix-wordbook-examples] 生成例句批次 ${i + 1}-${i + slice.length} 失败：${err instanceof Error ? err.message : String(err)}`
          )
        }
        console.log(`  生成例句进度：${Math.min(i + batchSize, exTasks.length)}/${exTasks.length}（成功 ${exOk}）`)
      }
    }
  }

  // 4. 回填缓存结果到 wordbooks.json 并重新统计
  let finalWithEx = 0
  let finalWithZh = 0
  for (const book of payload.books) {
    for (const entry of payload.entries[book.id] ?? []) {
      if (!entry.exampleEn && fillMissingExamples) {
        const gen = cache.generatedExamples[entry.word.toLowerCase()]
        if (gen) {
          entry.exampleEn = gen.exampleEn
          entry.exampleZh = gen.exampleZh
          entry.sourcePaper = book.level === 'CET4' ? 'CET-4 考纲例句' : 'CET-6 考纲例句'
        }
      }
      if (entry.exampleEn && !entry.exampleZh) {
        const cached = cache.translations[entry.exampleEn]
        const valid = cached ? sanitizeAndValidateZh(entry.exampleEn, cached) : null
        if (valid) entry.exampleZh = valid
      }
      if (entry.exampleEn) {
        finalWithEx += 1
        if (entry.exampleZh) finalWithZh += 1
      }
    }
  }

  payload.generatedAt = new Date().toISOString()
  writeFileSync(WORDBOOKS_PATH, JSON.stringify(payload), 'utf8')
  const pct = finalWithEx > 0 ? ((finalWithZh / finalWithEx) * 100).toFixed(2) : '0.00'
  console.log(
    `[fix-wordbook-examples] 已写回 ${WORDBOOKS_PATH} | 含例句=${finalWithEx}/${totalEntries}，译文覆盖=${finalWithZh}/${finalWithEx} (${pct}%)`
  )
}

main().catch((err) => {
  console.error('[fix-wordbook-examples] 失败：', err instanceof Error ? err.message : String(err))
  process.exit(1)
})
