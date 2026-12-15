/**
 * Section A / B / C 听力专项训练共享领域类型。
 *
 * 供 Main（unit-builder / section-drill.repository / drill.ipc）、Preload 与 Renderer 共用。
 * 本文件严禁 import electron、node:*、better-sqlite3 或数据库 schema。
 */
import type { TopicCode } from '../topics'
import type {
  ExamLevel,
  MasteredLevel,
  OptionItem,
  OptionLabel,
  OptionScanWord,
  PeaksPayload,
  QuestionOptionFocus,
  QuestionType,
  SectionCode,
  StemSource,
  TranscriptLine,
  WrongBookPresetTag
} from './domain'

/** 专项训练模式：渐进精听 / 限时实战 / 错题重练 */
export type SectionDrillMode = 'intensive' | 'timed' | 'wrong_retry'

/** 组题来源：智能推荐 / 按篇自选 / 随机抽篇 */
export type SectionDrillSource = 'recommended' | 'manual' | 'random'

/** 篇章单元练习状态筛选 */
export type UnitPracticeStatus = 'all' | 'unpracticed' | 'weak'

/** 从官方解析中提取的 5 类细分题型（微技能维度） */
export const QUESTION_SUB_TYPES = [
  '细节题',
  '态度观点题',
  '主旨题',
  '目的题',
  '推断题'
] as const

export type QuestionSubType = (typeof QUESTION_SUB_TYPES)[number]

/** 官方听力分项权重满分（总计 248.5 分） */
export const SECTION_MAX_WEIGHTED_SCORE: Record<ExamLevel, Record<SectionCode, number>> = {
  CET6: {
    A: 56.8, // 8 题 × 7.1
    B: 49.7, // 7 题 × 7.1
    C: 142.0 // 10 题 × 14.2
  },
  CET4: {
    A: 49.7, // 7 题 × 7.1
    B: 56.8, // 8 题 × 7.1
    C: 142.0 // 10 题 × 14.2
  }
}

/** 单题在原文中的证据时间窗（由【定位】反链派生，取代双粒度 audio_start_ms） */
export interface EvidenceWindow {
  /** 命中的核心定位句（证据句组中匹配度最高句）transcript.id */
  anchorTranscriptId: number
  /** 完整命中的关键证据句 ID 列表（1–4 句，按时间顺序） */
  evidenceTranscriptIds: number[]
  /** 核心证据句组精准起始毫秒 */
  anchorStartMs: number
  /** 核心证据句组精准结束毫秒 */
  anchorEndMs: number
  /** 含上下文缓冲的复听窗起始毫秒（Section A 含触发问句+应答；B/C 含前后各最多 1 句） */
  startMs: number
  /** 含上下文缓冲的复听窗结束毫秒 */
  endMs: number
}

/** 【替换】段解析出的同义替换对 */
export interface ParsedParaphrase {
  original: string
  option: string
  note?: string
}

/** 【排除】段解析出的单条干扰项诊断（按内容相似度绑定到真实 options.label） */
export interface ParsedDistractor {
  /** 绑定后的真实选项字母（A/B/C/D） */
  label: string
  /** 解析文本中原先书写的字母标号 */
  originalLabel: string
  /** 干扰类型，如 原词陷阱 / 偷换概念 / 张冠李戴 / 与原文相反 / 过度推断 / 答非所问 / 未提及 */
  type: string
  /** 干扰项排除分析 */
  reason: string
  /** 借用原文片段（若存在） */
  borrowedQuote: string | null
}

/** 结构化题目解析（从 questions.explanation 纯函数解析） */
export interface ParsedExplanation {
  raw: string
  subType: QuestionSubType | null
  /** 【答案】段中的正确答案英文文本 */
  answerText: string | null
  /** 【定位】段英文原文定位句 */
  locateEn: string | null
  /** 【定位】段中文译文（可用于缺失 textZh 时的考点译文回退） */
  locateZh: string | null
  /** 【信号】段信号词/逻辑解析 */
  signalNote: string | null
  /** 【替换】段同义替换列表 */
  paraphrases: ParsedParaphrase[]
  /** 【排除】段干扰项列表（已按英文内容相似度重新绑定到真实选项字母） */
  distractors: ParsedDistractor[]
  /**
   * 运行时一致性守卫标志：
   * - true：解析与同卷同 Section 原文及当前题目四选项文本一致，可安全用于定位句反链与错因推荐；
   * - false：疑似串卷污染或严重失配，前端应静默降级（不反链定位句、不自动预填错因标签）。
   */
  isAligned: boolean
}

