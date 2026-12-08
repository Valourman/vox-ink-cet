import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  ReadingDifficultyLevel,
  ReadingPaperSummary,
  ReadingScope
} from '@shared/types/domain'
import { getReadingDifficultyInfo } from '@shared/reading-difficulty'
import { call } from '../lib/ipc'
import { cn } from '../lib/cn'
import { runViewTransition } from '../lib/view-transition'
import { PageErrorState, PageHeader, PageLoadingState } from '../components/layout'
import {
  Badge,
  Button,
  EmptyState,
  Input,
  SearchIcon,
  Segmented,
  Select,
  Surface,
  type SegmentedOption,
  type SelectOption
} from '../components/ui'
import ReadingWorkspace, { type ReadingWorkspaceMode } from '../components/reading/ReadingWorkspace'

interface ReadingLibraryPageProps {
  onOpenSettings?: () => void
  onWorkspaceActiveChange?: (active: boolean) => void
  onMockLockedChange?: (locked: boolean) => void
  onGoWrongBook?: () => void
  initialPaperId?: number | null
  onConsumeInitialPaperId?: () => void
}

type LevelFilter = 'all' | 'CET6' | 'CET4'
type StatusFilter = 'all' | 'practiced' | 'unpracticed'
type DifficultyFilter = 'all' | ReadingDifficultyLevel
type ViewMode = 'papers' | 'passages'
type PassageSort = 'default' | 'easy-first' | 'hard-first'

const LEVEL_FILTERS: SegmentedOption<LevelFilter>[] = [
  { value: 'all', label: '全部级别' },
  { value: 'CET6', label: 'CET-6 六级' },
  { value: 'CET4', label: 'CET-4 四级' }
]

const STATUS_FILTERS: SegmentedOption<StatusFilter>[] = [
  { value: 'all', label: '全部状态' },
  { value: 'practiced', label: '已作答' },
  { value: 'unpracticed', label: '未作答' }
]

const VIEW_MODES: SegmentedOption<ViewMode>[] = [
  { value: 'papers', label: '套卷视图' },
  { value: 'passages', label: '精读分篇' }
]

const DIFFICULTY_FILTERS: SegmentedOption<DifficultyFilter>[] = [
  { value: 'all', label: '全部难度' },
  { value: 1, label: '基础' },
  { value: 2, label: '进阶' },
  { value: 3, label: '挑战' }
]

const PASSAGE_SORT_OPTIONS: SelectOption[] = [
  { value: 'default', label: '默认按年份' },
  { value: 'easy-first', label: '难度从易到难' },
  { value: 'hard-first', label: '难度从难到易' }
]

const DIFFICULTY_DOT_CLASS: Record<ReadingDifficultyLevel, string> = {
  1: 'bg-ok',
  2: 'bg-warn',
  3: 'bg-bad'
}

