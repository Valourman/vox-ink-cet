import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type {
  AnnotationColorLabels,
  TextAnnotationColor,
  TextAnnotationTranslateResult
} from '@shared/types/domain'
import { cn } from '../../lib/cn'
import {
  ANNOTATION_COLOR_ORDER,
  ANNOTATION_COLOR_STYLES,
  DEFAULT_ANNOTATION_COLOR_LABELS
} from '../../hooks/useTextAnnotations'
import {
  AlertCircleIcon,
  BookOpenIcon,
  Button,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  PenLineIcon,
  SparklesIcon,
  Spinner,
  toast
} from '../ui'
import type { AnchorRect } from './WordLookupPopover'

export interface SelectionToolbarProps {
  selectedText: string
  anchorRect: AnchorRect
  colorLabels?: AnnotationColorLabels
  canLookup: boolean
  existingZh?: string | null
  coversMainSentence?: boolean
  contextText?: string
  onHighlight: (
    color: TextAnnotationColor,
    options?: { note?: string | null; translation?: string | null }
  ) => Promise<void> | void
  onTranslateText?: (text: string, context?: string) => Promise<TextAnnotationTranslateResult>
  onLookupWord?: () => void
  onOpenSettings?: () => void
  onClose: () => void
}

function isMissingApiKeyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  return /MISSING_API_KEY|API\s*Key|未配置/i.test(msg)
}