/** 单元内按停顿/考点切分的自然段落（供 Section B 段落折叠与 Section C 讲座分段使用） */
export interface TranscriptParagraph {
  index: number
  startSeq: number
  endSeq: number
  startMs: number
  endMs: number
  transcriptIds: number[]
  /** 归属到该段落的题号列表（按 evidenceWindow 映射） */
  questionNos: number[]
}

/** 篇章单元确定性主键解析结果 */
export interface ParsedUnitKey {
  level: ExamLevel
  year: number
  month: number
  setNo: number
  section: SectionCode
  unitNo: number
}

/** 生成确定性单元主键：`${level.toLowerCase()}:${year}-${MM}-${setNo}:${section}:${unitNo}` */
export function formatUnitKey(params: ParsedUnitKey): string {
  const mm = String(params.month).padStart(2, '0')
  return `${params.level.toLowerCase()}:${params.year}-${mm}-${params.setNo}:${params.section}:${params.unitNo}`
}

/** 解析单元主键；格式非法返回 null */
export function parseUnitKey(unitKey: string): ParsedUnitKey | null {
  const m = unitKey.trim().match(/^(cet4|cet6):(\d{4})-(\d{2})-(\d+):([ABC]):(\d+)$/i)
  if (!m) return null
  const level: ExamLevel = m[1]!.toLowerCase() === 'cet4' ? 'CET4' : 'CET6'
  const year = Number(m[2])
  const month = Number(m[3])
  const setNo = Number(m[4])
  const section = m[5]!.toUpperCase() as SectionCode
  const unitNo = Number(m[6])
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(setNo) ||
    setNo <= 0 ||
    !Number.isInteger(unitNo) ||
    unitNo <= 0
  ) {
    return null
  }
  return { level, year, month, setNo, section, unitNo }
}

// ---- 单元摘要与详情 ----

/** 单元列表卡片摘要 */
export interface ListeningUnitSummary {
  unitKey: string
  paperId: number
  level: ExamLevel
  year: number
  month: number
  setNo: number
  paperTitle: string
  section: SectionCode
  /** 该 Section 内第几篇（从 1 开始） */
  unitNo: number
  questionType: QuestionType
  /** 篇章主题/首句摘要提示 */
  titleHint: string
  questionCount: number
  questionNos: number[]
  /** 整篇音频起止（含正文 + 读题） */
  audioStartMs: number
  audioEndMs: number
  /** 正文结束 / 读题开始时刻（用于区分听正文与答问题） */
  bodyEndMs: number
  durationMs: number
  /** 估算语速（词/分钟，基于正文词数与正文时长） */
  avgWpm: number | null
  wordCount: number
  topics: TopicCode[]
  subTypes: QuestionSubType[]
  /** 原文是否包含中译文 */
  hasTextZh: boolean
  /** 历史练习次数（合并套卷 + 专项） */
  practicedCount: number
  /** 最近一次正确率（0–1，未练过为 null） */
  lastAccuracy: number | null
  /** 当前待清错题数（wrong_book mastered < 2） */
  wrongPendingCount: number
  lastPracticedAt: string | null
}

/** 作答态题目详情（严禁下发 answerLabel 与完整 explanation，防 DevTools 偷看） */
export interface UnitQuestionDetail {
  id: number
  qNo: number
  section: SectionCode
  type: QuestionType
  stem: string | null
  stemSource: StemSource | null
  options: OptionItem[]
  audioStartMs: number | null
  audioEndMs: number | null
  topic: TopicCode | null
  subType: QuestionSubType | null
  /** 选项差异焦点词（供扫读高亮） */
  optionFocus: QuestionOptionFocus | null
  /** 该题在原文中的证据时间窗（供精听态双向定位与波形跳点，不含答案字母） */
  evidenceWindow: EvidenceWindow | null
  /** 考点句中文译文（仅当双语遮罩态且该句缺失 textZh 时作为回退，不包含答案字母） */
  locateZhHint: string | null
  /** 该题当前是否处于待清错题状态 */
  isWrongPending: boolean
  /** 该题已在错题本中的标签 */
  wrongTags: string[]
}

