import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { EChartsOption } from '../lib/echarts-setup'
import type { StatsOverview, StatsRange } from '@shared/types/domain'
import { call, IpcError, toIpcError } from '../lib/ipc'
import { cn } from '../lib/cn'
import { useThemeScopeVersion } from '../lib/css-color'
import { PageErrorState, PageHeader, PageLoadingState } from '../components/layout'
import {
  Badge,
  Button,
  ChevronRightIcon,
  Collapsible,
  CollapsibleSection,
  EmptyState,
  InfoIcon,
  InlineAlert,
  SectionLabel,
  Segmented,
  Spinner,
  Surface,
  Tabs,
  type SegmentedOption,
  type TabItem
} from '../components/ui'
import {
  Chart,
  activityOption,
  buildMockDimensionInsight,
  buildMockTrendInsight,
  buildOverallActivityInsight,
  buildRadarInsight,
  buildReadingSectionInsight,
  buildReadingTrendInsight,
  buildStatsInsights,
  buildSubjectDistInsight,
  buildVocabInsight,
  buildWtScoreInsight,
  buildWtWordsInsight,
  chartPalette,
  mockDimensionCompareOption,
  mockScoreTrendOption,
  overallDailyActivityOption,
  radarOption,
  readingSectionOption,
  readingTrendOption,
  sectionOption,
  subjectDistributionOption,
  trendOption,
  typeOption,
  vocabDailyOption,
  wtScoreTrendOption,
  wtWordsOption
} from '../components/stats'

export type StatsTargetTab =
  | 'library'
  | 'topic'
  | 'reading'
  | 'writing-translation'
  | 'mock-exam'
  | 'vocab'
  | 'wrongbook'

interface StatsPageProps {
  onGoLibrary?: () => void
  onNavigateTab?: (tab: StatsTargetTab) => void
}

type StatsViewTab = 'overview' | 'listening' | 'reading' | 'wt' | 'vocab' | 'mock'
type ModeFilter = 'all' | 'mock' | 'practice'
type ActivityMetric = 'count' | 'minutes'

const MODE_OPTIONS: SegmentedOption<ModeFilter>[] = [
  { label: '全部', value: 'all' },
  { label: '模考', value: 'mock' },
  { label: '练习', value: 'practice' }
]

const RANGE_OPTIONS: SegmentedOption<StatsRange>[] = [
  { label: '近 7 天', value: '7d' },
  { label: '近 30 天', value: '30d' },
  { label: '近 90 天', value: '90d' },
  { label: '全部', value: 'all' }
]

const ACTIVITY_METRIC_OPTIONS: SegmentedOption<ActivityMetric>[] = [
  { label: '分科量', value: 'count' },
  { label: '学习时长', value: 'minutes' }
]

function studyTime(ms: number): string {
  const totalMin = Math.floor(Math.max(0, ms) / 60_000)
  return `${Math.floor(totalMin / 60)}h ${totalMin % 60}m`
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  return `${Math.round(v * 100)}%`
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  )

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (): void => setReduced(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  return reduced
}

function StatCard({
  index,
  label,
  value,
  suffix,
  subtext,
  tone = 'default',
  staggerIndex = 0
}: {
  index: string
  label: string
  value: string | number
  suffix?: string
  subtext?: string
  tone?: 'default' | 'accent' | 'ok' | 'warn'
  staggerIndex?: number
}): React.JSX.Element {
  const valueColor =
    tone === 'accent'
      ? 'text-accent'
      : tone === 'ok'
        ? 'text-ok'
        : tone === 'warn'
          ? 'text-warn'
          : 'text-ink'

  return (
    <div className="rise-stagger" style={{ '--stagger-i': staggerIndex } as CSSProperties}>
      <Surface elevation="raised" padding="md" className="h-full">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-micro tracking-wider text-ink-3 uppercase">
            {index} · {label}
          </span>
        </div>
        <div className={`tnum mt-2 font-display text-display leading-none ${valueColor}`}>
          {value}
          {suffix && (
            <span className="ml-1.5 font-sans text-title font-normal text-ink-3">{suffix}</span>
          )}
        </div>
        {subtext && <p className="tnum mt-2 text-caption text-ink-3">{subtext}</p>}
      </Surface>
    </div>
  )
}

function ChartCard({
  index,
  title,
  insight,
  empty,
  emptyHint = '暂无足够数据',
  emptyAction,
  headerRight,
  option,
  staggerIndex = 0
}: {
  index: string
  title: string
  insight: string
  empty: boolean
  emptyHint?: string
  emptyAction?: ReactNode
  headerRight?: ReactNode
  option: EChartsOption | null
  staggerIndex?: number
}): React.JSX.Element {
  const [open, setOpen] = useState(true)

  return (
    <div className="rise-stagger flex" style={{ '--stagger-i': staggerIndex } as CSSProperties}>
      <Surface elevation="raised" padding="md" className="flex w-full flex-col">
        <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="group flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border transition-colors',
                open
                  ? 'border-line bg-surface-sunken text-ink-2 group-hover:border-accent/40 group-hover:bg-accent-soft group-hover:text-accent'
                  : 'border-accent/35 bg-accent-soft/65 text-accent'
              )}
            >
              <ChevronRightIcon
                size="xs"
                className={cn(
                  'transition-transform duration-150 motion-reduce:transition-none',
                  open && 'rotate-90'
                )}
              />
            </span>
            <span className="tnum shrink-0 font-mono text-caption font-semibold tracking-wider text-ink-3">
              {index}
            </span>
            <span className="min-w-0 truncate text-body font-semibold text-ink group-hover:text-accent">
              {title}
            </span>
            <span
              className={cn(
                'ml-auto shrink-0 rounded-pill border px-2 py-0.5 text-micro transition-colors',
                open
                  ? 'border-line bg-surface-sunken/60 text-ink-3 group-hover:border-line-strong group-hover:text-ink-2'
                  : 'border-accent/35 bg-accent-soft/75 font-medium text-accent'
              )}
            >
              {open ? '收起' : '展开'}
            </span>
          </button>
          {headerRight && <div className="flex shrink-0 items-center gap-2">{headerRight}</div>}
        </div>
        <Collapsible open={open}>
          <div className="pt-2">
            {empty || !option ? (
              <div className="flex h-72 min-h-72 flex-col items-center justify-center gap-3 text-center text-fine text-ink-3">
                <span>{emptyHint}</span>
                {emptyAction}
              </div>
            ) : (
              <Chart option={option} className="h-72 min-h-72" />
            )}
          </div>
        </Collapsible>
        <p className={cn('text-fine leading-relaxed text-ink-2', open ? 'mt-3 border-t border-line pt-2.5' : 'mt-2.5')}>
          {insight}
        </p>
      </Surface>
    </div>
  )
}

