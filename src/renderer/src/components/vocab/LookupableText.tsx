import { memo, useMemo, useRef, useState, type ReactNode } from 'react'
import type {
  AnnotationColorLabels,
  TextAnnotationColor,
  TextAnnotationCreateInput,
  TextAnnotationItem,
  TextAnnotationTargetType,
  TextAnnotationTranslateInput,
  TextAnnotationTranslateResult,
  TextAnnotationUpdateInput
} from '@shared/types/domain'
import { cn } from '../../lib/cn'
import { ANNOTATION_COLOR_STYLES } from '../../hooks/useTextAnnotations'
import WordLookupPopover, { type AnchorRect } from './WordLookupPopover'
import SelectionToolbar from './SelectionToolbar'
import AnnotationEditPopover from './AnnotationEditPopover'

const TOKEN_RE = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g
const WORD_CHAR_RE = /[A-Za-z'’-]/
const WORD_EXACT_RE = /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/
const SELECTION_PHRASE_RE = /^[a-zA-Z][a-zA-Z'’\- ]{0,48}[a-zA-Z]$/

let lastLookupInteractionAt = 0

/** 标记刚发生过查词/划词交互，供外层选项容器防止误触选中答案 */
export function markWordLookupInteraction(): void {
  lastLookupInteractionAt = performance.now()
}

export function isRecentWordLookupInteraction(windowMs = 180): boolean {
  return performance.now() - lastLookupInteractionAt < windowMs
}

export interface LookupableTextTargetMeta {
  targetType: TextAnnotationTargetType
  targetId: string
  paperRef: string
  paperTitle?: string | null
}

export interface LookupableTextProps {
  text: string
  questionId?: number | null
  /** 模考模式下设为 true：退化为纯文本，禁用点词/划词、高亮批注与差异焦点词高亮 */
  disabled?: boolean
  clickLookup?: boolean
  focusWords?: string[]
  sharedWords?: string[]
  highlightFocus?: boolean
  className?: string
  /** Phase 2 文本高亮批注与划句翻译（可选，向后兼容） */
  annotations?: TextAnnotationItem[]
  colorLabels?: AnnotationColorLabels
  targetMeta?: LookupableTextTargetMeta
  existingZh?: string | null
  onCreateAnnotation?: (input: TextAnnotationCreateInput) => Promise<TextAnnotationItem | null>
  onUpdateAnnotation?: (input: TextAnnotationUpdateInput) => Promise<TextAnnotationItem | null>
  onDeleteAnnotation?: (id: number) => Promise<void>
  onTranslateText?: (input: TextAnnotationTranslateInput) => Promise<TextAnnotationTranslateResult>
  onOpenSettings?: () => void
}

interface TextSegment {
  text: string
  isWord: boolean
  lower: string
}

function splitSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = []
  let lastIndex = 0
  TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), isWord: false, lower: '' })
    }
    const wordText = match[0]
    segments.push({
      text: wordText,
      isWord: true,
      lower: wordText.toLowerCase().replace(/’/g, "'")
    })
    lastIndex = match.index + wordText.length
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), isWord: false, lower: '' })
  }
  return segments
}

interface AnnotationSlice {
  text: string
  annotation?: TextAnnotationItem
}

function sliceTextByAnnotations(
  text: string,
  annotations: TextAnnotationItem[] | undefined
): AnnotationSlice[] {
  if (!annotations || annotations.length === 0) {
    return [{ text }]
  }

  const sorted = [...annotations]
    .filter((a) => a.endOffset > a.startOffset && a.startOffset < text.length && a.endOffset > 0)
    .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset)

  if (sorted.length === 0) {
    return [{ text }]
  }

  const slices: AnnotationSlice[] = []
  let cursor = 0

  for (const ann of sorted) {
    const start = Math.max(cursor, Math.max(0, ann.startOffset))
    const end = Math.min(text.length, ann.endOffset)
    if (end <= start) continue

    if (start > cursor) {
      slices.push({ text: text.slice(cursor, start) })
    }
    slices.push({ text: text.slice(start, end), annotation: ann })
    cursor = end
  }

  if (cursor < text.length) {
    slices.push({ text: text.slice(cursor) })
  }

  return slices
}

