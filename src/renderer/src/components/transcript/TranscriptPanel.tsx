import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SectionCode, SectionGroup, TranscriptLine } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import { MIN_LOOP_MS, usePlayerStore } from '../../stores/player.store'
import { selectMockLocked, useMockLockStore } from '../../stores/mock-lock.store'
import { useSettingsStore } from '../../stores/settings.store'
import { playerEngine } from '../../lib/player-engine'
import { pickActiveSentenceId } from './pickActiveSentence'
import {
  ArrowRightIcon,
  Badge,
  BookmarkIcon,
  Button,
  ChevronDownIcon,
  ChevronRightIcon,
  Collapsible,
  HeadphonesIcon,
  LockIcon,
  PenLineIcon,
  SparklesIcon,
  Surface
} from '../ui'
import { cn } from '../../lib/cn'
import WordLookupPopover, { type AnchorRect } from '../vocab/WordLookupPopover'
import LookupableText, { isRecentWordLookupInteraction } from '../vocab/LookupableText'
import { useTextAnnotations } from '../../hooks/useTextAnnotations'
import AiTranscriptAnalysis from '../ai/AiTranscriptAnalysis'
import DictationRow from './DictationRow'
import DictationSectionSummary from './DictationSectionSummary'
import { diffDictation, type DictationResult } from '../../lib/dictation'
import SpeakerBadge from './SpeakerBadge'
import { resolveSpeaker } from './speaker'
import ShadowingBar from './ShadowingBar'

/** 用户手动滚动后，自动滚动让位多久（毫秒） */
const USER_SCROLL_PAUSE_MS = 3000
const GOLDEN_SCROLL_RATIO = 0.37

const SECTION_INDEX: Record<SectionCode, string> = {
  A: '01',
  B: '02',
  C: '03'
}

const INSTRUCTION_RE =
  /^(College English Test|Part\s+(?:\d|I{1,3})\b|Listening Comprehension|Section\s+[A-C]\b|Directions\b|In this section|At the end of each|Both the (?:conversation|news|passage|recording)|After you hear|Then mark|The recordings? will be played|You will hear)/i

function isInstruction(text: string): boolean {
  return INSTRUCTION_RE.test(text.trim())
}

function countLeadingInstructions(lines: TranscriptLine[]): number {
  let count = 0
  for (const line of lines) {
    if (!isInstruction(line.textEn)) break
    count += 1
  }
  return count
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  )
}

export type TranscriptMaskLevel = 'blind' | 'en' | 'bilingual'

/** 内置轻量级逻辑信号词正则（零跨文件依赖，区分 Section B 与 Section C） */
const SECTION_B_SIGNAL_RE =
  /\b(however|nevertheless|nonetheless|actually|in fact|instead|on the other hand|although|though|even though|whereas|while|but|yet|therefore|thus|consequently|as a result|because|since|due to|lead to|leads to|led to|most importantly|especially|in particular|first of all|firstly|secondly|thirdly|finally|in addition|moreover|furthermore|besides|in conclusion|to sum up|overall|in short|ultimately)\b/gi

const SECTION_C_SIGNAL_RE =
  /\b(however|nevertheless|nonetheless|in contrast|on the contrary|on the other hand|actually|in fact|as a matter of fact|instead|although|though|even though|whereas|while|but|yet|therefore|thus|consequently|as a result|because|since|due to|lead to|leads to|led to|for example|for instance|such as|according to|research shows|studies show|most importantly|especially|in particular|not only|that is to say|what's more|to begin with|first of all|firstly|secondly|thirdly|next|meanwhile|finally|in addition|moreover|furthermore|besides|in conclusion|to sum up|to summarize|overall|in short|ultimately)\b/gi

function renderTextWithSignalHighlight(
  text: string,
  mode: 'sectionB' | 'sectionC' | false
): ReactNode {
  if (!mode) return text
  const re = mode === 'sectionC' ? SECTION_C_SIGNAL_RE : SECTION_B_SIGNAL_RE
  re.lastIndex = 0
  const parts: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let keyIdx = 0

  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index))
    }
    parts.push(
      <mark
        key={`sig-${keyIdx++}`}
        className="rounded-xs bg-accent-soft/75 px-0.5 text-ink underline decoration-accent/70 decoration-2 underline-offset-2"
      >
        {match[0]}
      </mark>
    )
    lastIndex = match.index + match[0].length
  }

  if (lastIndex === 0) return text
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex))
  }
  return parts
}

