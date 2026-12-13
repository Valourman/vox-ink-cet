import { cleanApiKey, formatApiErrorMessage } from '../../../shared/key-sanitizer'
import { swallow } from '../../../shared/swallow'

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } }

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | ChatContentPart[]
}

export interface StreamChatParams {
  baseUrl: string
  apiKey: string
  model: string
  messages: ChatMessage[]
  temperature?: number
  signal?: AbortSignal
  onChunk: (delta: string) => void
  onReasoningChunk?: (delta: string) => void
  requestTimeoutMs?: number
  idleTimeoutMs?: number
  maxRetries?: number
}

export interface CompleteChatParams {
  baseUrl: string
  apiKey: string
  model: string
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  timeoutMs?: number
  maxRetries?: number
}

const DEFAULT_STREAM_REQUEST_TIMEOUT_MS = 45_000
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 45_000
const DEFAULT_COMPLETE_TIMEOUT_MS = 60_000
const DEFAULT_COMPLETE_MAX_TOKENS = 4096
const DEFAULT_REASONING_COMPLETE_MAX_TOKENS = 8192
const DEFAULT_MAX_RETRIES = 2
const BASE_RETRY_DELAY_MS = 800
const MAX_RETRY_DELAY_MS = 4_000
const MAX_NON_SSE_BUFFER_CHARS = 1_048_576

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504])
const NON_RETRYABLE_HTTP_STATUSES = new Set([400, 401, 403, 404])
const NETWORK_TRANSIENT_RE =
  /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|UND_ERR_HEADERS_TIMEOUT|fetch failed|failed to fetch|network ?error|socket hang up/i
const NON_ASCII_HEADER_CHAR_RE = /[^\x21-\x7E]/

const VISION_TEST_IMAGE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const VISION_UNSUPPORTED_DETAIL_RE = /image_url|vision|multimodal|not support|unknown variant/i

class HttpUpstreamError extends Error {
  readonly status: number
  readonly retryAfterMs: number | null

  constructor(status: number, formattedMessage: string, retryAfterMs: number | null) {
    super(`[API_ERROR] ${formattedMessage}`)
    this.name = 'HttpUpstreamError'
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

/**
 * OpenAI 推理 / 新一代模型族（o1 / o3 / o4 / gpt-5）：
 * 必须使用 `max_completion_tokens` 且省略 `temperature`，否则上游直接 HTTP 400。
 */
function isOpenAiReasoningModel(model: string): boolean {
  const normalized = model.trim().toLowerCase()
  const baseName = normalized.split('/').pop() ?? normalized
  return /^(?:o[134]|gpt-5)(?:[-.]|$)/.test(baseName)
}

export function isReasoningModel(model: string): boolean {
  const normalized = model.trim().toLowerCase()
  return (
    isOpenAiReasoningModel(model) ||
    normalized.includes('deepseek-reasoner') ||
    normalized.includes('deepseek-r1') ||
    normalized.includes('qwq') ||
    normalized.includes('qvq')
  )
}

/**
 * 本地推理服务（Ollama / LM Studio / vLLM）通常不校验 API Key。
 * 命中这些地址时允许留空密钥、且不再发送 Authorization 头，
 * 避免「本地免费模型被空 Key 拦在上游之外」。
 */
export function isLocalEndpoint(baseUrl: string): boolean {
  try {
    const parsed = new URL(baseUrl.trim())
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local')
    )
  } catch {
    return false
  }
}

/** 只有需要鉴权时才带 Authorization 头；构造 Header 前校验不含非 ASCII 字符避免 fetch ByteString TypeError */
function buildAuthHeaders(apiKey: string): Record<string, string> {
  if (!apiKey) return {}
  if (NON_ASCII_HEADER_CHAR_RE.test(apiKey)) {
    throw new Error('[CONFIG] API Key 包含非 ASCII 或非法字符，请检查是否混入了中文或特殊符号')
  }
  return { Authorization: `Bearer ${apiKey}` }
}

/**
 * 细分推理模型 token 上限参数：
 * - OpenAI 族（o1/o3/o4/gpt-5）必须使用 `max_completion_tokens`；
 * - DeepSeek/QwQ/QvQ 等非 OpenAI 推理模型及普通模型保留 `max_tokens` 以兼容第三方聚合网关。
 */
function applyTokenLimit(
  payload: Record<string, unknown>,
  model: string,
  maxTokens: number
): void {
  if (isOpenAiReasoningModel(model)) {
    payload.max_completion_tokens = maxTokens
  } else {
    payload.max_tokens = maxTokens
  }
}

export function normalizeBaseUrl(url: string): string {
  const trimmed = url.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('[CONFIG] Base URL 格式不正确，请输入完整的 http/https 地址')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('[CONFIG] Base URL 仅支持 http/https 协议')
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  parsed.pathname = cleanPath.endsWith('/chat/completions')
    ? cleanPath
    : `${cleanPath}/chat/completions`
  return parsed.toString()
}

function isAbortedError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') return true
  const msg = err instanceof Error ? err.message : String(err)
  return msg.startsWith('[ABORTED]')
}

