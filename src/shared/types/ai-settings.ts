/** AI 配置、流式协议、解析入参及缓存统计类型。 */
import type { SectionCode } from './common'

// ---- AI & 设置 ----

export interface AiPublicConfig {
  baseUrl: string
  hasKey: boolean
  maskedKey: string
  keyStorageMode?: 'safeStorage' | 'fallback_base64' | 'none'
  model: string
  temperature: number
  visionModel?: string
  visionBaseUrl?: string
  hasVisionKey?: boolean
  maskedVisionKey?: string
  visionKeyStorageMode?: 'safeStorage' | 'fallback_base64' | 'none'
}

export interface AiConfigInput {
  baseUrl?: string
  apiKey?: string
  model?: string
  temperature?: number
  visionModel?: string
  visionBaseUrl?: string
  visionApiKey?: string
}

export interface AiStreamChunk {
  requestId: string
  delta: string
  channel?: 'content' | 'reasoning'
}

export interface AiStreamDone {
  requestId: string
  ok: boolean
  error?: string
}

export interface AiExplainResult {
  requestId: string
  cached: boolean
  cachedContent?: string
  /** 当未命中当前模型缓存但复用其他模型缓存时返回来源模型名 */
  fallbackModel?: string
}

export interface AiExplainQuestionInput {
  questionId: number
  requestId?: string
  forceRefresh?: boolean
  /** 考生实际选择（或误选）的选项（如 'A'），用于针对性干扰项剖析 */
  selectedLabel?: string | null
}

export interface AiAnalyzeTranscriptInput {
  paperId: number
  section: SectionCode
  requestId?: string
  forceRefresh?: boolean
}

export interface AiTestConnectionInput {
  baseUrl?: string
  apiKey?: string
  model?: string
  mode?: 'text' | 'vision'
}

export interface AiPreviewOptionsInput {
  paperId: number
  section: SectionCode
  requestId?: string
  forceRefresh?: boolean
}

// ---- AI 缓存与用量 ----

export interface AiCacheStats {
  count: number
  byteSize: number
  oldestCreatedAt: string | null
}
