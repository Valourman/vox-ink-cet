import { useMemo, useState } from 'react'
import { TOPIC_CODES, TOPIC_TITLES, type TopicCode } from '@shared/topics'
import { getSectionTitle, type ExamLevel, type SectionCode } from '@shared/types/domain'
import {
  QUESTION_SUB_TYPES,
  type ListeningUnitSummary,
  type QuestionSubType,
  type SectionDrillMode,
  type SectionDrillSource,
  type SectionOverviewItem,
  type UnitPracticeStatus
} from '@shared/types/section-drill'
import { cn } from '../../lib/cn'
import { formatClockMs } from '../../lib/format'
import {
  Badge,
  Button,
  CheckIcon,
  ChevronRightIcon,
  Collapsible,
  InlineAlert,
  Input,
  PlayIcon,
  RefreshIcon,
  SearchIcon,
  Segmented,
  Select,
  Spinner,
  Surface,
  type SegmentedOption,
  type SelectOption
} from '../ui'

const MODE_OPTIONS: readonly {
  value: SectionDrillMode
  label: string
  badge?: string
  description: string
}[] = [
  {
    value: 'intensive',
    label: '渐进精听',
    badge: '推荐',
    description: '自由倍速 · 三级字幕遮罩 · 单句复读 · 原文双向定位'
  },
  {
    value: 'timed',
    label: '限时实战',
    description: '开篇预读倒计时 · 1.0× 原速连播 · 交卷后解锁原文'
  },
  {
    value: 'wrong_retry',
    label: '错题重练',
    description: '拉取本专项待清错题所属篇章，聚焦重做错题并保留语境'
  }
]

const SOURCE_OPTIONS: readonly SegmentedOption<SectionDrillSource>[] = [
  { value: 'recommended', label: '智能推荐' },
  { value: 'manual', label: '按篇自选' },
  { value: 'random', label: '随机抽篇' }
]

const UNIT_COUNT_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 1, label: '1 篇' },
  { value: 2, label: '2 篇' },
  { value: 3, label: '3 篇' }
]

const STATUS_OPTIONS: readonly SegmentedOption<UnitPracticeStatus>[] = [
  { value: 'all', label: '全部状态' },
  { value: 'unpracticed', label: '未练过' },
  { value: 'weak', label: '薄弱 / 有错题' }
]

const MAX_MANUAL_UNITS = 3

export interface SectionConfigDrawerProps {
  level: ExamLevel
  section: SectionCode
  sectionItem: SectionOverviewItem | null
  mode: SectionDrillMode
  onModeChange: (mode: SectionDrillMode) => void
  source: SectionDrillSource
  onSourceChange: (source: SectionDrillSource) => void
  unitCount: number
  onUnitCountChange: (count: number) => void
  topicFilter: TopicCode | 'all'
  onTopicFilterChange: (topic: TopicCode | 'all') => void
  subTypeFilter: QuestionSubType | 'all'
  onSubTypeFilterChange: (subType: QuestionSubType | 'all') => void
  statusFilter: UnitPracticeStatus
  onStatusFilterChange: (status: UnitPracticeStatus) => void
  yearFilter: number | 'all'
  onYearFilterChange: (year: number | 'all') => void
  searchText: string
  onSearchTextChange: (search: string) => void
  selectedUnitKeys: string[]
  onToggleUnitKey: (unitKey: string) => void
  onClearSelectedUnitKeys: () => void
  units: readonly ListeningUnitSummary[]
  unitsLoading: boolean
  unitsError: string | null
  onRetryUnits: () => void
  starting: boolean
  onStart: () => void
}

/**
 * 训前配置工作台 + 吸底开练栏（单层 Surface，严禁卡中卡）。
 */
