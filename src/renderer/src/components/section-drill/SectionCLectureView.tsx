import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { SectionCode, TranscriptLine } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import type { ListeningUnitDetail, TranscriptParagraph } from '@shared/types/section-drill'
import type { TranscriptMaskLevel } from '../../stores/settings.store'
import type { LectureNoteItem } from '../../stores/section-drill.store'
import { MIN_LOOP_MS, usePlayerStore } from '../../stores/player.store'
import { playerEngine } from '../../lib/player-engine'
import { formatClockMs } from '../../lib/format'
import { isImeComposing } from '../../lib/shortcuts'
import { diffDictation, type DictationResult } from '../../lib/dictation'
import {
  getSignalCategoriesForMode,
  SIGNAL_CATEGORY_META,
  splitTextBySignalWords
} from '../../lib/signal-words'
import { pickActiveSentenceId } from '../transcript/pickActiveSentence'
import { resolveSpeaker } from '../transcript/speaker'
import SpeakerBadge from '../transcript/SpeakerBadge'
import DictationRow from '../transcript/DictationRow'
import WordLookupPopover, { type AnchorRect } from '../vocab/WordLookupPopover'
import {
  Badge,
  BookmarkIcon,
  BookOpenIcon,
  Button,
  ChevronDownIcon,
  ChevronRightIcon,
  Collapsible,
  EyeIcon,
  HeadphonesIcon,
  Kbd,
  LockIcon,
  PenLineIcon,
  SparklesIcon,
  Surface,
  TrashIcon
} from '../ui'
import { cn } from '../../lib/cn'

const USER_SCROLL_PAUSE_MS = 3000
const GOLDEN_SCROLL_RATIO = 0.37

const NOTE_QUICK_SYMBOLS = [
  { symbol: '↑', title: '上升 / 增加' },
  { symbol: '↓', title: '下降 / 减少' },
  { symbol: '→', title: '导致 / 因果' },
  { symbol: '≠', title: '相反 / 对比' },
  { symbol: '★', title: '重点 / 疑似考点' }
] as const

/* ============================================================================
 * 波形下方：考点旗标与难点书签快跳胶囊条 LectureMarkerBar
 * ============================================================================ */

export interface LectureMarkerBarProps {
  unit: ListeningUnitDetail
  showQuestionMarkers: boolean
  bookmarkedSentenceIds: Set<number>
  canSeek: boolean
  vocabCount: number
  onJumpMs: (ms: number, questionId?: number) => void
  onOpenVocabScan?: () => void
}

export function LectureMarkerBar({
  unit,
  showQuestionMarkers,
  bookmarkedSentenceIds,
  canSeek,
  vocabCount,
  onJumpMs,
  onOpenVocabScan
}: LectureMarkerBarProps): React.JSX.Element {
  const questionPills = useMemo(() => {
    if (!showQuestionMarkers) return []
    return unit.questions
      .filter((q) => q.evidenceWindow !== null)
      .map((q) => ({
        questionId: q.id,
        qNo: q.qNo,
        startMs: q.evidenceWindow!.anchorStartMs
      }))
  }, [unit.questions, showQuestionMarkers])

  const bookmarkPills = useMemo(() => {
    if (bookmarkedSentenceIds.size === 0) return []
    return unit.transcripts
      .filter((line) => bookmarkedSentenceIds.has(line.id))
      .sort((a, b) => a.startMs - b.startMs)
      .map((line) => ({
        id: line.id,
        startMs: line.startMs,
        relLabel: formatClockMs(Math.max(0, line.startMs - unit.audioStartMs))
      }))
  }, [unit.transcripts, unit.audioStartMs, bookmarkedSentenceIds])

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {questionPills.map((pill) => (
        <button
          key={pill.questionId}
          type="button"
          disabled={!canSeek}
          onClick={() => {
            if (canSeek) onJumpMs(pill.startMs, pill.questionId)
          }}
          title={`跳转至 Q${pill.qNo} 原文证据起点 (${formatClockMs(Math.max(0, pill.startMs - unit.audioStartMs))})`}
          className={cn(
            'inline-flex items-center gap-1 rounded-pill border border-accent/40 bg-accent-soft/75 px-2 py-0.5 font-mono text-micro font-medium text-accent transition-colors tnum',
            canSeek ? 'cursor-pointer hover:bg-accent hover:text-accent-ink' : 'opacity-60'
          )}
        >
          <span>Q{String(pill.qNo).padStart(2, '0')}</span>
          <span className="opacity-75">
            {formatClockMs(Math.max(0, pill.startMs - unit.audioStartMs))}
          </span>
        </button>
      ))}

      {bookmarkPills.map((bm) => (
        <button
          key={bm.id}
          type="button"
          disabled={!canSeek}
          onClick={() => {
            if (canSeek) onJumpMs(bm.startMs)
          }}
          title={`回跳至难点书签 (${bm.relLabel})`}
          className={cn(
            'inline-flex items-center gap-1 rounded-pill border border-warn/40 bg-warn-soft/70 px-2 py-0.5 font-mono text-micro font-medium text-warn transition-colors tnum',
            canSeek ? 'cursor-pointer hover:bg-warn hover:text-accent-ink' : 'opacity-60'
          )}
        >
          <span>★</span>
          <span>{bm.relLabel}</span>
        </button>
      ))}

      {questionPills.length === 0 && bookmarkPills.length === 0 && (
        <span className="text-micro text-ink-3">
          {showQuestionMarkers
            ? '播放中按 M 打下难点书签，即可在此一键回跳'
            : '盲听态已隐藏考点旗标 · 播放中按 M 可打难点书签'}
        </span>
      )}

      {onOpenVocabScan && vocabCount > 0 && (
        <Button
          size="xs"
          variant="outline"
          leftIcon={<BookOpenIcon size="xs" />}
          onClick={onOpenVocabScan}
          className="ml-auto shrink-0"
          title="听前 30s 学术生词扫盲卡（复用离线词典扫描）"
        >
          学术生词扫盲 ({vocabCount})
        </Button>
      )}
    </div>
  )
}

