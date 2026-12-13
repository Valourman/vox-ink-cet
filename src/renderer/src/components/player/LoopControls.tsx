import { useState } from 'react'
import { MIN_LOOP_MS, usePlayerStore } from '../../stores/player.store'
import { useSettingsStore } from '../../stores/settings.store'
import { formatClockMs } from '../../lib/format'
import { getEffectiveShortcutLabel } from '../../lib/shortcuts'
import { Button, Kbd, RepeatIcon } from '../ui'
import { cn } from '../../lib/cn'

/**
 * A-B 复读控制。
 *
 * 刻意不订阅 currentTimeMs：打点只需要点击瞬间的时间，用 getState() 现取即可，
 * 否则这个组件会跟着播放每秒重渲染 10 次。
 */
export default function LoopControls(): React.JSX.Element {
  const loopRegion = usePlayerStore((s) => s.loopRegion)
  const pendingAMs = usePlayerStore((s) => s.pendingAMs)
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const [hint, setHint] = useState<string | null>(null)

  const anchorMs = pendingAMs ?? loopRegion?.startMs ?? null
  const markALabel = getEffectiveShortcutLabel('player.markA', customShortcuts, '')
  const markBLabel = getEffectiveShortcutLabel('player.markB', customShortcuts, '')
  const clearLoopLabel = getEffectiveShortcutLabel('player.clearLoop', customShortcuts, '')

  const markA = (): void => {
    setHint(null)
    const store = usePlayerStore.getState()
    store.markA(Math.round(store.currentTimeMs))
  }

  const markB = (): void => {
    const store = usePlayerStore.getState()
    const ok = store.markB(Math.round(store.currentTimeMs))
    setHint(ok ? null : `B 点需在 A 点之后至少 ${MIN_LOOP_MS / 1000} 秒`)
  }

  const clear = (): void => {
    setHint(null)
    usePlayerStore.getState().clearLoop()
  }

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <span className="mr-1 inline-flex items-center gap-1.5 text-caption font-medium text-ink-2">
        <RepeatIcon size="xs" className="text-ink-3" />
        A-B 复读
      </span>

      <Button
        size="sm"
        variant="outline"
        onClick={markA}
        title={markALabel ? `设 A 点（快捷键 ${markALabel}）` : '设 A 点'}
      >
        <span>设 A</span>
        {markALabel && <Kbd>{markALabel}</Kbd>}
      </Button>

      <Button
        size="sm"
        variant="outline"
        onClick={markB}
        disabled={anchorMs === null}
        title={
          anchorMs === null
            ? '请先设 A 点'
            : markBLabel
              ? `设 B 点（快捷键 ${markBLabel}）`
              : '设 B 点'
        }
      >
        <span>设 B</span>
        {markBLabel && <Kbd>{markBLabel}</Kbd>}
      </Button>

      <Button
        size="sm"
        variant="ghost"
        onClick={clear}
        disabled={anchorMs === null && loopRegion === null}
        title={
          anchorMs === null && loopRegion === null
            ? '当前未设置 A-B 复读区间'
            : clearLoopLabel
              ? `清除 A-B（快捷键 ${clearLoopLabel}）`
              : '清除 A-B'
        }
      >
        清除
      </Button>

      {hint && <span className="text-caption text-warn">{hint}</span>}
      {!loopRegion && anchorMs !== null && !hint && (
        <span className="text-caption text-ink-3">A 点已打，播放到终点再设 B</span>
      )}

      <div
        className={cn(
          'ml-auto flex shrink-0 items-center gap-2 font-mono text-caption tnum',
          loopRegion ? 'font-semibold text-accent' : anchorMs === null ? 'text-ink-4' : 'text-ink-2'
        )}
      >
        {loopRegion && (
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-pill bg-accent"
          />
        )}
        <span>
          A {anchorMs === null ? '—' : formatClockMs(anchorMs)} → B{' '}
          {loopRegion ? formatClockMs(loopRegion.endMs) : '—'}
        </span>
        {loopRegion && (
          <span className="rounded-xs border border-accent/40 bg-accent-soft px-1.5 py-0.5 text-micro font-semibold text-accent">
            LOOPING
          </span>
        )}
      </div>
    </div>
  )
}
