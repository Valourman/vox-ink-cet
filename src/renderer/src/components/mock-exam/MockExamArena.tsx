import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref, type RefObject } from 'react'
import { swallow } from '@shared/swallow'
import type {
  MockDraftPayload,
  MockExamPayload,
  MockExamStage,
  MockScoreReportData,
  ReadingSectionCode
} from '@shared/types/domain'
import { call } from '../../lib/ipc'
import { cn } from '../../lib/cn'
import { setForegroundAudioActive } from '../../lib/audio-ducking'
import { prefersReducedMotion } from '../../lib/view-transition'
import { useAnnotationContext } from '../../hooks/useAnnotationContext'
import { AmbientMixerPopover } from '../layout'
import { formatCountdownSec } from '../../lib/format'
import { AnnotationPenButton } from '../annotation'
import ReadingExamPane, { type ReadingCollapsedPane } from '../reading/ReadingExamPane'
import HandwritingUploadModal from '../writing-translation/HandwritingUploadModal'
import {
  AlertTriangleIcon,
  Badge,
  Button,
  ChevronRightIcon,
  ClockIcon,
  Dialog,
  FlagIcon,
  InlineAlert,
  LockIcon,
  Segmented,
  Surface,
  Textarea,
  toast
} from '../ui'

interface MockExamArenaProps {
  payload: MockExamPayload
  onExitArena: () => void
  onSubmitted: (report: MockScoreReportData) => void
  onOpenSettings?: () => void
}

const STAGE1_WRITING_SEC = 30 * 60
const STRICT_CARD1_COLLECT_SEC = 5
const STAGE3_CARD2_SEC = 70 * 60

type Card2Tab = ReadingSectionCode | 'translation'

interface MockExamTimerHandle {
  getSnapshot: () => {
    stageElapsedMs: MockDraftPayload['stageElapsedMs']
    listeningBufferRemainingSec: number
  }
}

function countEnglishWords(text: string): number {
  const t = text.trim()
  return t ? t.split(/\s+/).filter(Boolean).length : 0
}

/** 独立叶计时器：隔离每秒刷新，避免整个考场与 30 题阅读区每秒重渲染，且不在 state updater 中触发副作用 */
function MockExamTimer({
  stage,
  isStrict,
  initialStageElapsedMs,
  initialListeningBufferSec,
  initialAudioTimeSec,
  audioEnded,
  audioDurationSec,
  audioRef,
  submittingRef,
  onStageTimeout,
  onCollectCard1Timeout,
  onCard2Timeout,
  ref
}: {
  stage: MockExamStage
  isStrict: boolean
  initialStageElapsedMs: MockDraftPayload['stageElapsedMs']
  initialListeningBufferSec?: number
  initialAudioTimeSec: number
  audioEnded: boolean
  audioDurationSec: number
  audioRef: RefObject<HTMLAudioElement | null>
  submittingRef: RefObject<boolean>
  onStageTimeout: (nextStage: MockExamStage) => void
  onCollectCard1Timeout: () => void
  onCard2Timeout: () => void
  ref?: Ref<MockExamTimerHandle>
}): React.JSX.Element {
  const restoredBufferSec =
    initialListeningBufferSec !== undefined &&
    initialListeningBufferSec > 0 &&
    initialListeningBufferSec <= STRICT_CARD1_COLLECT_SEC
      ? Math.floor(initialListeningBufferSec)
      : STRICT_CARD1_COLLECT_SEC

  const [elapsedMs, setElapsedMs] = useState(initialStageElapsedMs)
  const [collectRemainingSec, setCollectRemainingSec] = useState(restoredBufferSec)
  const [audioSec, setAudioSec] = useState(() => Math.floor(initialAudioTimeSec))

  const elapsedMsRef = useRef(initialStageElapsedMs)
  const collectRemainingRef = useRef(restoredBufferSec)
  const prevAudioEndedRef = useRef(audioEnded)
  const firedRef = useRef({
    writing: false,
    collectCard1: false,
    reading_translation: false
  })

  const onStageTimeoutRef = useRef(onStageTimeout)
  onStageTimeoutRef.current = onStageTimeout
  const onCollectCard1TimeoutRef = useRef(onCollectCard1Timeout)
  onCollectCard1TimeoutRef.current = onCollectCard1Timeout
  const onCard2TimeoutRef = useRef(onCard2Timeout)
  onCard2TimeoutRef.current = onCard2Timeout

  useImperativeHandle(
    ref,
    () => ({
      getSnapshot: () => ({
        stageElapsedMs: { ...elapsedMsRef.current },
        listeningBufferRemainingSec:
          stage === 'listening' && isStrict && audioEnded ? collectRemainingRef.current : 0
      })
    }),
    [stage, isStrict, audioEnded]
  )

  useEffect(() => {
    const justEnded = !prevAudioEndedRef.current && audioEnded
    prevAudioEndedRef.current = audioEnded
    if (stage === 'listening' && isStrict && justEnded) {
      collectRemainingRef.current = STRICT_CARD1_COLLECT_SEC
      setCollectRemainingSec(STRICT_CARD1_COLLECT_SEC)
      firedRef.current.collectCard1 = false
    }
  }, [stage, isStrict, audioEnded])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (submittingRef.current) return

      if (stage === 'writing') {
        const nextW = elapsedMsRef.current.writing + 1000
        elapsedMsRef.current = { ...elapsedMsRef.current, writing: nextW }
        setElapsedMs(elapsedMsRef.current)

        if (isStrict && nextW >= STAGE1_WRITING_SEC * 1000 && !firedRef.current.writing) {
          firedRef.current.writing = true
          onStageTimeoutRef.current('listening')
        }
      } else if (stage === 'listening') {
        const nextL = elapsedMsRef.current.listening + 1000
        elapsedMsRef.current = { ...elapsedMsRef.current, listening: nextL }
        setElapsedMs(elapsedMsRef.current)

        if (audioEnded) {
          if (isStrict) {
            const nextCollect = Math.max(0, collectRemainingRef.current - 1)
            collectRemainingRef.current = nextCollect
            setCollectRemainingSec(nextCollect)

            if (nextCollect === 0 && !firedRef.current.collectCard1) {
              firedRef.current.collectCard1 = true
              onCollectCard1TimeoutRef.current()
            }
          }
        } else {
          const el = audioRef.current
          if (el && el.readyState >= 1) {
            setAudioSec(Math.floor(el.currentTime || 0))
          }
        }
      } else if (stage === 'reading_translation') {
        const nextRt = elapsedMsRef.current.reading_translation + 1000
        elapsedMsRef.current = { ...elapsedMsRef.current, reading_translation: nextRt }
        setElapsedMs(elapsedMsRef.current)

        if (
          isStrict &&
          nextRt >= STAGE3_CARD2_SEC * 1000 &&
          !firedRef.current.reading_translation
        ) {
          firedRef.current.reading_translation = true
          onCard2TimeoutRef.current()
        }
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [stage, isStrict, audioEnded, audioRef, submittingRef])

  let label: string
  let clock: string
  let urgent: boolean

  if (stage === 'writing') {
    const elapsedSec = Math.floor(elapsedMs.writing / 1000)
    const rem = Math.max(0, STAGE1_WRITING_SEC - elapsedSec)
    label = isStrict ? '写作倒计时' : '写作用时'
    clock = isStrict ? formatCountdownSec(rem) : formatCountdownSec(elapsedSec)
    urgent = isStrict && rem <= 300
  } else if (stage === 'listening') {
    if (audioEnded) {
      if (isStrict) {
        label = `正在收缴答题卡 1（${collectRemainingSec}s）`
        clock = ''
        urgent = true
      } else {
        const elapsedSec = Math.floor(elapsedMs.listening / 1000)
        label = '播音已结束'
        clock = formatCountdownSec(elapsedSec)
        urgent = false
      }
    } else {
      const remAudio = Math.max(0, audioDurationSec - audioSec)
      label = '听力剩余播音'
      clock = formatCountdownSec(remAudio)
      urgent = false
    }
  } else {
    const elapsedSec = Math.floor(elapsedMs.reading_translation / 1000)
    const rem = Math.max(0, STAGE3_CARD2_SEC - elapsedSec)
    label = isStrict ? '答题卡 2 倒计时' : '卡 2 用时'
    clock = isStrict ? formatCountdownSec(rem) : formatCountdownSec(elapsedSec)
    urgent = isStrict && rem <= 300
  }

  return (
    <div
      className={cn(
        'inline-flex items-center gap-2 rounded-ctl border px-3 py-1 font-mono text-fine font-semibold tnum',
        urgent ? 'border-bad bg-bad-soft text-bad' : 'border-line bg-surface-sunken text-ink'
      )}
    >
      {urgent ? (
        <AlertTriangleIcon size="xs" className="text-bad" />
      ) : (
        <ClockIcon size="xs" className="text-ink-3" />
      )}
      <span className={cn(clock ? 'text-caption font-normal text-ink-3' : '')}>{label}</span>
      {clock && <span>{clock}</span>}
    </div>
  )
}