function isNetworkTransientError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  if (
    err.message.startsWith('[API_ERROR]') ||
    err.message.startsWith('[CONFIG]') ||
    err.message.startsWith('[STREAM_ERROR]') ||
    err.message.startsWith('[TIMEOUT]') ||
    err.message.startsWith('[ABORTED]')
  ) {
    return false
  }
  const cause = (err as Error & { cause?: { code?: unknown; message?: unknown } }).cause
  const causeCode = typeof cause?.code === 'string' ? cause.code : ''
  const causeMsg = typeof cause?.message === 'string' ? cause.message : ''

  if (err instanceof TypeError) {
    return (
      NETWORK_TRANSIENT_RE.test(err.message) ||
      NETWORK_TRANSIENT_RE.test(causeCode) ||
      NETWORK_TRANSIENT_RE.test(causeMsg)
    )
  }

  return (
    NETWORK_TRANSIENT_RE.test(err.message) ||
    NETWORK_TRANSIENT_RE.test(causeCode) ||
    NETWORK_TRANSIENT_RE.test(causeMsg)
  )
}

function parseRetryAfterMs(rawHeader: string | null): number | null {
  if (!rawHeader) return null
  const trimmed = rawHeader.trim()
  if (!trimmed) return null
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed)
    return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : null
  }
  const dateMs = Date.parse(trimmed)
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now())
  }
  return null
}

function computeRetryDelayMs(retryIndex: number, err: unknown): number {
  const exponential = Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** retryIndex)
  if (err instanceof HttpUpstreamError && err.retryAfterMs !== null && err.retryAfterMs > 0) {
    return Math.min(MAX_RETRY_DELAY_MS, err.retryAfterMs)
  }
  return exponential
}

function canRetryError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted || isAbortedError(err)) return false
  if (err instanceof HttpUpstreamError) {
    if (NON_RETRYABLE_HTTP_STATUSES.has(err.status)) return false
    return RETRYABLE_HTTP_STATUSES.has(err.status)
  }
  return isNetworkTransientError(err)
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new Error('[ABORTED] 请求已由用户取消'))
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)

    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('[ABORTED] 请求已由用户取消'))
    }

    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function readErrorText(res: Response): Promise<string> {
  let rawText: string
  try {
    rawText = await res.text()
  } catch {
    return ''
  }
  const trimmed = rawText.trim()
  if (!trimmed) return ''
  try {
    const errJson = JSON.parse(trimmed) as { error?: unknown; message?: unknown } | unknown
    if (errJson && typeof errJson === 'object' && !Array.isArray(errJson)) {
      const obj = errJson as { error?: unknown; message?: unknown }
      if (obj.error !== undefined && obj.error !== null) {
        return extractErrorMessage(obj.error)
      }
      if (typeof obj.message === 'string' && obj.message.trim()) {
        return obj.message.trim()
      }
    }
    return trimmed
  } catch {
    return trimmed
  }
}

function extractErrorMessage(errField: unknown): string {
  if (typeof errField === 'string') return errField
  if (errField && typeof errField === 'object' && 'message' in errField) {
    const msg = (errField as { message?: unknown }).message
    if (typeof msg === 'string' && msg) return msg
  }
  return JSON.stringify(errField)
}

function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function extractMessageContentText(
  rawContent: string | Array<{ type?: string; text?: string }> | undefined
): string {
  if (typeof rawContent === 'string') return rawContent
  if (Array.isArray(rawContent)) {
    return rawContent
      .map((part) => (part?.type === 'text' && typeof part.text === 'string' ? part.text : ''))
      .join('')
  }
  return ''
}

