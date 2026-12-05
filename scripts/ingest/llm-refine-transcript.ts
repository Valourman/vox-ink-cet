/**
 * ASR 骨架 + 大模型（LLM）校对精修脚本：
 * 结合同卷题目与选项上下文，对 ASR 转写结果进行：
 * 1. 同音错词、专有名词（人名/地名/术语）与标点断句纠错；
 * 2. 对话说话人角色标注（'M' / 'W' / null）；
 * 3. 生成自然准确的中文翻译（textZh）。
 *
 * 严格保留原有句子 seq 与时间轴（startMs / endMs），单批解析失败时自动降级保留原句。
 *
 * 用法：
 *   npx tsx scripts/ingest/llm-refine-transcript.ts --paper 2021-12-set1 [--write-db] [--dry-run]
 *   npx tsx scripts/ingest/llm-refine-transcript.ts --paper 2021-12-set1 --base-url https://api.deepseek.com/v1 --api-key sk-...
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { openDatabase } from '../../src/main/db/client'
import { runMigrations } from '../../src/main/db/migrator'
import { cleanApiKey } from '../../src/shared/key-sanitizer'
import { normalizeBaseUrl } from '../../src/main/services/llm/openai.provider'
import { parsePaperKey } from './align-run'
import type { AlignedPayload } from './align-timestamps'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const PROCESSED_DIR = join(ROOT, 'assets', 'processed')
const MIGRATIONS_DIR = join(ROOT, 'src', 'main', 'db', 'migrations')

const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1'
const DEFAULT_MODEL = 'deepseek-chat'
const BATCH_SIZE = 20

type SqliteDb = ReturnType<typeof openDatabase>

export interface LlmCredentials {
  baseUrl: string
  apiKey: string
  model: string
}

export interface RefineOptions {
  credentials: LlmCredentials
  /** 每批最多处理的句子数，默认 25 */
  batchSize?: number
  /** 请求超时（毫秒），默认 90s */
  timeoutMs?: number
  /** 进度回调 */
  onProgress?: (done: number, total: number, section: string) => void
}

export interface RefineStats {
  totalSentences: number
  refinedSentences: number
  speakerTaggedCount: number
  translatedCount: number
  failedBatches: number
}

interface QuestionContextRow {
  section: string
  qNo: number
  stem: string | null
  label: string
  content: string
}

interface RefinedItem {
  seq: number
  speaker: string | null
  textEn: string
  textZh: string | null
}