export default function SelectionToolbar({
  selectedText,
  anchorRect,
  colorLabels = DEFAULT_ANNOTATION_COLOR_LABELS,
  canLookup,
  existingZh,
  coversMainSentence = false,
  contextText,
  onHighlight,
  onTranslateText,
  onLookupWord,
  onOpenSettings,
  onClose
}: SelectionToolbarProps): React.JSX.Element {
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const mountedRef = useRef(true)
  const closeTimerRef = useRef<number | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: anchorRect.left,
    top: Math.max(8, anchorRect.top - 48)
  })

  const [noteMode, setNoteMode] = useState(false)
  const [noteColor, setNoteColor] = useState<TextAnnotationColor>('amber')
  const [noteText, setNoteText] = useState('')
  const [saving, setSaving] = useState(false)

  const [translating, setTranslating] = useState(false)
  const [translationText, setTranslationText] = useState<string | null>(null)
  const [translationSource, setTranslationSource] = useState<'existing' | 'ai' | null>(null)
  const [translateError, setTranslateError] = useState<string | null>(null)
  const [missingKeyError, setMissingKeyError] = useState(false)
  const [copied, setCopied] = useState(false)

  useLayoutEffect(() => {
    const el = toolbarRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const margin = 10
    const gap = 8

    let left = anchorRect.left + anchorRect.width / 2 - rect.width / 2
    left = Math.max(margin, Math.min(left, window.innerWidth - rect.width - margin))

    let top = anchorRect.top - rect.height - gap
    if (top < margin) {
      top = Math.min(
        window.innerHeight - rect.height - margin,
        anchorRect.top + anchorRect.height + gap
      )
    }

    setPos({ left: Math.round(left), top: Math.round(top) })
  }, [anchorRect, noteMode, translationText, translateError, translating])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
      }
    }
    const handleMouseDown = (e: MouseEvent): void => {
      const target = e.target as Node | null
      if (toolbarRef.current && target && !toolbarRef.current.contains(target)) {
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('mousedown', handleMouseDown, true)
    return () => {
      mountedRef.current = false
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
        closeTimerRef.current = null
      }
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('mousedown', handleMouseDown, true)
    }
  }, [])

  const runAiTranslate = async (): Promise<void> => {
    if (!onTranslateText) return
    setTranslating(true)
    setTranslateError(null)
    setMissingKeyError(false)
    try {
      const res = await onTranslateText(selectedText, contextText)
      if (!mountedRef.current) return
      setTranslationText(res.translation)
      setTranslationSource('ai')
    } catch (err) {
      if (!mountedRef.current) return
      if (isMissingApiKeyError(err)) {
        setMissingKeyError(true)
        setTranslateError('尚未配置 AI API Key，请前往「设置 → AI 助手」配置后使用划句精译。')
      } else {
        setTranslateError(err instanceof Error ? err.message : '翻译失败，请稍后重试')
      }
    } finally {
      if (mountedRef.current) setTranslating(false)
    }
  }

  const handleTranslateClick = (): void => {
    if (existingZh && coversMainSentence && translationSource !== 'existing') {
      setTranslationText(existingZh)
      setTranslationSource('existing')
      setTranslateError(null)
      setMissingKeyError(false)
      return
    }
    void runAiTranslate()
  }

  const handleQuickHighlight = async (color: TextAnnotationColor): Promise<void> => {
    if (saving) return
    setSaving(true)
    try {
      await onHighlight(color, {
        translation: translationText ?? undefined
      })
      if (mountedRef.current) onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存高亮失败')
    } finally {
      if (mountedRef.current) setSaving(false)
    }
  }

  const handleSaveNote = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    try {
      await onHighlight(noteColor, {
        note: noteText.trim() || null,
        translation: translationText ?? undefined
      })
      if (mountedRef.current) onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存批注失败')
    } finally {
      if (mountedRef.current) setSaving(false)
    }
  }

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(selectedText)
      if (!mountedRef.current) return
      setCopied(true)
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null
        if (mountedRef.current) onCloseRef.current()
      }, 450)
    } catch {
      toast.error('复制失败')
    }
  }

  const showPanel = noteMode || translating || Boolean(translationText) || Boolean(translateError)

  return createPortal(
    <div
      ref={toolbarRef}
      role="dialog"
      aria-label="划词与批注工具栏"
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 w-max max-w-[360px] rounded-card border border-line-strong bg-surface-raised shadow-elevated"
    >
      {/* 主操作栏 */}
      <div className="flex flex-wrap items-center gap-1 px-2 py-1.5">
        <div className="flex items-center gap-1.5 pr-1" role="group" aria-label="选择高亮颜色">
          {ANNOTATION_COLOR_ORDER.map((color) => (
            <button
              key={color}
              type="button"
              disabled={saving}
              title={`高亮：${colorLabels[color]}`}
              aria-label={`高亮：${colorLabels[color]}`}
              onClick={() => void handleQuickHighlight(color)}
              className={cn(
                'h-4 w-4 rounded-pill transition-transform hover:scale-115 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                ANNOTATION_COLOR_STYLES[color].dotClass
              )}
            />
          ))}
        </div>

        <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />

        <button
          type="button"
          onClick={() => setNoteMode((v) => !v)}
          className={cn(
            'inline-flex items-center gap-1 rounded-sm px-2 py-1 text-caption font-medium transition-colors',
            noteMode
              ? 'bg-accent-soft text-accent'
              : 'text-ink-2 hover:bg-surface-sunken hover:text-ink'
          )}
        >
          <PenLineIcon size="xs" />
          <span>写批注</span>
        </button>

        {(onTranslateText || (existingZh && coversMainSentence)) && (
          <button
            type="button"
            disabled={translating}
            onClick={handleTranslateClick}
            className={cn(
              'inline-flex items-center gap-1 rounded-sm px-2 py-1 text-caption font-medium transition-colors',
              translationText
                ? 'bg-accent-soft text-accent'
                : 'text-ink-2 hover:bg-surface-sunken hover:text-ink'
            )}
          >
            <SparklesIcon size="xs" />
            <span>翻译</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-caption font-medium text-ink-2 transition-colors hover:bg-surface-sunken hover:text-ink"
        >
          {copied ? <CheckIcon size="xs" className="text-ok" /> : <CopyIcon size="xs" />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>

        {canLookup && onLookupWord && (
          <button
            type="button"
            onClick={() => {
              onLookupWord()
              onClose()
            }}
            className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-caption font-medium text-ink-2 transition-colors hover:bg-surface-sunken hover:text-ink"
          >
            <BookOpenIcon size="xs" />
            <span>查词</span>
          </button>
        )}
      </div>

      {/* 扩展面板：写批注 / 划句翻译 */}
      {showPanel && (
        <div className="space-y-2.5 border-t border-line px-3 py-2.5">
          {(translating || translationText || translateError) && (
            <div className="space-y-1.5">
              {translating && (
                <div className="flex items-center gap-2 text-caption text-ink-3">
                  <Spinner size="sm" />
                  <span>正在生成语境精译…</span>
                </div>
              )}

              {translateError && (
                <div className="rounded-ctl border border-warn/40 bg-warn-soft/50 p-2 text-caption text-ink">
                  <div className="flex items-start gap-1.5">
                    <AlertCircleIcon size="xs" className="mt-0.5 shrink-0 text-warn" />
                    <div className="space-y-1">
                      <p className="leading-relaxed">{translateError}</p>
                      {missingKeyError && onOpenSettings && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenSettings()
                            onClose()
                          }}
                          className="font-medium text-accent underline underline-offset-2 hover:opacity-80"
                        >
                          前往设置配置 API Key
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {translationText && !translating && (
                <div className="space-y-1.5 rounded-ctl border border-line bg-surface-sunken/70 p-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-micro font-medium text-ink-3">
                      {translationSource === 'existing' ? '参考译文' : 'AI 语境精译'}
                    </span>
                    <div className="flex items-center gap-2">
                      {translationSource === 'existing' && onTranslateText && (
                        <button
                          type="button"
                          onClick={() => void runAiTranslate()}
                          className="inline-flex items-center gap-0.5 text-micro font-medium text-accent hover:underline"
                        >
                          <SparklesIcon size="xs" />
                          <span>AI 精译</span>
                        </button>
                      )}
                      {!noteMode && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleQuickHighlight('teal')}
                          className="text-micro font-medium text-ink-2 underline-offset-2 hover:text-ink hover:underline"
                        >
                          存为批注
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-fine leading-relaxed text-ink">{translationText}</p>
                </div>
              )}
            </div>
          )}

          {noteMode && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {ANNOTATION_COLOR_ORDER.map((color) => {
                    const active = noteColor === color
                    return (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setNoteColor(color)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-micro transition-colors',
                          active
                            ? 'border-ink/40 bg-surface font-medium text-ink'
                            : 'border-line text-ink-3 hover:text-ink'
                        )}
                      >
                        <span
                          className={cn('h-2 w-2 rounded-pill', ANNOTATION_COLOR_STYLES[color].dotClass)}
                        />
                        <span>{colorLabels[color]}</span>
                      </button>
                    )
                  })}
                </div>
                <button
                  type="button"
                  aria-label="取消批注"
                  onClick={() => setNoteMode(false)}
                  className="text-ink-4 hover:text-ink"
                >
                  <CloseIcon size="xs" />
                </button>
              </div>

              <textarea
                autoFocus
                rows={2}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault()
                    void handleSaveNote()
                  }
                }}
                placeholder="输入批注笔记（Ctrl+Enter 保存）…"
                className="w-full resize-none rounded-ctl border border-line bg-surface px-2.5 py-1.5 text-fine text-ink placeholder:text-ink-4 focus:border-accent focus:outline-none"
              />

              <div className="flex justify-end gap-1.5">
                <Button size="xs" variant="ghost" onClick={() => setNoteMode(false)}>
                  取消
                </Button>
                <Button
                  size="xs"
                  variant="primary"
                  disabled={saving}
                  onClick={() => void handleSaveNote()}
                >
                  {saving ? '保存中…' : '保存批注'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>,
    document.body
  )
}
