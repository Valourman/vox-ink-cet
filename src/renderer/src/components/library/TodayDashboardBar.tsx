import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { diffCalendarDays, formatLocalDate } from '@shared/date'
import { computeDailyStudyPlan } from '@shared/study-plan'
import { swallow } from '@shared/swallow'
import type {
  DrillComposeResult,
  DrillFilter,
  ExamLevel,
  SectionCode,
  StatsOverview
} from '@shared/types/domain'
import type { SectionDrillMode } from '@shared/types/section-drill'
import type { WrongBookSummary } from '@shared/types/wrongbook'
import { cn } from '../../lib/cn'
import { call } from '../../lib/ipc'
import { useSettingsStore } from '../../stores/settings.store'
import { Badge, Button, ChevronRightIcon, Collapsible, Surface, TargetIcon, toast } from '../ui'
import { StudyPlanDrawer } from './StudyPlanDrawer'

interface TodayDashboardBarProps {
  statsOverview: StatsOverview | null
  hasPapers?: boolean
  onNavigateTab: (tab: 'vocab' | 'wrongbook' | 'topic') => void
  onOpenGoalSettings: () => void
  onStartSmartDrill: (result: DrillComposeResult) => void
  onOpenSectionDrill?: (target: {
    level?: ExamLevel
    section?: SectionCode
    mode?: SectionDrillMode
  }) => void
}

const SECTION_NAME: Record<string, string> = {
  A: 'Section A',
  B: 'Section B',
  C: 'Section C'
}

const SMART_DRILL_COUNT = 10