export default function ReadingLibraryPage({
  onOpenSettings,
  onWorkspaceActiveChange,
  onMockLockedChange,
  onGoWrongBook,
  initialPaperId = null,
  onConsumeInitialPaperId
}: ReadingLibraryPageProps): React.JSX.Element {
  const [papers, setPapers] = useState<ReadingPaperSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<ViewMode>('papers')
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyFilter>('all')
  const [passageSort, setPassageSort] = useState<PassageSort>('default')
  const [yearFilter, setYearFilter] = useState<'all' | number>('all')
  const [searchQuery, setSearchQuery] = useState('')

  const [activeSession, setActiveSession] = useState<{
    paperId: number
    scope: ReadingScope
    mode: ReadingWorkspaceMode
    attemptId?: number
    lastAttemptId?: number | null
  } | null>(null)
  const [submittedSessionKey, setSubmittedSessionKey] = useState<string | null>(null)

  const activeSessionKey = activeSession
    ? `${activeSession.paperId}-${activeSession.scope}-${activeSession.mode}-${activeSession.attemptId ?? 'new'}`
    : null

  const loadPapers = useCallback(async () => {
    setError(null)
    try {
      const list = await call(() => window.api.reading.listPapers())
      setPapers(list)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void loadPapers()
  }, [loadPapers])

  useEffect(() => {
    if (initialPaperId !== null && initialPaperId > 0) {
      setSubmittedSessionKey(null)
      setActiveSession({ paperId: initialPaperId, scope: 'full', mode: 'practice' })
      onConsumeInitialPaperId?.()
    }
  }, [initialPaperId, onConsumeInitialPaperId])

  useEffect(() => {
    onWorkspaceActiveChange?.(Boolean(activeSession))
    return () => onWorkspaceActiveChange?.(false)
  }, [activeSession, onWorkspaceActiveChange])

  const isMockLocked = Boolean(
    activeSession &&
    activeSession.mode === 'mock' &&
    activeSession.attemptId === undefined &&
    submittedSessionKey !== activeSessionKey
  )

  useEffect(() => {
    onMockLockedChange?.(isMockLocked)
    return () => onMockLockedChange?.(false)
  }, [isMockLocked, onMockLockedChange])

  const years = useMemo(() => {
    if (!papers) return []
    return Array.from(new Set(papers.map((p) => p.year))).sort((a, b) => b - a)
  }, [papers])

  const yearOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: '全部年份' },
      ...years.map((y) => ({ value: String(y), label: `${y} 年` }))
    ],
    [years]
  )

  const filtered = useMemo(() => {
    if (!papers) return null
    const q = searchQuery.trim().toLowerCase()
    return papers.filter((p) => {
      if (levelFilter !== 'all' && p.level !== levelFilter) return false
      if (statusFilter === 'practiced' && p.attemptCount === 0) return false
      if (statusFilter === 'unpracticed' && p.attemptCount > 0) return false
      if (yearFilter !== 'all' && p.year !== yearFilter) return false
      if (
        difficultyFilter !== 'all' &&
        !p.carefulDifficulties?.some((d) => d.difficulty === difficultyFilter)
      ) {
        return false
      }
      if (q && !p.title.toLowerCase().includes(q)) return false
      return true
    })
  }, [papers, levelFilter, statusFilter, yearFilter, difficultyFilter, searchQuery])

  const filteredPassages = useMemo(() => {
    if (!filtered) return null
    const items = filtered.flatMap((paper) =>
      (paper.carefulDifficulties ?? [])
        .filter((d) => difficultyFilter === 'all' || d.difficulty === difficultyFilter)
        .map((diff) => ({ paper, diff }))
    )
    if (passageSort === 'easy-first') {
      items.sort((a, b) => a.diff.difficultyScore - b.diff.difficultyScore)
    } else if (passageSort === 'hard-first') {
      items.sort((a, b) => b.diff.difficultyScore - a.diff.difficultyScore)
    }
    return items
  }, [filtered, difficultyFilter, passageSort])

  const handleSubmittedChange = useCallback(
    (submitted: boolean) => {
      setSubmittedSessionKey(submitted ? activeSessionKey : null)
    },
    [activeSessionKey]
  )

  const runWithFilterTransition = useCallback((applyUpdate: () => void) => {
    runViewTransition({
      kind: 'filter',
      update: applyUpdate
    })
  }, [])

  const resetAllFilters = useCallback(() => {
    runWithFilterTransition(() => {
      setLevelFilter('all')
      setStatusFilter('all')
      setDifficultyFilter('all')
      setPassageSort('default')
      setYearFilter('all')
      setSearchQuery('')
    })
  }, [runWithFilterTransition])

  if (activeSession && activeSessionKey) {
    return (
      <ReadingWorkspace
        key={activeSessionKey}
        paperId={activeSession.paperId}
        scope={activeSession.scope}
        mode={activeSession.mode}
        initialAttemptId={activeSession.attemptId}
        lastAttemptId={activeSession.lastAttemptId}
        onSubmittedChange={handleSubmittedChange}
        onOpenSettings={onOpenSettings}
        onGoWrongBook={onGoWrongBook}
        onBack={() => {
          runViewTransition({
            kind: 'pop',
            update: () => {
              setSubmittedSessionKey(null)
              setActiveSession(null)
            }
          })
          void loadPapers()
        }}
      />
    )
  }

  const startSession = (
    paperId: number,
    scope: ReadingScope,
    mode: ReadingWorkspaceMode,
    attemptId?: number,
    lastAttemptId?: number | null
  ): void => {
    runViewTransition({
      kind: 'push',
      update: () => {
        setSubmittedSessionKey(null)
        setActiveSession({ paperId, scope, mode, attemptId, lastAttemptId })
      }
    })
  }

  const hasActiveFilter =
    levelFilter !== 'all' ||
    statusFilter !== 'all' ||
    difficultyFilter !== 'all' ||
    yearFilter !== 'all' ||
    searchQuery.trim().length > 0

  if (error) {
    return (
      <div>
        <PageHeader eyebrow="03 · READING" title="阅读理解" />
        <PageErrorState
          title="加载阅读真题库失败"
          message={error}
          onRetry={() => void loadPapers()}
        />
      </div>
    )
  }

  if (!papers) {
    return (
      <div>
        <PageHeader eyebrow="03 · READING" title="阅读理解" />
        <PageLoadingState title="正在加载四六级阅读理解题库…" />
      </div>
    )
  }

  const cet4Total = papers.filter((p) => p.level === 'CET4').length
  const cet6Total = papers.filter((p) => p.level === 'CET6').length

  return (
    <div>
      <PageHeader
        eyebrow="03 · READING"
        title="阅读理解"
        description={`共 ${papers.length} 套完整真题（CET-4 ${cet4Total} 套 + CET-6 ${cet6Total} 套）· 支持 选词填空 / 长篇匹配 / 仔细阅读 桌面双栏精练与 248.5 分制模考`}
        aside={`${papers.length} 套`}
      />

      <div className="space-y-5">
        {/* 筛选条 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <Segmented
              aria-label="视图切换"
              options={VIEW_MODES}
              value={viewMode}
              onChange={(next) => runWithFilterTransition(() => setViewMode(next))}
            />
            <Segmented
              aria-label="级别筛选"
              options={LEVEL_FILTERS}
              value={levelFilter}
              onChange={(next) => runWithFilterTransition(() => setLevelFilter(next))}
            />
            <Segmented
              aria-label="作答状态筛选"
              options={STATUS_FILTERS}
              value={statusFilter}
              onChange={(next) => runWithFilterTransition(() => setStatusFilter(next))}
            />
            <Segmented
              aria-label="仔细阅读难度筛选"
              options={DIFFICULTY_FILTERS}
              value={difficultyFilter}
              onChange={(next) => runWithFilterTransition(() => setDifficultyFilter(next))}
            />
            <Select
              aria-label="年份筛选"
              size="sm"
              value={yearFilter === 'all' ? 'all' : String(yearFilter)}
              onChange={(e) => {
                const val = e.target.value
                runWithFilterTransition(() =>
                  setYearFilter(val === 'all' ? 'all' : Number(val))
                )
              }}
              options={yearOptions}
              containerClassName="w-28"
            />
            {viewMode === 'passages' && (
              <Select
                aria-label="分篇排序"
                size="sm"
                value={passageSort}
                onChange={(e) => {
                  const val = e.target.value as PassageSort
                  runWithFilterTransition(() => setPassageSort(val))
                }}
                options={PASSAGE_SORT_OPTIONS}
                containerClassName="w-36"
              />
            )}
            {hasActiveFilter && (
              <Button variant="ghost" size="sm" onClick={resetAllFilters} className="min-h-8">
                重置筛选
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <Input
              type="search"
              size="sm"
              aria-label="搜索阅读试卷"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索年份或试卷名…"
              leftIcon={<SearchIcon size="sm" />}
              containerClassName="w-56"
            />
            <span className="tnum font-mono text-fine text-ink-3">
              {viewMode === 'passages'
                ? filteredPassages
                  ? `${filteredPassages.length} 篇`
                  : ''
                : filtered
                  ? `${filtered.length} 套`
                  : ''}
            </span>
          </div>
        </div>

        {(viewMode === 'papers' && filtered && filtered.length === 0) ||
        (viewMode === 'passages' && filteredPassages && filteredPassages.length === 0) ? (
          <EmptyState
            title={viewMode === 'passages' ? '没有符合条件的仔细阅读篇章' : '没有符合条件的阅读套卷'}
            hint="尝试重置级别、难度、年份或关键词筛选条件。"
            action={
              <Button size="sm" variant="subtle" onClick={resetAllFilters}>
                重置筛选
              </Button>
            }
          />
        ) : viewMode === 'passages' ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {filteredPassages?.map(({ paper, diff }) => {
              const mm = String(paper.month).padStart(2, '0')
              const diffInfo = getReadingDifficultyInfo(diff.difficulty)
              const acc = paper.sectionAccuracy.find(
                (s) => s.code === diff.sectionCode && s.total > 0
              )
              return (
                <Surface
                  key={`${paper.id}-${diff.sectionCode}`}
                  elevation="raised"
                  padding="md"
                  className="flex flex-col justify-between gap-3 transition-colors hover:border-accent/60"
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="tnum font-display text-heading leading-none text-ink">
                          {paper.year}.{mm}
                        </span>
                        <Badge tone={paper.level === 'CET4' ? 'sectionA' : 'sectionB'}>
                          {paper.level === 'CET4' ? 'CET-4' : 'CET-6'}
                        </Badge>
                        <Badge tone="brand">
                          第 {paper.setNo} 套 · {diff.sectionCode}
                        </Badge>
                      </div>
                      {diffInfo && (
                        <Badge tone={diffInfo.tone} className="tnum">
                          {diffInfo.label} · {diff.difficultyScore}
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-micro text-ink-3">
                      <span className="tnum rounded-xs border border-line bg-surface-sunken px-2 py-0.5 font-mono text-ink-2">
                        {diff.wordCount} 词
                      </span>
                      {diff.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-xs border border-line bg-surface-sunken px-2 py-0.5"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                    <div className="text-caption text-ink-3">
                      {acc ? (
                        <span className="tnum font-mono text-ink-2">
                          历史正确率 {Math.round((acc.correct / acc.total) * 100)}% ({acc.correct}/
                          {acc.total})
                        </span>
                      ) : (
                        <span>尚未作答</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          startSession(
                            paper.id,
                            diff.sectionCode,
                            'analysis',
                            paper.lastAttemptId ?? undefined,
                            paper.lastAttemptId
                          )
                        }
                      >
                        二刷解析
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          startSession(
                            paper.id,
                            diff.sectionCode,
                            'readonly',
                            undefined,
                            paper.lastAttemptId
                          )
                        }
                      >
                        纯通读
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() =>
                          startSession(
                            paper.id,
                            diff.sectionCode,
                            'practice',
                            undefined,
                            paper.lastAttemptId
                          )
                        }
                      >
                        开始精练
                      </Button>
                    </div>
                  </div>
                </Surface>
              )
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {filtered?.map((paper) => {
              const mm = String(paper.month).padStart(2, '0')
              return (
                <Surface
                  key={paper.id}
                  elevation="raised"
                  padding="md"
                  className={cn(
                    'flex flex-col justify-between gap-3 transition-colors hover:border-accent/60'
                  )}
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="tnum font-display text-heading leading-none text-ink">
                          {paper.year}.{mm}
                        </span>
                        <Badge tone={paper.level === 'CET4' ? 'sectionA' : 'sectionB'}>
                          {paper.level === 'CET4' ? 'CET-4' : 'CET-6'}
                        </Badge>
                        <Badge tone="brand">第 {paper.setNo} 套</Badge>
                      </div>
                      {paper.lastScore !== null ? (
                        <Badge tone="ok" className="tnum">
                          最近 {paper.lastScore.toFixed(1)} / 248.5
                        </Badge>
                      ) : (
                        <Badge tone="neutral">未作答</Badge>
                      )}
                    </div>

                    <p className="text-fine text-ink-2">
                      30 题完整阅读（选词 26–35 · 匹配 36–45 · 仔细阅读 46–55）
                    </p>

                    {paper.attemptCount > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-micro text-ink-3">
                        {paper.sectionAccuracy
                          .filter((s) => s.total > 0)
                          .map((s) => (
                            <span
                              key={s.code}
                              className="tnum rounded-xs border border-line bg-surface-sunken px-2 py-0.5 font-mono"
                            >
                              {s.code}: {Math.round((s.correct / s.total) * 100)}%
                            </span>
                          ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 border-t border-line pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => startSession(paper.id, 'full', 'mock')}
                      >
                        整卷模考 (40m)
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          startSession(paper.id, 'full', 'practice', undefined, paper.lastAttemptId)
                        }
                      >
                        整卷精练
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          startSession(
                            paper.id,
                            'full',
                            'analysis',
                            paper.lastAttemptId ?? undefined,
                            paper.lastAttemptId
                          )
                        }
                      >
                        二刷解析
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          startSession(paper.id, 'full', 'readonly', undefined, paper.lastAttemptId)
                        }
                      >
                        纯通读
                      </Button>
                      {paper.lastAttemptId !== null && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            startSession(paper.id, 'full', 'practice', paper.lastAttemptId!)
                          }
                        >
                          查看复盘
                        </Button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-caption">
                      <span className="text-ink-3">分篇精练：</span>
                      {(
                        [
                          ['A', '选词 A'],
                          ['B', '匹配 B'],
                          ['C1', '精读 C1'],
                          ['C2', '精读 C2']
                        ] as const
                      ).map(([code, label]) => {
                        const carefulDiff =
                          code === 'C1' || code === 'C2'
                            ? paper.carefulDifficulties?.find((d) => d.sectionCode === code)
                            : undefined
                        const diffInfo = carefulDiff
                          ? getReadingDifficultyInfo(carefulDiff.difficulty)
                          : null
                        const isMatchedFilter =
                          difficultyFilter !== 'all' && carefulDiff?.difficulty === difficultyFilter
                        const titleText = carefulDiff
                          ? `${carefulDiff.difficultyScore}/100${carefulDiff.tags.length > 0 ? ` · ${carefulDiff.tags.join(' · ')}` : ''} · ${carefulDiff.wordCount} 词`
                          : undefined
                        return (
                          <Button
                            key={code}
                            size="xs"
                            variant="subtle"
                            title={titleText}
                            onClick={() =>
                              startSession(paper.id, code, 'practice', undefined, paper.lastAttemptId)
                            }
                            className={cn(
                              'border bg-surface-sunken hover:border-accent hover:text-accent',
                              isMatchedFilter
                                ? 'border-accent bg-accent-soft/55 font-medium text-accent'
                                : 'border-line text-ink-2'
                            )}
                          >
                            <span>{label}</span>
                            {carefulDiff && diffInfo && (
                              <span className="inline-flex items-center gap-1 text-micro opacity-85">
                                <span
                                  className={cn(
                                    'h-1.5 w-1.5 rounded-full',
                                    DIFFICULTY_DOT_CLASS[carefulDiff.difficulty]
                                  )}
                                  aria-hidden="true"
                                />
                                <span>{diffInfo.shortLabel}</span>
                              </span>
                            )}
                          </Button>
                        )
                      })}
                    </div>
                  </div>
                </Surface>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
