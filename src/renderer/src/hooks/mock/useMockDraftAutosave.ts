import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { swallow } from '@shared/swallow'
import type { MockDraftPayload, MockExamStage } from '@shared/types/domain'
import { call } from '../../lib/ipc'
import { toast } from '../../components/ui'

export interface UseMockDraftAutosaveOptions {
  sessionId: string
  initialStageElapsedMs: MockDraftPayload['stageElapsedMs']
  initialAudioEnded: boolean
  initialAudioTimeSec: number
  getCurrentDraft: (overrideStage?: MockExamStage) => MockDraftPayload
  stage: MockExamStage
  audioEnded: boolean
  writingText: string
  translationText: string
  listeningAnswers: Record<number, string | null>
  readingAnswers: Record<number, string | null>
  flagged: Record<string, boolean>
  audioRef: RefObject<HTMLAudioElement | null>
  submittingRef: RefObject<boolean>
  exitedRef: RefObject<boolean>
}

export interface UseMockDraftAutosaveResult {
  lastSavedAt: string | null
  persistCheckpoint: (overrideStage?: MockExamStage) => Promise<boolean>
  markSynced: () => void
  mountedRef: RefObject<boolean>
}

function buildTimingKey(draft: MockDraftPayload): string {
  return `${draft.stageElapsedMs.writing}:${draft.stageElapsedMs.listening}:${draft.stageElapsedMs.reading_translation}:${draft.listeningAudioEnded ? 1 : 0}:${draft.listeningAudioTimeSec ?? 0}`
}

/**
 * 模考草稿 15s 定时自动落盘 + 关窗拦截握手（onFlushBeforeClose -> notifyFlushDone）
 */
export function useMockDraftAutosave({
  sessionId,
  initialStageElapsedMs,
  initialAudioEnded,
  initialAudioTimeSec,
  getCurrentDraft,
  stage,
  audioEnded,
  writingText,
  translationText,
  listeningAnswers,
  readingAnswers,
  flagged,
  audioRef,
  submittingRef,
  exitedRef
}: UseMockDraftAutosaveOptions): UseMockDraftAutosaveResult {
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null)

  const draftVersionRef = useRef(0)
  const syncedVersionRef = useRef(0)
  const draftEffectMountedRef = useRef(false)
  const mountedRef = useRef(true)
  const lastPersistedTimingKeyRef = useRef(
    `${initialStageElapsedMs.writing}:${initialStageElapsedMs.listening}:${initialStageElapsedMs.reading_translation}:${initialAudioEnded ? 1 : 0}:${Math.floor(initialAudioTimeSec)}`
  )

  const getCurrentDraftRef = useRef(getCurrentDraft)
  getCurrentDraftRef.current = getCurrentDraft

  useEffect(() => {
    if (!draftEffectMountedRef.current) {
      draftEffectMountedRef.current = true
      return
    }
    draftVersionRef.current += 1
  }, [stage, audioEnded, writingText, translationText, listeningAnswers, readingAnswers, flagged])

  const hasUnsavedChanges = useCallback((): boolean => {
    if (draftVersionRef.current > syncedVersionRef.current) return true
    const current = getCurrentDraftRef.current()
    return buildTimingKey(current) !== lastPersistedTimingKeyRef.current
  }, [])

  const persistCheckpoint = useCallback(
    async (overrideStage?: MockExamStage): Promise<boolean> => {
      const versionAtStart = draftVersionRef.current
      try {
        const snapshot = getCurrentDraftRef.current(overrideStage)
        await call(() => window.api.mock.saveCheckpoint(sessionId, snapshot))
        if (draftVersionRef.current === versionAtStart) {
          syncedVersionRef.current = versionAtStart
        }
        lastPersistedTimingKeyRef.current = buildTimingKey(snapshot)
        if (mountedRef.current) {
          setLastSavedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }))
        }
        return true
      } catch {
        return false
      }
    },
    [sessionId]
  )

  const markSynced = useCallback((): void => {
    syncedVersionRef.current = draftVersionRef.current
  }, [])

  // 每 15 秒自动断点防丢保存（覆盖作答变更、计时推进与音频进度）+ 主进程关窗拦截落盘
  useEffect(() => {
    mountedRef.current = true
    const audioEl = audioRef.current
    void window.api.mock.setCloseGuard(true).catch(swallow('mockArena.enableCloseGuard'))

    const timer = window.setInterval(() => {
      if (!submittingRef.current && !exitedRef.current && hasUnsavedChanges()) {
        void persistCheckpoint()
      }
    }, 15_000)

    const onBeforeUnload = (): void => {
      if (!submittingRef.current && !exitedRef.current && hasUnsavedChanges()) {
        void persistCheckpoint()
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)

    const unsubFlush = window.api.mock.onFlushBeforeClose(() => {
      void (async () => {
        if (!submittingRef.current && !exitedRef.current) {
          let saved = await persistCheckpoint()
          if (!saved) {
            saved = await persistCheckpoint()
          }
          if (!saved && mountedRef.current) {
            toast.error('关闭前保存模考进度失败，请稍后重试或检查本地存储权限')
          }
        }
        await window.api.mock.notifyFlushDone().catch(swallow('mockArena.notifyFlushDone'))
      })()
    })

    return () => {
      mountedRef.current = false
      window.clearInterval(timer)
      window.removeEventListener('beforeunload', onBeforeUnload)
      unsubFlush()
      void window.api.mock.setCloseGuard(false).catch(swallow('mockArena.disableCloseGuard'))
      audioEl?.pause()
      // eslint-disable-next-line react-hooks/exhaustive-deps -- submittingRef/exitedRef 为可变状态 ref，卸载时需读取最新值
      if (!submittingRef.current && !exitedRef.current && hasUnsavedChanges()) {
        void persistCheckpoint()
      }
    }
  }, [persistCheckpoint, hasUnsavedChanges, audioRef, submittingRef, exitedRef])

  return {
    lastSavedAt,
    persistCheckpoint,
    markSynced,
    mountedRef
  }
}
