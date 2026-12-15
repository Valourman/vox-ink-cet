/** 主进程 / 渲染进程共享的领域类型。字段命名与数据库列保持一一对应。 */
import type { TopicCode } from '../topics'

export type ExamLevel = 'CET4' | 'CET6'

export type SectionCode = 'A' | 'B' | 'C'

/** 题型码：news 新闻报道(CET4) / long_conversation 长对话 / passage 听力篇章 / lecture 讲座讲话(CET6) */
export type QuestionType = 'news' | 'long_conversation' | 'passage' | 'lecture'

export type AttemptMode = 'mock' | 'practice' | 'review'

/** 题干来源：printed 原卷印出 / asr 语音识别生成 / null 无题干 */
export type StemSource = 'printed' | 'asr'

export type OptionLabel = 'A' | 'B' | 'C' | 'D'

/** 错题掌握度：0 未掌握 / 1 模糊 / 2 已掌握 */
export type MasteredLevel = 0 | 1 | 2

export interface OptionItem {
  label: string
  content: string
}

/** CET4 各 Section 的展示标题 */
export const CET4_SECTION_TITLES: Record<SectionCode, string> = {
  A: 'Section A 新闻报道',
  B: 'Section B 长对话',
  C: 'Section C 听力篇章'
}

/** CET6 各 Section 的展示标题 */
export const CET6_SECTION_TITLES: Record<SectionCode, string> = {
  A: 'Section A 长对话',
  B: 'Section B 听力篇章',
  C: 'Section C 讲座讲话'
}

/** 各 Section 的展示标题，默认兼容 CET6 */
export const SECTION_TITLES: Record<SectionCode, string> = CET6_SECTION_TITLES

/** 题型码的中文标题，统计图表与筛选器共用 */
export const QUESTION_TYPE_TITLES: Record<QuestionType, string> = {
  news: '新闻报道',
  long_conversation: '长对话',
  passage: '听力篇章',
  lecture: '讲座讲话'
}

/** Section 与题型的固定对应关系（默认兼容 CET6） */
export const SECTION_QUESTION_TYPE: Record<SectionCode, QuestionType> = {
  A: 'long_conversation',
  B: 'passage',
  C: 'lecture'
}

/** CET4 各 Section 对应题型 */
export const CET4_SECTION_QUESTION_TYPE: Record<SectionCode, QuestionType> = {
  A: 'news',
  B: 'long_conversation',
  C: 'passage'
}

/** CET6 各 Section 对应题型 */
export const CET6_SECTION_QUESTION_TYPE: Record<SectionCode, QuestionType> = SECTION_QUESTION_TYPE

/** 按考试级别与 Section 取题型 */
export function getSectionQuestionType(level: ExamLevel, section: SectionCode): QuestionType {
  return level === 'CET4' ? CET4_SECTION_QUESTION_TYPE[section] : CET6_SECTION_QUESTION_TYPE[section]
}

/** 按考试级别与 Section 取完整标题（如 "Section A 长对话"） */
export function getSectionTitle(level: ExamLevel, section: SectionCode): string {
  return level === 'CET4' ? CET4_SECTION_TITLES[section] : CET6_SECTION_TITLES[section]
}

/** 按考试级别与 Section 取简短题型名（如 "长对话"） */
export function getSectionShortTitle(level: ExamLevel, section: SectionCode): string {
  return QUESTION_TYPE_TITLES[getSectionQuestionType(level, section)]
}

export type ListeningDifficultyLevel = 1 | 2 | 3 | 4 | 5

export interface ListeningDifficultyMeta {
  wpm: number
  hardWordRatio: number
  avgSentenceWords: number
}

export interface PaperSummary {
  id: number
  year: number
  month: number
  setNo: number
  title: string
  level?: string
  questionCount: number
  durationMs: number | null
  /** 该卷最近一次已提交作答的估算分（0-248.5），未做过为 null */
  lastScore: number | null
  /** 该卷已提交的作答次数 */
  attemptCount: number
  /** 同级别同考期音频重复提示（如 "音频同第 1 套"） */
  duplicateAudioOfTitle?: string | null
  /** 听力综合难度等级（1 偏易 ~ 5 偏难） */
  difficultyLevel?: ListeningDifficultyLevel | null
  /** 听力难度指标明细 */
  difficultyMeta?: ListeningDifficultyMeta | null
}

