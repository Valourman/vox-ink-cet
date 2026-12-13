import { useEffect, useRef, useState } from 'react'
import {
  WRONGBOOK_PRESET_TAGS,
  type MasteredLevel,
  type TranscriptLine
} from '@shared/types/domain'
import type { ListeningWrongBookItem } from '@shared/types/wrongbook'
import { cn } from '../../lib/cn'
import { call } from '../../lib/ipc'
import { setForegroundAudioActive } from '../../lib/audio-ducking'
import { formatClockMs } from '../../lib/format'
import {
  Badge,
  Button,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  IconButton,
  MarkdownView,
  PauseIcon,
  PlayIcon,
  Surface,
  VolumeIcon,
  toast
} from '../ui'
import AiExplanation from '../ai/AiExplanation'
import LookupableText from '../vocab/LookupableText'
import GranularReplayMenu from '../player/GranularReplayMenu'
import { Segmented, type SegmentedOption } from './Segmented'
import { WrongCardMetaEditor, formatWrongShortDate } from './WrongCardMetaEditor'
import { deriveWrongItemMeta } from './derive'
import type { WrongBookPatchInput } from './m4-api'

const PRESET_TAGS: readonly string[] = WRONGBOOK_PRESET_TAGS

const LEVEL_OPTIONS: SegmentedOption<MasteredLevel>[] = [
  { label: '未掌握', value: 0 },
  { label: '模糊', value: 1 },
  { label: '已掌握', value: 2 }
]

/** 模块级音频互斥：任意一张错题卡片开始播放原音时，自动停掉上一张卡片 */
let activeClipStopper: (() => void) | null = null
const activeClipCards = new Set<symbol>()

function syncWrongbookDucking(): void {
  setForegroundAudioActive('wrongbook', activeClipCards.size > 0)
}

function detachAudioHandlers(audio: HTMLAudioElement): void {
  audio.onloadedmetadata = null
  audio.ontimeupdate = null
  audio.onended = null
  audio.onerror = null
}

const paperTranscriptCache = new Map<number, Promise<TranscriptLine[]>>()

function getPaperTranscripts(paperId: number): Promise<TranscriptLine[]> {
  let cached = paperTranscriptCache.get(paperId)
  if (!cached) {
    cached = call(() => window.api.paper.detail(paperId))
      .then((detail) => detail.sections.flatMap((s) => s.transcripts))
      .catch(() => [])
    paperTranscriptCache.set(paperId, cached)
  }
  return cached
}

const shortDate = formatWrongShortDate

