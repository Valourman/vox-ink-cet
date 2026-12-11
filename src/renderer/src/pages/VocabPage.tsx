import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type {
  VocabItem,
  VocabLookupResult,
  VocabOrderPolicy,
  VocabQuery,
  WordbookCardMode,
  WordbookChoiceOption,
  WordbookId,
  WordbookSessionResult,
  WordbookStudyMode,
  WordbookSummary,
  WordbookWordCard
} from '@shared/types/domain'
import { call, IpcError } from '../lib/ipc'
import { cn } from '../lib/cn'
import { speakUSWord, stopPronunciation, warmupUSVoices } from '../lib/pronounce'
import { PRESET_STUDY_METHODS, resolveActiveStudyMethod } from '../lib/study-methods'
import {
  getEffectiveShortcutLabel,
  hasOpenModal,
  hasOpenPopover,
  isImeComposing,
  isShortcutCustomized,
  isShortcutRecording,
  isTextInputTarget,
  matchesShortcut
} from '../lib/shortcuts'
import { runViewTransition } from '../lib/view-transition'
import { useSettingsStore } from '../stores/settings.store'
import {
  ContentContainer,
  PageErrorState,
  PageHeader,
  PageLoadingState
} from '../components/layout'
import {
  ArrowLeftIcon,
  Badge,
  BookOpenIcon,
  Button,
  CheckCircleIcon,
  Collapsible,
  CollapsibleSection,
  Dialog,
  EmptyState,
  Input,
  Kbd,
  PlusIcon,
  SearchIcon,
  Segmented,
  SparklesIcon,
  Spinner,
  Surface,
  TrashIcon,
  toast,
  type SegmentedOption
} from '../components/ui'
import CustomWordbookManageModal from '../components/vocab/CustomWordbookManageModal'
import CustomWordbookModal from '../components/vocab/CustomWordbookModal'
import LookupHistoryPanel from '../components/vocab/LookupHistoryPanel'
import {
  AutoPronounceToggle,
  PronounceSettingsPopover,
  SentencePronounceButton,
  USPronounceButton
} from '../components/vocab/PronounceControls'
import StudyMethodModal from '../components/vocab/StudyMethodModal'
import WordbookDashboard from '../components/vocab/WordbookDashboard'
import VocabSessionPlayer from '../components/vocab/VocabSessionPlayer'

interface VocabPageProps {
  onGoLibrary?: () => void
}

type VocabTabView = 'wordbooks' | 'personal' | 'history'
type FilterType = 'all' | 'due' | 'learning' | 'mastered'

const VIEW_TABS: SegmentedOption<VocabTabView>[] = [
  { label: '词书背诵', value: 'wordbooks' },
  { label: '我的生词本', value: 'personal' },
  { label: '查词足迹', value: 'history' }
]

const FILTER_TABS: { id: FilterType; label: string }[] = [
  { id: 'all', label: '全部生词' },
  { id: 'due', label: '今日待复习' },
  { id: 'learning', label: '记忆中' },
  { id: 'mastered', label: '已熟练' }
]

const SM2_RATINGS = [
  {
    rating: 0,
    label: '0分',
    desc: '完全遗忘',
    cls: 'border-bad/30 bg-bad-soft text-bad hover:bg-bad hover:text-bad-ink'
  },
  {
    rating: 1,
    label: '1分',
    desc: '严重记错',
    cls: 'border-bad/30 bg-bad-soft text-bad hover:bg-bad hover:text-bad-ink'
  },
  {
    rating: 2,
    label: '2分',
    desc: '勉强想起',
    cls: 'border-warn/30 bg-warn-soft text-warn hover:bg-warn hover:text-warn-ink'
  },
  {
    rating: 3,
    label: '3分',
    desc: '回忆费力',
    cls: 'border-line bg-surface-sunken text-ink hover:bg-line'
  },
  {
    rating: 4,
    label: '4分',
    desc: '略有迟疑',
    cls: 'border-accent/30 bg-accent-soft text-accent hover:bg-accent hover:text-accent-ink'
  },
  {
    rating: 5,
    label: '5分',
    desc: '完美秒答',
    cls: 'border-ok/30 bg-ok-soft text-ok hover:bg-ok hover:text-ok-ink'
  }
] as const

interface MasteryInfo {
  level: number
  label: string
  pctClass: string
  barClass: string
  badgeTone: 'neutral' | 'warn' | 'brand' | 'ok'
}

function getMasteryInfo(item: VocabItem): MasteryInfo {
  const reps = item.srsReps ?? 0
  const days = item.srsIntervalDays ?? 0

  if (reps === 0) {
    return {
      level: 0,
      label: '新词待学',
      pctClass: 'w-1/6',
      barClass: 'bg-ink-3',
      badgeTone: 'neutral'
    }
  }
  if (days < 3) {
    return {
      level: 1,
      label: '初识巩固',
      pctClass: 'w-2/5',
      barClass: 'bg-warn',
      badgeTone: 'warn'
    }
  }
  if (days < 7) {
    return {
      level: 2,
      label: '稳步记忆',
      pctClass: 'w-3/5',
      barClass: 'bg-accent',
      badgeTone: 'brand'
    }
  }
  if (days < 21) {
    return {
      level: 3,
      label: '熟悉掌握',
      pctClass: 'w-4/5',
      barClass: 'bg-ok',
      badgeTone: 'ok'
    }
  }
  return {
    level: 4,
    label: '长期精通',
    pctClass: 'w-full',
    barClass: 'bg-ok',
    badgeTone: 'ok'
  }
}

const PERSONAL_FALLBACK_DISTRACTORS: readonly WordbookChoiceOption[] = [
  { word: 'ambiguous', definition: 'adj. 模棱两可的；含糊不清的' },
  { word: 'resilient', definition: 'adj. 有弹性的；能迅速恢复的' },
  { word: 'deteriorate', definition: 'v. 恶化，变坏' },
  { word: 'alleviate', definition: 'v. 减轻，缓和' },
  { word: 'fluctuate', definition: 'v. 波动，起伏' },
  { word: 'substantial', definition: 'adj. 大量的；实质性的' },
  { word: 'inevitable', definition: 'adj. 不可避免的，必然的' },
  { word: 'paradigm', definition: 'n. 范例，模式' }
]

const PERSONAL_BOOK_ID = '__personal__'

function shuffleArray<T>(list: readonly T[]): T[] {
  const arr = [...list]
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    const tmp = arr[i]!
    arr[i] = arr[j]!
    arr[j] = tmp
  }
  return arr
}