/** 启动专项训练时下发的完整篇章单元数据 */
export interface ListeningUnitDetail extends ListeningUnitSummary {
  /** 协议音频 URL（cet6-audio://...），文件未就位时为 null */
  audioUrl: string | null
  /** 脱敏文件名 */
  fileName: string | null
  /** 整卷音频总时长（用于波形比例计算与切片） */
  audioDurationMs: number
  /** 整卷波形峰值载荷（Waveform 根据 clipWindow 切片撑满） */
  peaks: PeaksPayload | null
  /** 裁剪到该单元时间范围的逐句原文 */
  transcripts: TranscriptLine[]
  /** 基于句间停顿 >1200ms 或考点归属自动划分的自然段落 */
  paragraphs: TranscriptParagraph[]
  /** 该篇章包含的全部题目（按 qNo 升序） */
  questions: UnitQuestionDetail[]
  /** 听前生词扫盲词汇表（按本单元选项裁剪） */
  vocabScan: OptionScanWord[]
  /**
   * 错题重练（wrong_retry）模式下标记重点聚焦的错题 ID 列表；
   * 整篇上下文与其余题目仍完整下发，便于展开完整语境。
   */
  focusQuestionIds?: number[]
}

// ---- 总览与统计 ----

/** 单个 Section（A / B / C）专项能力概览 */
export interface SectionOverviewItem {
  section: SectionCode
  /** 完整标题，如 "Section A 长对话" */
  title: string
  /** 简短题型名，如 "长对话" */
  shortTitle: string
  questionType: QuestionType
  totalUnits: number
  practicedUnits: number
  totalQuestions: number
  answeredQuestions: number
  correctQuestions: number
  /** 历史综合正确率（0–1，无作答为 null） */
  accuracy: number | null
  /** 近 5 次作答/专项的正确率趋势（从旧到新，0–1） */
  recentTrend: {
    date: string
    accuracy: number
    total: number
  }[]
  /** 待清错题数（wrong_book mastered < 2） */
  pendingWrongCount: number
  /** 官方权重满分（CET6: 56.8 / 49.7 / 142.0；CET4: 49.7 / 56.8 / 142.0） */
  maxWeightedScore: number
  /** 按正确率折算的当前估分（无样本为 null） */
  estimatedScore: number | null
  /** 加权失分（maxWeightedScore - estimatedScore，无样本为 null） */
  weightedLoss: number | null
  /** 逐句听写通过率（0–1，无记录为 null） */
  dictationPassRate: number | null
}

/** 5 项微技能（细分题型）胜率 */
export interface MicroSkillStat {
  subType: QuestionSubType
  total: number
  correct: number
  accuracy: number | null
}

/** 归一化后的错因标签分布 */
export interface ErrorTagStat {
  tag: string
  count: number
}

/** 规则引擎生成的「今日补强推荐」 */
export interface SectionRecommendation {
  section: SectionCode
  mode: SectionDrillMode
  title: string
  reason: string
  unitKeys: string[]
  targetSubType?: QuestionSubType
  estimatedMinutes: number
}

/** 近期专项训练记录条目 */
export interface SectionDrillHistoryItem {
  sessionId: string
  level: ExamLevel
  section: SectionCode
  mode: SectionDrillMode
  source: SectionDrillSource
  unitKeys: string[]
  unitTitles: string[]
  totalCount: number
  correctCount: number
  accuracy: number
  durationMs: number
  startedAt: string
  finishedAt: string | null
}

/** `drill:section-overview` 返回载荷 */
export interface SectionOverviewStats {
  level: ExamLevel
  sections: SectionOverviewItem[]
  microSkills: MicroSkillStat[]
  topErrorTags: ErrorTagStat[]
  recommendation: SectionRecommendation | null
  recentHistory: SectionDrillHistoryItem[]
  /** 三个 Section 合计估算分（248.5 满分制，任一 Section 有样本即可推算，全空为 null） */
  totalEstimatedScore: number | null
  maxTotalScore: number
  /** 加权失分最严重的薄弱 Section（全无样本时默认 'C'） */
  weakestSection: SectionCode
  /** 加权失分提示文案 */
  weightedLossHint: string | null
}

// ---- 请求 / 响应载荷 ----

/** `drill:list-units` 入参 */
export interface SectionListUnitsFilter {
  level: ExamLevel
  section: SectionCode
  topic?: TopicCode
  subType?: QuestionSubType
  status?: UnitPracticeStatus
  year?: number
  search?: string
}

/** `drill:start-units` 入参 */
export interface SectionDrillStartInput {
  level: ExamLevel
  section: SectionCode
  mode: SectionDrillMode
  source: SectionDrillSource
  /** `source === 'manual'`（或点击推荐包）时直接指定要练的单元键 */
  unitKeys?: string[]
  /** 篇数（1–3，默认 1） */
  unitCount?: number
  topic?: TopicCode
  subType?: QuestionSubType
}

