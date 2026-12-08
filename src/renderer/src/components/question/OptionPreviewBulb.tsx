import { useEffect, useMemo, useRef, useState } from 'react'
import {
  analyzeQuestionOptionsOffline,
  type OfflineOptionInput,
  type OptionHeuristicTagKind
} from '@shared/option-preview-heuristics'
import { Button, CloseIcon, SparklesIcon, Surface } from '../ui'
import { cn } from '../../lib/cn'

export interface OptionPreviewBulbProps {
  questionId?: number
  options: ReadonlyArray<OfflineOptionInput>
  siblingQuestionsOptions?: ReadonlyArray<ReadonlyArray<OfflineOptionInput>>
  onRequestAiPreview?: () => void
  compact?: boolean
  className?: string
}

const TAG_TONE_CLASS: Record<OptionHeuristicTagKind, string> = {
  extreme: 'border-warn/40 bg-warn-soft text-warn',
  attitude_positive: 'border-ok/40 bg-ok-soft text-ok',
  attitude_negative: 'border-danger/40 bg-danger-soft text-danger',
  contrast_limit: 'border-accent/40 bg-accent-soft text-accent',
  theme_recurrence: 'border-line-strong bg-surface-sunken text-ink-2'
}

/**
 * 离线选项预读小灯泡（零延迟启发式特征提示）。
 * 仅在非模考/非限时实战态下由父组件挂载；模考态必须彻底不渲染本组件。
 */
export default function OptionPreviewBulb({
  questionId,
  options,
  siblingQuestionsOptions,
  onRequestAiPreview,
  compact = false,
  className
}: OptionPreviewBulbProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setOpen(false)
  }, [questionId])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const analysis = useMemo(
    () => analyzeQuestionOptionsOffline(options, siblingQuestionsOptions),
    [options, siblingQuestionsOptions]
  )

  const taggedEntries = options
    .map((opt) => ({
      label: opt.label,
      tags: analysis.tagsByLabel[opt.label] ?? []
    }))
    .filter((entry) => entry.tags.length > 0)

  return (
    <div ref={containerRef} className={cn('relative inline-flex', className)}>
      <Button
        size="xs"
        variant={open ? 'primary' : 'subtle'}
        aria-expanded={open}
        aria-label="离线选项预读"
        onClick={() => setOpen((prev) => !prev)}
        title="离线选项特征预读（极端词 / 态度词 / 转折词 / 跨题复现主题词）"
      >
        <span aria-hidden="true">💡</span>
        {!compact && <span>预读</span>}
      </Button>

      {open && (
        <Surface
          elevation="raised"
          padding="sm"
          className="absolute right-0 top-full z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] border border-line-strong shadow-lg sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
            <div className="flex items-center gap-1.5">
              <span aria-hidden="true" className="text-body leading-none">
                💡
              </span>
              <span className="text-caption font-semibold text-ink">离线选项预读</span>
              <span className="rounded-xs bg-surface-sunken px-1.5 py-0.5 font-mono text-micro text-ink-3">
                零延迟
              </span>
            </div>
            <button
              type="button"
              aria-label="关闭离线预读"
              onClick={() => setOpen(false)}
              className="rounded-xs p-0.5 text-ink-3 transition-colors hover:bg-surface-sunken hover:text-ink"
            >
              <CloseIcon size="xs" />
            </button>
          </div>

          <div className="mt-2.5 space-y-2.5 text-fine">
            <div className="rounded-ctl border border-line bg-surface-sunken px-2.5 py-2 text-ink-2">
              <span className="font-medium text-ink">考点预判：</span>
              <span>{analysis.predictedFocus}</span>
            </div>

            {analysis.themeKeywords.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-micro font-medium text-ink-3">跨题主题词：</span>
                {analysis.themeKeywords.map((kw) => (
                  <span
                    key={kw}
                    className="rounded-xs border border-line-strong bg-surface-sunken px-1.5 py-0.5 font-mono text-micro text-ink-2"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            )}

            {taggedEntries.length > 0 ? (
              <ul className="space-y-1.5">
                {taggedEntries.map(({ label, tags }) => (
                  <li key={label} className="flex items-start gap-2">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-xs border border-line-strong bg-surface font-mono text-micro font-semibold text-ink-2">
                      {label}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-wrap gap-1">
                      {tags.map((tag) => (
                        <span
                          key={`${label}-${tag.kind}`}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-xs border px-1.5 py-0.5 text-micro',
                            TAG_TONE_CLASS[tag.kind]
                          )}
                        >
                          <span className="font-medium">{tag.label}</span>
                          <span className="font-mono opacity-85">
                            ({tag.matchedTokens.slice(0, 3).join(', ')})
                          </span>
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-micro text-ink-3">
                未检测到显著极端词、态度倾向或转折信号。
              </p>
            )}

            {onRequestAiPreview && (
              <div className="flex justify-end border-t border-line pt-2">
                <Button
                  size="xs"
                  variant="outline"
                  leftIcon={<SparklesIcon size="xs" />}
                  onClick={() => {
                    setOpen(false)
                    onRequestAiPreview()
                  }}
                >
                  用 AI 深度预读
                </Button>
              </div>
            )}
          </div>
        </Surface>
      )}
    </div>
  )
}