export function TodayDashboardBar({
  statsOverview,
  hasPapers = true,
  onNavigateTab,
  onOpenGoalSettings,
  onStartSmartDrill,
  onOpenSectionDrill
}: TodayDashboardBarProps): React.JSX.Element {
  const { examTargetDate, dailyGoalMinutes } = useSettingsStore(
    useShallow((s) => ({
      examTargetDate: s.examTargetDate,
      dailyGoalMinutes: s.dailyGoalMinutes
    }))
  )
  const [wbSummary, setWbSummary] = useState<WrongBookSummary | null>(null)
  const [drilling, setDrilling] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [planOpen, setPlanOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    window.api.wrongbook
      ?.summary?.()
      .then((res) => {
        if (!cancelled) setWbSummary(res)
      })
      .catch(swallow('todayDashboard.loadWrongbookSummary'))
    return () => {
      cancelled = true
    }
  }, [statsOverview?.totalAttempts])

  const countdownDays = useMemo(() => {
    if (!examTargetDate) return null
    return diffCalendarDays(examTargetDate, formatLocalDate())
  }, [examTargetDate])

  const todayMinutes = useMemo(() => {
    const todayLocal = formatLocalDate()
    const pt = statsOverview?.overall?.dailyActivity?.find((d) => d.date === todayLocal)
    return pt ? Math.round(pt.studyMs / 60_000) : 0
  }, [statsOverview])

  const goalPct = Math.min(100, Math.round((todayMinutes / Math.max(1, dailyGoalMinutes)) * 100))

  const weakSpot = useMemo(() => {
    const sections = (statsOverview?.sectionAccuracy ?? []).filter((s) => s.total >= 3)
    if (sections.length === 0) return null
    const weakest = [...sections].sort((a, b) => a.accuracy - b.accuracy)[0]!
    return weakest.accuracy < 0.85 ? weakest : null
  }, [statsOverview])

  const totalPendingWrong = useMemo(() => {
    if (!wbSummary) return 0
    return (
      wbSummary.listening.pending +
      wbSummary.reading.pending +
      wbSummary.writingTranslation.pending
    )
  }, [wbSummary])

  const studyPlan = useMemo(
    () =>
      computeDailyStudyPlan({
        countdownDays,
        dailyGoalMinutes,
        wrongBookSummary: wbSummary,
        statsOverview,
        weakSection: weakSpot
      }),
    [countdownDays, dailyGoalMinutes, wbSummary, statsOverview, weakSpot]
  )

  const handleOpenSectionTarget = (section: SectionCode): void => {
    const target = { section, mode: 'intensive' as const }
    if (onOpenSectionDrill) {
      onOpenSectionDrill(target)
    } else {
      window.dispatchEvent(new CustomEvent('cet6:open-section-drill', { detail: target }))
    }
  }

  const handleSmartDrill = async (): Promise<void> => {
    if (drilling || !hasPapers) return
    setDrilling(true)
    try {
      const sections = weakSpot ? [weakSpot.code] : undefined
      const hasWrongPending = (wbSummary?.listening.pending ?? 0) >= 5
      const primarySource: DrillFilter['source'] = hasWrongPending ? 'wrongbook' : 'bank'
      const filter: DrillFilter = {
        source: primarySource,
        ...(sections ? { sections } : {}),
        count: SMART_DRILL_COUNT
      }
      const res = await call(() => window.api.drill.compose(filter))
      const primaryItems = res.items ?? []

      if (primaryItems.length >= SMART_DRILL_COUNT) {
        onStartSmartDrill(res)
        return
      }

      // 错题本不足 10 题或为 0 时，保留薄弱 Section 约束向题库补齐
      if (primarySource === 'wrongbook') {
        const bankSameSection = await call(() =>
          window.api.drill.compose({
            source: 'bank',
            ...(sections ? { sections } : {}),
            count: SMART_DRILL_COUNT
          })
        )
        const bankItems = bankSameSection.items ?? []

        if (primaryItems.length > 0) {
          const seen = new Set(primaryItems.map((it) => it.questionId))
          const merged = [...primaryItems]
          for (const it of bankItems) {
            if (merged.length >= SMART_DRILL_COUNT) break
            if (!seen.has(it.questionId)) {
              seen.add(it.questionId)
              merged.push(it)
            }
          }
          onStartSmartDrill({ sessionId: res.sessionId, items: merged })
          return
        }

        if (bankItems.length > 0) {
          onStartSmartDrill(bankSameSection)
          return
        }
      } else if (primaryItems.length > 0) {
        onStartSmartDrill(res)
        return
      }

      // 若薄弱 Section 题库仍无可用题目，则放宽 Section 做全库兜底
      if (sections) {
        const fallback = await call(() =>
          window.api.drill.compose({ source: 'bank', count: SMART_DRILL_COUNT })
        )
        if (fallback.items.length > 0) {
          onStartSmartDrill(fallback)
          return
        }
      }

      toast.info('题库暂无可组卷题目')
    } catch (e) {
      toast.error(`智能推题失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setDrilling(false)
    }
  }

  return (
    <Surface
      elevation="flat"
      padding="none"
      className="mt-4 border-line bg-surface-sunken/45 px-3.5 py-2.5"
    >
      {collapsed ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-caption text-ink-2">
            <span className="font-medium text-ink">今日学习看板</span>
            {countdownDays !== null && (
              <Badge tone={countdownDays <= 14 ? 'warn' : 'brand'} className="tnum font-mono">
                {countdownDays > 0
                  ? `距考期 ${countdownDays} 天`
                  : countdownDays === 0
                    ? '今日开考'
                    : '考期已过'}
              </Badge>
            )}
            <span className="tnum font-mono text-ink-3">
              专注 {todayMinutes}/{dailyGoalMinutes}m
            </span>
            {wbSummary && (
              <span className="tnum font-mono text-ink-3">
                到期词 {wbSummary.vocabDueCount} · 待清错题 {totalPendingWrong}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPlanOpen(true)}
              className="inline-flex items-center gap-1 rounded-pill border border-accent/35 bg-accent/10 px-2.5 py-0.5 text-caption font-medium text-accent transition-colors hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <TargetIcon size="xs" />
              <span>今日计划</span>
            </button>
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={false}
              onClick={() => setCollapsed(false)}
            >
              <ChevronRightIcon size="xs" />
              <span>展开看板</span>
            </Button>
          </div>
        </div>
      ) : (
        <Collapsible open={!collapsed}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              {/* 考期倒计时 */}
              <div className="flex items-center gap-2">
                {countdownDays !== null ? (
                  <button
                    type="button"
                    onClick={onOpenGoalSettings}
                    title="点击修改目标考期与每日学习目标"
                    className="rounded-pill transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <Badge
                      tone={countdownDays <= 14 ? 'warn' : 'brand'}
                      className="tnum cursor-pointer font-mono"
                    >
                      {countdownDays > 0
                        ? `距考期 ${countdownDays} 天`
                        : countdownDays === 0
                          ? '今日开考'
                          : '考期已过 · 点击更新'}
                    </Badge>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenGoalSettings}
                    className="inline-flex min-h-6 items-center rounded-pill border border-dashed border-line-strong px-2.5 py-0.5 text-caption text-ink-3 transition-colors hover:border-accent/50 hover:text-accent"
                  >
                    + 设定考期倒计时
                  </button>
                )}
              </div>

              {/* 今日专注目标 */}
              <div className="flex items-center gap-2 text-caption text-ink-2">
                <span className="text-ink-3">今日专注</span>
                <div
                  role="progressbar"
                  aria-label="今日专注进度"
                  aria-valuemin={0}
                  aria-valuenow={todayMinutes}
                  aria-valuemax={Math.max(1, dailyGoalMinutes)}
                  aria-valuetext={`${todayMinutes} / ${dailyGoalMinutes} 分钟`}
                  className="h-1.5 w-20 overflow-hidden rounded-pill bg-surface-sunken ring-1 ring-line"
                >
                  <div
                    className="h-full rounded-pill bg-accent transition-[width] duration-200"
                    style={{ width: `${goalPct}%` }}
                  />
                </div>
                <span className="tnum font-mono text-ink">
                  {todayMinutes}/{dailyGoalMinutes}m
                </span>
              </div>

              {/* 待办提醒：到期词与待清错题 */}
              {wbSummary && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateTab('vocab')}
                    className="inline-flex items-center gap-1.5 rounded-ctl border border-line bg-surface px-2.5 py-1 text-caption text-ink-2 transition-colors hover:border-accent/45 hover:text-accent"
                  >
                    <span>到期词汇</span>
                    <span
                      className={cn(
                        'tnum font-mono font-semibold',
                        wbSummary.vocabDueCount > 0 ? 'text-accent' : 'text-ink'
                      )}
                    >
                      {wbSummary.vocabDueCount}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('wrongbook')}
                    className="inline-flex items-center gap-1.5 rounded-ctl border border-line bg-surface px-2.5 py-1 text-caption text-ink-2 transition-colors hover:border-accent/45 hover:text-accent"
                  >
                    <span>待清错题</span>
                    <span
                      className={cn(
                        'tnum font-mono font-semibold',
                        totalPendingWrong > 0 ? 'text-warn' : 'text-ink'
                      )}
                    >
                      {totalPendingWrong}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* 薄弱专项深链与智能推题 + 今日计划 + 收起按钮 */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPlanOpen(true)}
                className="inline-flex min-h-7 items-center gap-1.5 rounded-pill border border-accent/35 bg-accent/10 px-3 py-1 text-caption font-medium text-accent transition-colors hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <TargetIcon size="xs" />
                <span>今日计划</span>
                <span className="text-accent/80">· {studyPlan.phase.label}</span>
              </button>
              {weakSpot ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!hasPapers}
                  title={!hasPapers ? '题库为空，请先导入真题素材' : '前往听力专项中心针对性强化薄弱项'}
                  onClick={() => handleOpenSectionTarget(weakSpot.code)}
                >
                  薄弱突破：{SECTION_NAME[weakSpot.code] ?? weakSpot.code} (
                  {Math.round(weakSpot.accuracy * 100)}%) · 专项精听
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  loading={drilling}
                  disabled={!hasPapers || drilling}
                  title={!hasPapers ? '题库为空，请先导入真题素材' : undefined}
                  onClick={() => void handleSmartDrill()}
                >
                  智能推题 · 10 题速练
                </Button>
              )}
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={true}
                onClick={() => setCollapsed(true)}
              >
                <ChevronRightIcon size="xs" className="rotate-90" />
                <span>收起</span>
              </Button>
            </div>
          </div>
        </Collapsible>
      )}
      <StudyPlanDrawer
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        plan={studyPlan}
        examTargetDate={examTargetDate}
        hasPapers={hasPapers}
        drilling={drilling}
        onOpenGoalSettings={onOpenGoalSettings}
        onNavigateTab={onNavigateTab}
        onStartSmartDrill={() => void handleSmartDrill()}
        onOpenSectionDrill={handleOpenSectionTarget}
      />
    </Surface>
  )
}
