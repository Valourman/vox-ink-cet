import { useMemo, useState, type ReactNode } from 'react'
import type { PeaksPayload, TranscriptLine } from '@shared/types/domain'
import { usePlayerStore } from '../../stores/player.store'
import { useSettingsStore, type TranscriptMaskLevel } from '../../stores/settings.store'
import { playerEngine } from '../../lib/player-engine'
import { formatClockMs } from '../../lib/format'
import { getEffectiveShortcutLabel } from '../../lib/shortcuts'
import { SECTION_DRILL_RATES } from '../../hooks/useClipPlayer'
import Waveform, { type WaveformMarker } from '../player/Waveform'
import LoopControls from '../player/LoopControls'
import { pickActiveSentenceId } from '../transcript/pickActiveSentence'
import {
  Badge,
  BookmarkIcon,
  Button,
  ChevronRightIcon,
  Collapsible,
  EyeIcon,
  EyeOffIcon,
  IconButton,
  InlineAlert,
  Kbd,
  LockIcon,
  PauseIcon,
  PenLineIcon,
  PlayIcon,
  RepeatIcon,
  Segmented,
  SkipBackSecondsIcon,
  SkipForwardSecondsIcon,
  SkipNextIcon,
  SkipPrevIcon,
  SlidersIcon,
  Surface,
  type SegmentedOption
} from '../ui'
import { cn } from '../../lib/cn'

/**
 * 叶子组件：仅它订阅 currentTimeMs，显示当前篇章相对时间码（从 00:00 到本篇时长）。
 */
function ClipTimeCode({
  clipStartMs,
  clipEndMs
}: {
  clipStartMs: number
  clipEndMs: number
}): React.JSX.Element {
  const currentTimeMs = usePlayerStore((s) => s.currentTimeMs)
  const clipDurationMs = Math.max(0, clipEndMs - clipStartMs)
  const relativeMs = Math.max(0, Math.min(clipDurationMs, currentTimeMs - clipStartMs))

  return (
    <div className="flex shrink-0 items-baseline gap-1 font-mono text-body font-semibold tnum">
      <span className="text-ink">{formatClockMs(relativeMs)}</span>
      <span className="font-normal text-ink-4">/</span>
      <span className="font-normal text-ink-3">{formatClockMs(clipDurationMs)}</span>
    </div>
  )
}

/**
 * 叶子组件：订阅当前句 ID，显示当前句是否已标难点书签并支持一键切换。
 */
function BookmarkCurrentButton({
  sentences,
  bookmarkedSentenceIds,
  shortcutLabel,
  disabled,
  onToggleBookmark
}: {
  sentences: TranscriptLine[]
  bookmarkedSentenceIds: Set<number>
  shortcutLabel: string
  disabled: boolean
  onToggleBookmark: (sentenceId: number) => void
}): React.JSX.Element {
  const activeSentenceId = usePlayerStore((s) => pickActiveSentenceId(s.currentTimeMs, sentences))
  const fallbackId = activeSentenceId ?? sentences[0]?.id ?? null
  const isMarked = fallbackId !== null && bookmarkedSentenceIds.has(fallbackId)
  const count = bookmarkedSentenceIds.size

  return (
    <Button
      size="sm"
      variant={isMarked ? 'primary' : 'outline'}
      disabled={disabled || fallbackId === null}
      aria-pressed={isMarked}
      leftIcon={<BookmarkIcon size="xs" />}
      onClick={() => {
        if (fallbackId !== null) onToggleBookmark(fallbackId)
      }}
      title={
        fallbackId === null
          ? '暂无可标记的字幕句'
          : shortcutLabel
            ? `${isMarked ? '取消难点书签' : '标记当前句为难点'}（${shortcutLabel}）`
            : isMarked
              ? '取消难点书签'
              : '标记当前句为难点'
      }
      className="gap-1.5"
    >
      <span>{isMarked ? '已标难点' : '难点书签'}</span>
      {count > 0 && (
        <span className="rounded-pill bg-surface/20 px-1.5 font-mono text-micro tnum">
          {count}
        </span>
      )}
      {shortcutLabel && <Kbd>{shortcutLabel}</Kbd>}
    </Button>
  )
}

const MASK_OPTIONS: SegmentedOption<TranscriptMaskLevel>[] = [
  { label: '全盲', value: 'blind' },
  { label: '仅英文', value: 'en' },
  { label: '双语', value: 'bilingual' }
]

