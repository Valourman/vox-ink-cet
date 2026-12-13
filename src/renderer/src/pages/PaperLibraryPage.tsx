import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatLocalDate } from '@shared/date'
import { swallow } from '@shared/swallow'
import { getListeningDifficultyInfo } from '@shared/listening-difficulty'
import type {
  AppHealth,
  AttemptMode,
  DrillComposeResult,
  ListeningDifficultyLevel,
  ListeningDifficultyMeta,
  ListeningLoopHistoryItem,
  PaperSummary,
  StatsOverview
} from '@shared/types/domain'
import type { LastPracticeRecord } from '../stores/settings.store'
import { LoopHistoryDrawer } from '../components/library/LoopHistoryDrawer'
import { TodayDashboardBar } from '../components/library/TodayDashboardBar'
import { cn } from '../lib/cn'
import { call } from '../lib/ipc'
import { runViewTransition } from '../lib/view-transition'
import { PageErrorState } from '../components/layout'
import {
  Badge,
  Button,
  ChevronRightIcon,
  Collapsible,
  EmptyState,
  PlayIcon,
  RefreshIcon,
  RepeatIcon,
  Segmented,
  Select,
  Skeleton,
  Surface,
  toast,
  type SegmentedOption,
  type SelectOption
} from '../components/ui'

export type LevelFilter = 'all' | 'CET6' | 'CET4'
export type StatusFilter = 'all' | 'practiced' | 'unpracticed'
export type DifficultyFilter = 'all' | ListeningDifficultyLevel
export type PaperSortBy = 'year-desc' | 'diff-asc' | 'diff-desc'

export interface StartSessionOptions {
  /** 触发进卷的套卷标题 DOM 元素，用于动态绑定唯一 view-transition-name */
  vtTitleEl?: HTMLElement | null
  /** 触发进卷的套卷卡片容器 DOM 元素（可选） */
  vtCardEl?: HTMLElement | null
  /** 从循环足迹一键回练时透传的 A-B 循环区间（毫秒） */
  initialLoopRange?: { startMs: number; endMs: number } | null
}

const LEVEL_FILTERS: readonly SegmentedOption<LevelFilter>[] = [
  { value: 'all', label: '全部级别' },
  { value: 'CET6', label: 'CET-6' },
  { value: 'CET4', label: 'CET-4' }
]

const STATUS_FILTERS: readonly SegmentedOption<StatusFilter>[] = [
  { value: 'all', label: '全部状态' },
  { value: 'practiced', label: '已作答' },
  { value: 'unpracticed', label: '未作答' }
]

const DIFFICULTY_OPTIONS: readonly SelectOption[] = [
  { value: 'all', label: '全部难度' },
  { value: '1', label: '1 档 · 偏易' },
  { value: '2', label: '2 档 · 较易' },
  { value: '3', label: '3 档 · 适中' },
  { value: '4', label: '4 档 · 较难' },
  { value: '5', label: '5 档 · 偏难' }
]

const SORT_OPTIONS: readonly SelectOption[] = [
  { value: 'year-desc', label: '默认（按年份）' },
  { value: 'diff-asc', label: '难度从易到难' },
  { value: 'diff-desc', label: '难度从难到易' }
]

const DIFFICULTY_LEVELS: readonly ListeningDifficultyLevel[] = [1, 2, 3, 4, 5]

const SKELETON_CARD_IDS = [1, 2, 3, 4, 5, 6, 7, 8] as const

function normalizePaperLevel(paper: PaperSummary): 'CET4' | 'CET6' {
  const lv = (paper.level ?? '').toUpperCase()
  if (lv === 'CET4' || paper.title.toUpperCase().includes('CET-4')) return 'CET4'
  return 'CET6'
}

function isPaperPracticed(paper: PaperSummary): boolean {
  return paper.attemptCount > 0 || paper.lastScore !== null
}

function getDurationMinutes(durationMs: number | null): number | null {
  if (durationMs === null || durationMs <= 0) return null
  return Math.round(durationMs / 60000)
}

function getSectionHint(level: 'CET4' | 'CET6'): string {
  return level === 'CET4'
    ? 'Section A 新闻报道 · Section B 长对话 · Section C 听力篇章'
    : 'Section A 长对话 · Section B 听力篇章 · Section C 讲座讲话'
}

/** 基于 paper.id 确定性生成 24 根静态声波装饰高度（纯视觉节奏提示，不冒充真实 peaks） */
function generateMiniWaveBars(paperId: number): number[] {
  const bars: number[] = []
  for (let i = 0; i < 24; i++) {
    const waveA = Math.sin(paperId * 1.73 + i * 0.62)
    const waveB = Math.cos(paperId * 0.91 - i * 1.14)
    const normalized = (waveA * 0.58 + waveB * 0.42 + 1) * 0.5
    const height = Math.round(4 + normalized * 12)
    bars.push(Math.max(4, Math.min(16, height)))
  }
  return bars
}

