import type { SectionCode, StatsOverview } from './types/domain'
import type { WrongBookSummary } from './types/wrongbook'

export type StudyPlanPhaseId = 'foundation' | 'intensive' | 'sprint' | 'steady'

export type StudyPlanTaskAction = 'vocab' | 'wrongbook' | 'section-drill' | 'smart-drill'

export interface StudyPlanWeakSection {
  code: SectionCode
  accuracy: number
  total: number
}

export interface StudyPlanInput {
  /** 距目标考期天数（null 表示未设考期，<=0 表示今日开考或已过） */
  countdownDays: number | null
  /** 每日学习时长目标（分钟，默认 30，有效范围 10–240） */
  dailyGoalMinutes: number
  /** 全科错题本与到期词汇汇总 */
  wrongBookSummary?: WrongBookSummary | null
  /** 全科统计概览（用于提取最弱 Section） */
  statsOverview?: StatsOverview | null
  /** 显式传入的最弱 Section（优先于从 statsOverview 推导） */
  weakSection?: StudyPlanWeakSection | null
  /** 可选的剩余未刷真题套数 */
  remainingPapers?: number | null
}

export interface StudyPlanPhaseInfo {
  id: StudyPlanPhaseId
  label: string
  subtitle: string
  strategy: string
  tone: 'brand' | 'warn' | 'neutral'
}

export interface StudyPlanTask {
  id: 'vocab' | 'drill' | 'wrongbook'
  title: string
  minutes: number
  quotaLabel: string
  detail: string
  action: StudyPlanTaskAction
  actionLabel: string
  targetSection?: SectionCode
}

export interface DailyStudyPlan {
  phase: StudyPlanPhaseInfo
  countdownDays: number | null
  dailyGoalMinutes: number
  weeklyPaperTarget: number
  remainingPapers: number | null
  vocabDueCount: number
  pendingWrongCount: number
  dailyWrongQuota: number
  weakSection: StudyPlanWeakSection | null
  tasks: [StudyPlanTask, StudyPlanTask, StudyPlanTask]
}

const DEFAULT_GOAL_MINUTES = 30
const MIN_GOAL_MINUTES = 10
const MAX_GOAL_MINUTES = 240

const SECTION_LABEL: Record<SectionCode, string> = {
  A: 'Section A',
  B: 'Section B',
  C: 'Section C'
}

function sanitizeGoalMinutes(raw: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_GOAL_MINUTES
  return Math.max(MIN_GOAL_MINUTES, Math.min(MAX_GOAL_MINUTES, Math.round(raw)))
}

function sanitizeCountdownDays(raw: number | null): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  return Math.trunc(raw)
}

function sanitizeNonNegativeInt(raw: number | null | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0
  return Math.max(0, Math.round(raw))
}

function resolveWeakSection(
  explicit: StudyPlanWeakSection | null | undefined,
  statsOverview: StatsOverview | null | undefined
): StudyPlanWeakSection | null {
  if (explicit) return explicit
  const sections = (statsOverview?.sectionAccuracy ?? []).filter((s) => s.total >= 3)
  if (sections.length === 0) return null
  const weakest = [...sections].sort((a, b) => a.accuracy - b.accuracy)[0]
  if (!weakest || weakest.accuracy >= 0.85) return null
  return {
    code: weakest.code,
    accuracy: weakest.accuracy,
    total: weakest.total
  }
}

function resolvePhase(countdownDays: number | null): StudyPlanPhaseInfo {
  if (countdownDays !== null && countdownDays > 60) {
    return {
      id: 'foundation',
      label: '筑基期',
      subtitle: `距考期 ${countdownDays} 天 · 词汇与精听打底`,
      strategy:
        '考期充裕，以高频词汇记忆与精听辨音为主线，每周保持适量真题手感，稳步扩大可理解输入。',
      tone: 'brand'
    }
  }
  if (countdownDays !== null && countdownDays >= 21 && countdownDays <= 60) {
    return {
      id: 'intensive',
      label: '强化期',
      subtitle: `距考期 ${countdownDays} 天 · 专项突破与错题清零`,
      strategy:
        '聚焦薄弱 Section 专项精听与阅读训练，按倒推节奏推进套卷演练，并持续消化历史错题。',
      tone: 'brand'
    }
  }
  if (countdownDays !== null && countdownDays >= 1 && countdownDays <= 20) {
    return {
      id: 'sprint',
      label: '冲刺期',
      subtitle: `距考期 ${countdownDays} 天 · 全真节奏与清零冲刺`,
      strategy:
        '进入考前冲刺窗口，优先清零待复习错题与到期核心词，高密度保持全真模拟节奏，稳住得分率。',
      tone: 'warn'
    }
  }
  if (countdownDays === 0) {
    return {
      id: 'steady',
      label: '常态精进',
      subtitle: '今日开考 · 轻量化热身保持语感',
      strategy:
        '考试当天避免高强度刷题，建议轻量复盘核心词汇与高频错题，保持专注与良好心态。',
      tone: 'warn'
    }
  }
  if (countdownDays !== null && countdownDays < 0) {
    return {
      id: 'steady',
      label: '常态精进',
      subtitle: '考期已过 · 维持日常积累与复盘',
      strategy:
        '目标考期已过，建议更新下一次目标考期以重新生成倒推节奏，当前按常态精进分配每日训练。',
      tone: 'neutral'
    }
  }
  return {
    id: 'steady',
    label: '常态精进',
    subtitle: '未设考期 · 匀速积累与薄弱项巩固',
    strategy:
      '尚未设置目标考期，按每日目标匀速推进词汇复习、主课训练与错题消化；设定考期后将自动切换倒推阶段。',
    tone: 'neutral'
  }
}

