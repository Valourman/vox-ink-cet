/** 错题本、生词本、考纲词书背诵中心、自定义词书与在线发音类型。 */
import type { ExamLevel, MasteredLevel, OptionItem, SectionCode } from './common'

// ---- 错题本 ----

/** 错题标签预置项（8 项，渲染端与统计聚合共用，不要各写一份） */
export const WRONGBOOK_PRESET_TAGS = [
  '词汇卡壳',
  '连读弱读',
  '长难句卡顿',
  '审题漏看',
  '原词陷阱',
  '同义替换误判',
  '主体/态度误判',
  '记忆/信号漏听'
] as const

export type WrongBookPresetTag = (typeof WRONGBOOK_PRESET_TAGS)[number]

/** 旧版 5 项错因标签到新版 8 项标签的无损归并映射 */
export const LEGACY_WRONGBOOK_TAG_ALIAS: Record<string, WrongBookPresetTag> = {
  词汇: '词汇卡壳',
  长难句: '长难句卡顿',
  粗心: '审题漏看',
  背景知识: '记忆/信号漏听'
}

/** 归一化错因标签（自动将旧标签归并至新版标签，自定义标签原样保留） */
export function normalizeWrongBookTag(tag: string): string {
  const trimmed = tag.trim()
  return LEGACY_WRONGBOOK_TAG_ALIAS[trimmed] ?? trimmed
}

export interface WrongBookQuery {
  level?: ExamLevel
  mastered?: MasteredLevel
  tag?: string
  section?: SectionCode
  limit?: number
  offset?: number
}

export interface WrongBookItem {
  questionId: number
  qNo: number
  paperTitle: string
  section: SectionCode
  stem: string | null
  options: OptionItem[]
  answerLabel: string
  wrongCount: number
  lastWrongAt: string
  mastered: MasteredLevel
  note: string | null
  tags: string[]
  /** 扩展可选字段（供列表页展示历史误选、解析与原音复听，向后兼容） */
  paperId?: number
  lastSelectedLabel?: string | null
  explanation?: string | null
  audioUrl?: string | null
  audioStartMs?: number | null
  audioEndMs?: number | null
}

// ---- 生词本 ----

export type VocabLevel = 'basic' | 'cet4' | 'cet6' | 'advanced' | 'phrase'

export interface VocabAddInput {
  word: string
  definition: string
  phonetic?: string | null
  sourceQuestionId?: number | null
  sourceContext?: string | null
  sourceContextZh?: string | null
}

export interface VocabBatchAddResult {
  added: number
  skipped: number
}

export interface VocabItem {
  id: number
  word: string
  phonetic: string | null
  definition: string
  sourceQuestionId: number | null
  sourceContext?: string | null
  sourceContextZh?: string | null
  srsEase: number
  srsIntervalDays: number
  srsReps: number
  srsDueAt: string | null
  createdAt: string
}

export interface VocabLookupWordbookHit {
  bookId: WordbookId
  title: string
  status: WordbookStatus | 'new'
  srsReps: number
  srsIntervalDays: number
}

export type VocabLookupSource = 'dict' | 'ai'

export interface VocabLookupResult {
  found: boolean
  word: string
  phonetic?: string | null
  definition?: string | null
  level?: VocabLevel | null
  matchedFrom?: string | null
  source?: VocabLookupSource
  contextNote?: string | null
  exampleEn?: string | null
  exampleZh?: string | null
  aiCached?: boolean
  aiAvailable?: boolean
  /** 该词在个人生词本中的熟练度（已在生词本时才有） */
  personal?: { mastered: boolean; srsReps: number; srsIntervalDays: number } | null
  /** 该词命中的考纲词书与进度（词书与生词本双向互通） */
  wordbooks?: VocabLookupWordbookHit[]
  /** 历史累计查词次数（命中词典并记录足迹时返回） */
  lookupCount?: number
}

export interface VocabLookupInput {
  word: string
  sourceType?: string
  sourceId?: number
  contextEn?: string
  contextZh?: string
}

export interface WordLookupHistoryItem {
  id: number
  word: string
  wordLower: string
  phonetic: string | null
  definition: string
  lookupCount: number
  lastSourceType: string | null
  lastSourceId: number | null
  lastContextEn: string | null
  lastContextZh: string | null
  firstLookedAt: string
  lastLookedAt: string
  inPersonalVocab: boolean
}

