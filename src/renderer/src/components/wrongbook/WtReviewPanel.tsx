import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MasteredLevel, WtTaskType } from '@shared/types/domain'
import {
  WT_REVIEW_PRESET_TAGS,
  type WtReviewFilter,
  type WtReviewItem
} from '@shared/types/wrongbook'
import { call, IpcError, toIpcError } from '../../lib/ipc'
import { cn } from '../../lib/cn'
import {
  Button,
  ChevronRightIcon,
  Collapsible,
  EmptyState,
  InlineAlert,
  Select,
  Spinner,
  type SelectOption
} from '../ui'
import { Segmented, type SegmentedOption } from './Segmented'
import { WtReviewCard, type WtReviewPatchInput } from './WtReviewCard'

const TASK_OPTIONS: SegmentedOption<string>[] = [
  { label: '全部', value: 'all' },
  { label: '写作', value: 'writing' },
  { label: '翻译', value: 'translation' }
]

const LEVEL_OPTIONS: SegmentedOption<string>[] = [
  { label: '全部', value: 'all' },
  { label: 'CET-4', value: 'CET4' },
  { label: 'CET-6', value: 'CET6' }
]

const STATUS_OPTIONS: SegmentedOption<string>[] = [
  { label: '全部', value: 'all' },
  { label: '待复盘', value: '0' },
  { label: '复盘中', value: '1' },
  { label: '已复盘', value: '2' }
]

const SCORE_OPTIONS: SelectOption[] = [
  { label: '全部分数', value: 'all' },
  { label: '薄弱低分（< 74.6）', value: 'low' },
  { label: '已评分 / 已批改', value: 'graded' }
]

export interface WtReviewPanelProps {
  showAll: boolean
  onGoWt: () => void
  onOpenWtSet?: (setKey: string) => void
  onSummaryChange: () => void
}