/** 独立音频进度叶组件：仅在时间推进时局部重绘进度条，不触发考场重渲染 */
function MockAudioProgressDisplay({
  audioRef,
  audioDurationSec,
  initialTimeSec,
  audioEnded,
  answeredCount,
  totalCount
}: {
  audioRef: RefObject<HTMLAudioElement | null>
  audioDurationSec: number
  initialTimeSec: number
  audioEnded: boolean
  answeredCount: number
  totalCount: number
}): React.JSX.Element {
  const [timeSec, setTimeSec] = useState(() =>
    audioEnded ? audioDurationSec : initialTimeSec
  )

  useEffect(() => {
    if (audioEnded) {
      setTimeSec(audioDurationSec)
      return
    }
    const el = audioRef.current
    if (!el) return
    const sync = (): void => {
      setTimeSec(Math.floor(el.currentTime || 0))
    }
    el.addEventListener('timeupdate', sync)
    el.addEventListener('seeked', sync)
    return () => {
      el.removeEventListener('timeupdate', sync)
      el.removeEventListener('seeked', sync)
    }
  }, [audioRef, audioEnded, audioDurationSec])

  const displaySec = audioEnded ? audioDurationSec : timeSec
  const pct = audioEnded
    ? 100
    : audioDurationSec > 0
      ? Math.min(100, Math.round((displaySec / audioDurationSec) * 100))
      : 0

  return (
    <>
      <div className="h-2 w-full overflow-hidden rounded-pill bg-surface-sunken">
        <div
          className="h-full rounded-pill bg-accent transition-[width] duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex justify-between font-mono text-caption text-ink-3 tnum">
        <span>{formatCountdownSec(displaySec)}</span>
        <span>
          已选 {answeredCount} / {totalCount} 题
        </span>
        <span>{formatCountdownSec(audioDurationSec)}</span>
      </div>
    </>
  )
}