function getWordAtCaret(
  container: HTMLElement,
  clientX: number,
  clientY: number
): { word: string; rect: AnchorRect } | null {
  const caretRange = document.caretRangeFromPoint?.(clientX, clientY)
  if (!caretRange) return null
  const node = caretRange.startContainer
  if (node.nodeType !== Node.TEXT_NODE || !container.contains(node)) return null
  const content = node.textContent ?? ''
  if (!content) return null

  let idx = caretRange.startOffset
  if (idx >= content.length) idx = content.length - 1
  if (idx < 0 || !WORD_CHAR_RE.test(content[idx])) {
    if (idx > 0 && WORD_CHAR_RE.test(content[idx - 1])) {
      idx -= 1
    } else {
      return null
    }
  }

  let start = idx
  while (start > 0 && WORD_CHAR_RE.test(content[start - 1])) {
    start -= 1
  }
  let end = idx + 1
  while (end < content.length && WORD_CHAR_RE.test(content[end])) {
    end += 1
  }

  const rawWord = content.slice(start, end).replace(/^['’-]+|['’-]+$/g, '')
  if (!rawWord || !WORD_EXACT_RE.test(rawWord)) return null

  const wordRange = document.createRange()
  const trimmedStart = content.indexOf(rawWord, start)
  wordRange.setStart(node, trimmedStart >= 0 ? trimmedStart : start)
  wordRange.setEnd(node, (trimmedStart >= 0 ? trimmedStart : start) + rawWord.length)
  const rect = wordRange.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null

  return {
    word: rawWord,
    rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
  }
}