function defaultDbPath(): string {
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

/** 仅在纯 Node 下尝试解密 b64: 前缀的密钥；enc: 依赖 Electron safeStorage，纯 Node 下忽略 */
function tryDecodeNodeSettingKey(cipherText: string | null | undefined): string {
  if (!cipherText) return ''
  if (cipherText.startsWith('b64:')) {
    try {
      return Buffer.from(cipherText.slice(4), 'base64').toString('utf8')
    } catch {
      return ''
    }
  }
  return ''
}

/**
 * 解析 LLM 凭证：CLI 参数 > 环境变量 > 数据库 settings 表（仅支持 b64 降级存储）
 */
export function resolveLlmCredentials(
  db: SqliteDb | null,
  overrides: Partial<LlmCredentials> = {}
): LlmCredentials {
  const readSetting = (key: string): string | null => {
    if (!db) return null
    try {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
        | { value: string }
        | undefined
      return row?.value ?? null
    } catch {
      return null
    }
  }

  const baseUrl = (
    overrides.baseUrl ||
    process.env.LLM_BASE_URL ||
    process.env.OPENAI_BASE_URL ||
    readSetting('ai.baseUrl') ||
    DEFAULT_BASE_URL
  ).trim()

  const model = (
    overrides.model ||
    process.env.LLM_MODEL ||
    process.env.OPENAI_MODEL ||
    readSetting('ai.model') ||
    DEFAULT_MODEL
  ).trim()

  const rawKey =
    overrides.apiKey ||
    process.env.LLM_API_KEY ||
    process.env.OPENAI_API_KEY ||
    process.env.DEEPSEEK_API_KEY ||
    tryDecodeNodeSettingKey(readSetting('ai.apiKey'))

  const apiKey = cleanApiKey(rawKey || '')
  if (!apiKey) {
    throw new Error(
      '未找到可用的 LLM API Key：请通过 --api-key 参数，或设置环境变量 LLM_API_KEY / OPENAI_API_KEY / DEEPSEEK_API_KEY 传入'
    )
  }

  return { baseUrl, apiKey, model }
}

/** 从数据库读取同卷题目与选项，提取给大模型做专有名词与语境参考 */
function loadPaperQuestionContext(db: SqliteDb, paperId: number): Map<string, string> {
  const rows = db
    .prepare(
      `SELECT q.section, q.q_no AS qNo, q.stem, o.label, o.content
         FROM questions q
         LEFT JOIN options o ON o.question_id = q.id
        WHERE q.paper_id = ?
        ORDER BY q.q_no, o.label`
    )
    .all(paperId) as QuestionContextRow[]

  const bySection = new Map<string, Map<number, { stem: string | null; opts: string[] }>>()
  for (const r of rows) {
    let secMap = bySection.get(r.section)
    if (!secMap) {
      secMap = new Map()
      bySection.set(r.section, secMap)
    }
    let entry = secMap.get(r.qNo)
    if (!entry) {
      entry = { stem: r.stem, opts: [] }
      secMap.set(r.qNo, entry)
    }
    if (r.label && r.content) {
      entry.opts.push(`${r.label}. ${r.content}`)
    }
  }

  const result = new Map<string, string>()
  for (const [section, qMap] of bySection.entries()) {
    const lines: string[] = []
    for (const [qNo, info] of qMap.entries()) {
      const stemPart = info.stem ? ` | 题干: ${info.stem}` : ''
      lines.push(`Q${qNo}${stemPart}: ${info.opts.join(' / ')}`)
    }
    result.set(section, lines.join('\n'))
  }
  return result
}

function normalizeSpeaker(raw: unknown): 'M' | 'W' | null {
  if (typeof raw !== 'string') return null
  const upper = raw.trim().toUpperCase()
  if (upper === 'M' || upper === 'MAN' || upper === 'MALE') return 'M'
  if (upper === 'W' || upper === 'WOMAN' || upper === 'FEMALE') return 'W'
  return null
}

function stripSpeakerPrefix(text: string): string {
  return text.replace(/^\s*(?:[MW]|Man|Woman|Male|Female)\s*[:：]\s*/i, '').trim()
}

const LLM_ZH_NOTE_RE =
  /[（(]\s*(?:注[：:]|承上句|此句|序号|原文|合并|接上句|此处)[^）)]*[）)]\s*$/g
const LLM_ZH_INLINE_NOTE_RE =
  /[（(]\s*(?:此处原文缺失[^）)]*|注[：:][^）)]*|承上句[^）)]*)[）)]/g
const LLM_ZH_QNO_PREFIX_RE = /^(?:第\s*\d+\s*题|问题\s*\d+)[：:，,\s]+/

/** 清洗并校验大模型返回的中文译文，防元注释泄漏、题号前缀残留与严重长度错位 */
function sanitizeRefinedZh(textEn: string, rawZh: unknown): string | null {
  if (typeof rawZh !== 'string') return null
  let zh = rawZh
    .replace(LLM_ZH_NOTE_RE, '')
    .replace(LLM_ZH_INLINE_NOTE_RE, '')
    .replace(/\s+/g, ' ')
    .trim()

  // 英文句本身不含 Question 编号时，剥离模型多余添加的“第X题：/问题X：”前缀
  if (!/^\s*Questions?\s+\d+\b/i.test(textEn)) {
    zh = zh.replace(LLM_ZH_QNO_PREFIX_RE, '').trim()
  }

  if (!zh || !/[\u4e00-\u9fff]/.test(zh)) return null
  if (/^[”’」』）)，、。？！；：]/.test(zh)) return null
  // 英文以完整句末标点结尾时，中文也应以正常标点闭合
  if (/[.!?]["”’')]?$/.test(textEn.trim()) && zh.length >= 6 && !/[。！？…”’"」』）)!?.]$/.test(zh)) {
    return null
  }

  const enWords = (textEn.match(/[A-Za-z]+/g) ?? []).length
  const zhChars = (zh.match(/[\u4e00-\u9fff]/g) ?? []).length
  const ratio = zhChars / Math.max(1, enWords)
  if (enWords >= 8 && ratio < 0.65) return null
  if (enWords >= 5 && ratio > 3.8 && zhChars >= 35) return null

  return zh
}