export interface WordLookupHistoryQuery {
  sort?: 'freq_desc' | 'recent' | 'oldest' | 'alpha'
  onlyNotSaved?: boolean
  search?: string
  limit?: number
}

export interface VocabLookupAiInput {
  word: string
  context?: string | null
  requestId?: string
  forceRefresh?: boolean
}

export interface VocabTranslateExampleInput {
  word: string
  exampleEn: string
  vocabId?: number
  bookId?: WordbookId
  requestId?: string
  forceRefresh?: boolean
}

export interface VocabTranslateExampleResult {
  exampleZh: string
  cached: boolean
  source: 'local' | 'ai'
}

export interface OptionScanWord {
  word: string
  phonetic: string | null
  definition: string
  level: VocabLevel
  occurrences: number
  firstQuestionId: number
  firstQNo: number
  firstSection: SectionCode
  qNos: number[]
  sampleOption: string
  inVocab: boolean
  mastered: boolean
}

export interface QuestionOptionFocus {
  questionId: number
  qNo: number
  section: SectionCode
  /** 同一题 4 个选项共有的骨架词元（小写原型），开启差异焦点模式时柔和淡化 */
  sharedTokens: string[]
  /** 每个选项各自独有的核心差异实词（key 为 label 如 'A'，value 为原始/小写词形列表） */
  focusByLabel: Record<string, string[]>
}

export interface PaperOptionScanResult {
  paperId: number
  words: OptionScanWord[]
  focusByQuestion: Record<number, QuestionOptionFocus>
}

export interface VocabReviewInput {
  id: number
  /** SM-2 评分: 0 (黑屏/完全遗忘) 到 5 (秒答/完美记忆) */
  rating: number
  durationMs?: number
}

export interface VocabQuery {
  filter?: 'all' | 'due' | 'mastered' | 'learning'
  search?: string
}

// ---- 考纲词书背诵中心 ----

export type BuiltinWordbookId = 'cet4_core' | 'cet6_core' | 'cet_phrases'

export type WordbookId = string

export type WordbookLevel = 'CET4' | 'CET6' | 'ALL' | 'CUSTOM'

export type WordbookCardMode =
  | 'flashcard'
  | 'choice'
  | 'spelling'
  | 'reverse_choice'
  | 'listen_choice'
  | 'context_cloze'

export type WordbookStudyMode = WordbookCardMode | 'mixed'

export type SrsCurvePreset = 'standard' | 'ebbinghaus' | 'sprint' | 'relaxed'

export type VocabOrderPolicy = 'freq_desc' | 'sequential' | 'random' | 'hard_first'

export type VocabQueuePolicy =
  | 'review_first'
  | 'new_first'
  | 'interleave'
  | 'review_only'
  | 'new_only'

export type VocabRequeuePolicy = 'immediate' | 'end_of_session' | 'none'

export interface VocabStudyMethod {
  id: string
  name: string
  description: string
  isPreset: boolean
  mode: WordbookStudyMode
  mixedModes: WordbookCardMode[]
  orderPolicy: VocabOrderPolicy
  queuePolicy: VocabQueuePolicy
  sessionSize: number
  srsPreset: SrsCurvePreset
  requeuePolicy: VocabRequeuePolicy
  autoAddWrongToPersonal: boolean
  autoAdvanceOnCorrect: boolean
  showPhoneticOnFront: boolean
  showExampleOnFront: boolean
  createdAt?: string
  updatedAt?: string
}

export type WordbookStatus = 'learning' | 'mastered' | 'familiar'

export interface WordbookSummary {
  id: WordbookId
  title: string
  subtitle: string
  level: WordbookLevel
  totalWords: number
  learnedCount: number
  masteredCount: number
  familiarCount: number
  dueTodayCount: number
  remainingNewToday: number
  dailyNewLimit: number
  isCustom?: boolean
  createdAt?: string
  updatedAt?: string
}

export interface WordbookChoiceOption {
  word: string
  definition: string
}

export interface WordbookWordCard {
  bookId: WordbookId
  word: string
  phonetic: string
  pos: string
  definition: string
  examFreq: number
  isHighFreq: boolean
  exampleEn?: string
  exampleZh?: string
  sourcePaper?: string
  status: WordbookStatus | 'new'
  srsEase: number
  srsIntervalDays: number
  srsReps: number
  srsDueAt: string | null
  isNew: boolean
  choices?: WordbookChoiceOption[]
  cardMode?: WordbookCardMode
  personalId?: number
}