function LookupableText({
  text,
  questionId = null,
  disabled = false,
  clickLookup = false,
  focusWords,
  sharedWords,
  highlightFocus = false,
  className,
  annotations,
  colorLabels,
  targetMeta,
  existingZh,
  onCreateAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onTranslateText,
  onOpenSettings
}: LookupableTextProps): React.JSX.Element {
  const containerRef = useRef<HTMLSpanElement | null>(null)

  const [lookupTarget, setLookupTarget] = useState<{
    word: string
    anchorRect: AnchorRect
  } | null>(null)

  const [selectionState, setSelectionState] = useState<{
    selectedText: string
    startOffset: number
    endOffset: number
    anchorRect: AnchorRect
    canLookup: boolean
    coversMainSentence: boolean
  } | null>(null)

  const [editingAnnotation, setEditingAnnotation] = useState<{
    annotation: TextAnnotationItem
    anchorRect: AnchorRect
  } | null>(null)

  const hasFocusHighlight =
    highlightFocus && !disabled && Boolean(focusWords?.length || sharedWords?.length)

  const focusSet = useMemo(
    () => (hasFocusHighlight && focusWords?.length ? new Set(focusWords) : null),
    [hasFocusHighlight, focusWords]
  )
  const sharedSet = useMemo(
    () => (hasFocusHighlight && sharedWords?.length ? new Set(sharedWords) : null),
    [hasFocusHighlight, sharedWords]
  )

  const segments = useMemo(
    () => (hasFocusHighlight ? splitSegments(text) : null),
    [hasFocusHighlight, text]
  )

  const annotationSlices = useMemo(
    () => (disabled || hasFocusHighlight ? null : sliceTextByAnnotations(text, annotations)),
    [disabled, hasFocusHighlight, text, annotations]
  )

  // 模考隔离红线：disabled 时彻底退化为纯文本
  if (disabled) {
    return (
      <span lang="en" className={cn('selectable', className)}>
        {text}
      </span>
    )
  }

  const supportsAnnotations = Boolean(targetMeta && onCreateAnnotation)

  const handleMouseUp = (): void => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) return
    const container = containerRef.current
    if (!container) return

    try {
      const range = sel.getRangeAt(0)
      if (!container.contains(range.commonAncestorContainer)) return
      const rect = range.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return

      const rawSelected = range.toString()
      const trimmed = rawSelected.trim()
      if (!trimmed || !/[A-Za-z0-9]/.test(trimmed)) return

      const normalized = trimmed.replace(/\s+/g, ' ')
      const wordCount = normalized.split(' ').length
      const canLookup = wordCount <= 4 && SELECTION_PHRASE_RE.test(normalized)
      const anchorRect: AnchorRect = {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      }

      if (supportsAnnotations) {
        const preRange = document.createRange()
        preRange.selectNodeContents(container)
        preRange.setEnd(range.startContainer, range.startOffset)
        const rawStart = preRange.toString().length
        const leadingWs = rawSelected.length - rawSelected.trimStart().length
        const trailingWs = rawSelected.length - rawSelected.trimEnd().length
        const startOffset = Math.max(0, rawStart + leadingWs)
        const endOffset = Math.min(text.length, rawStart + rawSelected.length - trailingWs)
        if (endOffset <= startOffset) return

        const quoteText = text.slice(startOffset, endOffset)
        const coversMainSentence =
          Boolean(existingZh) && (quoteText.length >= text.length * 0.45 || wordCount >= 5)

        markWordLookupInteraction()
        setLookupTarget(null)
        setEditingAnnotation(null)
        setSelectionState({
          selectedText: quoteText,
          startOffset,
          endOffset,
          anchorRect,
          canLookup,
          coversMainSentence
        })
        return
      }

      if (!canLookup) return
      markWordLookupInteraction()
      setLookupTarget({ word: normalized, anchorRect })
    } catch {
      // ignore range errors
    }
  }

  const handleContainerClick = (e: React.MouseEvent<HTMLSpanElement>): void => {
    if (!clickLookup || hasFocusHighlight) return
    const sel = window.getSelection()?.toString().trim()
    if (sel && sel.length > 0) return
    const container = containerRef.current
    if (!container) return

    const hit = getWordAtCaret(container, e.clientX, e.clientY)
    if (!hit) return
    e.stopPropagation()
    markWordLookupInteraction()
    setSelectionState(null)
    setEditingAnnotation(null)
    setLookupTarget({ word: hit.word, anchorRect: hit.rect })
  }

  const handleWordClick = (e: React.MouseEvent<HTMLSpanElement>, word: string): void => {
    if (!clickLookup) return
    const sel = window.getSelection()?.toString().trim()
    if (sel && sel.length > 0) return
    e.stopPropagation()
    markWordLookupInteraction()
    const rect = e.currentTarget.getBoundingClientRect()
    setLookupTarget({
      word,
      anchorRect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      }
    })
  }

  const handleMarkClick = (e: React.MouseEvent<HTMLElement>, ann: TextAnnotationItem): void => {
    const sel = window.getSelection()?.toString().trim()
    if (sel && sel.length > 0) return
    e.stopPropagation()
    markWordLookupInteraction()
    const rect = e.currentTarget.getBoundingClientRect()
    setSelectionState(null)
    setLookupTarget(null)
    setEditingAnnotation({
      annotation: ann,
      anchorRect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      }
    })
  }

  const handleCreateHighlight = async (
    color: TextAnnotationColor,
    options?: { note?: string | null; translation?: string | null }
  ): Promise<void> => {
    if (!selectionState || !targetMeta || !onCreateAnnotation) return
    await onCreateAnnotation({
      targetType: targetMeta.targetType,
      targetId: targetMeta.targetId,
      paperRef: targetMeta.paperRef,
      paperTitle: targetMeta.paperTitle ?? null,
      startOffset: selectionState.startOffset,
      endOffset: selectionState.endOffset,
      quoteText: selectionState.selectedText,
      color,
      note: options?.note ?? null,
      translation: options?.translation ?? null
    })
    window.getSelection()?.removeAllRanges()
  }

  let content: ReactNode
  if (segments) {
    content = segments.map((seg, idx) => {
      if (!seg.isWord) {
        return <span key={idx}>{seg.text}</span>
      }
      const isFocus = focusSet?.has(seg.lower) ?? false
      const isShared = !isFocus && (sharedSet?.has(seg.lower) ?? false)

      return (
        <span
          key={idx}
          onClick={clickLookup ? (e) => handleWordClick(e, seg.text) : undefined}
          title={clickLookup ? `点击查词：${seg.text}` : undefined}
          className={cn(
            clickLookup && 'cursor-help rounded-xs transition-colors hover:bg-accent-soft/60',
            isFocus &&
              'rounded-xs bg-accent-soft/80 px-0.5 font-medium text-ink underline decoration-accent/55 decoration-dotted underline-offset-4',
            isShared && 'text-ink-3 opacity-70'
          )}
        >
          {seg.text}
        </span>
      )
    })
  } else if (annotationSlices) {
    content = annotationSlices.map((slice, idx) => {
      if (!slice.annotation) {
        return slice.text
      }
      const ann = slice.annotation
      const style = ANNOTATION_COLOR_STYLES[ann.color]
      const label = colorLabels?.[ann.color]
      return (
        <mark
          key={`ann-${ann.id}-${idx}`}
          data-annotation-id={ann.id}
          onClick={(e) => handleMarkClick(e, ann)}
          title={ann.note ? `${label ?? ''}：${ann.note}` : label ?? '点击查看或编辑批注'}
          className={cn(
            'cursor-pointer rounded-xs px-0.5 transition-opacity hover:opacity-85',
            style.markClass
          )}
        >
          {slice.text}
        </mark>
      )
    })
  } else {
    content = text
  }

  const activeEditingAnn = editingAnnotation
    ? annotations?.find((a) => a.id === editingAnnotation.annotation.id) ??
      editingAnnotation.annotation
    : null

  return (
    <>
      <span
        ref={containerRef}
        lang="en"
        onMouseUp={handleMouseUp}
        onClick={!hasFocusHighlight && clickLookup ? handleContainerClick : undefined}
        className={cn('selectable', !hasFocusHighlight && clickLookup && 'cursor-text', className)}
      >
        {content}
      </span>

      {selectionState && supportsAnnotations && (
        <SelectionToolbar
          selectedText={selectionState.selectedText}
          anchorRect={selectionState.anchorRect}
          colorLabels={colorLabels}
          canLookup={selectionState.canLookup}
          existingZh={existingZh}
          coversMainSentence={selectionState.coversMainSentence}
          contextText={text}
          onHighlight={handleCreateHighlight}
          onTranslateText={
            onTranslateText
              ? (t, ctx) => onTranslateText({ text: t, context: ctx ?? text })
              : undefined
          }
          onLookupWord={() => {
            setLookupTarget({
              word: selectionState.selectedText,
              anchorRect: selectionState.anchorRect
            })
          }}
          onOpenSettings={onOpenSettings}
          onClose={() =>
            setSelectionState((curr) => (curr === selectionState ? null : curr))
          }
        />
      )}

      {editingAnnotation && activeEditingAnn && onUpdateAnnotation && onDeleteAnnotation && (
        <AnnotationEditPopover
          annotation={activeEditingAnn}
          anchorRect={editingAnnotation.anchorRect}
          colorLabels={colorLabels}
          contextText={text}
          onUpdate={onUpdateAnnotation}
          onDelete={onDeleteAnnotation}
          onTranslate={onTranslateText}
          onOpenSettings={onOpenSettings}
          onClose={() =>
            setEditingAnnotation((curr) => (curr === editingAnnotation ? null : curr))
          }
        />
      )}

      {lookupTarget && (
        <WordLookupPopover
          key={`${lookupTarget.word}-${Math.round(lookupTarget.anchorRect.left)}-${Math.round(lookupTarget.anchorRect.top)}`}
          word={lookupTarget.word}
          anchorRect={lookupTarget.anchorRect}
          sourceQuestionId={questionId}
          sourceContext={text}
          onClose={() => setLookupTarget((curr) => (curr === lookupTarget ? null : curr))}
        />
      )}
    </>
  )
}

export default memo(LookupableText)