function extractJsonArray(rawText: string): unknown[] {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  const parsed = JSON.parse(cleaned) as unknown
  if (Array.isArray(parsed)) return parsed
  if (parsed && typeof parsed === 'object') {
    const holder = parsed as Record<string, unknown>
    for (const key of ['items', 'sentences', 'results', 'data']) {
      if (Array.isArray(holder[key])) return holder[key] as unknown[]
    }
  }
  throw new Error('大模型返回内容不是合法的 JSON 数组')
}

async function callLlmBatch(
  credentials: LlmCredentials,
  section: string,
  contextHints: string,
  batch: AlignedPayload['sentences'],
  prevContext: string[],
  timeoutMs: number
): Promise<Map<number, RefinedItem>> {
  const endpoint = normalizeBaseUrl(credentials.baseUrl)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  const systemPrompt = `你是一位严谨的大学英语四六级（CET-4/CET-6）听力教研专家。
你将收到一段由 Whisper 自动识别（ASR）生成的英语听力逐句文本（带 seq 编号），以及同一 Section 下的真题选项作为专有名词和语境参考。

你的任务是逐句校对并输出 JSON 数组，每个元素格式严格为：
{"seq": 1, "speaker": "M" | "W" | null, "textEn": "校对后的英文句子", "textZh": "自然流畅的中文翻译"}

严格规则：
1. **一一对应**：必须保留输入的每一条 seq，不能合并、拆分、遗漏或新增 seq。
2. **精准纠错**：结合选项中的人名、地名、学科词汇与语境，修正 ASR 的同音错词、连读吞音误识别和明显标点错误；不要随意改写原意或润色成原文没说过的话。
3. **角色标定**：
   - 如果是双人长对话（通常是 Section A/B 中的 Conversation），能辨别出男女声轮换时标为 "M"（男声）或 "W"（女声），且 textEn 中**不要**再保留 "M:" / "W:" 前缀。
   - 如果是考试指令（Directions / Questions X to Y...）或单人独白（Passage / Lecture / News），speaker 设为 null。
4. **译文纯净**：textZh 必须严格忠实对应本条 textEn，严禁在译文中夹带任何括号元注释（如“（注：...）”“（承上句）”“（此处原文缺失）”），严禁凭空添加“第X题：”前缀或将相邻句译文合并到同一条。
5. **纯 JSON 输出**：直接返回 JSON 数组，不要输出任何额外解释文字或 Markdown 之外的内容。`

  const inputItems = batch.map((s) => ({
    seq: s.seq,
    speaker: s.speaker,
    textEn: s.textEn
  }))

  const userPrompt = [
    `【当前 Section】：Section ${section}`,
    contextHints ? `【本 Section 真题选项参考（包含专有名词与语境线索）】：\n${contextHints}` : '',
    prevContext.length > 0 ? `【前文衔接（仅作上下文参考，勿输出）】：\n${prevContext.join('\n')}` : '',
    `【待校对句子 JSON（共 ${batch.length} 条）】：\n${JSON.stringify(inputItems, null, 2)}`
  ]
    .filter(Boolean)
    .join('\n\n')

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${credentials.apiKey}`
      },
      body: JSON.stringify({
        model: credentials.model,
        temperature: 0.15,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      }),
      signal: controller.signal
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 300)}`)
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const content = json.choices?.[0]?.message?.content ?? ''
    if (!content.trim()) {
      throw new Error('模型返回空内容')
    }

    const arr = extractJsonArray(content)
    const map = new Map<number, RefinedItem>()
    for (const raw of arr) {
      if (!raw || typeof raw !== 'object') continue
      const obj = raw as Record<string, unknown>
      const seq = Number(obj.seq)
      if (!Number.isInteger(seq)) continue
      const textEn = typeof obj.textEn === 'string' ? stripSpeakerPrefix(obj.textEn) : ''
      if (!textEn) continue
      const textZh = sanitizeRefinedZh(textEn, obj.textZh)
      map.set(seq, {
        seq,
        speaker: normalizeSpeaker(obj.speaker),
        textEn,
        textZh
      })
    }
    return map
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 对 AlignedPayload 执行 LLM 上下文纠错、角色标注与中文翻译（就地返回新 payload，不改原对象）。
 */