export interface ListeningLoopHistoryItem {
  id: number
  paperId: number
  paperTitle: string
  level: ExamLevel
  section: SectionCode | string
  startMs: number
  endMs: number
  excerptEn: string
  excerptZh: string | null
  loopCount: number
  createdAt: string
  updatedAt: string
}

export interface RecordListeningLoopInput {
  paperId: number
  section: string
  startMs: number
  endMs: number
  excerptEn: string
  excerptZh?: string | null
}

export interface PaperDetail {
  paper: PaperSummary
  audio: AudioAssetInfo | null
  sections: SectionGroup[]
}

/**
 * 波形峰值载荷。`peaks` 是每桶绝对值最大值，`rms` 是均方根。
 *
 * 画波形必须用 `rms`：实测 `peaks` 有 27% 的桶顶到 1.0，画出来是一块实心方块，
 * 没有包络信息；`rms` 才有可辨识的起伏。
 */
export interface PeaksPayload {
  /** 采样点数，通常 800 */
  points: number
  sampleRate: number
  durationMs: number
  peaks: number[]
  rms: number[]
}

export interface AudioAssetInfo {
  id: number
  /** 协议音频 URL（cet6-audio://...），由主进程服务层统一装配；文件未就位时为 null */
  audioUrl: string | null
  /** 脱敏文件名（仅用于报错展示，不包含宿主机绝对路径） */
  fileName?: string | null
  durationMs: number
  /** 波形峰值缓存；为 null 时渲染进程需自行解码（27 分钟音频约 6–8 秒） */
  peaks: PeaksPayload | null
}

export interface SectionGroup {
  code: SectionCode
  /** 如 'Section A 长对话' */
  title: string
  questions: QuestionDetail[]
  transcripts: TranscriptLine[]
}

export interface QuestionDetail {
  id: number
  qNo: number
  type: QuestionType
  /** CET6 听力题干只在音频中朗读，试卷只印选项，故可为 null */
  stem: string | null
  /** 题干来源：printed 原卷印出 / asr 语音识别生成 / null 无题干 */
  stemSource: StemSource | null
  options: OptionItem[]
  audioStartMs: number | null
  audioEndMs: number | null
  /** 注意：作答前不下发 answerLabel，防止 DevTools 偷看 */
}

export interface TranscriptLine {
  id: number
  seq: number
  speaker: string | null
  textEn: string
  textZh: string | null
  startMs: number
  endMs: number
  questionId: number | null
  /**
   * 时间戳可信度：`1` = 词级对齐，误差 ±250ms 内，可用于卡拉OK高亮；
   * `0` = 纯插值，误差秒级，**必须跳过高亮**（否则字幕会乱跳），但仍应正常显示文本。
   */
  aligned: 0 | 1
}

// ---- 作答与评分 ----

export interface SubmitAnswer {
  questionId: number
  selectedLabel: OptionLabel | null
  timeSpentMs: number
  flagged: boolean
}

export interface AttemptResult {
  attemptId: number
  paperId: number
  mode: AttemptMode
  durationMs: number
  totalCount: number
  correctCount: number
  /** 估算分 0–248.5，UI 必须标注「估算」 */
  scaledScore: number
  /** 分项统计 */
  sectionStats: {
    code: SectionCode
    total: number
    correct: number
  }[]
  items: AttemptResultItem[]
}

export interface AttemptResultItem {
  questionId: number
  qNo: number
  selectedLabel: string | null
  answerLabel: string
  isCorrect: boolean
  explanation: string | null
}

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

// ---- 四六级阅读理解模块 ----

export type ReadingSectionCode = 'A' | 'B' | 'C1' | 'C2'

export type ReadingPassageType = 'banked_cloze' | 'matching' | 'careful'

export type ReadingScope = 'full' | ReadingSectionCode

export type ReadingAiMode = 'question' | 'long_sentence' | 'cloze_grammar'

export type ReadingDifficultyLevel = 1 | 2 | 3

export interface ReadingDifficultyMeta {
  wordCount: number
  avgSentenceLen: number
  longSentenceRatio: number
  advancedVocabRatio: number
  inferQuestionCount: number
  fkGrade: number
  tags: string[]
}