export async function streamChat(params: StreamChatParams): Promise<string> {
  const {
    baseUrl,
    apiKey,
    model,
    messages,
    temperature = 0.3,
    signal,
    onChunk,
    onReasoningChunk,
    requestTimeoutMs = DEFAULT_STREAM_REQUEST_TIMEOUT_MS,
    idleTimeoutMs = DEFAULT_STREAM_IDLE_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES
  } = params

  const sanitizedKey = cleanApiKey(apiKey)
  if (!sanitizedKey && !isLocalEndpoint(baseUrl)) {
    throw new Error('[CONFIG] 未配置 API Key，请先在设置中填写')
  }

  const authHeaders = buildAuthHeaders(sanitizedKey)
  const endpoint = normalizeBaseUrl(baseUrl)
  const payload: Record<string, unknown> = {
    model,
    messages,
    stream: true
  }
  if (!isOpenAiReasoningModel(model) && temperature !== undefined) {
    payload.temperature = temperature
  }

  const totalAttempts = Math.max(0, maxRetries) + 1

  for (let attempt = 0; attempt < totalAttempts; attempt++) {
    if (signal?.aborted) {
      throw new Error('[ABORTED] 请求已由用户取消')
    }

    let hasEmittedChunk = false
    let abortReason: 'aborted' | 'timeout' | null = null
    const attemptController = new AbortController()
    let requestTimer: ReturnType<typeof setTimeout> | null = null
    let idleTimer: ReturnType<typeof setTimeout> | null = null

    const clearRequestTimer = (): void => {
      if (requestTimer !== null) {
        clearTimeout(requestTimer)
        requestTimer = null
      }
    }

    const clearIdleTimer = (): void => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
    }

    const triggerTimeout = (): void => {
      if (abortReason === null) {
        abortReason = 'timeout'
        attemptController.abort()
      }
    }

    const resetIdleTimer = (): void => {
      clearIdleTimer()
      if (Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0) {
        idleTimer = setTimeout(triggerTimeout, idleTimeoutMs)
      }
    }

    const onExternalAbort = (): void => {
      abortReason = 'aborted'
      attemptController.abort()
    }
    signal?.addEventListener('abort', onExternalAbort, { once: true })

    if (Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0) {
      requestTimer = setTimeout(triggerTimeout, requestTimeoutMs)
    }

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        },
        body: JSON.stringify(payload),
        signal: attemptController.signal
      })

      if (!res.ok) {
        const errText = await readErrorText(res)
        clearRequestTimer()
        const formatted = formatApiErrorMessage(res.status, errText, baseUrl)
        const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after') ?? null)
        throw new HttpUpstreamError(res.status, formatted, retryAfterMs)
      }

      clearRequestTimer()

      const contentType = res.headers?.get?.('content-type')?.toLowerCase() ?? ''
      const isJsonContentType = contentType.includes('application/json')

      const consumeNonSsePayload = (rawPayload: string, strictJson: boolean): string => {
        const trimmed = rawPayload.trim()
        if (!trimmed) return ''
        let parsed: {
          error?: unknown
          choices?: Array<{
            message?: {
              content?: string | Array<{ type?: string; text?: string }>
              reasoning_content?: string
              reasoning?: string
            }
            delta?: {
              content?: string
              reasoning_content?: string
              reasoning?: string
            }
          }>
        }
        try {
          parsed = JSON.parse(trimmed) as typeof parsed
        } catch {
          if (strictJson) {
            throw new Error('[STREAM_ERROR] 服务器返回了无法解析的 JSON 响应')
          }
          throw new Error('[STREAM_ERROR] 服务器返回了非预期的非流式响应，请检查 Base URL 或代理配置')
        }
        if (parsed && parsed.error) {
          throw new Error(`[API_ERROR] ${extractErrorMessage(parsed.error)}`)
        }
        const choice = parsed?.choices?.[0]
        const reasoning =
          choice?.message?.reasoning_content ??
          choice?.message?.reasoning ??
          choice?.delta?.reasoning_content ??
          choice?.delta?.reasoning
        if (typeof reasoning === 'string' && reasoning) {
          hasEmittedChunk = true
          onReasoningChunk?.(reasoning)
        }
        const text =
          extractMessageContentText(choice?.message?.content) ||
          (typeof choice?.delta?.content === 'string' ? choice.delta.content : '')
        if (text) {
          hasEmittedChunk = true
          onChunk(text)
        }
        return text
      }

      if (!res.body) {
        if (isJsonContentType && typeof res.text === 'function') {
          return consumeNonSsePayload(await res.text(), true)
        }
        throw new Error('[STREAM_ERROR] 服务器响应体为空')
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder('utf-8')
      let buffer = ''
      let fullText = ''
      let seenDataLine = false
      let seenSseControlOrComment = false
      let eventDataLines: string[] = []
      let nonSseText = ''

      let rejectAbort: ((err: Error) => void) | null = null
      const abortPromise = new Promise<never>((_resolve, reject) => {
        rejectAbort = reject
      })
      abortPromise.catch(swallow('openai.abortRace'))

      const onAttemptAbort = (): void => {
        reader.cancel().catch(swallow('openai.readerCancel'))
        rejectAbort?.(
          abortReason === 'timeout'
            ? new Error('[TIMEOUT] 请求超时，上游模型长时间未响应，请检查网络或切换模型')
            : new Error('[ABORTED] 请求已由用户取消')
        )
      }
      attemptController.signal.addEventListener('abort', onAttemptAbort, { once: true })

      const dispatchEventData = (): boolean => {
        if (eventDataLines.length === 0) return false
        const joined = eventDataLines.join('\n').trim()
        eventDataLines = []
        if (!joined) return false
        if (joined === '[DONE]') return true

        let data: {
          error?: unknown
          choices?: Array<{
            delta?: {
              content?: string
              reasoning_content?: string
              reasoning?: string
            }
            message?: {
              content?: string | Array<{ type?: string; text?: string }>
              reasoning_content?: string
              reasoning?: string
            }
          }>
        }
        try {
          data = JSON.parse(joined) as typeof data
        } catch {
          // 忽略非 JSON SSE 数据帧
          return false
        }

        if (data && data.error) {
          throw new Error(`[API_ERROR] ${extractErrorMessage(data.error)}`)
        }

        const choice = data?.choices?.[0]
        const deltaObj = choice?.delta
        const reasoningDelta =
          deltaObj?.reasoning_content ??
          deltaObj?.reasoning ??
          choice?.message?.reasoning_content ??
          choice?.message?.reasoning
        if (reasoningDelta) {
          hasEmittedChunk = true
          resetIdleTimer()
          onReasoningChunk?.(reasoningDelta)
        }

        const contentDelta =
          deltaObj?.content ?? extractMessageContentText(choice?.message?.content)
        if (contentDelta) {
          hasEmittedChunk = true
          resetIdleTimer()
          fullText += contentDelta
          onChunk(contentDelta)
        }
        return false
      }

      const processLine = (line: string): boolean => {
        // 空行（即 \r?\n\r?\n 分隔符）：聚合当前事件的全部多行 data: 并解析
        if (line === '') {
          return dispatchEventData()
        }

        // SSE 注释行（如 : keep-alive / : OPENROUTER PROCESSING）：立即重置空闲超时
        if (line.startsWith(':')) {
          seenSseControlOrComment = true
          resetIdleTimer()
          return false
        }

        // SSE 控制字段（event / id / retry）：视为合法帧，重置空闲超时
        if (
          line.startsWith('event:') ||
          line.startsWith('id:') ||
          line.startsWith('retry:')
        ) {
          seenSseControlOrComment = true
          resetIdleTimer()
          return false
        }

        if (line.startsWith('data:')) {
          seenDataLine = true
          resetIdleTimer()
          const rawField = line.slice(5)
          const value = rawField.startsWith(' ') ? rawField.slice(1) : rawField
          if (value.trim() === '[DONE]') {
            dispatchEventData()
            return true
          }
          // 兼容少数不发空行的代理：若先前已累积出完整独立 JSON 对象，先派发再接收下一帧
          if (eventDataLines.length > 0 && tryParseJsonObject(eventDataLines.join('\n'))) {
            dispatchEventData()
          }
          eventDataLines.push(value)
          return false
        }

        if (!seenDataLine && nonSseText.length < MAX_NON_SSE_BUFFER_CHARS) {
          nonSseText += (nonSseText ? '\n' : '') + line
        }
        return false
      }

      try {
        resetIdleTimer()
        if (attemptController.signal.aborted) {
          throw abortReason === 'timeout'
            ? new Error('[TIMEOUT] 请求超时，上游模型长时间未响应，请检查网络或切换模型')
            : new Error('[ABORTED] 请求已由用户取消')
        }

        if (isJsonContentType) {
          let rawJsonBody = ''
          while (true) {
            const { done, value } = await Promise.race([reader.read(), abortPromise])
            if (done) break
            resetIdleTimer()
            rawJsonBody += decoder.decode(value, { stream: true })
          }
          rawJsonBody += decoder.decode()
          return consumeNonSsePayload(rawJsonBody, true)
        }

        while (true) {
          const { done, value } = await Promise.race([reader.read(), abortPromise])
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split(/\r?\n/)
          buffer = lines.pop() ?? ''

          for (const line of lines) {
            if (processLine(line)) {
              reader.cancel().catch(swallow('openai.readerCancel'))
              return fullText
            }
          }
        }

        // 冲洗多字节 UTF-8 尾块、末尾无换行的最后一行以及尚未遇到空行的尾事件
        buffer += decoder.decode()
        if (buffer) {
          for (const line of buffer.split(/\r?\n/)) {
            if (processLine(line)) {
              reader.cancel().catch(swallow('openai.readerCancel'))
              return fullText
            }
          }
        }
        if (dispatchEventData()) {
          reader.cancel().catch(swallow('openai.readerCancel'))
          return fullText
        }

        // 全流未收到任何 data: 行但存在非空文本：解析检查 error 或非流式 choices[0].message.content
        if (!seenDataLine && nonSseText.trim()) {
          if (seenSseControlOrComment) {
            const maybeObj = tryParseJsonObject(nonSseText)
            if (maybeObj) {
              return consumeNonSsePayload(nonSseText, false)
            }
          } else {
            return consumeNonSsePayload(nonSseText, false)
          }
        }
      } finally {
        attemptController.signal.removeEventListener('abort', onAttemptAbort)
        try {
          reader.releaseLock()
        } catch {
          // ignore if stream already released
        }
      }

      return fullText
    } catch (err: unknown) {
      let normalizedErr: unknown = err
      if (abortReason === 'aborted' || signal?.aborted) {
        normalizedErr = new Error('[ABORTED] 请求已由用户取消')
      } else if (abortReason === 'timeout') {
        normalizedErr = new Error('[TIMEOUT] 请求超时，上游模型长时间未响应，请检查网络或切换模型')
      }

      if (!hasEmittedChunk && attempt < totalAttempts - 1 && canRetryError(normalizedErr, signal)) {
        const delayMs = computeRetryDelayMs(attempt, normalizedErr)
        await sleepWithAbort(delayMs, signal)
        continue
      }

      throw normalizedErr
    } finally {
      clearRequestTimer()
      clearIdleTimer()
      signal?.removeEventListener('abort', onExternalAbort)
    }
  }

  throw new Error('[STREAM_ERROR] 流式请求失败')
}

