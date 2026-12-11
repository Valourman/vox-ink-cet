import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type {
  VocabAddInput,
  WordLookupHistoryItem,
  WordLookupHistoryQuery
} from '@shared/types/domain'
import { call } from '../../lib/ipc'
import { cn } from '../../lib/cn'
import { PageErrorState, PageLoadingState } from '../layout'
import {
  Badge,
  Button,
  CheckCircleIcon,
  CollapsibleSection,
  Dialog,
  EmptyState,
  EyeIcon,
  EyeOffIcon,
  IconButton,
  Input,
  PlusIcon,
  SearchIcon,
  Segmented,
  SparklesIcon,
  Surface,
  Switch,
  TrashIcon,
  toast,
  type SegmentedOption
} from '../ui'
import { USPronounceButton } from './PronounceControls'

type LookupSort = NonNullable<WordLookupHistoryQuery['sort']>

interface LookupHistoryPanelProps {
  onAddedToPersonal?: () => void
  onCountChange?: (count: number) => void
  onGoLibrary?: () => void
}

const SORT_OPTIONS: SegmentedOption<LookupSort>[] = [
  { label: '查得最多', value: 'freq_desc' },
  { label: '最近查看', value: 'recent' },
  { label: '最早遇到', value: 'oldest' },
  { label: 'A–Z', value: 'alpha' }
]

const HIGH_FREQ_THRESHOLD = 3

function formatLookedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  if (sameDay) return `今天 ${hh}:${mm}`
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  if (date.getFullYear() === now.getFullYear()) return `${month}-${day} ${hh}:${mm}`
  return `${date.getFullYear()}-${month}-${day}`
}

function toVocabAddInput(item: WordLookupHistoryItem): VocabAddInput {
  return {
    word: item.word,
    definition: item.definition || '暂无释义',
    phonetic: item.phonetic,
    sourceQuestionId: item.lastSourceId,
    sourceContext: item.lastContextEn,
    sourceContextZh: item.lastContextZh
  }
}

