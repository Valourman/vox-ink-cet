import { useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from 'react'
import type { MockDraftPayload, MockExamStage } from '@shared/types/domain'
import { cn } from '../../lib/cn'
import { formatCountdownSec } from '../../lib/format'
import { AlertTriangleIcon, ClockIcon } from '../ui'

export const STAGE1_WRITING_SEC = 30 * 60
export const STRICT_CARD1_COLLECT_SEC = 5
export const STAGE3_CARD2_SEC = 70 * 60

export interface MockStageClockHandle {
  getSnapshot: () => {
    stageElapsedMs: MockDraftPayload['stageElapsedMs']
    listeningBufferRemainingSec: number
  }
}

export interface MockStageClockProps {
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
  ref?: Ref<MockStageClockHandle>
}

/** 独立叶计时器：隔离每秒刷新，避免整个考场与 30 题阅读区每秒重渲染，且不在 state updater 中触发副作用 */
export function MockStageClock({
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
}: MockStageClockProps): React.JSX.Element {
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