export interface UnitAudioConsoleProps {
  audioUrl: string
  fileName?: string | null
  peaks: PeaksPayload | number[] | null
  audioDurationMs: number
  clipStartMs: number
  clipEndMs: number
  sentences: readonly TranscriptLine[]
  markers?: WaveformMarker[]
  onMarkerClick?: (marker: WaveformMarker) => void
  /** 是否处于限时实战锁定态（锁定 1.0x、不可跳句、不可解锁字幕与听写） */
  isTimedLocked: boolean
  canSeek: boolean
  canChangeRate: boolean
  disabled?: boolean
  /** 单句复读模式状态 */
  sentenceLoopEnabled: boolean
  onToggleSentenceLoop: () => void
  /** 字幕三级遮罩 */
  maskLevel: TranscriptMaskLevel
  onChangeMaskLevel: (level: TranscriptMaskLevel) => void
  /** 难点书签 */
  bookmarkedSentenceIds: Set<number>
  onToggleBookmark: (sentenceId: number) => void
  /** 逐句听写开关 */
  dictationMode: boolean
  onToggleDictation: () => void
  /** 波形下方题型专属扩展槽（如 Section A 话轮色带、Section C 考点/书签快跳胶囊） */
  afterWaveformSlot?: ReactNode
  /** 精听副控栏右侧扩展操作（如信号词开关、学术生词扫盲） */
  extraSecondaryActions?: ReactNode
  audioError: string | null
  onAudioError: (message: string) => void
  onAudioReady: () => void
  onAudioFinish?: () => void
  onSkipSeconds: (deltaSec: number) => void
  onJumpSentence: (direction: -1 | 1) => void
}

