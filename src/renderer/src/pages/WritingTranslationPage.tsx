import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  WtDatasetMeta,
  WtSetSummary,
  WtTaskType
} from '@shared/types/domain'
import { call } from '../lib/ipc'
import { cn } from '../lib/cn'
import { runViewTransition } from '../lib/view-transition'
import {
  ContentContainer,
  PageErrorState,
  PageHeader,
  PageLoadingState
} from '../components/layout'
import {
  Badge,
  Button,
  ChevronRightIcon,
  Collapsible,
  CollapsibleSection,
  EmptyState,
  Input,
  PenLineIcon,
  SearchIcon,
  Segmented,
  Select,
  Surface,
  type SegmentedOption,
  type SelectOption
} from '../components/ui'
import WtVocabGuidePanel from '../components/writing-translation/WtVocabGuidePanel'
import WtWorkspace from '../components/writing-translation/WtWorkspace'

interface WritingTranslationPageProps {
  onOpenSettings?: () => void
  onWorkspaceActiveChange?: (active: boolean) => void
  initialSetKey?: string | null
  onConsumeInitialSetKey?: () => void
}

type SubView = 'sets' | 'vocab'
type LevelFilter = 'all' | 'CET6' | 'CET4'
type PracticeStatusFilter = 'all' | 'practiced' | 'unpracticed'

const LEVEL_FILTERS: readonly SegmentedOption<LevelFilter>[] = [
  { value: 'all', label: '全部级别' },
  { value: 'CET6', label: 'CET-6' },
  { value: 'CET4', label: 'CET-4' }
]

const STATUS_FILTERS: readonly SegmentedOption<PracticeStatusFilter>[] = [
  { value: 'all', label: '全部状态' },
  { value: 'practiced', label: '已练习' },
  { value: 'unpracticed', label: '未练习' }
]

const STRATEGY_LEVEL_OPTIONS: readonly SegmentedOption<'CET6' | 'CET4'>[] = [
  { value: 'CET6', label: 'CET-6 六级总纲' },
  { value: 'CET4', label: 'CET-4 四级总纲' }
]

function normalizeWtLevel(item: Pick<WtSetSummary, 'id' | 'level'>): 'CET4' | 'CET6' {
  if (item.level === 'CET4' || item.id.startsWith('cet4-')) return 'CET4'
  return 'CET6'
}

