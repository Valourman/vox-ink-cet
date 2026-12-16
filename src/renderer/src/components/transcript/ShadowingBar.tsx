import { useCallback, useEffect, useRef, useState } from 'react'
import type { TranscriptLine } from '@shared/types/domain'
import { usePlayerStore } from '../../stores/player.store'
import { playerEngine } from '../../lib/player-engine'
import {
  SHADOWING_MAX_DURATION_MS,
  useShadowingRecorder
} from '../../hooks/useShadowingRecorder'
import { cn } from '../../lib/cn'
import {
  AlertCircleIcon,
  Badge,
  Button,
  CloseIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  VolumeIcon
} from '../ui'

const AB_PAUSE_MS = 450

type AbComparePhase = 'idle' | 'original' | 'gap' | 'mine'

export interface ShadowingBarProps {
  line: TranscriptLine
  disabled?: boolean
  onSeek: (ms: number) => void
  onClose: () => void
}

function formatSeconds(ms: number): string {
  const safe = Math.max(0, ms)
  return `${(safe / 1000).toFixed(1)}s`
}

function MicGlyph(): React.JSX.Element {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="22" />
    </svg>
  )
}

function StopSquareGlyph(): React.JSX.Element {
  return (
    <svg width={10} height={10} viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      <rect x="2" y="2" width="8" height="8" rx="1.5" />
    </svg>
  )
}

function DownloadGlyph(): React.JSX.Element {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  )
}

/**
 * 单句跟读对比工作条：支持原句示范、60s 上限录音 + 16 段实时电平条、
 * 「原音 ⇄ 我的跟读」A/B 交替连播、时长对比与 .webm 导出。
 */