export interface ReadingCarefulPassageDifficulty {
  sectionCode: 'C1' | 'C2'
  difficulty: ReadingDifficultyLevel
  difficultyScore: number
  wordCount: number
  tags: string[]
}

export interface ReadingPaperFilter {
  level?: 'CET4' | 'CET6' | 'all'
  year?: number
  status?: 'all' | 'practiced' | 'unpracticed'
  difficulty?: 'all' | ReadingDifficultyLevel
}

export interface ReadingPaperSummary {
  id: number
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  title: string
  questionCount: number
  attemptCount: number
  lastScore: number | null
  lastCorrectCount: number | null
  lastAttemptId: number | null
  sectionAccuracy: {
    code: ReadingSectionCode
    correct: number
    total: number
  }[]
  carefulDifficulties?: ReadingCarefulPassageDifficulty[]
}

export interface ReadingParagraphItem {
  label?: string
  textEn: string
  textZh?: string
}

export interface ReadingWordBankItem {
  label: string
  word: string
  posHint?: string
  meaningHint?: string
}

export interface ReadingQuestionDetail {
  id: number
  qNo: number
  sectionCode: ReadingSectionCode
  stem: string
  stemZh?: string | null
  options?: OptionItem[]
  /** 作答态 IPC 严禁下发答案，交卷后由 reading:submit / reading:result 返回 */
}

export interface ReadingPassageDetail {
  id: number
  sectionCode: ReadingSectionCode
  passageType: ReadingPassageType
  title?: string | null
  paragraphs: ReadingParagraphItem[]
  wordBank?: ReadingWordBankItem[]
  questions: ReadingQuestionDetail[]
  difficulty?: ReadingDifficultyLevel | null
  difficultyScore?: number | null
  difficultyMeta?: ReadingDifficultyMeta | null
}

export interface ReadingPaperDetail {
  paper: ReadingPaperSummary
  passages: ReadingPassageDetail[]
}

export interface ReadingAnswerInput {
  questionId: number
  selectedLabel: string | null
}

export interface ReadingSubmitInput {
  paperId: number
  scope: ReadingScope
  mode: 'mock' | 'practice'
  durationMs: number
  answers: ReadingAnswerInput[]
  startedAt?: string
}

export interface ReadingResultItem {
  questionId: number
  qNo: number
  sectionCode: ReadingSectionCode
  selectedLabel: string | null
  answerLabel: string
  isCorrect: boolean
  locatePara: string | null
  explanation: string | null
}

export interface ReadingAttemptResult {
  attemptId: number
  paperId: number
  paperTitle: string
  level: 'CET4' | 'CET6'
  scope: ReadingScope
  mode: 'mock' | 'practice'
  durationMs: number
  totalCount: number
  correctCount: number
  /** 按官方 3.55 / 7.1 / 14.2 权重换算的阅读估算分（满分 248.5） */
  scaledScore: number
  maxScaledScore: number
  startedAt: string
  finishedAt: string
  sectionStats: {
    code: ReadingSectionCode
    total: number
    correct: number
    earnedScore: number
    maxScore: number
  }[]
  items: ReadingResultItem[]
}

export interface ReadingAiExplainInput {
  paperId: number
  passageId?: number
  questionId?: number
  mode: ReadingAiMode
  selectedText?: string
  /** 考生实际选择（或误选）的选项，注入 Prompt 做针对性干扰项排雷 */
  selectedLabel?: string | null
  requestId?: string
  forceRefresh?: boolean
}

export interface ReadingAiExplainResult {
  requestId: string
  cached: boolean
  cachedContent?: string
  /** 当未命中当前模型缓存但复用其他模型缓存时返回来源模型名 */
  fallbackModel?: string
}

// ---- 710 分全真整卷模考 ----

export type MockExamMode = 'strict' | 'free'

export type MockExamSourceType = 'official' | 'composed'

export type MockExamStage = 'writing' | 'listening' | 'reading_translation' | 'done'

export type MockExamStatus = 'in_progress' | 'submitted' | 'abandoned'

export interface MockDraftPayload {
  currentStage: MockExamStage
  stageElapsedMs: {
    writing: number
    listening: number
    reading_translation: number
  }
  listeningBufferRemainingSec?: number
  listeningAudioTimeSec?: number
  listeningAudioEnded?: boolean
  writingText: string
  translationText: string
  listeningAnswers: Record<number, string | null>
  readingAnswers: Record<number, string | null>
  flaggedQuestions: Record<string, boolean>
}

