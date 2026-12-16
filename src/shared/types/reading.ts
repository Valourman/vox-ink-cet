/** 四六级阅读理解模块领域类型。 */
import type { OptionItem } from './common'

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
