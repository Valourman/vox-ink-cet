import { useCallback, useEffect, useRef, useState } from 'react'
import type { VocabItem } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import { call, IpcError } from '../../lib/ipc'
import { speakUSWord, stopPronunciation } from '../../lib/pronounce'
import {
  hasOpenModal,
  hasOpenPopover,
  isImeComposing,
  isShortcutRecording,
  isTextInputTarget,
  matchesShortcut
} from '../../lib/shortcuts'
import { runViewTransition } from '../../lib/view-transition'
import { useSettingsStore } from '../../stores/settings.store'
import { toast } from '../../components/ui'

export interface UsePersonalReviewSessionOptions {
  /** 退出复习后刷新生词列表 */
  onExitReload: () => void
  /** AI 补全例句译文后同步更新外部列表中的对应条目 */
  onExampleTranslated?: (vocabId: number, exampleZh: string) => void
}

export interface UsePersonalReviewSessionResult {
  reviewing: boolean
  reviewQueue: VocabItem[]
  reviewIndex: number
  isFlipped: boolean
  setIsFlipped: (flipped: boolean) => void
  ratingSubmitting: boolean
  reviewTranslatingId: number | null
  startReview: (queue: VocabItem[]) => void
  exitReview: () => void
  handleTranslateReviewExample: (item: VocabItem) => Promise<void>
  handleReviewRating: (rating: number) => Promise<void>
}

/** 管理生词本经典卡片翻转复习会话（队列、翻面、自动发音防重、AI 例句补译、SM-2 评分与快捷键） */
export function usePersonalReviewSession({
  onExitReload,
  onExampleTranslated
}: UsePersonalReviewSessionOptions): UsePersonalReviewSessionResult {
  const vocabAutoPronounceUS = useSettingsStore((s) => s.vocabAutoPronounceUS)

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
  const mountedRef = useRef(true)

  const onExitReloadRef = useRef(onExitReload)
  onExitReloadRef.current = onExitReload
  const onExampleTranslatedRef = useRef(onExampleTranslated)
  onExampleTranslatedRef.current = onExampleTranslated

  const abortReviewTranslate = useCallback(() => {
    const reqId = reviewTranslateReqIdRef.current
    if (!reqId) return
    reviewTranslateReqIdRef.current = null
    void window.api.ai.abort(reqId).catch(swallow('vocabPage.abortReviewTranslate'))
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortReviewTranslate()
      stopPronunciation()
      lastAutoSpokenReviewKeyRef.current = ''
      lastReviewCardKeyRef.current = ''
    }
  }, [abortReviewTranslate])

  const startReview = useCallback((queue: VocabItem[]): void => {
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
  }, [])

  const exitReview = useCallback((): void => {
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
    onExitReloadRef.current()
  }, [abortReviewTranslate])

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
        onExampleTranslatedRef.current?.(item.id, res.exampleZh)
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

  return {
    reviewing,
    reviewQueue,
    reviewIndex,
    isFlipped,
    setIsFlipped,
    ratingSubmitting,
    reviewTranslatingId,
    startReview,
    exitReview,
    handleTranslateReviewExample,
    handleReviewRating
  }
}
