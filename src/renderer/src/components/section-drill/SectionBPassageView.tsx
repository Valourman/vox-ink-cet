import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SectionCode, TranscriptLine } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import type { ListeningUnitDetail, TranscriptParagraph } from '@shared/types/section-drill'
import type { TranscriptMaskLevel } from '../../stores/settings.store'
import { MIN_LOOP_MS, usePlayerStore } from '../../stores/player.store'
import { playerEngine } from '../../lib/player-engine'
import { formatClockMs } from '../../lib/format'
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
  Button,
  ChevronDownIcon,
  ChevronRightIcon,
  Collapsible,
  EyeIcon,
  HeadphonesIcon,
  LockIcon,
  SparklesIcon,
  Surface
} from '../ui'
import { cn } from '../../lib/cn'

const USER_SCROLL_PAUSE_MS = 3000
const GOLDEN_SCROLL_RATIO = 0.37

interface ResolvedParagraphBlock {
  index: number
  label: string
  startMs: number
  endMs: number
  lines: TranscriptLine[]
  questionNos: number[]
}

function resolveParagraphBlocks(unit: ListeningUnitDetail): ResolvedParagraphBlock[] {
  const sorted = unit.transcripts.slice().sort((a, b) => a.startMs - b.startMs || a.seq - b.seq)
  if (sorted.length === 0) return []

  const lineById = new Map<number, TranscriptLine>()
  for (const line of sorted) lineById.set(line.id, line)

  if (!unit.paragraphs || unit.paragraphs.length === 0) {
    return [
      {
        index: 0,
        label: 'P1',
        startMs: sorted[0]!.startMs,
        endMs: sorted[sorted.length - 1]!.endMs,
        lines: sorted,
        questionNos: unit.questions.map((q) => q.qNo)
      }
    ]
  }

  const usedIds = new Set<number>()
  const blocks: ResolvedParagraphBlock[] = []

  unit.paragraphs.forEach((para: TranscriptParagraph) => {
    const lines: TranscriptLine[] = []
    for (const id of para.transcriptIds) {
      const line = lineById.get(id)
      if (line && !usedIds.has(id)) {
        usedIds.add(id)
        lines.push(line)
      }
    }
    if (lines.length === 0) return
    const nextIndex = blocks.length
    blocks.push({
      index: nextIndex,
      label: `P${nextIndex + 1}`,
      startMs: para.startMs,
      endMs: para.endMs,
      lines,
      questionNos: para.questionNos
    })
  })

  // 若有少量未归段句，归入末段避免遗漏
  const leftovers = sorted.filter((l) => !usedIds.has(l.id))
  if (leftovers.length > 0) {
    if (blocks.length > 0) {
      const last = blocks[blocks.length - 1]!
      last.lines.push(...leftovers)
      last.endMs = Math.max(last.endMs, leftovers[leftovers.length - 1]!.endMs)
    } else {
      blocks.push({
        index: 0,
        label: 'P1',
        startMs: leftovers[0]!.startMs,
        endMs: leftovers[leftovers.length - 1]!.endMs,
        lines: leftovers,
        questionNos: unit.questions.map((q) => q.qNo)
      })
    }
  }

  return blocks
}

function renderSignalHighlightedText(text: string, enabled: boolean): React.JSX.Element {
  if (!enabled) return <span>{text}</span>
  const segments = splitTextBySignalWords(text, 'sectionB')
  return (
    <>
      {segments.map((seg, idx) => {
        if (!seg.category) {
          return <span key={idx}>{seg.text}</span>
        }
        const meta = SIGNAL_CATEGORY_META[seg.category]
        return (
          <mark
            key={idx}
            title={`逻辑信号词 · ${meta.label}`}
            className={cn('bg-transparent', meta.markClassName)}
          >
            {seg.text}
          </mark>
        )
      })}
    </>
  )
}