export function WrongItemCard({
  item,
  expanded,
  collapsible,
  selected = false,
  strictClearMode = false,
  onToggleSelect,
  onToggle,
  onUpdate,
  onOpenSettings
}: {
  item: ListeningWrongBookItem
  expanded: boolean
  collapsible: boolean
  selected?: boolean
  strictClearMode?: boolean
  onToggleSelect?: () => void
  onToggle: () => void
  onUpdate: (questionId: number, patch: WrongBookPatchInput) => void
  onOpenSettings?: () => void
}): React.JSX.Element {
  const [showAnswer, setShowAnswer] = useState(false)
  const [clipPlaying, setClipPlaying] = useState(false)
  const [playingRange, setPlayingRange] = useState<{ startMs: number; endMs: number } | null>(null)
  const [clipError, setClipError] = useState<string | null>(null)
  const [transcripts, setTranscripts] = useState<TranscriptLine[]>([])
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const stopperRef = useRef<(() => void) | null>(null)
  const cardTokenRef = useRef<symbol | null>(null)
  if (!cardTokenRef.current) {
    cardTokenRef.current = Symbol('wrong-card')
  }

  useEffect(() => {
    const token = cardTokenRef.current!
    if (clipPlaying) {
      activeClipCards.add(token)
    } else {
      activeClipCards.delete(token)
    }
    syncWrongbookDucking()
    return () => {
      activeClipCards.delete(token)
      syncWrongbookDucking()
    }
  }, [clipPlaying])

  const stopAudio = (): void => {
    const audio = audioRef.current
    if (audio) {
      detachAudioHandlers(audio)
      audio.pause()
    }
    if (activeClipStopper === stopperRef.current) {
      activeClipStopper = null
    }
    setClipPlaying(false)
    setPlayingRange(null)
  }

  useEffect(() => {
    if (!expanded || !item.audioUrl || !item.paperId) return
    let cancelled = false
    void getPaperTranscripts(item.paperId).then((lines) => {
      if (!cancelled) setTranscripts(lines)
    })
    return () => {
      cancelled = true
    }
  }, [expanded, item.audioUrl, item.paperId])

  useEffect(() => {
    return () => {
      const audio = audioRef.current
      if (audio) {
        detachAudioHandlers(audio)
        audio.pause()
        audio.removeAttribute('src')
        audio.src = ''
        audioRef.current = null
      }
      if (activeClipStopper === stopperRef.current) {
        activeClipStopper = null
      }
    }
  }, [item.questionId])

  const playClipRange = (startMs: number, endMs: number | null): void => {
    if (!item.audioUrl) return

    if (activeClipStopper && activeClipStopper !== stopperRef.current) {
      activeClipStopper()
    }

    setClipError(null)
    let audio = audioRef.current
    if (!audio || audio.src !== item.audioUrl) {
      if (audio) {
        detachAudioHandlers(audio)
        audio.pause()
      }
      audio = new Audio(item.audioUrl)
      audioRef.current = audio
    }

    const startSec = Math.max(0, startMs / 1000)
    const endSec = endMs != null && endMs > startMs ? endMs / 1000 : null

    const stopThis = (): void => {
      if (audio) {
        detachAudioHandlers(audio)
        audio.pause()
      }
      setClipPlaying(false)
      setPlayingRange(null)
      if (activeClipStopper === stopThis) activeClipStopper = null
    }
    stopperRef.current = stopThis
    activeClipStopper = stopThis

    audio.ontimeupdate = () => {
      if (endSec !== null && audio && audio.currentTime >= endSec) {
        stopThis()
      }
    }
    audio.onended = () => {
      stopThis()
    }
    audio.onerror = () => {
      if (activeClipStopper !== stopThis) return
      stopThis()
      setClipError('原音片段读取失败，请检查音频素材')
      toast.error('原音片段播放失败，请检查音频文件')
    }

    const playFromStart = (): void => {
      if (activeClipStopper !== stopThis) return
      if (!audio) return
      try {
        audio.currentTime = startSec
      } catch {
        // 某些解码器在 metadata 未就绪时拒绝 seek，待 loadedmetadata 兜底
      }
      void audio
        .play()
        .then(() => {
          if (activeClipStopper !== stopThis) {
            detachAudioHandlers(audio)
            audio.pause()
            setClipPlaying(false)
            setPlayingRange(null)
            return
          }
          setClipPlaying(true)
          setPlayingRange(endMs != null && endMs > startMs ? { startMs, endMs } : null)
        })
        .catch(() => {
          if (activeClipStopper !== stopThis) return
          stopThis()
          setClipError('无法播放原音片段，请稍后重试')
        })
    }

    if (audio.readyState >= 1) {
      playFromStart()
    } else {
      audio.onloadedmetadata = () => {
        if (audio) audio.onloadedmetadata = null
        playFromStart()
      }
      audio.load()
    }
  }

  const handleToggleClip = (): void => {
    if (!item.audioUrl) return

    if (clipPlaying) {
      stopAudio()
      return
    }

    playClipRange(item.audioStartMs ?? 0, item.audioEndMs ?? null)
  }

  const meta = deriveWrongItemMeta(item)
  const sectionTone =
    item.section === 'A' ? 'sectionA' : item.section === 'B' ? 'sectionB' : 'sectionC'

  const update = (input: WrongBookPatchInput): void => onUpdate(item.questionId, input)

  const clipRangeLabel =
    item.audioStartMs != null && item.audioEndMs != null && item.audioEndMs > item.audioStartMs
      ? `${formatClockMs(item.audioStartMs)}–${formatClockMs(item.audioEndMs)}`
      : null

  // 折叠态：只显示一行摘要，点击展开
  if (!expanded) {
    const masteredLabel =
      item.mastered === 2 ? '已掌握' : item.mastered === 1 ? '模糊' : '未掌握'
    const masteredTone =
      item.mastered === 2 ? 'ok' : item.mastered === 1 ? 'warn' : 'bad'
    return (
      <Surface elevation="flat" padding="none" className="px-4 py-2.5">
        <div className="flex items-center gap-2">
          {onToggleSelect && (
            <label className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center">
              <input
                type="checkbox"
                checked={selected}
                onChange={onToggleSelect}
                aria-label={`选择第 ${item.qNo} 题`}
                className="h-4 w-4 rounded-xs border-line-strong accent-accent"
              />
            </label>
          )}
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={false}
            className="flex min-h-7 flex-1 cursor-pointer items-center gap-2.5 text-left"
          >
            <span className="tnum shrink-0 font-mono text-fine font-medium text-ink-3">
              #{String(item.qNo).padStart(2, '0')}
            </span>
            <span className="min-w-0 flex-1 truncate text-fine text-ink-2">
              {item.paperTitle} · {meta.typeLabel}
            </span>
            <Badge tone={masteredTone}>{masteredLabel}</Badge>
            <ChevronRightIcon size="sm" className="shrink-0 text-ink-3" />
          </button>
        </div>
      </Surface>
    )
  }

  return (
    <Surface
      elevation="raised"
      padding="none"
      className={cn(selected && 'border-accent/60')}
    >
      {/* 第 1 层：出处与元数据顶栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          {onToggleSelect && (
            <label className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center">
              <input
                type="checkbox"
                checked={selected}
                onChange={onToggleSelect}
                aria-label={`选择第 ${item.qNo} 题`}
                className="h-4 w-4 rounded-xs border-line-strong accent-accent"
              />
            </label>
          )}
          <span className="tnum font-mono text-body font-semibold text-ink">
            #{String(item.qNo).padStart(2, '0')}
          </span>
          <span className="truncate text-fine font-medium text-ink-2">{item.paperTitle}</span>
          <Badge tone={sectionTone}>
            {meta.level} · Section {item.section} · {meta.typeLabel}
          </Badge>
          {meta.year && (
            <span className="tnum font-mono text-caption text-ink-3">{meta.year} 年</span>
          )}
          <Badge tone="bad" className="tnum font-mono">
            错 {item.wrongCount} 次
          </Badge>
          <span className="tnum font-mono text-caption text-ink-3">
            {shortDate(item.lastWrongAt)}
          </span>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {item.audioUrl && (
            <>
              <Button
                size="xs"
                variant={clipPlaying && !playingRange ? 'primary' : 'outline'}
                leftIcon={clipPlaying ? <PauseIcon size="xs" /> : <PlayIcon size="xs" />}
                onClick={handleToggleClip}
                title={clipRangeLabel ? `原音区间 ${clipRangeLabel}` : '播放所属原音'}
              >
                <span>{clipPlaying ? '暂停原音' : '复听原音'}</span>
                {clipRangeLabel && (
                  <span className="tnum ml-1 font-mono text-micro opacity-80">{clipRangeLabel}</span>
                )}
              </Button>
              <GranularReplayMenu
                question={{
                  id: item.questionId,
                  audioStartMs: item.audioStartMs,
                  audioEndMs: item.audioEndMs
                }}
                transcripts={transcripts}
                isPlaying={clipPlaying && Boolean(playingRange)}
                activeRange={playingRange}
                onPlayWindow={(startMs, endMs) => playClipRange(startMs, endMs)}
                onStop={stopAudio}
              />
            </>
          )}
          {collapsible && (
            <IconButton size="sm" label="收起卡片" onClick={onToggle}>
              <ChevronDownIcon size="sm" />
            </IconButton>
          )}
          {strictClearMode ? (
            <div className="flex flex-col items-end gap-1">
              <div
                role="group"
                aria-label="掌握度状态"
                className="inline-flex rounded-ctl border border-line bg-surface-sunken p-0.5"
              >
                {LEVEL_OPTIONS.map((opt) => {
                  const active = item.mastered === opt.value
                  const lockMastered = opt.value === 2 && item.mastered !== 2
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={lockMastered}
                      aria-pressed={active}
                      title={
                        lockMastered
                          ? '严格模式：需在复习/重练中答对自动清零'
                          : undefined
                      }
                      onClick={() => {
                        if (lockMastered) return
                        update({ mastered: opt.value })
                      }}
                      className={cn(
                        'rounded-xs px-2.5 py-1 text-caption font-medium transition-colors',
                        active
                          ? 'bg-surface text-accent shadow-xs'
                          : lockMastered
                            ? 'cursor-not-allowed text-ink-3/50'
                            : 'text-ink-3 hover:text-ink'
                      )}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
              {item.mastered !== 2 && (
                <span className="text-micro text-ink-3">
                  严格模式：需在复习/重练中答对自动清零
                </span>
              )}
            </div>
          ) : (
            <Segmented
              size="sm"
              aria-label="掌握度状态"
              options={LEVEL_OPTIONS}
              value={item.mastered}
              onChange={(v) => update({ mastered: v })}
            />
          )}
        </div>
      </div>

      {/* 第 2 层：主阅读区（出版物级英文排版：题干 > 选项） */}
      <div className="border-b border-line px-4 py-4">
        {clipError && (
          <p className="mb-3 flex items-center gap-1.5 rounded-ctl border border-warn/40 bg-warn-soft/30 px-3 py-1.5 text-caption text-warn">
            <VolumeIcon size="xs" />
            <span>{clipError}</span>
          </p>
        )}

        {item.stem ? (
          <p className="max-w-[68ch] text-reading leading-[1.68] text-ink">
            <LookupableText text={item.stem} questionId={item.questionId} clickLookup />
          </p>
        ) : (
          <p className="rounded-ctl border border-line bg-surface-sunken px-3 py-2 text-fine text-ink-3">
            本题题干在音频中朗读，试卷仅展示选项（点击或划选英文即可查词）
          </p>
        )}

        <ul className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {item.options.map((o) => {
            const isAnswer = showAnswer && o.label === item.answerLabel
            const isLastWrong =
              showAnswer &&
              Boolean(item.lastSelectedLabel) &&
              o.label === item.lastSelectedLabel &&
              o.label !== item.answerLabel
            return (
              <li
                key={o.label}
                className={cn(
                  'flex items-start gap-2.5 rounded-ctl border px-3 py-2',
                  isAnswer
                    ? 'border-ok/40 bg-ok-soft text-ok'
                    : isLastWrong
                      ? 'border-bad/40 bg-bad-soft text-bad'
                      : 'border-line bg-surface-sunken/50 text-ink-2'
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border font-mono text-micro font-semibold',
                    isAnswer
                      ? 'border-ok bg-ok text-ok-ink'
                      : isLastWrong
                        ? 'border-bad bg-bad text-bad-ink'
                        : 'border-line-strong bg-surface text-ink-2'
                  )}
                >
                  {isAnswer ? <CheckIcon size="xs" /> : o.label}
                </span>
                <LookupableText
                  text={o.content}
                  questionId={item.questionId}
                  clickLookup
                  className={cn(
                    'min-w-0 flex-1 text-reading leading-[1.68]',
                    isAnswer ? 'font-medium text-ok' : isLastWrong ? 'font-medium text-bad' : 'text-ink-2'
                  )}
                />
              </li>
            )
          })}
        </ul>
      </div>

      {/* 第 3 层：答案对比与解析条 */}
      <div className="border-b border-line bg-surface-sunken/40 px-4 py-3">
        {showAnswer ? (
          <div className="rise-subtle space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                {item.lastSelectedLabel && (
                  <>
                    <div className="flex items-center gap-2">
                      <span className="text-caption text-ink-3">上次误选</span>
                      <Badge tone="bad" className="font-mono">
                        {item.lastSelectedLabel}
                      </Badge>
                    </div>
                    <div className="h-3.5 w-px bg-line" aria-hidden="true" />
                  </>
                )}
                <div className="flex items-center gap-2">
                  <span className="text-caption text-ink-3">正确答案</span>
                  <Badge tone="ok" className="gap-1 font-mono">
                    <CheckIcon size="xs" />
                    {item.answerLabel}
                  </Badge>
                </div>
                <div className="h-3.5 w-px bg-line" aria-hidden="true" />
                <div className="text-caption text-ink-3">
                  出处定位：<span className="text-ink-2">{item.paperTitle}</span> · Section{' '}
                  {item.section} · 第 {item.qNo} 题
                </div>
              </div>

              <Button size="xs" variant="ghost" onClick={() => setShowAnswer(false)}>
                收起答案
              </Button>
            </div>

            {item.explanation && (
              <div className="rounded-ctl border border-line bg-surface px-3.5 py-2.5">
                <div className="mb-1 text-micro font-semibold tracking-wider text-ink-3 uppercase">
                  参考解析
                </div>
                <MarkdownView text={item.explanation} />
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button size="sm" variant="outline" onClick={() => setShowAnswer(true)}>
              显示答案与解析
            </Button>
            <span className="tnum text-caption text-ink-3">
              默认隐藏正确答案以防剧透 · 累计错 {item.wrongCount} 次
            </span>
          </div>
        )}
      </div>

      {/* 第 4 层：标签、笔记与 AI 名师解析 */}
      <div className="space-y-3 px-4 py-3.5">
        <WrongCardMetaEditor
          tags={item.tags}
          presetTags={PRESET_TAGS}
          note={item.note}
          notePlaceholder="记录错因、连读难点或生词提示…"
          emptyNoteText="添加复盘笔记…"
          tagInputAriaLabel="自定义错因标签"
          noteInputAriaLabel="错题笔记"
          onToggleTag={(t) =>
            update((cur) => ({
              tags: cur.tags.includes(t) ? cur.tags.filter((x) => x !== t) : [...cur.tags, t]
            }))
          }
          onRemoveTag={(t) => update((cur) => ({ tags: cur.tags.filter((x) => x !== t) }))}
          onAddTag={(t) => update((cur) => (cur.tags.includes(t) ? {} : { tags: [...cur.tags, t] }))}
          onCommitNote={(nextNote) => update({ note: nextNote })}
        />

        <AiExplanation
          questionId={item.questionId}
          selectedLabel={item.lastSelectedLabel}
          onOpenSettings={onOpenSettings}
        />
      </div>
    </Surface>
  )
}