function computeWeeklyPaperTarget(
  phaseId: StudyPlanPhaseId,
  countdownDays: number | null,
  remainingPapers: number | null
): number {
  const baseByPhase: Record<StudyPlanPhaseId, { min: number; target: number; max: number }> = {
    foundation: { min: 1, target: 2, max: 2 },
    intensive: { min: 2, target: 3, max: 5 },
    sprint: { min: 3, target: 4, max: 7 },
    steady: { min: 1, target: 1, max: 2 }
  }
  const spec = baseByPhase[phaseId]
  if (remainingPapers === null) return spec.target
  if (remainingPapers <= 0) return 0

  if (countdownDays !== null && countdownDays > 0) {
    const weeksLeft = Math.max(1, Math.ceil(countdownDays / 7))
    const pace = Math.ceil(remainingPapers / weeksLeft)
    return Math.min(remainingPapers, Math.max(spec.min, Math.min(spec.max, pace)))
  }
  return Math.min(remainingPapers, spec.target)
}

function allocateTaskMinutes(
  dailyGoalMinutes: number,
  phaseId: StudyPlanPhaseId,
  hasWrongPending: boolean
): { vocab: number; drill: number; wrongbook: number } {
  // 无待清错题时，将错题时长归零，全部时长分配给词汇与主课训练
  if (!hasWrongPending) {
    const vocabWeight = phaseId === 'foundation' ? 0.4 : phaseId === 'sprint' ? 0.3 : 0.35
    const vocab = Math.max(2, Math.round(dailyGoalMinutes * vocabWeight))
    const drill = Math.max(0, dailyGoalMinutes - vocab)
    return { vocab, drill, wrongbook: 0 }
  }

  const weights: Record<StudyPlanPhaseId, { vocab: number; drill: number; wrongbook: number }> = {
    foundation: { vocab: 0.35, drill: 0.45, wrongbook: 0.2 },
    intensive: { vocab: 0.25, drill: 0.5, wrongbook: 0.25 },
    sprint: { vocab: 0.2, drill: 0.5, wrongbook: 0.3 },
    steady: { vocab: 0.3, drill: 0.5, wrongbook: 0.2 }
  }
  const w = weights[phaseId]
  const minSlice = dailyGoalMinutes >= 15 ? 5 : 2

  const vocab = Math.max(minSlice, Math.round(dailyGoalMinutes * w.vocab))
  const wrongbook = Math.max(minSlice, Math.round(dailyGoalMinutes * w.wrongbook))
  const drill = dailyGoalMinutes - vocab - wrongbook

  if (drill >= minSlice) {
    return { vocab, drill, wrongbook }
  }

  // 极端小目标时长兜底：确保三项非负且总和严格等于 dailyGoalMinutes
  const adjustedDrill = Math.max(minSlice, Math.round(dailyGoalMinutes * w.drill))
  const remaining = Math.max(0, dailyGoalMinutes - adjustedDrill)
  const adjustedVocab = Math.ceil(remaining / 2)
  const adjustedWrong = Math.max(0, remaining - adjustedVocab)
  return { vocab: adjustedVocab, drill: adjustedDrill, wrongbook: adjustedWrong }
}

/**
 * 纯离线确定性学习规划函数：
 * 根据距考期天数、每日目标时长、错题汇总、到期词汇及薄弱 Section 生成今日可执行计划。
 */