export function WtReviewPanel({
  showAll,
  onGoWt,
  onOpenWtSet,
  onSummaryChange
}: WtReviewPanelProps): React.JSX.Element {
  const [taskType, setTaskType] = useState<string>('all')
  const [level, setLevel] = useState<string>('all')
  const [status, setStatus] = useState<string>('all')
  const [scoreFilter, setScoreFilter] = useState<string>('all')
  const [tag, setTag] = useState<string | null>(null)

  const [items, setItems] = useState<WtReviewItem[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState<IpcError | null>(null)
  const [editError, setEditError] = useState<string | null>(null)
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set())
  const [tagsOpen, setTagsOpen] = useState(false)

  useEffect(() => {
    setExpandedIds(new Set())
  }, [showAll])

  const itemsRef = useRef<WtReviewItem[]>([])
  const loadSeqRef = useRef(0)
  const writeQueues = useRef(new Map<number, Promise<void>>())

  const query = useMemo<WtReviewFilter>(
    () => ({
      limit: 200,
      ...(taskType !== 'all' ? { taskType: taskType as WtTaskType } : {}),
      ...(level !== 'all' ? { level: level as 'CET4' | 'CET6' } : {}),
      ...(status !== 'all' ? { status: Number(status) as MasteredLevel } : {}),
      ...(scoreFilter === 'low' ? { onlyLowScore: true } : {}),
      ...(scoreFilter === 'graded' ? { onlyGraded: true } : {}),
      ...(tag ? { tag } : {})
    }),
    [taskType, level, status, scoreFilter, tag]
  )
  const queryRef = useRef(query)
  queryRef.current = query

  const load = useCallback((q: WtReviewFilter) => {
    const seq = ++loadSeqRef.current
    setRefreshing(true)
    return call(() => window.api.wrongbook.listWtReviews(q))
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

  const updateItem = useCallback(
    (submissionId: number, input: WtReviewPatchInput): void => {
      const current = itemsRef.current.find((it) => it.submissionId === submissionId)
      if (!current) return

      const patch = typeof input === 'function' ? input(current) : input
      if (patch.status === undefined && patch.note === undefined && patch.tags === undefined) {
        return
      }

      const snapshot = current
      const next: WtReviewItem = {
        ...current,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.note !== undefined ? { note: patch.note } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {})
      }
      itemsRef.current = itemsRef.current.map((it) =>
        it.submissionId === submissionId ? next : it
      )
      setItems(itemsRef.current)

      const prev = writeQueues.current.get(submissionId) ?? Promise.resolve()
      const task = prev
        .catch(() => undefined)
        .then(() => call(() => window.api.wrongbook.updateWtReview(submissionId, patch)))
        .then(() => {
          setEditError(null)
          if (patch.status !== undefined) onSummaryChange()
        })
        .catch((e: unknown) => {
          setEditError(toIpcError(e).message)
          itemsRef.current = itemsRef.current.map((it) =>
            it.submissionId === submissionId ? snapshot : it
          )
          setItems(itemsRef.current)
          void load(queryRef.current)
        })
        .finally(() => {
          if (writeQueues.current.get(submissionId) === task) {
            writeQueues.current.delete(submissionId)
          }
        })
      writeQueues.current.set(submissionId, task)
    },
    [load, onSummaryChange]
  )

  const toggleExpand = useCallback((id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const allTagChips = useMemo(() => {
    const extra: string[] = []
    for (const it of items) {
      for (const t of it.tags) {
        if (t) extra.push(t)
      }
    }
    return Array.from(new Set<string>([...WT_REVIEW_PRESET_TAGS, ...extra]))
  }, [items])

  const resetFilters = (): void => {
    setTaskType('all')
    setLevel('all')
    setStatus('all')
    setScoreFilter('all')
    setTag(null)
  }

  const hasAnyFilter =
    taskType !== 'all' ||
    level !== 'all' ||
    status !== 'all' ||
    scoreFilter !== 'all' ||
    tag !== null

  return (
    <div className="space-y-5">
      {/* 筛选栏 */}
      <div className="sticky top-0 z-20 -mx-2 space-y-2.5 border-b border-line bg-canvas px-2 py-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2">
            <span className="text-caption text-ink-3">题型</span>
            <Segmented
              size="sm"
              aria-label="写译题型筛选"
              options={TASK_OPTIONS}
              value={taskType}
              onChange={setTaskType}
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-caption text-ink-3">级别</span>
            <Segmented
              size="sm"
              aria-label="写译级别筛选"
              options={LEVEL_OPTIONS}
              value={level}
              onChange={setLevel}
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-caption text-ink-3">复盘状态</span>
            <Segmented
              size="sm"
              aria-label="写译复盘状态筛选"
              options={STATUS_OPTIONS}
              value={status}
              onChange={setStatus}
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-caption text-ink-3">分数</span>
            <Select
              aria-label="写译分数筛选"
              size="sm"
              value={scoreFilter}
              options={SCORE_OPTIONS}
              onChange={(e) => setScoreFilter(e.target.value)}
              containerClassName="w-40"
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
              <span>{tag ? `标签：${tag}` : '短板标签'}</span>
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
              {refreshing ? '筛选中…' : `命中 ${items.length} 条`}
            </span>
          </div>
        </div>

        <Collapsible open={tagsOpen}>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="mr-1 text-caption text-ink-3">短板标签</span>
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
          加载写译复盘记录失败：{loadError.message}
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
          <span>正在读取写作与翻译作答记录…</span>
        </div>
      )}

      {!loading && !loadError && items.length === 0 && (
        <EmptyState
          compact={hasAnyFilter}
          title={hasAnyFilter ? '当前筛选条件下暂无写译记录' : '还没有写作与翻译作答记录'}
          hint={
            hasAnyFilter
              ? '可切换分数或复盘状态筛选条件查看其他已练篇目。'
              : '完成写作翻译练习或全真整卷模考后，你的习作原稿、AI 批改诊断与官方范文会自动汇总到这里方便对比复盘。'
          }
          action={
            hasAnyFilter ? (
              <Button variant="outline" onClick={resetFilters}>
                重置筛选条件
              </Button>
            ) : (
              <Button variant="primary" onClick={onGoWt}>
                去练写作与翻译
              </Button>
            )
          }
        />
      )}

      {!loading && items.length > 0 && (
        <div className="space-y-3">
          {items.map((item) => {
            const defaultExpanded = showAll || item.status !== 2
            const expanded = expandedIds.has(item.submissionId)
              ? !defaultExpanded
              : defaultExpanded
            return (
            <WtReviewCard
              key={item.submissionId}
              item={item}
              expanded={expanded}
              collapsible
              onToggle={() => toggleExpand(item.submissionId)}
              onUpdate={updateItem}
              onGoWt={onGoWt}
              onOpenWtSet={onOpenWtSet}
            />
            )
          })}
        </div>
      )}
    </div>
  )
}
