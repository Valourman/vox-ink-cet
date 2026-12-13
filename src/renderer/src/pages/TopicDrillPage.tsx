import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties
} from 'react'
import { TOPIC_CODES, TOPIC_TITLES, type TopicCode } from '@shared/topics'
import {
  getSectionTitle,
  type DrillComposeResult,
  type ExamLevel,
  type SectionCode,
  type TopicStat
} from '@shared/types/domain'
import type {
  ListeningUnitSummary,
  QuestionSubType,
  SectionDrillHistoryItem,
  SectionDrillMode,
  SectionDrillSource,
  SectionDrillStartInput,
  SectionDrillStartPayload,
  SectionOverviewStats,
  SectionRecommendation,
  UnitPracticeStatus
} from '@shared/types/section-drill'
import { call, toIpcError } from '../lib/ipc'
import { cn } from '../lib/cn'
import { formatClockMs } from '../lib/format'
import { runViewTransition } from '../lib/view-transition'
import { useSettingsStore } from '../stores/settings.store'
import { PageErrorState, PageHeader, PageLoadingState } from '../components/layout'
import {
  AtomIcon,
  Badge,
  BrainIcon,
  BriefcaseIcon,
  BuildingIcon,
  Button,
  ClockIcon,
  Collapsible,
  CpuIcon,
  EmptyState,
  GraduationCapIcon,
  HeartPulseIcon,
  InlineAlert,
  LandmarkIcon,
  LeafIcon,
  PlayIcon,
  RefreshIcon,
  SectionLabel,
  Segmented,
  Surface,
  TrendingUpIcon,
  type IconProps,
  type SegmentedOption
} from '../components/ui'
import {
  MicroSkillsAndRecommendation,
  SectionEntryCards
} from '../components/section-drill/SectionEntryCards'
import { SectionConfigDrawer } from '../components/section-drill/SectionConfigDrawer'
import DrillPage from './DrillPage'

export interface SectionDrillDeepLink {
  level?: ExamLevel
  section?: SectionCode
  mode?: SectionDrillMode
}

export interface TopicDrillPageProps {
  onOpenSettings?: () => void
  initialDrill?: DrillComposeResult | null
  onConsumeInitialDrill?: () => void
  deepLink?: SectionDrillDeepLink | null
  onConsumeDeepLink?: () => void
  onStartSectionDrill?: (payload: SectionDrillStartPayload) => void
  refreshToken?: number
}

type HubTab = 'section' | 'topic' | 'history'

const HUB_TAB_OPTIONS: readonly SegmentedOption<HubTab>[] = [
  { value: 'section', label: '题型专项' },
  { value: 'topic', label: '主题专项' },
  { value: 'history', label: '训练记录' }
]

const LEVEL_OPTIONS: readonly SegmentedOption<ExamLevel>[] = [
  { value: 'CET6', label: 'CET-6' },
  { value: 'CET4', label: 'CET-4' }
]

const COUNT_OPTIONS: SegmentedOption<number>[] = [
  { value: 10, label: '10 题' },
  { value: 15, label: '15 题' },
  { value: 20, label: '20 题' }
]

const TOPIC_META: Record<
  TopicCode,
  { index: string; codeLabel: string; Icon: ComponentType<IconProps> }
> = {
  campus: { index: '01', codeLabel: 'CAMPUS', Icon: GraduationCapIcon },
  workplace: { index: '02', codeLabel: 'CAREER', Icon: BriefcaseIcon },
  tech: { index: '03', codeLabel: 'TECH', Icon: CpuIcon },
  environment: { index: '04', codeLabel: 'ECOLOGY', Icon: LeafIcon },
  health: { index: '05', codeLabel: 'HEALTH', Icon: HeartPulseIcon },
  psychology: { index: '06', codeLabel: 'MIND', Icon: BrainIcon },
  business: { index: '07', codeLabel: 'ECONOMY', Icon: TrendingUpIcon },
  culture: { index: '08', codeLabel: 'CULTURE', Icon: LandmarkIcon },
  science: { index: '09', codeLabel: 'SCIENCE', Icon: AtomIcon },
  society: { index: '10', codeLabel: 'SOCIETY', Icon: BuildingIcon }
}