export default function WritingTranslationPage({
  onOpenSettings,
  onWorkspaceActiveChange,
  initialSetKey = null,
  onConsumeInitialSetKey
}: WritingTranslationPageProps): React.JSX.Element {
  const [sets, setSets] = useState<WtSetSummary[] | null>(null)
  const [meta, setMeta] = useState<WtDatasetMeta | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [subView, setSubView] = useState<SubView>('sets')
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all')
  const [statusFilter, setStatusFilter] = useState<PracticeStatusFilter>('all')
  const [yearFilter, setYearFilter] = useState<number | 'all'>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [showStrategy, setShowStrategy] = useState(false)
  const [strategyLevel, setStrategyLevel] = useState<'CET6' | 'CET4'>('CET6')
  const [yearOverrides, setYearOverrides] = useState<Map<number, boolean>>(() => new Map())

  const [activePractice, setActivePractice] = useState<{
    setKey: string
    taskType: WtTaskType
  } | null>(null)

  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setError(null)
    try {
      const [setList, metaRes] = await Promise.all([
        call(() => window.api.writingTranslation.listSets()),
        call(() => window.api.writingTranslation.getVocabGuide())
      ])
      if (!mountedRef.current || seq !== loadSeqRef.current) return
      setSets(setList)
      setMeta(metaRes)
    } catch (e: unknown) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  useEffect(() => {
    if (initialSetKey) {
      setActivePractice({ setKey: initialSetKey, taskType: 'writing' })
      onConsumeInitialSetKey?.()
    }
  }, [initialSetKey, onConsumeInitialSetKey])

  const years = useMemo(() => {
    if (!sets) return []
    return Array.from(new Set(sets.map((s) => s.year))).sort((a, b) => b - a)
  }, [sets])

  const categories = useMemo(() => {
    if (!sets) return []
    return Array.from(new Set(sets.map((s) => s.translationCategory)))
  }, [sets])

  const categoryOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: '全部翻译专题' },
      ...categories.map((c) => ({ value: c, label: c }))
    ],
    [categories]
  )

  const practiceStats = useMemo(() => {
    if (!sets) return null
    const scopeSets =
      levelFilter === 'all' ? sets : sets.filter((s) => normalizeWtLevel(s) === levelFilter)
    const wPracticed = scopeSets.filter((s) => s.writingCount > 0)
    const tPracticed = scopeSets.filter((s) => s.translationCount > 0)
    const bothOrEither = scopeSets.filter((s) => s.writingCount > 0 || s.translationCount > 0)
    const wScores = wPracticed
      .map((s) => s.writingLastScore)
      .filter((x): x is number => x !== null)
    const tScores = tPracticed
      .map((s) => s.translationLastScore)
      .filter((x): x is number => x !== null)
    const avg = (arr: number[]): string =>
      arr.length === 0 ? '—' : (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)
    return {
      total: scopeSets.length,
      practicedSets: bothOrEither.length,
      writingSets: wPracticed.length,
      writingAvg: avg(wScores),
      translationSets: tPracticed.length,
      translationAvg: avg(tScores)
    }
  }, [sets, levelFilter])

  const filteredSets = useMemo(() => {
    if (!sets) return null
    const q = searchQuery.trim().toLowerCase()
    return sets.filter((s) => {
      if (levelFilter !== 'all' && normalizeWtLevel(s) !== levelFilter) return false
      const hasPracticed = s.writingCount > 0 || s.translationCount > 0
      if (statusFilter === 'practiced' && !hasPracticed) return false
      if (statusFilter === 'unpracticed' && hasPracticed) return false
      if (yearFilter !== 'all' && s.year !== yearFilter) return false
      if (categoryFilter !== 'all' && s.translationCategory !== categoryFilter) return false
      if (q) {
        const haystack =
          `${s.title} ${s.writingTopicSummary} ${s.openingSentence} ${s.translationCategory} ${s.translationTopicSummary}`.toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
  }, [sets, levelFilter, statusFilter, yearFilter, categoryFilter, searchQuery])

  const yearOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: '全部年份' },
      ...years.map((y) => ({ value: String(y), label: `${y} 年` }))
    ],
    [years]
  )

  const wtYearGroups = useMemo(() => {
    if (!filteredSets) return []
    const map = new Map<number, WtSetSummary[]>()
    for (const s of filteredSets) {
      const list = map.get(s.year)
      if (list) list.push(s)
      else map.set(s.year, [s])
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => b - a)
      .map(([year, items]) => ({ year, items }))
  }, [filteredSets])

  const hasActiveFilter =
    levelFilter !== 'all' ||
    statusFilter !== 'all' ||
    yearFilter !== 'all' ||
    categoryFilter !== 'all' ||
    searchQuery.trim().length > 0

  const forceExpandAllYears = hasActiveFilter || wtYearGroups.length <= 1
  const isYearGroupOpen = useCallback(
    (year: number, idx: number): boolean => {
      if (yearOverrides.has(year)) return yearOverrides.get(year)!
      return forceExpandAllYears || idx < 1
    },
    [yearOverrides, forceExpandAllYears]
  )
  const allYearsExpanded =
    wtYearGroups.length > 0 && wtYearGroups.every((g, idx) => isYearGroupOpen(g.year, idx))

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
    setYearOverrides(new Map(wtYearGroups.map((g) => [g.year, targetOpen])))
  }, [allYearsExpanded, wtYearGroups])

  useEffect(() => {
    const active = Boolean(activePractice && meta)
    onWorkspaceActiveChange?.(active)
    return () => {
      onWorkspaceActiveChange?.(false)
    }
  }, [activePractice, meta, onWorkspaceActiveChange])

  if (activePractice && meta) {
    return (
      <WtWorkspace
        key={activePractice.setKey}
        setKey={activePractice.setKey}
        initialTaskType={activePractice.taskType}
        vocabGuide={meta.vocabGuide}
        onBack={() => {
          runViewTransition({
            kind: 'pop',
            update: () => {
              setActivePractice(null)
            }
          })
          void loadData()
        }}
        onOpenSettings={onOpenSettings}
      />
    )
  }

  const baseHeader = (
    <PageHeader
      eyebrow="04 · WRITING & TRANSLATION"
      title="写作翻译"
      description={
        sets
          ? `2016–2026 年共 ${sets.length} 套真题（CET-4 / CET-6） · 30 分钟考场计时 · 范文与逐句精析 · AI 批改`
          : '2016–2026 年真题精练 · 30 分钟考场计时 · 范文与逐句精析 · AI 批改'
      }
      aside={sets ? `共 ${sets.length} 套真题` : undefined}
    />
  )

  if (error) {
    return (
      <div>
        {baseHeader}
        <PageErrorState
          title="加载写作翻译题库失败"
          message={error}
          onRetry={() => void loadData()}
        />
      </div>
    )
  }

  if (!sets || !meta) {
    return (
      <div>
        {baseHeader}
        <PageLoadingState title="正在加载 CET-4/6 写作翻译真题…" />
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        eyebrow="04 · WRITING & TRANSLATION"
        title="写作翻译"
        description={`2016–2026 年共 ${sets.length} 套真题（CET-4 / CET-6） · 30 分钟考场计时 · 范文与逐句精析 · AI 批改`}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              aria-label="视图切换"
              value={subView}
              onChange={setSubView}
              options={[
                { value: 'sets', label: `真题精练（${sets.length} 套）` },
                { value: 'vocab', label: '黄金提分词库与句架' }
              ]}
            />

            <Button size="sm" variant="subtle" onClick={() => setShowStrategy((v) => !v)}>
              {showStrategy ? '收起写作/翻译破题总纲' : '展开写作守则 & 翻译三步法'}
            </Button>
          </div>
        }
      />

      <div className="space-y-6">
        {/* 可折叠的写作守则与翻译破题三步法（支持 CET-6 / CET-4 切换） */}
        <Collapsible open={showStrategy}>
          <div className="space-y-3 pb-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segmented
                aria-label="总纲级别切换"
                options={STRATEGY_LEVEL_OPTIONS}
                value={strategyLevel}
                onChange={setStrategyLevel}
              />
              <span className="text-caption text-ink-3">
                {strategyLevel === 'CET4'
                  ? '四级建议篇幅 120–180 词，覆盖议论/书信/图画全题型'
                  : '六级建议篇幅 150–200 词，强调形合降级与逻辑论证'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Surface elevation="raised" padding="md" className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
                  <h2 className="text-title font-semibold text-ink">
                    {strategyLevel === 'CET4' ? 'CET-4 四级写作核心守则' : 'CET-6 六级写作核心守则'}
                  </h2>
                  <Badge tone="sectionB">Part I 写作</Badge>
                </div>
                <ContentContainer width="read" className="mx-0">
                  <ul className="space-y-1.5 text-fine leading-relaxed text-ink-2">
                    {(strategyLevel === 'CET4' && meta.strategyGuide.cet4WritingRules?.length
                      ? meta.strategyGuide.cet4WritingRules
                      : meta.strategyGuide.writingRules
                    ).map((rule, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span aria-hidden="true" className="font-bold text-accent">
                          •
                        </span>
                        <span>{rule}</span>
                      </li>
                    ))}
                  </ul>
                </ContentContainer>
              </Surface>

              <Surface elevation="raised" padding="md" className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
                  <h2 className="text-title font-semibold text-ink">
                    {strategyLevel === 'CET4'
                      ? 'CET-4 四级段落汉译英指南'
                      : 'CET-6 六级段落汉译英破题指南'}
                  </h2>
                  <Badge tone="sectionA">Part IV 翻译</Badge>
                </div>
                <ContentContainer width="read" className="mx-0">
                  <ul className="space-y-1.5 text-fine leading-relaxed text-ink-2">
                    {(strategyLevel === 'CET4' && meta.strategyGuide.cet4TranslationSteps?.length
                      ? meta.strategyGuide.cet4TranslationSteps
                      : meta.strategyGuide.translationSteps
                    ).map((step, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span aria-hidden="true" className="font-bold text-accent">
                          •
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ul>
                </ContentContainer>
              </Surface>
            </div>
          </div>
        </Collapsible>

        {subView === 'vocab' ? (
          <div className="rise-subtle">
            <WtVocabGuidePanel vocabGuide={meta.vocabGuide} />
          </div>
        ) : (
          <div className="rise-subtle space-y-5">
            {/* 练习进度与均分概览条 */}
            {practiceStats && (
              <CollapsibleSection
                variant="subtle"
                title="练习进度与均分概览"
                summary={`已练 ${practiceStats.practicedSets}/${practiceStats.total} 套 · 写作均分 ${practiceStats.writingAvg} · 翻译均分 ${practiceStats.translationAvg}`}
                summaryWhenCollapsedOnly
                defaultOpen
              >
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Surface elevation="raised" padding="sm" className="px-4 py-3">
                    <div className="text-caption text-ink-3">当前范围套卷</div>
                    <div className="tnum mt-1 font-display text-heading leading-none text-ink">
                      {practiceStats.total}
                      <span className="ml-1 font-sans text-fine font-normal text-ink-3">套</span>
                    </div>
                  </Surface>
                  <Surface elevation="raised" padding="sm" className="px-4 py-3">
                    <div className="text-caption text-ink-3">写作已练 / 均分</div>
                    <div className="tnum mt-1 font-display text-heading leading-none text-ink">
                      {practiceStats.writingSets}
                      <span className="ml-1.5 font-mono text-fine font-normal text-accent">
                        均分 {practiceStats.writingAvg}
                      </span>
                    </div>
                  </Surface>
                  <Surface elevation="raised" padding="sm" className="px-4 py-3">
                    <div className="text-caption text-ink-3">翻译已练 / 均分</div>
                    <div className="tnum mt-1 font-display text-heading leading-none text-ink">
                      {practiceStats.translationSets}
                      <span className="ml-1.5 font-mono text-fine font-normal text-accent">
                        均分 {practiceStats.translationAvg}
                      </span>
                    </div>
                  </Surface>
                  <Surface elevation="raised" padding="sm" className="px-4 py-3">
                    <div className="text-caption text-ink-3">已覆盖练习套数</div>
                    <div className="tnum mt-1 font-display text-heading leading-none text-ink">
                      {practiceStats.practicedSets}
                      <span className="ml-1 font-sans text-fine font-normal text-ink-3">
                        / {practiceStats.total}
                      </span>
                    </div>
                  </Surface>
                </div>
              </CollapsibleSection>
            )}

            {/* 筛选条 */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <Segmented
                  aria-label="按级别筛选"
                  options={LEVEL_FILTERS}
                  value={levelFilter}
                  onChange={setLevelFilter}
                />

                <Segmented
                  aria-label="按练习状态筛选"
                  options={STATUS_FILTERS}
                  value={statusFilter}
                  onChange={setStatusFilter}
                />

                <Select
                  aria-label="按年份筛选"
                  size="sm"
                  value={yearFilter === 'all' ? 'all' : String(yearFilter)}
                  onChange={(e) =>
                    setYearFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                  }
                  options={yearOptions}
                  containerClassName="w-28"
                />

                <Select
                  aria-label="按翻译主题分类筛选"
                  size="sm"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  options={categoryOptions}
                  containerClassName="w-36"
                />
              </div>

              <div className="flex items-center gap-2.5">
                {wtYearGroups.length > 1 && (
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
                <Input
                  type="search"
                  size="sm"
                  aria-label="搜索写作主题或翻译关键词"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索写作主题 / 翻译关键词…"
                  leftIcon={<SearchIcon size="sm" />}
                  containerClassName="w-60"
                />
                <span className="tnum font-mono text-fine text-ink-3">
                  {filteredSets ? `${filteredSets.length} 套` : ''}
                </span>
              </div>
            </div>

            {filteredSets && filteredSets.length === 0 ? (
              <EmptyState
                title="没有符合筛选条件的真题套卷"
                hint="尝试清空搜索关键词或重置年份与专题筛选。"
                action={
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() => {
                      setLevelFilter('all')
                      setStatusFilter('all')
                      setYearFilter('all')
                      setCategoryFilter('all')
                      setSearchQuery('')
                    }}
                  >
                    重置筛选
                  </Button>
                }
              />
            ) : (
              <div className="space-y-8">
                {wtYearGroups.map((group, idx) => {
                  const isOpen = isYearGroupOpen(group.year, idx)
                  return (
                    <section key={group.year} aria-label={`${group.year} 年写作与翻译真题`}>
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
                            ISSUE {group.year} · {group.items.length} SETS
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="tnum font-mono text-caption text-ink-3">
                            {group.items.length} 套
                          </span>
                          <span
                            className={cn(
                              'rounded-pill border px-2 py-0.5 text-micro transition-colors',
                              isOpen
                                ? 'border-line bg-surface-sunken/60 text-ink-3 group-hover:border-line-strong group-hover:text-ink-2'
                                : 'border-accent/35 bg-accent-soft/75 font-medium text-accent'
                            )}
                          >
                            {isOpen ? '收起' : `展开 ${group.items.length} 套`}
                          </span>
                        </div>
                      </button>

                      <Collapsible open={isOpen}>
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                          {group.items.map((item) => {
                  const mm = String(item.month).padStart(2, '0')
                  const lv = normalizeWtLevel(item)
                  return (
                    <article
                      key={item.id}
                      className={cn(
                        'group flex flex-col justify-between rounded-card border border-line bg-surface p-5 shadow-card transition-colors duration-150',
                        'motion-safe:transition-[transform,border-color,box-shadow] motion-safe:hover:-translate-y-0.5 hover:border-accent hover:shadow-md'
                      )}
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className="tnum font-display text-heading leading-none tracking-tight text-ink">
                              {item.year}.{mm}
                            </span>
                            <Badge tone={lv === 'CET4' ? 'sectionA' : 'sectionB'}>
                              {lv === 'CET4' ? 'CET-4' : 'CET-6'}
                            </Badge>
                            <Badge tone="brand">第 {item.setNo} 套</Badge>
                            {item.month === 3 && <Badge tone="warn">延考</Badge>}
                          </div>
                          <Badge tone="neutral">{item.translationCategory}</Badge>
                        </div>

                        <div className="space-y-2 border-t border-line pt-3 text-fine leading-relaxed">
                          <div>
                            <span className="font-semibold text-ink">写作：</span>
                            <span className="text-ink-2">{item.writingTopicSummary}</span>
                          </div>
                          <div>
                            <span className="font-semibold text-ink">翻译：</span>
                            <span className="text-ink-2">{item.translationTopicSummary}</span>
                          </div>
                        </div>

                        {(item.writingCount > 0 || item.translationCount > 0) && (
                          <div className="flex flex-wrap items-center gap-2 text-caption text-ink-3">
                            {item.writingCount > 0 && (
                              <Badge tone="ok" className="tnum">
                                写作已练 {item.writingCount} 次
                                {item.writingLastScore !== null
                                  ? ` · 估算 ${item.writingLastScore.toFixed(1)}`
                                  : ''}
                              </Badge>
                            )}
                            {item.translationCount > 0 && (
                              <Badge tone="ok" className="tnum">
                                翻译已练 {item.translationCount} 次
                                {item.translationLastScore !== null
                                  ? ` · 估算 ${item.translationLastScore.toFixed(1)}`
                                  : ''}
                              </Badge>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="mt-4 grid grid-cols-2 gap-2 border-t border-line pt-3">
                        <Button
                          size="sm"
                          variant="outline"
                          leftIcon={<PenLineIcon size="xs" />}
                          onClick={() =>
                            runViewTransition({
                              kind: 'push',
                              update: () =>
                                setActivePractice({ setKey: item.id, taskType: 'writing' })
                            })
                          }
                          className="min-h-9"
                        >
                          写作练习 + AI 指导
                        </Button>
                        <Button
                          size="sm"
                          variant="subtle"
                          onClick={() =>
                            runViewTransition({
                              kind: 'push',
                              update: () =>
                                setActivePractice({ setKey: item.id, taskType: 'translation' })
                            })
                          }
                          className="min-h-9 border border-accent/35 bg-accent-soft text-accent hover:border-accent hover:bg-accent hover:text-accent-ink"
                        >
                          翻译练习 + AI 指导
                        </Button>
                      </div>
                    </article>
                  )
                })}
                        </div>
                      </Collapsible>
                    </section>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
