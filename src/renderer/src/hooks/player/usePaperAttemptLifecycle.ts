import { useCallback, useEffect, useRef, useState } from 'react'
import type { AttemptMode, AttemptResult } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import { toast } from '../../components/ui'
import { call } from '../../lib/ipc'
import { playerEngine } from '../../lib/player-engine'
import { runViewTransition } from '../../lib/view-transition'
import { useAttemptStore } from '../../stores/attempt.store'
import { usePlayerStore } from '../../stores/player.store'

export interface UsePaperAttemptLifecycleOptions {
  paperId: number
  effectiveMode: AttemptMode
  ready: boolean
  questionIds: number[]
  onStartBefore?: () => void
  onStartSuccess?: () => void
  onExitAnswering?: () => void
  onSubmitted?: () => void
}

export interface UsePaperAttemptLifecycleResult {
  answering: boolean
  starting: boolean
  startError: string | null
  submitting: boolean
  submitError: string | null
  result: AttemptResult | null
  lastSubmittedResult: AttemptResult | null
  attemptIdRef: React.RefObject<number | null>
  submittedRef: React.RefObject<boolean>
  abandonIfNeeded: () => void
  startAttempt: () => Promise<void>
  submitAttempt: () => Promise<void>
  exitAnswering: () => void
  clearResultForReview: () => void
  resetLifecycle: () => void
}

export function usePaperAttemptLifecycle({
  paperId,
  effectiveMode,
  ready,
  questionIds,
  onStartBefore,
  onStartSuccess,
  onExitAnswering,
  onSubmitted
}: UsePaperAttemptLifecycleOptions): UsePaperAttemptLifecycleResult {
  /** 浏览模式（只读看题） / 答题模式 */
  const [answering, setAnswering] = useState(false)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [result, setResult] = useState<AttemptResult | null>(null)
  /** 保存本轮交卷结果，供二刷解析模式高亮答案与本地解析 */
  const [lastSubmittedResult, setLastSubmittedResult] = useState<AttemptResult | null>(null)

  /** 当前会话 id。放 ref 是为了让卸载清理读到最新值而不触发重渲染 */
  const attemptIdRef = useRef<number | null>(null)
  const submittedRef = useRef(false)
  const mountedRef = useRef(true)
  const paperIdRef = useRef(paperId)
  paperIdRef.current = paperId
  /** 全真模考每卷只自动启动一次，避免退出模考或 start 失败时陷入死循环 */
  const autoStartedMockRef = useRef(false)

  const onStartBeforeRef = useRef(onStartBefore)
  onStartBeforeRef.current = onStartBefore
  const onStartSuccessRef = useRef(onStartSuccess)
  onStartSuccessRef.current = onStartSuccess
  const onExitAnsweringRef = useRef(onExitAnswering)
  onExitAnsweringRef.current = onExitAnswering
  const onSubmittedRef = useRef(onSubmitted)
  onSubmittedRef.current = onSubmitted

  const abandonIfNeeded = useCallback(() => {
    const id = attemptIdRef.current
    if (id === null || submittedRef.current) return
    attemptIdRef.current = null
    void call(() => window.api.attempt.abandon(id)).catch(swallow('player.abandonUnmount'))
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abandonIfNeeded()
      usePlayerStore.getState().reset()
    }
  }, [abandonIfNeeded])

  useEffect(() => {
    const onBeforeUnload = (): void => abandonIfNeeded()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [abandonIfNeeded])

  const startAttempt = useCallback(async () => {
    if (questionIds.length === 0) return
    setStarting(true)
    setStartError(null)
    onStartBeforeRef.current?.()
    try {
      const { attemptId } = await call(() =>
        window.api.attempt.start({ paperId, mode: effectiveMode })
      )
      if (!mountedRef.current || paperIdRef.current !== paperId) {
        void call(() => window.api.attempt.abandon(attemptId)).catch(swallow('player.abandonStale'))
        return
      }
      attemptIdRef.current = attemptId
      submittedRef.current = false
      useAttemptStore.getState().begin(attemptId, paperId, questionIds)
      setAnswering(true)
      onStartSuccessRef.current?.()
      if (effectiveMode === 'mock') {
        playerEngine.setRate(1)
        playerEngine.seekMs(0)
        playerEngine.play()
      }
    } catch (error) {
      if (mountedRef.current && paperIdRef.current === paperId) {
        setStartError(error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (mountedRef.current && paperIdRef.current === paperId) {
        setStarting(false)
      }
    }
  }, [paperId, effectiveMode, questionIds])

  useEffect(() => {
    if (
      effectiveMode === 'mock' &&
      ready &&
      !autoStartedMockRef.current &&
      !answering &&
      !starting &&
      !attemptIdRef.current &&
      questionIds.length > 0
    ) {
      autoStartedMockRef.current = true
      void startAttempt()
    }
  }, [effectiveMode, ready, answering, starting, questionIds.length, startAttempt])

  const submitAttempt = useCallback(async () => {
    const id = attemptIdRef.current ?? useAttemptStore.getState().attemptId
    if (id === null) {
      setSubmitError('作答会话已失效，请退出答题后重新开始。')
      return
    }
    if (submitting) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      const payload = useAttemptStore.getState().buildAnswers()
      const submitted = await call(() =>
        window.api.attempt.submit({ attemptId: id, answers: payload })
      )
      if (!mountedRef.current) return
      submittedRef.current = true
      runViewTransition({
        kind: 'leave-paper',
        skipIfModalOpen: false,
        update: () => {
          setLastSubmittedResult(submitted)
          setResult(submitted)
          setAnswering(false)
          onSubmittedRef.current?.()
        }
      })
      toast.success('已交卷，成绩单已生成')
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : String(error)
      const conflict = (error as { code?: string }).code === 'CONFLICT'
      setSubmitError(conflict ? `交卷被拦截：${message}` : `交卷失败：${message}`)
    } finally {
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }, [submitting])

  const exitAnswering = useCallback(() => {
    abandonIfNeeded()
    playerEngine.pause()
    useAttemptStore.getState().reset()
    setSubmitError(null)
    onExitAnsweringRef.current?.()
    setAnswering(false)
  }, [abandonIfNeeded])

  const clearResultForReview = useCallback(() => {
    setResult(null)
    setAnswering(false)
  }, [])

  const resetLifecycle = useCallback(() => {
    setResult(null)
    setLastSubmittedResult(null)
    setAnswering(false)
    setSubmitError(null)
    setStartError(null)
    attemptIdRef.current = null
    submittedRef.current = false
    autoStartedMockRef.current = false
  }, [])

  return {
    answering,
    starting,
    startError,
    submitting,
    submitError,
    result,
    lastSubmittedResult,
    attemptIdRef,
    submittedRef,
    abandonIfNeeded,
    startAttempt,
    submitAttempt,
    exitAnswering,
    clearResultForReview,
    resetLifecycle
  }
}