export function SectionConfigDrawer({
  level,
  section,
  sectionItem,
  mode,
  onModeChange,
  source,
  onSourceChange,
  unitCount,
  onUnitCountChange,
  topicFilter,
  onTopicFilterChange,
  subTypeFilter,
  onSubTypeFilterChange,
  statusFilter,
  onStatusFilterChange,
  yearFilter,
  onYearFilterChange,
  searchText,
  onSearchTextChange,
  selectedUnitKeys,
  onToggleUnitKey,
  onClearSelectedUnitKeys,
  units,
  unitsLoading,
  unitsError,
  onRetryUnits,
  starting,
  onStart
}: SectionConfigDrawerProps): React.JSX.Element {
  const sectionTitle = sectionItem?.title ?? getSectionTitle(level, section)
  const pendingWrongCount = sectionItem?.pendingWrongCount ?? 0

  const subTypeOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: '全部子题型（微技能）' },
      ...QUESTION_SUB_TYPES.map((st) => ({ value: st, label: st }))
    ],
    []
  )

  const topicOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: '全部场景话题' },
      ...TOPIC_CODES.map((code) => ({ value: code, label: TOPIC_TITLES[code] }))
    ],
    []
  )

  const yearOptions = useMemo<SelectOption[]>(() => {
    const years = Array.from(new Set(units.map((u) => u.year))).sort((a, b) => b - a)
    return [
      { value: 'all', label: '全部年份' },
      ...years.map((y) => ({ value: String(y), label: `${y} 年` }))
    ]
  }, [units])

  const selectedKeySet = useMemo(() => new Set(selectedUnitKeys), [selectedUnitKeys])

  const canStart =
    !starting &&
    (sectionItem ? sectionItem.totalUnits > 0 : true) &&
    (source !== 'manual' || selectedUnitKeys.length > 0) &&
    (mode !== 'wrong_retry' || pendingWrongCount > 0 || source === 'manual')

  const [configOpen, setConfigOpen] = useState(true)
  const effectiveUnitCount = source === 'manual' ? selectedUnitKeys.length : unitCount
  const estMinutes = Math.max(3, effectiveUnitCount * (section === 'C' ? 6 : 5))
  const modeLabel = MODE_OPTIONS.find((m) => m.value === mode)?.label ?? '渐进精听'
  const sourceLabel =
    source === 'manual'
      ? `按篇自选 ${selectedUnitKeys.length} 篇`
      : source === 'random'
        ? `随机抽 ${unitCount} 篇`
        : `智能推荐 ${unitCount} 篇`

  return (
    <div className="space-y-4">
      <Surface elevation="raised" padding="none" className="overflow-hidden">
        {/* 配置顶栏 */}
        <div className={cn('flex flex-wrap items-center justify-between gap-2 px-5 py-3', configOpen && 'border-b border-line')}>
          <button
            type="button"
            aria-expanded={configOpen}
            onClick={() => setConfigOpen((v) => !v)}
            className="group flex min-h-8 min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-2.5 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border transition-colors',
                configOpen
                  ? 'border-line bg-surface-sunken text-ink-2 group-hover:border-accent/40 group-hover:bg-accent-soft group-hover:text-accent'
                  : 'border-accent/35 bg-accent-soft/65 text-accent'
              )}
            >
              <ChevronRightIcon
                size="xs"
                className={cn(
                  'transition-transform duration-150 motion-reduce:transition-none',
                  configOpen && 'rotate-90'
                )}
              />
            </span>
            <span className="font-mono text-caption text-ink-3">PRE-SESSION CONFIG</span>
            <span className="text-body font-semibold text-ink group-hover:text-accent">
              {level === 'CET6' ? 'CET-6' : 'CET-4'} · {sectionTitle}
            </span>
            {!configOpen && (
              <span className="truncate font-mono text-caption text-ink-3">
                {modeLabel} · {sourceLabel} · 约 {estMinutes} 分钟
              </span>
            )}
            <span
              className={cn(
                'ml-auto shrink-0 rounded-pill border px-2 py-0.5 text-micro transition-colors',
                configOpen
                  ? 'border-line bg-surface-sunken/60 text-ink-3 group-hover:border-line-strong group-hover:text-ink-2'
                  : 'border-accent/35 bg-accent-soft/75 font-medium text-accent'
              )}
            >
              {configOpen ? '收起配置' : '展开配置'}
            </span>
          </button>
          {(topicFilter !== 'all' || subTypeFilter !== 'all') && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                onTopicFilterChange('all')
                onSubTypeFilterChange('all')
              }}
            >
              清空筛选条件
            </Button>
          )}
        </div>

        <Collapsible open={configOpen}>
          <div>

        {/* 1. 训练模式 */}
        <div className="border-b border-line px-5 py-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="text-fine font-medium text-ink">训练模式</span>
            {mode === 'wrong_retry' && pendingWrongCount === 0 && (
              <span className="text-caption text-warn">
                当前专项暂无待清错题，可切换为「渐进精听」或「按篇自选」
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2.5 @[760px]:grid-cols-3">
            {MODE_OPTIONS.map((opt) => {
              const active = mode === opt.value
              const isWrongRetryEmpty = opt.value === 'wrong_retry' && pendingWrongCount === 0
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  disabled={starting}
                  onClick={() => onModeChange(opt.value)}
                  className={cn(
                    'flex flex-col items-start rounded-ctl border px-3.5 py-2.5 text-left transition-colors',
                    active
                      ? 'border-accent bg-accent-soft/75 text-ink'
                      : 'border-line bg-surface-sunken/50 text-ink-2 hover:border-line-strong hover:text-ink',
                    isWrongRetryEmpty && !active && 'opacity-70'
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-fine font-semibold text-ink">{opt.label}</span>
                    {opt.badge && (
                      <Badge tone="brand" className="text-[10px]">
                        {opt.badge}
                      </Badge>
                    )}
                    {opt.value === 'wrong_retry' && (
                      <span
                        className={cn(
                          'tnum font-mono text-micro',
                          pendingWrongCount > 0 ? 'font-semibold text-warn' : 'text-ink-4'
                        )}
                      >
                        {pendingWrongCount} 题待清
                      </span>
                    )}
                  </div>
                  <span className="mt-1 text-caption leading-relaxed text-ink-3">
                    {opt.description}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* 2. 组题来源 + 篇数 + 子题型/话题筛选 */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-fine text-ink-3">组题来源</span>
            <Segmented
              size="sm"
              aria-label="组题来源"
              options={SOURCE_OPTIONS}
              value={source}
              onChange={onSourceChange}
              disabled={starting}
            />
          </div>

          {source !== 'manual' && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-fine text-ink-3">训练篇量</span>
              <Segmented
                size="sm"
                aria-label="训练篇量"
                options={UNIT_COUNT_OPTIONS}
                value={unitCount}
                onChange={onUnitCountChange}
                disabled={starting}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Select
              size="sm"
              aria-label="按子题型筛选"
              options={subTypeOptions}
              value={subTypeFilter}
              onChange={(e) => onSubTypeFilterChange(e.target.value as QuestionSubType | 'all')}
              disabled={starting}
              className="min-w-40"
            />
            <Select
              size="sm"
              aria-label="按话题筛选"
              options={topicOptions}
              value={topicFilter}
              onChange={(e) => onTopicFilterChange(e.target.value as TopicCode | 'all')}
              disabled={starting}
              className="min-w-36"
            />
          </div>
        </div>

        {/* 3. 按篇自选列表（仅 source === 'manual' 时展开） */}
        {source === 'manual' && (
          <div className="border-t border-line px-5 py-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  size="sm"
                  aria-label="篇章练习状态"
                  options={STATUS_OPTIONS}
                  value={statusFilter}
                  onChange={onStatusFilterChange}
                />
                <Select
                  size="sm"
                  aria-label="按年份筛选"
                  options={yearOptions}
                  value={yearFilter === 'all' ? 'all' : String(yearFilter)}
                  onChange={(e) =>
                    onYearFilterChange(e.target.value === 'all' ? 'all' : Number(e.target.value))
                  }
                  className="min-w-28"
                />
                <div className="relative min-w-44">
                  <Input
                    size="sm"
                    value={searchText}
                    onChange={(e) => onSearchTextChange(e.target.value)}
                    placeholder="搜索篇名 / 关键词…"
                    leftIcon={<SearchIcon size="xs" />}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 text-caption text-ink-3">
                <span className="tnum font-mono">
                  已选 <strong className="text-ink">{selectedUnitKeys.length}</strong> /{' '}
                  {MAX_MANUAL_UNITS} 篇
                </span>
                {selectedUnitKeys.length > 0 && (
                  <Button variant="ghost" size="xs" onClick={onClearSelectedUnitKeys}>
                    清空已选
                  </Button>
                )}
              </div>
            </div>

            {unitsError && (
              <InlineAlert
                tone="bad"
                action={
                  <Button
                    size="xs"
                    variant="ghost"
                    leftIcon={<RefreshIcon size="xs" />}
                    onClick={onRetryUnits}
                  >
                    重试
                  </Button>
                }
              >
                加载篇章列表失败：{unitsError}
              </InlineAlert>
            )}

            {unitsLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-fine text-ink-3">
                <Spinner size="sm" />
                <span>正在检索可选篇章…</span>
              </div>
            ) : units.length === 0 ? (
              <div className="rounded-ctl border border-dashed border-line py-8 text-center text-fine text-ink-3">
                当前筛选条件下暂无匹配篇章，可尝试放宽子题型、话题或年份筛选。
              </div>
            ) : (
              <div className="max-h-80 overflow-y-auto rounded-ctl border border-line">
                <ul>
                  {units.map((unit) => {
                    const checked = selectedKeySet.has(unit.unitKey)
                    const reachedMax = !checked && selectedUnitKeys.length >= MAX_MANUAL_UNITS
                    const accPct =
                      unit.lastAccuracy !== null ? Math.round(unit.lastAccuracy * 100) : null
                    const mm = String(unit.month).padStart(2, '0')

                    return (
                      <li
                        key={unit.unitKey}
                        className="border-b border-line last:border-b-0"
                      >
                        <button
                          type="button"
                          disabled={reachedMax || starting}
                          onClick={() => onToggleUnitKey(unit.unitKey)}
                          aria-pressed={checked}
                          className={cn(
                            'flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors',
                            checked
                              ? 'bg-accent-soft/65'
                              : reachedMax
                                ? 'cursor-not-allowed opacity-50'
                                : 'hover:bg-surface-sunken/80'
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              'flex h-4 w-4 shrink-0 items-center justify-center rounded-xs border transition-colors',
                              checked
                                ? 'border-accent bg-accent text-accent-ink'
                                : 'border-line-strong bg-surface'
                            )}
                          >
                            {checked && <CheckIcon size={11} />}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline gap-2">
                              <span className="tnum font-mono text-fine font-semibold text-ink">
                                {unit.year}.{mm} 第 {unit.setNo} 套 · 第 {unit.unitNo} 篇
                              </span>
                              <span className="tnum font-mono text-micro text-ink-3">
                                Q{unit.questionNos[0]}–Q{unit.questionNos[unit.questionNos.length - 1]} ({unit.questionCount} 题)
                              </span>
                              <span className="tnum font-mono text-micro text-ink-3">
                                {formatClockMs(unit.durationMs)}
                                {unit.avgWpm ? ` · ${unit.avgWpm} WPM` : ''}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-caption text-ink-2">
                              {unit.titleHint || '真题原声篇章'}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-2 font-mono text-micro tnum">
                            {unit.wrongPendingCount > 0 && (
                              <Badge tone="warn" className="text-[10px]">
                                错 {unit.wrongPendingCount}
                              </Badge>
                            )}
                            {accPct !== null ? (
                              <span
                                className={cn(
                                  'font-medium',
                                  accPct >= 80
                                    ? 'text-ok'
                                    : accPct < 65
                                      ? 'text-bad'
                                      : 'text-ink-2'
                                )}
                              >
                                {accPct}%
                              </span>
                            ) : (
                              <span className="text-ink-4">未练</span>
                            )}
                          </div>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
          </div>
        </Collapsible>
      </Surface>

      {/* 吸底开练栏 */}
      <Surface
        elevation="raised"
        padding="sm"
        className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-4 border-line-strong/60 px-5 py-3.5 shadow-md"
      >
        <div className="min-w-0 text-body text-ink-2">
          <span className="text-fine text-ink-3">已选配置：</span>
          <span className="font-semibold text-ink">{sectionTitle}</span>
          <span className="mx-1.5 text-ink-4">·</span>
          <span className="text-fine text-ink-2">{modeLabel}</span>
          <span className="mx-1.5 text-ink-4">·</span>
          <span className="tnum font-mono text-fine text-ink-2">{sourceLabel}</span>
          {effectiveUnitCount > 0 && (
            <span className="tnum ml-2 font-mono text-caption text-ink-3">
              （预计 {estMinutes} 分钟）
            </span>
          )}
        </div>

        <Button
          variant="primary"
          size="md"
          loading={starting}
          disabled={!canStart}
          leftIcon={<PlayIcon size="xs" />}
          onClick={onStart}
          title={
            source === 'manual' && selectedUnitKeys.length === 0
              ? '请先在上方勾选 1–3 篇真题'
              : mode === 'wrong_retry' && pendingWrongCount === 0
                ? '本专项暂无待清错题'
                : undefined
          }
        >
          {starting ? '正在装载篇章…' : '进入精听暗场开始训练'}
        </Button>
      </Surface>
    </div>
  )
}
