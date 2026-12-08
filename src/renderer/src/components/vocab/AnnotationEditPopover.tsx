import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type {
  AnnotationColorLabels,
  TextAnnotationColor,
  TextAnnotationItem,
  TextAnnotationTranslateInput,
  TextAnnotationTranslateResult,
  TextAnnotationUpdateInput
} from '@shared/types/domain'
import { cn } from '../../lib/cn'
import {
  ANNOTATION_COLOR_ORDER,
  ANNOTATION_COLOR_STYLES,
  DEFAULT_ANNOTATION_COLOR_LABELS
} from '../../hooks/useTextAnnotations'
import {
  AlertCircleIcon,
  Button,
  CloseIcon,
  SparklesIcon,
  Spinner,
  TrashIcon,
  toast
} from '../ui'
import type { AnchorRect } from './WordLookupPopover'

export interface AnnotationEditPopoverProps {
  annotation: TextAnnotationItem
  anchorRect: AnchorRect
  colorLabels?: AnnotationColorLabels
  contextText?: string
  onUpdate: (input: TextAnnotationUpdateInput) => Promise<TextAnnotationItem | null | void>
  onDelete: (id: number) => Promise<void>
  onTranslate?: (input: TextAnnotationTranslateInput) => Promise<TextAnnotationTranslateResult>
  onOpenSettings?: () => void
  onClose: () => void
}

function isMissingApiKeyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  return /MISSING_API_KEY|API\s*Key|未配置/i.test(msg)
}

