import { useCallback, useEffect, useRef, useState } from 'react'
import { call } from '../../lib/ipc'

export interface AiExplainState {
  loading: boolean
  text: string
  error: string | null
}

export interface UsePlayerAiExplainOptions {
  isMock: boolean
}

export interface UsePlayerAiExplainResult {
  aiExplainByQId: Record<number, AiExplainState>
  triggerAiQuestionExplain: (questionId: number) => void
  resetAiExplain: () => void
}

export function usePlayerAiExplain({
  isMock
}: UsePlayerAiExplainOptions): UsePlayerAiExplainResult {
  /** 二刷解析模式下的单题 AI 解析流式预览状态 */
  const [aiExplainByQId, setAiExplainByQId] = useState<Record<number, AiExplainState>>({})
  const aiExplainReqMapRef = useRef<Map<string, number>>(new Map())
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    const offChunk = window.api.ai.onChunk((payload) => {
      const qId = aiExplainReqMapRef.current.get(payload.requestId)
      if (qId === undefined || !mountedRef.current) return
      setAiExplainByQId((prev) => {
        const cur = prev[qId] ?? { loading: true, text: '', error: null }
        return {
          ...prev,
          [qId]: { ...cur, loading: true, text: cur.text + payload.delta, error: null }
        }
      })
    })
    const offDone = window.api.ai.onDone((payload) => {
      const qId = aiExplainReqMapRef.current.get(payload.requestId)
      if (qId === undefined || !mountedRef.current) return
      aiExplainReqMapRef.current.delete(payload.requestId)
      setAiExplainByQId((prev) => {
        const cur = prev[qId] ?? { loading: false, text: '', error: null }
        return {
          ...prev,
          [qId]: {
            loading: false,
            text: cur.text,
            error: payload.error ?? null
          }
        }
      })
    })
    return () => {
      mountedRef.current = false
      offChunk()
      offDone()
    }
  }, [])

  const triggerAiQuestionExplain = useCallback(
    (questionId: number) => {
      if (isMock) return
      const reqId = `player_analysis_${questionId}_${Date.now()}`
      aiExplainReqMapRef.current.set(reqId, questionId)
      setAiExplainByQId((prev) => ({
        ...prev,
        [questionId]: { loading: true, text: '', error: null }
      }))
      void call(() => window.api.ai.explainQuestion(questionId, reqId))
        .then((res) => {
          if (!mountedRef.current) return
          if (res.cached && res.cachedContent) {
            aiExplainReqMapRef.current.delete(reqId)
            setAiExplainByQId((prev) => ({
              ...prev,
              [questionId]: {
                loading: false,
                text: res.cachedContent ?? '',
                error: null
              }
            }))
          }
        })
        .catch((err: unknown) => {
          aiExplainReqMapRef.current.delete(reqId)
          if (!mountedRef.current) return
          setAiExplainByQId((prev) => ({
            ...prev,
            [questionId]: {
              loading: false,
              text: prev[questionId]?.text ?? '',
              error: err instanceof Error ? err.message : String(err)
            }
          }))
        })
    },
    [isMock]
  )

  const resetAiExplain = useCallback(() => {
    setAiExplainByQId({})
    aiExplainReqMapRef.current.clear()
  }, [])

  return {
    aiExplainByQId,
    triggerAiQuestionExplain,
    resetAiExplain
  }
}