export default function UnitAudioConsole({
  audioUrl,
  fileName,
  peaks,
  audioDurationMs,
  clipStartMs,
  clipEndMs,
  sentences,
  markers,
  onMarkerClick,
  isTimedLocked,
  canSeek,
  canChangeRate,
  disabled = false,
  sentenceLoopEnabled,
  onToggleSentenceLoop,
  maskLevel,
  onChangeMaskLevel,
  bookmarkedSentenceIds,
  onToggleBookmark,
  dictationMode,
  onToggleDictation,
  afterWaveformSlot,
  extraSecondaryActions,
  audioError,
  onAudioError,
  onAudioReady,
  onAudioFinish,
  onSkipSeconds,
  onJumpSentence
}: UnitAudioConsoleProps): React.JSX.Element {
  const playing = usePlayerStore((s) => s.playing)
  const rate = usePlayerStore((s) => s.rate)
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const [waveformCollapsed, setWaveformCollapsed] = useState(false)
  const [secondaryOpen, setSecondaryOpen] = useState(true)

  const sortedSentences = useMemo<TranscriptLine[]>(
    () => sentences.slice().sort((a, b) => a.startMs - b.startMs),
    [sentences]
  )

  const hasSentences = sortedSentences.length > 0
  const clipWindow = useMemo(
    () => ({ startMs: clipStartMs, endMs: clipEndMs }),
    [clipStartMs, clipEndMs]
  )

  const togglePlayLabel = getEffectiveShortcutLabel('player.togglePlay', customShortcuts, '')
  const prevSentenceLabel = getEffectiveShortcutLabel('player.prevSentence', customShortcuts, '')
  const nextSentenceLabel = getEffectiveShortcutLabel('player.nextSentence', customShortcuts, '')
  const skipBackLabel = getEffectiveShortcutLabel('sectionDrill.skipBack3', customShortcuts, '')
  const skipForwardLabel = getEffectiveShortcutLabel(
    'sectionDrill.skipForward3',
    customShortcuts,
    ''
  )
  const loopSentenceLabel = getEffectiveShortcutLabel(
    'sectionDrill.toggleSentenceLoop',
    customShortcuts,
    ''
  )
  const maskLabel = getEffectiveShortcutLabel(
    'sectionDrill.cycleTranscriptMask',
    customShortcuts,
    ''
  )
  const bookmarkLabel = getEffectiveShortcutLabel(
    'sectionDrill.toggleBookmark',
    customShortcuts,
    ''
  )

  const lockedSeekReason = disabled
    ? '播放器当前不可用'
    : !canSeek
      ? '限时实战期间不可拖动或跳句'
      : undefined

  return (
    <Surface elevation="raised" padding="none" className="relative shrink-0 overflow-hidden">
      <div
        aria-hidden="true"
        className="studio-console-rule pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-accent"
      />

      {/* 波形视口（切片撑满本篇范围，支持不断音折叠） */}
      <Collapsible open={!waveformCollapsed}>
        <div>
          <div className="px-4 pt-3.5">
            <Waveform
              url={audioUrl}
              peaks={peaks}
              knownDurationMs={audioDurationMs}
              interact={canSeek && !disabled}
              disabled={disabled}
              sentences={sortedSentences}
              showActiveSentence={!isTimedLocked}
              clipWindow={clipWindow}
              markers={markers}
              onMarkerClick={onMarkerClick}
              onReady={onAudioReady}
              onFinish={onAudioFinish}
              onError={onAudioError}
            />
          </div>

          {/* 题型专属波形扩展层（话轮色带 / 考点与书签快跳胶囊） */}
          {afterWaveformSlot && <div className="px-4 pt-2">{afterWaveformSlot}</div>}
        </div>
      </Collapsible>

      {audioError && (
        <InlineAlert tone="bad" className="mx-4 mt-2.5">
          音频加载失败：{audioError}
          {fileName && <span className="ml-1 break-all text-bad/80">（{fileName}）</span>}
        </InlineAlert>
      )}

      {/* 主控行：跳句 / ±3s / 播放暂停 / 单句复读 / 相对时间码 / 5 档倍速 */}
      <div className={cn('border-t border-line px-4 py-2.5', !waveformCollapsed && 'mt-3')}>
        <div
          className={cn(
            'flex flex-wrap items-center gap-2.5 transition-opacity duration-200',
            disabled && 'select-none opacity-55'
          )}
        >
          <div className="flex shrink-0 items-center gap-1">
            <IconButton
              label={
                lockedSeekReason ??
                (prevSentenceLabel ? `上一句（${prevSentenceLabel}）` : '上一句')
              }
              title={
                lockedSeekReason ??
                (prevSentenceLabel ? `上一句（${prevSentenceLabel}）` : '上一句')
              }
              variant="outline"
              disabled={!hasSentences || !canSeek || disabled}
              onClick={() => onJumpSentence(-1)}
            >
              <SkipPrevIcon size="sm" />
            </IconButton>

            <Button
              variant="outline"
              size="sm"
              aria-label="后退 3 秒"
              title={
                lockedSeekReason ??
                (skipBackLabel ? `后退 3 秒（${skipBackLabel}）` : '后退 3 秒')
              }
              disabled={!canSeek || disabled}
              onClick={() => onSkipSeconds(-3)}
              className="h-9 gap-1 px-2 font-mono text-micro font-semibold text-ink-2 tnum"
            >
              <SkipBackSecondsIcon size="sm" />
              <span>3s</span>
            </Button>

            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                if (!disabled) playerEngine.togglePlay()
              }}
              aria-label={
                playing
                  ? togglePlayLabel
                    ? `暂停（${togglePlayLabel}）`
                    : '暂停'
                  : togglePlayLabel
                    ? `播放（${togglePlayLabel}）`
                    : '播放'
              }
              title={
                playing
                  ? togglePlayLabel
                    ? `暂停（${togglePlayLabel}）`
                    : '暂停'
                  : togglePlayLabel
                    ? `播放（${togglePlayLabel}）`
                    : '播放'
              }
              className={cn(
                'mx-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-pill border transition-[transform,background-color,border-color,box-shadow] duration-[var(--dur-fast)]',
                disabled
                  ? 'cursor-not-allowed border-line-strong bg-surface-sunken text-ink-4 opacity-50 shadow-none'
                  : 'border-accent bg-accent text-accent-ink shadow-md hover:bg-accent-hover motion-safe:hover:scale-105 motion-safe:active:scale-95'
              )}
            >
              {playing ? <PauseIcon size="md" /> : <PlayIcon size="md" className="ml-0.5" />}
            </button>

            <Button
              variant="outline"
              size="sm"
              aria-label="前进 3 秒"
              title={
                lockedSeekReason ??
                (skipForwardLabel ? `前进 3 秒（${skipForwardLabel}）` : '前进 3 秒')
              }
              disabled={!canSeek || disabled}
              onClick={() => onSkipSeconds(3)}
              className="h-9 gap-1 px-2 font-mono text-micro font-semibold text-ink-2 tnum"
            >
              <span>3s</span>
              <SkipForwardSecondsIcon size="sm" />
            </Button>

            <IconButton
              label={
                lockedSeekReason ??
                (nextSentenceLabel ? `下一句（${nextSentenceLabel}）` : '下一句')
              }
              title={
                lockedSeekReason ??
                (nextSentenceLabel ? `下一句（${nextSentenceLabel}）` : '下一句')
              }
              variant="outline"
              disabled={!hasSentences || !canSeek || disabled}
              onClick={() => onJumpSentence(1)}
            >
              <SkipNextIcon size="sm" />
            </IconButton>

            {!isTimedLocked && (
              <Button
                variant={sentenceLoopEnabled ? 'primary' : 'outline'}
                size="sm"
                aria-pressed={sentenceLoopEnabled}
                disabled={!hasSentences || !canSeek || disabled}
                leftIcon={<RepeatIcon size="xs" />}
                onClick={onToggleSentenceLoop}
                title={
                  loopSentenceLabel
                    ? `单句循环复读（${loopSentenceLabel}），切句时自动跟随新句`
                    : '单句循环复读，切句时自动跟随新句'
                }
                className="ml-1 h-9 gap-1 px-2.5"
              >
                <span className="hidden sm:inline">单句复读</span>
                {loopSentenceLabel && <Kbd>{loopSentenceLabel}</Kbd>}
              </Button>
            )}
          </div>

          <ClipTimeCode clipStartMs={clipStartMs} clipEndMs={clipEndMs} />

          {/* 倍速组：5 档倍速（限时实战锁定 1.0x） */}
          {!canChangeRate ? (
            <div className="ml-auto flex shrink-0 items-center gap-1.5 rounded-ctl border border-line bg-surface-sunken px-2.5 py-1 font-mono text-caption font-medium text-ink-2 tnum">
              <LockIcon size="xs" className="text-ink-3" />
              <span>1.0×</span>
              <span className="text-micro text-ink-3">实战锁定</span>
            </div>
          ) : (
            <div
              role="group"
              aria-label="播放倍速"
              className="ml-auto flex shrink-0 items-center gap-0.5 rounded-ctl border border-line bg-surface-sunken p-0.5"
            >
              {SECTION_DRILL_RATES.map((value) => {
                const active = Math.abs(rate - value) < 1e-4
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
                      'min-h-7 rounded-sm border px-1.5 font-mono text-caption tnum transition-[transform,color,background-color,border-color] duration-150 motion-safe:active:scale-95',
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

          {/* 波形折叠 & 精听副控折叠开关 */}
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="xs"
              variant={waveformCollapsed ? 'subtle' : 'ghost'}
              aria-expanded={!waveformCollapsed}
              onClick={() => setWaveformCollapsed((v) => !v)}
            >
              <ChevronRightIcon
                size="xs"
                className={cn(
                  'transition-transform duration-150 motion-reduce:transition-none',
                  !waveformCollapsed && 'rotate-90'
                )}
              />
              <span>{waveformCollapsed ? '展开波形' : '收起波形'}</span>
            </Button>
            <Button
              size="xs"
              variant={secondaryOpen ? 'ghost' : 'subtle'}
              aria-expanded={secondaryOpen}
              onClick={() => setSecondaryOpen((v) => !v)}
              leftIcon={<SlidersIcon size="xs" />}
            >
              <span>{secondaryOpen ? '收起副控' : '精听控件'}</span>
            </Button>
          </div>
        </div>
      </div>

      {/* 精听副控行：字幕三级遮罩 / 难点书签 / 逐句听写 / A-B 复读 */}
      <Collapsible open={secondaryOpen}>
        <div className="border-t border-line bg-surface-sunken/80 px-4 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {/* 字幕三级遮罩 */}
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-caption font-medium text-ink-2">
              {maskLevel === 'blind' ? (
                <EyeOffIcon size="xs" className="text-ink-3" />
              ) : (
                <EyeIcon size="xs" className="text-accent" />
              )}
              <span>字幕</span>
            </span>

            {isTimedLocked ? (
              <Badge tone="brand" className="gap-1 font-mono text-micro">
                <LockIcon size="xs" />
                全盲 · 完卷解锁
              </Badge>
            ) : (
              <div className="flex items-center gap-1.5">
                <Segmented
                  size="sm"
                  aria-label="字幕三级遮罩"
                  options={MASK_OPTIONS}
                  value={maskLevel}
                  onChange={onChangeMaskLevel}
                />
                {maskLabel && (
                  <span title={`按 ${maskLabel} 循环切换全盲 / 仅英文 / 双语`}>
                    <Kbd>{maskLabel}</Kbd>
                  </span>
                )}
              </div>
            )}
          </div>

          <div aria-hidden="true" className="hidden h-4 w-px bg-line sm:block" />

          {/* 难点书签 + 逐句听写 */}
          <div className="flex flex-wrap items-center gap-2">
            <BookmarkCurrentButton
              sentences={sortedSentences}
              bookmarkedSentenceIds={bookmarkedSentenceIds}
              shortcutLabel={bookmarkLabel}
              disabled={disabled}
              onToggleBookmark={onToggleBookmark}
            />

            {!isTimedLocked && (
              <Button
                size="sm"
                variant={dictationMode ? 'primary' : 'outline'}
                aria-pressed={dictationMode}
                disabled={disabled || !hasSentences}
                leftIcon={<PenLineIcon size="xs" />}
                onClick={onToggleDictation}
                title={dictationMode ? '退出逐句听写模式' : '开启逐句听写精听'}
              >
                {dictationMode ? '听写中' : '逐句听写'}
              </Button>
            )}

            {extraSecondaryActions}
          </div>
        </div>

        {/* A-B 复读条（限时实战隐藏） */}
        {!isTimedLocked && (
          <div className="mt-2 border-t border-line/70 pt-2">
            <LoopControls />
          </div>
        )}
        </div>
      </Collapsible>
    </Surface>
  )
}