function InsightBanner({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="flex items-start gap-2.5 rounded-ctl border border-line bg-surface px-4 py-3 text-fine leading-relaxed text-ink-2">
      <InfoIcon size="sm" className="mt-0.5 shrink-0 text-accent" />
      <p className="tnum">{text}</p>
    </div>
  )
}

export default function StatsPage({ onGoLibrary, onNavigateTab }: StatsPageProps): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<StatsViewTab>('overview')
  const [range, setRange] = useState<StatsRange>('30d')
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all')
  const [activityMetric, setActivityMetric] = useState<ActivityMetric>('count')
  const [data, setData] = useState<StatsOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<IpcError | null>(null)
  const [showUnstartedBooks, setShowUnstartedBooks] = useState(false)
  const [showAllMockRows, setShowAllMockRows] = useState(false)

  const reduceMotion = useReducedMotion()
  const supportsModeFilter = activeTab === 'listening' || activeTab === 'reading'
  const effectiveMode: ModeFilter = supportsModeFilter ? modeFilter : 'all'

  const goTo = useCallback(
    (target: StatsTargetTab) => {
      if (onNavigateTab) {
        onNavigateTab(target)
      } else if (target === 'library') {
        onGoLibrary?.()
      }
    },
    [onNavigateTab, onGoLibrary]
  )

  const canNavigateTo = useCallback(
    (target: StatsTargetTab) => Boolean(onNavigateTab || (target === 'library' && onGoLibrary)),
    [onNavigateTab, onGoLibrary]
  )

  /** 快速切换 range / mode / tab 时，只接受最新一次请求的响应 */
  const loadSeq = useRef(0)

  const load = useCallback((r: StatsRange, m: ModeFilter) => {
    const seq = ++loadSeq.current
    setRefreshing(true)
    const modeParam = m === 'all' ? undefined : m
    return call(() => window.api.stats.overview(r, modeParam))
      .then((d) => {
        if (seq !== loadSeq.current) return
        setData(d)
        setError(null)
      })
      .catch((e: unknown) => {
        if (seq === loadSeq.current) setError(toIpcError(e))
      })
      .finally(() => {
        if (seq === loadSeq.current) {
          setLoading(false)
          setRefreshing(false)
        }
      })
  }, [])

  useEffect(() => {
    void load(range, effectiveMode)
  }, [range, effectiveMode, load])

  const themeVersion = useThemeScopeVersion()
  const palette = useMemo(() => {
    void themeVersion
    return chartPalette()
  }, [themeVersion])

  const insights = useMemo(() => (data ? buildStatsInsights(data) : null), [data])

  const overall = data?.overall
  const listeningExtra = data?.listeningExtra
  const reading = data?.reading
  const wt = data?.writingTranslation
  const vocab = data?.vocab
  const mock = data?.mockExam

  // ---- 按当前 Tab 懒计算 ECharts option，避免单点切换重算全部 14 张图 ----
  const overviewActivityOption = useMemo(() => {
    if (activeTab !== 'overview' || !overall) return null
    return overallDailyActivityOption(overall, activityMetric, palette, reduceMotion)
  }, [activeTab, overall, activityMetric, palette, reduceMotion])

  const chartOptions = useMemo(() => {
    if (!data) return null
    return {
      // 全科总览（overallActivity 已单独 memo，切换 activityMetric 不重算以下图表）
      radar:
        activeTab === 'overview' && overall ? radarOption(overall, palette, reduceMotion) : null,
      overallActivity: overviewActivityOption,
      subjectDist:
        activeTab === 'overview' && overall
          ? subjectDistributionOption(overall, palette, reduceMotion)
          : null,
      mockTrend:
        (activeTab === 'overview' || activeTab === 'mock') && mock
          ? mockScoreTrendOption(mock, palette, reduceMotion)
          : null,
      // 听力
      trend: activeTab === 'listening' ? trendOption(data, palette, reduceMotion) : null,
      section: activeTab === 'listening' ? sectionOption(data, palette, reduceMotion) : null,
      type: activeTab === 'listening' ? typeOption(data, palette, reduceMotion) : null,
      activity: activeTab === 'listening' ? activityOption(data, palette, reduceMotion) : null,
      // 阅读
      readingTrend:
        activeTab === 'reading' && reading ? readingTrendOption(reading, palette, reduceMotion) : null,
      readingSection:
        activeTab === 'reading' && reading ? readingSectionOption(reading, palette, reduceMotion) : null,
      // 写译
      wtScore: activeTab === 'wt' && wt ? wtScoreTrendOption(wt, palette, reduceMotion) : null,
      wtWords: activeTab === 'wt' && wt ? wtWordsOption(wt, palette, reduceMotion) : null,
      // 词汇
      vocabDaily: activeTab === 'vocab' && vocab ? vocabDailyOption(vocab, palette, reduceMotion) : null,
      // 模考四维
      mockDimension:
        activeTab === 'mock' && mock ? mockDimensionCompareOption(mock, palette, reduceMotion) : null
    }
  }, [activeTab, data, overall, mock, reading, wt, vocab, overviewActivityOption, palette, reduceMotion])

  const tabItems = useMemo<TabItem<StatsViewTab>[]>(() => {
    const lCnt = data?.totalAttempts ?? 0
    const rCnt = reading?.totalAttempts ?? 0
    const wtCnt = wt?.totalSubmissions ?? 0
    const vCnt = vocab ? vocab.wordbookLearned + vocab.personalTotal : 0
    const mCnt = mock?.totalSessions ?? 0
    return [
      { value: 'overview', label: '全科总览' },
      { value: 'listening', label: lCnt > 0 ? `听力 (${lCnt})` : '听力' },
      { value: 'reading', label: rCnt > 0 ? `阅读 (${rCnt})` : '阅读' },
      { value: 'wt', label: wtCnt > 0 ? `写作翻译 (${wtCnt})` : '写作翻译' },
      { value: 'vocab', label: vCnt > 0 ? `词汇 (${vCnt})` : '词汇' },
      { value: 'mock', label: mCnt > 0 ? `全真模考 (${mCnt})` : '全真模考' }
    ]
  }, [data?.totalAttempts, reading?.totalAttempts, wt?.totalSubmissions, vocab, mock?.totalSessions])

  if (loading) {
    return <PageLoadingState title="正在读取全科统计数据…" />
  }

  if (error && !data) {
    return (
      <div>
        <PageHeader
          eyebrow="08 · ANALYTICS"
          title="学习统计"
          description="全科进度、四维能力与历次趋势"
        />
        <PageErrorState
          title="统计数据加载失败"
          message={error.message}
          onRetry={() => void load(range, effectiveMode)}
        />
      </div>
    )
  }

  const maxTag = data ? Math.max(1, ...data.wrongByTag.map((t) => t.count)) : 1
  const totalTagFreq = data ? data.wrongByTag.reduce((sum, t) => sum + t.count, 0) : 0

  const hasListeningData =
    data !== null &&
    (data.totalAttempts > 0 ||
      data.accuracyTrend.length > 0 ||
      data.sectionAccuracy.some((s) => s.total > 0) ||
      data.typeAccuracy.some((t) => t.total > 0) ||
      data.wrongByTag.length > 0 ||
      Boolean(listeningExtra && (listeningExtra.drillSessions > 0 || listeningExtra.dictationCount > 0)))

  const hasReadingData = Boolean(reading && reading.totalAttempts > 0)
  const hasWtData = Boolean(wt && wt.totalSubmissions > 0)
  const hasVocabData = Boolean(
    vocab && (vocab.wordbookLearned > 0 || vocab.personalTotal > 0 || vocab.reviewedInRange > 0)
  )
  const hasMockData = Boolean(mock && mock.totalSessions > 0)

  const hasAnyOverall = Boolean(
    overall &&
      (overall.totalSessions > 0 ||
        overall.totalStudyMs > 0 ||
        hasListeningData ||
        hasReadingData ||
        hasWtData ||
        hasVocabData ||
        hasMockData)
  )

  return (
    <div>
      <PageHeader
        eyebrow="08 · ANALYTICS"
        title="学习统计"
        description="全科进度、四维能力与历次趋势"
        actions={
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {refreshing && <Spinner size="sm" />}
            {supportsModeFilter && (
              <Segmented
                aria-label="听读练习模式筛选"
                options={MODE_OPTIONS}
                value={modeFilter}
                onChange={setModeFilter}
              />
            )}
            <Segmented
              aria-label="时间范围筛选"
              options={RANGE_OPTIONS}
              value={range}
              onChange={setRange}
            />
          </div>
        }
      />

      <div className="space-y-6">
        {error && (
          <InlineAlert
            tone="bad"
            action={
              <Button size="sm" variant="ghost" onClick={() => void load(range, effectiveMode)}>
                重试
              </Button>
            }
          >
            加载失败：{error.message}
          </InlineAlert>
        )}

        <Tabs
          aria-label="学习统计科目视图"
          items={tabItems}
          value={activeTab}
          onChange={setActiveTab}
        />

        {/* ==================== 1. 全科总览 ==================== */}
        {activeTab === 'overview' && data && overall && insights && chartOptions && (
          <div className="space-y-6">
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  index="01"
                  label="全科总时长"
                  value={studyTime(overall.totalStudyMs)}
                  subtext={`区间活跃 ${overall.activeDays} 天（已自动去重）`}
                  staggerIndex={0}
                />
                <StatCard
                  index="02"
                  label="连续学习天数"
                  value={overall.streakDays}
                  suffix="天"
                  subtext="跨听/读/写译/词汇全科打卡"
                  tone={overall.streakDays >= 3 ? 'ok' : 'default'}
                  staggerIndex={1}
                />
                <StatCard
                  index="03"
                  label="全科训练产出"
                  value={overall.totalSessions}
                  suffix="次"
                  subtext={`听 ${data.totalAttempts} · 读 ${reading?.totalAttempts ?? 0} · 写译 ${wt?.totalSubmissions ?? 0} · 词 ${vocab?.reviewedInRange ?? 0}次`}
                  staggerIndex={2}
                />
                <StatCard
                  index="04"
                  label={
                    mock && mock.bestTotalScore !== null
                      ? '最高 710 模考分'
                      : '全科 710 预估分'
                  }
                  value={
                    mock && mock.bestTotalScore !== null
                      ? mock.bestTotalScore.toFixed(1)
                      : overall.estimatedTotalScore !== null
                        ? overall.estimatedTotalScore.toFixed(1)
                        : '—'
                  }
                  suffix="/ 710"
                  subtext={
                    mock && mock.bestTotalScore !== null
                      ? `完赛 ${mock.totalSessions} 场 · 425 过线 ${mock.passCount} 场`
                      : overall.measuredSubjects >= 2
                        ? `基于已测 ${overall.measuredSubjects} 科加权估算`
                        : '完成 ≥2 科评分后自动估算'
                  }
                  tone={
                    (mock?.bestTotalScore ?? overall.estimatedTotalScore ?? 0) >= 425
                      ? 'ok'
                      : 'accent'
                  }
                  staggerIndex={3}
                />
              </div>
              <InsightBanner text={insights.overview} />
            </div>

            {!hasAnyOverall ? (
              <EmptyState
                title="还没有全科学习记录"
                hint="任意完成一套听力、阅读、写译、全真模考或词书背诵，这里就会自动生成四维能力画像与趋势。"
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    {canNavigateTo('library') && (
                      <Button variant="primary" onClick={() => goTo('library')}>
                        去做听力真题
                      </Button>
                    )}
                    {canNavigateTo('reading') && (
                      <Button variant="outline" onClick={() => goTo('reading')}>
                        去做阅读理解
                      </Button>
                    )}
                    {canNavigateTo('vocab') && (
                      <Button variant="outline" onClick={() => goTo('vocab')}>
                        去背考纲词汇
                      </Button>
                    )}
                  </div>
                }
              />
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <ChartCard
                    index="01"
                    title="四科能力雷达"
                    insight={buildRadarInsight(overall)}
                    empty={overall.measuredSubjects === 0}
                    emptyHint="完成听力、阅读或已评分写作翻译后解锁四科雷达"
                    option={chartOptions.radar}
                    staggerIndex={2}
                  />
                  <ChartCard
                    index="02"
                    title="全科每日活跃趋势"
                    insight={buildOverallActivityInsight(overall)}
                    empty={overall.dailyActivity.length === 0}
                    emptyHint="当前时间窗口暂无每日活跃记录"
                    headerRight={
                      <Segmented
                        size="sm"
                        aria-label="活跃度指标切换"
                        options={ACTIVITY_METRIC_OPTIONS}
                        value={activityMetric}
                        onChange={setActivityMetric}
                      />
                    }
                    option={chartOptions.overallActivity}
                    staggerIndex={3}
                  />
                  <ChartCard
                    index="03"
                    title="各科学习时长分布"
                    insight={buildSubjectDistInsight(overall)}
                    empty={overall.totalStudyMs <= 0}
                    emptyHint="当前时间窗口尚无有效计时记录"
                    option={chartOptions.subjectDist}
                    staggerIndex={4}
                  />
                  <ChartCard
                    index="04"
                    title="710 分全真模考走势"
                    insight={
                      mock
                        ? buildMockTrendInsight(mock)
                        : '尚未完成全真整卷模考。'
                    }
                    empty={!mock || mock.scoreTrend.every((s) => s.totalScore === null)}
                    emptyHint={
                      mock && mock.totalSessions > 0
                        ? `已完成 ${mock.totalSessions} 场模考，完成写译评分合分后展示总分走势`
                        : '尚未完成 710 分全真整卷模考'
                    }
                    emptyAction={
                      canNavigateTo('mock-exam') ? (
                        <Button size="sm" variant="outline" onClick={() => goTo('mock-exam')}>
                          前往全真模考
                        </Button>
                      ) : undefined
                    }
                    option={chartOptions.mockTrend}
                    staggerIndex={5}
                  />
                </div>

                {/* 底部 4 张科目快捷卡片（点击切至对应明细 Tab） */}
                <CollapsibleSection
                  variant="card"
                  index="05"
                  title="分科训练速览（点击查看明细图表）"
                  defaultOpen
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <button
                      type="button"
                      onClick={() => setActiveTab('listening')}
                      className="rounded-ctl border border-line bg-surface-sunken/50 p-3.5 text-left transition-colors hover:border-accent"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-caption font-semibold text-ink">听力真题</span>
                        <Badge tone="brand">{data.totalAttempts} 次</Badge>
                      </div>
                      <div className="tnum mt-2 font-display text-heading leading-none text-ink">
                        {listeningExtra?.avgScaledScore !== null &&
                        listeningExtra?.avgScaledScore !== undefined
                          ? listeningExtra.avgScaledScore.toFixed(1)
                          : '—'}
                        <span className="ml-1 font-mono text-caption font-normal text-ink-3">
                          /248.5
                        </span>
                      </div>
                      <div className="tnum mt-1.5 text-caption text-ink-3">
                        正确率 {fmtPct(listeningExtra?.overallAccuracy)} · 耗时{' '}
                        {studyTime(data.totalStudyMs)}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('reading')}
                      className="rounded-ctl border border-line bg-surface-sunken/50 p-3.5 text-left transition-colors hover:border-accent"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-caption font-semibold text-ink">阅读理解</span>
                        <Badge tone="ok">{reading?.totalAttempts ?? 0} 次</Badge>
                      </div>
                      <div className="tnum mt-2 font-display text-heading leading-none text-ink">
                        {reading?.avgScaledScore !== null && reading?.avgScaledScore !== undefined
                          ? reading.avgScaledScore.toFixed(1)
                          : '—'}
                        <span className="ml-1 font-mono text-caption font-normal text-ink-3">
                          /248.5
                        </span>
                      </div>
                      <div className="tnum mt-1.5 text-caption text-ink-3">
                        正确率 {fmtPct(reading?.overallAccuracy)} · 已刷{' '}
                        {reading?.practicedPapers ?? 0}/{reading?.totalPapers ?? 0} 套
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('wt')}
                      className="rounded-ctl border border-line bg-surface-sunken/50 p-3.5 text-left transition-colors hover:border-accent"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-caption font-semibold text-ink">写作与翻译</span>
                        <Badge tone="warn">{wt?.totalSubmissions ?? 0} 篇</Badge>
                      </div>
                      <div className="tnum mt-2 font-mono text-title font-semibold text-ink">
                        写 {wt?.avgWritingScore !== null && wt?.avgWritingScore !== undefined ? wt.avgWritingScore.toFixed(1) : '—'}
                        {' · '}译{' '}
                        {wt?.avgTranslationScore !== null && wt?.avgTranslationScore !== undefined
                          ? wt.avgTranslationScore.toFixed(1)
                          : '—'}
                      </div>
                      <div className="tnum mt-1.5 text-caption text-ink-3">
                        覆盖 {wt?.distinctSets ?? 0} 套 · 耗时 {studyTime(wt?.totalStudyMs ?? 0)}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('vocab')}
                      className="rounded-ctl border border-line bg-surface-sunken/50 p-3.5 text-left transition-colors hover:border-accent"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-caption font-semibold text-ink">词汇中心</span>
                        <Badge tone="neutral">{vocab?.reviewedInRange ?? 0} 词次</Badge>
                      </div>
                      <div className="tnum mt-2 font-display text-heading leading-none text-ink">
                        {(vocab?.wordbookMastered ?? 0) +
                          (vocab?.wordbookFamiliar ?? 0) +
                          (vocab?.personalMastered ?? 0)}
                        <span className="ml-1 font-sans text-caption font-normal text-ink-3">
                          词已掌握
                        </span>
                      </div>
                      <div className="tnum mt-1.5 text-caption text-ink-3">
                        待复习 {(vocab?.wordbookDue ?? 0) + (vocab?.personalDue ?? 0)} 词 · 耗时{' '}
                        {studyTime(vocab?.totalStudyMs ?? 0)}
                      </div>
                    </button>
                  </div>
                </CollapsibleSection>
              </>
            )}
          </div>
        )}

        {/* ==================== 2. 听力专项明细 ==================== */}
        {activeTab === 'listening' && data && insights && chartOptions && (
          <div className="space-y-6">
            {!hasListeningData ? (
              <EmptyState
                title="暂无听力训练记录"
                hint="完成任意一套四六级听力真题或专项训练后，这里会呈现准确率趋势、Section 与题型薄弱项及错题标签分布。"
                action={
                  canNavigateTo('library') ? (
                    <Button variant="primary" onClick={() => goTo('library')}>
                      去做一套听力真题
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard
                    index="01"
                    label="听力估算均分"
                    value={
                      listeningExtra?.avgScaledScore !== null &&
                      listeningExtra?.avgScaledScore !== undefined
                        ? listeningExtra.avgScaledScore.toFixed(1)
                        : '—'
                    }
                    suffix="/ 248.5"
                    subtext={`最高 ${listeningExtra?.bestScaledScore !== null && listeningExtra?.bestScaledScore !== undefined ? listeningExtra.bestScaledScore.toFixed(1) : '—'} · 提交 ${data.totalAttempts} 次`}
                    tone="accent"
                    staggerIndex={0}
                  />
                  <StatCard
                    index="02"
                    label="综合正确率"
                    value={fmtPct(listeningExtra?.overallAccuracy)}
                    subtext={`答对 ${listeningExtra?.correctQuestions ?? 0} / ${listeningExtra?.totalQuestions ?? 0} 题 · ${studyTime(data.totalStudyMs)}`}
                    staggerIndex={1}
                  />
                  <StatCard
                    index="03"
                    label="听力错题掌握"
                    value={
                      listeningExtra && listeningExtra.wrongTotal > 0
                        ? `${Math.round((listeningExtra.wrongMastered / listeningExtra.wrongTotal) * 100)}%`
                        : '—'
                    }
                    subtext={`已掌握 ${listeningExtra?.wrongMastered ?? 0} / ${listeningExtra?.wrongTotal ?? 0} 题`}
                    tone="ok"
                    staggerIndex={2}
                  />
                  <StatCard
                    index="04"
                    label="专项组卷 / 精听"
                    value={`${listeningExtra?.drillSessions ?? 0} 场`}
                    subtext={`专项正确率 ${fmtPct(listeningExtra?.drillAccuracy)} · 听写 ${listeningExtra?.dictationCount ?? 0} 句 (${fmtPct(listeningExtra?.dictationPassRate)})`}
                    staggerIndex={3}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <ChartCard
                    index="01"
                    title="准确率趋势"
                    insight={insights.trend}
                    empty={data.accuracyTrend.length === 0}
                    option={chartOptions.trend}
                    staggerIndex={2}
                  />
                  <ChartCard
                    index="02"
                    title="Section 正确率"
                    insight={insights.section}
                    empty={data.sectionAccuracy.every((s) => s.total === 0)}
                    option={chartOptions.section}
                    staggerIndex={3}
                  />
                  <ChartCard
                    index="03"
                    title="题型正确率"
                    insight={insights.type}
                    empty={data.typeAccuracy.every((t) => t.total === 0)}
                    option={chartOptions.type}
                    staggerIndex={4}
                  />
                  <ChartCard
                    index="04"
                    title="学习活跃度（按日题数）"
                    insight={insights.activity}
                    empty={data.accuracyTrend.length === 0}
                    option={chartOptions.activity}
                    staggerIndex={5}
                  />
                </div>

                <CollapsibleSection
                  variant="card"
                  index="05"
                  title="听力错题标签分布"
                  badge={
                    data.wrongByTag.length > 0 ? (
                      <Badge tone="neutral">{data.wrongByTag.length} 项</Badge>
                    ) : undefined
                  }
                  defaultOpen
                >
                  {data.wrongByTag.length === 0 ? (
                    <p className="text-fine text-ink-3">{insights.tag}</p>
                  ) : (
                    <>
                      <div className="space-y-2.5">
                        {data.wrongByTag.map((t, idx) => {
                          const sharePct =
                            totalTagFreq > 0 ? Math.round((t.count / totalTagFreq) * 100) : 0
                          return (
                            <div key={t.tag} className="flex items-center gap-3">
                              <span className="w-24 shrink-0 truncate text-fine font-medium text-ink-2">
                                {t.tag}
                              </span>
                              <div className="h-2 flex-1 overflow-hidden rounded-pill bg-surface-sunken">
                                <div
                                  className="ui-progress-fill h-full rounded-pill bg-accent"
                                  style={{
                                    width: `${(t.count / maxTag) * 100}%`,
                                    animationDelay: reduceMotion ? undefined : `${idx * 55}ms`
                                  }}
                                />
                              </div>
                              <span className="tnum w-20 shrink-0 text-right font-mono text-caption text-ink-3">
                                {t.count} 题 ({sharePct}%)
                              </span>
                            </div>
                          )
                        })}
                      </div>
                      <p className="mt-3 border-t border-line pt-2.5 text-fine leading-relaxed text-ink-2">
                        {insights.tag}
                      </p>
                    </>
                  )}
                </CollapsibleSection>
              </>
            )}
          </div>
        )}

        {/* ==================== 3. 阅读理解明细 ==================== */}
        {activeTab === 'reading' && reading && chartOptions && (
          <div className="space-y-6">
            {!hasReadingData ? (
              <EmptyState
                title="暂无阅读理解训练记录"
                hint="完成任意一套选词填空、长篇匹配或仔细阅读后，这里会展示阅读趋势与 Section A/B/C1/C2 正确率剖析。"
                action={
                  canNavigateTo('reading') ? (
                    <Button variant="primary" onClick={() => goTo('reading')}>
                      去做阅读理解
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard
                    index="01"
                    label="阅读交卷与题量"
                    value={reading.totalAttempts}
                    suffix="次"
                    subtext={`累计作答 ${reading.totalQuestions} 题 · 用时 ${studyTime(reading.totalStudyMs)}`}
                    staggerIndex={0}
                  />
                  <StatCard
                    index="02"
                    label="综合正确率"
                    value={fmtPct(reading.overallAccuracy)}
                    subtext={`答对 ${reading.correctQuestions} / ${reading.totalQuestions} 题`}
                    tone="ok"
                    staggerIndex={1}
                  />
                  <StatCard
                    index="03"
                    label="估算均分 / 最高分"
                    value={
                      reading.avgScaledScore !== null ? reading.avgScaledScore.toFixed(1) : '—'
                    }
                    suffix="/ 248.5"
                    subtext={`最高估算分 ${reading.bestScaledScore !== null ? reading.bestScaledScore.toFixed(1) : '—'}`}
                    tone="accent"
                    staggerIndex={2}
                  />
                  <StatCard
                    index="04"
                    label="阅读题库覆盖"
                    value={`${reading.practicedPapers} / ${reading.totalPapers}`}
                    suffix="套"
                    subtext={
                      reading.wrongTotal && reading.wrongTotal > 0
                        ? `覆盖率 ${reading.totalPapers > 0 ? Math.round((reading.practicedPapers / reading.totalPapers) * 100) : 0}% · 错题已消化 ${reading.wrongMastered ?? 0}/${reading.wrongTotal}`
                        : reading.totalPapers > 0
                          ? `覆盖率 ${Math.round((reading.practicedPapers / reading.totalPapers) * 100)}%`
                          : '已刷真题套数'
                    }
                    staggerIndex={3}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <ChartCard
                    index="01"
                    title="阅读正确率趋势"
                    insight={buildReadingTrendInsight(reading)}
                    empty={reading.accuracyTrend.length === 0}
                    option={chartOptions.readingTrend}
                    staggerIndex={2}
                  />
                  <ChartCard
                    index="02"
                    title="分 Section 正确率（A / B / C1 / C2）"
                    insight={buildReadingSectionInsight(reading)}
                    empty={reading.sectionAccuracy.every((s) => s.total === 0)}
                    option={chartOptions.readingSection}
                    staggerIndex={3}
                  />
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================== 4. 写作翻译明细 ==================== */}
        {activeTab === 'wt' && wt && chartOptions && (
          <div className="space-y-6">
            {!hasWtData ? (
              <EmptyState
                title="暂无写作与翻译记录"
                hint="完成 Part I 写作或 Part IV 汉译英练习并提交 AI 批改后，这里会展示得分走势与词数分析。"
                action={
                  canNavigateTo('writing-translation') ? (
                    <Button variant="primary" onClick={() => goTo('writing-translation')}>
                      前往写作翻译
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard
                    index="01"
                    label="Part I 写作"
                    value={wt.writingCount}
                    suffix="篇"
                    subtext={
                      wt.avgWritingScore !== null
                        ? `均分 ${wt.avgWritingScore.toFixed(1)}/106.5（已评 ${wt.gradedWritingCount} 篇）`
                        : '暂未批改评分'
                    }
                    tone="accent"
                    staggerIndex={0}
                  />
                  <StatCard
                    index="02"
                    label="Part IV 翻译"
                    value={wt.translationCount}
                    suffix="篇"
                    subtext={
                      wt.avgTranslationScore !== null
                        ? `均分 ${wt.avgTranslationScore.toFixed(1)}/106.5（已评 ${wt.gradedTranslationCount} 篇）`
                        : '暂未批改评分'
                    }
                    tone="warn"
                    staggerIndex={1}
                  />
                  <StatCard
                    index="03"
                    label="写 / 译最高分"
                    value={`${wt.bestWritingScore !== null ? wt.bestWritingScore.toFixed(1) : '—'} / ${wt.bestTranslationScore !== null ? wt.bestTranslationScore.toFixed(1) : '—'}`}
                    subtext="满分 106.5 · 及格参考 63.9"
                    tone="ok"
                    staggerIndex={2}
                  />
                  <StatCard
                    index="04"
                    label="平均词数与覆盖"
                    value={wt.avgWritingWords !== null ? wt.avgWritingWords : '—'}
                    suffix="词(写)"
                    subtext={`翻译均 ${wt.avgTranslationWords ?? '—'} 词 · 覆盖 ${wt.distinctSets} 套${wt.reviewTotal ? ` · 复盘 ${wt.reviewMastered ?? 0}/${wt.reviewTotal}` : ''} · ${studyTime(wt.totalStudyMs)}`}
                    staggerIndex={3}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <ChartCard
                    index="01"
                    title="写作 vs 翻译 AI 评分走势"
                    insight={buildWtScoreInsight(wt)}
                    empty={wt.scoreTrend.length === 0}
                    emptyHint="暂无已评分记录，前往写译工作台点击 AI 批改即可生成得分曲线"
                    option={chartOptions.wtScore}
                    staggerIndex={2}
                  />
                  <ChartCard
                    index="02"
                    title="历次写译词数对比"
                    insight={buildWtWordsInsight(wt)}
                    empty={wt.scoreTrend.every((p) => p.wordCount <= 0)}
                    emptyHint="暂无带词数的已评分记录"
                    option={chartOptions.wtWords}
                    staggerIndex={3}
                  />
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================== 5. 词汇中心明细 ==================== */}
        {activeTab === 'vocab' && vocab && chartOptions && (
          <div className="space-y-6">
            {!hasVocabData ? (
              <EmptyState
                title="暂无词汇学习记录"
                hint="开始背诵四六级核心词书或在做题时划词收藏生词，这里会追踪你的 SM-2 记忆曲线与复习节奏。"
                action={
                  canNavigateTo('vocab') ? (
                    <Button variant="primary" onClick={() => goTo('vocab')}>
                      前往词汇中心
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <StatCard
                      index="01"
                      label="考纲词书进度"
                      value={vocab.wordbookLearned}
                      suffix="词"
                      subtext={`已掌握 ${vocab.wordbookMastered} · 熟词 ${vocab.wordbookFamiliar} · 待复习 ${vocab.wordbookDue}`}
                      tone="ok"
                      staggerIndex={0}
                    />
                    <StatCard
                      index="02"
                      label="个人生词本"
                      value={vocab.personalTotal}
                      suffix="词"
                      subtext={`已掌握 ${vocab.personalMastered} · 待复习 ${vocab.personalDue} · 区间新增 ${vocab.personalAddedInRange}`}
                      tone="accent"
                      staggerIndex={1}
                    />
                    <StatCard
                      index="03"
                      label="区间复习词次"
                      value={vocab.reviewedInRange}
                      suffix="次"
                      subtext={`活跃 ${vocab.dailyTrend.length} 天`}
                      staggerIndex={2}
                    />
                    <StatCard
                      index="04"
                      label="累计背词时长"
                      value={studyTime(vocab.totalStudyMs)}
                      subtext="来自 SM-2 词书背诵计时"
                      staggerIndex={3}
                    />
                  </div>
                  <InsightBanner text={buildVocabInsight(vocab)} />
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <Surface elevation="raised" padding="md" className="flex flex-col justify-between space-y-4">
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <SectionLabel index="01" ruled className="flex-1">
                          考纲词书分册掌握进度
                        </SectionLabel>
                        {canNavigateTo('vocab') && (
                          <Button size="xs" variant="outline" onClick={() => goTo('vocab')}>
                            去背单词
                          </Button>
                        )}
                      </div>

                      {(() => {
                        const startedBooks = vocab.books.filter((b) => b.learned > 0)
                        const unstartedBooks = vocab.books.filter((b) => b.learned === 0)
                        const primaryBooks = startedBooks.length > 0 ? startedBooks : vocab.books
                        const renderBookRow = (book: (typeof vocab.books)[number]): ReactNode => {
                          const total = Math.max(book.totalWords, book.learned, 1)
                          const masteredPct = (book.mastered / total) * 100
                          const familiarPct = (book.familiar / total) * 100
                          const learningCount = Math.max(
                            0,
                            book.learned - book.mastered - book.familiar
                          )
                          const learningPct = (learningCount / total) * 100
                          return (
                            <div key={book.bookId} className="space-y-1.5">
                              <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="text-fine font-semibold text-ink">
                                    {book.title}
                                  </span>
                                  <Badge
                                    tone={
                                      book.level === 'CUSTOM'
                                        ? 'warn'
                                        : book.level === 'CET6'
                                          ? 'brand'
                                          : 'neutral'
                                    }
                                  >
                                    {book.level === 'CUSTOM' ? '自定义' : book.level}
                                  </Badge>
                                </div>
                                <span className="tnum font-mono text-caption text-ink-3">
                                  已学 {book.learned}
                                  {book.totalWords > 0 ? ` / ${book.totalWords}` : ''}
                                  {book.due > 0 ? ` · 待复习 ${book.due}` : ''}
                                </span>
                              </div>
                              <div className="flex h-2.5 w-full overflow-hidden rounded-pill bg-surface-sunken">
                                {masteredPct > 0 && (
                                  <div
                                    className="h-full bg-ok"
                                    style={{ width: `${masteredPct}%` }}
                                    title={`已掌握 ${book.mastered} 词`}
                                  />
                                )}
                                {familiarPct > 0 && (
                                  <div
                                    className="h-full bg-accent"
                                    style={{ width: `${familiarPct}%` }}
                                    title={`标为熟词 ${book.familiar} 词`}
                                  />
                                )}
                                {learningPct > 0 && (
                                  <div
                                    className="h-full bg-warn"
                                    style={{ width: `${learningPct}%` }}
                                    title={`学习中 ${learningCount} 词`}
                                  />
                                )}
                              </div>
                              <div className="tnum flex flex-wrap gap-3 text-micro text-ink-3">
                                <span className="inline-flex items-center gap-1">
                                  <span className="h-2 w-2 rounded-pill bg-ok" />
                                  已掌握 {book.mastered}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <span className="h-2 w-2 rounded-pill bg-accent" />
                                  熟词 {book.familiar}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <span className="h-2 w-2 rounded-pill bg-warn" />
                                  学习中 {learningCount}
                                </span>
                              </div>
                            </div>
                          )
                        }

                        return (
                          <div className="space-y-4">
                            {primaryBooks.map(renderBookRow)}
                            {startedBooks.length > 0 && unstartedBooks.length > 0 && (
                              <div className="border-t border-line pt-3">
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  aria-expanded={showUnstartedBooks}
                                  onClick={() => setShowUnstartedBooks((v) => !v)}
                                >
                                  {showUnstartedBooks
                                    ? '收起未开始词书'
                                    : `展开 ${unstartedBooks.length} 本未开始词书`}
                                </Button>
                                <Collapsible open={showUnstartedBooks}>
                                  <div className="mt-3 space-y-4">
                                    {unstartedBooks.map(renderBookRow)}
                                  </div>
                                </Collapsible>
                              </div>
                            )}
                          </div>
                        )
                      })()}
                    </div>

                    <p className="border-t border-line pt-2.5 text-fine leading-relaxed text-ink-2">
                      SM-2 间隔重复达标（连续回忆 ≥4 次或间隔 ≥21 天）计入「已掌握」。
                    </p>
                  </Surface>

                  <ChartCard
                    index="02"
                    title="每日词汇复习活跃度"
                    insight={
                      vocab.dailyTrend.length > 0
                        ? `共在 ${vocab.dailyTrend.length} 天进行词书背诵，日均复习 ${Math.round(vocab.reviewedInRange / vocab.dailyTrend.length)} 词次。`
                        : '当前时间窗口尚无每日词书复习记录。'
                    }
                    empty={vocab.dailyTrend.length === 0}
                    emptyHint="区间内暂无词书背诵记录"
                    emptyAction={
                      canNavigateTo('vocab') ? (
                        <Button size="sm" variant="outline" onClick={() => goTo('vocab')}>
                          去词书背诵
                        </Button>
                      ) : undefined
                    }
                    option={chartOptions.vocabDaily}
                    staggerIndex={2}
                  />
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================== 6. 710 分全真模考明细 ==================== */}
        {activeTab === 'mock' && mock && chartOptions && (
          <div className="space-y-6">
            {!hasMockData ? (
              <EmptyState
                title="暂无全真整卷模考记录"
                hint="完整模拟 130 分钟「写作 → 听力 → 阅读+翻译」710 分全真考场，系统将追踪你的过线率与四科短板。"
                action={
                  canNavigateTo('mock-exam') ? (
                    <Button variant="primary" onClick={() => goTo('mock-exam')}>
                      开始全真模考
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard
                    index="01"
                    label="完赛整卷数"
                    value={mock.totalSessions}
                    suffix="场"
                    subtext={`已合分 ${mock.gradedSessions} 场 · 耗时 ${studyTime(mock.totalStudyMs)}`}
                    staggerIndex={0}
                  />
                  <StatCard
                    index="02"
                    label="最高 710 总分"
                    value={mock.bestTotalScore !== null ? mock.bestTotalScore.toFixed(1) : '待合分'}
                    subtext="425 过线 · 550 高分参考"
                    tone={mock.bestTotalScore !== null && mock.bestTotalScore >= 425 ? 'ok' : 'accent'}
                    staggerIndex={1}
                  />
                  <StatCard
                    index="03"
                    label="整卷平均分"
                    value={mock.avgTotalScore !== null ? mock.avgTotalScore.toFixed(1) : '—'}
                    suffix="/ 710"
                    subtext={`听 ${mock.avgListeningScore?.toFixed(1) ?? '—'} · 读 ${mock.avgReadingScore?.toFixed(1) ?? '—'}`}
                    tone="accent"
                    staggerIndex={2}
                  />
                  <StatCard
                    index="04"
                    label="425 过线率"
                    value={
                      mock.gradedSessions > 0
                        ? `${Math.round((mock.passCount / mock.gradedSessions) * 100)}%`
                        : '—'
                    }
                    subtext={
                      mock.gradedSessions > 0
                        ? `${mock.passCount} / ${mock.gradedSessions} 场达标`
                        : '待完成主观题评分'
                    }
                    tone={mock.passCount > 0 ? 'ok' : 'default'}
                    staggerIndex={3}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <ChartCard
                    index="01"
                    title="历次 710 分总分走势"
                    insight={buildMockTrendInsight(mock)}
                    empty={mock.scoreTrend.every((s) => s.totalScore === null)}
                    emptyHint="完成写作与翻译评分合分后展示 710 分曲线"
                    option={chartOptions.mockTrend}
                    staggerIndex={2}
                  />
                  <ChartCard
                    index="02"
                    title="模考四科分项得分率对比"
                    insight={buildMockDimensionInsight(mock)}
                    empty={
                      mock.avgListeningScore === null &&
                      mock.avgReadingScore === null &&
                      mock.avgWritingScore === null &&
                      mock.avgTranslationScore === null
                    }
                    option={chartOptions.mockDimension}
                    staggerIndex={3}
                  />
                </div>

                {/* 历次模考成绩明细表 */}
                {(() => {
                  const reversedRows = [...mock.scoreTrend].reverse()
                  const visibleRows = showAllMockRows ? reversedRows : reversedRows.slice(0, 5)
                  return (
                    <CollapsibleSection
                      variant="card"
                      index="03"
                      title="历次模考成绩明细"
                      badge={<Badge tone="neutral">{reversedRows.length} 场</Badge>}
                      defaultOpen
                      aside={
                        reversedRows.length > 5 ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-expanded={showAllMockRows}
                            onClick={() => setShowAllMockRows((v) => !v)}
                          >
                            {showAllMockRows
                              ? '仅看近 5 场'
                              : `展开全部 ${reversedRows.length} 场`}
                          </Button>
                        ) : undefined
                      }
                    >
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[640px] border-collapse text-left text-fine">
                          <thead>
                            <tr className="border-b border-line text-caption text-ink-3">
                              <th className="py-2 pr-3 font-medium">日期</th>
                              <th className="py-2 pr-3 font-medium">模考套卷</th>
                              <th className="py-2 pr-3 font-medium">级别</th>
                              <th className="py-2 pr-3 text-right font-medium">听力</th>
                              <th className="py-2 pr-3 text-right font-medium">阅读</th>
                              <th className="py-2 pr-3 text-right font-medium">写作</th>
                              <th className="py-2 pr-3 text-right font-medium">翻译</th>
                              <th className="py-2 pr-3 text-right font-medium">710 总分</th>
                              <th className="py-2 text-right font-medium">用时</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {visibleRows.map((s) => {
                              const passed = s.totalScore !== null && s.totalScore >= 425
                              return (
                                <tr key={s.sessionId} className="hover:bg-surface-sunken/40">
                                  <td className="tnum py-2.5 pr-3 font-mono text-caption text-ink-3">
                                    {s.date}
                                  </td>
                                  <td className="max-w-[220px] truncate py-2.5 pr-3 font-medium text-ink">
                                    {s.title}
                                  </td>
                                  <td className="py-2.5 pr-3">
                                    <Badge tone={s.level === 'CET6' ? 'brand' : 'neutral'}>
                                      {s.level === 'CET6' ? 'CET-6' : 'CET-4'}
                                    </Badge>
                                  </td>
                                  <td className="tnum py-2.5 pr-3 text-right font-mono text-ink-2">
                                    {s.listeningScore !== null ? s.listeningScore.toFixed(1) : '—'}
                                  </td>
                                  <td className="tnum py-2.5 pr-3 text-right font-mono text-ink-2">
                                    {s.readingScore !== null ? s.readingScore.toFixed(1) : '—'}
                                  </td>
                                  <td className="tnum py-2.5 pr-3 text-right font-mono text-ink-2">
                                    {s.writingScore !== null ? s.writingScore.toFixed(1) : '—'}
                                  </td>
                                  <td className="tnum py-2.5 pr-3 text-right font-mono text-ink-2">
                                    {s.translationScore !== null
                                      ? s.translationScore.toFixed(1)
                                      : '—'}
                                  </td>
                                  <td
                                    className={`tnum py-2.5 pr-3 text-right font-mono font-semibold ${
                                      s.totalScore === null
                                        ? 'text-ink-3'
                                        : passed
                                          ? 'text-ok'
                                          : 'text-warn'
                                    }`}
                                  >
                                    {s.totalScore !== null ? s.totalScore.toFixed(1) : '待合分'}
                                  </td>
                                  <td className="tnum py-2.5 text-right font-mono text-caption text-ink-3">
                                    {studyTime(s.durationMs)}
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    </CollapsibleSection>
                  )
                })()}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
