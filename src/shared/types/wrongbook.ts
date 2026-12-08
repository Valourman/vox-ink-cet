import type {
  MasteredLevel,
  OptionItem,
  ReadingParagraphItem,
  ReadingPassageType,
  ReadingSectionCode,
  ReadingWordBankItem,
  WrongBookItem,
  WtTaskType
} from './domain'

/** 阅读错题预置错因标签 */
export const READING_WRONGBOOK_PRESET_TAGS = [
  '定位偏差',
  '同义替换',
  '长难句',
  '词汇障碍',
  '过度推断',
  '词性判断'
] as const

/** 写作翻译复盘预置短板标签 */
export const WT_REVIEW_PRESET_TAGS = [
  '语法错误',
  '中式表达',
  '词数不足',
  '审题偏题',
  '句式单一',
  '时态误用'
] as const

/** 阅读错题来源：专项练习或全真整卷模考 */
export type ReadingWrongSource = 'reading' | 'mock'

/** 听力错题扩展视图（100% 向后兼容 WrongBookItem，附带原音片段与最近误选） */
export interface ListeningWrongBookItem extends WrongBookItem {
  paperId?: number
  lastSelectedLabel?: string | null
  explanation?: string | null
  audioUrl?: string | null
  audioStartMs?: number | null
  audioEndMs?: number | null
}

/** 全科错题本顶部概览统计 */
export interface WrongBookSummary {
  listening: {
    total: number
    unmastered: number
    vague: number
    mastered: number
    pending: number
  }
  reading: {
    total: number
    unmastered: number
    vague: number
    mastered: number
    pending: number
  }
  writingTranslation: {
    total: number
    pending: number
    reviewed: number
    lowScore: number
  }
  vocabDueCount: number
  vocabWeakCount: number
}

/** 阅读错题查询条件 */
export interface ReadingWrongBookFilter {
  level?: 'CET4' | 'CET6'
  /** 支持单个 sectionCode，或传 'C' 同时筛选 C1 与 C2 */
  section?: ReadingSectionCode | 'C'
  mastered?: MasteredLevel
  year?: number
  tag?: string
  source?: ReadingWrongSource
  limit?: number
  offset?: number
}

/** 阅读错题条目 */
export interface ReadingWrongBookItem {
  questionId: number
  paperId: number
  passageId: number
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  paperTitle: string
  sectionCode: ReadingSectionCode
  passageType: ReadingPassageType
  passageTitle: string | null
  qNo: number
  stem: string
  stemZh: string | null
  options: OptionItem[]
  wordBank: ReadingWordBankItem[]
  paragraphs: ReadingParagraphItem[]
  locatePara: string | null
  locateParagraphText: string | null
  locateParagraphZh: string | null
  answerLabel: string
  lastSelectedLabel: string | null
  explanation: string | null
  wrongCount: number
  reviewCount: number
  lastWrongAt: string
  source: ReadingWrongSource
  mastered: MasteredLevel
  note: string | null
  tags: string[]
}

/** 阅读错题更新载荷 */
export interface ReadingWrongBookUpdate {
  mastered?: MasteredLevel
  note?: string | null
  tags?: string[]
  incrementReview?: boolean
  /** 更新来源：manual 为列表手动切换，review 为复习/重练答对自动流转 */
  source?: 'manual' | 'review'
}

/** 写译复盘查询条件 */
export interface WtReviewFilter {
  taskType?: WtTaskType
  level?: 'CET4' | 'CET6'
  /** 0 待复盘 / 1 复盘中 / 2 已复盘 */
  status?: MasteredLevel
  /** 仅看薄弱低分（估算分 < 74.6，即 70% 以下） */
  onlyLowScore?: boolean
  /** 仅看已评分或有 AI 批改反馈的记录 */
  onlyGraded?: boolean
  tag?: string
  limit?: number
  offset?: number
}

/** 写译薄弱/复盘条目 */
export interface WtReviewItem {
  submissionId: number
  setKey: string
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  title: string
  taskType: WtTaskType
  topicSummary: string
  category: string | null
  promptText: string
  openingSentence: string | null
  userContent: string
  wordCount: number
  durationMs: number
  aiScore: number | null
  aiFeedback: string | null
  aiModel: string | null
  referenceText: string
  referenceZh: string | null
  fromMock: boolean
  mockTitle: string | null
  status: MasteredLevel
  note: string | null
  tags: string[]
  createdAt: string
  updatedAt: string
}

/** 写译复盘更新载荷 */
export interface WtReviewUpdate {
  status?: MasteredLevel
  note?: string | null
  tags?: string[]
}
