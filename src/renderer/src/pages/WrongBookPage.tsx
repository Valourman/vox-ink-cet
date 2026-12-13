import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  DrillComposeResult,
  DrillFilter,
  ExamLevel,
  MasteredLevel,
  QuestionType,
  SectionCode,
  WrongBookQuery
} from '@shared/types/domain'
import type { SectionDrillMode } from '@shared/types/section-drill'
import type { ListeningWrongBookItem, WrongBookSummary } from '@shared/types/wrongbook'
import { call, IpcError, toIpcError } from '../lib/ipc'
import { swallow } from '@shared/swallow'
import { runViewTransition } from '../lib/view-transition'
import { PageErrorState, PageHeader, PageLoadingState } from '../components/layout'
import {
  ArrowRightIcon,
  Badge,
  BookOpenIcon,
  Button,
  CheckIcon,
  EmptyState,
  InlineAlert,
  PlayIcon,
  Spinner,
  Surface,
  Tabs,
  toast,
  type TabItem
} from '../components/ui'
import {
  DrillConfigModal,
  FilterBar,
  ReadingWrongPanel,
  ReviewMode,
  WrongItemCard,
  WtReviewPanel,
  deriveWrongItemMeta,
  extractYearFromTitle,
  type WrongBookPatchInput
} from '../components/wrongbook'
import { AnnotationNotesPanel } from '../components/wrongbook/AnnotationNotesPanel'
import DrillPage from './DrillPage'

type SubjectTab = 'listening' | 'reading' | 'wt' | 'notes'
export type WrongBookNavTarget = 'library' | 'reading' | 'writing-translation' | 'vocab'

interface WrongBookPageProps {
  onGoLibrary: () => void
  onNavigateTab?: (tab: WrongBookNavTarget) => void
  onOpenSettings?: () => void
  onOpenWtSet?: (setKey: string) => void
  onOpenSectionDrill?: (target: {
    level?: ExamLevel
    section?: SectionCode
    mode?: SectionDrillMode
  }) => void
  initialSubject?: SubjectTab
  onConsumeInitialSubject?: () => void
}

