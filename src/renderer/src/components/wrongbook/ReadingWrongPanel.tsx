import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MasteredLevel, ReadingSectionCode } from '@shared/types/domain'
import {
  READING_WRONGBOOK_PRESET_TAGS,
  type ReadingWrongBookFilter,
  type ReadingWrongBookItem,
  type ReadingWrongSource
} from '@shared/types/wrongbook'
import { call, IpcError, toIpcError } from '../../lib/ipc'
import { cn } from '../../lib/cn'
import { runViewTransition } from '../../lib/view-transition'
import {
  Button,
  CheckIcon,
  ChevronRightIcon,
  Collapsible,
  EmptyState,
  InlineAlert,
  Select,
  Spinner,
  toast,
  type SelectOption
} from '../ui'
import ReadingAiPanel, { type ReadingAiTrigger } from '../reading/ReadingAiPanel'
import { Segmented, type SegmentedOption } from './Segmented'
import {
  ReadingWrongItemCard,
  type ReadingWrongPatchInput
} from './ReadingWrongItemCard'
import { ReadingReviewMode } from './ReadingReviewMode'

const MASTERED_OPTIONS: SegmentedOption<string>[] = [
  { label: '全部', value: 'all' },
  { label: '未掌握', value: '0' },
  { label: '模糊', value: '1' },
  { label: '已掌握', value: '2' }
]

const LEVEL_OPTIONS: SegmentedOption<string>[] = [
  { label: '全部', value: 'all' },
  { label: 'CET-4', value: 'CET4' },
  { label: 'CET-6', value: 'CET6' }
]

const SECTION_OPTIONS: SelectOption[] = [
  { label: '全部题型', value: 'all' },
  { label: 'Section A · 选词填空', value: 'A' },
  { label: 'Section B · 长篇匹配', value: 'B' },
  { label: 'Section C · 仔细阅读', value: 'C' }
]

const SOURCE_OPTIONS: SelectOption[] = [
  { label: '全部来源', value: 'all' },
  { label: '阅读练习', value: 'reading' },
  { label: '全真模考', value: 'mock' }
]

export interface ReadingWrongPanelProps {
  showAll: boolean
  strictClearMode?: boolean
  onGoReading: () => void
  onOpenSettings?: () => void
  onSummaryChange: () => void
  onReviewModeChange?: (active: boolean) => void
  startReviewSignal?: number
}