export interface MockOfficialPaperCard {
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  title: string
  listeningPaperId: number
  readingPaperId: number
  wtSetKey: string
  sharedListeningAudio: boolean
  completedCount: number
  bestTotalScore: number | null
}

export interface MockIncompleteSessionInfo {
  sessionId: string
  level: 'CET4' | 'CET6'
  mode: MockExamMode
  sourceType: MockExamSourceType
  title: string
  currentStage: MockExamStage
  startedAt: string
}

export interface MockSessionSummaryItem {
  id: string
  level: 'CET4' | 'CET6'
  mode: MockExamMode
  sourceType: MockExamSourceType
  title: string
  status: MockExamStatus
  listeningScore: number | null
  readingScore: number | null
  writingScore: number | null
  translationScore: number | null
  totalScore: number | null
  startedAt: string
  finishedAt: string | null
}

export interface MockLobbyOverview {
  papers: MockOfficialPaperCard[]
  incompleteSession: MockIncompleteSessionInfo | null
  recentSessions: MockSessionSummaryItem[]
  bestTotalScore: number | null
}

export interface MockStartInput {
  level: 'CET4' | 'CET6'
  sourceType: MockExamSourceType
  year?: number
  month?: number
  setNo?: number
  mode: MockExamMode
  resumeSessionId?: string
}

export interface MockExamPayload {
  sessionId: string
  level: 'CET4' | 'CET6'
  mode: MockExamMode
  sourceType: MockExamSourceType
  title: string
  sharedListeningAudio: boolean
  wtSetKey: string
  startedAt: string
  draft: MockDraftPayload
  writing: {
    topicSummary: string
    directions: string
    openingSentence: string
  }
  translation: {
    category: string
    topicSummary: string
    sourceCn: string
  }
  listening: PaperDetail
  reading: ReadingPaperDetail
}

export interface MockSubmitInput {
  sessionId: string
  draft: MockDraftPayload
}

export interface MockScoreReportData {
  sessionId: string
  level: 'CET4' | 'CET6'
  mode: MockExamMode
  sourceType: MockExamSourceType
  title: string
  wtSetKey: string
  listeningPaperId: number
  readingPaperId: number
  startedAt: string
  finishedAt: string
  totalDurationMs: number
  listeningScore: number
  readingScore: number
  writingScore: number | null
  translationScore: number | null
  totalScore: number | null
  listeningAttemptId: number | null
  readingAttemptId: number | null
  writingSubmissionId: number | null
  translationSubmissionId: number | null
  listeningCorrect: number
  listeningTotal: number
  readingCorrect: number
  readingTotal: number
  writingContent: string
  writingWordCount: number
  writingFeedback: string | null
  writingReference: {
    directions: string
    openingSentence: string
    essay: string
    essayCn: string
  }
  translationContent: string
  translationWordCount: number
  translationFeedback: string | null
  translationReference: {
    sourceCn: string
    transEn: string
  }
}

export interface MockSetSelfScoreInput {
  sessionId: string
  writingScore?: number | null
  translationScore?: number | null
}

// ---- 统计 ----

export type StatsRange = '7d' | '30d' | '90d' | 'all'

export type StatsSubjectKey = 'listening' | 'reading' | 'writing_translation' | 'vocab'

export type RadarSubjectKey = 'listening' | 'reading' | 'writing' | 'translation'

export interface SubjectBreakdownItem {
  subject: StatsSubjectKey
  label: string
  studyMs: number
  /** 该科在时间窗口内的核心产出量（听/读套次、写译篇数、词汇复习词次） */
  count: number
  unit: string
  /** 时长占全科总时长比例（0–1），总时长为 0 时为 0 */
  share: number
}

export interface DailyActivityPoint {
  date: string
  /** 当日全科去重学习总时长（毫秒） */
  studyMs: number
  /** 当日听力作答题数（含模考） */
  listeningCount: number
  /** 当日阅读作答题数（含模考） */
  readingCount: number
  /** 当日写译提交/更新篇数 */
  wtCount: number
  /** 当日词书复习词次 */
  vocabCount: number
}

