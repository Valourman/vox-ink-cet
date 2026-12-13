import { usePlayerStore, PLAYBACK_RATES } from '../../stores/player.store'
import { useSettingsStore } from '../../stores/settings.store'
import { playerEngine } from '../../lib/player-engine'
import { getEffectiveShortcutLabel } from '../../lib/shortcuts'
import { findNextStart, findPrevStart } from '../../lib/sentences'
import { formatClockMs } from '../../lib/format'
import {
  Button,
  IconButton,
  PauseIcon,
  PlayIcon,
  SkipBackSecondsIcon,
  SkipForwardSecondsIcon,
  SkipNextIcon,
  SkipPrevIcon
} from '../ui'
import { cn } from '../../lib/cn'

/** 单独抽出来的叶子组件：只有它订阅 currentTimeMs，父级控制条不订阅 */
function TimeCode(): React.JSX.Element {
  const currentTimeMs = usePlayerStore((s) => s.currentTimeMs)
  const durationMs = usePlayerStore((s) => s.durationMs)

  return (
    <div className="flex shrink-0 items-baseline gap-1 font-mono text-body font-semibold tnum">
      <span className="text-ink">{formatClockMs(currentTimeMs)}</span>
      <span className="font-normal text-ink-4">/</span>
      <span className="font-normal text-ink-3">{formatClockMs(durationMs)}</span>
    </div>
  )
}

export interface PlayerControlsProps {
  /** 逐句时间轴（升序毫秒）。空数组代表这套卷还没有对齐数据，跳句按钮置灰 */
  sentenceStarts: number[]
  /** 是否允许暂停/播放 */
  canTogglePlay?: boolean
  /** 是否允许 seek（快退、快进、跳句） */
  canSeek?: boolean
  /** 是否允许调整倍速（模考锁定 1.0x） */
  canChangeRate?: boolean
  /** 控制条整体是否禁用置灰 */
  disabled?: boolean
  /** 快进/快退步进秒数（默认 5 秒保持全卷兼容，专项控制台可传 3 秒） */
  skipStepSec?: number
}

