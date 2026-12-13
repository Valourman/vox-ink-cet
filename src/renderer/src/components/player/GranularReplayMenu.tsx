import { useMemo } from 'react'
import {
  buildQuestionReplayWindows,
  type ReplayWindow
} from '@shared/replay-windows'
import type { TranscriptLine } from '@shared/types/domain'
import { cn } from '../../lib/cn'
import { formatClockMs } from '../../lib/format'
import { Button, ChevronDownIcon, PauseIcon, PlayIcon, Popover } from '../ui'

export interface GranularReplayMenuProps {
  /** 直接传入已计算的时间窗（优先级高于 question + transcripts） */
  windows?: readonly ReplayWindow[]
  /** 题目时间信息；未传 windows 时自动调用 buildQuestionReplayWindows */
  question?: { audioStartMs?: number | null; audioEndMs?: number | null; id?: number }
  /** 所属试卷或单元的逐句原文 */
  transcripts?: readonly TranscriptLine[]
  /** 选中某个粒度时间窗时触发播放 */
  onPlayWindow: (startMs: number, endMs: number, window: ReplayWindow) => void
  /** 停止当前播放（用于再次点击正在播放的窗口时切换停止） */
  onStop?: () => void
  /** 当前是否处于播放中 */
  isPlaying?: boolean
  /** 当前正在播放的区间，用于高亮对应档位 */
  activeRange?: { startMs: number; endMs: number } | null
  disabled?: boolean
  size?: 'xs' | 'sm'
  className?: string
  /** 单窗口直放时的自定义文案（默认「回听」） */
  label?: string
}

function isSameRange(
  a: { startMs: number; endMs: number } | null | undefined,
  b: { startMs: number; endMs: number }
): boolean {
  return Boolean(a && Math.abs(a.startMs - b.startMs) <= 50 && Math.abs(a.endMs - b.endMs) <= 50)
}

/**
 * 题级三粒度听力回听下拉菜单（核心定位句 / 答案上下文 / 题目提问句）。
 * 若仅存在一个有效时间窗，自动退化为快捷直放按钮。
 */
export default function GranularReplayMenu({
  windows,
  question,
  transcripts,
  onPlayWindow,
  onStop,
  isPlaying = false,
  activeRange = null,
  disabled = false,
  size = 'xs',
  className,
  label = '回听'
}: GranularReplayMenuProps): React.JSX.Element | null {
  const validWindows = useMemo<ReplayWindow[]>(() => {
    const raw =
      windows ??
      (question ? buildQuestionReplayWindows(question, transcripts ? [...transcripts] : []) : [])
    return raw.filter((w) => Number.isFinite(w.startMs) && Number.isFinite(w.endMs) && w.endMs > w.startMs)
  }, [windows, question, transcripts])

  if (validWindows.length === 0) return null

  // 只有一个有效窗口：快捷直放 / 再次点击停止
  if (validWindows.length === 1) {
    const only = validWindows[0]!
    const active = isPlaying && (activeRange ? isSameRange(activeRange, only) : true)
    const rangeText = `${formatClockMs(only.startMs)}–${formatClockMs(only.endMs)}`

    return (
      <span
        className={cn('inline-flex shrink-0', className)}
        onClick={(e) => e.stopPropagation()}
      >
        <Button
          size={size}
          variant={active ? 'primary' : 'outline'}
          disabled={disabled}
          leftIcon={active ? <PauseIcon size="xs" /> : <PlayIcon size="xs" />}
          onClick={() => {
            if (active && onStop) {
              onStop()
            } else {
              onPlayWindow(only.startMs, only.endMs, only)
            }
          }}
          title={`${only.label} (${rangeText})`}
        >
          <span>{active ? '停止' : label}</span>
        </Button>
      </span>
    )
  }

  return (
    <span
      className={cn('inline-flex shrink-0', className)}
      onClick={(e) => e.stopPropagation()}
    >
      <Popover
        placement="bottom-end"
        role="group"
        aria-label="选择听力回听粒度"
        className="w-60 p-1.5"
        renderTrigger={(triggerProps, state) => (
          <Button
            {...triggerProps}
            size={size}
            variant={isPlaying ? 'primary' : 'outline'}
            disabled={disabled}
            leftIcon={isPlaying ? <PauseIcon size="xs" /> : <PlayIcon size="xs" />}
            rightIcon={
              <ChevronDownIcon
                size="xs"
                className={cn('transition-transform duration-150', state.open && 'rotate-180')}
              />
            }
            title="选择回听粒度（核心定位句 / 答案上下文 / 题目提问句）"
          >
            <span>{label}</span>
          </Button>
        )}
      >
        {({ close }) => (
          <div className="flex flex-col gap-0.5">
            <div className="px-2 py-1 text-micro font-medium tracking-wide text-ink-3">
              选择回听范围
            </div>
            {validWindows.map((win) => {
              const active = isPlaying && isSameRange(activeRange, win)
              return (
                <button
                  key={`${win.granularity}-${win.startMs}-${win.endMs}`}
                  type="button"
                  onClick={() => {
                    if (active && onStop) {
                      onStop()
                    } else {
                      onPlayWindow(win.startMs, win.endMs, win)
                    }
                    close()
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-sm px-2.5 py-2 text-left text-fine transition-colors',
                    active
                      ? 'bg-accent-soft font-medium text-accent'
                      : 'text-ink hover:bg-surface-sunken'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {active ? (
                      <PauseIcon size="xs" className="shrink-0 text-accent" />
                    ) : (
                      <PlayIcon size="xs" className="shrink-0 text-ink-3" />
                    )}
                    <span className="truncate">{win.label}</span>
                  </span>
                  <span className="tnum shrink-0 font-mono text-micro text-ink-3">
                    {formatClockMs(win.startMs)}–{formatClockMs(win.endMs)}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </Popover>
    </span>
  )
}