export default function LookupHistoryPanel({
  onAddedToPersonal,
  onCountChange,
  onGoLibrary
}: LookupHistoryPanelProps): React.JSX.Element {
  const [sort, setSort] = useState<LookupSort>('freq_desc')
  const [onlyNotSaved, setOnlyNotSaved] = useState(false)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [maskDef, setMaskDef] = useState(false)
  const [revealedWords, setRevealedWords] = useState<Set<string>>(() => new Set())

  const [items, setItems] = useState<WordLookupHistoryItem[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [addingWords, setAddingWords] = useState<Set<string>>(() => new Set())
  const [deletingWords, setDeletingWords] = useState<Set<string>>(() => new Set())
  const [batchAdding, setBatchAdding] = useState(false)
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const [clearingAll, setClearingAll] = useState(false)

  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 200)
    return () => window.clearTimeout(timer)
  }, [search])

  const loadHistory = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const list = await call(() =>
        window.api.vocab.lookupHistory({
          sort,
          onlyNotSaved,
          search: debouncedSearch.trim() || undefined
        })
      )
      if (!mountedRef.current || seq !== loadSeqRef.current) return
      setItems(list)
      onCountChange?.(list.length)
    } catch (err) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [sort, onlyNotSaved, debouncedSearch, onCountChange])

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  const highFreqUnsaved = useMemo(
    () =>
      (items ?? []).filter(
        (item) => !item.inPersonalVocab && item.lookupCount >= HIGH_FREQ_THRESHOLD
      ),
    [items]
  )

  const toggleRevealWord = (wordLower: string): void => {
    setRevealedWords((prev) => {
      const next = new Set(prev)
      if (next.has(wordLower)) {
        next.delete(wordLower)
      } else {
        next.add(wordLower)
      }
      return next
    })
  }

  const handleToggleMaskDef = (checked: boolean): void => {
    setMaskDef(checked)
    setRevealedWords(new Set())
  }

  const handleAddSingle = async (item: WordLookupHistoryItem): Promise<void> => {
    setAddingWords((prev) => new Set(prev).add(item.wordLower))
    try {
      await call(() => window.api.vocab.add(toVocabAddInput(item)))
      setItems((prev) => {
        if (!prev) return prev
        const next = onlyNotSaved
          ? prev.filter((x) => x.wordLower !== item.wordLower)
          : prev.map((x) =>
              x.wordLower === item.wordLower ? { ...x, inPersonalVocab: true } : x
            )
        onCountChange?.(next.length)
        return next
      })
      onAddedToPersonal?.()
      toast.success(`已将 "${item.word}" 加入生词本`)
    } catch (err) {
      toast.error(`加入生词本失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setAddingWords((prev) => {
        const next = new Set(prev)
        next.delete(item.wordLower)
        return next
      })
    }
  }

  const handleBatchAddHighFreq = async (): Promise<void> => {
    if (highFreqUnsaved.length === 0) return
    setBatchAdding(true)
    try {
      const payload = highFreqUnsaved.map(toVocabAddInput)
      await call(() => window.api.vocab.addBatch(payload))
      const addedSet = new Set(highFreqUnsaved.map((x) => x.wordLower))
      setItems((prev) => {
        if (!prev) return prev
        const next = onlyNotSaved
          ? prev.filter((x) => !addedSet.has(x.wordLower))
          : prev.map((x) =>
              addedSet.has(x.wordLower) ? { ...x, inPersonalVocab: true } : x
            )
        onCountChange?.(next.length)
        return next
      })
      onAddedToPersonal?.()
      toast.success(`已批量将 ${highFreqUnsaved.length} 个高频词加入生词本`)
    } catch (err) {
      toast.error(`批量收录失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBatchAdding(false)
    }
  }

  const handleDeleteSingle = async (item: WordLookupHistoryItem): Promise<void> => {
    setDeletingWords((prev) => new Set(prev).add(item.wordLower))
    try {
      await call(() => window.api.vocab.clearLookupHistory(item.wordLower))
      setItems((prev) => {
        if (!prev) return prev
        const next = prev.filter((x) => x.wordLower !== item.wordLower)
        onCountChange?.(next.length)
        return next
      })
      toast.success(`已移除 "${item.word}" 的查词记录`)
    } catch (err) {
      toast.error(`删除失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setDeletingWords((prev) => {
        const next = new Set(prev)
        next.delete(item.wordLower)
        return next
      })
    }
  }

  const handleClearAll = async (): Promise<void> => {
    setClearingAll(true)
    try {
      await call(() => window.api.vocab.clearLookupHistory())
      setItems([])
      onCountChange?.(0)
      setClearConfirmOpen(false)
      toast.success('已清空全部查词足迹')
    } catch (err) {
      toast.error(`清空失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setClearingAll(false)
    }
  }

  const hasActiveFilter = onlyNotSaved || debouncedSearch.trim().length > 0

  return (
    <div className="space-y-5">
      {/* 控制与批量操作栏 */}
      <Surface elevation="flat" padding="sm" className="space-y-3 border-line bg-surface-sunken/50">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Segmented
              aria-label="查词足迹排序方式"
              size="sm"
              options={SORT_OPTIONS}
              value={sort}
              onChange={setSort}
            />

            <div className="flex items-center gap-1" role="group" aria-label="收录状态筛选">
              <button
                type="button"
                aria-pressed={!onlyNotSaved}
                onClick={() => setOnlyNotSaved(false)}
                className={cn(
                  'inline-flex min-h-8 items-center rounded-ctl border px-3 py-1 text-fine font-medium transition-colors',
                  !onlyNotSaved
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-transparent text-ink-3 hover:bg-surface-sunken hover:text-ink'
                )}
              >
                全部
              </button>
              <button
                type="button"
                aria-pressed={onlyNotSaved}
                onClick={() => setOnlyNotSaved(true)}
                className={cn(
                  'inline-flex min-h-8 items-center rounded-ctl border px-3 py-1 text-fine font-medium transition-colors',
                  onlyNotSaved
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-transparent text-ink-3 hover:bg-surface-sunken hover:text-ink'
                )}
              >
                仅未收录
              </button>
            </div>
          </div>

          <Input
            type="search"
            size="sm"
            aria-label="搜索查词足迹"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索单词或释义…"
            leftIcon={<SearchIcon size="sm" />}
            containerClassName="w-60"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-2.5">
          <div className="flex items-center gap-2.5">
            <Switch
              checked={maskDef}
              onCheckedChange={handleToggleMaskDef}
              aria-label="遮住释义自测"
            />
            <span className="flex items-center gap-1.5 text-fine text-ink-2">
              {maskDef ? (
                <EyeOffIcon size="sm" className="text-accent" />
              ) : (
                <EyeIcon size="sm" className="text-ink-3" />
              )}
              遮住释义自测
              <span className="text-caption text-ink-4">
                {maskDef ? '（已开启，点击单条展开释义）' : '（开启后可遮住释义回忆检测）'}
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="subtle"
              loading={batchAdding}
              disabled={batchAdding || highFreqUnsaved.length === 0}
              leftIcon={<SparklesIcon size="sm" />}
              onClick={() => void handleBatchAddHighFreq()}
            >
              一键收录高频未存词 ({highFreqUnsaved.length})
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!items || items.length === 0 || clearingAll}
              leftIcon={<TrashIcon size="sm" />}
              onClick={() => setClearConfirmOpen(true)}
              className="text-bad hover:bg-bad-soft/60 hover:text-bad"
            >
              清空全部
            </Button>
          </div>
        </div>
      </Surface>

      {/* 内容区 */}
      {loading && !items ? (
        <PageLoadingState title="正在读取查词足迹…" />
      ) : error ? (
        <PageErrorState
          title="查词足迹加载失败"
          message={error}
          onRetry={() => void loadHistory()}
        />
      ) : items !== null && items.length === 0 ? (
        hasActiveFilter ? (
          <EmptyState
            title="没有符合条件的查词记录"
            hint="尝试清空搜索词或切换回「全部」查看。"
            action={
              <Button
                size="sm"
                variant="subtle"
                onClick={() => {
                  setOnlyNotSaved(false)
                  setSearch('')
                }}
              >
                重置筛选
              </Button>
            }
          />
        ) : (
          <EmptyState
            title="还没有查词足迹"
            hint="在听力原文、阅读文章或真题选项中点击或划词查询单词，系统会自动记录你的高频卡壳词。"
            action={
              onGoLibrary ? (
                <Button variant="primary" onClick={onGoLibrary}>
                  前往真题练习
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        (() => {
          const list = items ?? []
          const notSaved = list.filter((it) => !it.inPersonalVocab)
          const saved = list.filter((it) => it.inPersonalVocab)
          const renderCardGrid = (cardItems: WordLookupHistoryItem[]): React.JSX.Element => (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {cardItems.map((item, idx) => {
                const isHighFreq = item.lookupCount >= HIGH_FREQ_THRESHOLD && !item.inPersonalVocab
                const isRevealed = !maskDef || revealedWords.has(item.wordLower)
                const isAdding = addingWords.has(item.wordLower)
                const isDeleting = deletingWords.has(item.wordLower)

                return (
                  <div
                    key={item.id}
                    className="rise-stagger flex"
                    style={{ '--stagger-i': idx } as CSSProperties}
                  >
                    <Surface
                      elevation="raised"
                      padding="md"
                      className={cn(
                        'flex min-h-36 w-full flex-col justify-between transition-[border-color,box-shadow] duration-150 hover:border-line-strong',
                        isHighFreq && 'border-warn/40'
                      )}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-baseline gap-2">
                            <span
                              lang="en"
                              className="selectable font-serif text-title font-semibold tracking-tight text-ink"
                            >
                              {item.word}
                            </span>
                            {item.phonetic && (
                              <span className="selectable font-mono text-fine text-ink-3">
                                {item.phonetic}
                              </span>
                            )}
                            <USPronounceButton word={item.word} compact />
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                            <Badge tone={isHighFreq ? 'warn' : 'neutral'} className="tnum text-micro">
                              已查 {item.lookupCount} 次
                            </Badge>
                            {item.inPersonalVocab && (
                              <Badge tone="ok" className="text-micro">
                                <CheckCircleIcon size="xs" className="mr-0.5 inline" />
                                已在生词本
                              </Badge>
                            )}
                          </div>
                        </div>

                        {isRevealed ? (
                          <div
                            className={cn('mt-2', maskDef && 'cursor-pointer')}
                            onClick={maskDef ? () => toggleRevealWord(item.wordLower) : undefined}
                            title={maskDef ? '点击收起释义' : undefined}
                          >
                            <p className="selectable whitespace-pre-wrap text-body leading-relaxed text-ink-2">
                              {item.definition || '暂无释义'}
                            </p>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => toggleRevealWord(item.wordLower)}
                            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-ctl border border-dashed border-line-strong bg-surface-sunken/70 px-3 py-2.5 text-fine text-ink-3 transition-colors hover:border-accent/50 hover:bg-accent-soft/40 hover:text-accent"
                          >
                            <EyeIcon size="sm" />
                            <span>点击展开释义自测</span>
                          </button>
                        )}

                        {item.lastContextEn && (
                          <div className="mt-2.5 rounded-ctl border border-line bg-surface-sunken/55 px-2.5 py-2 text-caption leading-relaxed">
                            <p lang="en" className="selectable font-serif text-fine text-ink">
                              {item.lastContextEn}
                            </p>
                            {item.lastContextZh && isRevealed && (
                              <p className="selectable mt-0.5 text-ink-3">{item.lastContextZh}</p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-line pt-2.5">
                        <span className="tnum text-micro text-ink-4">
                          最近查词：{formatLookedAt(item.lastLookedAt)}
                        </span>

                        <div className="flex items-center gap-1.5">
                          {!item.inPersonalVocab && (
                            <Button
                              size="xs"
                              variant={isHighFreq ? 'primary' : 'subtle'}
                              loading={isAdding}
                              disabled={isAdding || isDeleting}
                              leftIcon={<PlusIcon size="xs" />}
                              onClick={() => void handleAddSingle(item)}
                            >
                              加入生词本
                            </Button>
                          )}
                          <IconButton
                            label={`删除 ${item.word} 的查词记录`}
                            size="sm"
                            disabled={isDeleting}
                            onClick={() => void handleDeleteSingle(item)}
                            className="text-ink-3 hover:text-bad"
                          >
                            <TrashIcon size="sm" />
                          </IconButton>
                        </div>
                      </div>
                    </Surface>
                  </div>
                )
              })}
            </div>
          )

          if (!onlyNotSaved && notSaved.length > 0 && saved.length > 0) {
            return (
              <div className="space-y-6">
                <CollapsibleSection
                  variant="header"
                  index="01"
                  title="未收录卡壳词"
                  badge={<Badge tone="warn">{notSaved.length} 词</Badge>}
                  defaultOpen
                >
                  {renderCardGrid(notSaved)}
                </CollapsibleSection>
                <CollapsibleSection
                  variant="header"
                  index="02"
                  title="已在生词本"
                  badge={<Badge tone="ok">{saved.length} 词</Badge>}
                  defaultOpen={search.trim().length > 0}
                >
                  {renderCardGrid(saved)}
                </CollapsibleSection>
              </div>
            )
          }

          return renderCardGrid(list)
        })()
      )}

      {/* 清空全部确认弹窗 */}
      <Dialog
        open={clearConfirmOpen}
        onClose={() => {
          if (!clearingAll) setClearConfirmOpen(false)
        }}
        title="清空全部查词足迹？"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={clearingAll}
              onClick={() => setClearConfirmOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={clearingAll}
              onClick={() => void handleClearAll()}
            >
              确认清空
            </Button>
          </div>
        }
      >
        <p className="text-body leading-relaxed text-ink-2">
          清空后将移除所有历史查词次数与语境记录，但不会删除已经加入个人生词本或词书的单词。
        </p>
      </Dialog>
    </div>
  )
}