export default function PlayerControls({
  sentenceStarts,
  canTogglePlay = true,
  canSeek = true,
  canChangeRate = true,
  disabled = false,
  skipStepSec = 5
}: PlayerControlsProps): React.JSX.Element {
  const playing = usePlayerStore((s) => s.playing)
  const rate = usePlayerStore((s) => s.rate)
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)

  const hasSentences = sentenceStarts.length > 0
  const togglePlayLabel = getEffectiveShortcutLabel('player.togglePlay', customShortcuts, '')
  const prevSentenceLabel = getEffectiveShortcutLabel('player.prevSentence', customShortcuts, '')
  const nextSentenceLabel = getEffectiveShortcutLabel('player.nextSentence', customShortcuts, '')

  const sentenceDisabledReason = disabled
    ? '播放器当前不可用'
    : !canSeek
      ? '全真模考期间不可跳句'
      : !hasSentences
        ? '逐句时间轴尚未生成，无法跳句'
        : undefined
  const seekDisabledReason = disabled
    ? '播放器当前不可用'
    : !canSeek
      ? '全真模考期间不可快进或快退'
      : undefined
  const playTitle = disabled
    ? '播放器当前不可用'
    : !canTogglePlay
      ? '全真模考连播中，不可暂停'
      : playing
        ? togglePlayLabel
          ? `暂停（${togglePlayLabel}）`
          : '暂停'
        : togglePlayLabel
          ? `播放（${togglePlayLabel}）`
          : '播放'
  const prevTitle =
    sentenceDisabledReason ?? (prevSentenceLabel ? `上一句（${prevSentenceLabel}）` : '上一句')
  const nextTitle =
    sentenceDisabledReason ?? (nextSentenceLabel ? `下一句（${nextSentenceLabel}）` : '下一句')

  const jumpSentence = (direction: -1 | 1): void => {
    if (!canSeek || disabled) return
    // 用 getState() 读当前时间：如果在组件里订阅 currentTimeMs，整个控制条会 10Hz 重渲染
    const currentMs = usePlayerStore.getState().currentTimeMs
    const target =
      direction === 1
        ? findNextStart(sentenceStarts, currentMs)
        : findPrevStart(sentenceStarts, currentMs)
    if (target === null) return
    usePlayerStore.getState().seek(target)
  }

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-3 transition-opacity duration-200',
        disabled && 'select-none opacity-55'
      )}
    >
      <div className="flex shrink-0 items-center gap-1">
        <IconButton
          label={prevTitle}
          title={prevTitle}
          variant="outline"
          disabled={!hasSentences || !canSeek || disabled}
          onClick={() => jumpSentence(-1)}
        >
          <SkipPrevIcon size="sm" />
        </IconButton>

        <Button
          variant="outline"
          size="sm"
          aria-label={`后退 ${skipStepSec} 秒`}
          title={seekDisabledReason ?? `后退 ${skipStepSec} 秒`}
          disabled={!canSeek || disabled}
          onClick={() => {
            if (canSeek && !disabled) playerEngine.skipSeconds(-skipStepSec)
          }}
          className="h-9 gap-1 px-2.5 font-mono text-micro font-semibold text-ink-2 tnum"
        >
          <SkipBackSecondsIcon size="sm" />
          <span>{skipStepSec}s</span>
        </Button>

        <button
          type="button"
          disabled={!canTogglePlay || disabled}
          onClick={() => {
            if (canTogglePlay && !disabled) playerEngine.togglePlay()
          }}
          aria-label={playTitle}
          title={playTitle}
          className={cn(
            'mx-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-pill border transition-[transform,background-color,border-color,box-shadow] duration-[var(--dur-fast)]',
            !canTogglePlay || disabled
              ? 'cursor-not-allowed border-line-strong bg-surface-sunken text-ink-4 opacity-50 shadow-none'
              : 'border-accent bg-accent text-accent-ink shadow-md hover:bg-accent-hover motion-safe:hover:scale-105 motion-safe:active:scale-95'
          )}
        >
          {playing ? <PauseIcon size="md" /> : <PlayIcon size="md" className="ml-0.5" />}
        </button>

        <Button
          variant="outline"
          size="sm"
          aria-label={`前进 ${skipStepSec} 秒`}
          title={seekDisabledReason ?? `前进 ${skipStepSec} 秒`}
          disabled={!canSeek || disabled}
          onClick={() => {
            if (canSeek && !disabled) playerEngine.skipSeconds(skipStepSec)
          }}
          className="h-9 gap-1 px-2.5 font-mono text-micro font-semibold text-ink-2 tnum"
        >
          <span>{skipStepSec}s</span>
          <SkipForwardSecondsIcon size="sm" />
        </Button>

        <IconButton
          label={nextTitle}
          title={nextTitle}
          variant="outline"
          disabled={!hasSentences || !canSeek || disabled}
          onClick={() => jumpSentence(1)}
        >
          <SkipNextIcon size="sm" />
        </IconButton>
      </div>

      <TimeCode />

      {!hasSentences && (
        <span className="min-w-0 truncate text-caption text-warn">
          逐句时间轴尚未生成，跳句不可用
        </span>
      )}

      {/* 倍速控件：模考时锁定 1.0x */}
      {!canChangeRate ? (
        <div className="ml-auto flex shrink-0 items-center gap-1.5 rounded-ctl border border-line bg-surface-sunken px-2.5 py-1 font-mono text-caption font-medium text-ink-2 tnum">
          <span>1.0×</span>
          <span className="text-micro text-ink-3">锁定</span>
        </div>
      ) : (
        <div
          role="group"
          aria-label="播放倍速"
          className="ml-auto flex shrink-0 items-center gap-0.5 rounded-ctl border border-line bg-surface-sunken p-0.5"
        >
          {PLAYBACK_RATES.map((value) => {
            const active = Math.abs(rate - value) < 1e-6
            return (
              <button
                key={value}
                type="button"
                disabled={disabled}
                title={disabled ? '播放器当前不可用' : `切换 ${value.toFixed(1)}× 倍速`}
                onClick={() => {
                  if (!disabled) usePlayerStore.getState().setRate(value)
                }}
                aria-pressed={active}
                className={cn(
                  'min-h-7 rounded-sm border px-2 font-mono text-caption tnum transition-[transform,color,background-color,border-color] duration-150 motion-safe:active:scale-95',
                  active
                    ? 'border-line-strong bg-surface font-semibold text-accent shadow-sm'
                    : 'border-transparent text-ink-3 hover:text-ink'
                )}
              >
                {value.toFixed(1)}×
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
