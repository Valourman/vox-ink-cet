/** 听力作答评分、试卷导入、应用健康检查、逐句听写与自适应组卷类型。 */
import type { TopicCode } from '../topics'
import type {
  AttemptMode,
  ExamLevel,
  MasteredLevel,
  OptionItem,
  OptionLabel,
  QuestionType,
  SectionCode,
  StemSource
} from './common'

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