const MODE_LABEL: Record<SectionDrillMode, string> = {
  intensive: '渐进精听',
  timed: '限时实战',
  wrong_retry: '错题重练'
}

const SECTION_BADGE_TONE: Record<SectionCode, 'sectionA' | 'sectionB' | 'sectionC'> = {
  A: 'sectionA',
  B: 'sectionB',
  C: 'sectionC'
}

interface ActiveTopicConfig {
  topic: TopicCode
  count: number
  level: ExamLevel
}

function formatHistoryDate(iso: string): string {
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return iso
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    const hh = String(d.getHours()).padStart(2, '0')
    const mi = String(d.getMinutes()).padStart(2, '0')
    return `${mm}-${dd} ${hh}:${mi}`
  } catch {
    return iso
  }
}

export default function TopicDrillPage({
  onOpenSettings,
  initialDrill = null,
  onConsumeInitialDrill,
  deepLink = null,
  onConsumeDeepLink,
  onStartSectionDrill,
  refreshToken = 0
}: TopicDrillPageProps): React.JSX.Element {
  const level = useSettingsStore((s) => s.sectionDrillLevel)
  const setLevel = useSettingsStore((s) => s.setSectionDrillLevel)

  const [hubTab, setHubTab] = useState<HubTab>('section')
  const [showAllLogs, setShowAllLogs] = useState(false)

  // ---- 题型专项（Section A/B/C）状态 ----
  const [overview, setOverview] = useState<SectionOverviewStats | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [sectionActionError, setSectionActionError] = useState<string | null>(null)

  const [selectedSection, setSelectedSection] = useState<SectionCode>('A')
  const [sectionMode, setSectionMode] = useState<SectionDrillMode>('intensive')
  const [sectionSource, setSectionSource] = useState<SectionDrillSource>('recommended')
  const [unitCount, setUnitCount] = useState<number>(1)
  const [topicFilter, setTopicFilter] = useState<TopicCode | 'all'>('all')
  const [subTypeFilter, setSubTypeFilter] = useState<QuestionSubType | 'all'>('all')
  const [statusFilter, setStatusFilter] = useState<UnitPracticeStatus>('all')
  const [yearFilter, setYearFilter] = useState<number | 'all'>('all')
  const [searchText, setSearchText] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [selectedUnitKeys, setSelectedUnitKeys] = useState<string[]>([])

  const [units, setUnits] = useState<ListeningUnitSummary[]>([])
  const [unitsLoading, setUnitsLoading] = useState(false)
  const [unitsError, setUnitsError] = useState<string | null>(null)

  const [startingUnits, setStartingUnits] = useState(false)
  const [quickStartingSection, setQuickStartingSection] = useState<SectionCode | null>(null)
  const [startingRec, setStartingRec] = useState(false)

  // ---- 主题专项（原有 10 大主题）状态 ----
  const [topicStats, setTopicStats] = useState<TopicStat[] | null>(null)
  const [topicsLoading, setTopicsLoading] = useState(false)
  const [topicsError, setTopicsError] = useState<string | null>(null)
  const [topicActionError, setTopicActionError] = useState<string | null>(null)
  const [selectedTopic, setSelectedTopic] = useState<TopicCode | null>(null)
  const [count, setCount] = useState<number>(10)
  const [composingTopic, setComposingTopic] = useState(false)
  const [drillResult, setDrillResult] = useState<DrillComposeResult | null>(null)
  const [lastTopicConfig, setLastTopicConfig] = useState<ActiveTopicConfig | null>(null)

  const overviewSeqRef = useRef(0)
  const unitsSeqRef = useRef(0)
  const topicsSeqRef = useRef(0)
  const userTouchedSectionRef = useRef(false)

  // 搜索框防抖
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchText.trim())
    }, 200)
    return () => window.clearTimeout(timer)
  }, [searchText])

  // 处理跨页深链（TodayDashboardBar / ResultPage / WrongBookPage）
  useEffect(() => {
    if (!deepLink) return
    setHubTab('section')
    if (deepLink.level) {
      setLevel(deepLink.level)
    }
    if (deepLink.section) {
      userTouchedSectionRef.current = true
      setSelectedSection(deepLink.section)
    }
    if (deepLink.mode) {
      setSectionMode(deepLink.mode)
    }
    setSelectedUnitKeys([])
    setSectionActionError(null)
    onConsumeDeepLink?.()
  }, [deepLink, onConsumeDeepLink, setLevel])

  // 加载 Section 专项总览
  const loadOverview = useCallback(
    (targetLevel: ExamLevel): void => {
      const seq = ++overviewSeqRef.current
      setOverviewLoading(true)
      setOverviewError(null)
      call(() => window.api.drill.sectionOverview(targetLevel))
        .then((res) => {
          if (seq !== overviewSeqRef.current) return
          setOverview(res)
          if (!userTouchedSectionRef.current && res.weakestSection) {
            setSelectedSection(res.weakestSection)
          }
        })
        .catch((e: unknown) => {
          if (seq !== overviewSeqRef.current) return
          setOverviewError(toIpcError(e).message)
        })
        .finally(() => {
          if (seq === overviewSeqRef.current) {
            setOverviewLoading(false)
          }
        })
    },
    []
  )

  useEffect(() => {
    loadOverview(level)
  }, [level, refreshToken, loadOverview])

  // 按需加载按篇自选列表
  const loadUnits = useCallback((): void => {
    if (sectionSource !== 'manual') return
    const seq = ++unitsSeqRef.current
    setUnitsLoading(true)
    setUnitsError(null)
    call(() =>
      window.api.drill.listUnits({
        level,
        section: selectedSection,
        ...(topicFilter !== 'all' ? { topic: topicFilter } : {}),
        ...(subTypeFilter !== 'all' ? { subType: subTypeFilter } : {}),
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
        ...(yearFilter !== 'all' ? { year: yearFilter } : {}),
        ...(debouncedSearch ? { search: debouncedSearch } : {})
      })
    )
      .then((list) => {
        if (seq !== unitsSeqRef.current) return
        setUnits(list)
      })
      .catch((e: unknown) => {
        if (seq !== unitsSeqRef.current) return
        setUnitsError(toIpcError(e).message)
      })
      .finally(() => {
        if (seq === unitsSeqRef.current) {
          setUnitsLoading(false)
        }
      })
  }, [
    sectionSource,
    level,
    selectedSection,
    topicFilter,
    subTypeFilter,
    statusFilter,
    yearFilter,
    debouncedSearch
  ])

  useEffect(() => {
    loadUnits()
  }, [loadUnits])

  // 加载十大主题统计（切换到主题专项或级别变化时刷新）
  const loadTopics = useCallback((targetLevel: ExamLevel): void => {
    const seq = ++topicsSeqRef.current
    setTopicsLoading(true)
    setTopicsError(null)
    call(() => window.api.drill.topics(targetLevel))
      .then((rows) => {
        if (seq !== topicsSeqRef.current) return
        setTopicStats(rows)
        const firstAvailable = rows.find((r) => r.total > 0)?.topic ?? null
        setSelectedTopic((prev) => {
          if (prev && rows.some((r) => r.topic === prev && r.total > 0)) return prev
          return firstAvailable
        })
      })
      .catch((e: unknown) => {
        if (seq !== topicsSeqRef.current) return
        setTopicsError(toIpcError(e).message)
      })
      .finally(() => {
        if (seq === topicsSeqRef.current) {
          setTopicsLoading(false)
        }
      })
  }, [])

  useEffect(() => {
    if (hubTab === 'topic') {
      loadTopics(level)
    }
  }, [hubTab, level, loadTopics])

  useEffect(() => {
    if (initialDrill && initialDrill.items.length > 0) {
      setDrillResult(initialDrill)
      onConsumeInitialDrill?.()
    }
  }, [initialDrill, onConsumeInitialDrill])

  // 启动整篇专项训练（统一入口）
  const launchSectionUnits = useCallback(
    async (
      input: SectionDrillStartInput,
      origin: 'config' | 'quick' | 'recommendation'
    ): Promise<void> => {
      if (startingUnits || quickStartingSection !== null || startingRec) return
      setSectionActionError(null)
      if (origin === 'quick') setQuickStartingSection(input.section)
      else if (origin === 'recommendation') setStartingRec(true)
      else setStartingUnits(true)

      try {
        const payload = await call(() => window.api.drill.startUnits(input))
        if (!payload.units || payload.units.length === 0) {
          setSectionActionError('当前筛选条件下暂无可训练的真题篇章，请放宽筛选后重试')
          return
        }
        onStartSectionDrill?.(payload)
      } catch (e: unknown) {
        setSectionActionError(toIpcError(e).message)
      } finally {
        setStartingUnits(false)
        setQuickStartingSection(null)
        setStartingRec(false)
      }
    },
    [startingUnits, quickStartingSection, startingRec, onStartSectionDrill]
  )

  const handleQuickStartSection = useCallback(
    (section: SectionCode): void => {
      void launchSectionUnits(
        {
          level,
          section,
          mode: 'intensive',
          source: 'recommended',
          unitCount: 1
        },
        'quick'
      )
    },
    [level, launchSectionUnits]
  )

  const handleStartRecommendation = useCallback(
    (rec: SectionRecommendation): void => {
      void launchSectionUnits(
        {
          level,
          section: rec.section,
          mode: rec.mode,
          source: rec.unitKeys.length > 0 ? 'manual' : 'recommended',
          ...(rec.unitKeys.length > 0 ? { unitKeys: rec.unitKeys } : { unitCount: 1 }),
          ...(rec.targetSubType ? { subType: rec.targetSubType } : {})
        },
        'recommendation'
      )
    },
    [level, launchSectionUnits]
  )

  const handleStartConfigured = useCallback((): void => {
    const input: SectionDrillStartInput = {
      level,
      section: selectedSection,
      mode: sectionMode,
      source: sectionSource,
      ...(sectionSource === 'manual'
        ? { unitKeys: selectedUnitKeys }
        : { unitCount }),
      ...(topicFilter !== 'all' ? { topic: topicFilter } : {}),
      ...(subTypeFilter !== 'all' ? { subType: subTypeFilter } : {})
    }
    void launchSectionUnits(input, 'config')
  }, [
    level,
    selectedSection,
    sectionMode,
    sectionSource,
    selectedUnitKeys,
    unitCount,
    topicFilter,
    subTypeFilter,
    launchSectionUnits
  ])

  const handleReplayHistory = useCallback(
    (item: SectionDrillHistoryItem): void => {
      void launchSectionUnits(
        {
          level: item.level,
          section: item.section,
          mode: item.mode,
          source: item.unitKeys.length > 0 ? 'manual' : 'recommended',
          ...(item.unitKeys.length > 0
            ? { unitKeys: item.unitKeys.slice(0, 3) }
            : { unitCount: 1 })
        },
        'config'
      )
    },
    [launchSectionUnits]
  )

  // 原主题专项散题组卷
  const startTopicCompose = useCallback(async (config: ActiveTopicConfig): Promise<void> => {
    setComposingTopic(true)
    setTopicActionError(null)
    try {
      const res = await call(() =>
        window.api.drill.compose({
          source: 'bank',
          level: config.level,
          topic: config.topic,
          count: config.count
        })
      )
      if (!res.items || res.items.length === 0) {
        setDrillResult(null)
        setTopicActionError('当前级别下该主题暂无可用题目')
        return
      }
      runViewTransition({
        kind: 'push',
        update: () => {
          setLastTopicConfig(config)
          setDrillResult(res)
        }
      })
    } catch (e: unknown) {
      setDrillResult(null)
      setTopicActionError(toIpcError(e).message)
    } finally {
      setComposingTopic(false)
    }
  }, [])

  const topicCards = useMemo<TopicStat[]>(() => {
    const map = new Map<TopicCode, TopicStat>()
    for (const row of topicStats ?? []) {
      map.set(row.topic, row)
    }
    return TOPIC_CODES.map(
      (topic) =>
        map.get(topic) ?? {
          topic,
          total: 0,
          practiced: 0,
          accuracy: null
        }
    )
  }, [topicStats])

  const totalTagged = useMemo(
    () => topicCards.reduce((sum, item) => sum + item.total, 0),
    [topicCards]
  )

  const selectedTopicStat = selectedTopic
    ? topicCards.find((card) => card.topic === selectedTopic) ?? null
    : null

  const activeSectionItem = useMemo(
    () => overview?.sections.find((s) => s.section === selectedSection) ?? null,
    [overview, selectedSection]
  )

  const anyStarting = startingUnits || quickStartingSection !== null || startingRec

  // 原有散题专项训练页（主题专项 / 智能推题兼容）
  if (drillResult) {
    return (
      <DrillPage
        key={drillResult.sessionId}
        initialDrill={drillResult}
        onOpenSettings={onOpenSettings}
        onExit={() => {
          runViewTransition({
            kind: 'pop',
            update: () => {
              setDrillResult(null)
            }
          })
          loadOverview(level)
          if (hubTab === 'topic') loadTopics(level)
        }}
        onRestart={() => {
          if (!lastTopicConfig) {
            setDrillResult(null)
            loadTopics(level)
            return
          }
          void startTopicCompose(lastTopicConfig)
        }}
      />
    )
  }

  return (
    <div>
      <PageHeader
        eyebrow="02 · LISTENING SPECIAL"
        title="听力专项"
        description="按 Section 整篇攻克长对话、听力篇章与讲座讲话，或切换至十大场景主题专项"
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <Segmented
              size="sm"
              aria-label="专项训练维度切换"
              options={HUB_TAB_OPTIONS}
              value={hubTab}
              onChange={setHubTab}
            />
            <Segmented
              size="sm"
              aria-label="考试级别切换"
              options={LEVEL_OPTIONS}
              value={level}
              onChange={(nextLevel) => {
                setLevel(nextLevel)
                setSelectedUnitKeys([])
                setYearFilter('all')
                setSectionActionError(null)
                setTopicActionError(null)
              }}
            />
          </div>
        }
      />

      {/* ================= 视图 1：题型专项（默认） ================= */}
      {hubTab === 'section' && (
        <div className="@container space-y-5">
          {sectionActionError && (
            <InlineAlert tone="bad" onDismiss={() => setSectionActionError(null)}>
              {sectionActionError}
            </InlineAlert>
          )}

          {overviewLoading && overview === null ? (
            <PageLoadingState title={`正在读取 ${level === 'CET6' ? 'CET-6' : 'CET-4'} 分项专项能力画像…`} />
          ) : overviewError ? (
            <PageErrorState
              title="加载专项能力概览失败"
              message={overviewError}
              onRetry={() => loadOverview(level)}
            />
          ) : overview ? (
            <>
              <SectionEntryCards
                level={level}
                sections={overview.sections}
                weakestSection={overview.weakestSection}
                selectedSection={selectedSection}
                startingSection={quickStartingSection}
                disabled={anyStarting}
                onSelectSection={(sec) => {
                  userTouchedSectionRef.current = true
                  setSelectedSection(sec)
                  setSelectedUnitKeys([])
                  setYearFilter('all')
                  setSectionActionError(null)
                }}
                onQuickStart={handleQuickStartSection}
              />

              <MicroSkillsAndRecommendation
                microSkills={overview.microSkills}
                recommendation={overview.recommendation}
                weightedLossHint={overview.weightedLossHint}
                totalEstimatedScore={overview.totalEstimatedScore}
                maxTotalScore={overview.maxTotalScore}
                startingRecommendation={startingRec}
                onStartRecommendation={handleStartRecommendation}
                onSelectMicroSkill={(subType) => {
                  setSubTypeFilter(subType)
                }}
              />

              <SectionConfigDrawer
                level={level}
                section={selectedSection}
                sectionItem={activeSectionItem}
                mode={sectionMode}
                onModeChange={setSectionMode}
                source={sectionSource}
                onSourceChange={setSectionSource}
                unitCount={unitCount}
                onUnitCountChange={setUnitCount}
                topicFilter={topicFilter}
                onTopicFilterChange={setTopicFilter}
                subTypeFilter={subTypeFilter}
                onSubTypeFilterChange={setSubTypeFilter}
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusFilter}
                yearFilter={yearFilter}
                onYearFilterChange={setYearFilter}
                searchText={searchText}
                onSearchTextChange={setSearchText}
                selectedUnitKeys={selectedUnitKeys}
                onToggleUnitKey={(unitKey) => {
                  setSelectedUnitKeys((prev) => {
                    if (prev.includes(unitKey)) return prev.filter((k) => k !== unitKey)
                    if (prev.length >= 3) return prev
                    return [...prev, unitKey]
                  })
                }}
                onClearSelectedUnitKeys={() => setSelectedUnitKeys([])}
                units={units}
                unitsLoading={unitsLoading}
                unitsError={unitsError}
                onRetryUnits={loadUnits}
                starting={anyStarting}
                onStart={handleStartConfigured}
              />
            </>
          ) : null}
        </div>
      )}

      {/* ================= 视图 2：主题专项（保留原有 10 大主题） ================= */}
      {hubTab === 'topic' && (
        <div>
          {topicsLoading && topicStats === null ? (
            <PageLoadingState title="正在读取十大考场主题分布…" />
          ) : topicsError ? (
            <PageErrorState
              title="加载主题统计失败"
              message={topicsError}
              onRetry={() => loadTopics(level)}
            />
          ) : totalTagged === 0 ? (
            <EmptyState
              title="当前级别暂无主题标签"
              hint="当前题库尚未完成该级别主题归类标注，可切换考试级别或稍后刷新状态。"
              action={
                <Button
                  variant="subtle"
                  size="sm"
                  leftIcon={<RefreshIcon size="sm" />}
                  onClick={() => loadTopics(level)}
                >
                  刷新状态
                </Button>
              }
            />
          ) : (
            <>
              <div className="@container space-y-6">
                {topicActionError && (
                  <InlineAlert tone="bad" onDismiss={() => setTopicActionError(null)}>
                    {topicActionError}
                  </InlineAlert>
                )}

                <div className="grid grid-cols-1 gap-3 @[640px]:grid-cols-2 @[960px]:grid-cols-3 @[1240px]:grid-cols-4">
                  {topicCards.map((card, idx) => {
                    const meta = TOPIC_META[card.topic]
                    const TopicIcon = meta.Icon
                    const disabled = card.total === 0
                    const selected = selectedTopic === card.topic
                    const accuracyPct =
                      card.accuracy !== null ? Math.round(card.accuracy * 100) : null

                    return (
                      <button
                        key={card.topic}
                        type="button"
                        aria-pressed={selected}
                        disabled={disabled || composingTopic}
                        title={disabled ? '该主题暂无已归类题目' : undefined}
                        style={{ '--stagger-i': idx } as CSSProperties}
                        onClick={() => {
                          setSelectedTopic(card.topic)
                          setTopicActionError(null)
                        }}
                        className={cn(
                          'rise-stagger group flex min-h-28 flex-col justify-between rounded-card border p-4 text-left transition-colors duration-150',
                          'motion-safe:transition-[transform,border-color,box-shadow] motion-safe:active:scale-[0.99]',
                          disabled
                            ? 'cursor-not-allowed border-line bg-surface-sunken opacity-50'
                            : selected
                              ? 'border-accent bg-accent-soft/75 ring-1 ring-accent/35 shadow-card'
                              : 'border-line bg-surface shadow-card motion-safe:hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-md'
                        )}
                      >
                        <div className="flex w-full items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={cn(
                                'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-ctl border transition-colors',
                                selected
                                  ? 'border-accent/40 bg-surface text-accent'
                                  : 'border-line bg-surface-sunken text-ink-3 group-hover:border-accent/30 group-hover:text-accent'
                              )}
                            >
                              <TopicIcon size="sm" />
                            </span>
                            <div className="min-w-0">
                              <span className="block font-mono text-micro leading-none tracking-wider text-ink-3">
                                {meta.index} · {meta.codeLabel}
                              </span>
                            </div>
                          </div>
                          {selected && (
                            <Badge tone="brand" className="shrink-0">
                              已选
                            </Badge>
                          )}
                        </div>

                        <div className="mt-3">
                          <h2
                            className={cn(
                              'truncate text-title font-semibold leading-snug',
                              selected ? 'text-accent' : 'text-ink'
                            )}
                          >
                            {TOPIC_TITLES[card.topic]}
                          </h2>

                          <div className="mt-1.5 flex items-baseline gap-1.5 text-fine text-ink-3">
                            <span className="tnum font-mono font-medium text-ink">
                              {card.total} 题
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={cn(
                                'tnum font-mono',
                                accuracyPct !== null
                                  ? 'font-medium text-accent'
                                  : 'text-ink-3'
                              )}
                            >
                              {accuracyPct !== null ? `正确率 ${accuracyPct}%` : '未练'}
                            </span>
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <Surface
                elevation="raised"
                padding="sm"
                as="div"
                className="sticky bottom-3 z-20 mt-6 flex flex-wrap items-center justify-between gap-4 border-line-strong/60 px-5 py-3.5 shadow-md"
              >
                <div className="min-w-0 text-body text-ink-2">
                  <span className="text-fine text-ink-3">当前主题：</span>
                  <span className="font-semibold text-ink">
                    {selectedTopicStat ? TOPIC_TITLES[selectedTopicStat.topic] : '请选择主题'}
                  </span>
                  {selectedTopicStat && (
                    <span className="tnum ml-2 font-mono text-fine text-ink-3">
                      （可用 {selectedTopicStat.total} 题 · 已练 {selectedTopicStat.practiced} 题）
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-fine text-ink-3">抽取题量：</span>
                    <Segmented
                      aria-label="抽取题量"
                      options={COUNT_OPTIONS}
                      value={count}
                      onChange={setCount}
                      disabled={composingTopic}
                    />
                  </div>

                  <Button
                    variant="primary"
                    size="md"
                    loading={composingTopic}
                    leftIcon={<PlayIcon size="xs" />}
                    disabled={!selectedTopicStat || selectedTopicStat.total === 0 || composingTopic}
                    onClick={() => {
                      if (!selectedTopicStat) return
                      void startTopicCompose({
                        topic: selectedTopicStat.topic,
                        count,
                        level
                      })
                    }}
                  >
                    {composingTopic ? '正在组卷…' : '开始主题训练'}
                  </Button>
                </div>
              </Surface>
            </>
          )}
        </div>
      )}

      {/* ================= 视图 3：训练记录与高频错因 ================= */}
      {hubTab === 'history' && (
        <div className="space-y-5">
          {sectionActionError && (
            <InlineAlert tone="bad" onDismiss={() => setSectionActionError(null)}>
              {sectionActionError}
            </InlineAlert>
          )}

          {overview && overview.topErrorTags.length > 0 && (
            <Surface elevation="raised" padding="sm" className="px-5 py-4">
              <SectionLabel index="DIAG" className="mb-3">
                高频错因标签分布（{level === 'CET6' ? 'CET-6' : 'CET-4'}）
              </SectionLabel>
              <div className="flex flex-wrap items-center gap-2">
                {overview.topErrorTags.slice(0, 8).map((item) => (
                  <span
                    key={item.tag}
                    className="inline-flex items-center gap-1.5 rounded-ctl border border-line bg-surface-sunken px-2.5 py-1 text-caption text-ink-2"
                  >
                    <span>{item.tag}</span>
                    <span className="tnum font-mono font-semibold text-warn">×{item.count}</span>
                  </span>
                ))}
              </div>
            </Surface>
          )}

          {overviewLoading && overview === null ? (
            <PageLoadingState title="正在读取专项训练记录…" />
          ) : !overview || overview.recentHistory.length === 0 ? (
            <EmptyState
              title="暂无专项训练记录"
              hint="完成一次 Section A / B / C 整篇专项训练后，记录、正确率与错因复盘会自动沉淀在这里。"
              action={
                <Button variant="primary" size="sm" onClick={() => setHubTab('section')}>
                  前往题型专项开始第一篇
                </Button>
              }
            />
          ) : (
            <Surface elevation="raised" padding="none" className="overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3.5">
                <SectionLabel index="LOG">
                  近期专项训练记录（共 {overview.recentHistory.length} 条）
                </SectionLabel>
                <Button
                  variant="ghost"
                  size="xs"
                  leftIcon={<RefreshIcon size="xs" />}
                  onClick={() => loadOverview(level)}
                >
                  刷新
                </Button>
              </div>

              <ul>
                {overview.recentHistory.slice(0, 5).map((item) => {
                  const pct = Math.round(item.accuracy * 100)
                  const titleLine =
                    item.unitTitles.length > 0
                      ? item.unitTitles.join(' / ')
                      : getSectionTitle(item.level, item.section)

                  return (
                    <li
                      key={item.sessionId}
                      className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5 last:border-b-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={SECTION_BADGE_TONE[item.section]} className="font-mono text-micro">
                            SECTION {item.section}
                          </Badge>
                          <Badge tone="neutral" className="text-micro">
                            {MODE_LABEL[item.mode]}
                          </Badge>
                          <span className="tnum font-mono text-caption text-ink-3">
                            {formatHistoryDate(item.finishedAt ?? item.startedAt)}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-body font-medium text-ink">
                          {titleLine}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-4">
                        <div className="text-right font-mono tnum">
                          <div
                            className={cn(
                              'text-title font-semibold',
                              pct >= 80 ? 'text-ok' : pct < 65 ? 'text-bad' : 'text-ink'
                            )}
                          >
                            {pct}%
                          </div>
                          <div className="flex items-center justify-end gap-1.5 text-micro text-ink-3">
                            <span>
                              {item.correctCount}/{item.totalCount} 题
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-0.5">
                              <ClockIcon size={10} />
                              {formatClockMs(item.durationMs)}
                            </span>
                          </div>
                        </div>

                        <Button
                          variant="outline"
                          size="xs"
                          disabled={anyStarting}
                          onClick={() => handleReplayHistory(item)}
                        >
                          再练本篇
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
              {overview.recentHistory.length > 5 && (
                <>
                  <Collapsible open={showAllLogs}>
                    <ul className="border-t border-line">
                      {overview.recentHistory.slice(5).map((item) => {
                        const pct = Math.round(item.accuracy * 100)
                        const titleLine =
                          item.unitTitles.length > 0
                            ? item.unitTitles.join(' / ')
                            : getSectionTitle(item.level, item.section)

                        return (
                          <li
                            key={item.sessionId}
                            className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5 last:border-b-0"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge tone={SECTION_BADGE_TONE[item.section]} className="font-mono text-micro">
                                  SECTION {item.section}
                                </Badge>
                                <Badge tone="neutral" className="text-micro">
                                  {MODE_LABEL[item.mode]}
                                </Badge>
                                <span className="tnum font-mono text-caption text-ink-3">
                                  {formatHistoryDate(item.finishedAt ?? item.startedAt)}
                                </span>
                              </div>
                              <p className="mt-1 truncate text-body font-medium text-ink">
                                {titleLine}
                              </p>
                            </div>

                            <div className="flex shrink-0 items-center gap-4">
                              <div className="text-right font-mono tnum">
                                <div
                                  className={cn(
                                    'text-title font-semibold',
                                    pct >= 80 ? 'text-ok' : pct < 65 ? 'text-bad' : 'text-ink'
                                  )}
                                >
                                  {pct}%
                                </div>
                                <div className="flex items-center justify-end gap-1.5 text-micro text-ink-3">
                                  <span>
                                    {item.correctCount}/{item.totalCount} 题
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-0.5">
                                    <ClockIcon size={10} />
                                    {formatClockMs(item.durationMs)}
                                  </span>
                                </div>
                              </div>

                              <Button
                                variant="outline"
                                size="xs"
                                disabled={anyStarting}
                                onClick={() => handleReplayHistory(item)}
                              >
                                再练本篇
                              </Button>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </Collapsible>
                  <div className="flex justify-center border-t border-line bg-surface-sunken/35 px-4 py-2">
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-expanded={showAllLogs}
                      onClick={() => setShowAllLogs((v) => !v)}
                    >
                      {showAllLogs
                        ? '收起早期记录'
                        : `展开其余 ${overview.recentHistory.length - 5} 条记录`}
                    </Button>
                  </div>
                </>
              )}
            </Surface>
          )}
        </div>
      )}
    </div>
  )
}