export async function completeChat(params: CompleteChatParams): Promise<string> {
  const {
    baseUrl,
    apiKey,
    model,
    messages,
    temperature = 0.1,
    maxTokens,
    signal,
    timeoutMs = DEFAULT_COMPLETE_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES
  } = params

  const sanitizedKey = cleanApiKey(apiKey)
  if (!sanitizedKey && !isLocalEndpoint(baseUrl)) {
    throw new Error('[CONFIG] 未配置 API Key，请先在设置中填写')
  }

  const authHeaders = buildAuthHeaders(sanitizedKey)
  const endpoint = normalizeBaseUrl(baseUrl)
  const effectiveMaxTokens =
    maxTokens ??
    (isReasoningModel(model) ? DEFAULT_REASONING_COMPLETE_MAX_TOKENS : DEFAULT_COMPLETE_MAX_TOKENS)
  const payload: Record<string, unknown> = {
    model,
    messages,
    stream: false
  }
  applyTokenLimit(payload, model, effectiveMaxTokens)
  if (!isOpenAiReasoningModel(model) && temperature !== undefined) {
    payload.temperature = temperature
  }

  const totalAttempts = Math.max(0, maxRetries) + 1

  for (let attempt = 0; attempt < totalAttempts; attempt++) {
    if (signal?.aborted) {
      throw new Error('[ABORTED] 请求已由用户取消')
    }

    let abortReason: 'aborted' | 'timeout' | null = null
    const attemptController = new AbortController()
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null

    const onExternalAbort = (): void => {
      abortReason = 'aborted'
      attemptController.abort()
    }
    signal?.addEventListener('abort', onExternalAbort, { once: true })

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        if (abortReason === null) {
          abortReason = 'timeout'
          attemptController.abort()
        }
      }, timeoutMs)
    }

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        },
        body: JSON.stringify(payload),
        signal: attemptController.signal
      })

      if (!res.ok) {
        const errText = await readErrorText(res)
        const formatted = formatApiErrorMessage(res.status, errText, baseUrl)
        const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after') ?? null)
        throw new HttpUpstreamError(res.status, formatted, retryAfterMs)
      }

      const rawText = await res.text()
      let data: {
        error?: unknown
        choices?: Array<{
          message?: { content?: string | Array<{ type?: string; text?: string }> }
        }>
      }
      try {
        data = JSON.parse(rawText) as typeof data
      } catch {
        throw new Error('[STREAM_ERROR] 服务器返回了无法解析的 JSON 响应')
      }
      if (data && data.error) {
        throw new Error(`[API_ERROR] ${extractErrorMessage(data.error)}`)
      }

      return extractMessageContentText(data.choices?.[0]?.message?.content)
    } catch (err: unknown) {
      let normalizedErr: unknown = err
      if (abortReason === 'aborted' || signal?.aborted) {
        normalizedErr = new Error('[ABORTED] 请求已由用户取消')
      } else if (abortReason === 'timeout') {
        normalizedErr = new Error('[TIMEOUT] 请求超时，上游模型长时间未响应，请检查网络或切换模型')
      }

      if (attempt < totalAttempts - 1 && canRetryError(normalizedErr, signal)) {
        const delayMs = computeRetryDelayMs(attempt, normalizedErr)
        await sleepWithAbort(delayMs, signal)
        continue
      }

      throw normalizedErr
    } finally {
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer)
      }
      signal?.removeEventListener('abort', onExternalAbort)
    }
  }

  throw new Error('[API_ERROR] 请求失败')
}

