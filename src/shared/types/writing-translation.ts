/** CET 写作与翻译、手写局域网上传与 OCR 领域类型。 */

// ---- CET-6 写作与翻译 ----

export type WtTaskType = 'writing' | 'translation'

export type WtAiCoachMode = 'outline' | 'grade' | 'polish' | 'chat'

export interface WtChatTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface WtTranslationUnit {
  seq: number
  sentenceCn: string
  skeleton: string
  subordination: string
  grammar: string
  translationEn: string
}

export interface WtWritingData {
  topicSummary: string
  directions: string
  openingSentence: string
  essay: string
  essayCn: string
  breakdowns: string[]
  paragraphGuides: string[]
}

export interface WtTranslationData {
  category: string
  topicSummary: string
  topic: string
  sourceCn: string
  transEn: string
  cohesion: string
  overview: {
    mainIdea: string
    tense: string
    glossary: string
  }
  units: WtTranslationUnit[]
}

export interface WtSetSummary {
  id: string
  level?: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  sessionLabel: string
  title: string
  writingTopicSummary: string
  openingSentence: string
  translationCategory: string
  translationTopicSummary: string
  writingCount: number
  writingLastScore: number | null
  translationCount: number
  translationLastScore: number | null
}

export interface WtSetDetail {
  id: string
  level?: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  sessionLabel: string
  title: string
  writing: WtWritingData
  translation: WtTranslationData
}

export type WtGuideLevel = 'CET4' | 'CET6' | 'all'

export interface WtWordReplacement {
  basic: string
  advanced: string
  collocation: string
  meaning: string
  level?: WtGuideLevel
}

export interface WtConnectorGroup {
  group: string
  level?: WtGuideLevel
  items: { en: string; zh: string }[]
}

export interface WtTemplateItem {
  title: string
  en: string
  zh: string
  level?: WtGuideLevel
  genre?: string
}

export interface WtTranslationThemeGroup {
  theme: string
  level?: WtGuideLevel
  items: { zh: string; en: string; extension: string }[]
}

export interface WtVocabGuide {
  writingReplacements: {
    verbs: WtWordReplacement[]
    adjectives: WtWordReplacement[]
    nouns: WtWordReplacement[]
  }
  connectors: WtConnectorGroup[]
  templates: WtTemplateItem[]
  translationThemes: WtTranslationThemeGroup[]
}

export interface WtStrategyGuide {
  writingRules: string[]
  translationSteps: string[]
  cet4WritingRules?: string[]
  cet4TranslationSteps?: string[]
}

export interface WtDatasetMeta {
  strategyGuide: WtStrategyGuide
  vocabGuide: WtVocabGuide
}

export interface WtSubmissionRecord {
  id: number
  setKey: string
  taskType: WtTaskType
  content: string
  wordCount: number
  durationMs: number
  aiFeedback: string | null
  aiScore: number | null
  aiModel: string | null
  createdAt: string
  updatedAt: string
}

export interface WtSaveSubmissionInput {
  id?: number
  setKey: string
  taskType: WtTaskType
  content: string
  wordCount: number
  durationMs: number
}

export interface WtAiCoachInput {
  setKey: string
  taskType: WtTaskType
  mode: WtAiCoachMode
  userText?: string
  submissionId?: number
  question?: string
  history?: WtChatTurn[]
  requestId?: string
  forceRefresh?: boolean
}

export interface WtAiCoachResult {
  requestId: string
  cached: boolean
  cachedContent?: string
}

export interface WtOcrImageInput {
  imageDataUrl: string
  taskType?: WtTaskType
  setKey?: string
  requestId?: string
}

export interface WtOcrImageResult {
  transcript: string
  diagnosis: string
  rawMarkdown: string
  model: string
}

export interface WtLanUploadSession {
  sessionId: string
  url: string
  urls: string[]
  port: number
  expiresAt: string
  hasMultipleInterfaces: boolean
}

export interface WtLanImagePayload {
  sessionId: string
  imageDataUrl: string
  fileName: string
  byteSize: number
  receivedAt: string
}
