import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SectionCode, TranscriptLine } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import type { ListeningUnitDetail } from '@shared/types/section-drill'
import type { TranscriptMaskLevel } from '../../stores/settings.store'
import { MIN_LOOP_MS, usePlayerStore } from '../../stores/player.store'
import { playerEngine } from '../../lib/player-engine'
import { formatClockMs } from '../../lib/format'
import { diffDictation, type DictationResult } from '../../lib/dictation'
import { pickActiveSentenceId } from '../transcript/pickActiveSentence'
import { resolveSpeaker, type ResolvedSpeaker, type SpeakerRole } from '../transcript/speaker'
import SpeakerBadge from '../transcript/SpeakerBadge'
import DictationRow from '../transcript/DictationRow'
import WordLookupPopover, { type AnchorRect } from '../vocab/WordLookupPopover'
import {
  Badge,
  BookmarkIcon,
  Button,
  ChevronDownIcon,
  ClockIcon,
  EyeIcon,
  HeadphonesIcon,
  LockIcon,
  Segmented,
  Surface,
  type SegmentedOption
} from '../ui'
import { cn } from '../../lib/cn'

const USER_SCROLL_PAUSE_MS = 3000
const GOLDEN_SCROLL_RATIO = 0.37
const QUESTION_READING_HEADER_RE = /^\s*(?:questions?\s+\d+\s+to\s+\d+|question\s+\d+)\b/i

function isQuestionReadingLine(
  line: TranscriptLine,
  bodyEndMs: number | undefined,
  clipStartMs: number
): boolean {
  if (
    typeof bodyEndMs === 'number' &&
    Number.isFinite(bodyEndMs) &&
    bodyEndMs > clipStartMs &&
    line.startMs >= bodyEndMs - 100
  ) {
    return true
  }
  return QUESTION_READING_HEADER_RE.test(line.textEn)
}

/** 连续同说话人合并为一个话轮块 */
export interface DialogueTurnGroup {
  turnNo: number | null
  role: SpeakerRole | 'none'
  speaker: ResolvedSpeaker | null
  lines: TranscriptLine[]
  startMs: number
  endMs: number
}

function buildDialogueTurns(lines: readonly TranscriptLine[]): DialogueTurnGroup[] {
  const sorted = lines.slice().sort((a, b) => a.startMs - b.startMs || a.seq - b.seq)
  const groups: DialogueTurnGroup[] = []
  let turnCounter = 0

  for (const line of sorted) {
    const { speaker } = resolveSpeaker(line.speaker, line.textEn)
    const role: SpeakerRole | 'none' = speaker?.role ?? 'none'
    const isDialogueRole = role === 'male' || role === 'female'
    const prev = groups[groups.length - 1]

    if (prev && isDialogueRole && prev.role === role) {
      prev.lines.push(line)
      prev.endMs = Math.max(prev.endMs, line.endMs)
    } else {
      if (isDialogueRole) {
        turnCounter += 1
      }
      groups.push({
        turnNo: isDialogueRole ? turnCounter : null,
        role,
        speaker,
        lines: [line],
        startMs: line.startMs,
        endMs: Math.max(line.endMs, line.startMs)
      })
    }
  }

  return groups
}

/** 播放轻柔预读结束提示音（Web Audio API，失败静默） */
function playGentleChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(660, ctx.currentTime)
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14)
    gain.gain.setValueAtTime(0.001, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.07, ctx.currentTime + 0.03)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.24)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.26)
    window.setTimeout(() => {
      void ctx.close().catch(swallow('sectionA.closeAudioContext'))
    }, 400)
  } catch {
    // 忽略音频上下文策略拦截
  }
}

/* ============================================================================
 * 预读审题倒计时条（叶子组件：自己持有每秒 interval，零父级重渲染）
 * ============================================================================ */

export interface PreReadBannerProps {
  durationSec: number
  version: number
  sectionHint: string
  onExtend: (extraSec: number) => void
  onSkipAndPlay: () => void
  onComplete: () => void
}

