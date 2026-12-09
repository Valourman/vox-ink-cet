import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  OptionItem,
  ReadingPassageDetail,
  ReadingQuestionDetail,
  ReadingResultItem,
  ReadingSectionCode
} from '@shared/types/domain'
import { getReadingDifficultyInfo } from '@shared/reading-difficulty'
import { cn } from '../../lib/cn'
import { prefersReducedMotion } from '../../lib/view-transition'
import {
  getEffectiveShortcutLabel,
  hasOpenModal,
  hasOpenPopover,
  isImeComposing,
  isShortcutRecording,
  isTextInputTarget,
  matchesShortcut
} from '../../lib/shortcuts'
import { useSettingsStore } from '../../stores/settings.store'
import { useTextAnnotations } from '../../hooks/useTextAnnotations'
import LookupableText, { isRecentWordLookupInteraction } from '../vocab/LookupableText'
import {
  Badge,
  Button,
  CheckIcon,
  CloseIcon,
  Collapsible,
  FlagIcon,
  IconButton,
  MarkdownView,
  Surface
} from '../ui'
import { ReadingTypographyPopover } from './ReadingTypographyPopover'

export type ReadingSplitRatio = '40/60' | '50/50' | '60/40'

const SPLIT_GRID_CLASS: Record<ReadingSplitRatio, string> = {
  '40/60': '@[920px]/reading:grid-cols-[2fr_3fr]',
  '50/50': '@[920px]/reading:grid-cols-[1fr_1fr]',
  '60/40': '@[920px]/reading:grid-cols-[3fr_2fr]'
}

export type ReadingCollapsedPane = 'none' | 'left' | 'right'

export interface ReadingExamPaneProps {
  paperId?: number
  paperTitle?: string | null
  passages: ReadingPassageDetail[]
  activeSection: ReadingSectionCode
  onChangeSection?: (code: ReadingSectionCode) => void
  answers: Record<number, string | null>
  onSelectAnswer: (questionId: number, label: string | null) => void
  readonly?: boolean
  /** 二刷解析模式：跳过作答直接展示答案、定位段标亮、译文与解析 */
  analysisMode?: boolean
  /** 纯通读模式：隐藏右侧答题栏，左栏文章全宽展示 */
  readingOnly?: boolean
  /** 双栏分屏比例 */
  splitRatio?: ReadingSplitRatio
  /** 折叠单侧面板（'left' 收起左栏文章，'right' 收起右栏题目） */
  collapsedPane?: ReadingCollapsedPane
  /** 严格考试模式（模考专用）：禁用点击查词、禁用词性透视提示、禁用选项差异焦点词高亮 */
  examStrictMode?: boolean
  /** 自主练习模式下是否开启 Section A 词性透视辅助 */
  showPosHints?: boolean
  /** 自主练习模式下是否开启 Section C 选项差异焦点词高亮 */
  highlightOptionFocus?: boolean
  /** 复盘态传入各题批改明细 */
  resultItems?: ReadingResultItem[]
  /** 打标标记状态 */
  flaggedQuestions?: Record<number, boolean>
  onToggleFlag?: (questionId: number) => void
  onAskAiQuestion?: (passage: ReadingPassageDetail, question: ReadingQuestionDetail) => void
  onAskAiLongSentence?: (passage: ReadingPassageDetail, sentence: string) => void
  onAskAiCloze?: (passage: ReadingPassageDetail, question: ReadingQuestionDetail) => void
  onOpenSettings?: () => void
  className?: string
}

const SECTION_LABELS: Record<ReadingSectionCode, string> = {
  A: 'Section A 选词填空 (26–35)',
  B: 'Section B 长篇匹配 (36–45)',
  C1: 'Section C1 仔细阅读 1 (46–50)',
  C2: 'Section C2 仔细阅读 2 (51–55)'
}

const STOP_FOCUS_WORDS = new Set([
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'from', 'as', 'is', 'are',
  'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would',
  'can', 'could', 'may', 'might', 'should', 'must', 'that', 'this', 'these', 'those', 'it', 'its',
  'they', 'them', 'their', 'he', 'she', 'we', 'you', 'and', 'or', 'but', 'not', 'more', 'most',
  'than', 'into', 'about', 'only', 'also', 'such', 'which', 'what', 'when', 'where', 'how', 'why'
])

function computeOptionFocus(options: OptionItem[]): {
  sharedWords: string[]
  focusByLabel: Record<string, string[]>
} {
  const tokenSets = options.map((opt) => {
    const words = opt.content.toLowerCase().match(/[a-z]{3,}/g) ?? []
    return new Set(words.filter((w) => !STOP_FOCUS_WORDS.has(w)))
  })
  const counts = new Map<string, number>()
  for (const s of tokenSets) {
    for (const w of s) {
      counts.set(w, (counts.get(w) ?? 0) + 1)
    }
  }
  const sharedWords = Array.from(counts.entries())
    .filter(([, c]) => c >= 3)
    .map(([w]) => w)
  const sharedSet = new Set(sharedWords)

  const focusByLabel: Record<string, string[]> = {}
  options.forEach((opt, idx) => {
    const set = tokenSets[idx] ?? new Set<string>()
    focusByLabel[opt.label] = Array.from(set).filter((w) => !sharedSet.has(w) && (counts.get(w) ?? 0) === 1)
  })

  return { sharedWords, focusByLabel }
}

const EMPTY_OPTION_FOCUS: {
  sharedWords: string[]
  focusByLabel: Record<string, string[]>
} = {
  sharedWords: [],
  focusByLabel: {}
}