/** `drill:start-units` 返回 */
export interface SectionDrillStartPayload {
  sessionId: string
  level: ExamLevel
  section: SectionCode
  mode: SectionDrillMode
  source: SectionDrillSource
  startedAt: string
  units: ListeningUnitDetail[]
}

/** `drill:submit-units` 单题作答入参 */
export interface SectionDrillAnswerInput {
  questionId: number
  selectedLabel: OptionLabel | null
  timeSpentMs?: number
  flagged?: boolean
  /** 训中/提交时附带的初始错因标签 */
  errorTags?: string[]
}

/** `drill:submit-units` 入参 */
export interface SectionDrillSubmitInput {
  sessionId: string
  durationMs: number
  answers: SectionDrillAnswerInput[]
}

/** 单题复盘结果 */
export interface SectionDrillReviewItem {
  questionId: number
  unitKey: string
  paperId: number
  qNo: number
  section: SectionCode
  stem: string | null
  options: OptionItem[]
  selectedLabel: string | null
  answerLabel: string
  isCorrect: boolean
  flagged: boolean
  timeSpentMs: number
  explanation: string | null
  parsedExplanation: ParsedExplanation | null
  evidenceWindow: EvidenceWindow | null
  /** 根据误选命中的干扰项自动推荐的 1–2 个新版错因标签 */
  suggestedErrorTags: WrongBookPresetTag[]
  /** 该题在错题本中当前已保存的标签（已完成并集合并） */
  existingTags: string[]
  /** 该题在错题本中当前已保存的笔记 */
  existingNote: string | null
  inWrongBook: boolean
  mastered: MasteredLevel
}

/** 单元维度复盘摘要 */
export interface SectionUnitReviewSummary {
  unitKey: string
  paperTitle: string
  unitNo: number
  titleHint: string
  totalCount: number
  correctCount: number
  accuracy: number
}

/** `drill:submit-units` 返回 */
export interface SectionDrillSubmitResult {
  sessionId: string
  level: ExamLevel
  section: SectionCode
  mode: SectionDrillMode
  durationMs: number
  totalCount: number
  correctCount: number
  accuracy: number
  /** 当前级别该 Section 历史均值正确率（用于对比本次表现） */
  sectionAvgAccuracy: number | null
  /** 本次正确率与历史均值差值（accuracy - sectionAvgAccuracy） */
  accuracyDelta: number | null
  wrongAddedCount: number
  unitResults: SectionUnitReviewSummary[]
  items: SectionDrillReviewItem[]
}

// ---- 纯函数单元构建器输入输出（供 unit-builder.service.ts 使用，零依赖 DB schema） ----

export interface UnitBuilderPaperInput {
  id: number
  level: ExamLevel
  year: number
  month: number
  setNo: number
  title: string
  durationMs: number | null
}

export interface UnitBuilderQuestionInput {
  id: number
  paperId: number
  section: SectionCode
  qNo: number
  type: QuestionType
  stem: string | null
  stemSource: StemSource | null
  audioStartMs: number | null
  audioEndMs: number | null
  answerLabel: string
  explanation: string | null
  topic: TopicCode | null
  options: OptionItem[]
}

export interface UnitBuilderTranscriptInput {
  id: number
  paperId: number
  section: SectionCode
  seq: number
  speaker: string | null
  textEn: string
  textZh: string | null
  startMs: number
  endMs: number
  questionId: number | null
  aligned: 0 | 1
}

export interface BuiltUnitQuestion extends UnitBuilderQuestionInput {
  parsedExplanation: ParsedExplanation | null
  evidenceWindow: EvidenceWindow | null
}

export interface BuiltListeningUnit {
  unitKey: string
  paperId: number
  level: ExamLevel
  year: number
  month: number
  setNo: number
  paperTitle: string
  section: SectionCode
  unitNo: number
  questionType: QuestionType
  titleHint: string
  audioStartMs: number
  audioEndMs: number
  bodyEndMs: number
  durationMs: number
  avgWpm: number | null
  wordCount: number
  topics: TopicCode[]
  subTypes: QuestionSubType[]
  hasTextZh: boolean
  questions: BuiltUnitQuestion[]
  transcripts: TranscriptLine[]
  paragraphs: TranscriptParagraph[]
}