export default function ShadowingBar({
  line,
  disabled = false,
  onSeek,
  onClose
}: ShadowingBarProps): React.JSX.Element {
  const {
    status,
    isRecording,
    isPlaying,
    recordingMs,
    levels,
    audioUrl,
    error,
    startRecording,
    stopRecording,
    playRecording,
    stopPlayback,
    resetRecording
  } = useShadowingRecorder({
    sentenceKey: line.id,
    disabled
  })

  const [isPlayingOriginal, setIsPlayingOriginal] = useState(false)
  const [abPhase, setAbPhase] = useState<AbComparePhase>('idle')

  const originalRafRef = useRef<number | null>(null)
  const originalTimeoutRef = useRef<number | null>(null)
  const abTimerRef = useRef<number | null>(null)
  const runTokenRef = useRef(0)

  const sentenceDurationMs = Math.max(200, line.endMs - line.startMs)

  const clearOriginalWatchers = useCallback(() => {
    if (originalRafRef.current !== null) {
      cancelAnimationFrame(originalRafRef.current)
      originalRafRef.current = null
    }
    if (originalTimeoutRef.current !== null) {
      window.clearTimeout(originalTimeoutRef.current)
      originalTimeoutRef.current = null
    }
  }, [])

  const stopAllAudio = useCallback(
    (pauseMainPlayer: boolean) => {
      runTokenRef.current += 1
      clearOriginalWatchers()
      if (abTimerRef.current !== null) {
        window.clearTimeout(abTimerRef.current)
        abTimerRef.current = null
      }
      if (pauseMainPlayer) {
        playerEngine.pause()
      }
      stopPlayback()
      setIsPlayingOriginal(false)
      setAbPhase('idle')
    },
    [clearOriginalWatchers, stopPlayback]
  )

  useEffect(() => {
    if (disabled) {
      stopAllAudio(true)
    }
  }, [disabled, stopAllAudio])

  useEffect(() => {
    return () => {
      stopAllAudio(false)
    }
  }, [line.id, stopAllAudio])

  const playOriginalSegment = useCallback((): Promise<boolean> => {
    if (disabled || !playerEngine.ready) {
      return Promise.resolve(false)
    }

    clearOriginalWatchers()
    stopPlayback()
    const token = runTokenRef.current
    const startMs = Math.max(0, line.startMs)
    const endMs = Math.max(startMs + 200, line.endMs)
    const rate = usePlayerStore.getState().rate || 1

    usePlayerStore.getState().clearLoop()
    onSeek(startMs)
    playerEngine.play()
    setIsPlayingOriginal(true)

    return new Promise<boolean>((resolve) => {
      let settled = false
      const startedAt = Date.now()
      const maxWaitMs = Math.ceil((endMs - startMs) / rate) + 1800

      const finish = (completed: boolean): void => {
        if (settled) return
        settled = true
        clearOriginalWatchers()
        if (completed) {
          playerEngine.pause()
        }
        setIsPlayingOriginal(false)
        resolve(completed)
      }

      originalTimeoutRef.current = window.setTimeout(() => {
        finish(runTokenRef.current === token)
      }, maxWaitMs)

      const watch = (): void => {
        if (runTokenRef.current !== token) {
          finish(false)
          return
        }
        const currentMs = playerEngine.getCurrentMs()
        if (currentMs >= endMs - 25) {
          finish(true)
          return
        }
        // 给 WaveSurfer 一点起播缓冲时间，若中途被用户手动暂停则退出
        if (Date.now() - startedAt > 350 && !usePlayerStore.getState().playing) {
          finish(false)
          return
        }
        originalRafRef.current = requestAnimationFrame(watch)
      }

      originalRafRef.current = requestAnimationFrame(watch)
    })
  }, [clearOriginalWatchers, disabled, line.endMs, line.startMs, onSeek, stopPlayback])

  const handleToggleOriginal = async (): Promise<void> => {
    if (isPlayingOriginal && abPhase === 'idle') {
      stopAllAudio(true)
      return
    }
    stopAllAudio(false)
    await playOriginalSegment()
  }

  const handleToggleRecord = async (): Promise<void> => {
    if (isRecording) {
      stopRecording()
      return
    }
    stopAllAudio(true)
    await startRecording()
  }

  const handleTogglePlayMine = async (): Promise<void> => {
    if (isPlaying && abPhase === 'idle') {
      stopPlayback()
      return
    }
    stopAllAudio(true)
    await playRecording()
  }

  const handleToggleAbCompare = async (): Promise<void> => {
    if (abPhase !== 'idle') {
      stopAllAudio(true)
      return
    }
    if (!audioUrl || disabled) return

    stopAllAudio(false)
    const token = runTokenRef.current

    setAbPhase('original')
    const origOk = await playOriginalSegment()
    if (!origOk || runTokenRef.current !== token) {
      setAbPhase('idle')
      return
    }

    setAbPhase('gap')
    await new Promise<void>((resolve) => {
      abTimerRef.current = window.setTimeout(() => {
        abTimerRef.current = null
        resolve()
      }, AB_PAUSE_MS)
    })
    if (runTokenRef.current !== token) {
      setAbPhase('idle')
      return
    }

    setAbPhase('mine')
    await playRecording()
    if (runTokenRef.current === token) {
      setAbPhase('idle')
    }
  }

  const handleDownload = (): void => {
    if (!audioUrl) return
    const link = document.createElement('a')
    link.href = audioUrl
    link.download = `shadowing-line-${line.id}.webm`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const handleClose = (): void => {
    stopAllAudio(true)
    resetRecording()
    onClose()
  }

  const hasRecording = status === 'recorded' && Boolean(audioUrl)
  const durationDeltaMs = hasRecording ? recordingMs - sentenceDurationMs : 0
  const maxRatioPct = Math.min(
    100,
    Math.round((recordingMs / SHADOWING_MAX_DURATION_MS) * 100)
  )

  return (
    <div
      role="region"
      aria-label="单句跟读对比"
      onClick={(e) => e.stopPropagation()}
      className="mt-1.5 rounded-ctl border border-accent/25 bg-surface-sunken/85 px-3 py-2.5 text-fine"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant={isPlayingOriginal && abPhase === 'idle' ? 'primary' : 'outline'}
          size="sm"
          disabled={disabled || isRecording}
          leftIcon={
            isPlayingOriginal && abPhase === 'idle' ? (
              <PauseIcon size="xs" />
            ) : (
              <VolumeIcon size="xs" />
            )
          }
          onClick={() => void handleToggleOriginal()}
          title="播放原句示范"
        >
          {isPlayingOriginal && abPhase === 'idle' ? '暂停示范' : '原句示范'}
        </Button>

        <Button
          variant={isRecording ? 'danger' : hasRecording ? 'subtle' : 'primary'}
          size="sm"
          disabled={disabled || status === 'requesting'}
          leftIcon={isRecording ? <StopSquareGlyph /> : <MicGlyph />}
          onClick={() => void handleToggleRecord()}
          title={isRecording ? '停止录音（上限 60 秒）' : '开始录制我的跟读'}
        >
          {status === 'requesting'
            ? '请求麦克风…'
            : isRecording
              ? `停止 ${formatSeconds(recordingMs)}`
              : hasRecording
                ? '重录'
                : '开始跟读'}
        </Button>

        {hasRecording && (
          <>
            <Button
              variant={isPlaying && abPhase === 'idle' ? 'primary' : 'outline'}
              size="sm"
              disabled={disabled || isRecording}
              leftIcon={
                isPlaying && abPhase === 'idle' ? (
                  <PauseIcon size="xs" />
                ) : (
                  <PlayIcon size="xs" />
                )
              }
              onClick={() => void handleTogglePlayMine()}
              title="回放我的跟读录音"
            >
              {isPlaying && abPhase === 'idle' ? '停止' : '听我的'}
            </Button>

            <Button
              variant={abPhase !== 'idle' ? 'primary' : 'subtle'}
              size="sm"
              disabled={disabled || isRecording}
              onClick={() => void handleToggleAbCompare()}
              title="先播原句，停顿片刻后自动播我的跟读"
            >
              {abPhase === 'original'
                ? '对比：原音中…'
                : abPhase === 'gap'
                  ? '对比：停顿…'
                  : abPhase === 'mine'
                    ? '对比：跟读中…'
                    : '原音 ⇄ 我的跟读'}
            </Button>
          </>
        )}

        <div className="ml-auto flex items-center gap-1">
          {hasRecording && (
            <>
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<DownloadGlyph />}
                onClick={handleDownload}
                title="下载 .webm 跟读录音"
              >
                导出
              </Button>
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<RefreshIcon size="xs" />}
                onClick={() => {
                  stopAllAudio(false)
                  resetRecording()
                }}
                title="清除当前录音"
              >
                清除
              </Button>
            </>
          )}
          <button
            type="button"
            aria-label="关闭跟读条"
            title="关闭跟读条"
            onClick={handleClose}
            className="flex h-6 w-6 items-center justify-center rounded-sm text-ink-3 transition-colors hover:bg-surface hover:text-ink"
          >
            <CloseIcon size="xs" />
          </button>
        </div>
      </div>

      {/* 16 段实时电平条 + 时长对比 */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex h-6 items-end gap-1 rounded-xs border border-line/70 bg-surface px-2 py-1"
          aria-label="实时麦克风电平"
        >
          {levels.map((level, idx) => {
            const pct = isRecording ? Math.max(12, Math.round(level * 100)) : 12
            return (
              <span
                key={idx}
                className={cn(
                  'w-1 rounded-full transition-[height,background-color] duration-75',
                  isRecording
                    ? level > 0.65
                      ? 'bg-accent'
                      : 'bg-accent/70'
                    : hasRecording
                      ? 'bg-ink-4/60'
                      : 'bg-line'
                )}
                style={{ height: `${pct}%` }}
              />
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-caption text-ink-3 tnum">
          <span>原句 {formatSeconds(sentenceDurationMs)}</span>
          <span>·</span>
          <span>
            跟读 {isRecording || hasRecording ? formatSeconds(recordingMs) : '—'}
          </span>
          {isRecording && (
            <Badge tone="warn" className="text-micro">
              上限 60s ({maxRatioPct}%)
            </Badge>
          )}
          {hasRecording && (
            <Badge
              tone={Math.abs(durationDeltaMs) <= 600 ? 'ok' : 'neutral'}
              className="text-micro"
            >
              {durationDeltaMs >= 0 ? `+${formatSeconds(durationDeltaMs)}` : `-${formatSeconds(Math.abs(durationDeltaMs))}`}
            </Badge>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-2 flex items-center gap-1.5 rounded-xs border border-danger/35 bg-danger-soft/50 px-2.5 py-1.5 text-caption text-danger">
          <AlertCircleIcon size="xs" className="shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  )
}