export function ReadingWrongPanel({
  showAll,
  strictClearMode = false,
  onGoReading,
  onOpenSettings,
  onSummaryChange,
  onReviewModeChange,
  startReviewSignal = 0
}: ReadingWrongPanelProps): React.JSX.Element {
  const [mastered, setMastered] = useState<string>('all')
  const [level, setLevel] = useState<string>('all')
  const [section, setSection] = useState<string>('all')
  const [year, setYear] = useState<string>('all')
  const [source, setSource] = useState<string>('all')
  const [tag, setTag] = useState<string | null>(null)

  const [items, setItems] = useState<ReadingWrongBookItem[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState<IpcError | null>(null)
  const [editError, setEditError] = useState<string | null>(null)

  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set())
  const [tagsOpen, setTagsOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())

  useEffect(() => {
    setExpandedIds(new Set())
  }, [showAll])
  const [batchUpdating, setBatchUpdating] = useState(false)
  const [reviewQs, setReviewQs] = useState<ReadingWrongBookItem[] | null>(null)
  const [aiTrigger, setAiTrigger] = useState<ReadingAiTrigger | null>(null)

  const itemsRef = useRef<ReadingWrongBookItem[]>([])
  const loadSeqRef = useRef(0)
  const aiSeqRef = useRef(0)
  const writeQueues = useRef(new Map<number, Promise<void>>())
  const lastSignalRef = useRef(startReviewSignal)

  const query = useMemo<ReadingWrongBookFilter>(
    () => ({
      limit: 200,
      ...(mastered !== 'all' ? { mastered: Number(mastered) as MasteredLevel } : {}),
      ...(level !== 'all' ? { level: level as 'CET4' | 'CET6' } : {}),
      ...(section !== 'all' ? { section: section as ReadingSectionCode | 'C' } : {}),
      ...(source !== 'all' ? { source: source as ReadingWrongSource } : {}),
      ...(tag ? { tag } : {})
    }),
    [mastered, level, section, source, tag]
  )
  const queryRef = useRef(query)
  queryRef.current = query

  const load = useCallback((q: ReadingWrongBookFilter) => {
    const seq = ++loadSeqRef.current
    setRefreshing(true)
    return call(() => window.api.wrongbook.listReading(q))
      .then((data) => {
        if (seq !== loadSeqRef.current) return
        itemsRef.current = data
        setItems(data)
        setLoadError(null)
      })
      .catch((e: unknown) => {
        if (seq === loadSeqRef.current) setLoadError(toIpcError(e))
      })
      .finally(() => {
        if (seq === loadSeqRef.current) {
          setLoading(false)
          setRefreshing(false)
        }
      })
  }, [])

  useEffect(() => {
    void load(query)
  }, [query, load])

  const persistItemUpdate = useCallback(
    (
      questionId: number,
      input: ReadingWrongPatchInput,
      opts: { refreshSummary?: boolean; reloadOnError?: boolean } = {}
    ): Promise<boolean> => {
      const { refreshSummary = true, reloadOnError = true } = opts
      const current = itemsRef.current.find((it) => it.questionId === questionId)
      if (!current) return Promise.resolve(false)

      const patch = typeof input === 'function' ? input(current) : input
      if (
        patch.mastered === undefined &&
        patch.note === undefined &&
        patch.tags === undefined &&
        !patch.incrementReview
      ) {
        return Promise.resolve(false)
      }

      const snapshot = current
      const next: ReadingWrongBookItem = {
        ...current,
        ...(patch.mastered !== undefined ? { mastered: patch.mastered } : {}),
        ...(patch.note !== undefined ? { note: patch.note } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        ...(patch.incrementReview ? { reviewCount: current.reviewCount + 1 } : {})
      }
      itemsRef.current = itemsRef.current.map((it) => (it.questionId === questionId ? next : it))
      setItems(itemsRef.current)

      const prev = writeQueues.current.get(questionId) ?? Promise.resolve()
      let succeeded = false
      const task = prev
        .catch(() => undefined)
        .then(() => call(() => window.api.wrongbook.updateReading(questionId, patch)))
        .then(() => {
          succeeded = true
          setEditError(null)
          if (refreshSummary && patch.mastered !== undefined) onSummaryChange()
        })
        .catch((e: unknown) => {
          setEditError(toIpcError(e).message)
          itemsRef.current = itemsRef.current.map((it) =>
            it.questionId === questionId ? snapshot : it
          )
          setItems(itemsRef.current)
          if (reloadOnError) {
            void load(queryRef.current)
          }
        })
        .finally(() => {
          if (writeQueues.current.get(questionId) === task) {
            writeQueues.current.delete(questionId)
          }
        })
      writeQueues.current.set(questionId, task)
      return task.then(() => succeeded)
    },
    [load, onSummaryChange]
  )

  const updateItem = useCallback(
    (questionId: number, input: ReadingWrongPatchInput): void => {
      void persistItemUpdate(questionId, input)
    },
    [persistItemUpdate]
  )

  const availableYears = useMemo(() => {
    const set = new Set<number>()
    for (const it of items) {
      if (it.year > 0) set.add(it.year)
    }
    return Array.from(set).sort((a, b) => b - a)
  }, [items])

  const yearOptions: SelectOption[] = useMemo(
    () => [
      { label: '全部年份', value: 'all' },
      ...availableYears.map((y) => ({ label: `${y} 年`, value: String(y) }))
    ],
    [availableYears]
  )

  const allTagChips = useMemo(() => {
    const extra: string[] = []
    for (const it of items) {
      for (const t of it.tags) {
        if (t) extra.push(t)
      }
    }
    return Array.from(new Set<string>([...READING_WRONGBOOK_PRESET_TAGS, ...extra]))
  }, [items])

  const filteredItems = useMemo(() => {
    if (year === 'all') return items
    const y = Number(year)
    return items.filter((it) => it.year === y)
  }, [items, year])

  // 响应页头「阅读错题快速重做」触发信号
  useEffect(() => {
    if (startReviewSignal !== lastSignalRef.current) {
      lastSignalRef.current = startReviewSignal
      if (filteredItems.length === 0) {
        toast.info('当前筛选下暂无可重做的阅读错题')
        return
      }
      runViewTransition({
        kind: 'push',
        update: () => {
          setReviewQs(filteredItems.slice())
          onReviewModeChange?.(true)
        }
      })
    }
  }, [startReviewSignal, filteredItems, onReviewModeChange])

  useEffect(() => {
    const visible = new Set(filteredItems.map((it) => it.questionId))
    setSelectedIds((prev) => {
      let changed = false
      const next = new Set<number>()
      for (const id of prev) {
        if (visible.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [filteredItems])

  const toggleExpand = useCallback((id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const toggleSelect = useCallback((id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const allSelected =
    filteredItems.length > 0 && filteredItems.every((it) => selectedIds.has(it.questionId))

  const toggleSelectAll = (): void => {
    if (allSelected) setSelectedIds(new Set())
    else setSelectedIds(new Set(filteredItems.map((it) => it.questionId)))
  }

  const handleBatchMastered = async (): Promise<void> => {
    if (selectedIds.size === 0 || batchUpdating) return
    const targetIds = Array.from(selectedIds)
    setBatchUpdating(true)
    try {
      const settled = await Promise.allSettled(
        targetIds.map((qId) =>
          persistItemUpdate(
            qId,
            { mastered: 2 },
            { refreshSummary: false, reloadOnError: false }
          )
        )
      )
      let okCount = 0
      let failCount = 0
      for (const r of settled) {
        if (r.status === 'fulfilled' && r.value) okCount += 1
        else failCount += 1
      }
      setSelectedIds(new Set())
      if (okCount > 0) {
        onSummaryChange()
      }
      if (failCount > 0) {
        void load(queryRef.current)
        if (okCount > 0) {
          toast.warn(`已将 ${okCount} 道阅读错题标为已掌握，另有 ${failCount} 道更新失败`)
        } else {
          toast.error('批量标记阅读错题失败，已恢复原状态')
        }
      } else if (okCount > 0) {
        toast.success(`已将 ${okCount} 道阅读错题标为已掌握`)
      }
    } finally {
      setBatchUpdating(false)
    }
  }

  const handleReviewSelected = (): void => {
    const picked = filteredItems.filter((it) => selectedIds.has(it.questionId))
    if (picked.length === 0) return
    runViewTransition({
      kind: 'push',
      update: () => {
        setReviewQs(picked)
        onReviewModeChange?.(true)
      }
    })
  }

  const openAiExplain = useCallback((item: ReadingWrongBookItem) => {
    setAiTrigger({
      seq: ++aiSeqRef.current,
      paperId: item.paperId,
      passageId: item.passageId,
      questionId: item.questionId,
      mode: item.passageType === 'banked_cloze' ? 'cloze_grammar' : 'question',
      title: `第 ${item.qNo} 题 · AI 阅读深度精讲`,
      selectedLabel: item.lastSelectedLabel
    })
  }, [])

  const resetFilters = (): void => {
    setMastered('all')
    setLevel('all')
    setSection('all')
    setYear('all')
    setSource('all')
    setTag(null)
  }

  const hasAnyFilter =
    mastered !== 'all' ||
    level !== 'all' ||
    section !== 'all' ||
    year !== 'all' ||
    source !== 'all' ||
    tag !== null

  if (reviewQs !== null) {
    return (
      <>
        <ReadingReviewMode
          questions={reviewQs}
          strictClearMode={strictClearMode}
          onExit={() => {
            runViewTransition({
              kind: 'pop',
              update: () => {
                setReviewQs(null)
                onReviewModeChange?.(false)
              }
            })
            void load(query)
            onSummaryChange()
          }}
          onUpdate={updateItem}
          onRequestAi={openAiExplain}
        />
        <ReadingAiPanel
          trigger={aiTrigger}
          onClose={() => setAiTrigger(null)}
          onOpenSettings={onOpenSettings}
        />
      </>
    )
  }

  return (
    <div className="space-y-5">
      {/* 筛选栏 */}
      <div className="sticky top-0 z-20 -mx-2 space-y-2.5 border-b border-line bg-canvas px-2 py-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2">
            <span className="text-caption text-ink-3">掌握度</span>
            <Segmented
              size="sm"
              aria-label="阅读错题掌握度筛选"
              options={MASTERED_OPTIONS}
              value={mastered}
              onChange={setMastered}
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-caption text-ink-3">级别</span>
            <Segmented
              size="sm"
              aria-label="阅读错题级别筛选"
              options={LEVEL_OPTIONS}
              value={level}
              onChange={setLevel}
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-caption text-ink-3">题型</span>
            <Select
              aria-label="阅读题型筛选"
              size="sm"
              value={section}
              options={SECTION_OPTIONS}
              onChange={(e) => setSection(e.target.value)}
              containerClassName="w-44"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-caption text-ink-3">年份</span>
            <Select
              aria-label="阅读年份筛选"
              size="sm"
              value={year}
              options={yearOptions}
              onChange={(e) => setYear(e.target.value)}
              containerClassName="w-30"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-caption text-ink-3">来源</span>
            <Select
              aria-label="阅读错题来源筛选"
              size="sm"
              value={source}
              options={SOURCE_OPTIONS}
              onChange={(e) => setSource(e.target.value)}
              containerClassName="w-30"
            />
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button
              size="xs"
              variant={tagsOpen || tag !== null ? 'subtle' : 'ghost'}
              aria-expanded={tagsOpen}
              onClick={() => setTagsOpen((v) => !v)}
            >
              <ChevronRightIcon
                size="xs"
                className={cn(
                  'transition-transform duration-150 motion-reduce:transition-none',
                  tagsOpen && 'rotate-90'
                )}
              />
              <span>{tag ? `标签：${tag}` : '错因标签'}</span>
            </Button>
            {tag && (
              <button
                type="button"
                onClick={() => setTag(null)}
                className="text-caption text-ink-3 hover:text-accent"
              >
                清除标签
              </button>
            )}
            {hasAnyFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-caption text-accent hover:underline"
              >
                重置筛选
              </button>
            )}
            <span className="tnum font-mono text-caption text-ink-3">
              {refreshing ? '筛选中…' : `命中 ${filteredItems.length} 条`}
            </span>
          </div>
        </div>

        <Collapsible open={tagsOpen}>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="mr-1 text-caption text-ink-3">错因标签</span>
            {allTagChips.map((t) => {
              const active = tag === t
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTag(active ? null : t)}
                  className={cn(
                    'inline-flex min-h-6 items-center rounded-pill border px-2.5 text-caption transition-colors',
                    active
                      ? 'border-accent/35 bg-accent-soft font-medium text-accent'
                      : 'border-line bg-surface text-ink-3 hover:border-line-strong hover:text-ink-2'
                  )}
                >
                  {t}
                </button>
              )
            })}
          </div>
        </Collapsible>
      </div>

      {loadError && (
        <InlineAlert
          tone="bad"
          action={
            <Button size="sm" variant="ghost" onClick={() => void load(query)}>
              重试
            </Button>
          }
        >
          加载阅读错题失败：{loadError.message}
        </InlineAlert>
      )}

      {editError && (
        <InlineAlert tone="bad" onDismiss={() => setEditError(null)}>
          操作失败：{editError}
        </InlineAlert>
      )}

      {loading && (
        <div className="flex items-center justify-center gap-2 py-12 text-fine text-ink-3">
          <Spinner size="sm" />
          <span>正在读取阅读错题…</span>
        </div>
      )}

      {!loading && !loadError && filteredItems.length === 0 && (
        <EmptyState
          compact={hasAnyFilter}
          title={hasAnyFilter ? '当前筛选条件下暂无阅读错题' : '还没有阅读错题记录'}
          hint={
            hasAnyFilter
              ? '可以放宽掌握度、级别、题型或来源筛选条件。'
              : '完成阅读专项练习或全真整卷模考后，做错的选词填空、长篇匹配与仔细阅读会自动归集到这里。'
          }
          action={
            hasAnyFilter ? (
              <Button variant="outline" onClick={resetFilters}>
                重置筛选条件
              </Button>
            ) : (
              <Button variant="primary" onClick={onGoReading}>
                去做阅读真题
              </Button>
            )
          }
        />
      )}

      {!loading && filteredItems.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-ctl border border-line bg-surface px-4 py-2.5">
            <div className="flex items-center gap-3">
              <label className="inline-flex min-h-6 cursor-pointer items-center gap-2 text-fine text-ink-2">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleSelectAll}
                  className="h-4 w-4 rounded-xs border-line-strong accent-accent"
                />
                <span>全选当前列表</span>
              </label>
              <span className="tnum font-mono text-caption text-ink-3">
                已选 {selectedIds.size} / {filteredItems.length} 题
              </span>
              {refreshing && <Spinner size="sm" />}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="xs"
                variant="outline"
                leftIcon={<CheckIcon size="xs" />}
                loading={batchUpdating}
                disabled={strictClearMode || selectedIds.size === 0 || batchUpdating}
                title={
                  strictClearMode
                    ? '严格模式：需在复习/重练中答对自动清零'
                    : '将所选阅读错题批量标为已掌握'
                }
                onClick={() => void handleBatchMastered()}
              >
                批量标为已掌握
              </Button>
              <Button
                size="xs"
                variant="subtle"
                disabled={selectedIds.size === 0}
                onClick={handleReviewSelected}
              >
                重练选中阅读题
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            {filteredItems.map((item) => {
              const defaultExpanded = showAll || item.mastered !== 2
              const expanded = expandedIds.has(item.questionId)
                ? !defaultExpanded
                : defaultExpanded
              return (
              <ReadingWrongItemCard
                key={item.questionId}
                item={item}
                expanded={expanded}
                collapsible
                selected={selectedIds.has(item.questionId)}
                strictClearMode={strictClearMode}
                onToggleSelect={() => toggleSelect(item.questionId)}
                onToggle={() => toggleExpand(item.questionId)}
                onUpdate={updateItem}
                onRequestAi={openAiExplain}
              />
              )
            })}
          </div>
        </>
      )}

      <ReadingAiPanel
        trigger={aiTrigger}
        onClose={() => setAiTrigger(null)}
        onOpenSettings={onOpenSettings}
      />
    </div>
  )
}
