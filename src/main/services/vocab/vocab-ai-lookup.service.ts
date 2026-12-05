import { createHash, randomUUID } from 'node:crypto'
import type {
  VocabLevel,
  VocabLookupAiInput,
  VocabLookupResult,
  VocabTranslateExampleInput,
  VocabTranslateExampleResult
} from '../../../shared/types/domain'
import { aiAnalysisRepo } from '../../db/repositories/ai-analysis.repository'
import { settingsRepo } from '../../db/repositories/settings.repository'
import { lookupLocalExampleZh, vocabRepo } from '../../db/repositories/vocab.repository'
import { wordbookRepo } from '../../db/repositories/wordbook.repository'
import { IpcFailure } from '../../utils/errors'
import { bindAgentAbortSignal, withAiSlot } from '../agent/agent-runtime'
import {
  VOCAB_LOOKUP_PROMPT_VERSION,
  buildVocabLookupMessages
} from '../agent/prompts/vocab-lookup.prompt'
import { derivePromptVersion } from '../agent/prompts/version'
import { completeChat, isLocalEndpoint, isReasoningModel } from '../llm/openai.provider'

const TARGET_TYPE_BASE = 'vocab_ai_lookup'
const TARGET_TYPE_CONTEXT = 'vocab_ai_lookup_ctx'
const TARGET_TYPE_EXAMPLE_ZH = 'vocab_example_zh'
const EXAMPLE_ZH_SYSTEM_PROMPT = `你是一位严谨的大学英语四六级（CET-4/CET-6）双语翻译助手。
请将给定的英文例句精准、自然地翻译为简体中文，重点确保目标词汇在该句语境下的含义准确贴切。
严格要求：
1. 只输出最终的一句简体中文译文，不要输出任何前言、解释、“译文：”前缀、括号备注（如“（注：…）”）或 Markdown 标记。
2. 保持原句语义完整与标点规范，不要漏译或擅自增补句子。`
const EXAMPLE_ZH_PROMPT_VERSION = derivePromptVersion('vocab-example-zh', EXAMPLE_ZH_SYSTEM_PROMPT)
const VALID_LEVELS = new Set<VocabLevel>(['basic', 'cet4', 'cet6', 'advanced', 'phrase'])
const VALID_EN_WORD_RE = /^[a-zA-Z][a-zA-Z0-9'’\-.\s]{0,98}[a-zA-Z0-9.]?$/

interface CachedAiVocabEntry {
  query: string
  context?: string | null
  word: string
  phonetic: string | null
  definition: string
  level: VocabLevel | null
  contextNote: string | null
  exampleEn: string | null
  exampleZh: string | null
}

function normalizeLookupQuery(rawWord: string): string {
  return rawWord
    .toLowerCase()
    .replace(/’/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '')
}

function hashTextId(text: string): number {
  const hex = createHash('sha1').update(text).digest('hex').slice(0, 10)
  return Number.parseInt(hex, 16)
}

function stripReasoningBlocks(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = stripReasoningBlocks(raw)
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(cleaned)
  const candidate = fenceMatch ? fenceMatch[1]! : cleaned
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) return null
  try {
    const parsed: unknown = JSON.parse(candidate.slice(firstBrace, lastBrace + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function toCleanString(val: unknown, maxLen: number): string | null {
  if (typeof val !== 'string') return null
  const trimmed = val.trim()
  if (!trimmed) return null
  return trimmed.slice(0, maxLen)
}

function parseCachedEntry(raw: string): CachedAiVocabEntry | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const obj = parsed as Partial<CachedAiVocabEntry>
    if (typeof obj.query !== 'string' || typeof obj.definition !== 'string' || !obj.definition.trim()) {
      return null
    }
    const level = obj.level && VALID_LEVELS.has(obj.level) ? obj.level : null
    return {
      query: obj.query,
      context: typeof obj.context === 'string' ? obj.context : null,
      word: typeof obj.word === 'string' && obj.word.trim() ? obj.word.trim() : obj.query,
      phonetic: typeof obj.phonetic === 'string' && obj.phonetic.trim() ? obj.phonetic.trim() : null,
      definition: obj.definition.trim(),
      level,
      contextNote:
        typeof obj.contextNote === 'string' && obj.contextNote.trim()
          ? obj.contextNote.trim()
          : null,
      exampleEn:
        typeof obj.exampleEn === 'string' && obj.exampleEn.trim() ? obj.exampleEn.trim() : null,
      exampleZh:
        typeof obj.exampleZh === 'string' && obj.exampleZh.trim() ? obj.exampleZh.trim() : null
    }
  } catch {
    return null
  }
}

function toVocabLookupResult(
  entry: CachedAiVocabEntry,
  cleanedQuery: string,
  aiCached: boolean,
  aiAvailable: boolean
): VocabLookupResult {
  return {
    found: true,
    word: entry.word,
    phonetic: entry.phonetic,
    definition: entry.definition,
    level: entry.level,
    matchedFrom: entry.word.toLowerCase() !== cleanedQuery ? cleanedQuery : null,
    source: 'ai',
    contextNote: entry.contextNote,
    exampleEn: entry.exampleEn,
    exampleZh: entry.exampleZh,
    aiCached,
    aiAvailable
  }
}

/** 检测当前是否已配置可用 AI 凭证（含本地免密钥推理端），无 DB 时安全降级返回 false */
export function isAiLookupAvailable(): boolean {
  try {
    const creds = settingsRepo.getAiCredentials()
    return Boolean(creds.apiKey || isLocalEndpoint(creds.baseUrl))
  } catch {
    return false
  }
}

/** 仅查本地已缓存的 AI 词条（零网络消耗） */
export function findCachedAiLookup(rawWord: string): VocabLookupResult | null {
  const cleaned = normalizeLookupQuery(rawWord)
  if (!cleaned) return null
  try {
    const cachedRaw = aiAnalysisRepo.findAnyModel(
      TARGET_TYPE_BASE,
      hashTextId(cleaned),
      VOCAB_LOOKUP_PROMPT_VERSION
    )
    if (!cachedRaw) return null
    const entry = parseCachedEntry(cachedRaw)
    if (!entry || entry.query !== cleaned) return null
    return toVocabLookupResult(entry, cleaned, true, isAiLookupAvailable())
  } catch {
    return null
  }
}

function findCachedAiContextLookup(cleaned: string, context: string): CachedAiVocabEntry | null {
  try {
    const cachedRaw = aiAnalysisRepo.findAnyModel(
      TARGET_TYPE_CONTEXT,
      hashTextId(`${cleaned}\n${context}`),
      VOCAB_LOOKUP_PROMPT_VERSION
    )
    if (!cachedRaw) return null
    const entry = parseCachedEntry(cachedRaw)
    if (!entry || entry.query !== cleaned || entry.context !== context) return null
    return entry
  } catch {
    return null
  }
}

export async function queryWordWithAi(input: VocabLookupAiInput): Promise<VocabLookupResult> {
  const cleaned = normalizeLookupQuery(input.word)
  const context = input.context?.trim().slice(0, 600) || null
  const aiAvailable = isAiLookupAvailable()

  if (!cleaned) {
    return { found: false, word: input.word.trim(), aiAvailable }
  }

  if (!input.forceRefresh) {
    if (context) {
      const ctxHit = findCachedAiContextLookup(cleaned, context)
      if (ctxHit) {
        return toVocabLookupResult(ctxHit, cleaned, true, aiAvailable)
      }
    } else {
      const baseHit = findCachedAiLookup(cleaned)
      if (baseHit) {
        return baseHit
      }
    }
  }

  const creds = settingsRepo.getAiCredentials()
  if (!creds.apiKey && !isLocalEndpoint(creds.baseUrl)) {
    throw new IpcFailure(
      'NO_API_KEY',
      '尚未配置 AI 模型，请先点击右上角「设置」填写 API Key 或本地模型地址'
    )
  }

  const reqId = input.requestId || `vlookup_${Date.now()}_${randomUUID().slice(0, 8)}`
  const { signal, release } = bindAgentAbortSignal(reqId)

  let rawResponse: string
  try {
    const messages = buildVocabLookupMessages(cleaned, context)
    rawResponse = await withAiSlot(signal, () =>
      completeChat({
        baseUrl: creds.baseUrl,
        apiKey: creds.apiKey,
        model: creds.model,
        messages,
        temperature: 0.1,
        maxTokens: isReasoningModel(creds.model) ? undefined : 600,
        signal,
        timeoutMs: 30_000,
        maxRetries: 1
      })
    )
  } finally {
    release()
  }

  const jsonObj = extractJsonObject(rawResponse)
  const fallbackText = stripReasoningBlocks(rawResponse)

  let word = cleaned
  let phonetic: string | null = null
  let definition = ''
  let level: VocabLevel | null = cleaned.includes(' ') ? 'phrase' : null
  let contextNote: string | null = null
  let exampleEn: string | null = null
  let exampleZh: string | null = null

  if (jsonObj) {
    const rawWord = toCleanString(jsonObj.word, 100)
    if (rawWord && VALID_EN_WORD_RE.test(rawWord)) {
      word = rawWord
    }
    phonetic = toCleanString(jsonObj.phonetic, 100)
    definition = toCleanString(jsonObj.definition, 800) ?? ''
    const rawLevel = toCleanString(jsonObj.level, 20) as VocabLevel | null
    if (rawLevel && VALID_LEVELS.has(rawLevel)) {
      level = rawLevel
    }
    contextNote = context ? toCleanString(jsonObj.contextNote, 400) : null
    exampleEn = toCleanString(jsonObj.exampleEn, 400)
    exampleZh = toCleanString(jsonObj.exampleZh, 400)
  } else if (fallbackText) {
    definition = fallbackText.slice(0, 400)
  }

  if (!definition) {
    throw new IpcFailure('UPSTREAM', 'AI 未返回有效释义，请重试')
  }

  const baseEntry: CachedAiVocabEntry = {
    query: cleaned,
    context: null,
    word,
    phonetic,
    definition,
    level,
    contextNote: null,
    exampleEn,
    exampleZh
  }

  const resultEntry: CachedAiVocabEntry = context
    ? { ...baseEntry, context, contextNote }
    : baseEntry

  try {
    aiAnalysisRepo.save(
      TARGET_TYPE_BASE,
      hashTextId(cleaned),
      VOCAB_LOOKUP_PROMPT_VERSION,
      creds.model,
      JSON.stringify(baseEntry)
    )
    if (context) {
      aiAnalysisRepo.save(
        TARGET_TYPE_CONTEXT,
        hashTextId(`${cleaned}\n${context}`),
        VOCAB_LOOKUP_PROMPT_VERSION,
        creds.model,
        JSON.stringify(resultEntry)
      )
    }
    aiAnalysisRepo.prune(2_000)
  } catch {
    // 缓存写入失败不阻断本次查词返回
  }

  return toVocabLookupResult(resultEntry, cleaned, false, true)
}

function cleanTranslatedExample(raw: string): string {
  let text = stripReasoningBlocks(raw)
  const fence = /```(?:\w+)?\s*([\s\S]*?)\s*```/i.exec(text)
  if (fence?.[1]) text = fence[1].trim()
  text = text
    .replace(/^(?:中文)?(?:参考)?(?:译文|翻译)\s*[:：]\s*/i, '')
    .replace(/（\s*注\s*[:：][^）]*）\s*$/g, '')
    .replace(/\(\s*注\s*[:：][^)]*\)\s*$/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // 去掉模型偶发包裹整句的外层成对引号
  if (
    (text.startsWith('“') && text.endsWith('”')) ||
    (text.startsWith('"') && text.endsWith('"'))
  ) {
    const inner = text.slice(1, -1).trim()
    if (inner && !inner.includes('”') && !inner.includes('"')) {
      text = inner
    }
  }
  return text.slice(0, 800)
}

function persistTranslatedExample(input: VocabTranslateExampleInput, exampleZh: string): void {
  if (input.vocabId && input.vocabId > 0) {
    try {
      vocabRepo.updateSourceContextZh(input.vocabId, exampleZh)
    } catch {
      // 回写失败不阻断译文返回
    }
  }
  if (input.bookId && input.word.trim()) {
    try {
      wordbookRepo.updateCustomEntryExampleZh(input.bookId, input.word, exampleZh)
    } catch {
      // 回写失败不阻断译文返回
    }
  }
}

/**
 * 为缺失中文译文的例句按需补全中文翻译（优先本地词书/原文精准匹配 + AI 缓存，未命中再调用用户配置的 LLM，并可选回写生词本/自定义词书）。
 */
export async function translateExampleWithAi(
  input: VocabTranslateExampleInput
): Promise<VocabTranslateExampleResult> {
  const word = input.word.trim()
  const exampleEn = input.exampleEn.trim().replace(/\s+/g, ' ').slice(0, 1000)
  if (!exampleEn) {
    throw new IpcFailure('VALIDATION', '例句内容不能为空')
  }

  const cacheKey = `${word.toLowerCase()}\n${exampleEn.toLowerCase()}`
  const cacheId = hashTextId(cacheKey)

  if (!input.forceRefresh) {
    try {
      const cachedRaw = aiAnalysisRepo.findAnyModel(
        TARGET_TYPE_EXAMPLE_ZH,
        cacheId,
        EXAMPLE_ZH_PROMPT_VERSION
      )
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw) as { key?: string; exampleZh?: string }
        if (parsed?.key === cacheKey && typeof parsed.exampleZh === 'string' && parsed.exampleZh.trim()) {
          const exampleZh = parsed.exampleZh.trim()
          persistTranslatedExample(input, exampleZh)
          return { exampleZh, cached: true, source: 'ai' }
        }
      }
    } catch {
      // 忽略损坏缓存
    }

    const localHit = lookupLocalExampleZh(exampleEn)
    if (localHit) {
      persistTranslatedExample(input, localHit)
      return { exampleZh: localHit, cached: true, source: 'local' }
    }
  }

  const creds = settingsRepo.getAiCredentials()
  if (!creds.apiKey && !isLocalEndpoint(creds.baseUrl)) {
    throw new IpcFailure(
      'NO_API_KEY',
      '尚未配置 AI 模型，请先点击右上角「设置」填写 API Key 或本地模型地址'
    )
  }

  const reqId = input.requestId || `vexzh_${Date.now()}_${randomUUID().slice(0, 8)}`
  const { signal, release } = bindAgentAbortSignal(reqId)

  let rawResponse: string
  try {
    const userContent = word
      ? `目标词汇：${word}\n英文例句：${exampleEn}`
      : `英文例句：${exampleEn}`
    rawResponse = await withAiSlot(signal, () =>
      completeChat({
        baseUrl: creds.baseUrl,
        apiKey: creds.apiKey,
        model: creds.model,
        messages: [
          { role: 'system', content: EXAMPLE_ZH_SYSTEM_PROMPT },
          { role: 'user', content: userContent }
        ],
        temperature: 0.15,
        maxTokens: isReasoningModel(creds.model) ? undefined : 320,
        signal,
        timeoutMs: 25_000,
        maxRetries: 1
      })
    )
  } finally {
    release()
  }

  const exampleZh = cleanTranslatedExample(rawResponse)
  if (!exampleZh || !/[\u4e00-\u9fff]/.test(exampleZh)) {
    throw new IpcFailure('UPSTREAM', 'AI 未返回有效的中文译文，请重试')
  }

  try {
    aiAnalysisRepo.save(
      TARGET_TYPE_EXAMPLE_ZH,
      cacheId,
      EXAMPLE_ZH_PROMPT_VERSION,
      creds.model,
      JSON.stringify({ key: cacheKey, exampleZh })
    )
    aiAnalysisRepo.prune(2_000)
  } catch {
    // 缓存写入失败不阻断返回
  }

  persistTranslatedExample(input, exampleZh)
  return { exampleZh, cached: false, source: 'ai' }
}