export default function MockExamArena({
  payload,
  onExitArena,
  onSubmitted,
  onOpenSettings
}: MockExamArenaProps): React.JSX.Element {
  const isStrict = payload.mode === 'strict'
  // 兼容旧版草稿：优先读取 listeningAudioEnded；若无该字段且旧草稿残留了 (0, 120) 区间的缓冲倒计时，则视为音频已播完
  const legacyBufferSec = payload.draft.listeningBufferRemainingSec
  const initialAudioEnded =
    payload.draft.listeningAudioEnded !== undefined
      ? Boolean(payload.draft.listeningAudioEnded)
      : legacyBufferSec !== undefined && legacyBufferSec > 0 && legacyBufferSec < 120
  const initialAudioTimeSec = initialAudioEnded
    ? 0
    : Math.max(0, payload.draft.listeningAudioTimeSec ?? 0)

  const [stage, setStage] = useState<MockExamStage>(
    payload.draft.currentStage === 'done' ? 'writing' : payload.draft.currentStage
  )
  const [writingText, setWritingText] = useState(payload.draft.writingText ?? '')
  const [translationText, setTranslationText] = useState(payload.draft.translationText ?? '')
  const [listeningAnswers, setListeningAnswers] = useState<Record<number, string | null>>(
    payload.draft.listeningAnswers ?? {}
  )
  const [readingAnswers, setReadingAnswers] = useState<Record<number, string | null>>(
    payload.draft.readingAnswers ?? {}
  )
  const [flagged, setFlagged] = useState<Record<string, boolean>>(
    payload.draft.flaggedQuestions ?? {}
  )
  const [writingPromptCollapsed, setWritingPromptCollapsed] = useState(false)
  const [translationPromptCollapsed, setTranslationPromptCollapsed] = useState(false)
  const [readingCollapsedPane, setReadingCollapsedPane] = useState<ReadingCollapsedPane>('none')

  // Stage 2 音频播放与收卡过渡状态
  const [audioEnded, setAudioEnded] = useState(initialAudioEnded)
  const [audioPlaying, setAudioPlaying] = useState(false)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [audioDurationSec, setAudioDurationSec] = useState(
    Math.round((payload.listening.audio?.durationMs ?? 1500000) / 1000)
  )

  const [card2Tab, setCard2Tab] = useState<Card2Tab>('A')
  useAnnotationContext(
    `mock:${payload.sessionId}:${stage}:${stage === 'reading_translation' ? card2Tab : 'main'}`,
    30
  )
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [confirmAction, setConfirmAction] = useState<'to-listening' | 'to-card2' | 'submit' | 'exit' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [card2TimedOut, setCard2TimedOut] = useState(
    () =>
      isStrict &&
      payload.draft.currentStage === 'reading_translation' &&
      payload.draft.stageElapsedMs.reading_translation >= STAGE3_CARD2_SEC * 1000
  )
  const [exiting, setExiting] = useState(false)
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null)
  const [handwritingTarget, setHandwritingTarget] = useState<'writing' | 'translation' | null>(null)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const timerRef = useRef<MockExamTimerHandle | null>(null)
  const draftVersionRef = useRef(0)
  const syncedVersionRef = useRef(0)
  const draftEffectMountedRef = useRef(false)
  const submittingRef = useRef(false)
  const exitedRef = useRef(false)
  const maxReachedAudioTimeRef = useRef(initialAudioTimeSec)
  const restoredSeekRef = useRef(false)
  const mountedRef = useRef(true)
  const lastPersistedTimingKeyRef = useRef(
    `${payload.draft.stageElapsedMs.writing}:${payload.draft.stageElapsedMs.listening}:${payload.draft.stageElapsedMs.reading_translation}:${initialAudioEnded ? 1 : 0}:${Math.floor(initialAudioTimeSec)}`
  )

  const getCurrentDraft = useCallback(
    (overrideStage?: MockExamStage): MockDraftPayload => {
      const snap = timerRef.current?.getSnapshot() ?? {
        stageElapsedMs: payload.draft.stageElapsedMs,
        listeningBufferRemainingSec: 0
      }
      return {
        currentStage: overrideStage ?? stage,
        stageElapsedMs: snap.stageElapsedMs,
        listeningBufferRemainingSec: snap.listeningBufferRemainingSec,
        listeningAudioTimeSec: Math.floor(maxReachedAudioTimeRef.current),
        listeningAudioEnded: audioEnded,
        writingText,
        translationText,
        listeningAnswers,
        readingAnswers,
        flaggedQuestions: flagged
      }
    },
    [
      payload.draft.stageElapsedMs,
      stage,
      audioEnded,
      writingText,
      translationText,
      listeningAnswers,
      readingAnswers,
      flagged
    ]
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

  const buildTimingKey = (draft: MockDraftPayload): string =>
    `${draft.stageElapsedMs.writing}:${draft.stageElapsedMs.listening}:${draft.stageElapsedMs.reading_translation}:${draft.listeningAudioEnded ? 1 : 0}:${draft.listeningAudioTimeSec ?? 0}`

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
        await call(() => window.api.mock.saveCheckpoint(payload.sessionId, snapshot))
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
    [payload.sessionId]
  )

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
      if (!submittingRef.current && !exitedRef.current && hasUnsavedChanges()) {
        void persistCheckpoint()
      }
    }
  }, [persistCheckpoint, hasUnsavedChanges])

  const handleFinalSubmit = useCallback(async () => {
    if (submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    setSubmitError(null)
    setConfirmAction(null)
    setHandwritingTarget(null)
    setDrawerOpen(false)
    audioRef.current?.pause()
    setAudioPlaying(false)
    try {
      const report = await call(() =>
        window.api.mock.submit({
          sessionId: payload.sessionId,
          draft: getCurrentDraftRef.current()
        })
      )
      syncedVersionRef.current = draftVersionRef.current
      void window.api.mock.setCloseGuard(false).catch(swallow('mockArena.disableCloseGuardOnSubmit'))
      toast.success('全真模考交卷成功！已生成 710 分成绩单与四维诊断')
      onSubmitted(report)
    } catch (e) {
      submittingRef.current = false
      const msg = e instanceof Error ? e.message : String(e)
      if (mountedRef.current) setSubmitError(msg)
      toast.error(`交卷失败：${msg}`)
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }, [payload.sessionId, onSubmitted])

  const transitionToStage = useCallback(
    (nextStage: MockExamStage) => {
      if (nextStage !== 'listening') {
        audioRef.current?.pause()
        setAudioPlaying(false)
      }
      setConfirmAction(null)
      setHandwritingTarget(null)
      setDrawerOpen(false)
      setStage(nextStage)
      void persistCheckpoint(nextStage)
    },
    [persistCheckpoint]
  )

  useEffect(() => {
    setForegroundAudioActive('mock', stage === 'listening' && audioPlaying)
    return () => {
      setForegroundAudioActive('mock', false)
    }
  }, [stage, audioPlaying])

  const audioUrl = payload.listening.audio?.audioUrl ?? null
  const audioUnavailable = !audioUrl || Boolean(audioError)
  const canCollectCard1 = !isStrict || audioEnded || audioUnavailable
  const listeningLocked = isStrict && audioEnded
  const card2Locked = card2TimedOut || submitting

  // Stage 2 自动播放官方音频并锁定 1.0x（已播完或音频异常则不再重播）
  useEffect(() => {
    if (stage !== 'listening' || audioEnded || audioUnavailable) return
    const el = audioRef.current
    if (!el) return
    el.playbackRate = 1.0
    void el.play().then(
      () => setAudioPlaying(true),
      () => setAudioPlaying(false)
    )
    return () => {
      el.pause()
    }
  }, [stage, audioEnded, audioUnavailable])

  const allListeningQuestions = useMemo(
    () => payload.listening.sections.flatMap((s) => s.questions),
    [payload.listening]
  )
  const listeningAnsweredCount = useMemo(
    () => allListeningQuestions.filter((q) => Boolean(listeningAnswers[q.id])).length,
    [allListeningQuestions, listeningAnswers]
  )
  const allReadingQuestions = useMemo(
    () => payload.reading.passages.flatMap((p) => p.questions),
    [payload.reading]
  )
  const readingAnsweredCount = useMemo(
    () => allReadingQuestions.filter((q) => Boolean(readingAnswers[q.id])).length,
    [allReadingQuestions, readingAnswers]
  )
  const readingFlaggedMap = useMemo(
    () =>
      Object.fromEntries(
        allReadingQuestions.map((q) => [q.id, Boolean(flagged[`R-${q.id}`])])
      ),
    [allReadingQuestions, flagged]
  )

  return (
    <div className="flex h-full flex-col bg-canvas text-ink">
      {/* 顶部考场全局状态条 */}
      <header
        data-app-header="true"
        className="app-drag-region app-titlebar-safe-end relative z-[40] flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line bg-surface px-3.5 py-1.5"
      >
        <div className="app-no-drag flex min-w-0 flex-1 items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setConfirmAction('exit')}
            className="shrink-0"
          >
            暂离考场
          </Button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h1 tabIndex={-1} className="truncate text-body font-semibold text-ink">
                {payload.title}
              </h1>
              <Badge tone={isStrict ? 'brand' : 'neutral'} className="shrink-0">
                {isStrict ? '严格模式' : '自由模式'}
              </Badge>
              {payload.sharedListeningAudio && (
                <Badge tone="warn" className="hidden shrink-0 xl:inline-flex">
                  听力共用卷
                </Badge>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-micro text-ink-3">
              <ol aria-label="模考阶段进度" className="flex items-center gap-1">
                {(
                  [
                    { id: 'writing', num: '1', label: '写作' },
                    { id: 'listening', num: '2', label: '听力' },
                    { id: 'reading_translation', num: '3', label: '阅读+翻译' }
                  ] as const
                ).map((step, i) => {
                  const stageOrder: Record<MockExamStage, number> = {
                    writing: 0,
                    listening: 1,
                    reading_translation: 2,
                    done: 3
                  }
                  const curIdx = stageOrder[stage]
                  const isCurrent = step.id === stage
                  const isDone = curIdx > i
                  return (
                    <li key={step.id} className="flex items-center gap-1">
                      {i > 0 && <span aria-hidden="true" className="text-ink-4">→</span>}
                      <span
                        aria-current={isCurrent ? 'step' : undefined}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-xs px-1 py-0.25 whitespace-nowrap',
                          isCurrent && 'bg-accent-soft font-semibold text-accent',
                          isDone && 'text-ok',
                          !isCurrent && !isDone && 'text-ink-3'
                        )}
                      >
                        <span className="tnum font-mono">{step.num}</span>
                        <span>{step.label}</span>
                      </span>
                    </li>
                  )
                })}
              </ol>
              {lastSavedAt && <span className="whitespace-nowrap">· 已保存 {lastSavedAt}</span>}
            </div>
          </div>
        </div>

        <div className="app-no-drag flex shrink-0 flex-wrap items-center gap-1.5">
          <AnnotationPenButton compact />
          <AmbientMixerPopover compact />

          <MockExamTimer
            ref={timerRef}
            stage={stage}
            isStrict={isStrict}
            initialStageElapsedMs={payload.draft.stageElapsedMs}
            initialListeningBufferSec={payload.draft.listeningBufferRemainingSec}
            initialAudioTimeSec={initialAudioTimeSec}
            audioEnded={audioEnded}
            audioDurationSec={audioDurationSec}
            audioRef={audioRef}
            submittingRef={submittingRef}
            onStageTimeout={(nextStage) => {
              toast.info('Part I 写作 30 分钟时间到，已自动切换至 Part II 听力')
              transitionToStage(nextStage)
            }}
            onCollectCard1Timeout={() => {
              toast.info('已收缴答题卡 1，正式进入答题卡 2（阅读与翻译，70 分钟）')
              transitionToStage('reading_translation')
            }}
            onCard2Timeout={() => {
              setCard2TimedOut(true)
              setHandwritingTarget(null)
              setDrawerOpen(false)
              setConfirmAction(null)
              toast.info('答题卡 2（70 分钟）时间到，已锁定答卷并正在自动收卷…')
              void handleFinalSubmit()
            }}
          />

          <Button size="sm" variant="outline" onClick={() => setDrawerOpen(true)}>
            答题卡总览
          </Button>

          {stage === 'writing' && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => setConfirmAction('to-listening')}
            >
              交写作并进入听力
            </Button>
          )}
          {stage === 'listening' && (
            <Button
              size="sm"
              variant="primary"
              disabled={!canCollectCard1}
              onClick={() => {
                if (listeningLocked) {
                  transitionToStage('reading_translation')
                } else {
                  setConfirmAction('to-card2')
                }
              }}
            >
              {!canCollectCard1
                ? '播完即停笔收卡'
                : listeningLocked
                  ? '立即进入答题卡 2'
                  : audioUnavailable
                    ? '跳过缺失音频 → 卡 2'
                    : '收缴答题卡 1，进入答题卡 2'}
            </Button>
          )}
          {stage === 'reading_translation' && (
            <Button
              size="sm"
              variant="primary"
              loading={submitting}
              onClick={() => {
                if (card2TimedOut) {
                  void handleFinalSubmit()
                } else {
                  setConfirmAction('submit')
                }
              }}
            >
              {card2TimedOut && submitError ? '重新交卷' : '整卷交卷'}
            </Button>
          )}
        </div>
      </header>

      {/* 考场主工作区 */}
      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8">
        <div className="mx-auto max-w-[1440px] space-y-4">
          {/* Stage 1: Part I 写作 */}
          {stage === 'writing' && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {writingPromptCollapsed ? (
                <Surface
                  elevation="raised"
                  padding="sm"
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 lg:col-span-12"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <Badge tone="sectionB">Part I Writing（30 分钟）</Badge>
                    <span className="truncate text-caption text-ink-3">
                      {payload.writing.directions}
                    </span>
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-expanded={false}
                    onClick={() => setWritingPromptCollapsed(false)}
                  >
                    <ChevronRightIcon size="xs" />
                    <span>展开题面</span>
                  </Button>
                </Surface>
              ) : (
                <Surface elevation="raised" padding="md" className="space-y-3 lg:col-span-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone="sectionB">Part I Writing（30 分钟）</Badge>
                      <Badge tone="neutral">
                        {payload.level === 'CET4' ? '120–180 词' : '150–200 词'}
                      </Badge>
                    </div>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-expanded={true}
                      onClick={() => setWritingPromptCollapsed(true)}
                    >
                      收起题面
                    </Button>
                  </div>
                  <p className="selectable text-body leading-relaxed text-ink">
                    {payload.writing.directions}
                  </p>
                  {payload.writing.openingSentence && (
                    <div className="rounded-ctl border border-accent/30 bg-accent-soft/45 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-caption font-semibold text-accent">
                          指定给定首句（须原样照抄）：
                        </span>
                        <Button
                          size="xs"
                          variant="subtle"
                          onClick={() => {
                            const opening = payload.writing.openingSentence?.trim()
                            if (!opening) return
                            const cur = writingText.trimStart()
                            if (cur.startsWith(opening)) {
                              toast.info('作文开头已包含指定首句')
                              return
                            }
                            setWritingText((prev) => {
                              const trimmed = prev.trimStart()
                              return trimmed ? `${opening} ${trimmed}` : `${opening} `
                            })
                            toast.success('已将指定首句填入作文开头')
                          }}
                        >
                          填入首句
                        </Button>
                      </div>
                      <p className="selectable mt-1 font-mono text-fine text-ink">
                        {payload.writing.openingSentence}
                      </p>
                    </div>
                  )}
                  {isStrict && (
                    <InlineAlert tone="info">
                      严格考场模式已锁定查词、提纲与 AI 辅助，并禁止提前偷看听力题面。
                    </InlineAlert>
                  )}
                </Surface>
              )}

              <Surface
                elevation="raised"
                padding="md"
                className={cn(
                  'space-y-3',
                  writingPromptCollapsed ? 'mx-auto w-full max-w-4xl lg:col-span-12' : 'lg:col-span-7'
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-body font-semibold text-ink">答题卡 1 正面 · 作文区</span>
                  <div className="flex items-center gap-2">
                    <span className="tnum font-mono text-fine text-ink-3">
                      词数：{countEnglishWords(writingText)} 词
                    </span>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => setHandwritingTarget('writing')}
                    >
                      拍照/粘贴手写卷
                    </Button>
                  </div>
                </div>
                <Textarea
                  aria-label="模考写作输入区"
                  rows={18}
                  value={writingText}
                  onChange={(e) => setWritingText(e.target.value)}
                  placeholder="请在此撰写完整英文作文..."
                  className="resize-y border-line bg-canvas p-4 font-sans text-reading leading-[1.7] text-ink"
                />
              </Surface>
            </div>
          )}

          {/* Stage 2: Part II 听力理解 */}
          {stage === 'listening' && (
            <div className="space-y-4">
              <Surface elevation="raised" padding="md" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="brand">Part II Listening Comprehension（25 题）</Badge>
                    <Badge tone={audioError ? 'bad' : audioEnded ? 'warn' : 'ok'}>
                      {audioError
                        ? '音频加载失败 · 可直接收卡进入答题卡 2'
                        : audioEnded
                          ? isStrict
                            ? '播音已结束 · 已停笔锁定答题卡 1，正在收卡'
                            : '播音已结束 · 可复核后手动收缴答题卡 1'
                          : audioPlaying
                            ? '正在 1.0x 播音中'
                            : '点击播放音频'}
                    </Badge>
                    {isStrict && (
                      <Badge tone="neutral" className="gap-1">
                        <LockIcon size="xs" /> {listeningLocked ? '答题卡 1 已停笔锁定' : '禁暂停/倍速/拖拽 · 须边听边选'}
                      </Badge>
                    )}
                  </div>

                  {listeningLocked && (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => transitionToStage('reading_translation')}
                    >
                      立即进入答题卡 2
                    </Button>
                  )}

                  {!audioPlaying && !audioEnded && audioUrl && !audioError && (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        const el = audioRef.current
                        if (el) {
                          el.playbackRate = 1.0
                          void el.play().then(
                            () => {
                              setAudioError(null)
                              setAudioPlaying(true)
                            },
                            (err) => {
                              setAudioPlaying(false)
                              const detail = err instanceof Error ? err.message : '浏览器阻止或解码失败'
                              setAudioError(`听力音频无法播放（${detail}），可重试或直接点击右上角收卡进入答题卡 2。`)
                              toast.error(`播放失败：${detail}`)
                            }
                          )
                        }
                      }}
                    >
                      开始播音
                    </Button>
                  )}

                  {!isStrict && audioUrl && !audioEnded && !audioError && (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        const el = audioRef.current
                        if (!el) return
                        if (el.paused) {
                          void el.play().then(
                            () => {
                              setAudioError(null)
                              setAudioPlaying(true)
                            },
                            (err) => {
                              setAudioPlaying(false)
                              const detail = err instanceof Error ? err.message : '播放被阻止'
                              toast.error(`音频播放失败：${detail}`)
                            }
                          )
                        } else {
                          el.pause()
                          setAudioPlaying(false)
                        }
                      }}
                    >
                      {audioPlaying ? '暂停' : '继续'}
                    </Button>
                  )}
                </div>

                {audioUrl ? (
                  <div className="space-y-1.5">
                    <audio
                      ref={audioRef}
                      src={audioUrl}
                      onLoadedMetadata={(e) => {
                        setAudioError(null)
                        const el = e.currentTarget
                        const dur = Math.round(el.duration || 0)
                        if (dur > 0) setAudioDurationSec(dur)
                        if (!audioEnded && !restoredSeekRef.current && initialAudioTimeSec > 0) {
                          restoredSeekRef.current = true
                          if (dur > 0 && initialAudioTimeSec >= dur - 1) {
                            setAudioPlaying(false)
                            setAudioEnded(true)
                          } else {
                            el.currentTime = initialAudioTimeSec
                            maxReachedAudioTimeRef.current = initialAudioTimeSec
                          }
                        }
                      }}
                      onError={() => {
                        setAudioPlaying(false)
                        setAudioError(
                          '本地听力音频加载或解码失败，已解除严格模式收卡限制，您可直接点击右上角进入答题卡 2。'
                        )
                        toast.error('听力音频加载失败，已解除收卡限制以免卡死考场')
                      }}
                      onTimeUpdate={(e) => {
                        const el = e.currentTarget
                        const cur = el.currentTime || 0
                        if (isStrict) {
                          if (cur >= maxReachedAudioTimeRef.current) {
                            maxReachedAudioTimeRef.current = cur
                          }
                          if (Math.abs(el.playbackRate - 1) > 0.01) {
                            el.playbackRate = 1.0
                          }
                        } else {
                          maxReachedAudioTimeRef.current = cur
                        }
                      }}
                      onRateChange={(e) => {
                        if (isStrict && Math.abs(e.currentTarget.playbackRate - 1) > 0.01) {
                          e.currentTarget.playbackRate = 1.0
                        }
                      }}
                      onSeeking={(e) => {
                        if (isStrict && stage === 'listening' && !audioEnded) {
                          const target = maxReachedAudioTimeRef.current
                          if (Math.abs(e.currentTarget.currentTime - target) > 1.5) {
                            e.currentTarget.currentTime = target
                          }
                        }
                      }}
                      onPause={(e) => {
                        if (
                          isStrict &&
                          mountedRef.current &&
                          !e.currentTarget.ended &&
                          stage === 'listening' &&
                          !audioEnded &&
                          !audioError &&
                          !exitedRef.current &&
                          !submittingRef.current
                        ) {
                          void e.currentTarget.play().catch(swallow('mockArena.playAudio'))
                        }
                      }}
                      onEnded={() => {
                        setAudioPlaying(false)
                        setAudioEnded(true)
                        if (isStrict) {
                          toast.info('听力录音播放完毕，已立即停笔锁定答题卡 1，5 秒后自动进入答题卡 2')
                        } else {
                          toast.info('听力录音播放完毕，可复核后手动收缴答题卡 1 进入答题卡 2')
                        }
                      }}
                    />
                    {audioError && <InlineAlert tone="bad">{audioError}</InlineAlert>}
                    {listeningLocked && (
                      <InlineAlert tone="warn">
                        听力录音已播完，按官方考场规则已立即停笔锁定答题卡 1（无额外涂卡时间），正在收缴答题卡 1 并即将自动进入答题卡 2。
                      </InlineAlert>
                    )}
                    <MockAudioProgressDisplay
                      audioRef={audioRef}
                      audioDurationSec={audioDurationSec}
                      initialTimeSec={initialAudioTimeSec}
                      audioEnded={audioEnded}
                      answeredCount={listeningAnsweredCount}
                      totalCount={allListeningQuestions.length}
                    />
                  </div>
                ) : (
                  <InlineAlert tone="bad">
                    未找到本套听力音频文件，已解除收卡限制，您可直接点击右上角「跳过缺失音频 → 卡 2」继续作答。
                  </InlineAlert>
                )}
              </Surface>

              {/* 听力 25 题选项列表（无题干剧透、无原文、无查词） */}
              <div className="space-y-4">
                {payload.listening.sections.map((sec) => (
                  <Surface key={sec.code} elevation="raised" padding="md" className="space-y-3">
                    <h2 className="border-b border-line pb-2 text-body font-semibold text-ink">
                      {sec.title}
                    </h2>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {sec.questions.map((q) => {
                        const sel = listeningAnswers[q.id] ?? null
                        const flagKey = `L-${q.id}`
                        const isFlagged = !!flagged[flagKey]
                        return (
                          <div
                            key={q.id}
                            data-listening-qno={q.id}
                            className="space-y-2 rounded-ctl border border-line bg-surface-sunken/40 p-3"
                          >
                            <div className="flex items-center justify-between">
                              <span className="tnum font-mono text-fine font-bold text-accent">
                                Q{q.qNo}
                              </span>
                              <button
                                type="button"
                                disabled={listeningLocked}
                                aria-label={isFlagged ? `取消标记第 ${q.qNo} 题` : `标记第 ${q.qNo} 题`}
                                aria-pressed={isFlagged}
                                onClick={() => {
                                  if (listeningLocked) return
                                  setFlagged((prev) => ({ ...prev, [flagKey]: !prev[flagKey] }))
                                }}
                                className={cn(
                                  'rounded-sm p-1',
                                  listeningLocked && 'cursor-not-allowed opacity-50',
                                  isFlagged ? 'text-warn' : 'text-ink-4 hover:text-ink-2'
                                )}
                              >
                                <FlagIcon size="xs" filled={isFlagged} />
                              </button>
                            </div>
                            <div className="space-y-1.5">
                              {q.options.map((opt) => {
                                const picked = sel === opt.label
                                return (
                                  <button
                                    key={opt.label}
                                    type="button"
                                    disabled={listeningLocked}
                                    onClick={() => {
                                      if (listeningLocked) return
                                      setListeningAnswers((prev) => ({
                                        ...prev,
                                        [q.id]: picked ? null : opt.label
                                      }))
                                    }}
                                    className={cn(
                                      'flex w-full items-start gap-2 rounded-ctl border px-2.5 py-1.5 text-left text-fine transition-colors',
                                      listeningLocked && 'cursor-not-allowed opacity-75',
                                      picked
                                        ? 'border-accent bg-accent-soft font-medium text-ink'
                                        : listeningLocked
                                          ? 'border-line bg-surface'
                                          : 'border-line bg-surface hover:border-accent/50'
                                    )}
                                  >
                                    <span
                                      className={cn(
                                        'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-sm font-mono text-caption font-semibold',
                                        picked
                                          ? 'bg-accent text-accent-ink'
                                          : 'bg-surface-sunken text-ink-3'
                                      )}
                                    >
                                      {opt.label}
                                    </span>
                                    <span lang="en" className="flex-1 font-serif">
                                      {opt.content}
                                    </span>
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </Surface>
                ))}
              </div>
            </div>
          )}

          {/* Stage 3: 答题卡 2（阅读 + 翻译，70 分钟） */}
          {stage === 'reading_translation' && (
            <div className="space-y-4">
              {(submitError || card2TimedOut) && (
                <InlineAlert
                  tone={submitError ? 'bad' : 'warn'}
                  action={
                    <Button
                      size="xs"
                      variant="primary"
                      loading={submitting}
                      onClick={() => void handleFinalSubmit()}
                    >
                      {submitError ? '重新交卷' : '立即交卷'}
                    </Button>
                  }
                >
                  {submitError
                    ? card2TimedOut
                      ? `答题卡 2 已超时锁定，自动交卷失败（${submitError}）。你的作答已保留在当前页面，请点击右侧「重新交卷」完成提交。`
                      : `整卷交卷失败（${submitError}），请点击右侧「重新交卷」重试。`
                    : '答题卡 2（70 分钟）时间已到并锁定编辑，正在等待提交答卷。'}
                </InlineAlert>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['A', 'Part III 阅读 A (选词 26–35)'],
                      ['B', 'Part III 阅读 B (匹配 36–45)'],
                      ['C1', 'Part III 阅读 C1 (46–50)'],
                      ['C2', 'Part III 阅读 C2 (51–55)'],
                      ['translation', 'Part IV 段落翻译 (汉译英)']
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setCard2Tab(id)}
                      className={cn(
                        'min-h-8 rounded-ctl border px-3 py-1 text-fine font-medium transition-colors',
                        card2Tab === id
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-line bg-surface text-ink-2 hover:bg-surface-sunken'
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {card2Tab !== 'translation' && (
                    <Segmented<ReadingCollapsedPane>
                      size="sm"
                      aria-label="阅读面板折叠"
                      value={readingCollapsedPane}
                      onChange={setReadingCollapsedPane}
                      options={[
                        { value: 'none', label: '双栏' },
                        { value: 'right', label: '收起题目' },
                        { value: 'left', label: '收起文章' }
                      ]}
                    />
                  )}
                  <Badge tone={card2TimedOut ? 'bad' : 'neutral'} className="gap-1">
                    <LockIcon size="xs" />{' '}
                    {card2TimedOut ? '答题卡 2 已超时锁定，请提交答卷' : '答题卡 1（写作+听力）已锁定收缴'}
                  </Badge>
                </div>
              </div>

              {card2Tab === 'translation' ? (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  {translationPromptCollapsed ? (
                    <Surface
                      elevation="raised"
                      padding="sm"
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 lg:col-span-12"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <Badge tone="sectionA">Part IV Translation</Badge>
                        <Badge tone="neutral">{payload.translation.category}</Badge>
                        <span className="truncate text-caption text-ink-3">
                          {payload.translation.sourceCn}
                        </span>
                      </div>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-expanded={false}
                        onClick={() => setTranslationPromptCollapsed(false)}
                      >
                        <ChevronRightIcon size="xs" />
                        <span>展开原文</span>
                      </Button>
                    </Surface>
                  ) : (
                    <Surface elevation="raised" padding="md" className="space-y-3 lg:col-span-5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge tone="sectionA">Part IV Translation</Badge>
                          <Badge tone="neutral">{payload.translation.category}</Badge>
                        </div>
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-expanded={true}
                          onClick={() => setTranslationPromptCollapsed(true)}
                        >
                          收起原文
                        </Button>
                      </div>
                      <p className="selectable text-body leading-relaxed text-ink">
                        {payload.translation.sourceCn}
                      </p>
                    </Surface>
                  )}

                  <Surface
                    elevation="raised"
                    padding="md"
                    className={cn(
                      'space-y-3',
                      translationPromptCollapsed
                        ? 'mx-auto w-full max-w-4xl lg:col-span-12'
                        : 'lg:col-span-7'
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-body font-semibold text-ink">答题卡 2 · 英语译文区</span>
                      <div className="flex items-center gap-2">
                        <span className="tnum font-mono text-fine text-ink-3">
                          词数：{countEnglishWords(translationText)} 词
                        </span>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={card2Locked}
                          onClick={() => {
                            if (!card2Locked) setHandwritingTarget('translation')
                          }}
                        >
                          拍照/粘贴手写卷
                        </Button>
                      </div>
                    </div>
                    <Textarea
                      aria-label="模考翻译输入区"
                      rows={15}
                      disabled={card2Locked}
                      value={translationText}
                      onChange={(e) => {
                        if (!card2Locked) setTranslationText(e.target.value)
                      }}
                      placeholder="请在此输入完整英语译文..."
                      className="resize-y border-line bg-canvas p-4 font-sans text-reading leading-[1.7] text-ink"
                    />
                  </Surface>
                </div>
              ) : (
                <ReadingExamPane
                  passages={payload.reading.passages}
                  activeSection={card2Tab}
                  collapsedPane={readingCollapsedPane}
                  answers={readingAnswers}
                  readonly={card2Locked}
                  onSelectAnswer={(qId, lbl) => {
                    if (card2Locked) return
                    setReadingAnswers((prev) => ({ ...prev, [qId]: lbl }))
                  }}
                  examStrictMode={isStrict}
                  showPosHints={!isStrict}
                  highlightOptionFocus={!isStrict}
                  flaggedQuestions={readingFlaggedMap}
                  onToggleFlag={(qId) => {
                    if (card2Locked) return
                    setFlagged((prev) => ({ ...prev, [`R-${qId}`]: !prev[`R-${qId}`] }))
                  }}
                />
              )}
            </div>
          )}
        </div>
      </main>

      {/* 全局题号速跳答题卡抽屉弹窗 */}
      <Dialog
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="全卷答题卡进度总览"
        description="点击任意未锁定题块可快速跳转；已收缴的答题卡 1 仅展示状态。"
        size="lg"
        footer={
          <Button variant="primary" size="sm" onClick={() => setDrawerOpen(false)}>
            关闭
          </Button>
        }
      >
        <div className="space-y-4 text-fine">
          <div className="flex items-center justify-between rounded-ctl border border-line bg-surface-sunken/50 px-3 py-2">
            <span>Part I 写作（答题卡 1 正面）</span>
            <Badge tone={stage === 'writing' ? 'brand' : 'neutral'}>
              {stage === 'writing' ? '作答中' : '已收缴锁定'} · {countEnglishWords(writingText)} 词
            </Badge>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Part II 听力（1–25 题）</span>
              <span className="text-caption text-ink-3">
                已答 {listeningAnsweredCount}/25 {stage === 'reading_translation' || listeningLocked ? '· 已锁定' : ''}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {allListeningQuestions.map((q) => {
                const answered = Boolean(listeningAnswers[q.id])
                const isFlagged = Boolean(flagged[`L-${q.id}`])
                const canJump = stage === 'listening'
                return (
                  <button
                    key={q.id}
                    type="button"
                    disabled={!canJump}
                    aria-label={`听力第 ${q.qNo} 题${answered ? '，已答' : '，未答'}${isFlagged ? '，已标记' : ''}`}
                    onClick={() => {
                      if (!canJump) return
                      setDrawerOpen(false)
                      requestAnimationFrame(() => {
                        const target = document.querySelector<HTMLElement>(
                          `[data-listening-qno="${q.id}"]`
                        )
                        target?.scrollIntoView({
                          block: 'center',
                          behavior: prefersReducedMotion() ? 'auto' : 'smooth'
                        })
                      })
                    }}
                    className={cn(
                      'tnum relative inline-flex h-7 w-7 items-center justify-center rounded-sm border font-mono text-caption transition-colors',
                      isFlagged && 'ring-1 ring-warn',
                      answered
                        ? 'border-accent bg-accent-soft font-semibold text-accent'
                        : 'border-line bg-surface text-ink-3',
                      canJump ? 'cursor-pointer hover:border-accent' : 'cursor-default'
                    )}
                  >
                    {q.qNo}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Part III 阅读（26–55 题）</span>
              <span className="text-caption text-ink-3">已答 {readingAnsweredCount}/30</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {allReadingQuestions.map((q) => {
                const answered = Boolean(readingAnswers[q.id])
                const isFlagged = Boolean(flagged[`R-${q.id}`])
                return (
                  <button
                    key={q.id}
                    type="button"
                    disabled={stage !== 'reading_translation'}
                    onClick={() => {
                      setCard2Tab(q.sectionCode)
                      setDrawerOpen(false)
                    }}
                    className={cn(
                      'tnum inline-flex h-7 w-7 items-center justify-center rounded-sm border font-mono text-caption',
                      isFlagged && 'ring-1 ring-warn',
                      answered
                        ? 'border-accent bg-accent-soft text-accent font-semibold'
                        : 'border-line bg-surface text-ink-3'
                    )}
                  >
                    {q.qNo}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex items-center justify-between rounded-ctl border border-line bg-surface-sunken/50 px-3 py-2">
            <span>Part IV 段落翻译（答题卡 2）</span>
            <Button
              size="xs"
              variant="ghost"
              disabled={stage !== 'reading_translation'}
              onClick={() => {
                setCard2Tab('translation')
                setDrawerOpen(false)
              }}
            >
              {countEnglishWords(translationText)} 词 · 去作答
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 二次确认弹窗 */}
      <Dialog
        open={confirmAction !== null}
        onClose={() => {
          if (!submitting && !exiting) setConfirmAction(null)
        }}
        lightDismiss={!submitting && !exiting}
        size="sm"
        title={
          confirmAction === 'to-listening'
            ? '确认结束写作并进入听力？'
            : confirmAction === 'to-card2'
              ? '确认收缴答题卡 1？'
              : confirmAction === 'submit'
                ? '确认整卷交卷？'
                : '暂离模考考场？'
        }
        footer={
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={submitting || exiting}
              onClick={() => setConfirmAction(null)}
            >
              继续作答
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={submitting || exiting}
              disabled={submitting || exiting}
              onClick={() => {
                if (confirmAction === 'to-listening') transitionToStage('listening')
                else if (confirmAction === 'to-card2') transitionToStage('reading_translation')
                else if (confirmAction === 'submit') void handleFinalSubmit()
                else if (confirmAction === 'exit') {
                  if (exitedRef.current) return
                  exitedRef.current = true
                  setExiting(true)
                  setConfirmAction(null)
                  setHandwritingTarget(null)
                  setDrawerOpen(false)
                  audioRef.current?.pause()
                  void (async () => {
                    let saved = await persistCheckpoint()
                    if (!saved) saved = await persistCheckpoint()
                    if (!saved) {
                      toast.error('断点进度保存失败，请检查本地存储权限')
                    }
                    onExitArena()
                  })()
                }
              }}
            >
              {confirmAction === 'to-listening'
                ? '锁写作进听力'
                : confirmAction === 'to-card2'
                  ? '收缴卡 1 进卡 2'
                  : confirmAction === 'submit'
                    ? '确认整卷交卷'
                    : '保存并暂离'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {confirmAction === 'to-listening' && countEnglishWords(writingText) === 0 && (
            <InlineAlert tone="warn">
              当前作文区为 0 词，进入听力后写作区将被永久锁定，无法再补充或修改。
            </InlineAlert>
          )}
          {confirmAction === 'to-card2' &&
            allListeningQuestions.length - listeningAnsweredCount > 0 && (
              <InlineAlert tone="warn">
                听力还有 {allListeningQuestions.length - listeningAnsweredCount}{' '}
                题未作答，收缴答题卡 1 后将不可回看或补选。
              </InlineAlert>
            )}
          {confirmAction === 'submit' &&
            (allReadingQuestions.length - readingAnsweredCount > 0 ||
              countEnglishWords(translationText) === 0) && (
              <InlineAlert tone="warn">
                {allReadingQuestions.length - readingAnsweredCount > 0
                  ? `阅读还有 ${allReadingQuestions.length - readingAnsweredCount} 题未作答`
                  : ''}
                {allReadingQuestions.length - readingAnsweredCount > 0 &&
                countEnglishWords(translationText) === 0
                  ? '，'
                  : ''}
                {countEnglishWords(translationText) === 0 ? '翻译区当前为 0 词' : ''}
                ，交卷后将无法继续作答。
              </InlineAlert>
            )}
          <p className="text-body leading-relaxed text-ink-2">
            {confirmAction === 'to-listening' &&
              '进入 Part II 听力后，Part I 写作正文将被永久锁定且不可修改，确定现在进入听力吗？'}
            {confirmAction === 'to-card2' &&
              '进入答题卡 2 后，答题卡 1（写作 + 听力 25 题）将强制收缴锁定，不可回看修改。'}
            {confirmAction === 'submit' &&
              `当前阅读已答 ${readingAnsweredCount}/30 题、翻译 ${countEnglishWords(translationText)} 词。交卷后将立刻结算 710 分成绩单并同步错题本。`}
            {confirmAction === 'exit' &&
              '系统已自动为您保存断点进度，您可以稍后从「710 分模考大厅」点击继续考场恢复。'}
          </p>
        </div>
      </Dialog>

      <HandwritingUploadModal
        open={handwritingTarget !== null}
        onClose={() => setHandwritingTarget(null)}
        taskType={handwritingTarget ?? 'writing'}
        setKey={payload.wtSetKey}
        hasExistingDraft={
          handwritingTarget === 'writing'
            ? writingText.trim().length > 0
            : translationText.trim().length > 0
        }
        onOpenSettings={onOpenSettings}
        onApplyTranscript={(text, mode) => {
          if (handwritingTarget === 'writing') {
            if (stage !== 'writing') {
              setHandwritingTarget(null)
              toast.warn('答题卡 1（写作）已收缴锁定，无法再写入内容')
              return
            }
            setWritingText((prev) => (mode === 'append' && prev.trim() ? `${prev.trimEnd()}\n\n${text}` : text))
          } else if (handwritingTarget === 'translation') {
            if (stage !== 'reading_translation' || card2Locked) {
              setHandwritingTarget(null)
              toast.warn('答题卡 2（翻译）已锁定，无法再写入内容')
              return
            }
            setTranslationText((prev) => (mode === 'append' && prev.trim() ? `${prev.trimEnd()}\n\n${text}` : text))
          } else {
            return
          }
          toast.success('已将手写答题纸转录填入答卷')
        }}
      />
    </div>
  )
}