export async function refineTranscriptPayload(
  db: SqliteDb | null,
  paperId: number | null,
  payload: AlignedPayload,
  options: RefineOptions
): Promise<{ payload: AlignedPayload; stats: RefineStats }> {
  const batchSize = options.batchSize ?? BATCH_SIZE
  const timeoutMs = options.timeoutMs ?? 150_000
  const contextBySection =
    db && paperId ? loadPaperQuestionContext(db, paperId) : new Map<string, string>()

  // 按 section 连续分块，保证同一批都在同一个 Section 语境下
  const groups: Array<{ section: string; items: AlignedPayload['sentences'] }> = []
  for (const sentence of payload.sentences) {
    const sec = sentence.section || 'A'
    const last = groups[groups.length - 1]
    if (last && last.section === sec) {
      last.items.push(sentence)
    } else {
      groups.push({ section: sec, items: [sentence] })
    }
  }

  const refinedBySeq = new Map<number, RefinedItem>()
  let processed = 0
  let failedBatches = 0

  for (const group of groups) {
    const hints = contextBySection.get(group.section) ?? ''
    for (let i = 0; i < group.items.length; i += batchSize) {
      const batch = group.items.slice(i, i + batchSize)
      const prevContext = group.items
        .slice(Math.max(0, i - 2), i)
        .map((s) => `${s.seq}. ${refinedBySeq.get(s.seq)?.textEn ?? s.textEn}`)

      let succeeded = false
      let lastError = ''
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const resultMap = await callLlmBatch(
            options.credentials,
            group.section,
            hints,
            batch,
            prevContext,
            timeoutMs
          )
          for (const [seq, item] of resultMap.entries()) {
            refinedBySeq.set(seq, item)
          }
          succeeded = true
          break
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err)
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 1000))
          }
        }
      }
      if (!succeeded) {
        failedBatches += 1
        console.warn(
          `[llm-refine] Section ${group.section} 批次(${batch[0]?.seq}-${batch[batch.length - 1]?.seq})精修失败，保留原 ASR 文本：${lastError}`
        )
      }

      processed += batch.length
      options.onProgress?.(processed, payload.sentences.length, group.section)
    }
  }

  let refinedSentences = 0
  let speakerTaggedCount = 0
  let translatedCount = 0

  const nextSentences = payload.sentences.map((s) => {
    const refined = refinedBySeq.get(s.seq)
    if (!refined) return { ...s }
    refinedSentences += 1
    if (refined.speaker) speakerTaggedCount += 1
    if (refined.textZh) translatedCount += 1
    return {
      ...s,
      speaker: refined.speaker ?? s.speaker,
      textEn: refined.textEn,
      textZh: refined.textZh ?? s.textZh ?? null
    }
  })

  return {
    payload: {
      ...payload,
      source: payload.source.includes('llm-refined') ? payload.source : `${payload.source}+llm-refined`,
      sentences: nextSentences
    },
    stats: {
      totalSentences: payload.sentences.length,
      refinedSentences,
      speakerTaggedCount,
      translatedCount,
      failedBatches
    }
  }
}