/* ============================================================================
 * 右栏 / 超宽屏第三栏：讲座逻辑分段与时间戳速记板 LectureNotesPanel
 * ============================================================================ */

export interface LectureNotesPanelProps {
  unit: ListeningUnitDetail
  notes: LectureNoteItem[]
  canSeek: boolean
  inputRef?: RefObject<HTMLInputElement | null>
  focusShortcutLabel?: string
  onCollapse?: () => void
  onAddNote: (timeMs: number, text: string) => void
  onRemoveNote: (noteId: string) => void
  onSeek: (ms: number) => void
}

export function LectureNotesPanel({
  unit,
  notes,
  canSeek,
  inputRef,
  focusShortcutLabel = 'N',
  onCollapse,
  onAddNote,
  onRemoveNote,
  onSeek
}: LectureNotesPanelProps): React.JSX.Element {
  const [draft, setDraft] = useState('')
  const [outlineOpen, setOutlineOpen] = useState(true)
  const localInputRef = useRef<HTMLInputElement | null>(null)
  const effectiveInputRef = inputRef ?? localInputRef

  useEffect(() => {
    setDraft('')
  }, [unit.unitKey])

  const insertSymbol = (symbol: string): void => {
    const el = effectiveInputRef.current
    if (!el) {
      setDraft((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${symbol} `)
      return
    }
    const start = el.selectionStart ?? draft.length
    const end = el.selectionEnd ?? draft.length
    const next = `${draft.slice(0, start)}${symbol} ${draft.slice(end)}`
    setDraft(next)
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + symbol.length + 1
      el.setSelectionRange(pos, pos)
    })
  }

  const commitDraft = (): void => {
    const clean = draft.trim()
    if (!clean) return
    // 性能红线：按 Enter 时现读 getState().currentTimeMs，严禁订阅
    const rawNow = usePlayerStore.getState().currentTimeMs
    const clampedMs = Math.max(unit.audioStartMs, Math.min(unit.audioEndMs, rawNow))
    onAddNote(clampedMs, clean)
    setDraft('')
  }

  return (
    <Surface
      elevation="raised"
      padding="none"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-2">
          <PenLineIcon size="sm" className="text-accent" />
          <h2 className="text-body font-semibold text-ink">讲座速记与大纲</h2>
        </div>
        <div className="flex items-center gap-1.5 font-mono text-micro text-ink-3 tnum">
          <span>{notes.length} 条</span>
          {focusShortcutLabel && (
            <span title="快速聚焦速记输入框">
              <Kbd>{focusShortcutLabel}</Kbd>
            </span>
          )}
          {onCollapse && (
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={true}
              aria-label="收起讲座速记与大纲"
              title="收起讲座速记与大纲"
              onClick={onCollapse}
              className="ml-0.5 px-1.5"
            >
              <ChevronRightIcon size="xs" />
            </Button>
          )}
        </div>
      </div>

      {/* 可折叠逻辑分段大纲 */}
      {unit.paragraphs.length > 0 && (
        <div className="shrink-0 border-b border-line bg-surface-sunken/40 px-4 py-2">
          <button
            type="button"
            onClick={() => setOutlineOpen((v) => !v)}
            aria-expanded={outlineOpen}
            className="flex w-full items-center justify-between gap-2 text-left text-caption font-medium text-ink-2 hover:text-ink"
          >
            <span>讲座逻辑分段（{unit.paragraphs.length} 段）</span>
            <ChevronRightIcon
              size="xs"
              className={cn('text-ink-3 transition-transform', outlineOpen && 'rotate-90')}
            />
          </button>

          <Collapsible open={outlineOpen}>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {unit.paragraphs.map((para, idx) => {
                const rel = formatClockMs(Math.max(0, para.startMs - unit.audioStartMs))
                return (
                  <button
                    key={para.index}
                    type="button"
                    disabled={!canSeek}
                    onClick={() => {
                      if (canSeek) onSeek(para.startMs)
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-ctl border border-line bg-surface px-2 py-1 font-mono text-micro text-ink-2 transition-colors tnum',
                      canSeek
                        ? 'cursor-pointer hover:border-accent/50 hover:text-accent'
                        : 'opacity-60'
                    )}
                  >
                    <span className="font-semibold">Part {idx + 1}</span>
                    <span className="text-ink-3">{rel}</span>
                  </button>
                )
              })}
            </div>
          </Collapsible>
        </div>
      )}

      {/* 时间轴速记流 */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
        {notes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-8 text-center">
            <p className="text-fine font-medium text-ink-2">边听边记关键实词与逻辑方向</p>
            <p className="mt-1.5 max-w-[26ch] text-caption leading-relaxed text-ink-3">
              按 <Kbd>{focusShortcutLabel}</Kbd> 聚焦输入框，输入关键词后按{' '}
              <Kbd>Enter</Kbd> 自动盖上当前播放时间戳，点击时间码即可回听原音。
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {notes.map((item) => {
              const relTime = formatClockMs(Math.max(0, item.timeMs - unit.audioStartMs))
              return (
                <li
                  key={item.id}
                  className="group flex items-start gap-2 rounded-ctl border border-line bg-surface-sunken/50 px-2.5 py-2"
                >
                  <button
                    type="button"
                    disabled={!canSeek}
                    onClick={() => {
                      if (canSeek) onSeek(item.timeMs)
                    }}
                    title={canSeek ? `回跳至 ${relTime} 原音` : '当前模式不可跳转'}
                    className={cn(
                      'mt-0.5 shrink-0 rounded-xs border border-accent/40 bg-accent-soft px-1.5 py-0.5 font-mono text-micro font-semibold text-accent tnum',
                      canSeek && 'cursor-pointer hover:bg-accent hover:text-accent-ink'
                    )}
                  >
                    {relTime}
                  </button>
                  <span className="selectable min-w-0 flex-1 break-words text-fine leading-relaxed text-ink">
                    {item.text}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveNote(item.id)}
                    aria-label="删除此条速记"
                    title="删除速记"
                    className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-xs text-ink-4 opacity-0 transition-opacity group-hover:opacity-100 hover:text-bad"
                  >
                    <TrashIcon size="xs" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* 底部输入区与快捷符号条 */}
      <div className="shrink-0 border-t border-line bg-surface-sunken/70 px-3.5 py-2.5">
        <div className="mb-2 flex items-center gap-1">
          <span className="mr-1 text-micro text-ink-3">速记符号</span>
          {NOTE_QUICK_SYMBOLS.map((item) => (
            <button
              key={item.symbol}
              type="button"
              onClick={() => insertSymbol(item.symbol)}
              title={`插入 ${item.symbol}（${item.title}）`}
              className="inline-flex h-6 min-w-6 items-center justify-center rounded-xs border border-line bg-surface px-1.5 font-mono text-caption font-semibold text-ink-2 transition-colors hover:border-accent/50 hover:text-accent"
            >
              {item.symbol}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={effectiveInputRef}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isImeComposing(e.nativeEvent)) {
                e.preventDefault()
                commitDraft()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                e.currentTarget.blur()
              }
            }}
            placeholder="输入关键词，Enter 盖时间戳保存 (Esc 退出输入)…"
            aria-label="Section C 时间轴速记输入"
            className="h-9 min-w-0 flex-1 rounded-ctl border border-line-strong bg-surface px-3 text-fine text-ink outline-none placeholder:text-ink-4 focus:border-focus"
          />
          <Button
            size="sm"
            variant="primary"
            disabled={!draft.trim()}
            onClick={commitDraft}
          >
            记下
          </Button>
        </div>
      </div>
    </Surface>
  )
}

/* ============================================================================
 * Section C 讲座讲话原文精听视图
 * ============================================================================ */

interface LecturePartBlock {
  index: number
  label: string
  startMs: number
  endMs: number
  lines: TranscriptLine[]
  questionNos: number[]
}

function resolveLectureParts(unit: ListeningUnitDetail): LecturePartBlock[] {
  const sorted = unit.transcripts.slice().sort((a, b) => a.startMs - b.startMs || a.seq - b.seq)
  if (sorted.length === 0) return []
  const lineById = new Map<number, TranscriptLine>()
  for (const l of sorted) lineById.set(l.id, l)

  if (!unit.paragraphs || unit.paragraphs.length === 0) {
    return [
      {
        index: 0,
        label: 'Part 1',
        startMs: sorted[0]!.startMs,
        endMs: sorted[sorted.length - 1]!.endMs,
        lines: sorted,
        questionNos: unit.questions.map((q) => q.qNo)
      }
    ]
  }

  const used = new Set<number>()
  const parts: LecturePartBlock[] = []
  unit.paragraphs.forEach((p: TranscriptParagraph) => {
    const lines: TranscriptLine[] = []
    for (const id of p.transcriptIds) {
      const line = lineById.get(id)
      if (line && !used.has(id)) {
        used.add(id)
        lines.push(line)
      }
    }
    if (lines.length === 0) return
    const nextIndex = parts.length
    parts.push({
      index: nextIndex,
      label: `Part ${nextIndex + 1}`,
      startMs: p.startMs,
      endMs: p.endMs,
      lines,
      questionNos: p.questionNos
    })
  })

  const leftovers = sorted.filter((l) => !used.has(l.id))
  if (leftovers.length > 0) {
    if (parts.length > 0) {
      const last = parts[parts.length - 1]!
      last.lines.push(...leftovers)
      last.endMs = Math.max(last.endMs, leftovers[leftovers.length - 1]!.endMs)
    } else {
      parts.push({
        index: 0,
        label: 'Part 1',
        startMs: leftovers[0]!.startMs,
        endMs: leftovers[leftovers.length - 1]!.endMs,
        lines: leftovers,
        questionNos: unit.questions.map((q) => q.qNo)
      })
    }
  }
  return parts
}

function renderAcademicSignals(text: string, enabled: boolean): React.JSX.Element {
  if (!enabled) return <span>{text}</span>
  const segments = splitTextBySignalWords(text, 'sectionC')
  return (
    <>
      {segments.map((seg, idx) => {
        if (!seg.category) return <span key={idx}>{seg.text}</span>
        const meta = SIGNAL_CATEGORY_META[seg.category]
        return (
          <mark
            key={idx}
            title={`学术信号词 · ${meta.label}`}
            className={cn('bg-transparent', meta.markClassName)}
          >
            {seg.text}
          </mark>
        )
      })}
    </>
  )
}

export interface SectionCLectureViewProps {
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

export default function SectionCLectureView({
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
}: SectionCLectureViewProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const pauseAutoScrollUntil = useRef(0)
  const isPausedRef = useRef(false)
  const pauseTimerRef = useRef<number | null>(null)
  const suppressClickSeekUntilRef = useRef(0)

  const [collapsedSet, setCollapsedSet] = useState<Set<number>>(() => new Set())
  const [highlightSignals, setHighlightSignals] = useState(true)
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
  const parts = useMemo(() => resolveLectureParts(unit), [unit])
  const partIdxByLineId = useMemo(() => {
    const map = new Map<number, number>()
    for (const part of parts) {
      for (const line of part.lines) map.set(line.id, part.index)
    }
    return map
  }, [parts])

  // 性能红线：仅订阅当前句 ID
  const activeId = usePlayerStore((s) => pickActiveSentenceId(s.currentTimeMs, sorted))
  const effectiveMask: TranscriptMaskLevel = isTimedLocked ? 'blind' : maskLevel
  const showEvidenceBadges = effectiveMask !== 'blind' && !isTimedLocked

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

  const scrollElementToGolden = useCallback((selector: string): void => {
    const container = containerRef.current
    const el = container?.querySelector<HTMLElement>(selector)
    if (!container || !el) return
    const containerRect = container.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const topInContent = elRect.top - containerRect.top + container.scrollTop
    const target = Math.max(
      0,
      topInContent - container.clientHeight * GOLDEN_SCROLL_RATIO + elRect.height / 2
    )
    if (Math.abs(target - container.scrollTop) < 4) return
    container.scrollTo({ top: target, behavior: 'smooth' })
  }, [])

  useEffect(() => {
    resumeAutoScrollState()
    setCollapsedSet(new Set())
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
    const partIdx = partIdxByLineId.get(activeId)
    if (partIdx !== undefined && collapsedSet.has(partIdx)) return
    scrollElementToGolden(`[data-line-id="${activeId}"]`)
  }, [activeId, partIdxByLineId, collapsedSet, scrollElementToGolden])

  useEffect(() => {
    if (!locateRequest) return
    const ids =
      locateRequest.evidenceIds.length > 0
        ? locateRequest.evidenceIds
        : [locateRequest.transcriptId]
    const partsToExpand = new Set<number>()
    for (const id of ids) {
      const idx = partIdxByLineId.get(id)
      if (idx !== undefined) partsToExpand.add(idx)
    }
    if (partsToExpand.size > 0) {
      setCollapsedSet((prev) => {
        let changed = false
        for (const idx of partsToExpand) {
          if (prev.has(idx)) {
            changed = true
            break
          }
        }
        if (!changed) return prev
        const next = new Set(prev)
        for (const idx of partsToExpand) next.delete(idx)
        return next
      })
    }
    resumeAutoScrollState()
    setFlashLineIds(new Set(ids))
    const raf = window.setTimeout(() => {
      scrollElementToGolden(`[data-line-id="${locateRequest.transcriptId}"]`)
    }, 60)
    const timer = window.setTimeout(() => setFlashLineIds(new Set()), 1600)
    return () => {
      window.clearTimeout(raf)
      window.clearTimeout(timer)
    }
  }, [locateRequest, partIdxByLineId, resumeAutoScrollState, scrollElementToGolden])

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
        .catch(swallow('sectionC.submitDictation'))
    }

    const idx = sorted.findIndex((l) => l.id === line.id)
    const nextLine = idx >= 0 && idx < sorted.length - 1 ? sorted[idx + 1] : undefined
    if (nextLine) {
      onSeek(nextLine.startMs)
      applyDictationLoop(nextLine)
      setFocusedDictationId(nextLine.id)
      requestAnimationFrame(() => scrollElementToGolden(`[data-line-id="${nextLine.id}"]`))
    }
  }

  const categories = getSignalCategoriesForMode('sectionC')

  return (
    <Surface
      elevation="raised"
      padding="none"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* 顶部栏：标题 + 6 类学术信号词开关 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-body font-semibold text-ink">学术讲座原文</h2>
          <Badge tone="sectionC" className="font-mono text-micro tnum">
            {parts.length} 节 · {sorted.length} 句
            {unit.avgWpm ? ` · ~${unit.avgWpm} WPM` : ''}
          </Badge>
          {!isTimedLocked && effectiveMask !== 'blind' && !dictationMode && (
            <Button
              size="xs"
              variant={highlightSignals ? 'primary' : 'subtle'}
              aria-pressed={highlightSignals}
              leftIcon={<SparklesIcon size="xs" />}
              onClick={() => setHighlightSignals((v) => !v)}
              title="高亮 6 类学术信号词（框架 / 转折 / 因果 / 强调 / 研究 / 态度）"
            >
              学术信号词 {highlightSignals ? '开' : '关'}
            </Button>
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
                if (activeId !== null) scrollElementToGolden(`[data-line-id="${activeId}"]`)
              }}
              className="rounded-pill border-accent bg-accent-soft/60 text-accent"
            >
              回到当前句
            </Button>
          )}
        </div>
      </div>

      {/* 学术信号词图例条 */}
      {!isTimedLocked && effectiveMask !== 'blind' && !dictationMode && highlightSignals && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface-sunken/50 px-4 py-1.5 text-micro text-ink-3">
          {categories.map((cat) => {
            const meta = SIGNAL_CATEGORY_META[cat]
            return (
              <span key={cat} className="inline-flex items-center gap-1">
                <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-pill', meta.dotClassName)} />
                <span>{meta.label}</span>
              </span>
            )
          })}
        </div>
      )}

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
              {isTimedLocked ? '限时实战 · 讲座盲听作答中' : '全盲精听模式'}
            </h3>
            <p className="mt-1.5 max-w-sm text-fine leading-relaxed text-ink-2">
              {isTimedLocked
                ? 'Section C 单题占 14.2 分。边听边在右侧速记板按 N 记录关键词与逻辑方向（↑ ↓ → ≠），抓紧研究结论与转折点。'
                : '原文已隐藏，建议配合右侧时间轴速记板训练抓干货能力；卡壳时可按住下方按钮偷看当前句，或按 T 切换字幕。'}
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
                    <p lang="en" className="text-reading leading-[1.68] text-ink">
                      {renderAcademicSignals(
                        resolveSpeaker(activeLine.speaker, activeLine.textEn).cleanText,
                        highlightSignals
                      )}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : parts.length === 0 ? (
          <div className="py-12 text-center text-body text-ink-3">本篇暂无逐句原文数据</div>
        ) : (
          <div className="max-w-[68ch] space-y-3">
            {parts.map((part) => {
              const isCollapsed = collapsedSet.has(part.index)
              const relStart = formatClockMs(Math.max(0, part.startMs - unit.audioStartMs))
              const relEnd = formatClockMs(Math.max(0, part.endMs - unit.audioStartMs))

              return (
                <section
                  key={part.index}
                  className="rounded-ctl border border-line bg-surface-sunken/15"
                >
                  <div className="flex items-center gap-2 border-b border-line/70 px-3 py-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedSet((prev) => {
                          const next = new Set(prev)
                          if (next.has(part.index)) next.delete(part.index)
                          else next.add(part.index)
                          return next
                        })
                      }
                      aria-expanded={!isCollapsed}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <ChevronRightIcon
                        size="xs"
                        className={cn(
                          'shrink-0 text-ink-3 transition-transform duration-150',
                          !isCollapsed && 'rotate-90'
                        )}
                      />
                      <span className="font-mono text-caption font-semibold text-ink">
                        {part.label}
                      </span>
                      <span className="font-mono text-micro text-ink-3 tnum">
                        {relStart}–{relEnd}
                      </span>
                      {showEvidenceBadges && part.questionNos.length > 0 && (
                        <span className="ml-1 flex items-center gap-1">
                          {part.questionNos.map((qNo) => (
                            <span
                              key={qNo}
                              className="rounded-xs border border-accent/35 bg-accent-soft px-1.5 py-0.5 font-mono text-micro font-medium text-accent"
                            >
                              Q{String(qNo).padStart(2, '0')}
                            </span>
                          ))}
                        </span>
                      )}
                    </button>

                    {canSeek && (
                      <Button size="xs" variant="ghost" onClick={() => onSeek(part.startMs)}>
                        播本节
                      </Button>
                    )}
                  </div>

                  <Collapsible open={!isCollapsed}>
                    <div className="space-y-1 p-2">
                      {part.lines.map((line) => {
                        const active = line.id === activeId
                        const isBookmarked = bookmarkedSentenceIds.has(line.id)
                        const isFlashed = showEvidenceBadges && flashLineIds.has(line.id)
                        const isActiveQuestionEvidence =
                          showEvidenceBadges &&
                          activeQuestionId !== null &&
                          (evidenceQuestionIdsBySentenceId[line.id] ?? []).includes(activeQuestionId)
                        const badges = showEvidenceBadges
                          ? evidenceBadgesBySentenceId[line.id] ?? []
                          : []
                        const zhText = line.textZh || locateZhBySentenceId[line.id] || null
                        const isLocateFallbackZh =
                          !line.textZh && Boolean(locateZhBySentenceId[line.id])
                        const { speaker, cleanText } = resolveSpeaker(line.speaker, line.textEn)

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
                              'group relative rounded-r-ctl border-l-2 py-2 pr-2.5 pl-3 text-left transition-colors',
                              canSeek ? 'cursor-pointer' : 'cursor-default',
                              active
                                ? 'border-l-accent bg-accent-soft/75'
                                : isActiveQuestionEvidence
                                  ? 'border border-accent/35 border-l-accent/80 bg-accent-soft/35 hover:bg-accent-soft/50'
                                  : 'border-l-transparent hover:bg-surface-sunken/70',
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
                                  {speaker && speaker.role !== 'male' && speaker.role !== 'female' && (
                                    <SpeakerBadge speaker={speaker} />
                                  )}
                                  {renderAcademicSignals(cleanText, highlightSignals)}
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
                  </Collapsible>
                </section>
              )
            })}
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