export default function WrongBookPage({
  onGoLibrary,
  onNavigateTab,
  onOpenSettings,
  onOpenWtSet,
  onOpenSectionDrill,
  initialSubject,
  onConsumeInitialSubject
}: WrongBookPageProps): React.JSX.Element {
  const [subjectTab, setSubjectTab] = useState<SubjectTab>(initialSubject ?? 'listening')
  const [summary, setSummary] = useState<WrongBookSummary | null>(null)
  const [readingReviewActive, setReadingReviewActive] = useState(false)
  const [readingReviewSignal, setReadingReviewSignal] = useState(0)

  const [mastered, setMastered] = useState<string>('all')
  const [section, setSection] = useState<string>('all')
  const [year, setYear] = useState<string>('all')
  const [questionType, setQuestionType] = useState<string>('all')
  const [tag, setTag] = useState<string | null>(null)

  const [items, setItems] = useState<ListeningWrongBookItem[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState<IpcError | null>(null)
  const [editError, setEditError] = useState<string | null>(null)

  const [showAll, setShowAll] = useState(false)
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set())
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [batchUpdating, setBatchUpdating] = useState(false)
  const [mode, setMode] = useState<'list' | 'review' | 'drill'>('list')
  const [reviewQs, setReviewQs] = useState<ListeningWrongBookItem[]>([])
  const [isDrillModalOpen, setIsDrillModalOpen] = useState(false)
  const [quickDrilling, setQuickDrilling] = useState(false)
  const [drillResult, setDrillResult] = useState<DrillComposeResult | null>(null)
  const [lastDrillFilter, setLastDrillFilter] = useState<DrillFilter | null>(null)
  const [allTags, setAllTags] = useState<string[]>([])
  const [strictClearMode, setStrictClearMode] = useState(false)
  const [togglingStrictMode, setTogglingStrictMode] = useState(false)

  /** items 的同步镜像：编辑要在「上一次乐观更新之后」的基础上算 patch，不能只靠 props */
  const itemsRef = useRef<ListeningWrongBookItem[]>([])
  /** 只接受最新一次 list 的响应，避免快速切筛选时旧请求后到覆盖新结果 */
  const loadSeqRef = useRef(0)
  const summarySeqRef = useRef(0)
  /** 同一题的写入串行化，防止后发先至让旧 patch 覆盖新 patch */
  const writeQueues = useRef(new Map<number, Promise<void>>())
  const initialTabResolvedRef = useRef(false)

  const goTarget = useCallback(
    (target: WrongBookNavTarget) => {
      if (onNavigateTab) {
        onNavigateTab(target)
      } else if (target === 'library') {
        onGoLibrary()
      }
    },
    [onNavigateTab, onGoLibrary]
  )

  const loadSummary = useCallback(() => {
    const seq = ++summarySeqRef.current
    return call(() => window.api.wrongbook.summary())
      .then((res) => {
        if (seq !== summarySeqRef.current) return
        setSummary(res)
        // 首次进入若听力无错题但阅读或写译有待复盘内容，自动落到有数据的科目
        if (!initialTabResolvedRef.current) {
          initialTabResolvedRef.current = true
          if (res.listening.total === 0) {
            if (res.reading.total > 0) setSubjectTab('reading')
            else if (res.writingTranslation.total > 0) setSubjectTab('wt')
          }
        }
      })
      .catch(() => {
        // 摘要仅用于顶栏徽标增强，失败静默降级不阻塞主列表
      })
  }, [])

  const initialSubjectRef = useRef(onConsumeInitialSubject)
  initialSubjectRef.current = onConsumeInitialSubject

  useEffect(() => {
    if (initialSubject) {
      initialTabResolvedRef.current = true
      setSubjectTab(initialSubject)
      initialSubjectRef.current?.()
    }
  }, [initialSubject])

  useEffect(() => {
    void loadSummary()
  }, [loadSummary])

  useEffect(() => {
    let cancelled = false
    void call(() => window.api.settings.get('wrongbook.strictClearMode'))
      .then((raw) => {
        if (!cancelled) setStrictClearMode(raw === 'true')
      })
      .catch(swallow('wrongbook.loadStrictClearMode'))
    return () => {
      cancelled = true
    }
  }, [])

  const handleToggleStrictClearMode = useCallback(async () => {
    if (togglingStrictMode) return
    const next = !strictClearMode
    setTogglingStrictMode(true)
    setStrictClearMode(next)
    try {
      await call(() => window.api.settings.set('wrongbook.strictClearMode', String(next)))
      toast.success(
        next
          ? '已开启严格清零模式：禁止列表手动标为已掌握，需复习或重练答对自动清零'
          : '已关闭严格清零模式：允许列表手动切换掌握状态'
      )
    } catch (e: unknown) {
      setStrictClearMode(!next)
      toast.error(`切换严格清零模式失败：${toIpcError(e).message}`)
    } finally {
      setTogglingStrictMode(false)
    }
  }, [strictClearMode, togglingStrictMode])

  const query = useMemo<WrongBookQuery>(
    () => ({
      limit: 200,
      ...(mastered !== 'all' ? { mastered: Number(mastered) as MasteredLevel } : {}),
      ...(section !== 'all' ? { section: section as SectionCode } : {}),
      ...(tag ? { tag } : {})
    }),
    [mastered, section, tag]
  )
  const queryRef = useRef(query)
  queryRef.current = query

  const load = useCallback((q: WrongBookQuery) => {
    const seq = ++loadSeqRef.current
    setRefreshing(true)
    return call(() => window.api.wrongbook.list(q))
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
        // 过期请求不能关掉 loading，否则新请求还在飞时界面会闪一下
        if (seq === loadSeqRef.current) {
          setLoading(false)
          setRefreshing(false)
        }
      })
  }, [])

  useEffect(() => {
    void load(query)
  }, [query, load])

  /**
   * 所有听力错题编辑的单一入口：函数式乐观更新 + 同题写入串行排队 + 失败快照回滚。
   */
  const persistItemUpdate = useCallback(
    (
      questionId: number,
      input: WrongBookPatchInput,
      opts: { refreshSummary?: boolean; reloadOnError?: boolean } = {}
    ): Promise<boolean> => {
      const { refreshSummary = true, reloadOnError = true } = opts
      const current = itemsRef.current.find((it) => it.questionId === questionId)
      if (!current) return Promise.resolve(false)

      const patch = typeof input === 'function' ? input(current) : input
      if (patch.mastered === undefined && patch.note === undefined && patch.tags === undefined) {
        return Promise.resolve(false)
      }
      const snapshot = current
      const next: ListeningWrongBookItem = {
        ...current,
        ...(patch.mastered !== undefined ? { mastered: patch.mastered } : {}),
        ...(patch.note !== undefined ? { note: patch.note } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {})
      }
      itemsRef.current = itemsRef.current.map((it) => (it.questionId === questionId ? next : it))
      setItems(itemsRef.current)

      const prev = writeQueues.current.get(questionId) ?? Promise.resolve()
      let succeeded = false
      const task = prev
        .catch(() => undefined)
        .then(() => call(() => window.api.wrongbook.update(questionId, patch)))
        .then(() => {
          succeeded = true
          setEditError(null)
          if (refreshSummary && patch.mastered !== undefined) void loadSummary()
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
    [load, loadSummary]
  )

  const updateItem = useCallback(
    (questionId: number, input: WrongBookPatchInput): void => {
      void persistItemUpdate(questionId, input)
    },
    [persistItemUpdate]
  )

  const toggleExpand = useCallback((id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const hasServerFilter = mastered !== 'all' || section !== 'all' || tag !== null

  useEffect(() => {
    if (!isDrillModalOpen || !hasServerFilter) return
    let cancelled = false
    call(() => window.api.wrongbook.list({ limit: 500 }))
      .then((data) => {
        if (cancelled) return
        const set = new Set<string>()
        for (const item of data) {
          for (const t of item.tags) {
            if (t) set.add(t)
          }
        }
        setAllTags(Array.from(set).sort())
      })
      .catch(() => {
        // 拉取全量标签失败时静默降级为当前列表标签
      })
    return () => {
      cancelled = true
    }
  }, [isDrillModalOpen, hasServerFilter])

  const availableTags = useMemo(() => {
    const set = new Set<string>()
    for (const item of items) {
      for (const t of item.tags) {
        if (t) set.add(t)
      }
    }
    return Array.from(set).sort()
  }, [items])

  const availableYears = useMemo(() => {
    const set = new Set<string>()
    for (const item of items) {
      const y = extractYearFromTitle(item.paperTitle)
      if (y) set.add(y)
    }
    return Array.from(set).sort((a, b) => Number(b) - Number(a))
  }, [items])

  const filteredItems = useMemo(() => {
    if (year === 'all' && questionType === 'all') return items
    return items.filter((item) => {
      const meta = deriveWrongItemMeta(item)
      if (year !== 'all' && meta.year !== year) return false
      if (questionType !== 'all' && meta.questionType !== questionType) return false
      return true
    })
  }, [items, year, questionType])

  // 列表过滤变化时剔除不再可见的选中项
  useEffect(() => {
    const visibleIds = new Set(filteredItems.map((it) => it.questionId))
    setSelectedIds((prev) => {
      let changed = false
      const next = new Set<number>()
      for (const id of prev) {
        if (visibleIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [filteredItems])

  const toggleSelect = useCallback((questionId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(questionId)) next.delete(questionId)
      else next.add(questionId)
      return next
    })
  }, [])

  const allSelected =
    filteredItems.length > 0 && filteredItems.every((it) => selectedIds.has(it.questionId))

  const toggleSelectAll = (): void => {
    if (allSelected) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(filteredItems.map((it) => it.questionId)))
    }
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
        void loadSummary()
      }
      if (failCount > 0) {
        void load(queryRef.current)
        if (okCount > 0) {
          toast.warn(`已将 ${okCount} 道错题标为已掌握，另有 ${failCount} 道更新失败`)
        } else {
          toast.error('批量标记错题失败，已恢复原状态')
        }
      } else if (okCount > 0) {
        toast.success(`已将 ${okCount} 道错题标为已掌握`)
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
        setMode('review')
      }
    })
  }

  const handleStartDrill = useCallback(async (filter: DrillFilter): Promise<boolean> => {
    const res = await call(() => window.api.drill.compose(filter))
    if (!res.items || res.items.length === 0) {
      return false
    }
    runViewTransition({
      kind: 'push',
      skipIfModalOpen: false,
      update: () => {
        setLastDrillFilter(filter)
        setDrillResult(res)
        setIsDrillModalOpen(false)
        setMode('drill')
      }
    })
    return true
  }, [])

  const handleQuickDrill = async (): Promise<void> => {
    setQuickDrilling(true)
    setEditError(null)
    try {
      const filter: DrillFilter = {
        count: 10,
        ...(section !== 'all' ? { sections: [section as SectionCode] } : {}),
        ...(questionType !== 'all' ? { types: [questionType as QuestionType] } : {}),
        ...(tag ? { tags: [tag] } : {}),
        ...(mastered !== 'all' ? { mastered: [Number(mastered) as MasteredLevel] } : {})
      }
      const ok = await handleStartDrill(filter)
      if (!ok) {
        toast.info('当前筛选条件下暂无可组卷的错题，请调整筛选或使用自定义组卷')
      }
    } catch (e: unknown) {
      setEditError(`一键组卷失败：${toIpcError(e).message}`)
    } finally {
      setQuickDrilling(false)
    }
  }

  const startReview = (): void => {
    const nextQs = filteredItems.slice()
    runViewTransition({
      kind: 'push',
      update: () => {
        setReviewQs(nextQs)
        setMode('review')
      }
    })
  }

  const resetAllFilters = (): void => {
    setMastered('all')
    setSection('all')
    setYear('all')
    setQuestionType('all')
    setTag(null)
  }

  const subjectTabItems = useMemo<TabItem<SubjectTab>[]>(
    () => [
      {
        value: 'listening',
        label: summary
          ? summary.listening.pending > 0
            ? `听力错题 (${summary.listening.pending}/${summary.listening.total})`
            : `听力错题 (${summary.listening.total})`
          : '听力错题'
      },
      {
        value: 'reading',
        label: summary
          ? summary.reading.pending > 0
            ? `阅读错题 (${summary.reading.pending}/${summary.reading.total})`
            : `阅读错题 (${summary.reading.total})`
          : '阅读错题'
      },
      {
        value: 'wt',
        label: summary
          ? summary.writingTranslation.pending > 0
            ? `写作翻译复盘 (${summary.writingTranslation.pending}/${summary.writingTranslation.total})`
            : `写作翻译复盘 (${summary.writingTranslation.total})`
          : '写作翻译复盘'
      },
      {
        value: 'notes',
        label: '批注笔记'
      }
    ],
    [summary]
  )

  if (mode === 'drill' && drillResult) {
    return (
      <DrillPage
        key={drillResult.sessionId}
        initialDrill={drillResult}
        onOpenSettings={onOpenSettings}
        onExit={() => {
          runViewTransition({
            kind: 'pop',
            update: () => {
              setMode('list')
              setDrillResult(null)
            }
          })
          void load(query)
          void loadSummary()
        }}
        onRestart={() => {
          if (!lastDrillFilter) {
            setMode('list')
            setDrillResult(null)
            setIsDrillModalOpen(true)
            void load(query)
            return
          }
          void handleStartDrill(lastDrillFilter)
            .then((ok) => {
              if (!ok) {
                setMode('list')
                setDrillResult(null)
                setEditError('当前筛选条件下暂无可练的错题，请重新调整组卷条件。')
                setIsDrillModalOpen(true)
                void load(query)
              }
            })
            .catch((e: unknown) => {
              setMode('list')
              setDrillResult(null)
              setEditError(`重新组卷失败：${toIpcError(e).message}`)
              void load(query)
            })
        }}
      />
    )
  }

  if (mode === 'review') {
    return (
      <ReviewMode
        questions={reviewQs}
        strictClearMode={strictClearMode}
        onExit={() => {
          runViewTransition({
            kind: 'pop',
            update: () => setMode('list')
          })
          void load(query)
          void loadSummary()
        }}
        onUpdate={updateItem}
        onOpenSettings={onOpenSettings}
      />
    )
  }

  if (loading && subjectTab === 'listening') {
    return <PageLoadingState title="正在读取全科错题本…" />
  }

  const hasClientFilter = year !== 'all' || questionType !== 'all'
  const hasAnyFilter = hasServerFilter || hasClientFilter
  const vocabDue = summary?.vocabDueCount ?? 0
  const vocabWeak = summary?.vocabWeakCount ?? 0

  return (
    <div>
      {!readingReviewActive && (
        <PageHeader
          eyebrow="07 · WRONG BOOK"
          title="全科错题本"
          description="听力原音复听与自适应重练 · 阅读定位重做与真题精解 · 写译低分与范文对照复盘"
          actions={
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {subjectTab !== 'notes' && (
                <>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={strictClearMode}
                    disabled={togglingStrictMode}
                    onClick={() => void handleToggleStrictClearMode()}
                    title="开启后禁止列表手动标为已掌握，必须复习或重练答对自动清零"
                    className={`inline-flex h-8 items-center gap-2 rounded-ctl border px-2.5 text-caption font-medium transition-colors ${
                      strictClearMode
                        ? 'border-accent/50 bg-accent-soft text-accent'
                        : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink'
                    }`}
                  >
                    <span
                      className={`inline-flex h-4 w-7 shrink-0 items-center rounded-pill p-0.5 transition-colors ${
                        strictClearMode ? 'bg-accent' : 'bg-line-strong'
                      }`}
                    >
                      <span
                        className={`h-3 w-3 rounded-full bg-surface transition-transform ${
                          strictClearMode ? 'translate-x-3' : 'translate-x-0'
                        }`}
                      />
                    </span>
                    <span>严格清零</span>
                    <span className="hidden text-micro opacity-80 xl:inline">
                      {strictClearMode ? '· 仅答对清零' : '· 可手动标记'}
                    </span>
                  </button>
                  <Button
                    variant={showAll ? 'outline' : 'ghost'}
                    size="sm"
                    aria-pressed={showAll}
                    onClick={() => {
                      setShowAll((v) => !v)
                      setExpandedIds(new Set())
                    }}
                  >
                    {showAll ? '收起已掌握' : '展开全部'}
                  </Button>
                </>
              )}

              {subjectTab === 'listening' && (
                <>
                  <Button
                    variant="subtle"
                    size="sm"
                    onClick={() => {
                      const target = {
                        ...(section !== 'all' ? { section: section as SectionCode } : {}),
                        mode: 'wrong_retry' as const
                      }
                      if (onOpenSectionDrill) {
                        onOpenSectionDrill(target)
                      } else {
                        window.dispatchEvent(
                          new CustomEvent('cet6:open-section-drill', { detail: target })
                        )
                      }
                    }}
                    disabled={(summary?.listening.total ?? items.length) === 0}
                    title="带着当前 Section 进入听力专项中心，按完整篇章重练错题"
                  >
                    整篇专项重练
                  </Button>
                  <Button
                    variant="subtle"
                    size="sm"
                    onClick={() => setIsDrillModalOpen(true)}
                    disabled={(summary?.listening.total ?? items.length) === 0}
                  >
                    自适应组卷
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<PlayIcon size="xs" />}
                    onClick={() => void handleQuickDrill()}
                    loading={quickDrilling}
                    disabled={filteredItems.length === 0}
                  >
                    一键组卷重练
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={startReview}
                    disabled={filteredItems.length === 0}
                  >
                    快速复习
                  </Button>
                </>
              )}

              {subjectTab === 'reading' && (
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<PlayIcon size="xs" />}
                  onClick={() => setReadingReviewSignal((n) => n + 1)}
                  disabled={(summary?.reading.total ?? 0) === 0}
                >
                  阅读错题快速重做
                </Button>
              )}
            </div>
          }
        />
      )}

      {/* 顶部全科概览条 + 科目分栏导航（阅读重做态隐藏以保持沉浸） */}
      {!readingReviewActive && (
        <div className="mb-4 space-y-3">
          {summary && (
            <Surface
              elevation="flat"
              padding="none"
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
            >
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-caption">
                <button
                  type="button"
                  onClick={() => setSubjectTab('listening')}
                  className="inline-flex items-center gap-1.5 text-ink-2 transition-colors hover:text-accent"
                >
                  <span className="text-ink-3">听力待掌握</span>
                  <span className="tnum font-mono text-fine font-semibold text-ink">
                    {summary.listening.pending}
                  </span>
                  <span className="tnum font-mono text-ink-3">/ {summary.listening.total}</span>
                </button>
                <div className="h-3.5 w-px bg-line" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setSubjectTab('reading')}
                  className="inline-flex items-center gap-1.5 text-ink-2 transition-colors hover:text-accent"
                >
                  <span className="text-ink-3">阅读待掌握</span>
                  <span className="tnum font-mono text-fine font-semibold text-ink">
                    {summary.reading.pending}
                  </span>
                  <span className="tnum font-mono text-ink-3">/ {summary.reading.total}</span>
                </button>
                <div className="h-3.5 w-px bg-line" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setSubjectTab('wt')}
                  className="inline-flex items-center gap-1.5 text-ink-2 transition-colors hover:text-accent"
                >
                  <span className="text-ink-3">写译待复盘</span>
                  <span className="tnum font-mono text-fine font-semibold text-ink">
                    {summary.writingTranslation.pending}
                  </span>
                  {summary.writingTranslation.lowScore > 0 && (
                    <Badge tone="warn" className="tnum font-mono">
                      低分 {summary.writingTranslation.lowScore}
                    </Badge>
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => goTarget('vocab')}
                className="inline-flex min-h-7 items-center gap-1.5 rounded-pill border border-line-strong bg-surface-sunken px-3 py-1 text-caption font-medium text-ink-2 transition-colors hover:border-accent/50 hover:text-accent"
              >
                <BookOpenIcon size="xs" className="text-accent" />
                <span>
                  {vocabDue > 0
                    ? `词汇待复习 (${vocabDue})`
                    : vocabWeak > 0
                      ? `易忘词汇 (${vocabWeak})`
                      : '词汇中心复习'}
                </span>
                <ArrowRightIcon size="xs" />
              </button>
            </Surface>
          )}

          <Tabs<SubjectTab>
            aria-label="全科错题本科目切换"
            items={subjectTabItems}
            value={subjectTab}
            onChange={(next) => {
              setSubjectTab(next)
              setReadingReviewActive(false)
            }}
          />
        </div>
      )}

      {/* 科目 1：听力错题（100% 兼容原有全功能 + 原音复听/上次误选/解析补强） */}
      {subjectTab === 'listening' && (
        <div className="space-y-5">
          <div className="sticky top-0 z-20 -mx-2 border-b border-line bg-canvas px-2 py-2">
            <FilterBar
              mastered={mastered}
              section={section}
              year={year}
              questionType={questionType}
              tag={tag}
              availableYears={availableYears}
              availableTags={availableTags}
              filteredCount={filteredItems.length}
              totalCount={items.length}
              refreshing={refreshing}
              onMastered={setMastered}
              onSection={setSection}
              onYear={setYear}
              onQuestionType={setQuestionType}
              onTag={setTag}
              onReset={resetAllFilters}
            />
          </div>

          {loadError && items.length === 0 && (
            <PageErrorState
              title="听力错题加载失败"
              message={loadError.message}
              onRetry={() => void load(query)}
            />
          )}

          {loadError && items.length > 0 && (
            <InlineAlert
              tone="bad"
              action={
                <Button size="sm" variant="ghost" onClick={() => void load(query)}>
                  重试
                </Button>
              }
            >
              加载失败：{loadError.message}
            </InlineAlert>
          )}

          {editError && (
            <InlineAlert tone="bad" onDismiss={() => setEditError(null)}>
              操作失败：{editError}
            </InlineAlert>
          )}

          {!loadError && filteredItems.length === 0 && (
            <EmptyState
              compact={hasAnyFilter}
              title={hasAnyFilter ? '当前筛选条件下暂无听力错题' : '听力错题本还是空的'}
              hint={
                hasAnyFilter
                  ? '可以放宽掌握度、Section、年份、题型或标签筛选条件以查看全部错题。'
                  : '去做一套听力真题或全真整卷模考，答错的题目会自动收进这里，支持原音复听与自适应重练。'
              }
              action={
                hasAnyFilter ? (
                  <Button variant="outline" onClick={resetAllFilters}>
                    重置筛选条件
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => goTarget('library')}>
                    去做一套听力题
                  </Button>
                )
              }
            />
          )}

          {filteredItems.length > 0 && (
            <>
              {/* 轻量批量操作栏 */}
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
                        : '将所选错题批量标为已掌握'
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
                    重练选中题目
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
                  <WrongItemCard
                    key={item.questionId}
                    item={item}
                    expanded={expanded}
                    collapsible
                    selected={selectedIds.has(item.questionId)}
                    strictClearMode={strictClearMode}
                    onToggleSelect={() => toggleSelect(item.questionId)}
                    onToggle={() => toggleExpand(item.questionId)}
                    onUpdate={updateItem}
                    onOpenSettings={onOpenSettings}
                  />
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* 科目 2：阅读错题 */}
      {subjectTab === 'reading' && (
        <ReadingWrongPanel
          showAll={showAll}
          strictClearMode={strictClearMode}
          onGoReading={() => goTarget('reading')}
          onOpenSettings={onOpenSettings}
          onSummaryChange={() => void loadSummary()}
          onReviewModeChange={setReadingReviewActive}
          startReviewSignal={readingReviewSignal}
        />
      )}

      {/* 科目 3：写作翻译复盘 */}
      {subjectTab === 'wt' && (
        <WtReviewPanel
          showAll={showAll}
          onGoWt={() => goTarget('writing-translation')}
          onOpenWtSet={onOpenWtSet}
          onSummaryChange={() => void loadSummary()}
        />
      )}

      {/* 科目 4：文本高亮与批注笔记中心 */}
      {subjectTab === 'notes' && <AnnotationNotesPanel onOpenSettings={onOpenSettings} />}

      <DrillConfigModal
        isOpen={isDrillModalOpen}
        onClose={() => setIsDrillModalOpen(false)}
        availableTags={hasServerFilter && allTags.length > 0 ? allTags : availableTags}
        onStartDrill={handleStartDrill}
      />
    </div>
  )
}