export interface TranscriptPanelProps {
  paperId?: number
  paperTitle?: string | null
  sections: SectionGroup[]
  /** 点句子时的跳转回调，参数是句子起点（毫秒） */
  onSeek: (ms: number) => void
  onOpenSettings?: () => void
  /** 窄窗口下提供快速跳转至作答区入口 */
  onJumpToAnswer?: () => void
  /** 是否强制隐藏听力原文（模考期间锁定隐藏） */
  forceHideTranscript?: boolean
  /** 字幕三级遮罩：不传时 100% 兼容全局 hideTranscript 布尔行为 */
  maskLevel?: TranscriptMaskLevel
  /** 缺失 textZh 时按句 ID 回退显示的考点译文 */
  locateZhBySentenceId?: Record<number, string>
  /** 证据句 Qxx 徽章（全盲态自动隐藏防剧透） */
  evidenceBadgesBySentenceId?: Record<number, { qNo: number; questionId: number }[]>
  /** 点击证据句 Qxx 徽章回调 */
  onEvidenceBadgeClick?: (questionId: number) => void
  /** 难点书签句 ID 集合 */
  bookmarkedSentenceIds?: Set<number>
  /** 切换难点书签回调 */
  onToggleBookmark?: (sentenceId: number) => void
  /** 逻辑信号词微高亮（false 关闭） */
  highlightSignalWords?: 'sectionB' | 'sectionC' | false
  /** 说话人角色筛选 */
  speakerFilter?: 'all' | 'male' | 'female'
  /** 可选行尾扩展渲染钩子 */
  renderSentenceExtra?: (line: TranscriptLine) => ReactNode
}

/**
 * 逐句听力原文面板：出版物级英文排版 + 37% 黄金自动滚动 + 暂停跟随回弹按钮。
 *
 * 性能红线：本组件**严禁订阅** `currentTimeMs`，仅订阅 `pickActiveSentenceId(...)` 返回的句 `id`。
 */
