/** 全科学习统计领域类型。 */
import type { QuestionType, SectionCode } from './common'
import type { ReadingPassageType, ReadingSectionCode } from './reading'
import type { WordbookId, WordbookLevel } from './vocab-wordbook'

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
