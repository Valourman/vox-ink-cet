import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  VocabStudyMethod,
  WordbookCardMode,
  WordbookId,
  WordbookSessionResult,
  WordbookStudyMode,
  WordbookWordCard
} from '@shared/types/domain'
import { call, IpcError } from '../../lib/ipc'
import { swallow } from '@shared/swallow'
import { cn } from '../../lib/cn'
import {
  prefetchSentences,
  prefetchWords,
  speakWord,
  stopPronunciation,
  warmupUSVoices
} from '../../lib/pronounce'
import {
  getEffectiveShortcutLabel,
  hasOpenModal,
  hasOpenPopover,
  isImeComposing,
  isShortcutCustomized,
  isShortcutRecording,
  isTextInputTarget,
  matchesShortcut
} from '../../lib/shortcuts'
import {
  PRESET_STUDY_METHODS,
  STUDY_MODES,
  STUDY_MODE_META
} from '../../lib/study-methods'
import { useSettingsStore } from '../../stores/settings.store'
import { ContentContainer, PageHeader } from '../layout'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  Badge,
  Button,
  CheckCircleIcon,
  Dialog,
  Kbd,
  Select,
  SlidersIcon,
  SparklesIcon,
  Spinner,
  Surface,
  VolumeIcon,
  toast,
  type SelectOption
} from '../ui'
import {
  AutoPronounceToggle,
  PronounceSettingsPopover,
  SentencePronounceButton,
  USPronounceButton
} from './PronounceControls'
import SpellingTrainer from './SpellingTrainer'

const sessionIdMap = new WeakMap<WordbookSessionResult, number>()
let nextSessionId = 1

function getSessionId(session: WordbookSessionResult): number {
  let id = sessionIdMap.get(session)
  if (!id) {
    id = nextSessionId++
    sessionIdMap.set(session, id)
  }
  return id
}

interface VocabSessionPlayerProps {
  initialSession: WordbookSessionResult
  studyMethod?: VocabStudyMethod
  onExit: () => void
  onSwitchMode: (bookId: WordbookId, mode: WordbookStudyMode) => void
  onOpenMethodConfig?: () => void
  sessionKind?: 'wordbook' | 'personal'
  onSubmitPersonalReview?: (
    card: WordbookWordCard,
    rating: number,
    durationMs: number
  ) => Promise<void>
}

const MODE_SELECT_OPTIONS: readonly SelectOption[] = STUDY_MODES.map((m) => ({
  value: m,
  label: STUDY_MODE_META[m].label
}))

const FLASHCARD_RATINGS = [
  {
    key: '1',
    rating: 0,
    label: '忘光',
    sub: '重新安排',
    cls: 'border-bad/30 bg-bad-soft text-bad hover:bg-bad hover:text-bad-ink'
  },
  {
    key: '2',
    rating: 2,
    label: '模糊',
    sub: '1 天后再测',
    cls: 'border-warn/30 bg-warn-soft text-warn hover:bg-warn hover:text-warn-ink'
  },
  {
    key: '3',
    rating: 4,
    label: '认识',
    sub: '按曲线推进',
    cls: 'border-accent/30 bg-accent-soft text-accent hover:bg-accent hover:text-accent-ink'
  },
  {
    key: '4',
    rating: 5,
    label: '秒答',
    sub: '拉长间隔',
    cls: 'border-ok/30 bg-ok-soft text-ok hover:bg-ok hover:text-ok-ink'
  }
] as const

const AUTO_ADVANCE_DELAY_MS = 750

function getExampleSourceLabel(sourcePaper: string | undefined, isPersonal: boolean): string {
  const sp = sourcePaper?.trim() ?? ''
  if (sp.includes('阅读')) return '阅读真题原句'
  if (sp.includes('翻译')) return '翻译真题原句'
  if (sp.includes('考纲')) return '考纲精选例句'
  if (/^\d{4}年\d{2}月/.test(sp)) return '听力真题原句'
  if (sp) return '词书例句语境'
  if (isPersonal) return '生词语境'
  return '例句语境'
}

