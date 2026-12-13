import { useEffect, useRef, useState } from 'react'
import { formatClockMs } from '../../lib/format'
import { usePlayerStore } from '../../stores/player.store'
import { cn } from '../../lib/cn'

interface CountdownTimerProps {
  /** 音频总时长（毫秒） */
  totalDurationMs: number
}

const URGENT_THRESHOLD_MS = 5 * 60 * 1000

/**
 * 模考倒计时器：按 audio_assets.duration_ms - currentTimeMs 倒计剩余时间。
 * 叶子组件内自持刷新，增加秒级去重，避免高频驱动重渲染。
 */
export default function CountdownTimer({
  totalDurationMs
}: CountdownTimerProps): React.JSX.Element {
  const [remainingMs, setRemainingMs] = useState(() => {
    const { currentTimeMs, durationMs } = usePlayerStore.getState()
    const total = totalDurationMs > 0 ? totalDurationMs : durationMs
    return Math.max(0, total - currentTimeMs)
  })
  const lastSecRef = useRef(Math.floor(remainingMs / 1000))

  useEffect(() => {
    const update = (): void => {
      const { currentTimeMs, durationMs } = usePlayerStore.getState()
      const total = totalDurationMs > 0 ? totalDurationMs : durationMs
      const left = Math.max(0, total - currentTimeMs)
      const sec = Math.floor(left / 1000)
      if (sec !== lastSecRef.current) {
        lastSecRef.current = sec
        setRemainingMs(left)
      }
    }

    const { currentTimeMs, durationMs } = usePlayerStore.getState()
    const total = totalDurationMs > 0 ? totalDurationMs : durationMs
    const initialLeft = Math.max(0, total - currentTimeMs)
    lastSecRef.current = Math.floor(initialLeft / 1000)
    setRemainingMs(initialLeft)

    const timer = window.setInterval(update, 500)
    return () => window.clearInterval(timer)
  }, [totalDurationMs])

  const isUrgent = remainingMs > 0 && remainingMs <= URGENT_THRESHOLD_MS

  return (
    <span
      data-urgent={isUrgent ? 'true' : 'false'}
      className={cn(
        'inline-flex shrink-0 items-center gap-2 rounded-ctl border px-3 py-1 font-mono text-fine font-semibold tnum',
        isUrgent
          ? 'border-warn bg-warn-soft/60 text-warn'
          : 'border-line-strong bg-surface-sunken text-accent'
      )}
    >
      <span className="text-caption font-normal text-ink-3">倒计时</span>
      <span>{formatClockMs(remainingMs)}</span>
    </span>
  )
}