export default function TranscriptPanel({
  paperId,
  paperTitle,
  sections,
  onSeek,
  onOpenSettings,
  onJumpToAnswer,
  forceHideTranscript = false,
  maskLevel,
  locateZhBySentenceId,
  evidenceBadgesBySentenceId,
  onEvidenceBadgeClick,
  bookmarkedSentenceIds,
  onToggleBookmark,
  highlightSignalWords = false,
  speakerFilter = 'all',
  renderSentenceExtra
}: TranscriptPanelProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const pauseAutoScrollUntil = useRef(0)
  const isPausedRef = useRef(false)
  const pauseTimerRef = useRef<number | null>(null)
  const suppressClickSeekUntilRef = useRef(0)

  const sorted = useMemo<TranscriptLine[]>(() => {
    const all = sections.flatMap((section) => section.transcripts)
    return all.slice().sort((a, b) => a.startMs - b.startMs)
  }, [sections])

  const interpolatedCount = useMemo(
    () => sorted.reduce((count, line) => (line.aligned === 0 ? count + 1 : count), 0),
    [sorted]
  )

  const hasAnyTextZh = useMemo(
    () => sorted.some((line) => Boolean(line.textZh && line.textZh.trim().length > 0)),
    [sorted]
  )

  const hasAnyLocateZh = useMemo(
    () =>
      Boolean(
        locateZhBySentenceId &&
          Object.values(locateZhBySentenceId).some((zh) => Boolean(zh && zh.trim().length > 0))
      ),
    [locateZhBySentenceId]
  )

  const activeId = usePlayerStore((state) => pickActiveSentenceId(state.currentTimeMs, sorted))

  const globalHideTranscript = useSettingsStore((state) => state.hideTranscript)
  const mockLocked = useMockLockStore(selectMockLocked)
  const [temporaryShow, setTemporaryShow] = useState(false)
  const isMaskControlled = maskLevel !== undefined
  const isBlindBase = isMaskControlled ? maskLevel === 'blind' : globalHideTranscript
  const isHidden = forceHideTranscript || (isBlindBase && !temporaryShow)
  const effectiveMaskLevel: TranscriptMaskLevel = forceHideTranscript
    ? 'blind'
    : isMaskControlled
      ? maskLevel === 'blind' && temporaryShow
        ? 'en'
        : maskLevel
      : isHidden
        ? 'blind'
        : 'en'
  const showEvidenceBadges = !isHidden && effectiveMaskLevel !== 'blind'
  const textAnns = useTextAnnotations(
    paperId ? `listening:${paperId}` : null,
    'listening_transcript',
    Boolean(forceHideTranscript) || isHidden
  )

  const [revealed, setRevealed] = useState<Set<string>>(() => new Set())
  const [autoRevealed, setAutoRevealed] = useState<Set<string>>(() => new Set())
  const [activeAiSection, setActiveAiSection] = useState<SectionCode | null>(null)
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set())
  const [autoScrollPaused, setAutoScrollPaused] = useState(false)

  const [lookupTarget, setLookupTarget] = useState<{
    word: string
    sourceContext?: string
    anchorRect: AnchorRect
  } | null>(null)

  const [dictationMode, setDictationMode] = useState(false)
  const [dictationInputs, setDictationInputs] = useState<Record<number, string>>({})
  const [dictationResults, setDictationResults] = useState<Record<number, DictationResult>>({})
  const [focusedDictationId, setFocusedDictationId] = useState<number | null>(null)
  const [dismissedSummaries, setDismissedSummaries] = useState<Set<string>>(() => new Set())
  const [shadowingLineId, setShadowingLineId] = useState<number | null>(null)
  const canShadow = !forceHideTranscript && !mockLocked && !isHidden && !dictationMode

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

  const scrollRowToGoldenPosition = useCallback(
    (lineId: number, behaviorOverride?: ScrollBehavior): void => {
      const container = containerRef.current
      const row = container?.querySelector<HTMLElement>(`[data-line-id="${lineId}"]`)
      if (!container || !row) return

      const containerRect = container.getBoundingClientRect()
      const rowRect = row.getBoundingClientRect()
      const rowTopInContent = rowRect.top - containerRect.top + container.scrollTop
      const target = Math.max(
        0,
        rowTopInContent - container.clientHeight * GOLDEN_SCROLL_RATIO + rowRect.height / 2
      )
      if (Math.abs(target - container.scrollTop) < 4) return

      const behavior: ScrollBehavior =
        behaviorOverride ??
        (document.visibilityState === 'visible' && !prefersReducedMotion() ? 'smooth' : 'auto')
      container.scrollTo({ top: target, behavior })
    },
    []
  )

  // 换卷复位
  useEffect(() => {
    resumeAutoScrollState()
    setRevealed(new Set())
    setAutoRevealed(new Set())
    setTemporaryShow(false)
    setActiveAiSection(null)
    setDictationMode(false)
    setLookupTarget(null)
    setDictationInputs({})
    setDictationResults({})
    setFocusedDictationId(null)
    setDismissedSummaries(new Set())
    setShadowingLineId(null)
    containerRef.current?.scrollTo({ top: 0 })
  }, [sorted, resumeAutoScrollState])

  // 全真模考锁定期间强制关闭听写模式、AI 精讲与划词弹窗
  useEffect(() => {
    if (!forceHideTranscript) return
    setDictationMode(false)
    setActiveAiSection(null)
    setLookupTarget(null)
    setFocusedDictationId(null)
    resumeAutoScrollState()
  }, [forceHideTranscript, resumeAutoScrollState])

  // 模考锁定、盲听遮罩或进入听写模式时自动关闭并清理跟读录音
  useEffect(() => {
    if (!canShadow) {
      setShadowingLineId(null)
    }
  }, [canShadow])

  useEffect(() => () => clearPauseTimer(), [clearPauseTimer])

  const sectionByLineId = useMemo(() => {
    const map = new Map<number, string>()
    for (const section of sections) {
      for (const line of section.transcripts) {
        map.set(line.id, section.code)
      }
    }
    return map
  }, [sections])

  const instructionCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const section of sections) {
      map.set(section.code, countLeadingInstructions(section.transcripts))
    }
    return map
  }, [sections])

  const visibleLines = useMemo<TranscriptLine[]>(() => {
    const out: TranscriptLine[] = []
    for (const section of sections) {
      if (section.transcripts.length === 0) continue
      const instructionCount = instructionCounts.get(section.code) ?? 0
      const expanded = revealed.has(section.code) || autoRevealed.has(section.code)
      const collapsed = instructionCount >= 2 && !expanded
      const list = collapsed ? section.transcripts.slice(instructionCount) : section.transcripts
      out.push(...list)
    }
    return out
  }, [sections, instructionCounts, revealed, autoRevealed])

  const ensureLineVisible = useCallback(
    (targetLine: TranscriptLine): void => {
      const targetSec = sections.find((s) => s.transcripts.some((l) => l.id === targetLine.id))
      if (!targetSec) return
      setCollapsedSections((prev) => {
        if (!prev.has(targetSec.code)) return prev
        const next = new Set(prev)
        next.delete(targetSec.code)
        return next
      })
      const instructionCount = instructionCounts.get(targetSec.code) ?? 0
      if (instructionCount < 2) return
      const isInCollapsedHead = targetSec.transcripts
        .slice(0, instructionCount)
        .some((l) => l.id === targetLine.id)
      if (!isInCollapsedHead) return
      setRevealed((prev) => {
        if (prev.has(targetSec.code)) return prev
        const next = new Set(prev)
        next.add(targetSec.code)
        return next
      })
    },
    [sections, instructionCounts]
  )

  useEffect(() => {
    setCollapsedSections(new Set())
  }, [sections])

  useEffect(() => {
    if (activeId === null) return
    const secCode = sectionByLineId.get(activeId)
    if (!secCode) return
    setCollapsedSections((prev) => {
      if (!prev.has(secCode)) return prev
      const next = new Set(prev)
      next.delete(secCode)
      return next
    })
  }, [activeId, sectionByLineId])

  const applyLineLoop = (line: TranscriptLine): void => {
    const store = usePlayerStore.getState()
    if (line.endMs - line.startMs >= MIN_LOOP_MS) {
      store.setLoop(line.startMs, line.endMs)
    } else {
      store.clearLoop()
    }
  }

  const handleSelectDictation = (line: TranscriptLine): void => {
    ensureLineVisible(line)
    onSeek(line.startMs)
    applyLineLoop(line)
    setFocusedDictationId(line.id)
  }

  const handleReplayDictation = (line: TranscriptLine): void => {
    ensureLineVisible(line)
    onSeek(line.startMs)
    applyLineLoop(line)
    playerEngine.play()
    setFocusedDictationId(line.id)
  }

  const handleSubmitDictation = (line: TranscriptLine, submittedText?: string): void => {
    const text = submittedText ?? dictationInputs[line.id] ?? ''
    if (submittedText !== undefined && dictationInputs[line.id] !== submittedText) {
      setDictationInputs((prev) => ({ ...prev, [line.id]: submittedText }))
    }
    const { cleanText } = resolveSpeaker(line.speaker, line.textEn)
    const res = diffDictation(cleanText, text)
    setDictationResults((prev) => ({ ...prev, [line.id]: res }))

    const section = sectionByLineId.get(line.id) ?? 'A'

    if (paperId && window.api?.dictation?.submit) {
      window.api.dictation
        .submit({
          transcriptId: line.id,
          paperId,
          section,
          inputText: text,
          score: res.score,
          passed: res.passed
        })
        .catch(swallow('transcriptPanel.submitDictation'))
    }

    let nextLine: TranscriptLine | undefined
    const visibleIndex = visibleLines.findIndex((l) => l.id === line.id)
    if (visibleIndex >= 0) {
      if (visibleIndex < visibleLines.length - 1) {
        nextLine = visibleLines[visibleIndex + 1]
      }
    } else {
      const sortedIndex = sorted.findIndex((l) => l.id === line.id)
      if (sortedIndex >= 0 && sortedIndex < sorted.length - 1) {
        nextLine = sorted[sortedIndex + 1]
      }
    }

    if (nextLine) {
      ensureLineVisible(nextLine)
      onSeek(nextLine.startMs)
      applyLineLoop(nextLine)
      resumeAutoScrollState()
      setFocusedDictationId(nextLine.id)
      requestAnimationFrame(() => scrollRowToGoldenPosition(nextLine.id))
    }
  }

  const dictationActionsRef = useRef({
    onSubmit: handleSubmitDictation,
    onReplay: handleReplayDictation,
    onSelect: handleSelectDictation
  })
  dictationActionsRef.current = {
    onSubmit: handleSubmitDictation,
    onReplay: handleReplayDictation,
    onSelect: handleSelectDictation
  }

  const dictationRowHandlers = useMemo(() => {
    const map = new Map<
      number,
      {
        onInputChange: (val: string) => void
        onSubmit: (val: string) => void
        onReplay: () => void
        onSelect: () => void
      }
    >()
    for (const line of sorted) {
      map.set(line.id, {
        onInputChange: (val: string) =>
          setDictationInputs((prev) => ({ ...prev, [line.id]: val })),
        onSubmit: (val: string) => dictationActionsRef.current.onSubmit(line, val),
        onReplay: () => dictationActionsRef.current.onReplay(line),
        onSelect: () => dictationActionsRef.current.onSelect(line)
      })
    }
    return map
  }, [sorted])

  const toggleDictationMode = (): void => {
    if (forceHideTranscript) return
    const next = !dictationMode
    setDictationMode(next)
    if (!next) {
      usePlayerStore.getState().clearLoop()
      setFocusedDictationId(null)
    } else {
      const targetLine =
        visibleLines.find((l) => l.id === activeId) ?? visibleLines[0] ?? sorted[0]
      if (targetLine) {
        ensureLineVisible(targetLine)
        onSeek(targetLine.startMs)
        applyLineLoop(targetLine)
        setFocusedDictationId(targetLine.id)
      }
    }
  }

  useEffect(() => {
    if (activeId === null) return
    const hits = sections
      .filter((section) => {
        const count = instructionCounts.get(section.code) ?? 0
        if (count === 0) return false
        return section.transcripts.slice(0, count).some((line) => line.id === activeId)
      })
      .map((section) => section.code)
    if (hits.length === 0) return

    setAutoRevealed((prev) => {
      if (hits.every((code) => prev.has(code))) return prev
      const next = new Set(prev)
      for (const code of hits) next.add(code)
      return next
    })
  }, [activeId, sections, instructionCounts])

  // 用户手动滚动（滚轮 / 触屏 / 拖滚动条）时暂停自动滚动，用 isPausedRef 去重防滚轮每帧 setState
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const pauseAutoScroll = (): void => {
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

    const onPointerDown = (event: PointerEvent): void => {
      if (event.target === container) pauseAutoScroll()
    }

    container.addEventListener('wheel', pauseAutoScroll, { passive: true })
    container.addEventListener('touchmove', pauseAutoScroll, { passive: true })
    container.addEventListener('pointerdown', onPointerDown, { passive: true })

    return () => {
      container.removeEventListener('wheel', pauseAutoScroll)
      container.removeEventListener('touchmove', pauseAutoScroll)
      container.removeEventListener('pointerdown', onPointerDown)
    }
  }, [clearPauseTimer])

  // 当前句变更时自动定位到 37% 黄金高度
  useEffect(() => {
    if (activeId === null) return
    if (Date.now() < pauseAutoScrollUntil.current) return
    scrollRowToGoldenPosition(activeId)
  }, [activeId, scrollRowToGoldenPosition])

  const handleResumeFollow = (): void => {
    resumeAutoScrollState()
    if (activeId !== null) {
      scrollRowToGoldenPosition(activeId)
    }
  }

  const handleMouseUp = (): void => {
    if (isHidden) return
    if (isRecentWordLookupInteraction()) return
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
        // 忽略选区越界
      }
    }
  }

  const handleSentenceClick = (startMs: number): void => {
    // 若用户正在划词查词或刚结束划词的同手势尾随 click，不触发整句跳转
    if (isRecentWordLookupInteraction()) return
    if (performance.now() < suppressClickSeekUntilRef.current) return
    const selectedText = window.getSelection()?.toString().trim()
    if (selectedText && selectedText.length > 0) return
    onSeek(startMs)
  }

  return (
    <Surface elevation="raised" padding="none" className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <div className="flex items-center gap-2">
          <h2 className="text-body font-semibold text-ink">听力原文</h2>
          {!forceHideTranscript && (
            <Button
              variant={dictationMode ? 'primary' : 'subtle'}
              size="sm"
              aria-pressed={dictationMode}
              leftIcon={<PenLineIcon size="xs" />}
              onClick={toggleDictationMode}
              title={dictationMode ? '退出听写模式' : '开启逐句听写精听模式'}
            >
              {dictationMode ? '听写中' : '逐句听写'}
            </Button>
          )}
          {forceHideTranscript ? (
            <Badge tone="brand" className="gap-1 font-mono text-micro">
              <LockIcon size="xs" />
              模考锁定
            </Badge>
          ) : !dictationMode && isBlindBase ? (
            <Badge tone="warn" className="text-micro">
              {isMaskControlled ? '全盲态' : '盲听模式'}
            </Badge>
          ) : !dictationMode && effectiveMaskLevel === 'bilingual' ? (
            <Badge tone="brand" className="text-micro">
              中英双语
            </Badge>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isHidden && !forceHideTranscript && autoScrollPaused && activeId !== null && (
            <Button
              variant="outline"
              size="sm"
              leftIcon={<ChevronDownIcon size="xs" />}
              onClick={handleResumeFollow}
              className="rounded-pill border-accent bg-accent-soft/60 text-accent hover:bg-accent-soft"
            >
              暂停跟随中 · 回到当前句
            </Button>
          )}
          <span className="font-mono text-caption text-ink-3 tnum">
            {sorted.length > 0 ? `共 ${sorted.length} 句` : '暂无原文'}
          </span>
          {!forceHideTranscript && !dictationMode && isBlindBase && (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={temporaryShow}
              onClick={() => setTemporaryShow((v) => !v)}
            >
              {temporaryShow ? '收起原文' : '查看原文'}
            </Button>
          )}
          {onJumpToAnswer && (
            <Button
              variant="ghost"
              size="sm"
              rightIcon={<ArrowRightIcon size="xs" />}
              onClick={onJumpToAnswer}
              className="@[1060px]/player:hidden"
            >
              作答区
            </Button>
          )}
        </div>
      </div>

      <div
        ref={containerRef}
        onMouseUp={handleMouseUp}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-pt-14 px-5 pt-0 pb-16"
      >
        {forceHideTranscript || (!dictationMode && isHidden) ? (
          <div className="my-auto flex min-h-full flex-col items-center justify-center py-6 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-pill border border-accent/30 bg-accent-soft text-accent">
              {forceHideTranscript ? <LockIcon size="md" /> : <HeadphonesIcon size="md" />}
            </div>
            <h3 className="text-title font-semibold text-ink">
              {forceHideTranscript ? '全真模考模式进行中' : '盲听精听模式已开启'}
            </h3>
            <p className="mt-1.5 max-w-sm text-fine leading-relaxed text-ink-2">
              {forceHideTranscript
                ? '为严格模拟考场听力环境，模考期间听力原文、逐句跳转、倍速调节与 A-B 复读均已锁定禁用。'
                : '专注于耳朵听辨与纯音频理解，听力原文已自动隐藏。'}
            </p>
            {!forceHideTranscript && (
              <Button
                variant="outline"
                size="sm"
                className="mt-4"
                onClick={() => setTemporaryShow(true)}
              >
                临时显示本卷原文
              </Button>
            )}
          </div>
        ) : sorted.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-body text-ink-2">本套暂无听力原文</p>
            <p className="mt-1.5 text-fine leading-relaxed text-ink-3">
              逐句时间轴尚未回填，播放与作答不受影响
            </p>
          </div>
        ) : (
          <>
            {effectiveMaskLevel === 'bilingual' && !hasAnyTextZh && (
              <div className="mt-3 mb-2 rounded-ctl border border-line bg-surface-sunken px-3 py-2 text-caption text-ink-3">
                {hasAnyLocateZh
                  ? '本篇暂无逐句中文译文，双语态已自动回退显示关键「考点译文」。'
                  : '本篇暂无中文译文，当前仅展示英文原文。'}
              </div>
            )}
            {sections.map((section) => {
            if (section.transcripts.length === 0) return null

            const instructionCount = instructionCounts.get(section.code) ?? 0
            const expanded = revealed.has(section.code) || autoRevealed.has(section.code)
            const collapsed = instructionCount >= 2 && !expanded
            const baseVisible = collapsed
              ? section.transcripts.slice(instructionCount)
              : section.transcripts
            const visible =
              speakerFilter === 'all'
                ? baseVisible
                : baseVisible.filter((line) => {
                    const { speaker } = resolveSpeaker(line.speaker, line.textEn)
                    return speaker?.role === speakerFilter
                  })

            const sectionTone =
              section.code === 'A' ? 'sectionA' : section.code === 'B' ? 'sectionB' : 'sectionC'
            const isSectionCollapsed = collapsedSections.has(section.code)

            return (
              <div key={section.code} className="mb-4 last:mb-0">
                <div className="sticky top-0 z-10 -mx-5 flex items-center gap-2.5 border-b border-line bg-surface px-5 py-2.5">
                  <button
                    type="button"
                    aria-expanded={!isSectionCollapsed}
                    onClick={() =>
                      setCollapsedSections((prev) => {
                        const next = new Set(prev)
                        if (next.has(section.code)) next.delete(section.code)
                        else next.add(section.code)
                        return next
                      })
                    }
                    className="group flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <ChevronRightIcon
                      size="sm"
                      className={cn(
                        'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
                        !isSectionCollapsed && 'rotate-90'
                      )}
                    />
                    <Badge tone={sectionTone} className="font-mono">
                      {SECTION_INDEX[section.code]} · SECTION {section.code}
                    </Badge>
                    <h3 className="truncate text-body font-medium text-ink group-hover:text-accent">
                      {section.title}
                    </h3>
                  </button>
                  <div className="ml-auto flex shrink-0 items-center gap-2.5">
                    <span className="font-mono text-caption text-ink-3 tnum">
                      {section.transcripts.length} 句
                    </span>
                    {paperId && (
                      <Button
                        variant={activeAiSection === section.code ? 'primary' : 'subtle'}
                        size="sm"
                        aria-expanded={activeAiSection === section.code}
                        leftIcon={<SparklesIcon size="xs" />}
                        onClick={() => {
                          const nextSection = activeAiSection === section.code ? null : section.code
                          setActiveAiSection(nextSection)
                          if (nextSection) {
                            setCollapsedSections((prev) => {
                              if (!prev.has(section.code)) return prev
                              const next = new Set(prev)
                              next.delete(section.code)
                              return next
                            })
                          }
                        }}
                      >
                        {activeAiSection === section.code ? '收起精讲' : 'AI 精讲'}
                      </Button>
                    )}
                  </div>
                </div>

                <Collapsible open={!isSectionCollapsed}>
                  <div>
                    {activeAiSection === section.code && paperId && (
                  <div className="my-3">
                    <AiTranscriptAnalysis
                      paperId={paperId}
                      section={section.code}
                      onClose={() => setActiveAiSection(null)}
                      onOpenSettings={onOpenSettings}
                    />
                  </div>
                )}

                {collapsed && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-expanded={false}
                    leftIcon={<ChevronDownIcon size="xs" />}
                    onClick={() => setRevealed((prev) => new Set(prev).add(section.code))}
                    className="mt-2 w-full justify-start text-ink-3"
                  >
                    展开考试说明（{instructionCount} 句）
                  </Button>
                )}

                {dictationMode ? (
                  <div className="mt-2 space-y-2">
                    {visible.map((line) => {
                      const isActive = line.id === activeId || line.id === focusedDictationId
                      const isFocused = line.id === focusedDictationId
                      const result = dictationResults[line.id] ?? null
                      const inputText = dictationInputs[line.id] ?? ''
                      const rowHandlers = dictationRowHandlers.get(line.id)

                      return (
                        <div key={line.id} data-line-id={line.id}>
                          <DictationRow
                            line={line}
                            isActive={isActive}
                            isFocused={isFocused}
                            inputText={inputText}
                            result={result}
                            onInputChange={
                              rowHandlers?.onInputChange ??
                              ((val) =>
                                setDictationInputs((prev) => ({ ...prev, [line.id]: val })))
                            }
                            onSubmit={
                              rowHandlers?.onSubmit ??
                              ((val) => handleSubmitDictation(line, val))
                            }
                            onReplay={rowHandlers?.onReplay ?? (() => handleReplayDictation(line))}
                            onSelect={rowHandlers?.onSelect ?? (() => handleSelectDictation(line))}
                          />
                        </div>
                      )
                    })}

                    {visible.length > 0 &&
                      visible.every((l) => dictationResults[l.id] !== undefined) &&
                      !dismissedSummaries.has(section.code) && (
                        <DictationSectionSummary
                          sectionCode={section.code}
                          sectionTitle={section.title}
                          totalSentences={visible.length}
                          passedCount={visible.filter((l) => dictationResults[l.id]?.passed).length}
                          failedLines={visible
                            .filter((l) => dictationResults[l.id] && !dictationResults[l.id].passed)
                            .map((l) => ({
                              line: l,
                              result: dictationResults[l.id]!,
                              inputText: dictationInputs[l.id] ?? ''
                            }))}
                          onJumpToLine={(line) => handleSelectDictation(line)}
                          onClose={() =>
                            setDismissedSummaries((prev) => new Set(prev).add(section.code))
                          }
                        />
                      )}
                  </div>
                ) : visible.length === 0 && speakerFilter !== 'all' ? (
                  <p className="mt-3 rounded-ctl border border-line bg-surface-sunken px-3 py-2.5 text-caption text-ink-3">
                    当前角色筛选（{speakerFilter === 'male' ? '仅男声' : '仅女声'}）下暂无匹配句子
                  </p>
                ) : (
                  <ul className="mt-2 max-w-[68ch] space-y-1">
                    {visible.map((line) => {
                      const active = line.id === activeId
                      const interpolated = line.aligned === 0
                      const { speaker, cleanText } = resolveSpeaker(line.speaker, line.textEn)
                      const evidenceBadges = showEvidenceBadges
                        ? evidenceBadgesBySentenceId?.[line.id]
                        : undefined
                      const isBookmarked = Boolean(bookmarkedSentenceIds?.has(line.id))
                      const isShadowing = canShadow && shadowingLineId === line.id
                      const directZh = line.textZh?.trim() || null
                      const locateZh = !directZh
                        ? locateZhBySentenceId?.[line.id]?.trim() || null
                        : null
                      const showZh = effectiveMaskLevel === 'bilingual' && (directZh || locateZh)

                      return (
                        <li key={line.id}>
                          <div
                            data-line-id={line.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => handleSentenceClick(line.startMs)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                e.stopPropagation()
                                onSeek(line.startMs)
                              }
                            }}
                            title={interpolated ? '时间戳为插值，仅供参考' : '点击跳转播放该句'}
                            aria-current={active ? 'true' : undefined}
                            className={cn(
                              'group relative cursor-pointer rounded-r-ctl border-l-2 py-2.5 pr-3.5 pl-3 text-left transition-colors duration-150',
                              active
                                ? 'border-l-accent bg-accent-soft/75'
                                : isBookmarked
                                  ? 'border-l-warn bg-warn-soft/25 hover:bg-warn-soft/40'
                                  : 'border-l-transparent hover:bg-surface-sunken/70'
                            )}
                          >
                            <div className="flex items-start gap-2">
                              <div className="min-w-0 flex-1">
                                {evidenceBadges && evidenceBadges.length > 0 && (
                                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                                    {evidenceBadges.map((b) => (
                                      <button
                                        key={`${line.id}-q-${b.questionId}`}
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          onEvidenceBadgeClick?.(b.questionId)
                                        }}
                                        className="inline-flex items-center rounded-xs border border-accent/45 bg-accent-soft px-1.5 py-0 font-mono text-micro font-semibold text-accent transition-colors hover:bg-accent hover:text-accent-ink"
                                        title={`定位第 ${b.qNo} 题`}
                                      >
                                        Q{String(b.qNo).padStart(2, '0')}
                                      </button>
                                    ))}
                                  </div>
                                )}

                                <p
                                  lang="en"
                                  data-transcript-text={cleanText}
                                  className={cn(
                                    'selectable text-reading leading-[1.68] tracking-[0.005em]',
                                    active
                                      ? 'font-medium text-ink'
                                      : interpolated
                                        ? 'text-ink-3'
                                        : 'text-ink-2'
                                  )}
                                >
                                  <SpeakerBadge speaker={speaker} />
                                  {highlightSignalWords ? (
                                    <span>
                                      {renderTextWithSignalHighlight(cleanText, highlightSignalWords)}
                                    </span>
                                  ) : (
                                    <LookupableText
                                      text={cleanText}
                                      questionId={line.questionId}
                                      disabled={forceHideTranscript || isHidden}
                                      annotations={textAnns.byTargetId[String(line.id)]}
                                      colorLabels={textAnns.colorLabels}
                                      targetMeta={
                                        paperId
                                          ? {
                                              targetType: 'listening_transcript',
                                              targetId: String(line.id),
                                              paperRef: `listening:${paperId}`,
                                              paperTitle: paperTitle ?? null
                                            }
                                          : undefined
                                      }
                                      existingZh={directZh ?? locateZh}
                                      onCreateAnnotation={textAnns.create}
                                      onUpdateAnnotation={textAnns.update}
                                      onDeleteAnnotation={textAnns.remove}
                                      onTranslateText={textAnns.translate}
                                      onOpenSettings={onOpenSettings}
                                    />
                                  )}
                                  {interpolated && (
                                    <span
                                      aria-label="时间戳为插值"
                                      title="时间戳为插值，仅供参考"
                                      className="ml-2 inline-block h-1.5 w-1.5 rounded-pill bg-ink-4 align-middle"
                                    />
                                  )}
                                </p>

                                {showZh && (
                                  <p className="mt-1.5 flex items-baseline gap-1.5 text-fine leading-relaxed text-ink-3">
                                    {!directZh && locateZh && (
                                      <Badge tone="neutral" className="shrink-0 px-1 py-0 text-[10px]">
                                        考点译文
                                      </Badge>
                                    )}
                                    <span>{directZh ?? locateZh}</span>
                                  </p>
                                )}

                                {renderSentenceExtra && renderSentenceExtra(line)}
                              </div>

                              {(canShadow || onToggleBookmark) && (
                                <div className="mt-0.5 flex shrink-0 items-center gap-1">
                                  {canShadow && (
                                    <button
                                      type="button"
                                      aria-label={isShadowing ? '收起跟读' : '单句跟读'}
                                      aria-expanded={isShadowing}
                                      title={isShadowing ? '收起跟读对比条' : '展开单句跟读对比'}
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        setShadowingLineId((prev) =>
                                          prev === line.id ? null : line.id
                                        )
                                      }}
                                      className={cn(
                                        'flex h-7 items-center rounded-sm border px-2 text-micro font-medium transition-opacity',
                                        isShadowing
                                          ? 'border-accent/45 bg-accent-soft text-accent opacity-100'
                                          : 'border-transparent text-ink-3 opacity-0 hover:border-line hover:bg-surface hover:text-ink group-hover:opacity-100 focus-visible:opacity-100'
                                      )}
                                    >
                                      跟读
                                    </button>
                                  )}
                                  {onToggleBookmark && (
                                    <button
                                      type="button"
                                      aria-label={isBookmarked ? '取消难点书签' : '标记为难点句'}
                                      aria-pressed={isBookmarked}
                                      title={isBookmarked ? '取消难点书签 (M)' : '标记为难点句 (M)'}
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        onToggleBookmark(line.id)
                                      }}
                                      className={cn(
                                        'flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border transition-opacity',
                                        isBookmarked
                                          ? 'border-warn/40 bg-warn-soft text-warn opacity-100'
                                          : 'border-transparent text-ink-4 opacity-0 hover:border-line hover:bg-surface hover:text-ink-2 group-hover:opacity-100 focus-visible:opacity-100'
                                      )}
                                    >
                                      <BookmarkIcon size="xs" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                          {isShadowing && (
                            <ShadowingBar
                              line={line}
                              disabled={!canShadow}
                              onSeek={onSeek}
                              onClose={() => setShadowingLineId(null)}
                            />
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
                  </div>
                </Collapsible>
              </div>
            )
          })}
          </>
        )}
      </div>

      {interpolatedCount > 0 && !isHidden && (
        <div className="flex shrink-0 items-center gap-2 border-t border-line px-5 py-2 text-caption text-ink-3">
          <span aria-hidden="true" className="inline-block h-1.5 w-1.5 rounded-pill bg-ink-4" />
          <span className="tnum">{interpolatedCount} 句时间戳为插值，仅供参考</span>
        </div>
      )}

      {lookupTarget && !isHidden && (
        <WordLookupPopover
          key={`${lookupTarget.word}-${Math.round(lookupTarget.anchorRect.left)}-${Math.round(lookupTarget.anchorRect.top)}`}
          word={lookupTarget.word}
          anchorRect={lookupTarget.anchorRect}
          sourceContext={lookupTarget.sourceContext}
          onClose={() =>
            setLookupTarget((curr) => (curr === lookupTarget ? null : curr))
          }
        />
      )}
    </Surface>
  )
}