export interface SectionBPassageViewProps {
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

export default function SectionBPassageView({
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
}: SectionBPassageViewProps): React.JSX.Element {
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
  const blocks = useMemo(() => resolveParagraphBlocks(unit), [unit])
  const paraIndexByLineId = useMemo(() => {
    const map = new Map<number, number>()
    for (const block of blocks) {
      for (const line of block.lines) {
        map.set(line.id, block.index)
      }
    }
    return map
  }, [blocks])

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

  const anchorJumpTimerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      clearPauseTimer()
      if (anchorJumpTimerRef.current !== null) {
        window.clearTimeout(anchorJumpTimerRef.current)
        anchorJumpTimerRef.current = null
      }
    },
    [clearPauseTimer]
  )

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
    const paraIdx = paraIndexByLineId.get(activeId)
    if (paraIdx !== undefined && collapsedSet.has(paraIdx)) return
    scrollElementToGolden(`[data-line-id="${activeId}"]`)
  }, [activeId, paraIndexByLineId, collapsedSet, scrollElementToGolden])

  // 响应题目 → 原文双向定位请求（自动展开所在段落 + 滚动到 37% + 整组脉冲高亮）
  useEffect(() => {
    if (!locateRequest) return
    const ids =
      locateRequest.evidenceIds.length > 0
        ? locateRequest.evidenceIds
        : [locateRequest.transcriptId]
    const paraToExpand = new Set<number>()
    for (const id of ids) {
      const idx = paraIndexByLineId.get(id)
      if (idx !== undefined) paraToExpand.add(idx)
    }
    if (paraToExpand.size > 0) {
      setCollapsedSet((prev) => {
        let changed = false
        for (const idx of paraToExpand) {
          if (prev.has(idx)) {
            changed = true
            break
          }
        }
        if (!changed) return prev
        const next = new Set(prev)
        for (const idx of paraToExpand) next.delete(idx)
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
  }, [locateRequest, paraIndexByLineId, resumeAutoScrollState, scrollElementToGolden])

  const activeLine = useMemo(
    () => (activeId !== null ? sorted.find((l) => l.id === activeId) ?? null : sorted[0] ?? null),
    [activeId, sorted]
  )

  const handleAnchorJump = (block: ResolvedParagraphBlock): void => {
    setCollapsedSet((prev) => {
      if (!prev.has(block.index)) return prev
      const next = new Set(prev)
      next.delete(block.index)
      return next
    })
    if (anchorJumpTimerRef.current !== null) {
      window.clearTimeout(anchorJumpTimerRef.current)
    }
    anchorJumpTimerRef.current = window.setTimeout(() => {
      anchorJumpTimerRef.current = null
      const container = containerRef.current
      const el = container?.querySelector<HTMLElement>(`[data-para-index="${block.index}"]`)
      if (container && el) {
        const containerRect = container.getBoundingClientRect()
        const elRect = el.getBoundingClientRect()
        container.scrollTo({
          top: Math.max(0, elRect.top - containerRect.top + container.scrollTop - 12),
          behavior: 'smooth'
        })
      }
    }, 30)
  }

  const toggleParagraph = (paraIdx: number): void => {
    setCollapsedSet((prev) => {
      const next = new Set(prev)
      if (next.has(paraIdx)) next.delete(paraIdx)
      else next.add(paraIdx)
      return next
    })
  }

  const allCollapsed = blocks.length > 0 && blocks.every((b) => collapsedSet.has(b.index))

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
        .catch(swallow('sectionB.submitDictation'))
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

  const signalCategories = getSignalCategoriesForMode('sectionB')
  const activeParaIndex = activeId !== null ? paraIndexByLineId.get(activeId) ?? null : null

  return (
    <Surface
      elevation="raised"
      padding="none"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* 顶部栏：标题 + 信号词开关 + 全部折叠/展开 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-body font-semibold text-ink">
            {unit.questionType === 'news' ? '新闻段落结构' : '篇章分段精听'}
          </h2>
          <Badge tone="sectionB" className="font-mono text-micro tnum">
            {blocks.length} 段 · {sorted.length} 句
          </Badge>
          {!isTimedLocked && effectiveMask !== 'blind' && !dictationMode && (
            <Button
              size="xs"
              variant={highlightSignals ? 'primary' : 'subtle'}
              aria-pressed={highlightSignals}
              leftIcon={<SparklesIcon size="xs" />}
              onClick={() => setHighlightSignals((v) => !v)}
              title="高亮 5 类逻辑信号词（转折 / 因果 / 递进 / 举例 / 总结）"
            >
              信号词 {highlightSignals ? '开' : '关'}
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
          {!dictationMode && effectiveMask !== 'blind' && blocks.length > 1 && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                setCollapsedSet(allCollapsed ? new Set() : new Set(blocks.map((b) => b.index)))
              }
            >
              {allCollapsed ? '展开全部段落' : '折叠全部'}
            </Button>
          )}
        </div>
      </div>

      {/* P1 / P2 / P3 水平锚点导航条（非听写态始终可见，盲听态也能看篇章结构骨架） */}
      {!dictationMode && blocks.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-surface-sunken/50 px-4 py-2">
          {blocks.map((block) => {
            const isActivePara = activeParaIndex === block.index
            const relStart = formatClockMs(Math.max(0, block.startMs - unit.audioStartMs))
            const anchorDisabled = effectiveMask === 'blind' && !canSeek
            return (
              <button
                key={block.index}
                type="button"
                disabled={anchorDisabled}
                onClick={() => {
                  if (effectiveMask === 'blind') {
                    if (canSeek) onSeek(block.startMs)
                  } else {
                    handleAnchorJump(block)
                  }
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-1 font-mono text-micro transition-colors tnum',
                  anchorDisabled
                    ? 'cursor-not-allowed border-line bg-surface text-ink-3 opacity-60'
                    : isActivePara
                      ? 'border-accent bg-accent-soft font-semibold text-accent'
                      : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink'
                )}
              >
                <span>{block.label}</span>
                <span className="text-ink-3">{relStart}</span>
                {showEvidenceBadges && block.questionNos.length > 0 && (
                  <span className="rounded-xs bg-accent/15 px-1 text-accent">
                    {block.questionNos.map((n) => `Q${n}`).join('·')}
                  </span>
                )}
              </button>
            )
          })}

          {!isTimedLocked && effectiveMask !== 'blind' && highlightSignals && (
            <div className="ml-auto hidden flex-wrap items-center gap-2.5 text-micro text-ink-3 xl:flex">
              {signalCategories.map((cat) => {
                const meta = SIGNAL_CATEGORY_META[cat]
                return (
                  <span key={cat} className="inline-flex items-center gap-1">
                    <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-pill', meta.dotClassName)} />
                    <span>{meta.shortLabel}</span>
                  </span>
                )
              })}
            </div>
          )}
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
              {isTimedLocked ? '限时实战 · 盲听作答中' : '全盲精听模式'}
            </h3>
            <p className="mt-1.5 max-w-sm text-fine leading-relaxed text-ink-2">
              {isTimedLocked
                ? '关注段首主旨与转折/因果逻辑信号词，结合选项差异实词顺序跟听；交卷后解锁段落精析与双向定位。'
                : '原文已隐藏，上方段落锚点仍可直观感知篇章结构；可按住下方按钮偷看当前句，或按 T 切换英文/双语。'}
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
                      {renderSignalHighlightedText(
                        resolveSpeaker(activeLine.speaker, activeLine.textEn).cleanText,
                        highlightSignals
                      )}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : blocks.length === 0 ? (
          <div className="py-12 text-center text-body text-ink-3">本篇暂无逐句原文数据</div>
        ) : (
          <div className="max-w-[68ch] space-y-3">
            {blocks.map((block) => {
              const isCollapsed = collapsedSet.has(block.index)
              const isActivePara = activeParaIndex === block.index
              const relStart = formatClockMs(Math.max(0, block.startMs - unit.audioStartMs))
              const relEnd = formatClockMs(Math.max(0, block.endMs - unit.audioStartMs))

              return (
                <section
                  key={block.index}
                  data-para-index={block.index}
                  className={cn(
                    'rounded-ctl border transition-colors',
                    isActivePara
                      ? 'border-accent/40 bg-surface-sunken/30'
                      : 'border-line bg-surface-sunken/15'
                  )}
                >
                  <div className="flex items-center gap-2 border-b border-line/70 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => toggleParagraph(block.index)}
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
                        {block.label}
                      </span>
                      <span className="font-mono text-micro text-ink-3 tnum">
                        {relStart}–{relEnd}
                      </span>
                      <span className="font-mono text-micro text-ink-4 tnum">
                        {block.lines.length} 句
                      </span>
                      {showEvidenceBadges && block.questionNos.length > 0 && (
                        <span className="ml-1 flex items-center gap-1">
                          {block.questionNos.map((qNo) => (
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
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => onSeek(block.startMs)}
                        title={`从 ${block.label} 起点播放`}
                      >
                        播本段
                      </Button>
                    )}
                  </div>

                  <Collapsible open={!isCollapsed}>
                    <div className="space-y-1 p-2">
                      {block.lines.map((line) => {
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
                                  {renderSignalHighlightedText(cleanText, highlightSignals)}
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