function orderPersonalItems(list: readonly VocabItem[], policy: VocabOrderPolicy): VocabItem[] {
  const arr = [...list]
  if (policy === 'random') {
    return shuffleArray(arr)
  }
  if (policy === 'hard_first') {
    return arr.sort((a, b) => {
      if (a.srsReps !== b.srsReps) return a.srsReps - b.srsReps
      return a.srsEase - b.srsEase
    })
  }
  return arr
}

function buildPersonalChoices(
  target: VocabItem,
  pool: readonly VocabItem[]
): WordbookChoiceOption[] {
  const targetWordLower = target.word.trim().toLowerCase()
  const usedWords = new Set<string>([targetWordLower])
  const usedDefs = new Set<string>([target.definition.trim()])
  const distractors: WordbookChoiceOption[] = []

  for (const candidate of shuffleArray(pool)) {
    if (distractors.length >= 3) break
    const wLower = candidate.word.trim().toLowerCase()
    const def = candidate.definition.trim()
    if (!wLower || !def || usedWords.has(wLower) || usedDefs.has(def)) continue
    usedWords.add(wLower)
    usedDefs.add(def)
    distractors.push({ word: candidate.word, definition: candidate.definition })
  }

  for (const fallback of shuffleArray(PERSONAL_FALLBACK_DISTRACTORS)) {
    if (distractors.length >= 3) break
    const wLower = fallback.word.toLowerCase()
    if (usedWords.has(wLower) || usedDefs.has(fallback.definition)) continue
    usedWords.add(wLower)
    usedDefs.add(fallback.definition)
    distractors.push(fallback)
  }

  return shuffleArray([{ word: target.word, definition: target.definition }, ...distractors])
}