export interface RadarDimensionItem {
  key: RadarSubjectKey
  label: string
  /** 归一化得分率（0–1），无样本时为 null */
  scoreRate: number | null
  /** 折算均分（听力/阅读满分 248.5，写作/翻译满分 106.5），无样本时为 null */
  avgScore: number | null
  maxScore: number
  sampleCount: number
}

export interface OverallStatsSummary {
  /** 四科去重总学习时长（毫秒）：听力 + 阅读 + 写译 + 词汇，不重复计入全真模考表 */
  totalStudyMs: number
  /** 时间窗口内全科去重活跃天数 */
  activeDays: number
  /** 跨全科、全历史的连续学习天数（不随 range 截断） */
  streakDays: number
  /** 时间窗口内全科总训练次数 */
  totalSessions: number
  /** 基于四科得分率推算的 710 分预估分（>=2 科有样本时计算，否则为 null） */
  estimatedTotalScore: number | null
  /** 已具备评估样本的科目数（0–4） */
  measuredSubjects: number
  subjectBreakdown: SubjectBreakdownItem[]
  dailyActivity: DailyActivityPoint[]
  radar: RadarDimensionItem[]
}

export interface ListeningExtraStats {
  avgScaledScore: number | null
  bestScaledScore: number | null
  totalQuestions: number
  correctQuestions: number
  overallAccuracy: number
  wrongTotal: number
  wrongMastered: number
  drillSessions: number
  drillAccuracy: number | null
  dictationCount: number
  dictationPassRate: number | null
}

export interface WtScoreTrendPoint {
  date: string
  taskType: 'writing' | 'translation'
  score: number
  wordCount: number
  setKey: string
}

export interface WtStatsSummary {
  totalSubmissions: number
  writingCount: number
  translationCount: number
  avgWritingScore: number | null
  avgTranslationScore: number | null
  totalStudyMs: number
  gradedWritingCount: number
  gradedTranslationCount: number
  bestWritingScore: number | null
  bestTranslationScore: number | null
  avgWritingWords: number | null
  avgTranslationWords: number | null
  distinctSets: number
  reviewTotal?: number
  reviewMastered?: number
  scoreTrend: WtScoreTrendPoint[]
}

export interface ReadingTrendPoint {
  date: string
  accuracy: number
  count: number
  avgScaledScore: number | null
}

export interface ReadingStatsSummary {
  totalAttempts: number
  avgScaledScore: number | null
  bestScaledScore: number | null
  totalStudyMs: number
  sectionAccuracy: { code: ReadingSectionCode; accuracy: number; total: number }[]
  totalQuestions: number
  correctQuestions: number
  overallAccuracy: number
  practicedPapers: number
  totalPapers: number
  wrongTotal?: number
  wrongMastered?: number
  passageTypeAccuracy: { type: ReadingPassageType; accuracy: number; total: number }[]
  accuracyTrend: ReadingTrendPoint[]
}

export interface MockScoreTrendPoint {
  sessionId: string
  date: string
  title: string
  level: 'CET4' | 'CET6'
  totalScore: number | null
  listeningScore: number | null
  readingScore: number | null
  writingScore: number | null
  translationScore: number | null
  durationMs: number
}

export interface MockExamStatsSummary {
  totalSessions: number
  bestTotalScore: number | null
  avgTotalScore: number | null
  avgListeningScore: number | null
  avgReadingScore: number | null
  gradedSessions: number
  passCount: number
  avgWritingScore: number | null
  avgTranslationScore: number | null
  totalStudyMs: number
  scoreTrend: MockScoreTrendPoint[]
}

export interface VocabBookProgressStat {
  bookId: WordbookId
  title: string
  level: WordbookLevel
  totalWords: number
  learned: number
  mastered: number
  familiar: number
  due: number
  isCustom?: boolean
}

export interface VocabDailyTrendPoint {
  date: string
  reviews: number
  studyMs: number
}

export interface VocabStatsSummary {
  personalTotal: number
  personalMastered: number
  personalDue: number
  personalAddedInRange: number
  wordbookLearned: number
  wordbookMastered: number
  wordbookFamiliar: number
  wordbookDue: number
  reviewedInRange: number
  totalStudyMs: number
  books: VocabBookProgressStat[]
  dailyTrend: VocabDailyTrendPoint[]
}