function groupByYearDesc(list: PaperSummary[]): { year: number; papers: PaperSummary[] }[] {
  const map = new Map<number, PaperSummary[]>()
  for (const paper of list) {
    const arr = map.get(paper.year)
    if (arr) arr.push(paper)
    else map.set(paper.year, [paper])
  }
  return Array.from(map.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([year, items]) => ({ year, papers: items }))
}

function formatHardWordPercent(ratio: number): number {
  const pct = ratio <= 1 ? ratio * 100 : ratio
  return Math.max(0, Math.round(pct))
}

function DifficultyMeter({
  level,
  meta
}: {
  level: ListeningDifficultyLevel
  meta?: ListeningDifficultyMeta | null
}): React.JSX.Element | null {
  const info = getListeningDifficultyInfo(level)
  if (!info) return null
  const activeBarClass =
    level <= 2 ? 'bg-ok' : level === 3 ? 'bg-accent' : level === 4 ? 'bg-warn' : 'bg-bad'

  const tooltipText = meta
    ? `${info.label}（${level}/5）· 语速 ${Math.round(meta.wpm)} WPM · 超纲词 ${formatHardWordPercent(meta.hardWordRatio)}%`
    : `${info.label}（${level}/5）· ${info.description}`

  return (
    <div
      className="inline-flex items-center gap-1.5"
      title={tooltipText}
      aria-label={tooltipText}
    >
      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
        {DIFFICULTY_LEVELS.map((step) => (
          <span
            key={step}
            className={cn(
              'h-2 w-1.5 rounded-[1px] transition-colors',
              step <= level ? activeBarClass : 'bg-line-strong/60'
            )}
          />
        ))}
      </span>
      <span className="text-micro font-medium text-ink-3">{info.label}</span>
    </div>
  )
}

function MiniWavePreview({
  paperId,
  level,
  questionCount,
  durationMin
}: {
  paperId: number
  level: 'CET4' | 'CET6'
  questionCount: number
  durationMin: number | null
}): React.JSX.Element {
  const bars = useMemo(() => generateMiniWaveBars(paperId), [paperId])

  return (
    <div
      className="mini-wave-slot mt-3 mb-2.5 flex h-8 items-center justify-between gap-2.5 rounded-sm border border-transparent bg-surface-sunken px-2.5"
      title={`音频声波节奏预览（装饰） · ${getSectionHint(level)}`}
    >
      <svg
        viewBox="0 0 120 18"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="mini-wave-svg h-4 min-w-0 flex-1"
      >
        {bars.map((barH, idx) => (
          <rect
            key={idx}
            x={idx * 5}
            y={(18 - barH) / 2}
            width="2.4"
            height={barH}
            rx="1"
            fill="currentColor"
          />
        ))}
      </svg>
      <span className="tnum shrink-0 whitespace-nowrap font-mono text-micro text-ink-3">
        {questionCount} 题{durationMin !== null ? ` · ${durationMin} 分钟` : ''}
      </span>
    </div>
  )
}