/** 将精修后的句子写入 SQLite transcripts 表 */
export function writeRefinedTranscriptsToDb(
  db: SqliteDb,
  paperId: number,
  payload: AlignedPayload
): void {
  const remove = db.prepare('DELETE FROM transcripts WHERE paper_id = ?')
  const insert = db.prepare(
    `INSERT INTO transcripts
       (paper_id, section, seq, speaker, text_en, text_zh, start_ms, end_ms, aligned, question_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  )

  const run = db.transaction((rows: AlignedPayload['sentences']) => {
    remove.run(paperId)
    for (const row of rows) {
      insert.run(
        paperId,
        row.section ?? 'A',
        row.seq,
        row.speaker ?? null,
        row.textEn,
        row.textZh ?? null,
        row.startMs,
        row.endMs,
        row.matched ? 1 : 0
      )
    }
  })
  run(payload.sentences)
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function readArg(argv: string[], name: string): string | undefined {
  const index = argv.findIndex((arg) => arg === name)
  if (index < 0) return undefined
  const value = argv[index + 1]
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${name} 后面缺少取值`)
  }
  return value
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(
      '用法：npx tsx scripts/ingest/llm-refine-transcript.ts --paper <YYYY-MM-setN>\n' +
        '       [--db <path>] [--write-db] [--dry-run] [--base-url <url>] [--api-key <key>] [--model <model>]'
    )
    return
  }

  const paperKey = readArg(argv, '--paper')
  if (!paperKey) {
    console.error('缺少 --paper 参数（例如 --paper 2021-12-set1）')
    process.exitCode = 1
    return
  }

  const dbPath = readArg(argv, '--db') ?? defaultDbPath()
  const writeDb = argv.includes('--write-db')
  const dryRun = argv.includes('--dry-run')
  const level = (readArg(argv, '--level') ?? 'CET6').toUpperCase()

  const { dir, file } = parsePaperKey(paperKey)
  const alignedPath = join(PROCESSED_DIR, dir, `${file}.aligned.json`)
  if (!existsSync(alignedPath)) {
    console.error(`找不到 aligned.json：${alignedPath}（请先执行 align-run.ts 或 asr-batch.ts）`)
    process.exitCode = 1
    return
  }

  let db: SqliteDb | null = null
  let paperId: number | null = null
  if (existsSync(dbPath)) {
    db = openDatabase(dbPath)
    runMigrations(db, MIGRATIONS_DIR)
    const match = /^(\d{4})-(\d{2})-set(\d+)$/.exec(paperKey)
    if (match) {
      const row = db
        .prepare('SELECT id FROM papers WHERE year = ? AND month = ? AND set_no = ? AND level = ?')
        .get(Number(match[1]), Number(match[2]), Number(match[3]), level) as
        | { id: number }
        | undefined
      paperId = row?.id ?? null
    }
  }

  try {
    const credentials = resolveLlmCredentials(db, {
      baseUrl: readArg(argv, '--base-url'),
      apiKey: readArg(argv, '--api-key'),
      model: readArg(argv, '--model')
    })

    const rawPayload = JSON.parse(readFileSync(alignedPath, 'utf8')) as AlignedPayload
    console.log(
      `[llm-refine] ${paperKey}（${rawPayload.sentences.length} 句），模型=${credentials.model}` +
        (paperId ? `，已关联库内试卷 ID=${paperId}（启用选项上下文）` : '（未匹配库内试卷，无选项上下文）')
    )

    if (dryRun) {
      console.log('[llm-refine] dry-run 模式，不调用模型、不写文件')
      return
    }

    const { payload, stats } = await refineTranscriptPayload(db, paperId, rawPayload, {
      credentials,
      onProgress: (done, total, section) => {
        console.log(`  进度：${done}/${total}（Section ${section}）`)
      }
    })

    writeFileSync(alignedPath, `${JSON.stringify(payload, null, 1)}\n`, 'utf8')
    console.log(
      `[llm-refine] 完成：精修 ${stats.refinedSentences}/${stats.totalSentences} 句，` +
        `标定说话人 ${stats.speakerTaggedCount} 句，翻译 ${stats.translatedCount} 句` +
        (stats.failedBatches > 0 ? `（失败降级 ${stats.failedBatches} 批）` : '')
    )
    console.log(`  已更新 ${alignedPath}`)

    if (writeDb) {
      if (!db || !paperId) {
        throw new Error(`--write-db 需要数据库存在且包含 ${paperKey} (${level})`)
      }
      writeRefinedTranscriptsToDb(db, paperId, payload)
      console.log(`  已同步写入 SQLite transcripts 表（paperId=${paperId}）`)
    }
  } finally {
    db?.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