export default function AnnotationEditPopover({
  annotation,
  anchorRect,
  colorLabels = DEFAULT_ANNOTATION_COLOR_LABELS,
  contextText,
  onUpdate,
  onDelete,
  onTranslate,
  onOpenSettings,
  onClose
}: AnnotationEditPopoverProps): React.JSX.Element {
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: anchorRect.left,
    top: anchorRect.top + anchorRect.height + 8
  })

  const [noteDraft, setNoteDraft] = useState(annotation.note ?? '')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [translating, setTranslating] = useState(false)
  const [translateError, setTranslateError] = useState<string | null>(null)
  const [missingKeyError, setMissingKeyError] = useState(false)
  const [localTranslation, setLocalTranslation] = useState<string | null>(
    annotation.translation ?? null
  )

  useEffect(() => {
    setNoteDraft(annotation.note ?? '')
    setLocalTranslation(annotation.translation ?? null)
  }, [annotation.id, annotation.note, annotation.translation])

  useLayoutEffect(() => {
    const el = popoverRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const margin = 10
    const gap = 8

    let left = anchorRect.left + anchorRect.width / 2 - rect.width / 2
    left = Math.max(margin, Math.min(left, window.innerWidth - rect.width - margin))

    let top = anchorRect.top + anchorRect.height + gap
    if (top + rect.height > window.innerHeight - margin) {
      top = Math.max(margin, anchorRect.top - rect.height - gap)
    }

    setPos({ left: Math.round(left), top: Math.round(top) })
  }, [anchorRect, localTranslation, translateError, translating])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
      }
    }
    const handleMouseDown = (e: MouseEvent): void => {
      const target = e.target as Node | null
      if (popoverRef.current && target && !popoverRef.current.contains(target)) {
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('mousedown', handleMouseDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('mousedown', handleMouseDown, true)
    }
  }, [])

  const handleColorChange = async (color: TextAnnotationColor): Promise<void> => {
    if (color === annotation.color || saving) return
    setSaving(true)
    try {
      await onUpdate({ id: annotation.id, color })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '切换高亮颜色失败')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveNote = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    try {
      await onUpdate({ id: annotation.id, note: noteDraft.trim() || null })
      toast.success('批注已保存')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存批注失败')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (deleting) return
    setDeleting(true)
    try {
      await onDelete(annotation.id)
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除批注失败')
      setDeleting(false)
    }
  }

  const handleTranslate = async (): Promise<void> => {
    if (!onTranslate || translating) return
    setTranslating(true)
    setTranslateError(null)
    setMissingKeyError(false)
    try {
      const res = await onTranslate({
        text: annotation.quoteText,
        context: contextText,
        annotationId: annotation.id
      })
      setLocalTranslation(res.translation)
    } catch (err) {
      if (isMissingApiKeyError(err)) {
        setMissingKeyError(true)
        setTranslateError('尚未配置 AI API Key，请前往「设置 → AI 助手」配置后使用划句精译。')
      } else {
        setTranslateError(err instanceof Error ? err.message : '翻译失败，请稍后重试')
      }
    } finally {
      setTranslating(false)
    }
  }

  const isNoteDirty = (noteDraft.trim() || null) !== (annotation.note?.trim() || null)

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="编辑高亮批注"
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 w-[320px] max-w-[calc(100vw-20px)] rounded-card border border-line-strong bg-surface-raised p-3 shadow-elevated"
    >
      {/* 顶部颜色切换与删除 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {ANNOTATION_COLOR_ORDER.map((color) => {
            const active = annotation.color === color
            return (
              <button
                key={color}
                type="button"
                disabled={saving}
                title={colorLabels[color]}
                aria-label={`切换为${colorLabels[color]}`}
                onClick={() => void handleColorChange(color)}
                className={cn(
                  'h-4 w-4 rounded-pill transition-transform hover:scale-110',
                  ANNOTATION_COLOR_STYLES[color].dotClass,
                  active && 'ring-2 ring-offset-2 ring-offset-surface-raised',
                  active && ANNOTATION_COLOR_STYLES[color].ringClass
                )}
              />
            )
          })}
          <span
            className={cn(
              'ml-1 rounded-pill px-1.5 py-0.5 text-micro font-medium',
              ANNOTATION_COLOR_STYLES[annotation.color].badgeClass
            )}
          >
            {colorLabels[annotation.color]}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={deleting}
            title="删除高亮"
            aria-label="删除高亮"
            onClick={() => void handleDelete()}
            className="rounded-sm p-1 text-ink-4 transition-colors hover:bg-err-soft/60 hover:text-err"
          >
            <TrashIcon size="xs" />
          </button>
          <button
            type="button"
            title="关闭"
            aria-label="关闭"
            onClick={onClose}
            className="rounded-sm p-1 text-ink-4 transition-colors hover:bg-surface-sunken hover:text-ink"
          >
            <CloseIcon size="xs" />
          </button>
        </div>
      </div>

      {/* 原文摘录 */}
      <p className="mt-2 line-clamp-2 rounded-ctl bg-surface-sunken/70 px-2 py-1.5 font-serif text-caption leading-relaxed text-ink-2">
        “{annotation.quoteText}”
      </p>

      {/* 批注编辑 */}
      <div className="mt-2.5 space-y-1.5">
        <textarea
          rows={2}
          value={noteDraft}
          onChange={(e) => setNoteDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && isNoteDirty) {
              e.preventDefault()
              void handleSaveNote()
            }
          }}
          placeholder="添加批注笔记…"
          className="w-full resize-none rounded-ctl border border-line bg-surface px-2.5 py-1.5 text-fine text-ink placeholder:text-ink-4 focus:border-accent focus:outline-none"
        />
        <div className="flex items-center justify-between gap-2">
          {onTranslate ? (
            <button
              type="button"
              disabled={translating}
              onClick={() => void handleTranslate()}
              className="inline-flex items-center gap-1 text-caption font-medium text-accent hover:underline disabled:opacity-50"
            >
              {translating ? <Spinner size="sm" /> : <SparklesIcon size="xs" />}
              <span>{localTranslation ? '重新精译' : 'AI 划句翻译'}</span>
            </button>
          ) : (
            <span />
          )}
          <Button
            size="xs"
            variant={isNoteDirty ? 'primary' : 'subtle'}
            disabled={!isNoteDirty || saving}
            onClick={() => void handleSaveNote()}
          >
            {saving ? '保存中…' : '保存笔记'}
          </Button>
        </div>
      </div>

      {/* 译文与错误提示 */}
      {translateError && (
        <div className="mt-2 rounded-ctl border border-warn/40 bg-warn-soft/50 p-2 text-caption text-ink">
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

      {localTranslation && !translating && (
        <div className="mt-2 rounded-ctl border border-line bg-surface-sunken/60 p-2">
          <div className="text-micro font-medium text-ink-3">语境译文</div>
          <p className="mt-0.5 text-fine leading-relaxed text-ink">{localTranslation}</p>
        </div>
      )}
    </div>,
    document.body
  )
}