export interface StatsOverview {
  totalAttempts: number
  totalStudyMs: number
  streakDays: number
  accuracyTrend: { date: string; accuracy: number; count: number }[]
  sectionAccuracy: { code: SectionCode; accuracy: number; total: number }[]
  typeAccuracy: { type: QuestionType; accuracy: number; total: number }[]
  wrongByTag: { tag: string; count: number }[]
  overall?: OverallStatsSummary
  listeningExtra?: ListeningExtraStats
  writingTranslation?: WtStatsSummary
  reading?: ReadingStatsSummary
  mockExam?: MockExamStatsSummary
  vocab?: VocabStatsSummary
}

// ---- 导入（Repository 入参） ----

export interface PaperUpsertInput {
  paper: {
    year: number
    month: number
    setNo?: number
    title: string
    level?: string
    totalQuestions?: number
    durationMs?: number | null
    sourceUrl?: string | null
  }
  audio?: AudioUpsertInput | null
  questions: QuestionUpsertInput[]
  transcripts: TranscriptUpsertInput[]
}

export interface AudioUpsertInput {
  /** 相对 assetsRoot 的路径 */
  filePath: string
  format: string
  durationMs: number
  sampleRate?: number | null
  channels?: number | null
  byteSize?: number | null
  checksum?: string | null
  peaks?: number[] | null
}

export interface QuestionUpsertInput {
  section: SectionCode
  qNo: number
  type: QuestionType
  stem?: string | null
  stemSource?: StemSource | null
  audioStartMs?: number | null
  audioEndMs?: number | null
  answerLabel: string
  explanation?: string | null
  difficulty?: number | null
  options: OptionItem[]
}

export interface TranscriptUpsertInput {
  section: SectionCode
  seq: number
  speaker?: string | null
  textEn: string
  textZh?: string | null
  startMs: number
  endMs: number
  /** 归属题号（同卷内），导入时解析为 question_id */
  qNo?: number | null
}

export interface AppHealth {
  ok: boolean
  appVersion: string
  electronVersion: string
  nodeVersion: string
  platform: NodeJS.Platform
  /** SQLite 是否已初始化并可查询 */
  dbReady: boolean
  /** 数据库内已有试卷数量 */
  paperCount: number
  /** 素材根目录绝对路径 */
  assetsRoot: string
  /** 素材根目录是否存在 */
  assetsRootExists: boolean
  /** 素材根目录的真实路径（展开符号链接/8.3 短名），不存在时为 null */
  assetsRootRealPath: string | null
  timestamp: string
}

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

// ---- 逐句听写模式 ----

export interface DictationSubmitInput {
  transcriptId: number
  paperId: number
  section: string
  inputText: string
  score: number
  passed: boolean
}

export interface DictationResultItem {
  id: number
  transcriptId: number
  paperId: number
  section: string
  inputText: string
  score: number
  passed: boolean
  createdAt: string
}

export interface DictationSectionStat {
  section: string
  totalCount: number
  passedCount: number
  passRate: number
}

export interface DictationStats {
  paperId: number
  totalCount: number
  passedCount: number
  passRate: number
  sectionStats: DictationSectionStat[]
}

// ---- 自适应组卷（Drill） ----

export interface DrillFilter {
  level?: ExamLevel
  tags?: string[]
  sections?: SectionCode[]
  types?: QuestionType[]
  mastered?: MasteredLevel[]
  topic?: TopicCode
  source?: 'wrongbook' | 'bank'
  count: number
}

export interface TopicStat {
  topic: TopicCode
  total: number
  practiced: number
  accuracy: number | null
}

export interface DrillItem {
  questionId: number
  paperId: number
  section: SectionCode
  qNo: number
  type: QuestionType
  stem: string | null
  options: OptionItem[]
  audioUrl: string | null
  audioStartMs: number | null
  audioEndMs: number | null
  paperTitle: string
  tags: string[]
  mastered: MasteredLevel
}

export interface DrillComposeResult {
  sessionId: string
  items: DrillItem[]
}

export interface DrillAnswerInput {
  questionId: number
  selectedLabel: string | null
}

export interface DrillSubmitPayload {
  sessionId: string
  answers: DrillAnswerInput[]
}

export interface DrillPerQuestionResult {
  questionId: number
  isCorrect: boolean
  answerLabel: string
  selectedLabel: string | null
}