export async function testConnection(config: {
  baseUrl: string
  apiKey: string
  model: string
  mode?: 'text' | 'vision'
}): Promise<{ ok: boolean; message: string }> {
  const mode = config.mode === 'vision' ? 'vision' : 'text'
  const timeoutMs = mode === 'vision' ? 15_000 : 12_000

  try {
    const sanitizedKey = cleanApiKey(config.apiKey)
    if (!sanitizedKey && !isLocalEndpoint(config.baseUrl)) {
      return { ok: false, message: '未输入有效的 API Key' }
    }

    const authHeaders = buildAuthHeaders(sanitizedKey)
    const endpoint = normalizeBaseUrl(config.baseUrl)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)

    const messages: ChatMessage[] =
      mode === 'vision'
        ? [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Reply with OK.' },
                { type: 'image_url', image_url: { url: VISION_TEST_IMAGE_DATA_URL } }
              ]
            }
          ]
        : [{ role: 'user', content: 'Hi' }]

    try {
      // 探活只需极小输出；推理模型不接受 max_tokens / 极小 max_completion_tokens，
      // 对它们直接省略 token 上限，靠 12~15s 超时兜底。
      const probePayload: Record<string, unknown> = {
        model: config.model,
        messages,
        stream: false
      }
      if (!isReasoningModel(config.model)) {
        probePayload.max_tokens = 5
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        },
        body: JSON.stringify(probePayload),
        signal: controller.signal
      })

      if (res.ok) {
        const rawText = await res.text()
        const parsed = tryParseJsonObject(rawText)
        if (!parsed) {
          return {
            ok: false,
            message: '接口返回了非 JSON 响应（可能被代理/门户劫持或 Base URL 地址有误），请检查配置'
          }
        }
        if (parsed.error !== undefined && parsed.error !== null) {
          const detail = extractErrorMessage(parsed.error)
          if (mode === 'vision' && VISION_UNSUPPORTED_DETAIL_RE.test(detail)) {
            return {
              ok: false,
              message: `当前模型不支持图像识别，请更换支持多模态的视觉模型（${detail}）`
            }
          }
          return { ok: false, message: formatApiErrorMessage(res.status, detail, config.baseUrl) }
        }
        return {
          ok: true,
          message: mode === 'vision' ? '视觉模型连接成功！支持图像识别' : '连接成功！API 配置有效'
        }
      }

      const detail = await readErrorText(res)

      if (mode === 'vision' && VISION_UNSUPPORTED_DETAIL_RE.test(detail)) {
        return {
          ok: false,
          message: `当前模型不支持图像识别，请更换支持多模态的视觉模型（${detail}）`
        }
      }

      const formatted = formatApiErrorMessage(res.status, detail, config.baseUrl)
      return { ok: false, message: formatted }
    } finally {
      clearTimeout(timeout)
    }
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      const sec = Math.round(timeoutMs / 1000)
      return { ok: false, message: `连接超时（${sec}秒），请检查网络或代理地址` }
    }
    const rawMsg = err instanceof Error ? err.message : String(err)
    return { ok: false, message: rawMsg.replace(/^\[[A-Z0-9_]+\]\s*/, '').trim() || rawMsg }
  }
}