function PaperCard({
  paper,
  onStartSession
}: {
  paper: PaperSummary
  onStartSession: (paperId: number, mode: AttemptMode, options?: StartSessionOptions) => void
}): React.JSX.Element {
  const cardRef = useRef<HTMLElement | null>(null)
  const titleRef = useRef<HTMLSpanElement | null>(null)

  const durationMin = getDurationMinutes(paper.durationMs)
  const level = normalizePaperLevel(paper)
  const isCet4 = level === 'CET4'
  const mm = String(paper.month).padStart(2, '0')

  return (
    <article
      ref={cardRef}
      data-paper-id={paper.id}
      className="paper-card flex flex-col justify-between rounded-card border border-line bg-surface p-4 text-left shadow-card hover:border-accent"
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <span
            ref={titleRef}
            data-paper-vt-title={paper.id}
            className="inline-flex w-fit items-baseline gap-1.5 whitespace-nowrap"
          >
            <span className="tnum font-display text-heading leading-none tracking-tight text-ink">
              {paper.year}.{mm}
            </span>
            <span className="text-fine font-medium text-ink-2">· 第 {paper.setNo} 套</span>
          </span>

          <Badge tone={isCet4 ? 'neutral' : 'brand'} className="shrink-0 font-mono text-micro">
            {isCet4 ? 'CET-4' : 'CET-6'}
          </Badge>
        </div>

        <MiniWavePreview
          paperId={paper.id}
          level={level}
          questionCount={paper.questionCount}
          durationMin={durationMin}
        />

        {(paper.difficultyLevel || paper.duplicateAudioOfTitle) && (
          <div className="mb-2 flex min-h-5 flex-wrap items-center justify-between gap-1.5">
            {paper.difficultyLevel ? (
              <DifficultyMeter level={paper.difficultyLevel} meta={paper.difficultyMeta} />
            ) : (
              <span />
            )}

            {paper.duplicateAudioOfTitle && (
              <span
                className="shrink-0"
                title={`该套试卷与「${paper.duplicateAudioOfTitle}」共享同一套音频素材`}
              >
                <Badge tone="neutral" className="px-1.5 py-0 text-micro">
                  {paper.duplicateAudioOfTitle.startsWith('音频同')
                    ? paper.duplicateAudioOfTitle
                    : `音频同${paper.duplicateAudioOfTitle}`}
                </Badge>
              </span>
            )}
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between gap-2 border-t border-line py-2.5">
          <div className="min-w-0">
            {paper.lastScore !== null ? (
              <span
                className="inline-flex items-baseline gap-1.5 whitespace-nowrap"
                title="按题数线性折算，仅供参考"
              >
                <Badge tone="brand" className="shrink-0 whitespace-nowrap px-1.5 py-0 text-micro">
                  估算
                </Badge>
                <span className="tnum font-mono text-title font-semibold text-ink">
                  {paper.lastScore.toFixed(1)}
                </span>
                <span className="tnum whitespace-nowrap text-caption text-ink-3">/ 248.5</span>
              </span>
            ) : (
              <span className="whitespace-nowrap text-caption font-medium text-ink-3">尚未作答</span>
            )}
          </div>

          <span
            className="shrink-0 whitespace-nowrap font-mono text-micro text-ink-3"
            title={getSectionHint(level)}
          >
            {paper.attemptCount > 0 ? `已练 ${paper.attemptCount} 次` : '01·02·03'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="outline"
            size="md"
            onClick={() =>
              onStartSession(paper.id, 'practice', {
                vtTitleEl: titleRef.current,
                vtCardEl: cardRef.current
              })
            }
            className="min-h-9 px-2 text-fine"
          >
            自主练习
          </Button>
          <Button
            variant="subtle"
            size="md"
            onClick={() =>
              onStartSession(paper.id, 'mock', {
                vtTitleEl: titleRef.current,
                vtCardEl: cardRef.current
              })
            }
            className="min-h-9 border border-accent/35 bg-accent-soft px-2 text-fine text-accent hover:bg-accent hover:text-accent-ink"
          >
            全真模考
          </Button>
        </div>
      </div>
    </article>
  )
}

function LibrarySkeletonGrid(): React.JSX.Element {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="正在读取真题目录">
      <div>
        <div className="mb-4 flex items-baseline justify-between gap-4 border-b border-line-strong pb-2">
          <div className="flex items-baseline gap-3">
            <Skeleton variant="rect" className="h-7 max-w-16 shrink-0" />
            <span className="whitespace-nowrap font-mono text-micro uppercase tracking-wider text-ink-3">
              LOADING ACOUSTIC INDEX…
            </span>
          </div>
          <Skeleton variant="rect" className="h-4 max-w-12 shrink-0" />
        </div>

        <div className="grid grid-cols-1 gap-3.5 @[640px]:grid-cols-2 @[960px]:grid-cols-3 @[1240px]:grid-cols-4">
          {SKELETON_CARD_IDS.map((idx) => (
            <div
              key={idx}
              className="flex flex-col justify-between rounded-card border border-line bg-surface p-4 shadow-card"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <Skeleton variant="rect" className="h-5 max-w-28" />
                  <Skeleton variant="rect" className="h-5 max-w-12 shrink-0 rounded-pill" />
                </div>
                <Skeleton variant="waveform" bars={24} className="my-3 h-8" />
              </div>
              <div className="border-t border-line pt-2.5">
                <Skeleton variant="text" lines={2} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export interface PaperLibraryPageProps {
  papers: PaperSummary[] | null
  error: string | null
  levelFilter: LevelFilter
  onLevelFilterChange: (next: LevelFilter) => void
  statusFilter: StatusFilter
  onStatusFilterChange: (next: StatusFilter) => void
  yearFilter: 'all' | number
  onYearFilterChange: (next: 'all' | number) => void
  statsOverview: StatsOverview | null
  lastPractice: LastPracticeRecord | null
  onReload: () => void
  onStartSession: (paperId: number, mode: AttemptMode, options?: StartSessionOptions) => void
  onNavigateTab?: (tab: 'vocab' | 'wrongbook' | 'topic') => void
  onOpenGoalSettings?: () => void
  onStartSmartDrill?: (result: DrillComposeResult) => void
}

export default function PaperLibraryPage({
  papers,
  error,
  levelFilter,
  onLevelFilterChange,
  statusFilter,
  onStatusFilterChange,
  yearFilter,
  onYearFilterChange,
  statsOverview,
  lastPractice,
  onReload,
  onStartSession,
  onNavigateTab,
  onOpenGoalSettings,
  onStartSmartDrill
}: PaperLibraryPageProps): React.JSX.Element {
  const resumeTitleRef = useRef<HTMLSpanElement | null>(null)
  const [appHealth, setAppHealth] = useState<AppHealth | null>(null)
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyFilter>('all')
  const [sortBy, setSortBy] = useState<PaperSortBy>('year-desc')
  const [filterBarOpen, setFilterBarOpen] = useState(true)
  const [yearOverrides, setYearOverrides] = useState<Map<number, boolean>>(() => new Map())
  const [loopDrawerOpen, setLoopDrawerOpen] = useState(false)
  const [loopHistory, setLoopHistory] = useState<ListeningLoopHistoryItem[]>([])
  const [loopLoading, setLoopLoading] = useState(false)
  const [deletingLoopId, setDeletingLoopId] = useState<number | null>(null)

  const refreshLoopHistory = useCallback(async () => {
    const listApi = window.api.paper?.listLoopHistory
    if (!listApi) return
    setLoopLoading(true)
    try {
      const items = await call(() => listApi(50))
      setLoopHistory(items)
    } catch {
      // 静默容错，不阻断主页面浏览
    } finally {
      setLoopLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshLoopHistory()
  }, [refreshLoopHistory])

  const handleOpenLoopDrawer = useCallback(() => {
    setLoopDrawerOpen(true)
    void refreshLoopHistory()
  }, [refreshLoopHistory])

  const handleDeleteLoop = useCallback(async (id: number) => {
    const deleteApi = window.api.paper?.deleteLoop
    if (!deleteApi) return
    setDeletingLoopId(id)
    try {
      await call(() => deleteApi(id))
      setLoopHistory((prev) => prev.filter((item) => item.id !== id))
      toast.success('已删除该循环足迹')
    } catch (e) {
      toast.error(`删除失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setDeletingLoopId((curr) => (curr === id ? null : curr))
    }
  }, [])

  const handleReplayLoop = useCallback(
    (item: ListeningLoopHistoryItem) => {
      setLoopDrawerOpen(false)
      onStartSession(item.paperId, 'practice', {
        initialLoopRange: {
          startMs: item.startMs,
          endMs: item.endMs
        }
      })
    },
    [onStartSession]
  )

  // 仅当题库为空时按需获取本地素材根目录路径，供用户直接定位导入位置
  useEffect(() => {
    if (papers === null || papers.length > 0) return
    let cancelled = false
    window.api.app
      ?.health?.()
      .then((health) => {
        if (!cancelled) setAppHealth(health)
      })
      .catch(swallow('paperLibrary.loadAppHealth'))
    return () => {
      cancelled = true
    }
  }, [papers])

  const yearBounds = useMemo(() => {
    if (!papers || papers.length === 0) return null
    let minYear = papers[0].year
    let maxYear = papers[0].year
    const yearSet = new Set<number>()
    for (const p of papers) {
      if (p.year < minYear) minYear = p.year
      if (p.year > maxYear) maxYear = p.year
      yearSet.add(p.year)
    }
    const yearsDesc = Array.from(yearSet).sort((a, b) => b - a)
    return { minYear, maxYear, yearsDesc }
  }, [papers])

  const yearOptions = useMemo<SelectOption[]>(() => {
    const base: SelectOption[] = [
      {
        value: 'all',
        label: yearBounds
          ? `全部年份 (${yearBounds.minYear}–${yearBounds.maxYear})`
          : '全部年份'
      }
    ]
    if (!yearBounds) return base
    for (const y of yearBounds.yearsDesc) {
      base.push({ value: String(y), label: `${y} 年` })
    }
    return base
  }, [yearBounds])

  const practicedCount = useMemo(() => {
    if (!papers) return 0
    return papers.filter(isPaperPracticed).length
  }, [papers])

  const todayPracticeCount = useMemo(() => {
    if (!statsOverview?.accuracyTrend?.length) return 0
    const todayLocal = formatLocalDate()
    let count = 0
    for (const pt of statsOverview.accuracyTrend) {
      if (pt.date === todayLocal) {
        count += pt.count
      }
    }
    return count
  }, [statsOverview])

  const resumeTarget = useMemo(() => {
    if (!papers || papers.length === 0) return null
    if (lastPractice) {
      const matched = papers.find((p) => p.id === lastPractice.paperId)
      if (matched) {
        const mode: AttemptMode = lastPractice.mode === 'mock' ? 'mock' : 'practice'
        return { paper: matched, mode, isResume: true }
      }
    }
    const firstPracticed = papers.find(isPaperPracticed)
    if (firstPracticed) {
      return { paper: firstPracticed, mode: 'practice' as AttemptMode, isResume: true }
    }
    return { paper: papers[0], mode: 'practice' as AttemptMode, isResume: false }
  }, [papers, lastPractice])

  const filteredPapers = useMemo(() => {
    if (papers === null) return null
    return papers.filter((p) => {
      if (levelFilter !== 'all' && normalizePaperLevel(p) !== levelFilter) return false
      const practiced = isPaperPracticed(p)
      if (statusFilter === 'practiced' && !practiced) return false
      if (statusFilter === 'unpracticed' && practiced) return false
      if (yearFilter !== 'all' && p.year !== yearFilter) return false
      if (difficultyFilter !== 'all' && p.difficultyLevel !== difficultyFilter) return false
      return true
    })
  }, [papers, levelFilter, statusFilter, yearFilter, difficultyFilter])

  const sortedPapers = useMemo(() => {
    if (!filteredPapers) return []
    if (sortBy === 'year-desc') return filteredPapers
    const dir = sortBy === 'diff-asc' ? 1 : -1
    return [...filteredPapers].sort((a, b) => {
      const da = a.difficultyLevel ?? null
      const db = b.difficultyLevel ?? null
      if (da === null && db === null) return b.year - a.year || a.setNo - b.setNo
      if (da === null) return 1
      if (db === null) return -1
      if (da !== db) return (da - db) * dir
      return b.year - a.year || b.month - a.month || a.setNo - b.setNo
    })
  }, [filteredPapers, sortBy])

  const yearGroups = useMemo(() => {
    if (!filteredPapers || sortBy !== 'year-desc') return []
    return groupByYearDesc(filteredPapers)
  }, [filteredPapers, sortBy])

  const runWithFilterTransition = useCallback((applyUpdate: () => void) => {
    runViewTransition({
      kind: 'filter',
      update: applyUpdate
    })
  }, [])

  const resetAllFilters = useCallback(() => {
    runWithFilterTransition(() => {
      onLevelFilterChange('all')
      onStatusFilterChange('all')
      onYearFilterChange('all')
      setDifficultyFilter('all')
      setSortBy('year-desc')
      setYearOverrides(new Map())
    })
  }, [runWithFilterTransition, onLevelFilterChange, onStatusFilterChange, onYearFilterChange])

  const handleResumeStart = useCallback(() => {
    if (!resumeTarget) return
    const { paper, mode } = resumeTarget
    const cardTitleEl = document.querySelector<HTMLElement>(`[data-paper-vt-title="${paper.id}"]`)
    const cardEl = document.querySelector<HTMLElement>(`[data-paper-id="${paper.id}"]`)
    const rect = cardTitleEl?.getBoundingClientRect()
    const isCardTitleInViewport =
      Boolean(rect) &&
      rect!.height > 0 &&
      rect!.top >= 48 &&
      rect!.bottom <= window.innerHeight

    onStartSession(paper.id, mode, {
      vtTitleEl: isCardTitleInViewport ? cardTitleEl : resumeTitleRef.current,
      vtCardEl: isCardTitleInViewport ? cardEl : null
    })
  }, [resumeTarget, onStartSession])

  const activeFilterValueCount =
    (levelFilter !== 'all' ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0) +
    (yearFilter !== 'all' ? 1 : 0) +
    (difficultyFilter !== 'all' ? 1 : 0) +
    (sortBy !== 'year-desc' ? 1 : 0)

  const forceExpandAllYears = activeFilterValueCount > 0 || yearGroups.length <= 1
  const isYearGroupOpen = useCallback(
    (year: number, idx: number): boolean => {
      if (yearOverrides.has(year)) return yearOverrides.get(year)!
      return forceExpandAllYears || idx < 1
    },
    [yearOverrides, forceExpandAllYears]
  )
  const allYearsExpanded =
    yearGroups.length > 0 && yearGroups.every((g, idx) => isYearGroupOpen(g.year, idx))

  const toggleYearGroup = useCallback(
    (year: number, idx: number) => {
      const nextOpen = !isYearGroupOpen(year, idx)
      setYearOverrides((prev) => {
        const next = new Map(prev)
        next.set(year, nextOpen)
        return next
      })
    },
    [isYearGroupOpen]
  )

  const toggleAllYears = useCallback(() => {
    const targetOpen = !allYearsExpanded
    setYearOverrides(new Map(yearGroups.map((g) => [g.year, targetOpen])))
  }, [allYearsExpanded, yearGroups])

  const resumePaper = resumeTarget?.paper ?? null
  const resumeLevelLabel = resumePaper
    ? normalizePaperLevel(resumePaper) === 'CET4'
      ? 'CET-4'
      : 'CET-6'
    : null
  const resumeButtonLabel = resumeTarget
    ? resumeTarget.isResume
      ? resumeTarget.mode === 'mock'
        ? '继续全真模考'
        : '继续上次练习'
      : '快速开始练习'
    : ''

  return (
    <div className="rise @container">
      {/* 编辑式刊头：左栏刊物标题与学习状态 + 右栏单层续练入口 */}
      <section
        aria-label="听力真题刊头与学习状态"
        className="grid grid-cols-1 gap-4 border-b border-line pb-5 @[960px]:grid-cols-[minmax(0,1.35fr)_minmax(340px,0.95fr)] @[960px]:items-end"
      >
        <div className="min-w-0">
          <div className="font-mono text-micro uppercase tracking-wider text-accent">
            {papers && yearBounds
              ? `ARCHIVE · ${yearBounds.minYear}–${yearBounds.maxYear} · ${papers.length} PAPERS READY`
              : 'ARCHIVE · CET-4 & CET-6 LISTENING'}
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-3">
            <h1
              tabIndex={-1}
              className="font-display text-display leading-none tracking-tight text-ink focus:outline-none"
            >
              听力真题
            </h1>
            <span lang="en" className="font-display text-heading italic text-ink-3">
              Editorial Listening
            </span>
          </div>
          <p className="mt-2 max-w-[62ch] text-fine leading-relaxed text-ink-2">
            {papers && papers.length > 0 ? (
              <span className="tnum">
                已练 <strong className="font-semibold text-ink">{practicedCount}</strong> /{' '}
                {papers.length} 套
                {statsOverview && (
                  <>
                    {' '}
                    · 连续{' '}
                    <strong className="font-semibold text-ink">{statsOverview.streakDays}</strong> 天
                    {' · '}累计 {statsOverview.totalAttempts} 次提交
                  </>
                )}
                {todayPracticeCount > 0 && ` · 今日 ${todayPracticeCount} 题`}
              </span>
            ) : (
              '精选四六级历年听力全真音频与逐句精听时间轴，点击套卷即刻关灯进入 Studio 精听暗场。'
            )}
          </p>
        </div>

        {resumeTarget && resumePaper && (
          <Surface
            elevation="flat"
            padding="sm"
            className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-caption text-ink-3">
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-pill bg-ok" />
                <span>
                  {resumeTarget.isResume ? '上次停留在 / 最近练习' : '推荐首练 · 最新真题'}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-2">
                <span
                  ref={resumeTitleRef}
                  className="tnum inline-flex w-fit items-baseline gap-1.5 whitespace-nowrap font-display text-heading leading-none text-ink"
                >
                  {resumePaper.year}.{String(resumePaper.month).padStart(2, '0')} · 第{' '}
                  {resumePaper.setNo} 套
                </span>
                {resumeLevelLabel && (
                  <Badge
                    tone={resumeLevelLabel === 'CET-4' ? 'neutral' : 'brand'}
                    className="px-1.5 py-0 font-mono text-micro"
                  >
                    {resumeLevelLabel}
                  </Badge>
                )}
                {resumePaper.lastScore !== null && (
                  <span
                    className="inline-flex items-baseline gap-1"
                    title="按题数线性折算，仅供参考"
                  >
                    <Badge tone="brand" className="shrink-0 whitespace-nowrap px-1.5 py-0 text-micro">
                      估算
                    </Badge>
                    <span className="tnum font-mono text-fine font-semibold text-ink">
                      {resumePaper.lastScore.toFixed(1)}
                    </span>
                  </span>
                )}
              </div>
            </div>

            <Button
              variant="primary"
              size="md"
              leftIcon={<PlayIcon size="sm" />}
              onClick={handleResumeStart}
              className="min-h-9 shrink-0 whitespace-nowrap"
            >
              {resumeButtonLabel}
            </Button>
          </Surface>
        )}
      </section>

      {onNavigateTab && onOpenGoalSettings && onStartSmartDrill && (
        <TodayDashboardBar
          statsOverview={statsOverview}
          hasPapers={Boolean(papers && papers.length > 0)}
          onNavigateTab={onNavigateTab}
          onOpenGoalSettings={onOpenGoalSettings}
          onStartSmartDrill={onStartSmartDrill}
        />
      )}

      {/* 多维筛选工具条（级别 × 完成状态 × 年份 × 相对难度 × 排序） */}
      {papers && papers.length > 0 && (
        <div className="border-b border-line py-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={filterBarOpen ? 'ghost' : 'subtle'}
                size="sm"
                aria-expanded={filterBarOpen}
                onClick={() => setFilterBarOpen((v) => !v)}
                className="min-h-8"
              >
                <ChevronRightIcon
                  size="xs"
                  className={cn(
                    'transition-transform duration-150 motion-reduce:transition-none',
                    filterBarOpen && 'rotate-90'
                  )}
                />
                <span>
                  {filterBarOpen
                    ? '收起筛选'
                    : activeFilterValueCount > 0
                      ? `展开筛选（已选 ${activeFilterValueCount} 项）`
                      : '展开筛选'}
                </span>
              </Button>
              {!filterBarOpen && activeFilterValueCount > 0 && (
                <Button variant="ghost" size="sm" onClick={resetAllFilters} className="min-h-8">
                  重置筛选
                </Button>
              )}
            </div>

            <div className="flex items-center gap-3">
              {sortBy === 'year-desc' && yearGroups.length > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={allYearsExpanded}
                  onClick={toggleAllYears}
                  className="min-h-8 whitespace-nowrap"
                >
                  {allYearsExpanded ? '折叠全部' : '展开全部'}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                leftIcon={<RepeatIcon size="xs" />}
                onClick={handleOpenLoopDrawer}
                className="tnum min-h-8 whitespace-nowrap"
              >
                最近卡壳句（{loopHistory.length}）
              </Button>
              <span className="tnum font-mono text-caption text-ink-3">
                显示 {filteredPapers?.length ?? 0} / {papers.length} 套
              </span>
            </div>
          </div>

          <Collapsible open={filterBarOpen}>
            <div className="mt-3 flex flex-wrap items-center gap-2.5 border-t border-line/70 pt-3">
              <Segmented
                aria-label="级别筛选"
                options={LEVEL_FILTERS}
                value={levelFilter}
                onChange={(next) => runWithFilterTransition(() => onLevelFilterChange(next))}
              />
              <Segmented
                aria-label="完成状态筛选"
                options={STATUS_FILTERS}
                value={statusFilter}
                onChange={(next) => runWithFilterTransition(() => onStatusFilterChange(next))}
              />
              <Select
                aria-label="年份筛选"
                size="sm"
                value={String(yearFilter)}
                options={yearOptions}
                onChange={(e) => {
                  const val = e.target.value
                  runWithFilterTransition(() =>
                    onYearFilterChange(val === 'all' ? 'all' : Number(val))
                  )
                }}
                containerClassName="w-44"
              />
              <Select
                aria-label="相对难度筛选"
                size="sm"
                value={String(difficultyFilter)}
                options={DIFFICULTY_OPTIONS}
                onChange={(e) => {
                  const val = e.target.value
                  runWithFilterTransition(() =>
                    setDifficultyFilter(
                      val === 'all' ? 'all' : (Number(val) as ListeningDifficultyLevel)
                    )
                  )
                }}
                containerClassName="w-36"
              />
              <Select
                aria-label="排序方式"
                size="sm"
                value={sortBy}
                options={SORT_OPTIONS}
                onChange={(e) => {
                  const val = e.target.value as PaperSortBy
                  runWithFilterTransition(() => setSortBy(val))
                }}
                containerClassName="w-36"
              />
              {activeFilterValueCount > 0 && (
                <Button variant="ghost" size="sm" onClick={resetAllFilters} className="min-h-8">
                  重置筛选
                </Button>
              )}
            </div>
          </Collapsible>
        </div>
      )}

      {/* 状态分支：错误态 / 声波骨架屏 / 空库指引 / 筛选空态 / 年份时间轴 */}
      <div className={cn('pt-5', !error && filteredPapers !== null && 'paper-catalog-vt')}>
        {error && <PageErrorState title="听力真题加载失败" message={error} onRetry={onReload} />}

        {!error && filteredPapers === null && <LibrarySkeletonGrid />}

        {!error && filteredPapers !== null && papers!.length === 0 && (
          <EmptyState
            title="题库还是空的"
            hint={
              appHealth?.assetsRoot
                ? `未检测到真题音频素材。请将四级素材放入 cet4/、六级素材放入 cet6/（目录：${appHealth.assetsRoot}），然后重新检测题库。`
                : '应用未检测到真题音频素材。请点击下方按钮打开本地素材目录，将四级（cet4/）或六级（cet6/）音频与题库素材放入后重新检测。'
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => {
                    void call(() => window.api.app.openAssetsFolder()).catch((e) => {
                      toast.error(
                        `无法打开素材目录：${e instanceof Error ? e.message : String(e)}`
                      )
                    })
                  }}
                >
                  打开本地素材目录
                </Button>
                <Button
                  variant="outline"
                  size="md"
                  leftIcon={<RefreshIcon size="sm" />}
                  onClick={onReload}
                >
                  重新检测题库
                </Button>
              </div>
            }
          />
        )}

        {!error && filteredPapers !== null && papers!.length > 0 && filteredPapers.length === 0 && (
          <EmptyState
            title="当前筛选条件下没有匹配的真题"
            hint="可以放宽级别、完成状态或年份筛选条件，或一键重置恢复全部真题列表。"
            action={
              <Button variant="primary" size="sm" onClick={resetAllFilters}>
                重置全部筛选
              </Button>
            }
          />
        )}

        {!error && sortBy === 'year-desc' && yearGroups.length > 0 && (
          <div className="space-y-8">
            {yearGroups.map((group, idx) => {
              const isOpen = isYearGroupOpen(group.year, idx)
              return (
                <section key={group.year} aria-label={`${group.year} 年真题`}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleYearGroup(group.year, idx)}
                    className="group mb-4 flex w-full cursor-pointer items-center justify-between border-b border-line-strong pb-2 text-left transition-colors hover:border-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border transition-colors',
                          isOpen
                            ? 'border-line bg-surface-sunken text-ink-2 group-hover:border-accent/40 group-hover:bg-accent-soft group-hover:text-accent'
                            : 'border-accent/35 bg-accent-soft/65 text-accent'
                        )}
                      >
                        <ChevronRightIcon
                          size="xs"
                          className={cn(
                            'transition-transform duration-150 motion-reduce:transition-none',
                            isOpen && 'rotate-90'
                          )}
                        />
                      </span>
                      <h2 className="tnum font-display text-display leading-none text-ink group-hover:text-accent">
                        {group.year}
                      </h2>
                      <span className="font-mono text-micro uppercase tracking-wider text-ink-3">
                        ISSUE {group.year} · {group.papers.length} SETS
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="tnum font-mono text-caption text-ink-3">
                        {group.papers.length} 套
                      </span>
                      <span
                        className={cn(
                          'rounded-pill border px-2 py-0.5 text-micro transition-colors',
                          isOpen
                            ? 'border-line bg-surface-sunken/60 text-ink-3 group-hover:border-line-strong group-hover:text-ink-2'
                            : 'border-accent/35 bg-accent-soft/75 font-medium text-accent'
                        )}
                      >
                        {isOpen ? '收起' : `展开 ${group.papers.length} 套`}
                      </span>
                    </div>
                  </button>

                  <Collapsible open={isOpen}>
                    <div className="grid grid-cols-1 gap-3.5 @[640px]:grid-cols-2 @[960px]:grid-cols-3 @[1240px]:grid-cols-4">
                      {group.papers.map((paper) => (
                        <PaperCard
                          key={paper.id}
                          paper={paper}
                          onStartSession={onStartSession}
                        />
                      ))}
                    </div>
                  </Collapsible>
                </section>
              )
            })}
          </div>
        )}

        {!error && sortBy !== 'year-desc' && sortedPapers.length > 0 && (
          <section
            aria-label={sortBy === 'diff-asc' ? '按难度从易到难排序' : '按难度从难到易排序'}
          >
            <div className="mb-4 flex items-baseline justify-between border-b border-line-strong pb-2">
              <div className="flex items-baseline gap-3">
                <h2 className="font-display text-heading leading-none text-ink">
                  {sortBy === 'diff-asc' ? '难度从易到难' : '难度从难到易'}
                </h2>
                <span className="font-mono text-micro uppercase tracking-wider text-ink-3">
                  DIFFICULTY SORTED · {sortedPapers.length} SETS
                </span>
              </div>
              <span className="tnum font-mono text-caption text-ink-3">
                {sortedPapers.length} 套
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3.5 @[640px]:grid-cols-2 @[960px]:grid-cols-3 @[1240px]:grid-cols-4">
              {sortedPapers.map((paper) => (
                <PaperCard
                  key={paper.id}
                  paper={paper}
                  onStartSession={onStartSession}
                />
              ))}
            </div>
          </section>
        )}
      </div>

      <LoopHistoryDrawer
        open={loopDrawerOpen}
        onClose={() => setLoopDrawerOpen(false)}
        items={loopHistory}
        loading={loopLoading}
        deletingId={deletingLoopId}
        onDelete={handleDeleteLoop}
        onReplay={handleReplayLoop}
      />
    </div>
  )
}
