import { useEffect, useState } from 'react'
import { formatClockMs } from '../../lib/format'

interface ElapsedTimerProps {
  /** 开考时刻（毫秒时间戳） */
  startedAt: number
}

/**
 * 正计时器。刻意做成叶子组件并自己持有 interval：
 * 若把「每秒 setState」放在 PlayerPage 里，整页（含波形、原文 200 行）会每秒重渲染一次。
 */
export default function ElapsedTimer({ startedAt }: ElapsedTimerProps): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])

  const elapsed = startedAt > 0 ? Math.max(0, now - startedAt) : 0

  return (
    <span className="inline-flex shrink-0 items-center gap-2 rounded-ctl border border-line-strong bg-surface-sunken px-3 py-1 font-mono text-fine font-semibold text-ink tnum">
      <span className="text-caption font-normal text-ink-3">用时</span>
      <span>{formatClockMs(elapsed)}</span>
    </span>
  )
}
