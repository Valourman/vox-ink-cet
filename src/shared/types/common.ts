/** 主进程 / 渲染进程共享的通用基础类型与听力试卷/题型常量映射。 */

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