export function computeDailyStudyPlan(input: StudyPlanInput): DailyStudyPlan {
  const countdownDays = sanitizeCountdownDays(input.countdownDays)
  const dailyGoalMinutes = sanitizeGoalMinutes(input.dailyGoalMinutes)
  const remainingPapers =
    typeof input.remainingPapers === 'number' && Number.isFinite(input.remainingPapers)
      ? Math.max(0, Math.round(input.remainingPapers))
      : null

  const wb = input.wrongBookSummary ?? null
  const listeningPending = sanitizeNonNegativeInt(wb?.listening.pending)
  const readingPending = sanitizeNonNegativeInt(wb?.reading.pending)
  const wtPending = sanitizeNonNegativeInt(wb?.writingTranslation.pending)
  const pendingWrongCount = listeningPending + readingPending + wtPending
  const vocabDueCount = sanitizeNonNegativeInt(wb?.vocabDueCount)

  const weakSection = resolveWeakSection(input.weakSection, input.statsOverview)
  const phase = resolvePhase(countdownDays)
  const weeklyPaperTarget = computeWeeklyPaperTarget(phase.id, countdownDays, remainingPapers)

  // 错题均摊清零配额：ceil(pending / max(7, countdownDays))
  const spreadDays = Math.max(7, countdownDays ?? 0)
  const dailyWrongQuota = pendingWrongCount > 0 ? Math.ceil(pendingWrongCount / spreadDays) : 0

  const minutes = allocateTaskMinutes(dailyGoalMinutes, phase.id, dailyWrongQuota > 0)

  // 1. 词汇复习与新学配额
  const reviewQuota =
    vocabDueCount > 0 ? Math.min(vocabDueCount, Math.max(5, minutes.vocab * 2)) : 0
  const reviewCostMinutes = Math.ceil(reviewQuota / 2)
  const freeVocabMinutes = Math.max(0, minutes.vocab - reviewCostMinutes)
  const newQuota =
    phase.id === 'sprint'
      ? vocabDueCount > 10
        ? 0
        : Math.min(8, freeVocabMinutes * 2)
      : Math.max(vocabDueCount === 0 ? 5 : 0, Math.min(25, freeVocabMinutes * 2))

  const vocabQuotaParts: string[] = []
  if (reviewQuota > 0) vocabQuotaParts.push(`复习到期 ${reviewQuota} 词`)
  if (newQuota > 0) vocabQuotaParts.push(`新学 ${newQuota} 词`)
  const vocabQuotaLabel = vocabQuotaParts.length > 0 ? vocabQuotaParts.join(' + ') : '巩固核心词库'

  const vocabDetail =
    vocabDueCount > 0
      ? `当前有 ${vocabDueCount} 个到期词待复习${reviewQuota < vocabDueCount ? `，今日优先消化 ${reviewQuota} 词` : '，今日可全部清完'}${newQuota > 0 ? `并补充 ${newQuota} 个新词` : '，暂缓新词以免堆积'}。`
      : `到期词已清零，建议推进 ${newQuota} 个高频新词保持记忆曲线活跃。`

  const vocabTask: StudyPlanTask = {
    id: 'vocab',
    title: '词汇复习与新学',
    minutes: minutes.vocab,
    quotaLabel: vocabQuotaLabel,
    detail: vocabDetail,
    action: 'vocab',
    actionLabel: '前往词汇中心'
  }

  // 2. 听力/阅读主课训练
  const drillQuestionCount = Math.max(5, Math.min(25, Math.round(minutes.drill / 1.5)))
  const drillTask: StudyPlanTask = weakSection
    ? {
        id: 'drill',
        title: '薄弱专项主课训练',
        minutes: minutes.drill,
        quotaLabel: `${SECTION_LABEL[weakSection.code] ?? weakSection.code} · 专项精听`,
        detail: `${SECTION_LABEL[weakSection.code] ?? weakSection.code} 当前正确率 ${Math.round(weakSection.accuracy * 100)}%（${weakSection.total} 题），建议优先进行专项精听与精读强化。`,
        action: 'section-drill',
        actionLabel: '开启专项精听',
        targetSection: weakSection.code
      }
    : {
        id: 'drill',
        title: phase.id === 'sprint' ? '真题节奏主课训练' : '听力/阅读主课训练',
        minutes: minutes.drill,
        quotaLabel: `智能推题 ${drillQuestionCount} 题`,
        detail:
          phase.id === 'sprint'
            ? `距考期较近，建议以真题强度完成 ${drillQuestionCount} 题限时训练，保持耳感与做题节奏。`
            : `当前各 Section 表现均衡，建议完成 ${drillQuestionCount} 题智能推题巩固听力与阅读手感。`,
        action: 'smart-drill',
        actionLabel: '智能推题开练'
      }

  // 3. 错题均摊清零配额
  const wrongParts: string[] = []
  if (listeningPending > 0) wrongParts.push(`听力 ${listeningPending}`)
  if (readingPending > 0) wrongParts.push(`阅读 ${readingPending}`)
  if (wtPending > 0) wrongParts.push(`写译 ${wtPending}`)

  const wrongTask: StudyPlanTask = {
    id: 'wrongbook',
    title: '错题均摊清零',
    minutes: minutes.wrongbook,
    quotaLabel: dailyWrongQuota > 0 ? `今日清零 ${dailyWrongQuota} 题` : '待清错题已清零',
    detail:
      dailyWrongQuota > 0
        ? `当前待清共 ${pendingWrongCount} 题（${wrongParts.join(' · ')}），按 ${spreadDays} 天均摊每日需消化 ${dailyWrongQuota} 题。`
        : '全科待清错题数为 0，可将全部专注时间投入词汇与主课训练。',
    action: 'wrongbook',
    actionLabel: '前往错题本'
  }

  return {
    phase,
    countdownDays,
    dailyGoalMinutes,
    weeklyPaperTarget,
    remainingPapers,
    vocabDueCount,
    pendingWrongCount,
    dailyWrongQuota,
    weakSection,
    tasks: [vocabTask, drillTask, wrongTask]
  }
}