export default function VocabSessionPlayer({
  initialSession,
  studyMethod,
  onExit,
  onSwitchMode,
  onOpenMethodConfig,
  sessionKind = 'wordbook',
  onSubmitPersonalReview
}: VocabSessionPlayerProps): React.JSX.Element {
  const activeMethod = studyMethod ?? PRESET_STUDY_METHODS[0]
  const isPersonalSession = sessionKind === 'personal'

  const vocabAutoPronounceUS = useSettingsStore((s) => s.vocabAutoPronounceUS)
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const [activeSession, setActiveSession] = useState<WordbookSessionResult>(initialSession)
  const [queue, setQueue] = useState<WordbookWordCard[]>(initialSession.queue)
  const [index, setIndex] = useState(0)
  const [isFlipped, setIsFlipped] = useState(false)
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [pendingSwitchMode, setPendingSwitchMode] = useState<WordbookStudyMode | null>(null)
  const [addedToPersonal, setAddedToPersonal] = useState<Record<string, boolean>>({})
  const [translatingKey, setTranslatingKey] = useState<string | null>(null)
  const [stats, setStats] = useState({
    reviewed: 0,
    masteredOrCorrect: 0,
    requeued: 0,
    autoAddedWrong: 0
  })

  const cardStartedAtRef = useRef<number>(Date.now())
  const submittingRef = useRef(false)
  const autoAdvanceTimerRef = useRef<number | null>(null)
  const lastAutoSpokenKeyRef = useRef<string>('')
  const lastCardKeyRef = useRef<string>('')
  const addedToPersonalRef = useRef<Set<string>>(new Set())
  const addingToPersonalRef = useRef<Set<string>>(new Set())
  const sessionSeqRef = useRef(0)
  const mountedRef = useRef(true)
  const translateReqIdRef = useRef<string | null>(null)

  const abortTranslateExample = useCallback(() => {
    const reqId = translateReqIdRef.current
    if (!reqId) return
    translateReqIdRef.current = null
    void window.api.ai.abort(reqId).catch(swallow('vocabSession.abortTranslate'))
  }, [])

  const clearAutoAdvanceTimer = useCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current)
      autoAdvanceTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    warmupUSVoices()
    return () => {
      mountedRef.current = false
      sessionSeqRef.current += 1
      clearAutoAdvanceTimer()
      abortTranslateExample()
      stopPronunciation()
      lastAutoSpokenKeyRef.current = ''
      lastCardKeyRef.current = ''
    }
  }, [clearAutoAdvanceTimer, abortTranslateExample])

  useEffect(() => {
    sessionSeqRef.current += 1
    submittingRef.current = false
    clearAutoAdvanceTimer()
    abortTranslateExample()
    setTranslatingKey(null)
    stopPronunciation()
    lastAutoSpokenKeyRef.current = ''
    lastCardKeyRef.current = ''
    addedToPersonalRef.current.clear()
    addingToPersonalRef.current.clear()
    setAddedToPersonal({})
    setActiveSession(initialSession)
    setQueue(initialSession.queue)
    setIndex(0)
    setIsFlipped(false)
    setSelectedChoice(null)
    setSubmitting(false)
    setStats({ reviewed: 0, masteredOrCorrect: 0, requeued: 0, autoAddedWrong: 0 })
    cardStartedAtRef.current = Date.now()
  }, [initialSession, clearAutoAdvanceTimer, abortTranslateExample])

  const sessionId = getSessionId(initialSession)
  const currentCard = queue[index]
  const currentCardWord = currentCard?.word ?? null
  const isCompleted = index >= queue.length

  const effectiveMode: WordbookCardMode = currentCard
    ? initialSession.mode === 'mixed'
      ? (currentCard.cardMode ?? 'flashcard')
      : initialSession.mode
    : 'flashcard'

  const isChoiceLikeMode =
    effectiveMode === 'choice' ||
    effectiveMode === 'reverse_choice' ||
    effectiveMode === 'listen_choice'

  const isSpellingLikeMode =
    effectiveMode === 'spelling' || effectiveMode === 'context_cloze'

  useEffect(() => {
    clearAutoAdvanceTimer()
    if (!currentCardWord || isSpellingLikeMode) return
    cardStartedAtRef.current = Date.now()
    setIsFlipped(false)
    setSelectedChoice(null)
  }, [index, currentCardWord, isSpellingLikeMode, clearAutoAdvanceTimer])

  // 切词时预取后续 2 个单词发音，以及当前卡与下一张卡的例句发音（点击例句秒播）
  useEffect(() => {
    if (activeSession !== initialSession || isCompleted || queue.length === 0) return
    const upcomingWords = queue
      .slice(index + 1, index + 3)
      .map((c) => c.word)
      .filter(Boolean)
    if (upcomingWords.length > 0) {
      prefetchWords(upcomingWords)
    }
    const upcomingSentences = queue
      .slice(index, index + 2)
      .map((c) => c.exampleEn?.trim() ?? '')
      .filter(Boolean)
    if (upcomingSentences.length > 0) {
      prefetchSentences(upcomingSentences)
    }
  }, [activeSession, initialSession, isCompleted, queue, index])

  // 进卡与切词时的自动播音调度（reverse_choice 进卡不播防剧透；listen_choice 必定播报 1 遍）
  useEffect(() => {
    if (activeSession !== initialSession) return
    if (isCompleted || !currentCard) {
      stopPronunciation()
      return
    }
    const cardKey = `${sessionKind}:${getSessionId(initialSession)}:${initialSession.mode}:${effectiveMode}:${index}:${currentCard.word}`

    if (effectiveMode === 'reverse_choice') {
      if (lastCardKeyRef.current !== cardKey) {
        lastCardKeyRef.current = cardKey
        stopPronunciation()
      }
      lastAutoSpokenKeyRef.current = ''
      return
    }

    if (effectiveMode === 'listen_choice') {
      lastCardKeyRef.current = cardKey
      if (lastAutoSpokenKeyRef.current === cardKey) return
      lastAutoSpokenKeyRef.current = cardKey
      speakWord(currentCard.word, { dedupeKey: cardKey, repeat: 1 })
      return
    }

    if (!vocabAutoPronounceUS) {
      if (lastCardKeyRef.current !== cardKey) {
        lastCardKeyRef.current = cardKey
        stopPronunciation()
      }
      lastAutoSpokenKeyRef.current = ''
      return
    }

    lastCardKeyRef.current = cardKey
    if (lastAutoSpokenKeyRef.current === cardKey) return
    lastAutoSpokenKeyRef.current = cardKey
    speakWord(currentCard.word, { dedupeKey: cardKey })
  }, [
    vocabAutoPronounceUS,
    activeSession,
    initialSession,
    sessionKind,
    effectiveMode,
    isCompleted,
    index,
    currentCard
  ])

  const advance = useCallback(() => {
    clearAutoAdvanceTimer()
    abortTranslateExample()
    setTranslatingKey(null)
    setIndex((i) => i + 1)
    setIsFlipped(false)
    setSelectedChoice(null)
    cardStartedAtRef.current = Date.now()
  }, [clearAutoAdvanceTimer, abortTranslateExample])

  const addCardToPersonal = useCallback(
    async (card: WordbookWordCard, reason: 'manual' | 'wrong'): Promise<void> => {
      if (isPersonalSession) return
      const key = card.word
      const reqSeq = sessionSeqRef.current
      if (addedToPersonalRef.current.has(key) || addingToPersonalRef.current.has(key)) return
      addingToPersonalRef.current.add(key)
      try {
        await call(() =>
          window.api.vocab.add({
            word: card.word,
            phonetic: card.phonetic || null,
            definition: card.definition,
            sourceContext: card.exampleEn || null,
            sourceContextZh: card.exampleZh || null
          })
        )
        if (!mountedRef.current || sessionSeqRef.current !== reqSeq) return
        addedToPersonalRef.current.add(key)
        setAddedToPersonal((prev) => ({ ...prev, [key]: true }))
        if (reason === 'wrong') {
          setStats((s) => ({ ...s, autoAddedWrong: s.autoAddedWrong + 1 }))
          toast.info(`已自动将错词「${card.word}」加入生词本`, { durationMs: 2200 })
        } else {
          toast.success('已加入「我的生词本」')
        }
      } catch (e) {
        if (mountedRef.current && sessionSeqRef.current === reqSeq) {
          toast.error(`加入生词本失败：${e instanceof Error ? e.message : String(e)}`)
        }
      } finally {
        if (sessionSeqRef.current === reqSeq) {
          addingToPersonalRef.current.delete(key)
        }
      }
    },
    [isPersonalSession]
  )

  const submitReview = useCallback(
    async (rating: number, isFailed = false) => {
      if (!currentCard || submittingRef.current || submitting) return
      clearAutoAdvanceTimer()
      const reqSeq = sessionSeqRef.current
      const card = currentCard
      const currentIdx = index
      submittingRef.current = true
      setSubmitting(true)
      const elapsed = Math.min(600_000, Math.max(1000, Date.now() - cardStartedAtRef.current))
      try {
        if (isPersonalSession && onSubmitPersonalReview) {
          await onSubmitPersonalReview(card, rating, elapsed)
        } else {
          await call(() =>
            window.api.vocab.submitBookReview({
              bookId: card.bookId,
              word: card.word,
              rating,
              durationMs: elapsed,
              srsPreset: activeMethod.srsPreset
            })
          )
        }
        if (!mountedRef.current || sessionSeqRef.current !== reqSeq) return

        if (isFailed && activeMethod.autoAddWrongToPersonal && !isPersonalSession) {
          void addCardToPersonal(card, 'wrong')
        }

        const shouldRequeue = isFailed && activeMethod.requeuePolicy !== 'none'
        if (shouldRequeue) {
          setQueue((prev) => {
            if (activeMethod.requeuePolicy === 'immediate') {
              const insertAt = Math.min(prev.length, currentIdx + 3)
              const next = [...prev]
              next.splice(insertAt, 0, card)
              return next
            }
            return [...prev, card]
          })
          setStats((s) => ({ ...s, reviewed: s.reviewed + 1, requeued: s.requeued + 1 }))
        } else {
          setStats((s) => ({
            ...s,
            reviewed: s.reviewed + 1,
            masteredOrCorrect: s.masteredOrCorrect + (rating >= 3 ? 1 : 0)
          }))
        }
        advance()
      } catch (e) {
        if (mountedRef.current && sessionSeqRef.current === reqSeq) {
          toast.error(`提交学习进度失败：${e instanceof Error ? e.message : String(e)}`)
        }
      } finally {
        if (sessionSeqRef.current === reqSeq) {
          submittingRef.current = false
        }
        if (mountedRef.current && sessionSeqRef.current === reqSeq) {
          setSubmitting(false)
        }
      }
    },
    [
      currentCard,
      submitting,
      clearAutoAdvanceTimer,
      index,
      isPersonalSession,
      onSubmitPersonalReview,
      activeMethod.srsPreset,
      activeMethod.autoAddWrongToPersonal,
      activeMethod.requeuePolicy,
      addCardToPersonal,
      advance
    ]
  )

  const handleMarkFamiliar = useCallback(async () => {
    if (isPersonalSession || !currentCard || submittingRef.current || submitting) return
    clearAutoAdvanceTimer()
    const reqSeq = sessionSeqRef.current
    const card = currentCard
    submittingRef.current = true
    setSubmitting(true)
    try {
      await call(() => window.api.vocab.markFamiliar(card.bookId, card.word))
      if (!mountedRef.current || sessionSeqRef.current !== reqSeq) return
      toast.success(`已将 "${card.word}" 标熟跳过`)
      setStats((s) => ({
        ...s,
        reviewed: s.reviewed + 1,
        masteredOrCorrect: s.masteredOrCorrect + 1
      }))
      advance()
    } catch (e) {
      if (mountedRef.current && sessionSeqRef.current === reqSeq) {
        toast.error(`标熟失败：${e instanceof Error ? e.message : String(e)}`)
      }
    } finally {
      if (sessionSeqRef.current === reqSeq) {
        submittingRef.current = false
      }
      if (mountedRef.current && sessionSeqRef.current === reqSeq) {
        setSubmitting(false)
      }
    }
  }, [isPersonalSession, currentCard, submitting, clearAutoAdvanceTimer, advance])

  const handleAddToPersonal = async (): Promise<void> => {
    if (!currentCard || isPersonalSession) return
    await addCardToPersonal(currentCard, 'manual')
  }

  const handlePickChoice = useCallback(
    (chosenWord: string) => {
      if (!currentCard || selectedChoice !== null || submittingRef.current || submitting) return
      clearAutoAdvanceTimer()
      setSelectedChoice(chosenWord)
      const isRight = chosenWord === currentCard.word

      if (effectiveMode === 'reverse_choice') {
        speakWord(currentCard.word)
      }

      if (!isRight && activeMethod.autoAddWrongToPersonal && !isPersonalSession) {
        void addCardToPersonal(currentCard, 'wrong')
      }

      if (isRight && activeMethod.autoAdvanceOnCorrect) {
        const reqSeq = sessionSeqRef.current
        const cardWord = currentCard.word
        const cardIndex = index
        autoAdvanceTimerRef.current = window.setTimeout(() => {
          autoAdvanceTimerRef.current = null
          if (!mountedRef.current || sessionSeqRef.current !== reqSeq) return
          if (submittingRef.current) return
          if (cardIndex !== index || currentCard.word !== cardWord) return
          void submitReview(4, false)
        }, AUTO_ADVANCE_DELAY_MS)
      }
    },
    [
      currentCard,
      selectedChoice,
      submitting,
      clearAutoAdvanceTimer,
      effectiveMode,
      activeMethod.autoAddWrongToPersonal,
      activeMethod.autoAdvanceOnCorrect,
      isPersonalSession,
      addCardToPersonal,
      index,
      submitReview
    ]
  )

  const handleConfirmChoiceNext = useCallback(() => {
    if (!currentCard || selectedChoice === null || submittingRef.current || submitting) return
    clearAutoAdvanceTimer()
    const isRight = selectedChoice === currentCard.word
    void submitReview(isRight ? 4 : 1, !isRight)
  }, [currentCard, selectedChoice, submitting, clearAutoAdvanceTimer, submitReview])

  // 键盘快捷键支持
  useEffect(() => {
    if (isCompleted || !currentCard) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (isImeComposing(e) || isShortcutRecording() || hasOpenModal() || hasOpenPopover()) return

      if (isSpellingLikeMode) return
      if (isTextInputTarget(e.target)) return

      const custom = useSettingsStore.getState().customShortcuts

      if (matchesShortcut(e, 'vocab.pronounce', custom)) {
        // 中译英作答前禁止按发音键剧透单词
        if (effectiveMode === 'reverse_choice' && selectedChoice === null) return
        e.preventDefault()
        speakWord(currentCard.word)
        return
      }

      if (!isPersonalSession && matchesShortcut(e, 'vocab.markFamiliar', custom)) {
        e.preventDefault()
        void handleMarkFamiliar()
        return
      }

      if (effectiveMode === 'flashcard') {
        if (!isFlipped && matchesShortcut(e, 'vocab.flipOrNext', custom)) {
          e.preventDefault()
          setIsFlipped(true)
          return
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return
        if (isFlipped) {
          const hit = FLASHCARD_RATINGS.find((r) => r.key === e.key)
          if (hit) {
            e.preventDefault()
            void submitReview(hit.rating, hit.rating === 0)
          }
        }
      } else if (isChoiceLikeMode) {
        if (selectedChoice !== null) {
          const matchedFlipOrNext = matchesShortcut(e, 'vocab.flipOrNext', custom)
          const matchedDefaultArrowRight =
            !isShortcutCustomized('vocab.flipOrNext', custom) &&
            e.key === 'ArrowRight' &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey
          if (matchedFlipOrNext || matchedDefaultArrowRight) {
            e.preventDefault()
            handleConfirmChoiceNext()
          }
          return
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return
        if (currentCard.choices && currentCard.choices.length > 0) {
          const idx = ['1', '2', '3', '4'].indexOf(e.key)
          if (idx >= 0 && currentCard.choices[idx]) {
            e.preventDefault()
            handlePickChoice(currentCard.choices[idx]!.word)
          }
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    isCompleted,
    currentCard,
    effectiveMode,
    isSpellingLikeMode,
    isChoiceLikeMode,
    isPersonalSession,
    isFlipped,
    selectedChoice,
    handleMarkFamiliar,
    submitReview,
    handlePickChoice,
    handleConfirmChoiceNext
  ])

  const pronounceLabel = getEffectiveShortcutLabel('vocab.pronounce', customShortcuts, '')
  const familiarLabel = getEffectiveShortcutLabel('vocab.markFamiliar', customShortcuts, '')
  const flipOrNextLabel = getEffectiveShortcutLabel('vocab.flipOrNext', customShortcuts, '')
  const flipOrNextCustomized = isShortcutCustomized('vocab.flipOrNext', customShortcuts)
  const choiceNextHint = flipOrNextLabel ? (
    flipOrNextCustomized ? (
      <Kbd>{flipOrNextLabel}</Kbd>
    ) : (
      <>
        <Kbd>Enter</Kbd> / <Kbd>Space</Kbd>
      </>
    )
  ) : null

  const handleTranslateCurrentExample = useCallback(async (): Promise<void> => {
    if (!currentCard?.exampleEn || translatingKey !== null) return
    const exampleEn = currentCard.exampleEn.trim()
    if (!exampleEn) return
    const key = `${index}:${currentCard.word}`
    const reqSeq = sessionSeqRef.current
    const reqId = `vsp_exzh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    abortTranslateExample()
    translateReqIdRef.current = reqId
    setTranslatingKey(key)
    try {
      const res = await call(() =>
        window.api.vocab.translateExample({
          word: currentCard.word,
          exampleEn,
          vocabId: currentCard.personalId,
          bookId: isPersonalSession ? undefined : currentCard.bookId,
          requestId: reqId
        })
      )
      if (!mountedRef.current || sessionSeqRef.current !== reqSeq || translateReqIdRef.current !== reqId) {
        return
      }
      setQueue((prev) =>
        prev.map((c) =>
          c.word === currentCard.word && c.exampleEn === currentCard.exampleEn
            ? { ...c, exampleZh: res.exampleZh }
            : c
        )
      )
    } catch (e) {
      if (!mountedRef.current || sessionSeqRef.current !== reqSeq || translateReqIdRef.current !== reqId) {
        return
      }
      if (e instanceof IpcError && e.code === 'ABORTED') return
      toast.error(`补全译文失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      if (translateReqIdRef.current === reqId) {
        translateReqIdRef.current = null
      }
      if (mountedRef.current && sessionSeqRef.current === reqSeq) {
        setTranslatingKey((cur) => (cur === key ? null : cur))
      }
    }
  }, [currentCard, index, isPersonalSession, translatingKey, abortTranslateExample])

  const renderExampleCard = (showZh: boolean): React.JSX.Element | null => {
    if (!currentCard?.exampleEn) return null
    const cardTranslateKey = `${index}:${currentCard.word}`
    const isTranslating = translatingKey === cardTranslateKey
    return (
      <div className="rise-subtle space-y-1.5 rounded-ctl border border-line bg-surface-sunken/70 p-3.5 text-left">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-micro uppercase tracking-wider text-accent">
            {getExampleSourceLabel(currentCard.sourcePaper, isPersonalSession)}
          </span>
          <div className="flex items-center gap-2">
            {currentCard.sourcePaper && (
              <span className="text-micro text-ink-3">{currentCard.sourcePaper}</span>
            )}
            <SentencePronounceButton sentence={currentCard.exampleEn} />
          </div>
        </div>
        <p lang="en" className="selectable font-serif text-body leading-relaxed text-ink">
          {currentCard.exampleEn}
        </p>
        {showZh &&
          (currentCard.exampleZh ? (
            <p className="selectable text-fine text-ink-3">{currentCard.exampleZh}</p>
          ) : (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-micro text-ink-4">该例句暂无中文译文</span>
              <button
                type="button"
                disabled={isTranslating}
                onClick={() => void handleTranslateCurrentExample()}
                className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface px-2.5 py-0.5 text-micro font-medium text-ink-2 transition-colors hover:border-accent/50 hover:text-accent disabled:opacity-60"
              >
                {isTranslating ? (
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
          ))}
      </div>
    )
  }

  const renderChoiceFooter = (): React.JSX.Element => {
    const isRight = selectedChoice === currentCard?.word
    return (
      <div className="rise-subtle flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          {isRight ? (
            <>
              <Badge tone="ok">回答正确</Badge>
              {activeMethod.autoAdvanceOnCorrect ? (
                <span className="text-caption text-ink-3">即将自动进入下一题…</span>
              ) : (
                choiceNextHint && (
                  <span className="text-caption text-ink-3">
                    按 {choiceNextHint} 进入下一个
                  </span>
                )
              )}
            </>
          ) : (
            <>
              <Badge tone="bad">回答有误</Badge>
              <span className="text-caption text-ink-3">
                {activeMethod.requeuePolicy !== 'none' ? '已安排本轮重刷' : '已记录本次作答'}
                {choiceNextHint ? <> · 按 {choiceNextHint} 继续</> : null}
              </span>
            </>
          )}
        </div>

        <Button
          variant="primary"
          size="md"
          loading={submitting}
          disabled={submitting}
          rightIcon={<ArrowRightIcon size="sm" />}
          onClick={handleConfirmChoiceNext}
        >
          {isRight && index + 1 >= queue.length ? '完成本轮' : '下一个'}
        </Button>
      </div>
    )
  }

  const renderEmptyChoicesFallback = (): React.JSX.Element => (
    <div className="space-y-4 rounded-ctl border border-dashed border-line-strong bg-surface-sunken/50 p-5 text-center">
      <p className="text-fine text-ink-3">
        当前词库条目数量较少，暂无法生成干扰选项。你可以直接自评掌握度：
      </p>
      <p className="text-title font-medium text-ink">{currentCard?.definition}</p>
      <div className="flex justify-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={submitting}
          onClick={() => void submitReview(1, true)}
        >
          还不熟 · 需巩固
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={submitting}
          onClick={() => void submitReview(4, false)}
        >
          已掌握 · 下一词
        </Button>
      </div>
    </div>
  )

  return (
    <ContentContainer width="read" className="rise space-y-4">
      <PageHeader
        eyebrow={isPersonalSession ? '06 · PERSONAL VOCAB TRAINER' : '06 · WORDBOOK TRAINER'}
        title={initialSession.book.title}
        aside={!isCompleted ? `${index + 1} / ${queue.length}` : '已完成'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {onOpenMethodConfig ? (
              <button
                type="button"
                onClick={() => {
                  clearAutoAdvanceTimer()
                  onOpenMethodConfig()
                }}
                title="点击配置或切换背词学习方法"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-pill border border-accent/35 bg-accent-soft/80 px-2.5 text-caption font-medium text-accent transition-colors hover:border-accent/60 hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40"
              >
                <SlidersIcon size="xs" />
                <span className="max-w-28 truncate">{activeMethod.name}</span>
              </button>
            ) : (
              <Badge tone="brand">{activeMethod.name}</Badge>
            )}
            <PronounceSettingsPopover />
            <AutoPronounceToggle
              onEnable={() => {
                if (
                  !isCompleted &&
                  currentCard &&
                  (effectiveMode !== 'reverse_choice' || selectedChoice !== null)
                ) {
                  speakWord(currentCard.word)
                }
              }}
            />
            <Select
              aria-label="切换训练模式"
              size="sm"
              containerClassName="w-32 shrink-0"
              options={MODE_SELECT_OPTIONS}
              value={initialSession.mode}
              onChange={(e) => {
                const nextMode = e.target.value as WordbookStudyMode
                if (nextMode === initialSession.mode) return
                clearAutoAdvanceTimer()
                if (!isCompleted && stats.reviewed >= 1) {
                  setPendingSwitchMode(nextMode)
                  return
                }
                onSwitchMode(initialSession.book.id, nextMode)
              }}
            />
            <Button
              variant="subtle"
              size="sm"
              leftIcon={<ArrowLeftIcon size="sm" />}
              onClick={() => {
                clearAutoAdvanceTimer()
                stopPronunciation()
                onExit()
              }}
            >
              {isPersonalSession ? '返回生词本' : '返回词书'}
            </Button>
          </div>
        }
      />

      {queue.length === 0 || isCompleted ? (
        <Surface
          elevation="raised"
          padding="lg"
          className="rise-subtle flex min-h-96 flex-col items-center justify-center py-12 text-center"
        >
          <div className="pop-in mb-4 flex h-14 w-14 items-center justify-center rounded-pill border border-ok/30 bg-ok-soft text-ok">
            <CheckCircleIcon size="lg" />
          </div>
          <h2 className="text-heading font-semibold text-ink">
            {queue.length === 0 ? '今日学习任务已清零' : '本轮词汇训练已完成'}
          </h2>
          <p className="mt-2 max-w-md text-body text-ink-3">
            {queue.length === 0
              ? '当前队列暂无待练词条。你可以返回调整学习方法或选择其他词书。'
              : `本轮共巩固 ${stats.reviewed} 词次（通过 ${stats.masteredOrCorrect} 词，错词重刷 ${stats.requeued} 次${stats.autoAddedWrong > 0 ? `，${stats.autoAddedWrong} 个错词已自动加入生词本` : ''}），记忆曲线已自动刷新下次复习间隔。`}
          </p>
          <div className="mt-6 flex gap-3">
            <Button variant="primary" onClick={onExit}>
              {isPersonalSession ? '返回我的生词本' : '返回词汇中心'}
            </Button>
          </div>
        </Surface>
      ) : (
        currentCard && (
          <Surface
            elevation="raised"
            padding="lg"
            className="flex min-h-96 flex-col justify-between"
          >
            {/* 顶部进度与词头标签 */}
            <div className="mb-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-ink-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {isPersonalSession ? (
                    <Badge tone="brand">生词强化</Badge>
                  ) : (
                    <Badge tone={currentCard.isNew ? 'brand' : 'warn'}>
                      {currentCard.isNew ? '今日新词' : `复习 · 第 ${currentCard.srsReps} 轮`}
                    </Badge>
                  )}
                  {initialSession.mode === 'mixed' && (
                    <Badge tone="brand">{STUDY_MODE_META[effectiveMode].label}</Badge>
                  )}
                  {currentCard.examFreq > 0 && (
                    <Badge tone="neutral" className="tnum">
                      真题出现 {currentCard.examFreq} 次
                    </Badge>
                  )}
                  {currentCard.pos && currentCard.pos !== 'other' && (
                    <Badge tone="neutral">{currentCard.pos}</Badge>
                  )}
                </div>

                {!isPersonalSession && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={!!addedToPersonal[currentCard.word]}
                      onClick={() => void handleAddToPersonal()}
                    >
                      {addedToPersonal[currentCard.word] ? '已入生词本' : '+ 生词本'}
                    </Button>
                    {!isSpellingLikeMode && (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={submitting}
                        onClick={() => void handleMarkFamiliar()}
                        title={familiarLabel ? `太简单直接跳过 (${familiarLabel})` : '太简单直接跳过'}
                      >
                        {familiarLabel ? `标熟 (${familiarLabel})` : '标熟'}
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-pill bg-surface-sunken">
                <div
                  className="h-full rounded-pill bg-accent transition-[width] duration-200"
                  style={{ width: `${Math.round(((index + 1) / queue.length) * 100)}%` }}
                />
              </div>
            </div>

            {/* 模式 1：记忆卡片 */}
            {effectiveMode === 'flashcard' && (
              <div
                key={`${sessionId}-${index}-${currentCard.word}-flash`}
                className="card-slide-in flex flex-1 flex-col justify-between text-center"
              >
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
                  {currentCard.phonetic && (isFlipped || activeMethod.showPhoneticOnFront) && (
                    <p className="selectable mt-1 font-mono text-body text-ink-3">
                      {currentCard.phonetic}
                    </p>
                  )}
                  {!isFlipped && activeMethod.showExampleOnFront && currentCard.exampleEn && (
                    <div className="mx-auto mt-5 max-w-xl">{renderExampleCard(false)}</div>
                  )}
                </div>

                {isFlipped ? (
                  <div className="rise my-6 space-y-4 border-t border-line pt-5 text-left">
                    <div>
                      <p className="font-mono text-caption uppercase tracking-wider text-ink-3">
                        释义
                      </p>
                      <p className="selectable mt-1 text-title font-medium leading-relaxed text-ink">
                        {currentCard.definition}
                      </p>
                    </div>
                    {renderExampleCard(true)}
                  </div>
                ) : (
                  <div className="my-10 flex flex-col items-center gap-2.5">
                    <Button
                      variant="outline"
                      size="lg"
                      onClick={() => {
                        setIsFlipped(true)
                      }}
                    >
                      显示释义与真题例句
                    </Button>
                    {(flipOrNextLabel || pronounceLabel || (!isPersonalSession && familiarLabel)) && (
                      <span className="flex flex-wrap items-center justify-center gap-1.5 text-caption text-ink-3">
                        {flipOrNextLabel && (
                          <>
                            按 <Kbd>{flipOrNextCustomized ? flipOrNextLabel : 'Space'}</Kbd> 翻面
                          </>
                        )}
                        {flipOrNextLabel &&
                          (pronounceLabel || (!isPersonalSession && familiarLabel)) &&
                          ' · '}
                        {pronounceLabel && (
                          <>
                            <Kbd>{pronounceLabel}</Kbd> 重播发音
                          </>
                        )}
                        {pronounceLabel && !isPersonalSession && familiarLabel && ' · '}
                        {!isPersonalSession && familiarLabel && (
                          <>
                            <Kbd>{familiarLabel}</Kbd> 标熟跳过
                          </>
                        )}
                      </span>
                    )}
                  </div>
                )}

                {isFlipped && (
                  <div className="rise-subtle mt-auto border-t border-line pt-4">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {FLASHCARD_RATINGS.map((r) => (
                        <button
                          key={r.key}
                          type="button"
                          disabled={submitting}
                          onClick={() => void submitReview(r.rating, r.rating === 0)}
                          className={cn(
                            'flex min-h-14 flex-col items-center justify-center rounded-ctl border px-2 py-2 transition-[transform,color,background-color] duration-150 motion-safe:hover:-translate-y-0.5 disabled:opacity-50',
                            r.cls
                          )}
                        >
                          <span className="text-body font-semibold">
                            <Kbd className="mr-1 text-micro">{r.key}</Kbd>
                            {r.label}
                          </span>
                          <span className="mt-0.5 text-micro opacity-80">{r.sub}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 模式 2：看词选义（英译中四选一） */}
            {effectiveMode === 'choice' && (
              <div
                key={`${sessionId}-${index}-${currentCard.word}-choice`}
                className="card-slide-in flex flex-1 flex-col justify-between space-y-6"
              >
                <div className="pt-4 text-center">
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
                    <p className="mt-1 font-mono text-body text-ink-3">{currentCard.phonetic}</p>
                  )}
                </div>

                {currentCard.choices && currentCard.choices.length > 0 ? (
                  <div className="space-y-2.5">
                    {currentCard.choices.map((opt, idx) => {
                      const isPicked = selectedChoice === opt.word
                      const isAnswer = opt.word === currentCard.word
                      const showResult = selectedChoice !== null

                      return (
                        <button
                          key={`${opt.word}-${idx}`}
                          type="button"
                          disabled={showResult || submitting}
                          onClick={() => handlePickChoice(opt.word)}
                          className={cn(
                            'flex w-full items-center gap-3 rounded-ctl border px-4 py-3 text-left transition-colors',
                            !showResult &&
                              'border-line bg-surface-sunken/50 hover:border-accent hover:bg-accent-soft/40',
                            showResult && isAnswer && 'border-ok bg-ok-soft text-ok',
                            showResult && isPicked && !isAnswer && 'border-bad bg-bad-soft text-bad',
                            showResult && !isPicked && !isAnswer && 'border-line opacity-55'
                          )}
                        >
                          <Kbd className="shrink-0 font-mono">{idx + 1}</Kbd>
                          <span className="flex-1 text-body leading-snug text-ink">
                            {opt.definition}
                          </span>
                        </button>
                      )
                    })}

                    {selectedChoice === null ? (
                      <p className="pt-1 text-center text-caption text-ink-3">
                        按 <Kbd>1</Kbd>–<Kbd>{currentCard.choices.length}</Kbd> 快速作答
                        {activeMethod.autoAddWrongToPersonal && !isPersonalSession
                          ? '（答错自动入生词本）'
                          : ''}
                        {pronounceLabel && (
                          <>
                            {' '}
                            · <Kbd>{pronounceLabel}</Kbd> 重播发音
                          </>
                        )}
                        {!isPersonalSession && familiarLabel && (
                          <>
                            {' '}
                            · <Kbd>{familiarLabel}</Kbd> 标熟跳过
                          </>
                        )}
                      </p>
                    ) : (
                      <div className="space-y-3 pt-2">
                        {renderExampleCard(true)}
                        {renderChoiceFooter()}
                      </div>
                    )}
                  </div>
                ) : (
                  renderEmptyChoicesFallback()
                )}
              </div>
            )}

            {/* 模式 3：看义选词（中译英四选一） */}
            {effectiveMode === 'reverse_choice' && (
              <div
                key={`${sessionId}-${index}-${currentCard.word}-reverse`}
                className="card-slide-in flex flex-1 flex-col justify-between space-y-6"
              >
                <div className="space-y-2 pt-4 text-center">
                  <div className="flex items-center justify-center gap-2">
                    <Badge tone="brand">看义选词</Badge>
                    {currentCard.pos && currentCard.pos !== 'other' && (
                      <Badge tone="neutral">{currentCard.pos}</Badge>
                    )}
                  </div>
                  <p className="mx-auto max-w-xl text-heading font-semibold leading-relaxed text-ink">
                    {currentCard.definition}
                  </p>

                  {selectedChoice !== null && (
                    <div className="rise-subtle flex flex-wrap items-center justify-center gap-2 pt-2">
                      <span
                        lang="en"
                        className="selectable font-serif text-title font-semibold text-ink"
                      >
                        {currentCard.word}
                      </span>
                      {currentCard.phonetic && (
                        <span className="font-mono text-body text-ink-3">
                          {currentCard.phonetic}
                        </span>
                      )}
                      <USPronounceButton
                        word={currentCard.word}
                        shortcutHint={pronounceLabel || undefined}
                      />
                    </div>
                  )}
                </div>

                {currentCard.choices && currentCard.choices.length > 0 ? (
                  <div className="space-y-2.5">
                    {currentCard.choices.map((opt, idx) => {
                      const isPicked = selectedChoice === opt.word
                      const isAnswer = opt.word === currentCard.word
                      const showResult = selectedChoice !== null

                      return (
                        <button
                          key={`${opt.word}-${idx}`}
                          type="button"
                          disabled={showResult || submitting}
                          onClick={() => handlePickChoice(opt.word)}
                          className={cn(
                            'flex w-full items-center justify-between gap-3 rounded-ctl border px-4 py-3 text-left transition-colors',
                            !showResult &&
                              'border-line bg-surface-sunken/50 hover:border-accent hover:bg-accent-soft/40',
                            showResult && isAnswer && 'border-ok bg-ok-soft text-ok',
                            showResult && isPicked && !isAnswer && 'border-bad bg-bad-soft text-bad',
                            showResult && !isPicked && !isAnswer && 'border-line opacity-55'
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <Kbd className="shrink-0 font-mono">{idx + 1}</Kbd>
                            <span
                              lang="en"
                              className="font-serif text-title font-medium text-ink"
                            >
                              {opt.word}
                            </span>
                          </div>
                          {showResult && (
                            <span className="max-w-xs truncate text-caption text-ink-3">
                              {opt.definition}
                            </span>
                          )}
                        </button>
                      )
                    })}

                    {selectedChoice === null ? (
                      <p className="pt-1 text-center text-caption text-ink-3">
                        按 <Kbd>1</Kbd>–<Kbd>{currentCard.choices.length}</Kbd> 选择对应英文单词（选完后自动播音并揭示例句）
                        {!isPersonalSession && familiarLabel && (
                          <>
                            {' '}
                            · <Kbd>{familiarLabel}</Kbd> 标熟跳过
                          </>
                        )}
                      </p>
                    ) : (
                      <div className="space-y-3 pt-2">
                        {renderExampleCard(true)}
                        {renderChoiceFooter()}
                      </div>
                    )}
                  </div>
                ) : (
                  renderEmptyChoicesFallback()
                )}
              </div>
            )}

            {/* 模式 4：听音辨义 */}
            {effectiveMode === 'listen_choice' && (
              <div
                key={`${sessionId}-${index}-${currentCard.word}-listen`}
                className="card-slide-in flex flex-1 flex-col justify-between space-y-6"
              >
                <div className="pt-4 text-center">
                  {selectedChoice === null ? (
                    <div className="flex flex-col items-center gap-3">
                      <button
                        type="button"
                        onClick={() => speakWord(currentCard.word)}
                        aria-label="播放单词发音"
                        className="group flex h-20 w-20 items-center justify-center rounded-pill border-2 border-accent/40 bg-accent-soft text-accent shadow-sm transition-[transform,background-color,border-color,color] motion-safe:hover:scale-105 hover:border-accent hover:bg-accent hover:text-accent-ink motion-safe:active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40"
                      >
                        <VolumeIcon size="lg" />
                      </button>
                      <div className="space-y-1">
                        <p className="text-body font-medium text-ink">听音辨义</p>
                        <p className="text-caption text-ink-3">
                          点击按钮重播发音
                          {pronounceLabel && (
                            <>
                              {' '}
                              · 或按 <Kbd>{pronounceLabel}</Kbd> 重播
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="rise-subtle space-y-1">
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
                        <p className="selectable font-mono text-body text-ink-3">
                          {currentCard.phonetic}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {currentCard.choices && currentCard.choices.length > 0 ? (
                  <div className="space-y-2.5">
                    {currentCard.choices.map((opt, idx) => {
                      const isPicked = selectedChoice === opt.word
                      const isAnswer = opt.word === currentCard.word
                      const showResult = selectedChoice !== null

                      return (
                        <button
                          key={`${opt.word}-${idx}`}
                          type="button"
                          disabled={showResult || submitting}
                          onClick={() => handlePickChoice(opt.word)}
                          className={cn(
                            'flex w-full items-center gap-3 rounded-ctl border px-4 py-3 text-left transition-colors',
                            !showResult &&
                              'border-line bg-surface-sunken/50 hover:border-accent hover:bg-accent-soft/40',
                            showResult && isAnswer && 'border-ok bg-ok-soft text-ok',
                            showResult && isPicked && !isAnswer && 'border-bad bg-bad-soft text-bad',
                            showResult && !isPicked && !isAnswer && 'border-line opacity-55'
                          )}
                        >
                          <Kbd className="shrink-0 font-mono">{idx + 1}</Kbd>
                          <span className="flex-1 text-body leading-snug text-ink">
                            {opt.definition}
                          </span>
                        </button>
                      )
                    })}

                    {selectedChoice === null ? (
                      <p className="pt-1 text-center text-caption text-ink-3">
                        按 <Kbd>1</Kbd>–<Kbd>{currentCard.choices.length}</Kbd> 根据发音选择词义
                        {!isPersonalSession && familiarLabel && (
                          <>
                            {' '}
                            · <Kbd>{familiarLabel}</Kbd> 标熟跳过
                          </>
                        )}
                      </p>
                    ) : (
                      <div className="space-y-3 pt-2">
                        {renderExampleCard(true)}
                        {renderChoiceFooter()}
                      </div>
                    )}
                  </div>
                ) : (
                  renderEmptyChoicesFallback()
                )}
              </div>
            )}

            {/* 模式 5 & 6：拼写默写 / 语境填空 */}
            {isSpellingLikeMode && (
              <SpellingTrainer
                key={`${sessionId}-${index}-${effectiveMode}-${currentCard.word}`}
                card={currentCard}
                variant={effectiveMode === 'context_cloze' ? 'cloze' : 'spelling'}
                submitting={submitting}
                onComplete={(rating) => void submitReview(rating, rating < 3)}
                onMarkFamiliar={
                  isPersonalSession ? undefined : () => void handleMarkFamiliar()
                }
                onTranslateExample={
                  currentCard.exampleEn && !currentCard.exampleZh
                    ? () => void handleTranslateCurrentExample()
                    : undefined
                }
                translatingExample={translatingKey === `${index}:${currentCard.word}`}
              />
            )}
          </Surface>
        )
      )}

      <Dialog
        open={pendingSwitchMode !== null}
        onClose={() => setPendingSwitchMode(null)}
        size="sm"
        title="切换背词模式？"
        description={`本轮已练 ${stats.reviewed} 词（已记录到学习进度），切换模式将按新模式重新载入待学队列。`}
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setPendingSwitchMode(null)}>
              继续当前模式
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                const targetMode = pendingSwitchMode
                setPendingSwitchMode(null)
                if (targetMode) onSwitchMode(initialSession.book.id, targetMode)
              }}
            >
              确认切换
            </Button>
          </>
        }
      >
        <p className="text-body leading-relaxed text-ink-2">
          确定要切换到「
          <strong className="font-semibold text-ink">
            {pendingSwitchMode ? (STUDY_MODE_META[pendingSwitchMode]?.label ?? '') : ''}
          </strong>
          」吗？
        </p>
      </Dialog>
    </ContentContainer>
  )
}