export default function VocabPage({ onGoLibrary }: VocabPageProps): React.JSX.Element {
  const [viewTab, setViewTab] = useState<VocabTabView>('wordbooks')
  const [historyCount, setHistoryCount] = useState<number | null>(null)
  const [books, setBooks] = useState<WordbookSummary[] | null>(null)
  const [booksLoading, setBooksLoading] = useState(true)
  const [activeBookId, setActiveBookId] = useState<WordbookId>('cet6_core')
  const [bookSession, setBookSession] = useState<WordbookSessionResult | null>(null)
  const [bookSessionExtraNew, setBookSessionExtraNew] = useState(false)
  const [bookSessionKind, setBookSessionKind] = useState<'wordbook' | 'personal'>('wordbook')
  const [startingPersonalSession, setStartingPersonalSession] = useState(false)

  /** 弹窗状态：学习方法、自定义词库创建/导入、自定义词库管理 */
  const [methodModalOpen, setMethodModalOpen] = useState(false)
  const [customModalOpen, setCustomModalOpen] = useState(false)
  const [customModalTargetBook, setCustomModalTargetBook] = useState<WordbookSummary | null>(null)
  const [customModalInitialSource, setCustomModalInitialSource] = useState<
    'text' | 'file' | 'personal'
  >('text')
  const [managingBookId, setManagingBookId] = useState<WordbookId | null>(null)

  const [items, setItems] = useState<VocabItem[] | null>(null)
  const [dueItems, setDueItems] = useState<VocabItem[]>([])
  const [filter, setFilter] = useState<FilterType>('all')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [loading, setLoading] = useState(true)

  /** 卡片复习模式状态 */
  const vocabAutoPronounceUS = useSettingsStore((s) => s.vocabAutoPronounceUS)
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const activeStudyMethodId = useSettingsStore((s) => s.activeStudyMethodId)
  const customStudyMethods = useSettingsStore((s) => s.customStudyMethods)
  const selectStudyMethod = useSettingsStore((s) => s.selectStudyMethod)

  const allMethods = useMemo(
    () => [...PRESET_STUDY_METHODS, ...customStudyMethods],
    [customStudyMethods]
  )
  const activeMethod = useMemo(
    () => resolveActiveStudyMethod(activeStudyMethodId, customStudyMethods),
    [activeStudyMethodId, customStudyMethods]
  )
  const managingBook = useMemo(
    () => books?.find((b) => b.id === managingBookId) ?? null,
    [books, managingBookId]
  )
  const customBooks = useMemo(() => books?.filter((b) => Boolean(b.isCustom)) ?? [], [books])
  const [reviewing, setReviewing] = useState(false)
  const [reviewSessionId, setReviewSessionId] = useState(0)
  const [reviewQueue, setReviewQueue] = useState<VocabItem[]>([])
  const [reviewIndex, setReviewIndex] = useState(0)
  const [isFlipped, setIsFlipped] = useState(false)
  const [ratingSubmitting, setRatingSubmitting] = useState(false)
  const [reviewTranslatingId, setReviewTranslatingId] = useState<number | null>(null)
  const lastAutoSpokenReviewKeyRef = useRef<string>('')
  const lastReviewCardKeyRef = useRef<string>('')
  const reviewCardStartedAtRef = useRef<number>(0)
  const reviewTranslateReqIdRef = useRef<string | null>(null)

  /** 删除确认原生 Dialog */
  const [pendingDeleteItem, setPendingDeleteItem] = useState<VocabItem | null>(null)
  const [deleting, setDeleting] = useState(false)

  /** 顶部快捷查词与手动加词 */
  const [quickQuery, setQuickQuery] = useState('')
  const [quickLoading, setQuickLoading] = useState(false)
  const [quickResult, setQuickResult] = useState<VocabLookupResult | null>(null)
  const [quickCustomDef, setQuickCustomDef] = useState('')
  const [quickAdding, setQuickAdding] = useState(false)
  const [quickAiLoading, setQuickAiLoading] = useState(false)
  const [quickAiError, setQuickAiError] = useState<string | null>(null)

  const loadSeqRef = useRef(0)
  const mountedRef = useRef(true)
  const quickAiReqIdRef = useRef<string | null>(null)
  const quickQueryRef = useRef(quickQuery)
  quickQueryRef.current = quickQuery

  const abortQuickAi = useCallback(() => {
    const reqId = quickAiReqIdRef.current
    if (!reqId) return
    quickAiReqIdRef.current = null
    void window.api.ai.abort(reqId).catch(() => {})
  }, [])

  const abortReviewTranslate = useCallback(() => {
    const reqId = reviewTranslateReqIdRef.current
    if (!reqId) return
    reviewTranslateReqIdRef.current = null
    void window.api.ai.abort(reqId).catch(() => {})
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 200)
    return () => window.clearTimeout(timer)
  }, [search])

  const loadWords = useCallback(() => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    const query: VocabQuery = {
      filter,
      search: debouncedSearch.trim() ? debouncedSearch.trim() : undefined
    }
    Promise.all([
      call(() => window.api.vocab.list(query)),
      call(() => window.api.vocab.list({ filter: 'due' }))
    ])
      .then(([listData, dueData]) => {
        if (seq !== loadSeqRef.current) return
        setItems(listData)
        setDueItems(dueData)
      })
      .catch((e) => {
        if (seq === loadSeqRef.current) {
          toast.error(`加载生词失败：${e instanceof Error ? e.message : String(e)}`)
        }
      })
      .finally(() => {
        if (seq === loadSeqRef.current) setLoading(false)
      })
  }, [filter, debouncedSearch])

  const booksSeqRef = useRef(0)

  const loadBooks = useCallback((preferredBookId?: WordbookId) => {
    const seq = ++booksSeqRef.current
    setBooksLoading(true)
    Promise.all([
      call(() => window.api.vocab.listBooks()),
      call(() => window.api.settings.get('vocab.activeBook')).catch(() => null)
    ])
      .then(([bookList, savedBook]) => {
        if (!mountedRef.current || seq !== booksSeqRef.current) return
        setBooks(bookList)
        setActiveBookId((prev) => {
          if (preferredBookId && bookList.some((b) => b.id === preferredBookId)) {
            return preferredBookId
          }
          if (savedBook && bookList.some((b) => b.id === savedBook)) {
            return savedBook
          }
          if (bookList.some((b) => b.id === prev)) {
            return prev
          }
          return bookList[0]?.id ?? 'cet6_core'
        })
      })
      .catch((e) => {
        if (!mountedRef.current || seq !== booksSeqRef.current) return
        toast.error(`加载词书失败：${e instanceof Error ? e.message : String(e)}`)
      })
      .finally(() => {
        if (mountedRef.current && seq === booksSeqRef.current) setBooksLoading(false)
      })
  }, [])

  useEffect(() => {
    mountedRef.current = true
    warmupUSVoices()
    return () => {
      mountedRef.current = false
      abortQuickAi()
      abortReviewTranslate()
      stopPronunciation()
      lastAutoSpokenReviewKeyRef.current = ''
      lastReviewCardKeyRef.current = ''
    }
  }, [abortQuickAi, abortReviewTranslate])

  useEffect(() => {
    loadWords()
  }, [loadWords])

  useEffect(() => {
    loadBooks()
  }, [loadBooks])

  const handleSelectBook = (id: WordbookId): void => {
    setActiveBookId(id)
    void window.api.settings.set('vocab.activeBook', id).catch(() => {})
  }

  const handleChangeDailyLimit = async (limit: number): Promise<void> => {
    try {
      await call(() => window.api.settings.set('vocab.dailyNewLimit', String(limit)))
      toast.success(`已设置每日新词目标为 ${limit} 词`)
      loadBooks()
    } catch (e) {
      toast.error(`设置每日新词目标失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const handleStartBookSession = async (
    bookId: WordbookId,
    modeOverride?: WordbookStudyMode,
    extraNew = false
  ): Promise<void> => {
    const mode = modeOverride ?? activeMethod.mode
    try {
      handleSelectBook(bookId)
      const session = await call(() =>
        window.api.vocab.startSession({
          bookId,
          mode,
          limit: activeMethod.sessionSize,
          extraNew,
          orderPolicy: activeMethod.orderPolicy,
          queuePolicy: activeMethod.queuePolicy,
          mixedModes: activeMethod.mixedModes,
          srsPreset: activeMethod.srsPreset
        })
      )
      runViewTransition({
        kind: 'push',
        update: () => {
          setBookSessionKind('wordbook')
          setBookSessionExtraNew(extraNew)
          setBookSession(session)
        }
      })
    } catch (e) {
      toast.error(`开启背词失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const handleStartPersonalMethodSession = useCallback(
    async (modeOverride?: WordbookStudyMode): Promise<void> => {
      if (startingPersonalSession) return
      const mode = modeOverride ?? activeMethod.mode
      setStartingPersonalSession(true)
      try {
        const [allPersonal, duePersonal] = await Promise.all([
          call(() => window.api.vocab.list({ filter: 'all' })),
          call(() => window.api.vocab.list({ filter: 'due' }))
        ])
        const rawSource = duePersonal.length > 0 ? duePersonal : allPersonal
        if (rawSource.length === 0) {
          toast.info('生词本暂无可训练的单词')
          return
        }

        const ordered = orderPersonalItems(rawSource, activeMethod.orderPolicy).slice(
          0,
          activeMethod.sessionSize
        )
        const mixedPool: readonly WordbookCardMode[] =
          activeMethod.mixedModes.length > 0
            ? activeMethod.mixedModes
            : ['flashcard', 'choice']
        const needsChoices =
          mode === 'choice' ||
          mode === 'reverse_choice' ||
          mode === 'listen_choice' ||
          mode === 'mixed'

        const queue: WordbookWordCard[] = ordered.map((item, idx) => {
          const cardMode: WordbookCardMode | undefined =
            mode === 'mixed' ? mixedPool[idx % mixedPool.length] : undefined
          const choices = needsChoices ? buildPersonalChoices(item, allPersonal) : undefined
          return {
            bookId: PERSONAL_BOOK_ID,
            word: item.word,
            phonetic: item.phonetic ?? '',
            pos: '',
            definition: item.definition,
            examFreq: 0,
            isHighFreq: false,
            exampleEn: item.sourceContext ?? undefined,
            exampleZh: item.sourceContextZh ?? undefined,
            status:
              item.srsReps === 0
                ? 'new'
                : item.srsIntervalDays >= 21
                  ? 'mastered'
                  : 'learning',
            srsEase: item.srsEase,
            srsIntervalDays: item.srsIntervalDays,
            srsReps: item.srsReps,
            srsDueAt: item.srsDueAt,
            isNew: item.srsReps === 0,
            choices,
            cardMode,
            personalId: item.id
          }
        })

        const personalBookSummary: WordbookSummary = {
          id: PERSONAL_BOOK_ID,
          title: '我的生词本',
          subtitle: `基于学习方法「${activeMethod.name}」训练生词`,
          level: 'CUSTOM',
          totalWords: allPersonal.length,
          learnedCount: allPersonal.filter((i) => i.srsReps > 0).length,
          masteredCount: allPersonal.filter((i) => i.srsIntervalDays >= 21).length,
          familiarCount: 0,
          dueTodayCount: duePersonal.length,
          remainingNewToday: 0,
          dailyNewLimit: activeMethod.sessionSize,
          isCustom: true
        }

        const session: WordbookSessionResult = {
          book: personalBookSummary,
          mode,
          queue
        }

        runViewTransition({
          kind: 'push',
          update: () => {
            setBookSessionKind('personal')
            setBookSessionExtraNew(false)
            setBookSession(session)
          }
        })
      } catch (e) {
        toast.error(`启动生词本训练失败：${e instanceof Error ? e.message : String(e)}`)
      } finally {
        setStartingPersonalSession(false)
      }
    },
    [startingPersonalSession, activeMethod]
  )

  const handleSubmitPersonalSessionReview = useCallback(
    async (card: WordbookWordCard, rating: number, durationMs: number): Promise<void> => {
      if (!card.personalId) return
      await call(() =>
        window.api.vocab.review({
          id: card.personalId!,
          rating,
          durationMs
        })
      )
    },
    []
  )

  const confirmDelete = async (): Promise<void> => {
    if (!pendingDeleteItem || deleting) return
    setDeleting(true)
    try {
      await call(() => window.api.vocab.delete(pendingDeleteItem.id))
      toast.success(`已将「${pendingDeleteItem.word}」移出生词本`)
      setPendingDeleteItem(null)
      loadWords()
    } catch (e) {
      toast.error(`移出生词本失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setDeleting(false)
    }
  }

  const handleQuickAiLookup = useCallback(
    async (targetWord: string, forceRefresh = false): Promise<void> => {
      const q = targetWord.trim()
      if (!q) return
      abortQuickAi()
      const reqId = `vocab_quick_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      quickAiReqIdRef.current = reqId
      setQuickAiLoading(true)
      setQuickAiError(null)
      try {
        const res = await call(() =>
          window.api.vocab.lookupAi({
            word: q,
            requestId: reqId,
            forceRefresh
          })
        )
        if (
          !mountedRef.current ||
          quickAiReqIdRef.current !== reqId ||
          quickQueryRef.current.trim() !== q
        ) {
          return
        }
        setQuickResult(res)
        setQuickCustomDef(res.definition || '')
      } catch (e) {
        if (
          !mountedRef.current ||
          quickAiReqIdRef.current !== reqId ||
          quickQueryRef.current.trim() !== q
        ) {
          return
        }
        if (e instanceof IpcError && e.code === 'ABORTED') return
        setQuickAiError(e instanceof Error ? e.message : String(e))
      } finally {
        if (quickAiReqIdRef.current === reqId) {
          quickAiReqIdRef.current = null
        }
        if (mountedRef.current && quickQueryRef.current.trim() === q) {
          setQuickAiLoading(false)
        }
      }
    },
    [abortQuickAi]
  )

  const handleQuickLookup = async (): Promise<void> => {
    const q = quickQuery.trim()
    if (!q || quickLoading) return
    abortQuickAi()
    setQuickAiLoading(false)
    setQuickAiError(null)
    setQuickLoading(true)
    try {
      const res = await call(() => window.api.vocab.lookup(q))
      if (!mountedRef.current || quickQueryRef.current.trim() !== q) return
      setQuickResult(res)
      setQuickCustomDef(res.definition || '')
      if (!res.found && res.aiAvailable) {
        void handleQuickAiLookup(q, false)
      }
    } catch (e) {
      toast.error(`查词失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      if (mountedRef.current) setQuickLoading(false)
    }
  }

  const handleQuickAdd = async (): Promise<void> => {
    if (!quickResult || quickAdding) return
    const targetWord = quickResult.found ? quickResult.word : quickResult.word || quickQuery.trim()
    const def = (quickCustomDef || quickResult.definition || '').trim()
    if (!targetWord || !def) {
      toast.error('请先填写中文释义再加入生词本')
      return
    }
    setQuickAdding(true)
    try {
      await call(() =>
        window.api.vocab.add({
          word: targetWord,
          phonetic: quickResult.phonetic,
          definition: def,
          sourceContext: quickResult.exampleEn ?? null,
          sourceContextZh: quickResult.exampleZh ?? null
        })
      )
      toast.success(`已将 "${targetWord}" 加入生词本`)
      setQuickQuery('')
      setQuickResult(null)
      setQuickCustomDef('')
      loadWords()
    } catch (e) {
      toast.error(`加入生词本失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setQuickAdding(false)
    }
  }

  const startReview = (queue: VocabItem[]): void => {
    if (queue.length === 0) return
    stopPronunciation()
    lastAutoSpokenReviewKeyRef.current = ''
    lastReviewCardKeyRef.current = ''
    runViewTransition({
      kind: 'push',
      update: () => {
        setReviewSessionId((s) => s + 1)
        setReviewQueue(queue)
        setReviewIndex(0)
        setIsFlipped(false)
        setRatingSubmitting(false)
        reviewCardStartedAtRef.current = Date.now()
        setReviewing(true)
      }
    })
  }

  const exitReview = (): void => {
    abortReviewTranslate()
    setReviewTranslatingId(null)
    stopPronunciation()
    lastAutoSpokenReviewKeyRef.current = ''
    lastReviewCardKeyRef.current = ''
    runViewTransition({
      kind: 'pop',
      update: () => {
        setReviewing(false)
      }
    })
    loadWords()
  }

  const handleTranslateReviewExample = useCallback(
    async (item: VocabItem): Promise<void> => {
      const exampleEn = item.sourceContext?.trim()
      if (!exampleEn || reviewTranslatingId !== null) return
      abortReviewTranslate()
      const reqId = `rev_exzh_${item.id}_${Date.now()}`
      reviewTranslateReqIdRef.current = reqId
      setReviewTranslatingId(item.id)
      try {
        const res = await call(() =>
          window.api.vocab.translateExample({
            word: item.word,
            exampleEn,
            vocabId: item.id,
            requestId: reqId
          })
        )
        if (!mountedRef.current || reviewTranslateReqIdRef.current !== reqId) return
        setReviewQueue((prev) =>
          prev.map((card) =>
            card.id === item.id ? { ...card, sourceContextZh: res.exampleZh } : card
          )
        )
        setItems((prev) =>
          prev
            ? prev.map((card) =>
                card.id === item.id ? { ...card, sourceContextZh: res.exampleZh } : card
              )
            : prev
        )
      } catch (e) {
        if (!mountedRef.current || reviewTranslateReqIdRef.current !== reqId) return
        if (e instanceof IpcError && e.code === 'ABORTED') return
        toast.error(`补全译文失败：${e instanceof Error ? e.message : String(e)}`)
      } finally {
        if (reviewTranslateReqIdRef.current === reqId) {
          reviewTranslateReqIdRef.current = null
        }
        if (mountedRef.current) {
          setReviewTranslatingId((cur) => (cur === item.id ? null : cur))
        }
      }
    },
    [abortReviewTranslate, reviewTranslatingId]
  )

  const handleReviewRating = useCallback(
    async (rating: number): Promise<void> => {
      if (ratingSubmitting) return
      const current = reviewQueue[reviewIndex]
      if (!current) return

      setRatingSubmitting(true)
      const nowMs = Date.now()
      const durationMs =
        reviewCardStartedAtRef.current > 0
          ? Math.max(0, Math.min(600_000, nowMs - reviewCardStartedAtRef.current))
          : 0
      try {
        await call(() => window.api.vocab.review({ id: current.id, rating, durationMs }))
        reviewCardStartedAtRef.current = Date.now()
        if (reviewIndex + 1 < reviewQueue.length) {
          setReviewIndex((idx) => idx + 1)
          setIsFlipped(false)
        } else {
          setReviewIndex(reviewQueue.length)
          toast.success('本轮生词复习已全部完成')
        }
      } catch (e) {
        toast.error(`保存复习记录失败：${e instanceof Error ? e.message : String(e)}`)
      } finally {
        setRatingSubmitting(false)
      }
    },
    [ratingSubmitting, reviewQueue, reviewIndex]
  )

  // 生词本复习模式：退出或切词时取消上一张卡尚未完成的译文补全请求
  useEffect(() => {
    abortReviewTranslate()
    setReviewTranslatingId(null)
  }, [reviewing, reviewSessionId, reviewIndex, abortReviewTranslate])

  // 生词本复习模式：进词与切词时自动播放美式发音
  useEffect(() => {
    if (!reviewing) return
    const currentCard = reviewQueue[reviewIndex]
    if (!currentCard || reviewIndex >= reviewQueue.length) {
      stopPronunciation()
      return
    }
    const cardKey = `personal:${reviewSessionId}:${reviewIndex}:${currentCard.id}:${currentCard.word}`
    if (!vocabAutoPronounceUS) {
      if (lastReviewCardKeyRef.current !== cardKey) {
        lastReviewCardKeyRef.current = cardKey
        stopPronunciation()
      }
      lastAutoSpokenReviewKeyRef.current = ''
      return
    }
    lastReviewCardKeyRef.current = cardKey
    if (lastAutoSpokenReviewKeyRef.current === cardKey) return
    lastAutoSpokenReviewKeyRef.current = cardKey
    speakUSWord(currentCard.word, { dedupeKey: cardKey })
  }, [reviewing, vocabAutoPronounceUS, reviewSessionId, reviewIndex, reviewQueue])

  // 复习卡片快捷键：翻面、重播美音、0–5 数字键直接评分（加录制态/模态/弹层/输入态守卫）
  useEffect(() => {
    if (!reviewing) return
    const isCompleted = reviewIndex >= reviewQueue.length
    if (isCompleted) return
    const currentCard = reviewQueue[reviewIndex]
    if (!currentCard) return

    const onKeyDown = (e: KeyboardEvent): void => {
      if (
        isImeComposing(e) ||
        isShortcutRecording() ||
        hasOpenModal() ||
        hasOpenPopover() ||
        isTextInputTarget(e.target)
      ) {
        return
      }

      const custom = useSettingsStore.getState().customShortcuts

      if (matchesShortcut(e, 'vocab.pronounce', custom)) {
        e.preventDefault()
        speakUSWord(currentCard.word)
        return
      }

      if (!isFlipped && matchesShortcut(e, 'vocab.flipOrNext', custom)) {
        e.preventDefault()
        setIsFlipped(true)
        return
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return

      if (isFlipped && e.key >= '0' && e.key <= '5') {
        e.preventDefault()
        void handleReviewRating(Number(e.key))
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [reviewing, reviewIndex, reviewQueue, isFlipped, handleReviewRating])

  // --- 词书背诵播放界面 ---
  if (bookSession) {
    return (
      <>
        <VocabSessionPlayer
          initialSession={bookSession}
          studyMethod={activeMethod}
          sessionKind={bookSessionKind}
          onOpenMethodConfig={() => setMethodModalOpen(true)}
          onSubmitPersonalReview={
            bookSessionKind === 'personal' ? handleSubmitPersonalSessionReview : undefined
          }
          onExit={() => {
            runViewTransition({
              kind: 'pop',
              update: () => {
                setBookSession(null)
                setBookSessionExtraNew(false)
                setBookSessionKind('wordbook')
              }
            })
            loadBooks()
            loadWords()
          }}
          onSwitchMode={(bookId, mode) => {
            if (bookSessionKind === 'personal') {
              void handleStartPersonalMethodSession(mode)
              return
            }
            void handleStartBookSession(bookId, mode, bookSessionExtraNew)
          }}
        />
        <StudyMethodModal open={methodModalOpen} onClose={() => setMethodModalOpen(false)} />
      </>
    )
  }

  // --- 卡片复习模式界面 ---
  if (reviewing) {
    const isCompleted = reviewIndex >= reviewQueue.length
    const currentCard = reviewQueue[reviewIndex]
    const mastery = currentCard ? getMasteryInfo(currentCard) : null
    const pronounceLabel = getEffectiveShortcutLabel('vocab.pronounce', customShortcuts, '')
    const flipLabel = getEffectiveShortcutLabel('vocab.flipOrNext', customShortcuts, '')
    const flipCustomized = isShortcutCustomized('vocab.flipOrNext', customShortcuts)

    return (
      <ContentContainer width="read" className="rise">
        <PageHeader
          eyebrow="06 · SM-2 MEMORY REVIEW"
          title="SuperMemo 记忆卡片"
          aside={!isCompleted ? `${reviewIndex + 1} / ${reviewQueue.length}` : undefined}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <PronounceSettingsPopover />
              <AutoPronounceToggle />
              <Button
                variant="subtle"
                size="sm"
                leftIcon={<ArrowLeftIcon size="sm" />}
                onClick={exitReview}
              >
                退出复习
              </Button>
            </div>
          }
        />

        {isCompleted ? (
          <Surface
            elevation="raised"
            padding="lg"
            className="rise-subtle flex min-h-96 flex-col items-center justify-center py-12 text-center"
          >
            <div className="pop-in mb-4 flex h-14 w-14 items-center justify-center rounded-pill border border-ok/30 bg-ok-soft text-ok">
              <CheckCircleIcon size="lg" />
            </div>
            <h2 className="text-heading font-semibold text-ink">本轮复习已圆满完成</h2>
            <p className="mt-1.5 max-w-sm text-body text-ink-3">
              SM-2 算法已为您重新计算并更新了每个单词的复习周期，下次到期时将自动提醒。
            </p>
            <div className="mt-6 flex gap-3">
              <Button variant="primary" onClick={exitReview}>
                返回生词列表
              </Button>
            </div>
          </Surface>
        ) : (
          currentCard &&
          mastery && (
            <Surface
              elevation="raised"
              padding="lg"
              className="flex min-h-96 flex-col justify-between text-center"
            >
              <div key={currentCard.id} className="card-slide-in flex flex-1 flex-col justify-between">
              {/* 卡片正面：词头、音标、熟练度可视化 */}
              <div className="w-full space-y-3">
                <div className="flex items-center justify-between gap-2 text-caption text-ink-3">
                  <Badge tone={mastery.badgeTone}>{mastery.label}</Badge>
                  <span className="tnum font-mono">
                    {currentCard.srsReps} 轮 · 间隔 {currentCard.srsIntervalDays} 天
                  </span>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-pill bg-surface-sunken">
                  <div
                    className={cn(
                      'h-full rounded-pill transition-[width] duration-200',
                      mastery.pctClass,
                      mastery.barClass
                    )}
                  />
                </div>

                <div className="pt-4">
                  <div className="flex items-center justify-center gap-2">
                    <span
                      lang="en"
                      className="selectable font-serif text-display font-semibold tracking-tight text-ink"
                    >
                      {currentCard.word}
                    </span>
                    <USPronounceButton
                      word={currentCard.word}
                      shortcutHint={pronounceLabel || undefined}
                    />
                  </div>

                  {currentCard.phonetic && (
                    <p className="selectable mt-1 font-mono text-body text-ink-3">
                      {currentCard.phonetic}
                    </p>
                  )}
                </div>
              </div>

              {/* 卡片背面：单层 Surface 内部细线分隔（严禁卡中卡） */}
              {isFlipped ? (
                <div className="rise my-6 w-full border-t border-line pt-6 text-left">
                  <div className="mb-1.5 flex items-center justify-between">
                    <p className="font-mono text-caption font-medium tracking-wider text-ink-3 uppercase">
                      中文释义
                    </p>
                    <Button size="xs" variant="ghost" onClick={() => setIsFlipped(false)}>
                      收起释义
                    </Button>
                  </div>
                  <p className="selectable whitespace-pre-wrap text-title leading-relaxed font-medium text-ink">
                    {currentCard.definition}
                  </p>
                  {currentCard.sourceContext && (
                    <div className="mt-4 space-y-1.5 rounded-ctl border border-line bg-surface-sunken/70 p-3.5 text-left">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-micro uppercase tracking-wider text-accent">
                          生词语境
                        </span>
                        <SentencePronounceButton sentence={currentCard.sourceContext} />
                      </div>
                      <p lang="en" className="selectable font-serif text-body leading-relaxed text-ink">
                        {currentCard.sourceContext}
                      </p>
                      {currentCard.sourceContextZh ? (
                        <p className="selectable text-fine text-ink-3">
                          {currentCard.sourceContextZh}
                        </p>
                      ) : (
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span className="text-micro text-ink-4">该例句暂无中文译文</span>
                          <button
                            type="button"
                            disabled={reviewTranslatingId === currentCard.id}
                            onClick={() => void handleTranslateReviewExample(currentCard)}
                            className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface px-2.5 py-0.5 text-micro font-medium text-ink-2 transition-colors hover:border-accent/50 hover:text-accent disabled:opacity-60"
                          >
                            {reviewTranslatingId === currentCard.id ? (
                              <>
                                <Spinner size="sm" className="h-3 w-3" />
                                <span>正在译文…</span>
                              </>
                            ) : (
                              <>
                                <SparklesIcon size="xs" />
                                <span>补全译文</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="my-10 flex flex-col items-center gap-2.5">
                  <Button
                    variant="outline"
                    size="lg"
                    onClick={() => setIsFlipped(true)}
                  >
                    翻面查看释义
                  </Button>
                  {(flipLabel || pronounceLabel) && (
                    <span className="flex items-center gap-1.5 text-caption text-ink-3">
                      {flipLabel && (
                        <>
                          按{' '}
                          {flipCustomized ? (
                            <Kbd>{flipLabel}</Kbd>
                          ) : (
                            <>
                              <Kbd>Space</Kbd> 或 <Kbd>Enter</Kbd>
                            </>
                          )}{' '}
                          快速翻面
                        </>
                      )}
                      {flipLabel && pronounceLabel && ' · '}
                      {pronounceLabel && (
                        <>
                          <Kbd>{pronounceLabel}</Kbd> 重播美音
                        </>
                      )}
                    </span>
                  )}
                </div>
              )}

              {/* SM-2 评分操作栏 */}
              {isFlipped && (
                <div className="rise-subtle mt-auto w-full border-t border-line pt-5">
                  <p className="mb-3 text-fine text-ink-3">
                    请根据回忆难度评分（支持键盘 <Kbd>0</Kbd>–<Kbd>5</Kbd>）：
                  </p>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {SM2_RATINGS.map((r) => (
                      <button
                        key={r.rating}
                        type="button"
                        disabled={ratingSubmitting}
                        onClick={() => void handleReviewRating(r.rating)}
                        className={cn(
                          'flex min-h-14 flex-col items-center justify-center rounded-ctl border px-1.5 py-2 transition-[transform,color,background-color,border-color] duration-150 motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.97] disabled:opacity-50',
                          r.cls
                        )}
                      >
                        <span className="tnum font-mono text-body font-bold">{r.label}</span>
                        <span className="mt-0.5 text-micro">{r.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              </div>
            </Surface>
          )
        )}
      </ContentContainer>
    )
  }

  const hasActiveFilter = filter !== 'all' || debouncedSearch.trim().length > 0

  // --- 列表浏览模式 ---
  return (
    <div>
      <PageHeader
        eyebrow="06 · VOCABULARY"
        title="词汇与背诵中心"
        description={
          viewTab === 'wordbooks'
            ? '内置四六级考纲词书与高频短语，按近 10 年真题考频排序，每词绑定真实真题原句，支持翻卡、四选一与听音拼写。'
            : viewTab === 'history'
              ? '自动记录每次查词次数与最近语境，标出高频卡壳词，支持遮住释义自测与一键批量收入生词本。'
              : '在真题选项、听力原文或阅读正文中选中单词即可快速查词与批量收录，系统采用 SM-2 算法科学安排复习。'
        }
        aside={
          viewTab === 'personal' && items
            ? `${items.length} 词`
            : viewTab === 'history' && historyCount !== null
              ? `${historyCount} 词`
              : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <Segmented
              aria-label="词汇模块视图切换"
              options={VIEW_TABS}
              value={viewTab}
              onChange={setViewTab}
            />
            {viewTab === 'personal' && items && items.length > 0 && (
              <>
                <Button
                  variant="primary"
                  size="sm"
                  loading={startingPersonalSession}
                  leftIcon={<SparklesIcon size="sm" />}
                  onClick={() => void handleStartPersonalMethodSession()}
                >
                  按当前方法训练生词 ({dueItems.length > 0 ? dueItems.length : items.length})
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<BookOpenIcon size="sm" />}
                  onClick={() => startReview(dueItems.length > 0 ? dueItems : items)}
                >
                  {dueItems.length > 0 ? `经典翻卡 (${dueItems.length})` : '经典翻卡复习'}
                </Button>
                <Button
                  variant="subtle"
                  size="sm"
                  leftIcon={<PlusIcon size="sm" />}
                  onClick={() => {
                    setCustomModalTargetBook(null)
                    setCustomModalInitialSource('personal')
                    setCustomModalOpen(true)
                  }}
                >
                  导入到自定义词库
                </Button>
              </>
            )}
          </div>
        }
      />

      {viewTab === 'wordbooks' ? (
        booksLoading && !books ? (
          <PageLoadingState title="正在加载四六级考纲词书…" />
        ) : books ? (
          <WordbookDashboard
            books={books}
            activeBookId={activeBookId}
            activeMethod={activeMethod}
            allMethods={allMethods}
            onSelectBook={handleSelectBook}
            onChangeDailyLimit={handleChangeDailyLimit}
            onStartSession={(bookId, mode, extraNew) =>
              void handleStartBookSession(bookId, mode, extraNew)
            }
            onSelectMethod={selectStudyMethod}
            onOpenMethodModal={() => setMethodModalOpen(true)}
            onCreateCustomBook={() => {
              setCustomModalTargetBook(null)
              setCustomModalInitialSource('text')
              setCustomModalOpen(true)
            }}
            onManageCustomBook={(book) => setManagingBookId(book.id)}
          />
        ) : (
          <PageErrorState
            title="词书资源加载失败"
            message="请检查词书文件完整性后重试加载。"
            onRetry={loadBooks}
          />
        )
      ) : viewTab === 'history' ? (
        <LookupHistoryPanel
          onAddedToPersonal={loadWords}
          onCountChange={setHistoryCount}
          onGoLibrary={onGoLibrary}
        />
      ) : (
      <div className="space-y-6">
        {/* 快捷查词 / 手动收录栏 */}
        <CollapsibleSection
          variant="subtle"
          title="快捷查词 / 手动收录"
          defaultOpen
          bodyClassName="space-y-3 px-3.5 py-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Input
              size="sm"
              aria-label="快捷查词并加入生词本"
              value={quickQuery}
              onChange={(e) => {
                setQuickQuery(e.target.value)
                if (quickResult !== null || quickAiLoading || quickAiError !== null) {
                  abortQuickAi()
                  setQuickAiLoading(false)
                  setQuickAiError(null)
                  setQuickResult(null)
                  setQuickCustomDef('')
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isImeComposing(e.nativeEvent)) {
                  void handleQuickLookup()
                }
              }}
              placeholder="输入英文单词或短语（如 cut down on），回车查词并加入生词本…"
              leftIcon={<SearchIcon size="sm" />}
              containerClassName="min-w-64 flex-1"
            />
            <Button
              size="sm"
              variant="primary"
              loading={quickLoading}
              disabled={!quickQuery.trim() || quickLoading}
              onClick={() => void handleQuickLookup()}
            >
              查词
            </Button>
          </div>

          <Collapsible open={quickResult !== null} unmountOnClose>
            {quickResult && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-ctl border border-line bg-surface px-3.5 py-2.5">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <strong lang="en" className="selectable font-serif text-body font-semibold text-ink">
                    {quickResult.word}
                  </strong>
                  {quickResult.phonetic && (
                    <span className="selectable font-mono text-caption text-ink-3">
                      {quickResult.phonetic}
                    </span>
                  )}
                  <USPronounceButton word={quickResult.word} compact />
                  {quickResult.source === 'ai' && (
                    <Badge tone="brand" className="text-micro">
                      {quickResult.aiCached ? 'AI 词条' : 'AI 释义'}
                    </Badge>
                  )}
                  {quickResult.matchedFrom && (
                    <span className="text-micro text-ink-3">
                      原形：{quickResult.matchedFrom} → {quickResult.word}
                    </span>
                  )}
                </div>

                {quickAiLoading ? (
                  <div className="flex items-center gap-2 text-fine text-ink-3">
                    <Spinner size="sm" />
                    <span>本地词典暂未收录，正在使用 AI 查词…</span>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        abortQuickAi()
                        setQuickAiLoading(false)
                      }}
                    >
                      取消
                    </Button>
                  </div>
                ) : quickResult.found ? (
                  <div className="space-y-1">
                    <p className="selectable text-fine text-ink-2">{quickResult.definition}</p>
                    {quickResult.exampleEn && (
                      <div className="flex items-start gap-2 text-caption text-ink-3">
                        <p className="selectable min-w-0 flex-1 leading-relaxed">
                          <span lang="en" className="font-serif text-ink-2">
                            {quickResult.exampleEn}
                          </span>
                          {quickResult.exampleZh ? ` · ${quickResult.exampleZh}` : ''}
                        </p>
                        <SentencePronounceButton
                          sentence={quickResult.exampleEn}
                          compact
                          className="shrink-0"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {quickAiError && <p className="text-caption text-bad">{quickAiError}</p>}
                    <Input
                      size="sm"
                      value={quickCustomDef}
                      onChange={(e) => setQuickCustomDef(e.target.value)}
                      placeholder={
                        quickResult.aiAvailable
                          ? '词典未收录，可点击右侧「AI 查词」或手动输入中文释义'
                          : '词典未收录，请输入中文释义（在设置中配置 AI 后可自动查词）'
                      }
                      aria-label="自定义中文释义"
                    />
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {quickResult.aiAvailable && !quickAiLoading && (
                  <Button
                    size="sm"
                    variant="subtle"
                    leftIcon={<SparklesIcon size="xs" />}
                    onClick={() =>
                      void handleQuickAiLookup(
                        quickQuery.trim() || quickResult.word,
                        quickResult.source === 'ai'
                      )
                    }
                  >
                    {quickResult.found
                      ? quickResult.source === 'ai'
                        ? 'AI 重查'
                        : 'AI 精解'
                      : quickAiError
                        ? '重试 AI 查词'
                        : 'AI 查词'}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="primary"
                  loading={quickAdding}
                  disabled={quickAdding || quickAiLoading}
                  onClick={() => void handleQuickAdd()}
                >
                  + 加入生词本
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    abortQuickAi()
                    setQuickAiLoading(false)
                    setQuickAiError(null)
                    setQuickResult(null)
                  }}
                >
                  收起
                </Button>
              </div>
            </div>
            )}
          </Collapsible>
        </CollapsibleSection>

        {/* 筛选与搜索栏 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="生词状态筛选">
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    'inline-flex min-h-8 items-center gap-1.5 rounded-ctl border px-3 py-1 text-fine font-medium transition-colors',
                    active
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-transparent text-ink-3 hover:bg-surface-sunken hover:text-ink'
                  )}
                >
                  <span>{tab.label}</span>
                  {tab.id === 'due' && dueItems.length > 0 && (
                    <Badge tone="brand" className="tnum px-1.5 py-0 text-micro leading-4">
                      {dueItems.length}
                    </Badge>
                  )}
                </button>
              )
            })}
          </div>

          <Input
            type="search"
            size="sm"
            aria-label="搜索生词或释义"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索单词或释义…"
            leftIcon={<SearchIcon size="sm" />}
            containerClassName="w-60"
          />
        </div>

        {/* 列表渲染 */}
        {loading && <PageLoadingState title="正在读取生词本…" />}

        {!loading && items !== null && items.length === 0 && (
          hasActiveFilter ? (
            <EmptyState
              title="没有符合条件的生词"
              hint="尝试清空搜索词或切换回全部生词查看。"
              action={
                <Button
                  size="sm"
                  variant="subtle"
                  onClick={() => {
                    setFilter('all')
                    setSearch('')
                  }}
                >
                  查看全部生词
                </Button>
              }
            />
          ) : (
            <EmptyState
              title="生词本还是空的"
              hint="在真题听力原文中选中任意单词，点击「一键加入生词本」，即可在这里管理与复习。"
              action={
                onGoLibrary ? (
                  <Button variant="primary" onClick={onGoLibrary}>
                    前往听力真题练习
                  </Button>
                ) : undefined
              }
            />
          )
        )}

        {!loading && items !== null && items.length > 0 && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {items.map((item, idx) => {
              const isDue = item.srsDueAt && new Date(item.srsDueAt).getTime() <= Date.now()
              const mastery = getMasteryInfo(item)
              return (
                <div
                  key={item.id}
                  className="rise-stagger flex"
                  style={{ '--stagger-i': idx } as CSSProperties}
                >
                <Surface
                  elevation="raised"
                  padding="md"
                  className="flex min-h-32 w-full flex-col justify-between transition-[border-color,box-shadow] duration-150 hover:border-line-strong"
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

                      <div className="shrink-0">
                        {isDue ? (
                          <Badge tone="bad">今日待复习</Badge>
                        ) : (
                          <Badge tone={mastery.badgeTone}>{mastery.label}</Badge>
                        )}
                      </div>
                    </div>

                    <p className="selectable mt-2 whitespace-pre-wrap text-body leading-relaxed text-ink-2">
                      {item.definition}
                    </p>
                    {item.sourceContext && (
                      <div className="mt-2 space-y-0.5 rounded-xs bg-surface-sunken px-2 py-1.5 text-caption">
                        <p
                          lang="en"
                          title={item.sourceContext}
                          className="selectable line-clamp-2 text-ink-3"
                        >
                          {item.sourceContext}
                        </p>
                        {item.sourceContextZh && (
                          <p
                            title={item.sourceContextZh}
                            className="selectable line-clamp-2 text-micro text-ink-4"
                          >
                            {item.sourceContextZh}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 space-y-2 border-t border-line pt-2.5">
                    <div className="h-1 w-full overflow-hidden rounded-pill bg-surface-sunken">
                      <div className={cn('h-full rounded-pill', mastery.pctClass, mastery.barClass)} />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-caption text-ink-3">
                      <span className="tnum font-mono">
                        {item.srsReps} 轮 · 间隔 {item.srsIntervalDays} 天
                      </span>
                      <Button
                        size="xs"
                        variant="ghost"
                        leftIcon={<TrashIcon size="xs" />}
                        onClick={() => setPendingDeleteItem(item)}
                        className="text-ink-3 hover:bg-bad-soft hover:text-bad"
                      >
                        移出
                      </Button>
                    </div>
                  </div>
                </Surface>
                </div>
              )
            })}
          </div>
        )}
      </div>
      )}

      {/* 原生 <dialog> 移出确认弹窗 */}
      <Dialog
        open={pendingDeleteItem !== null}
        onClose={() => {
          if (!deleting) setPendingDeleteItem(null)
        }}
        title="移出生词本"
        description="移出后该单词的 SM-2 记忆曲线记录也会同步清除。"
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={deleting}
              onClick={() => setPendingDeleteItem(null)}
            >
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={deleting}
              onClick={() => void confirmDelete()}
            >
              确认移出
            </Button>
          </>
        }
      >
        <p className="text-body leading-relaxed text-ink-2">
          确定要将单词{' '}
          <strong lang="en" className="font-serif font-semibold text-ink">
            {pendingDeleteItem?.word}
          </strong>{' '}
          从生词本中移出吗？
        </p>
      </Dialog>

      <StudyMethodModal open={methodModalOpen} onClose={() => setMethodModalOpen(false)} />

      <CustomWordbookModal
        open={customModalOpen}
        onClose={() => setCustomModalOpen(false)}
        targetBook={customModalTargetBook}
        existingCustomBooks={customBooks}
        initialImportSource={customModalInitialSource}
        onSuccess={(bookId) => {
          handleSelectBook(bookId)
          loadBooks(bookId)
          setViewTab('wordbooks')
        }}
      />

      <CustomWordbookManageModal
        open={managingBook !== null}
        book={managingBook}
        onClose={() => setManagingBookId(null)}
        onOpenBatchImport={(book) => {
          setCustomModalTargetBook(book)
          setCustomModalInitialSource('text')
          setCustomModalOpen(true)
        }}
        onBookUpdated={() => loadBooks()}
        onBookDeleted={() => {
          setManagingBookId(null)
          loadBooks()
        }}
      />
    </div>
  )
}