export function PreReadBanner({
  durationSec,
  version,
  sectionHint,
  onExtend,
  onSkipAndPlay,
  onComplete
}: PreReadBannerProps): React.JSX.Element {
  const [remainingSec, setRemainingSec] = useState(durationSec)
  const completedRef = useRef(false)
  const prevVersionRef = useRef(version)
  const prevDurationRef = useRef(durationSec)
  const onCompleteRef = useRef(onComplete)
  onCompleteRef.current = onComplete

  // 新篇/重置时恢复初始时长；用户点 +15s 时顺延剩余秒数
  useEffect(() => {
    if (prevVersionRef.current !== version) {
      prevVersionRef.current = version
      prevDurationRef.current = durationSec
      completedRef.current = false
      setRemainingSec(durationSec)
      return
    }
    const diff = durationSec - prevDurationRef.current
    prevDurationRef.current = durationSec
    if (diff > 0) {
      setRemainingSec((prev) => prev + diff)
    }
  }, [version, durationSec])

  const isPaused = remainingSec <= 0

  useEffect(() => {
    if (isPaused) return
    const timer = window.setInterval(() => {
      setRemainingSec((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [version, isPaused])

  useEffect(() => {
    if (remainingSec > 0 || completedRef.current) return
    completedRef.current = true
    playGentleChime()
    const tid = window.setTimeout(() => {
      onCompleteRef.current()
    }, 0)
    return () => window.clearTimeout(tid)
  }, [remainingSec])

  const pct = durationSec > 0 ? Math.max(0, Math.min(100, (remainingSec / durationSec) * 100)) : 0

  return (
    <div className="rounded-ctl border border-accent/40 bg-accent-soft/45 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <ClockIcon size="sm" className="shrink-0 text-accent" />
          <span className="font-mono text-body font-semibold text-accent tnum">
            预读审题 {formatClockMs(remainingSec * 1000)}
          </span>
        </div>
        <p className="min-w-0 flex-1 text-fine text-ink-2">{sectionHint}</p>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button size="xs" variant="outline" onClick={() => onExtend(15)}>
            +15s
          </Button>
          <Button
            size="xs"
            variant="primary"
            onClick={() => {
              completedRef.current = true
              onSkipAndPlay()
            }}
          >
            跳过并开播
          </Button>
        </div>
      </div>
      <div className="mt-2 h-1 w-full overflow-hidden rounded-pill bg-surface-sunken">
        <div
          className="h-full rounded-pill bg-accent transition-[width] duration-700 ease-linear"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

/* ============================================================================
 * 话轮节奏色带 TurnRhythmBar（纯 CSS 百分比定位，仅叶子状态订阅 activeSentenceId）
 * ============================================================================ */

export interface TurnRhythmBarProps {
  lines: readonly TranscriptLine[]
  clipStartMs: number
  clipEndMs: number
  bodyEndMs?: number
  canSeek: boolean
  onSeek: (ms: number) => void
}

export function TurnRhythmBar({
  lines,
  clipStartMs,
  clipEndMs,
  bodyEndMs,
  canSeek,
  onSeek
}: TurnRhythmBarProps): React.JSX.Element | null {
  const sorted = useMemo(
    () => lines.slice().sort((a, b) => a.startMs - b.startMs || a.seq - b.seq),
    [lines]
  )
  const bodyLines = useMemo(
    () => sorted.filter((l) => !isQuestionReadingLine(l, bodyEndMs, clipStartMs)),
    [sorted, bodyEndMs, clipStartMs]
  )
  const turns = useMemo(() => buildDialogueTurns(bodyLines), [bodyLines])
  const dialogueTurns = useMemo(() => turns.filter((t) => t.turnNo !== null), [turns])
  const activeId = usePlayerStore((s) => pickActiveSentenceId(s.currentTimeMs, sorted))

  const span = Math.max(1, clipEndMs - clipStartMs)
  if (dialogueTurns.length === 0) return null

  const hasReadingSlot =
    typeof bodyEndMs === 'number' &&
    Number.isFinite(bodyEndMs) &&
    bodyEndMs > clipStartMs &&
    bodyEndMs < clipEndMs
  const readingLeftPct = hasReadingSlot
    ? Math.max(0, Math.min(100, ((bodyEndMs - clipStartMs) / span) * 100))
    : 100
  const readingWidthPct = hasReadingSlot ? Math.max(0, 100 - readingLeftPct) : 0

  const activeTurn =
    activeId !== null
      ? dialogueTurns.find((t) => t.lines.some((l) => l.id === activeId)) ?? null
      : null

  return (
    <div className="space-y-1.5">
      <div
        role="group"
        aria-label="对话话轮节奏色带"
        className="relative h-2.5 w-full overflow-hidden rounded-pill border border-line bg-surface-sunken"
      >
        {dialogueTurns
          .filter((turn) => turn.endMs > clipStartMs && turn.startMs < clipEndMs)
          .map((turn, idx) => {
          const leftPct = Math.max(0, Math.min(100, ((turn.startMs - clipStartMs) / span) * 100))
          const rightPct = Math.max(
            leftPct + 0.8,
            Math.min(100, ((turn.endMs - clipStartMs) / span) * 100)
          )
          const widthPct = Math.max(0.8, rightPct - leftPct)
          const isActive = activeTurn?.turnNo === turn.turnNo
          const isFemale = turn.role === 'female'

          return (
            <button
              key={`${turn.turnNo ?? idx}-${turn.startMs}`}
              type="button"
              disabled={!canSeek}
              onClick={() => {
                if (canSeek) onSeek(turn.startMs)
              }}
              title={`Turn ${String(turn.turnNo ?? idx + 1).padStart(2, '0')} · ${
                turn.speaker?.label ?? '说话人'
              } (${formatClockMs(Math.max(0, turn.startMs - clipStartMs))})`}
              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
              className={cn(
                'absolute inset-y-0 transition-opacity duration-150',
                canSeek ? 'cursor-pointer hover:opacity-100' : 'cursor-default',
                isFemale ? 'bg-accent' : 'bg-ink-2',
                isActive ? 'opacity-100 ring-1 ring-ink' : 'opacity-75'
              )}
            />
          )
        })}

        {hasReadingSlot && readingWidthPct > 0.5 && (
          <div
            aria-hidden="true"
            title={`考题朗读区 (${formatClockMs(Math.max(0, bodyEndMs! - clipStartMs))}–${formatClockMs(Math.max(0, clipEndMs - clipStartMs))})`}
            style={{ left: `${readingLeftPct}%`, width: `${readingWidthPct}%` }}
            className="pointer-events-none absolute inset-y-0 border-l border-dashed border-line-strong bg-surface-sunken/70"
          />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-micro text-ink-3 tnum">
        <span className="flex items-center gap-2">
          {activeTurn ? (
            <>
              <span className="font-semibold text-ink">
                TURN {String(activeTurn.turnNo).padStart(2, '0')} /{' '}
                {String(dialogueTurns.length).padStart(2, '0')}
              </span>
              <span className={cn(activeTurn.role === 'female' ? 'text-accent' : 'text-ink-2')}>
                · {activeTurn.speaker?.label ?? '对话'} 正在发言
              </span>
            </>
          ) : (
            <span>共 {dialogueTurns.length} 个话轮（点击色带可定位话轮）</span>
          )}
        </span>

        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="h-2 w-2.5 rounded-xs bg-ink-2" />
            男声 M
          </span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="h-2 w-2.5 rounded-xs bg-accent" />
            女声 W
          </span>
          {hasReadingSlot && (
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="h-2 w-2.5 rounded-xs border border-dashed border-line-strong bg-surface-sunken"
              />
              读题区
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

/* ============================================================================
 * Section A 长对话分栏原文视图
 * ============================================================================ */

type SpeakerFilter = 'all' | 'male' | 'female'

const SPEAKER_FILTER_OPTIONS: SegmentedOption<SpeakerFilter>[] = [
  { label: '全部角色', value: 'all' },
  { label: '仅男声 M', value: 'male' },
  { label: '仅女声 W', value: 'female' }
]

export interface SectionATurnViewProps {
  unit: ListeningUnitDetail
  maskLevel: TranscriptMaskLevel
  isTimedLocked: boolean
  dictationMode: boolean
  canSeek: boolean
  bookmarkedSentenceIds: Set<number>
  locateZhBySentenceId: Record<number, string>
  evidenceBadgesBySentenceId: Record<number, { qNo: number; questionId: number }[]>
  evidenceQuestionIdsBySentenceId: Record<number, number[]>
  activeQuestionId: number | null
  locateRequest?: { transcriptId: number; evidenceIds: number[]; nonce: number } | null
  onSeek: (ms: number) => void
  onToggleBookmark: (sentenceId: number) => void
  onEvidenceBadgeClick?: (questionId: number) => void
}

export default function SectionATurnView({
  unit,
  maskLevel,
  isTimedLocked,
  dictationMode,
  canSeek,
  bookmarkedSentenceIds,
  locateZhBySentenceId,
  evidenceBadgesBySentenceId,
  evidenceQuestionIdsBySentenceId,
  activeQuestionId,
  locateRequest,
  onSeek,
  onToggleBookmark,
  onEvidenceBadgeClick
}: SectionATurnViewProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const pauseAutoScrollUntil = useRef(0)
  const isPausedRef = useRef(false)
  const pauseTimerRef = useRef<number | null>(null)
  const suppressClickSeekUntilRef = useRef(0)

  const [speakerFilter, setSpeakerFilter] = useState<SpeakerFilter>('all')
  const [peekingCurrent, setPeekingCurrent] = useState(false)
  const [autoScrollPaused, setAutoScrollPaused] = useState(false)
  const [flashLineIds, setFlashLineIds] = useState<Set<number>>(() => new Set())
  const [lookupTarget, setLookupTarget] = useState<{
    word: string
    sourceContext?: string
    anchorRect: AnchorRect
  } | null>(null)

  const [dictationInputs, setDictationInputs] = useState<Record<number, string>>({})
  const [dictationResults, setDictationResults] = useState<Record<number, DictationResult>>({})
  const [focusedDictationId, setFocusedDictationId] = useState<number | null>(null)

  const sorted = useMemo<TranscriptLine[]>(
    () => unit.transcripts.slice().sort((a, b) => a.startMs - b.startMs || a.seq - b.seq),
    [unit.transcripts]
  )
  const { bodyLines, readingLines } = useMemo(() => {
    const body: TranscriptLine[] = []
    const reading: TranscriptLine[] = []
    for (const line of sorted) {
      if (isQuestionReadingLine(line, unit.bodyEndMs, unit.audioStartMs)) {
        reading.push(line)
      } else {
        body.push(line)
      }
    }
    return { bodyLines: body, readingLines: reading }
  }, [sorted, unit.bodyEndMs, unit.audioStartMs])

  const turns = useMemo(() => buildDialogueTurns(bodyLines), [bodyLines])

  // 性能红线：仅订阅当前句 ID，不订阅 currentTimeMs
  const activeId = usePlayerStore((s) => pickActiveSentenceId(s.currentTimeMs, sorted))

  const effectiveMask: TranscriptMaskLevel = isTimedLocked ? 'blind' : maskLevel
  const showEvidence = effectiveMask !== 'blind' && !isTimedLocked

  const clearPauseTimer = useCallback(() => {
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current)
      pauseTimerRef.current = null
    }
  }, [])

  const resumeAutoScrollState = useCallback(() => {
    clearPauseTimer()
    pauseAutoScrollUntil.current = 0
    if (isPausedRef.current) {
      isPausedRef.current = false
      setAutoScrollPaused(false)
    }
  }, [clearPauseTimer])

  const scrollRowToGoldenPosition = useCallback((lineId: number): void => {
    const container = containerRef.current
    const row = container?.querySelector<HTMLElement>(`[data-line-id="${lineId}"]`)
    if (!container || !row) return
    const containerRect = container.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    const rowTop = rowRect.top - containerRect.top + container.scrollTop
    const target = Math.max(
      0,
      rowTop - container.clientHeight * GOLDEN_SCROLL_RATIO + rowRect.height / 2
    )
    if (Math.abs(target - container.scrollTop) < 4) return
    container.scrollTo({ top: target, behavior: 'smooth' })
  }, [])

  // 切换单元时重置局部状态
  useEffect(() => {
    resumeAutoScrollState()
    setSpeakerFilter('all')
    setPeekingCurrent(false)
    setLookupTarget(null)
    setDictationInputs({})
    setDictationResults({})
    setFocusedDictationId(null)
    containerRef.current?.scrollTo({ top: 0 })
  }, [unit.unitKey, resumeAutoScrollState])

  useEffect(() => {
    if (effectiveMask === 'blind') {
      setLookupTarget(null)
    }
  }, [effectiveMask])

  useEffect(() => () => clearPauseTimer(), [clearPauseTimer])

  // 手动滚动暂停跟随 3 秒
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const pause = (): void => {
      pauseAutoScrollUntil.current = Date.now() + USER_SCROLL_PAUSE_MS
      if (!isPausedRef.current) {
        isPausedRef.current = true
        setAutoScrollPaused(true)
      }
      clearPauseTimer()
      pauseTimerRef.current = window.setTimeout(() => {
        pauseTimerRef.current = null
        pauseAutoScrollUntil.current = 0
        if (isPausedRef.current) {
          isPausedRef.current = false
          setAutoScrollPaused(false)
        }
      }, USER_SCROLL_PAUSE_MS)
    }
    container.addEventListener('wheel', pause, { passive: true })
    container.addEventListener('touchmove', pause, { passive: true })
    return () => {
      container.removeEventListener('wheel', pause)
      container.removeEventListener('touchmove', pause)
    }
  }, [clearPauseTimer])

  useEffect(() => {
    if (activeId === null || Date.now() < pauseAutoScrollUntil.current) return
    scrollRowToGoldenPosition(activeId)
  }, [activeId, scrollRowToGoldenPosition])

  // 响应外部定位请求（如点击题目「定位原文」或从复盘页跳回）
  useEffect(() => {
    if (!locateRequest) return
    setSpeakerFilter('all')
    resumeAutoScrollState()
    const ids =
      locateRequest.evidenceIds.length > 0
        ? locateRequest.evidenceIds
        : [locateRequest.transcriptId]
    setFlashLineIds(new Set(ids))
    let rafInnerId = 0
    const rafOuterId = requestAnimationFrame(() => {
      rafInnerId = requestAnimationFrame(() => scrollRowToGoldenPosition(locateRequest.transcriptId))
    })
    const timer = window.setTimeout(() => setFlashLineIds(new Set()), 1600)
    return () => {
      cancelAnimationFrame(rafOuterId)
      if (rafInnerId) cancelAnimationFrame(rafInnerId)
      window.clearTimeout(timer)
    }
  }, [locateRequest, resumeAutoScrollState, scrollRowToGoldenPosition])

  const activeLine = useMemo(
    () => (activeId !== null ? sorted.find((l) => l.id === activeId) ?? null : sorted[0] ?? null),
    [activeId, sorted]
  )

  const handleMouseUp = (): void => {
    if (effectiveMask === 'blind' || dictationMode) return
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) return
    const text = sel.toString().trim().replace(/\s+/g, ' ')
    const wordCount = text.split(' ').length
    if (wordCount <= 4 && /^[a-zA-Z][a-zA-Z'’\- ]{0,48}[a-zA-Z]$/.test(text)) {
      try {
        const range = sel.getRangeAt(0)
        const rect = range.getBoundingClientRect()
        if (rect.width === 0 && rect.height === 0) return
        const rowEl =
          sel.anchorNode instanceof Element
            ? sel.anchorNode.closest('[data-transcript-text]')
            : sel.anchorNode?.parentElement?.closest('[data-transcript-text]')
        const sourceContext = rowEl?.getAttribute('data-transcript-text') || undefined
        suppressClickSeekUntilRef.current = performance.now() + 100
        setLookupTarget({
          word: text,
          sourceContext,
          anchorRect: {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height
          }
        })
      } catch {
        // 忽略选区异常
      }
    }
  }

  const handleLineClick = (startMs: number): void => {
    if (!canSeek) return
    if (performance.now() < suppressClickSeekUntilRef.current) return
    if (window.getSelection()?.toString().trim()) return
    onSeek(startMs)
  }

  const applyDictationLoop = (line: TranscriptLine): void => {
    const store = usePlayerStore.getState()
    if (line.endMs - line.startMs >= MIN_LOOP_MS) {
      store.setLoop(line.startMs, line.endMs)
    } else {
      store.clearLoop()
    }
  }

  const handleSubmitDictation = (line: TranscriptLine, submittedText?: string): void => {
    const text = submittedText ?? dictationInputs[line.id] ?? ''
    if (submittedText !== undefined && dictationInputs[line.id] !== submittedText) {
      setDictationInputs((prev) => ({ ...prev, [line.id]: submittedText }))
    }
    const { cleanText } = resolveSpeaker(line.speaker, line.textEn)
    const res = diffDictation(cleanText, text)
    setDictationResults((prev) => ({ ...prev, [line.id]: res }))

    if (window.api?.dictation?.submit) {
      const section: SectionCode = unit.section
      window.api.dictation
        .submit({
          transcriptId: line.id,
          paperId: unit.paperId,
          section,
          inputText: text,
          score: res.score,
          passed: res.passed
        })
        .catch(swallow('sectionA.submitDictation'))
    }

    const idx = sorted.findIndex((l) => l.id === line.id)
    const nextLine = idx >= 0 && idx < sorted.length - 1 ? sorted[idx + 1] : undefined
    if (nextLine) {
      onSeek(nextLine.startMs)
      applyDictationLoop(nextLine)
      setFocusedDictationId(nextLine.id)
      requestAnimationFrame(() => scrollRowToGoldenPosition(nextLine.id))
    }
  }

  const visibleTurns = useMemo(() => {
    if (speakerFilter === 'all') return turns
    return turns.filter((t) => t.role === speakerFilter)
  }, [turns, speakerFilter])

  const dialogueTurnCount = useMemo(
    () => turns.filter((t) => t.turnNo !== null).length,
    [turns]
  )

  return (
    <Surface
      elevation="raised"
      padding="none"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* 顶部栏：角色过滤 + 跟随回弹 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-body font-semibold text-ink">对话话轮流</h2>
          <Badge tone="sectionA" className="font-mono text-micro tnum">
            {dialogueTurnCount} 话轮 · {sorted.length} 句
          </Badge>
          {!isTimedLocked && effectiveMask !== 'blind' && !dictationMode && (
            <Segmented
              size="sm"
              aria-label="单方角色聚焦"
              options={SPEAKER_FILTER_OPTIONS}
              value={speakerFilter}
              onChange={setSpeakerFilter}
            />
          )}
        </div>

        <div className="flex items-center gap-2">
          {autoScrollPaused && activeId !== null && effectiveMask !== 'blind' && (
            <Button
              size="xs"
              variant="outline"
              leftIcon={<ChevronDownIcon size="xs" />}
              onClick={() => {
                resumeAutoScrollState()
                if (activeId !== null) scrollRowToGoldenPosition(activeId)
              }}
              className="rounded-pill border-accent bg-accent-soft/60 text-accent"
            >
              回到当前话轮
            </Button>
          )}
          {effectiveMask === 'bilingual' && !unit.hasTextZh && (
            <span className="text-micro text-ink-3">部分句子仅含考点译文</span>
          )}
        </div>
      </div>

      {/* 主滚动体 */}
      <div
        ref={containerRef}
        onMouseUp={handleMouseUp}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 pb-14"
      >
        {dictationMode && !isTimedLocked ? (
          <div className="max-w-[68ch] space-y-2">
            {sorted.map((line) => (
              <div key={line.id} data-line-id={line.id}>
                <DictationRow
                  line={line}
                  isActive={line.id === activeId || line.id === focusedDictationId}
                  isFocused={line.id === focusedDictationId}
                  inputText={dictationInputs[line.id] ?? ''}
                  result={dictationResults[line.id] ?? null}
                  onInputChange={(val) =>
                    setDictationInputs((prev) => ({ ...prev, [line.id]: val }))
                  }
                  onSubmit={(val) => handleSubmitDictation(line, val)}
                  onReplay={() => {
                    onSeek(line.startMs)
                    applyDictationLoop(line)
                    playerEngine.play()
                    setFocusedDictationId(line.id)
                  }}
                  onSelect={() => {
                    onSeek(line.startMs)
                    applyDictationLoop(line)
                    setFocusedDictationId(line.id)
                  }}
                />
              </div>
            ))}
          </div>
        ) : effectiveMask === 'blind' ? (
          <div className="flex min-h-full flex-col items-center justify-center py-8 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-pill border border-accent/30 bg-accent-soft text-accent">
              {isTimedLocked ? <LockIcon size="md" /> : <HeadphonesIcon size="md" />}
            </div>
            <h3 className="text-title font-semibold text-ink">
              {isTimedLocked ? '限时实战 · 盲听作答中' : '全盲精听模式'}
            </h3>
            <p className="mt-1.5 max-w-sm text-fine leading-relaxed text-ink-2">
              {isTimedLocked
                ? '紧盯上方话轮色带感知男女声交替节奏，聚焦第二说话人的转折与态度回应，交卷后解锁完整原文。'
                : '原文已隐藏，保留上方话轮节奏色带；遇到卡壳处可按住下方按钮临时偷看当前句，或按 T 切换字幕。'}
            </p>

            {!isTimedLocked && activeLine && (
              <div className="mt-5 flex w-full max-w-lg flex-col items-center gap-3">
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<EyeIcon size="xs" />}
                  onPointerDown={() => setPeekingCurrent(true)}
                  onPointerUp={() => setPeekingCurrent(false)}
                  onPointerLeave={() => setPeekingCurrent(false)}
                  onPointerCancel={() => setPeekingCurrent(false)}
                >
                  按住偷看当前句
                </Button>

                {peekingCurrent && (
                  <div className="w-full rounded-ctl border border-accent/35 bg-surface-sunken px-4 py-3 text-left">
                    {(() => {
                      const { speaker, cleanText } = resolveSpeaker(
                        activeLine.speaker,
                        activeLine.textEn
                      )
                      return (
                        <p lang="en" className="text-reading leading-[1.68] text-ink">
                          <SpeakerBadge speaker={speaker} />
                          <span>{cleanText}</span>
                        </p>
                      )
                    })()}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : sorted.length === 0 ? (
          <div className="py-12 text-center text-body text-ink-3">本篇暂无逐句原文数据</div>
        ) : (
          <div className="max-w-[68ch] space-y-2.5">
            {visibleTurns.map((turn, groupIdx) => {
              const isFemale = turn.role === 'female'
              const isMale = turn.role === 'male'
              const isDialogue = isMale || isFemale
              const hasActiveLine =
                activeId !== null && turn.lines.some((l) => l.id === activeId)

              if (!isDialogue) {
                return (
                  <div key={`hdr-${groupIdx}-${turn.startMs}`} className="space-y-0.5 px-1 py-0.5">
                    {turn.lines.map((line) => {
                      const active = line.id === activeId
                      const isFlashed = showEvidence && flashLineIds.has(line.id)
                      const { cleanText } = resolveSpeaker(line.speaker, line.textEn)
                      return (
                        <div
                          key={line.id}
                          data-line-id={line.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => handleLineClick(line.startMs)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              handleLineClick(line.startMs)
                            }
                          }}
                          className={cn(
                            'cursor-pointer rounded-xs px-2 py-0.5 font-mono text-micro transition-colors',
                            active ? 'bg-accent-soft/60 text-ink' : 'text-ink-3 hover:text-ink-2',
                            isFlashed && 'ring-2 ring-accent/70'
                          )}
                        >
                          <p lang="en" data-transcript-text={cleanText} className="selectable">
                            {cleanText}
                          </p>
                        </div>
                      )
                    })}
                  </div>
                )
              }

              return (
                <div
                  key={`turn-${turn.turnNo}-${turn.startMs}`}
                  className={cn('transition-transform', isFemale && 'pl-5 sm:pl-7')}
                >
                  <div
                    className={cn(
                      'rounded-r-ctl border-l-[3px] py-2 pr-3 pl-3 transition-colors',
                      isFemale
                        ? hasActiveLine
                          ? 'border-l-accent bg-accent-soft/55'
                          : 'border-l-accent/70 bg-accent-soft/25'
                        : hasActiveLine
                          ? 'border-l-ink bg-surface-sunken'
                          : 'border-l-ink-2/65 bg-surface-sunken/30'
                    )}
                  >
                    <div className="mb-1.5 flex items-center gap-2">
                      <span className="font-mono text-micro font-semibold text-ink-3 tnum">
                        TURN {String(turn.turnNo).padStart(2, '0')}
                      </span>
                      <SpeakerBadge speaker={turn.speaker} className="mr-0" />
                      <span className="ml-auto font-mono text-micro text-ink-4 tnum">
                        {formatClockMs(Math.max(0, turn.startMs - unit.audioStartMs))}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {turn.lines.map((line) => {
                        const active = line.id === activeId
                        const isBookmarked = bookmarkedSentenceIds.has(line.id)
                        const isFlashed = showEvidence && flashLineIds.has(line.id)
                        const isActiveQuestionEvidence =
                          showEvidence &&
                          activeQuestionId !== null &&
                          (evidenceQuestionIdsBySentenceId[line.id] ?? []).includes(activeQuestionId)
                        const badges = showEvidence
                          ? evidenceBadgesBySentenceId[line.id] ?? []
                          : []
                        const zhText = line.textZh || locateZhBySentenceId[line.id] || null
                        const isLocateFallbackZh = !line.textZh && Boolean(locateZhBySentenceId[line.id])
                        const { cleanText } = resolveSpeaker(line.speaker, line.textEn)

                        return (
                          <div
                            key={line.id}
                            data-line-id={line.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => handleLineClick(line.startMs)}
                            onKeyDown={(e) => {
                              if (e.target !== e.currentTarget) return
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                handleLineClick(line.startMs)
                              }
                            }}
                            className={cn(
                              'group relative rounded-ctl px-2 py-1.5 text-left transition-colors',
                              canSeek ? 'cursor-pointer' : 'cursor-default',
                              active
                                ? 'bg-accent-soft/80'
                                : isActiveQuestionEvidence
                                  ? 'border border-accent/35 bg-accent-soft/35 hover:bg-accent-soft/50'
                                  : 'hover:bg-surface-sunken/75',
                              isFlashed && 'ring-2 ring-accent/70'
                            )}
                          >
                            <div className="flex items-start gap-2">
                              <div className="min-w-0 flex-1">
                                <p
                                  lang="en"
                                  data-transcript-text={cleanText}
                                  className={cn(
                                    'selectable text-reading leading-[1.68] tracking-[0.005em]',
                                    active ? 'font-medium text-ink' : 'text-ink-2'
                                  )}
                                >
                                  {badges.length > 0 && (
                                    <span className="mr-1.5 inline-flex items-center gap-1 align-middle">
                                      {badges.map((b) => (
                                        <button
                                          key={b.questionId}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation()
                                            onEvidenceBadgeClick?.(b.questionId)
                                          }}
                                          title={`点击切换至第 ${b.qNo} 题`}
                                          className="rounded-xs border border-accent/45 bg-accent-soft px-1.5 py-0.5 font-mono text-micro font-semibold leading-none text-accent hover:bg-accent hover:text-accent-ink"
                                        >
                                          Q{String(b.qNo).padStart(2, '0')}
                                        </button>
                                      ))}
                                    </span>
                                  )}
                                  <span>{cleanText}</span>
                                </p>

                                {effectiveMask === 'bilingual' && zhText && (
                                  <p className="selectable mt-1 text-fine leading-relaxed text-ink-3">
                                    {isLocateFallbackZh && (
                                      <span className="mr-1.5 rounded-xs border border-line bg-surface px-1 py-0.5 font-mono text-micro text-ink-3">
                                        考点译文
                                      </span>
                                    )}
                                    {zhText}
                                  </p>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onToggleBookmark(line.id)
                                }}
                                aria-label={isBookmarked ? '取消难点书签' : '标记为难点句'}
                                title={isBookmarked ? '取消难点书签' : '标记为难点句'}
                                className={cn(
                                  'mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-ctl transition-opacity',
                                  isBookmarked
                                    ? 'text-accent opacity-100'
                                    : 'text-ink-4 opacity-0 group-hover:opacity-100 hover:text-ink-2'
                                )}
                              >
                                <BookmarkIcon
                                  size="xs"
                                  className={isBookmarked ? 'fill-current' : undefined}
                                />
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )
            })}

            {readingLines.length > 0 && speakerFilter === 'all' && (
              <div className="mt-4 rounded-ctl border border-dashed border-line bg-surface-sunken/40 px-3.5 py-2.5">
                <div className="mb-1.5 flex items-center justify-between font-mono text-micro font-semibold text-ink-3">
                  <span>考题朗读</span>
                  <span className="tnum">{readingLines.length} 句</span>
                </div>
                <div className="space-y-1">
                  {readingLines.map((line) => {
                    const active = line.id === activeId
                    const isFlashed = showEvidence && flashLineIds.has(line.id)
                    const { cleanText } = resolveSpeaker(line.speaker, line.textEn)
                    return (
                      <div
                        key={line.id}
                        data-line-id={line.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleLineClick(line.startMs)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            handleLineClick(line.startMs)
                          }
                        }}
                        className={cn(
                          'rounded-xs px-2 py-1 text-fine transition-colors',
                          canSeek ? 'cursor-pointer' : 'cursor-default',
                          active ? 'bg-accent-soft/60 text-ink' : 'text-ink-3 hover:text-ink-2',
                          isFlashed && 'ring-2 ring-accent/70'
                        )}
                      >
                        <p lang="en" data-transcript-text={cleanText} className="selectable">
                          <span>{cleanText}</span>
                        </p>
                        {effectiveMask === 'bilingual' && line.textZh && (
                          <p className="selectable mt-0.5 text-micro text-ink-4">{line.textZh}</p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {lookupTarget && effectiveMask !== 'blind' && (
        <WordLookupPopover
          key={`${lookupTarget.word}-${Math.round(lookupTarget.anchorRect.left)}-${Math.round(lookupTarget.anchorRect.top)}`}
          word={lookupTarget.word}
          anchorRect={lookupTarget.anchorRect}
          sourceContext={lookupTarget.sourceContext}
          onClose={() => setLookupTarget((curr) => (curr === lookupTarget ? null : curr))}
        />
      )}
    </Surface>
  )
}