export interface WordbookStartSessionInput {
  bookId: WordbookId
  mode: WordbookStudyMode
  limit?: number
  extraNew?: boolean
  orderPolicy?: VocabOrderPolicy
  queuePolicy?: VocabQueuePolicy
  mixedModes?: WordbookCardMode[]
  srsPreset?: SrsCurvePreset
}

export interface WordbookSessionResult {
  book: WordbookSummary
  mode: WordbookStudyMode
  queue: WordbookWordCard[]
}

export interface WordbookReviewInput {
  bookId: WordbookId
  word: string
  rating: number
  durationMs?: number
  srsPreset?: SrsCurvePreset
}

export interface WordbookReviewResult {
  bookId: WordbookId
  word: string
  status: WordbookStatus
  srsEase: number
  srsIntervalDays: number
  srsReps: number
  srsDueAt: string | null
}

// ---- 自定义词书与在线发音 ----

export interface CustomWordbookCreateInput {
  title: string
  subtitle?: string
  level?: WordbookLevel
}

export interface CustomWordbookUpdateInput {
  bookId: WordbookId
  title: string
  subtitle?: string
  level?: WordbookLevel
}

export interface CustomWordbookEntryInput {
  word: string
  phonetic?: string
  pos?: string
  definition: string
  examFreq?: number
  exampleEn?: string | null
  exampleZh?: string | null
}

export interface CustomWordbookEntryItem {
  id: number
  bookId: WordbookId
  word: string
  phonetic: string
  pos: string
  definition: string
  examFreq: number
  exampleEn: string | null
  exampleZh: string | null
  sortOrder: number
  status: WordbookStatus | 'new'
  srsReps: number
  srsIntervalDays: number
  srsDueAt: string | null
  createdAt: string
}

export interface CustomWordbookListEntriesQuery {
  bookId: WordbookId
  search?: string
  limit?: number
  offset?: number
}

export interface CustomWordbookListEntriesResult {
  total: number
  entries: CustomWordbookEntryItem[]
}

export interface CustomWordbookImportCandidate {
  word: string
  phonetic: string
  pos: string
  definition: string
  exampleEn?: string | null
  exampleZh?: string | null
  dictMatched: boolean
  missingDefinition: boolean
}

export interface CustomWordbookImportParseResult {
  items: CustomWordbookImportCandidate[]
  totalLines: number
  dictMatchedCount: number
  missingDefinitionCount: number
  duplicateCount: number
  skippedCount: number
}

export interface CustomWordbookPickFileResult {
  canceled: boolean
  fileName?: string
  format?: 'txt' | 'csv' | 'tsv' | 'json'
  rawText?: string
}

export interface CustomWordbookImportResult {
  added: number
  updated: number
  skipped: number
  totalInBook: number
}

export interface CustomWordbookImportFromPersonalInput {
  bookId: WordbookId
  filter: 'all' | 'due' | 'learning' | 'mastered'
}

export interface CustomWordbookExportResult {
  canceled: boolean
  filePath?: string
  count?: number
}

export type PronounceAccent = 'us' | 'uk'

export type PronounceEngineMode = 'hybrid' | 'offline'

export type PronounceKind = 'word' | 'sentence'

/** 例句在线 TTS 偏好源：auto 自动优选 / google / edge / baidu / ai */
export type PronounceSentenceProvider = 'auto' | 'google' | 'edge' | 'baidu' | 'ai'

export type PronounceResolveSource =
  | 'cache'
  | 'online'
  | 'online-dict'
  | 'online-neural'
  | 'online-tts'
  | 'unavailable'

export interface PronounceResolveInput {
  text: string
  accent: PronounceAccent
  /** 朗读内容类型：单词走词典真人优先，例句走多源自然 TTS（默认 'word'） */
  kind?: PronounceKind
  /** 例句在线 TTS 偏好源（默认 'auto'） */
  provider?: PronounceSentenceProvider
  /** 可选指定在线音色（如 Edge Neural 音色或 OpenAI TTS voice） */
  voice?: string
}

export interface PronounceResolveResult {
  audioUrl: string | null
  cached: boolean
  source: PronounceResolveSource
  /** 实际命中的上游标识（如 'youdao' | 'google' | 'edge' | 'baidu' | 'ai'） */
  provider?: string
}

export interface PronouncePrefetchInput {
  texts: string[]
  accent: PronounceAccent
  kind?: PronounceKind
  provider?: PronounceSentenceProvider
  voice?: string
}

export interface PronounceCacheStats {
  count: number
  byteSize: number
  cacheDir: string
}