export default function ReadingExamPane({
  paperId,
  paperTitle,
  passages,
  activeSection,
  onChangeSection,
  answers,
  onSelectAnswer,
  readonly = false,
  analysisMode = false,
  readingOnly = false,
  splitRatio = '60/40',
  collapsedPane = 'none',
  examStrictMode = false,
  showPosHints = false,
  highlightOptionFocus = true,
  resultItems,
  flaggedQuestions,
  onToggleFlag,
  onAskAiQuestion,
  onAskAiLongSentence,
  onAskAiCloze,
  onOpenSettings,
  className
}: ReadingExamPaneProps): React.JSX.Element {
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const currentPassage =
    passages.find((p) => p.sectionCode === activeSection) ?? passages[0] ?? null
  const currentPassageId = currentPassage?.id ?? null
  const effectivePaperRef =
    paperId != null
      ? `reading:${paperId}`
      : currentPassageId != null
        ? `reading:passage:${currentPassageId}`
        : null
  const effectivePaperTitle = paperTitle ?? currentPassage?.title ?? null
  const textAnns = useTextAnnotations(effectivePaperRef, 'reading_paragraph', examStrictMode)

  const [activeBlankQNo, setActiveBlankQNo] = useState<number>(26)
  const [focusedQuestionId, setFocusedQuestionId] = useState<number | null>(null)
  const [selectedSnippet, setSelectedSnippet] = useState<string>('')
  const [highlightedPara, setHighlightedPara] = useState<string | null>(null)
  const [expandedExplanations, setExpandedExplanations] = useState<Record<number, boolean>>({})
  const [showPassageZh, setShowPassageZh] = useState(true)
  const [paraHighlights, setParaHighlights] = useState<Record<string, boolean>>({})
  const leftPaneRef = useRef<HTMLDivElement | null>(null)
  const rightPaneRef = useRef<HTMLDivElement | null>(null)
  const sectionTabRefs = useRef<Partial<Record<ReadingSectionCode, HTMLButtonElement | null>>>({})
  const highlightTimerRef = useRef<number | null>(null)

  useEffect(() => {
    setSelectedSnippet('')
    setHighlightedPara(null)
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current)
      highlightTimerRef.current = null
    }
    if (leftPaneRef.current) leftPaneRef.current.scrollTop = 0
    if (rightPaneRef.current) rightPaneRef.current.scrollTop = 0
    if (currentPassage?.passageType === 'banked_cloze' && currentPassage.questions[0]) {
      setActiveBlankQNo(currentPassage.questions[0].qNo)
    }
  }, [activeSection, currentPassageId, currentPassage])

  useEffect(() => {
    if (currentPassage?.passageType !== 'banked_cloze') return
    const target = leftPaneRef.current?.querySelector<HTMLElement>(
      `[data-blank-qno="${activeBlankQNo}"]`
    )
    target?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'center'
    })
  }, [activeBlankQNo, currentPassageId, currentPassage?.passageType])

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current)
        highlightTimerRef.current = null
      }
    }
  }, [])

  const currentQuestions = useMemo(() => currentPassage?.questions ?? [], [currentPassage])
  const effectiveFocusedQId =
    focusedQuestionId && currentQuestions.some((q) => q.id === focusedQuestionId)
      ? focusedQuestionId
      : (currentQuestions[0]?.id ?? null)

  // 阅读双栏键盘流：切题快捷键与 Section C A-D 直接选答
  useEffect(() => {
    if (readonly || currentQuestions.length === 0 || !currentPassage) return

    const onKeyDown = (event: KeyboardEvent): void => {
      if (isImeComposing(event) || isShortcutRecording() || hasOpenModal() || hasOpenPopover()) return
      if (isTextInputTarget(event.target)) return

      const custom = useSettingsStore.getState().customShortcuts
      const isNext = matchesShortcut(event, 'reading.nextQuestion', custom)
      const isPrev = matchesShortcut(event, 'reading.prevQuestion', custom)

      if (isNext || isPrev) {
        const delta = isNext ? 1 : -1
        if (currentPassage.passageType === 'banked_cloze') {
          const idx = currentQuestions.findIndex((q) => q.qNo === activeBlankQNo)
          const base = idx >= 0 ? idx : 0
          const nextIdx = Math.max(0, Math.min(currentQuestions.length - 1, base + delta))
          const nextQ = currentQuestions[nextIdx]
          if (nextQ) {
            event.preventDefault()
            setActiveBlankQNo(nextQ.qNo)
          }
          return
        }

        const idx = currentQuestions.findIndex((q) => q.id === effectiveFocusedQId)
        const base = idx >= 0 ? idx : 0
        const nextIdx = Math.max(0, Math.min(currentQuestions.length - 1, base + delta))
        const nextQ = currentQuestions[nextIdx]
        if (nextQ) {
          event.preventDefault()
          setFocusedQuestionId(nextQ.id)
          document
            .querySelector<HTMLElement>(`[data-reading-q-id="${nextQ.id}"]`)
            ?.scrollIntoView({
              behavior: prefersReducedMotion() ? 'auto' : 'smooth',
              block: 'nearest'
            })
        }
        return
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return

      const upper = event.key.toUpperCase()
      if (
        currentPassage.passageType === 'careful' &&
        (upper === 'A' || upper === 'B' || upper === 'C' || upper === 'D')
      ) {
        const target =
          currentQuestions.find((q) => q.id === effectiveFocusedQId) ?? currentQuestions[0]
        if (!target) return
        if ((target.options ?? []).some((o) => o.label.toUpperCase() === upper)) {
          event.preventDefault()
          onSelectAnswer(target.id, answers[target.id] === upper ? null : upper)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    readonly,
    currentPassage,
    currentQuestions,
    activeBlankQNo,
    effectiveFocusedQId,
    answers,
    onSelectAnswer
  ])

  const resultMap = useMemo(() => {
    const m = new Map<number, ReadingResultItem>()
    for (const r of resultItems ?? []) m.set(r.questionId, r)
    return m
  }, [resultItems])

  const locateQsByPara = useMemo(() => {
    const m = new Map<string, number[]>()
    if (!currentPassage || !resultItems) return m
    const qMap = new Map<number, number>()
    for (const q of currentPassage.questions) qMap.set(q.id, q.qNo)
    for (const r of resultItems) {
      const qNo = qMap.get(r.questionId)
      if (!qNo || !r.locatePara) continue
      const key = r.locatePara.trim()
      const list = m.get(key) ?? []
      list.push(qNo)
      m.set(key, list)
    }
    return m
  }, [currentPassage, resultItems])

  const toggleExplanation = (qId: number): void => {
    setExpandedExplanations((prev) => {
      const current = analysisMode ? prev[qId] !== false : Boolean(prev[qId])
      return { ...prev, [qId]: !current }
    })
  }

  // Section A 题号 <-> 题目映射 & 已选词反查
  const blankQByNo = useMemo(() => {
    const m = new Map<number, ReadingQuestionDetail>()
    if (currentPassage?.passageType === 'banked_cloze') {
      for (const q of currentPassage.questions) m.set(q.qNo, q)
    }
    return m
  }, [currentPassage])

  const wordByLabel = useMemo(() => {
    const m = new Map<string, string>()
    for (const w of currentPassage?.wordBank ?? []) m.set(w.label, w.word)
    return m
  }, [currentPassage])

  const usedBankLabels = useMemo(() => {
    const m = new Map<string, number[]>()
    if (currentPassage?.passageType !== 'banked_cloze') return m
    for (const q of currentPassage.questions) {
      const sel = answers[q.id]
      if (sel) {
        const list = m.get(sel) ?? []
        list.push(q.qNo)
        m.set(sel, list)
      }
    }
    return m
  }, [currentPassage, answers])

  // Section B 段落 -> 已关联题号反查
  const matchedQsByPara = useMemo(() => {
    const m = new Map<string, number[]>()
    if (currentPassage?.passageType !== 'matching') return m
    for (const q of currentPassage.questions) {
      const sel = answers[q.id]
      if (sel) {
        const list = m.get(sel) ?? []
        list.push(q.qNo)
        m.set(sel, list)
      }
    }
    return m
  }, [currentPassage, answers])

  const paraLabels = useMemo(() => {
    if (currentPassage?.passageType !== 'matching') return []
    return currentPassage.paragraphs.map((p) => p.label).filter((x): x is string => Boolean(x))
  }, [currentPassage])

  const optionFocusByQuestionId = useMemo(() => {
    const m = new Map<number, { sharedWords: string[]; focusByLabel: Record<string, string[]> }>()
    if (currentPassage?.passageType !== 'careful') return m
    for (const q of currentPassage.questions) {
      m.set(q.id, computeOptionFocus(q.options ?? []))
    }
    return m
  }, [currentPassage])

  const scrollToPara = (paraLabel: string): void => {
    setHighlightedPara(paraLabel)
    const target = leftPaneRef.current?.querySelector<HTMLElement>(
      `[data-para-label="${paraLabel}"]`
    )
    target?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'center'
    })
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current)
    }
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null
      setHighlightedPara((curr) => (curr === paraLabel ? null : curr))
    }, 2200)
  }

  const handleLeftMouseUp = (): void => {
    if (examStrictMode || !onAskAiLongSentence) return
    const sel = window.getSelection()?.toString().trim() ?? ''
    if (sel.length >= 18 && sel.length <= 800 && /\s+/.test(sel)) {
      setSelectedSnippet(sel)
    }
  }

  if (!currentPassage) {
    return (
      <Surface elevation="flat" padding="md" className="text-center text-fine text-ink-3">
        暂无阅读篇章数据
      </Surface>
    )
  }

  const renderSectionA = (): React.JSX.Element => {
    const activeQ = blankQByNo.get(activeBlankQNo) ?? currentPassage.questions[0]

    const hasAnyParaZh = currentPassage.paragraphs.some((p) => Boolean(p.textZh?.trim()))

    const hideLeft = !readingOnly && collapsedPane === 'left'
    const hideRight = readingOnly || collapsedPane === 'right'
    const singlePane = hideLeft || hideRight

    return (
      <div
        className={cn(
          'grid min-h-0 flex-1 grid-cols-1 gap-4',
          !singlePane && SPLIT_GRID_CLASS[splitRatio]
        )}
      >
        {/* 左栏：带交互填空槽的文章 */}
        <div
          ref={leftPaneRef}
          onMouseUp={handleLeftMouseUp}
          className={cn(
            'min-h-0 @[920px]/reading:h-full @[920px]/reading:overflow-y-auto @[920px]/reading:pr-1',
            hideLeft && 'hidden',
            hideRight && 'mx-auto w-full max-w-4xl'
          )}
        >
        <Surface
          elevation="raised"
          padding="md"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
            <Badge tone="sectionA">{SECTION_LABELS.A}</Badge>
            <div className="flex flex-wrap items-center gap-2">
              {analysisMode && hasAnyParaZh && (
                <Button
                  size="xs"
                  variant={showPassageZh ? 'primary' : 'outline'}
                  aria-pressed={showPassageZh}
                  onClick={() => setShowPassageZh((v) => !v)}
                >
                  译文 {showPassageZh ? '开' : '关'}
                </Button>
              )}
              <span className="text-caption text-ink-3">
                {readingOnly
                  ? '纯通读模式 · 支持划词查词与 AI 长难句拆解'
                  : readonly
                    ? '点击空格可查看该题词性解析与标准答案'
                    : '点击文中空格编号，再从右侧词池选词填入'}
              </span>
            </div>
          </div>

          <div className="space-y-4 font-serif text-reading leading-[1.85] text-ink">
            {currentPassage.paragraphs.map((para, pIdx) => {
              const parts = para.textEn.split(/(\{\{\d{2}\}\})/g)
              return (
                <div key={pIdx} className="space-y-1.5">
                  <p>
                  {parts.map((part, i) => {
                    const m = /^\{\{(\d{2})\}\}$/.exec(part)
                    if (!m) {
                      const targetId = `${currentPassage.id}:${pIdx}:${i}`
                      return (
                        <LookupableText
                          key={i}
                          text={part}
                          disabled={examStrictMode}
                          clickLookup={!examStrictMode}
                          annotations={textAnns.byTargetId[targetId]}
                          colorLabels={textAnns.colorLabels}
                          targetMeta={
                            effectivePaperRef
                              ? {
                                  targetType: 'reading_paragraph',
                                  targetId,
                                  paperRef: effectivePaperRef,
                                  paperTitle: effectivePaperTitle
                                }
                              : undefined
                          }
                          onCreateAnnotation={textAnns.create}
                          onUpdateAnnotation={textAnns.update}
                          onDeleteAnnotation={textAnns.remove}
                          onTranslateText={textAnns.translate}
                          onOpenSettings={onOpenSettings}
                        />
                      )
                    }
                    const qNo = Number(m[1])
                    const q = blankQByNo.get(qNo)
                    const selectedLbl = q ? answers[q.id] ?? null : null
                    const selectedWord = selectedLbl ? wordByLabel.get(selectedLbl) : null
                    const res = q ? resultMap.get(q.id) : undefined
                    const isActive = activeQ?.qNo === qNo
                    const showDirectAnswer = analysisMode && res && !selectedLbl
                    const answerWord = res ? wordByLabel.get(res.answerLabel) : null

                    return (
                      <button
                        key={i}
                        type="button"
                        data-blank-qno={qNo}
                        aria-current={isActive ? 'true' : undefined}
                        onClick={() => setActiveBlankQNo(qNo)}
                        className={cn(
                          'mx-1 inline-flex items-center gap-1 rounded-ctl border px-2 py-0.5 font-mono text-fine align-baseline transition-colors',
                          res
                            ? showDirectAnswer || res.isCorrect
                              ? 'border-ok bg-ok-soft text-ok'
                              : 'border-bad bg-bad-soft text-bad'
                            : isActive
                              ? 'border-accent bg-accent-soft font-semibold text-accent ring-1 ring-accent/40'
                              : selectedWord
                                ? 'border-line-strong bg-surface-sunken font-medium text-ink'
                                : 'border-dashed border-line-strong bg-canvas text-ink-3 hover:border-accent'
                        )}
                      >
                        <span className="text-micro opacity-75">{qNo}</span>
                        <span>
                          {showDirectAnswer
                            ? `${res.answerLabel}) ${answerWord ?? ''}`
                            : selectedWord
                              ? `${selectedLbl}) ${selectedWord}`
                              : '______'}
                        </span>
                        {res && !showDirectAnswer && !res.isCorrect && (
                          <span className="ml-1 text-caption font-semibold text-ok">
                            → {res.answerLabel}) {answerWord}
                          </span>
                        )}
                      </button>
                    )
                  })}
                  </p>
                  {analysisMode && showPassageZh && para.textZh && (
                    <p className="font-sans text-fine leading-relaxed text-ink-3">{para.textZh}</p>
                  )}
                </div>
              )
            })}
          </div>
        </Surface>
        </div>

        {/* 右栏：15 选 10 词池 + 当前题槽位控制 */}
        {!hideRight && (
        <div
          ref={rightPaneRef}
          className={cn(
            'min-h-0 space-y-3 @[920px]/reading:h-full @[920px]/reading:overflow-y-auto @[920px]/reading:pr-1',
            hideLeft && 'mx-auto w-full max-w-4xl'
          )}
        >
          <Surface elevation="raised" padding="md" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-body font-semibold text-ink">
                第 {activeQ?.qNo ?? activeBlankQNo} 空备选词池 (A–O)
              </span>
              {activeQ && !readonly && answers[activeQ.id] && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => onSelectAnswer(activeQ.id, null)}
                >
                  清空当前空
                </Button>
              )}
            </div>

            {/* 26–35 快速题号条 */}
            <div className="flex flex-wrap gap-1">
              {currentPassage.questions.map((q) => {
                const sel = answers[q.id]
                const res = resultMap.get(q.id)
                const isCur = activeQ?.id === q.id
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setActiveBlankQNo(q.qNo)}
                    className={cn(
                      'tnum min-h-7 min-w-8 rounded-sm border px-2 font-mono text-caption transition-colors',
                      res
                        ? res.isCorrect
                          ? 'border-ok bg-ok-soft text-ok'
                          : 'border-bad bg-bad-soft text-bad'
                        : isCur
                          ? 'border-accent bg-accent text-accent-ink font-semibold'
                          : sel
                            ? 'border-accent/40 bg-accent-soft text-accent'
                            : 'border-line bg-surface-sunken text-ink-3 hover:text-ink'
                    )}
                  >
                    {q.qNo}
                  </button>
                )
              })}
            </div>

            {/* A–O 15 个词卡 */}
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 @[920px]/reading:grid-cols-1 @[1080px]/reading:grid-cols-2">
              {(currentPassage.wordBank ?? []).map((item) => {
                const usedBy = usedBankLabels.get(item.label) ?? []
                const isUsedByActive = activeQ ? answers[activeQ.id] === item.label : false
                const isUsedElsewhere = usedBy.length > 0 && !isUsedByActive

                return (
                  <button
                    key={item.label}
                    type="button"
                    disabled={readonly}
                    onClick={() => {
                      if (!activeQ || readonly) return
                      onSelectAnswer(activeQ.id, isUsedByActive ? null : item.label)
                      if (!isUsedByActive) {
                        const nextQ = currentPassage.questions.find(
                          (q) => q.qNo > activeQ.qNo && !answers[q.id]
                        )
                        if (nextQ) setActiveBlankQNo(nextQ.qNo)
                      }
                    }}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-ctl border px-2.5 py-2 text-left transition-colors',
                      isUsedByActive
                        ? 'border-accent bg-accent-soft text-accent'
                        : isUsedElsewhere
                          ? 'border-line bg-surface-sunken/50 opacity-55 hover:opacity-90'
                          : 'border-line bg-surface hover:border-accent/50 hover:bg-surface-sunken/60'
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-fine font-bold text-ink-3">
                          {item.label})
                        </span>
                        <span
                          lang="en"
                          className="font-serif text-reading-option font-medium leading-snug break-words text-ink"
                        >
                          {item.word}
                        </span>
                        {showPosHints && !examStrictMode && item.posHint && (
                          <Badge tone="neutral" className="px-1 py-0 text-micro">
                            {item.posHint}
                          </Badge>
                        )}
                      </div>
                      {showPosHints && !examStrictMode && item.meaningHint && (
                        <p className="mt-0.5 truncate text-caption text-ink-3">{item.meaningHint}</p>
                      )}
                    </div>
                    {usedBy.length > 0 && (
                      <Badge tone={isUsedByActive ? 'brand' : 'neutral'} className="tnum shrink-0 text-micro">
                        #{usedBy.join(',')}
                      </Badge>
                    )}
                  </button>
                )
              })}
            </div>
          </Surface>

          {/* 复盘态：当前激活空格解析与 AI 选词填空语法诊断 */}
          {readonly && activeQ && (
            <Surface elevation="raised" padding="md" className="space-y-2.5">
              {(() => {
                const res = resultMap.get(activeQ.id)
                return (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-fine font-semibold text-ink">
                        第 {activeQ.qNo} 空答案：{res ? `${res.answerLabel}) ${wordByLabel.get(res.answerLabel) ?? ''}` : '暂无本地答案'}
                      </span>
                      {onAskAiCloze && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => onAskAiCloze(currentPassage, activeQ)}
                        >
                          AI 语法槽位解析
                        </Button>
                      )}
                    </div>
                    {res?.explanation ? (
                      <div className="text-fine">
                        <MarkdownView text={res.explanation} />
                      </div>
                    ) : (
                      <p className="text-caption text-ink-3">
                        本题暂无本地精析，可点击上方「AI 语法槽位解析」获取逐词对比解析。
                      </p>
                    )}
                  </>
                )
              })()}
            </Surface>
          )}
        </div>
        )}
      </div>
    )
  }

  const renderSectionB = (): React.JSX.Element => {
    const hasAnyParaZh = currentPassage.paragraphs.some((p) => Boolean(p.textZh?.trim()))
    const hideLeft = !readingOnly && collapsedPane === 'left'
    const hideRight = readingOnly || collapsedPane === 'right'
    const singlePane = hideLeft || hideRight

    return (
      <div
        className={cn(
          'grid min-h-0 flex-1 grid-cols-1 gap-4',
          !singlePane && SPLIT_GRID_CLASS[splitRatio]
        )}
      >
        {/* 左栏：[A]–[P] 段落卡片 */}
        <div
          ref={leftPaneRef}
          onMouseUp={handleLeftMouseUp}
          className={cn(
            'min-h-0 space-y-3 @[920px]/reading:h-full @[920px]/reading:overflow-y-auto @[920px]/reading:pr-1',
            hideLeft && 'hidden',
            hideRight && 'mx-auto w-full max-w-4xl'
          )}
        >
          <Surface elevation="raised" padding="sm" className="px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="sectionB">{SECTION_LABELS.B}</Badge>
                {currentPassage.title && (
                  <h2 className="font-serif text-body font-semibold text-ink">
                    {currentPassage.title}
                  </h2>
                )}
              </div>
              {analysisMode && hasAnyParaZh && (
                <Button
                  size="xs"
                  variant={showPassageZh ? 'primary' : 'outline'}
                  aria-pressed={showPassageZh}
                  onClick={() => setShowPassageZh((v) => !v)}
                >
                  译文 {showPassageZh ? '开' : '关'}
                </Button>
              )}
            </div>
          </Surface>

          {currentPassage.paragraphs.map((para, pIdx) => {
            const lbl = para.label ?? '?'
            const paraTargetId = `${currentPassage.id}:${para.label ?? pIdx}`
            const matchedNos = matchedQsByPara.get(lbl) ?? []
            const locatedNos = analysisMode ? (locateQsByPara.get(lbl) ?? []) : []
            const isTargetHighlight = highlightedPara === lbl
            const isMarked = !!paraHighlights[lbl]

            return (
              <div key={lbl} data-para-label={lbl}>
                <Surface
                  elevation="raised"
                  padding="md"
                  className={cn(
                    'space-y-2 transition-[border-color,background-color,box-shadow] duration-200',
                    isTargetHighlight && 'border-accent ring-2 ring-accent/40 bg-accent-soft/20',
                    !isTargetHighlight && locatedNos.length > 0 && 'border-ok/45 bg-ok-soft/15',
                    isMarked && !isTargetHighlight && 'border-warn/60 bg-warn-soft/15'
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={matchedNos.length > 0 || locatedNos.length > 0 ? 'brand' : 'neutral'}>
                        段落 {lbl}
                      </Badge>
                      {matchedNos.map((qNo) => (
                        <Badge key={qNo} tone="ok" className="tnum">
                          已配 #{qNo}
                        </Badge>
                      ))}
                      {locatedNos.map((qNo) => (
                        <Badge key={`loc-${qNo}`} tone="ok" className="tnum">
                          定位 Q{qNo}
                        </Badge>
                      ))}
                    </div>
                    {!examStrictMode && (
                      <Button
                        size="xs"
                        variant={isMarked ? 'subtle' : 'ghost'}
                        aria-pressed={isMarked}
                        onClick={() =>
                          setParaHighlights((prev) => ({ ...prev, [lbl]: !prev[lbl] }))
                        }
                        className={cn(isMarked && 'text-warn')}
                      >
                        {isMarked ? '取消标记' : '标记重点'}
                      </Button>
                    )}
                  </div>

                  <p className="font-serif text-reading leading-[1.78] text-ink">
                    <LookupableText
                      text={para.textEn}
                      disabled={examStrictMode}
                      clickLookup={!examStrictMode}
                      annotations={textAnns.byTargetId[paraTargetId]}
                      colorLabels={textAnns.colorLabels}
                      targetMeta={
                        effectivePaperRef
                          ? {
                              targetType: 'reading_paragraph',
                              targetId: paraTargetId,
                              paperRef: effectivePaperRef,
                              paperTitle: effectivePaperTitle
                            }
                          : undefined
                      }
                      existingZh={para.textZh?.trim() || null}
                      onCreateAnnotation={textAnns.create}
                      onUpdateAnnotation={textAnns.update}
                      onDeleteAnnotation={textAnns.remove}
                      onTranslateText={textAnns.translate}
                      onOpenSettings={onOpenSettings}
                    />
                  </p>
                  {analysisMode && showPassageZh && para.textZh && (
                    <p className="font-sans text-fine leading-relaxed text-ink-3">{para.textZh}</p>
                  )}
                </Surface>
              </div>
            )
          })}
        </div>

        {/* 右栏：36–45 待匹配陈述句 */}
        {!hideRight && (
        <div
          ref={rightPaneRef}
          className={cn(
            'min-h-0 space-y-3 @[920px]/reading:h-full @[920px]/reading:overflow-y-auto @[920px]/reading:pr-1',
            hideLeft && 'mx-auto w-full max-w-4xl'
          )}
        >
          {currentPassage.questions.map((q) => {
            const sel = answers[q.id] ?? null
            const res = resultMap.get(q.id)
            const isFlagged = !!flaggedQuestions?.[q.id]
            const isExpOpen = analysisMode
              ? expandedExplanations[q.id] !== false
              : !!expandedExplanations[q.id]
            const isFocused = !readonly && q.id === effectiveFocusedQId
            const showDirectAnswer = analysisMode && res && sel === null

            return (
              <div
                key={q.id}
                data-reading-q-id={q.id}
                onClick={() => setFocusedQuestionId(q.id)}
                onFocus={() => setFocusedQuestionId(q.id)}
              >
                <Surface
                  elevation="raised"
                  padding="md"
                  className={cn('space-y-2.5', isFocused && 'ring-1 ring-accent/40')}
                >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="tnum font-mono text-fine font-bold text-accent">
                      Q{q.qNo}
                    </span>
                    {res && (
                      <Badge tone={showDirectAnswer || res.isCorrect ? 'ok' : 'bad'}>
                        {showDirectAnswer
                          ? `正解 ${res.answerLabel} 段`
                          : res.isCorrect
                            ? '正确'
                            : `错 · 正解 ${res.answerLabel} 段`}
                      </Badge>
                    )}
                  </div>
                <div className="flex items-center gap-1">
                  {res?.locatePara && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => scrollToPara(res.locatePara!)}
                    >
                      定位 {res.locatePara} 段
                    </Button>
                  )}
                  {onToggleFlag && !readonly && (
                    <IconButton
                      label={`标记第 ${q.qNo} 题`}
                      active={isFlagged}
                      size="sm"
                      onClick={() => onToggleFlag(q.id)}
                      className={cn(isFlagged && 'text-warn')}
                    >
                      <FlagIcon size="xs" filled={isFlagged} />
                    </IconButton>
                  )}
                </div>
              </div>

              <p className="font-serif text-reading-stem leading-[1.68] text-ink">
                <LookupableText
                  text={q.stem}
                  questionId={q.id}
                  disabled={examStrictMode}
                  clickLookup={!examStrictMode}
                />
              </p>

              {/* 段落字母选择网格 */}
              <div className="flex flex-wrap gap-1 pt-1">
                {paraLabels.map((lbl) => {
                  const isPicked = sel === lbl
                  const isAnswer = res?.answerLabel === lbl
                  return (
                    <button
                      key={lbl}
                      type="button"
                      disabled={readonly}
                      onClick={() => onSelectAnswer(q.id, isPicked ? null : lbl)}
                      className={cn(
                        'min-h-8 min-w-8 rounded-sm border px-2 font-mono text-reading-option leading-none font-semibold transition-colors',
                        res
                          ? isAnswer
                            ? 'border-ok bg-ok text-ok-ink'
                            : isPicked
                              ? 'border-bad bg-bad text-bad-ink'
                              : 'border-line bg-surface-sunken text-ink-3'
                          : isPicked
                            ? 'border-accent bg-accent text-accent-ink'
                            : 'border-line bg-surface-sunken text-ink-2 hover:border-accent'
                      )}
                    >
                      {lbl}
                    </button>
                  )
                })}
              </div>

                {readonly && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
                    {res?.explanation && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => toggleExplanation(q.id)}
                      >
                        {isExpOpen ? '收起解析' : '查看同义替换解析'}
                      </Button>
                    )}
                    {onAskAiQuestion && (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => onAskAiQuestion(currentPassage, q)}
                      >
                        AI 深度定位分析
                      </Button>
                    )}
                  </div>
                )}

                {readonly && res?.explanation && (
                  <Collapsible open={isExpOpen} unmountOnClose>
                    <div className="rounded-ctl border border-line bg-surface-sunken/50 p-3 text-fine">
                      <MarkdownView text={res.explanation} />
                    </div>
                  </Collapsible>
                )}
                </Surface>
              </div>
            )
          })}
        </div>
        )}
      </div>
    )
  }

  const renderSectionC = (): React.JSX.Element => {
    const difficultyInfo = !examStrictMode
      ? getReadingDifficultyInfo(currentPassage.difficulty)
      : null
    const difficultyMeta = !examStrictMode ? currentPassage.difficultyMeta : null
    const hasAnyParaZh = currentPassage.paragraphs.some((p) => Boolean(p.textZh?.trim()))
    const hideLeft = !readingOnly && collapsedPane === 'left'
    const hideRight = readingOnly || collapsedPane === 'right'
    const singlePane = hideLeft || hideRight

    return (
      <div
        className={cn(
          'grid min-h-0 flex-1 grid-cols-1 gap-4',
          !singlePane && SPLIT_GRID_CLASS[splitRatio]
        )}
      >
        {/* 左栏：文章正文 */}
        <div
          ref={leftPaneRef}
          onMouseUp={handleLeftMouseUp}
          className={cn(
            'min-h-0 @[920px]/reading:h-full @[920px]/reading:overflow-y-auto @[920px]/reading:pr-1',
            hideLeft && 'hidden',
            hideRight && 'mx-auto w-full max-w-4xl'
          )}
        >
        <Surface
          elevation="raised"
          padding="md"
          className="space-y-4"
        >
          <div className="space-y-2 border-b border-line pb-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="brand">{SECTION_LABELS[currentPassage.sectionCode]}</Badge>
                {difficultyInfo && (
                  <Badge tone={difficultyInfo.tone} className="tnum">
                    难度 · {difficultyInfo.label}
                    {currentPassage.difficultyScore != null
                      ? ` (${currentPassage.difficultyScore})`
                      : ''}
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {analysisMode && hasAnyParaZh && (
                  <Button
                    size="xs"
                    variant={showPassageZh ? 'primary' : 'outline'}
                    aria-pressed={showPassageZh}
                    onClick={() => setShowPassageZh((v) => !v)}
                  >
                    译文 {showPassageZh ? '开' : '关'}
                  </Button>
                )}
                {!examStrictMode && selectedSnippet && onAskAiLongSentence && (
                  <Button
                    size="xs"
                    variant="primary"
                    onClick={() => onAskAiLongSentence(currentPassage, selectedSnippet)}
                  >
                    AI 拆解选中长难句
                  </Button>
                )}
              </div>
            </div>
            {difficultyMeta && (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-caption text-ink-3">
                <span className="tnum font-mono">
                  {difficultyMeta.wordCount} 词 · 均句长 {difficultyMeta.avgSentenceLen} 词 ·
                  高阶词 {Math.round(difficultyMeta.advancedVocabRatio * 100)}% · 推理{' '}
                  {difficultyMeta.inferQuestionCount} 题
                </span>
                {difficultyMeta.tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    {difficultyMeta.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-xs border border-line bg-surface-sunken px-1.5 py-0.5 text-micro text-ink-3"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

        <div className="space-y-4 font-serif text-reading leading-[1.82] text-ink">
          {currentPassage.paragraphs.map((para, idx) => {
            const pLabel = para.label ?? `P${idx + 1}`
            const locatedNos = analysisMode ? (locateQsByPara.get(pLabel) ?? []) : []
            return (
              <div
                key={idx}
                data-para-label={pLabel}
                className={cn(
                  'space-y-1.5 rounded-ctl transition-colors',
                  highlightedPara === pLabel && 'bg-accent-soft/45 p-2',
                  highlightedPara !== pLabel &&
                    locatedNos.length > 0 &&
                    'border-l-2 border-ok/60 bg-ok-soft/15 pl-3 py-1'
                )}
              >
                {locatedNos.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    {locatedNos.map((qNo) => (
                      <Badge key={qNo} tone="ok" className="tnum text-micro">
                        定位 Q{qNo}
                      </Badge>
                    ))}
                  </div>
                )}
                <p>
                  {para.label && (
                    <span className="mr-2 font-mono text-caption font-semibold text-ink-3">
                      [{para.label}]
                    </span>
                  )}
                  <LookupableText
                    text={para.textEn}
                    disabled={examStrictMode}
                    clickLookup={!examStrictMode}
                    annotations={textAnns.byTargetId[`${currentPassage.id}:${idx}`]}
                    colorLabels={textAnns.colorLabels}
                    targetMeta={
                      effectivePaperRef
                        ? {
                            targetType: 'reading_paragraph',
                            targetId: `${currentPassage.id}:${idx}`,
                            paperRef: effectivePaperRef,
                            paperTitle: effectivePaperTitle
                          }
                        : undefined
                    }
                    existingZh={para.textZh?.trim() || null}
                    onCreateAnnotation={textAnns.create}
                    onUpdateAnnotation={textAnns.update}
                    onDeleteAnnotation={textAnns.remove}
                    onTranslateText={textAnns.translate}
                    onOpenSettings={onOpenSettings}
                  />
                </p>
                {analysisMode && showPassageZh && para.textZh && (
                  <p className="font-sans text-fine leading-relaxed text-ink-3">{para.textZh}</p>
                )}
              </div>
            )
          })}
        </div>
      </Surface>
      </div>

      {/* 右栏：5 道选择题 */}
      {!hideRight && (
      <div
        ref={rightPaneRef}
        className={cn(
          'min-h-0 space-y-3 @[920px]/reading:h-full @[920px]/reading:overflow-y-auto @[920px]/reading:pr-1',
          hideLeft && 'mx-auto w-full max-w-4xl'
        )}
      >
        {currentPassage.questions.map((q) => {
          const sel = answers[q.id] ?? null
          const res = resultMap.get(q.id)
          const opts = q.options ?? []
          const focus = optionFocusByQuestionId.get(q.id) ?? EMPTY_OPTION_FOCUS
          const isFlagged = !!flaggedQuestions?.[q.id]
          const isExpOpen = analysisMode
            ? expandedExplanations[q.id] !== false
            : !!expandedExplanations[q.id]
          const showDirectAnswer = analysisMode && res && sel === null

          const isFocused = !readonly && q.id === effectiveFocusedQId
          return (
            <div
              key={q.id}
              data-reading-q-id={q.id}
              onClick={() => setFocusedQuestionId(q.id)}
              onFocus={() => setFocusedQuestionId(q.id)}
            >
              <Surface
                elevation="raised"
                padding="md"
                className={cn('space-y-3', isFocused && 'ring-1 ring-accent/40')}
              >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="tnum font-mono text-fine font-bold text-accent">
                    Q{q.qNo}
                  </span>
                  {res && (
                    <Badge tone={showDirectAnswer || res.isCorrect ? 'ok' : 'bad'}>
                      {showDirectAnswer
                        ? `正解 ${res.answerLabel}`
                        : res.isCorrect
                          ? '正确'
                          : `错 · 正解 ${res.answerLabel}`}
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {res?.locatePara && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => scrollToPara(res.locatePara!)}
                    >
                      定位 {res.locatePara}
                    </Button>
                  )}
                  {onToggleFlag && !readonly && (
                    <IconButton
                      label={`标记第 ${q.qNo} 题`}
                      active={isFlagged}
                      size="sm"
                      onClick={() => onToggleFlag(q.id)}
                      className={cn(isFlagged && 'text-warn')}
                    >
                      <FlagIcon size="xs" filled={isFlagged} />
                    </IconButton>
                  )}
                </div>
              </div>

              <p className="font-serif text-reading-stem font-medium leading-[1.65] text-ink">
                <LookupableText
                  text={q.stem}
                  questionId={q.id}
                  disabled={examStrictMode}
                  clickLookup={!examStrictMode}
                />
              </p>
              {readonly && q.stemZh && <p className="text-fine leading-relaxed text-ink-3">{q.stemZh}</p>}

              <div role="radiogroup" aria-label={`第 ${q.qNo} 题选项`} className="space-y-1.5">
                {opts.map((opt) => {
                  const isPicked = sel === opt.label
                  const isAnswer = res?.answerLabel === opt.label
                  const isWrongPicked = Boolean(res && isPicked && !isAnswer)
                  const handlePickOption = (): void => {
                    if (readonly || isRecentWordLookupInteraction()) return
                    onSelectAnswer(q.id, isPicked ? null : opt.label)
                  }
                  return (
                    <div
                      key={opt.label}
                      role="radio"
                      aria-checked={isPicked}
                      aria-disabled={readonly || undefined}
                      tabIndex={readonly ? -1 : 0}
                      onClick={handlePickOption}
                      onKeyDown={(e) => {
                        if (readonly) return
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          handlePickOption()
                        }
                      }}
                      className={cn(
                        'flex w-full items-start gap-2.5 rounded-ctl border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-focus focus-visible:outline-offset-2',
                        !readonly && 'cursor-pointer',
                        res
                          ? isAnswer
                            ? 'border-ok bg-ok-soft text-ok'
                            : isWrongPicked
                              ? 'border-bad bg-bad-soft text-bad'
                              : 'border-line bg-surface'
                          : isPicked
                            ? 'border-accent bg-accent-soft text-ink ring-1 ring-accent/30'
                            : 'border-line bg-surface-sunken/40 hover:border-accent/50'
                      )}
                    >
                      <span
                        className={cn(
                          'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm font-mono text-fine font-semibold',
                          res
                            ? isAnswer
                              ? 'bg-ok text-ok-ink'
                              : isWrongPicked
                                ? 'bg-bad text-bad-ink'
                                : 'bg-surface-sunken text-ink-2'
                            : isPicked
                              ? 'bg-accent text-accent-ink'
                              : 'bg-surface-sunken text-ink-2'
                        )}
                      >
                        {res ? (
                          isAnswer ? (
                            <>
                              <span className="sr-only">{opt.label}</span>
                              <CheckIcon size="xs" />
                            </>
                          ) : isWrongPicked ? (
                            <>
                              <span className="sr-only">{opt.label}</span>
                              <CloseIcon size="xs" />
                            </>
                          ) : (
                            opt.label
                          )
                        ) : (
                          opt.label
                        )}
                      </span>
                      <span className="flex-1 font-serif text-reading-option leading-[1.65] text-ink">
                        <LookupableText
                          text={opt.content}
                          questionId={q.id}
                          disabled={examStrictMode}
                          clickLookup={!examStrictMode}
                          highlightFocus={!examStrictMode && highlightOptionFocus}
                          focusWords={focus.focusByLabel[opt.label]}
                          sharedWords={focus.sharedWords}
                        />
                      </span>
                    </div>
                  )
                })}
              </div>

              {readonly && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
                  {res?.explanation && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => toggleExplanation(q.id)}
                    >
                      {isExpOpen ? '收起解析' : '查看真题解析'}
                    </Button>
                  )}
                  {onAskAiQuestion && (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => onAskAiQuestion(currentPassage, q)}
                    >
                      AI 长难句与选项精析
                    </Button>
                  )}
                </div>
              )}

              {readonly && res?.explanation && (
                <Collapsible open={isExpOpen} unmountOnClose>
                  <div className="rounded-ctl border border-line bg-surface-sunken/50 p-3 text-fine">
                    <MarkdownView text={res.explanation} />
                  </div>
                </Collapsible>
              )}
              </Surface>
            </div>
          )
        })}
      </div>
      )}
    </div>
    )
  }

  const currentAnsweredCount = currentQuestions.filter((q) => Boolean(answers[q.id])).length
  const nextReadingLabel = getEffectiveShortcutLabel('reading.nextQuestion', customShortcuts, '')
  const prevReadingLabel = getEffectiveShortcutLabel('reading.prevQuestion', customShortcuts, '')
  const readingNavHint =
    nextReadingLabel && prevReadingLabel
      ? `${nextReadingLabel}/${prevReadingLabel} 切题`
      : nextReadingLabel
        ? `${nextReadingLabel} 下一题`
        : prevReadingLabel
          ? `${prevReadingLabel} 上一题`
          : ''

  return (
    <div className={cn('@container/reading flex min-h-0 flex-col gap-3', className)}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        {passages.length > 1 && onChangeSection ? (
          <div
            role="tablist"
            aria-label="阅读篇章切换"
            className="flex flex-wrap items-center gap-1.5"
            onKeyDown={(e) => {
              const idx = passages.findIndex((p) => p.sectionCode === currentPassage.sectionCode)
              if (idx < 0) return
              let nextIdx = -1
              if (e.key === 'ArrowRight') nextIdx = (idx + 1) % passages.length
              else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + passages.length) % passages.length
              else if (e.key === 'Home') nextIdx = 0
              else if (e.key === 'End') nextIdx = passages.length - 1
              if (nextIdx >= 0) {
                e.preventDefault()
                const nextCode = passages[nextIdx]!.sectionCode
                onChangeSection(nextCode)
                sectionTabRefs.current[nextCode]?.focus()
              }
            }}
          >
            {passages.map((p) => {
              const answeredCount = p.questions.filter((q) => Boolean(answers[q.id])).length
              const isCur = p.sectionCode === currentPassage.sectionCode
              const tabDiffInfo =
                !examStrictMode && (p.sectionCode === 'C1' || p.sectionCode === 'C2')
                  ? getReadingDifficultyInfo(p.difficulty)
                  : null
              return (
                <button
                  key={p.sectionCode}
                  ref={(el) => {
                    sectionTabRefs.current[p.sectionCode] = el
                  }}
                  type="button"
                  role="tab"
                  aria-selected={isCur}
                  tabIndex={isCur ? 0 : -1}
                  onClick={() => onChangeSection(p.sectionCode)}
                  className={cn(
                    'inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-ctl border px-3 py-1 text-fine font-medium transition-colors',
                    isCur
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line bg-surface text-ink-2 hover:bg-surface-sunken'
                  )}
                >
                  <span>{SECTION_LABELS[p.sectionCode]}</span>
                  {tabDiffInfo && (
                    <span
                      className={cn(
                        'rounded-pill px-1.5 py-0.5 text-micro font-medium leading-none',
                        tabDiffInfo.tone === 'ok' && 'bg-ok-soft text-ok',
                        tabDiffInfo.tone === 'warn' && 'bg-warn-soft text-warn',
                        tabDiffInfo.tone === 'bad' && 'bg-bad-soft text-bad'
                      )}
                    >
                      {tabDiffInfo.shortLabel}
                    </span>
                  )}
                  <span className="tnum font-mono text-caption opacity-80">
                    {answeredCount}/{p.questions.length}
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <span className="tnum text-caption text-ink-3">
            本篇已答 {currentAnsweredCount}/{currentQuestions.length} 题
            {!readonly && (
              <>
                {readingNavHint ? ` · ${readingNavHint}` : ''}
                {currentPassage.passageType === 'careful' ? ' · A–D 选答' : ''}
              </>
            )}
          </span>
        )}

        <ReadingTypographyPopover />
      </div>

      {currentPassage.passageType === 'banked_cloze' && renderSectionA()}
      {currentPassage.passageType === 'matching' && renderSectionB()}
      {currentPassage.passageType === 'careful' && renderSectionC()}
    </div>
  )
}