export interface DrillSubmitResult {
  total: number
  correct: number
  perQuestion: DrillPerQuestionResult[]
}

export interface DrillHistoryItem {
  id: string
  filterJson: string
  totalCount: number
  correctCount: number
  startedAt: string
  finishedAt: string | null
}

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

// ---- 数据备份、恢复与导出 ----

export interface DataExportResult {
  canceled: boolean
  filePath?: string
  count?: number
  sizeBytes?: number
}

export interface DataBackupImportResult {
  canceled: boolean
  restored: boolean
  filePath?: string
  requiresReenterApiKey: boolean
}

// ---- AI 缓存与用量 ----

export interface AiCacheStats {
  count: number
  byteSize: number
  oldestCreatedAt: string | null
}

/** 710 模考主观题 AI 批改阶段进度 */
export interface MockGradeProgress {
  sessionId: string
  stage: 'starting' | 'writing' | 'translation' | 'scoring'
  label: string
}

// ---- 自动更新 ----

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'unsupported'
  | 'error'

export interface UpdateStatus {
  phase: UpdatePhase
  currentVersion: string
  availableVersion?: string
  percent?: number
  transferred?: number
  total?: number
  message?: string
}

// ---- 白噪音与环境声场 ----

export type AmbientDuckingMode = 'duck' | 'pause' | 'mix'

export interface AmbientTrack {
  /** 稳定标识（基于文件名主干生成，用于状态持久化与去重覆盖） */
  id: string
  /** 界面展示名称 */
  name: string
  /** 原始文件名（含扩展名） */
  fileName: string
  /** 是否来自用户扩展目录 */
  isCustom: boolean
  /** 协议 URL（cet6-audio://local/?p=...） */
  audioUrl: string
}

export interface AmbientListResult {
  tracks: AmbientTrack[]
  userDir: string
}

// ---- 窗口外观与标题栏覆盖层 ----

export interface TitleBarOverlaySyncInput {
  /** 标题栏覆盖层不透明背景色（严格 6 位 #rrggbb，禁止透明色以免 Windows WCO 悬停高亮失效） */
  color: string
  /** 窗口控制按钮图标色（严格 6 位 #rrggbb） */
  symbolColor: string
  /** 可选同步窗口底层画布背景色（严格 6 位 #rrggbb） */
  backgroundColor?: string
  /** 可选覆盖层高度（CSS 像素，主进程夹紧至 32..64） */
  height?: number
}

// ---- 文本高亮批注与划句翻译 ----

export type TextAnnotationTargetType =
  | 'listening_transcript'
  | 'reading_paragraph'
  | 'question_option'

export type TextAnnotationColor = 'amber' | 'rose' | 'teal' | 'violet'

export type AnnotationColorLabels = Record<TextAnnotationColor, string>

export const ANNOTATION_COLOR_ORDER: readonly TextAnnotationColor[] = [
  'amber',
  'rose',
  'teal',
  'violet'
]

export const DEFAULT_ANNOTATION_COLOR_LABELS: AnnotationColorLabels = {
  amber: '同义替换',
  rose: '干扰陷阱',
  teal: '长难句',
  violet: '熟词僻义'
}

export interface TextAnnotationItem {
  id: number
  targetType: TextAnnotationTargetType
  targetId: string
  paperRef: string
  paperTitle: string | null
  startOffset: number
  endOffset: number
  quoteText: string
  color: TextAnnotationColor
  note: string | null
  translation: string | null
  createdAt: string
  updatedAt: string
}

export interface TextAnnotationListQuery {
  targetType?: TextAnnotationTargetType
  targetIds?: string[]
  paperRef?: string
  color?: TextAnnotationColor
  search?: string
}

export interface TextAnnotationCreateInput {
  targetType: TextAnnotationTargetType
  targetId: string
  paperRef: string
  paperTitle?: string | null
  startOffset: number
  endOffset: number
  quoteText: string
  color?: TextAnnotationColor
  note?: string | null
  translation?: string | null
}

export interface TextAnnotationUpdateInput {
  id: number
  color?: TextAnnotationColor
  note?: string | null
  translation?: string | null
}

export interface TextAnnotationTranslateInput {
  text: string
  context?: string | null
  annotationId?: number
}

export interface TextAnnotationTranslateResult {
  translation: string
  cached: boolean
}
