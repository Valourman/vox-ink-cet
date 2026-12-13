import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReadingSectionCode } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import type { ReadingWrongBookItem, ReadingWrongBookUpdate } from '@shared/types/wrongbook'
import { cn } from '../../lib/cn'
import {
  getEffectiveShortcutLabel,
  hasOpenModal,
  hasOpenPopover,
  isImeComposing,
  isShortcutCustomized,
  isShortcutRecording,
  isTextInputTarget,
  matchesShortcut
} from '../../lib/shortcuts'
import { useSettingsStore } from '../../stores/settings.store'
import {
  AlertCircleIcon,
  ArrowRightIcon,
  Badge,
  BookOpenIcon,
  Button,
  CheckCircleIcon,
  Kbd,
  MarkdownView,
  SparklesIcon,
  Surface
} from '../ui'
import LookupableText, { isRecentWordLookupInteraction } from '../vocab/LookupableText'
import {
  ReviewEmptyShell,
  ReviewFinishedShell,
  ReviewSessionShell
} from './ReviewSessionShell'

const SECTION_LABELS: Record<ReadingSectionCode, string> = {
  A: 'Section A · 选词填空',
  B: 'Section B · 长篇匹配',
  C1: 'Section C1 · 仔细阅读',
  C2: 'Section C2 · 仔细阅读'
}

export function ReadingReviewMode({
  questions,
  strictClearMode = false,
  onExit,
  onUpdate,
  onRequestAi
}: {
  questions: ReadingWrongBookItem[]
  strictClearMode?: boolean
  onExit: () => void
  onUpdate: (questionId: number, patch: ReadingWrongBookUpdate) => void
  onRequestAi?: (item: ReadingWrongBookItem) => void
}): React.JSX.Element {
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const [results, setResults] = useState<boolean[]>([])
  const [finished, setFinished] = useState(false)
  const [showPassage, setShowPassage] = useState(false)
  const startedAtRef = useRef<number>(Date.now())
  const activityRecordedRef = useRef<boolean>(false)

  useEffect(() => {
    if (!finished || activityRecordedRef.current || results.length === 0) return
    activityRecordedRef.current = true
    const rightCount = results.filter(Boolean).length
    const durationMs = Math.max(0, Date.now() - startedAtRef.current)
    void window.api.wrongbook
      .recordReview({
        subject: 'reading',
        count: results.length,
        correctCount: rightCount,
        durationMs
      })
      .catch(swallow('wrongbook.recordReadingReview'))
  }, [finished, results])

  const total = questions.length
  const current = questions[index]
  const revealed = selected !== null

  const wordByLabel = useMemo(() => {
    const m = new Map<string, string>()
    if (!current) return m
    for (const wb of current.wordBank) {
      m.set(wb.label.toUpperCase(), wb.word)
    }
    return m
  }, [current])

  const formatLabel = (lbl: string | null): string => {
    if (!lbl) return '—'
    const up = lbl.toUpperCase()
    const w = wordByLabel.get(up)
    return w ? `${up}) ${w}` : up
  }

  const choose = useCallback(
    (label: string): void => {
      if (!current || revealed) return
      const upper = label.trim().toUpperCase()
      const correct = upper === current.answerLabel
      setSelected(upper)
      setResults((prev) => [...prev, correct])
      onUpdate(current.questionId, {
        mastered: correct ? 2 : 0,
        incrementReview: true,
        source: 'review'
      })
    },
    [current, revealed, onUpdate]
  )

  const next = useCallback((): void => {
    if (index + 1 >= total) {
      setFinished(true)
    } else {
      setIndex((i) => i + 1)
      setSelected(null)
      setShowPassage(false)
    }
  }, [index, total])

  useEffect(() => {
    if (total === 0 || finished) return

    const onKeyDown = (event: KeyboardEvent): void => {
      if (isImeComposing(event) || isShortcutRecording() || hasOpenModal() || hasOpenPopover()) return
      if (isTextInputTarget(event.target)) return

      const custom = useSettingsStore.getState().customShortcuts

      if (matchesShortcut(event, 'wrongbook.exit', custom)) {
        event.preventDefault()
        onExit()
        return
      }

      if (revealed && matchesShortcut(event, 'wrongbook.next', custom)) {
        event.preventDefault()
        next()
        return
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return

      if (!revealed && current && current.passageType === 'careful') {
        const upper = event.key.toUpperCase()
        if (current.options.some((o) => o.label.toUpperCase() === upper)) {
          event.preventDefault()
          choose(upper)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [total, finished, revealed, current, choose, next, onExit])

  if (total === 0) {
    return (
      <ReviewEmptyShell
        title="当前筛选下没有可重做的阅读错题"
        hint="请返回错题本调整筛选条件，或先完成阅读理解练习。"
        backLabel="返回阅读错题列表"
        onExit={onExit}
      />
    )
  }

  const right = results.filter(Boolean).length
  const wrong = results.length - right

  if (finished) {
    return (
      <ReviewFinishedShell
        right={right}
        wrong={wrong}
        total={total}
        ringLabel="阅读重做正确率"
        badgeText="阅读错题重做完成"
        summaryHint={
          strictClearMode
            ? '严格模式：答对错题已自动清零为「已掌握」，答错已打回「未掌握」'
            : '已自动同步掌握度与重练次数（答对标为「已掌握」，答错重置「未掌握」）'
        }
        backLabel="返回阅读错题列表"
        onExit={onExit}
      />
    )
  }

  const isCorrect = selected === current.answerLabel
  const paragraphLabels = current.paragraphs
    .map((p) => p.label?.trim().toUpperCase())
    .filter((l): l is string => Boolean(l))
  const nextLabel = getEffectiveShortcutLabel('wrongbook.next', customShortcuts, '')
  const nextCustomized = isShortcutCustomized('wrongbook.next', customShortcuts)
  const exitLabel = getEffectiveShortcutLabel('wrongbook.exit', customShortcuts, '')

  return (
    <ReviewSessionShell
      title="阅读错题重做"
      exitLabel="退出重做"
      index={index}
      total={total}
      onExit={onExit}
      hints={
        <>
          {current.passageType === 'careful' && (
            <span className="flex items-center gap-1">
              <Kbd>A</Kbd>–<Kbd>D</Kbd> 作答
            </span>
          )}
          {nextLabel && (
            <span className="flex items-center gap-1">
              {nextCustomized ? (
                <Kbd>{nextLabel}</Kbd>
              ) : (
                <>
                  <Kbd>Enter</Kbd> / <Kbd>→</Kbd>
                </>
              )}{' '}
              下一题
            </span>
          )}
          {exitLabel && (
            <span className="flex items-center gap-1">
              <Kbd>{exitLabel}</Kbd> 退出
            </span>
          )}
        </>
      }
    >

      <Surface elevation="raised" padding="none">
        <div key={current.questionId} className="card-slide-in">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="tnum font-mono text-body font-semibold text-ink">
                #{String(current.qNo).padStart(2, '0')}
              </span>
              <span className="text-fine text-ink-2">{current.paperTitle}</span>
              <Badge tone="neutral">
                {current.level === 'CET4' ? 'CET-4' : 'CET-6'} · {SECTION_LABELS[current.sectionCode]}
              </Badge>
            </div>
            <div className="flex items-center gap-2">
              {current.paragraphs.length > 0 && (
                <Button
                  size="xs"
                  variant="outline"
                  leftIcon={<BookOpenIcon size="xs" />}
                  onClick={() => setShowPassage((v) => !v)}
                >
                  {showPassage ? '收起原文' : '展开原文'}
                </Button>
              )}
              <span className="tnum font-mono text-caption text-ink-3">
                历史错 {current.wrongCount} 次
              </span>
            </div>
          </div>

          {showPassage && current.paragraphs.length > 0 && (
            <div className="max-h-64 space-y-2.5 overflow-y-auto border-b border-line bg-surface-sunken/50 px-5 py-3.5">
              {current.paragraphs.map((p, idx) => (
                <p
                  key={`${p.label ?? idx}`}
                  lang="en"
                  className="font-serif text-reading leading-[1.72] text-ink-2"
                >
                  {p.label && (
                    <span className="mr-1.5 font-mono text-caption font-semibold text-accent">
                      [{p.label}]
                    </span>
                  )}
                  <LookupableText text={p.textEn} clickLookup />
                </p>
              ))}
            </div>
          )}

          <div className="px-5 py-5">
            <p className="max-w-[70ch] font-serif text-reading-stem leading-[1.7] text-ink">
              <LookupableText text={current.stem || `第 ${current.qNo} 题`} clickLookup />
            </p>

            {/* 仔细阅读四选一 */}
            {current.passageType === 'careful' && (
              <ul role="radiogroup" aria-label={`第 ${current.qNo} 题选项`} className="mt-4 space-y-2">
                {current.options.map((o) => {
                  const lbl = o.label.toUpperCase()
                  const isChosen = selected === lbl
                  const isAnswer = lbl === current.answerLabel
                  const handleRowClick = (): void => {
                    if (revealed) return
                    const selText = window.getSelection()?.toString().trim()
                    if ((selText && selText.length > 0) || isRecentWordLookupInteraction()) {
                      return
                    }
                    choose(lbl)
                  }
                  return (
                    <li key={lbl}>
                      <div
                        role="radio"
                        tabIndex={revealed ? -1 : 0}
                        aria-checked={isChosen}
                        aria-disabled={revealed}
                        onClick={handleRowClick}
                        onKeyDown={(e) => {
                          if (!revealed && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault()
                            choose(lbl)
                          }
                        }}
                        className={cn(
                          'flex min-h-11 w-full items-start gap-3 rounded-ctl border p-3 text-left transition-colors',
                          !revealed &&
                            'cursor-pointer border-line bg-surface-sunken text-ink-2 hover:border-line-strong hover:text-ink',
                          revealed && isAnswer && 'border-ok bg-ok-soft text-ok',
                          revealed && isChosen && !isAnswer && 'border-bad bg-bad-soft text-bad',
                          revealed && !isAnswer && !isChosen && 'border-line bg-surface text-ink-3 opacity-60'
                        )}
                      >
                        <span
                          className={cn(
                            'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border font-mono text-caption font-semibold',
                            !revealed && 'border-line-strong bg-surface text-ink-2',
                            revealed && isAnswer && 'border-ok bg-ok text-ok-ink',
                            revealed && isChosen && !isAnswer && 'border-bad bg-bad text-bad-ink',
                            revealed && !isAnswer && !isChosen && 'border-line bg-surface-sunken text-ink-3'
                          )}
                        >
                          {lbl}
                        </span>
                        <LookupableText
                          text={o.content}
                          clickLookup
                          className={cn(
                            'max-w-[68ch] flex-1 font-serif text-reading-option leading-[1.68]',
                            revealed && isAnswer ? 'font-medium text-ok' : 'text-ink-2'
                          )}
                        />
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}

            {/* 选词填空 15 词库 */}
            {current.passageType === 'banked_cloze' && (
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {current.wordBank.map((wb) => {
                  const lbl = wb.label.toUpperCase()
                  const isChosen = selected === lbl
                  const isAnswer = lbl === current.answerLabel
                  return (
                    <button
                      key={lbl}
                      type="button"
                      disabled={revealed}
                      onClick={() => choose(lbl)}
                      className={cn(
                        'flex items-center gap-2 rounded-ctl border px-3 py-2 text-left text-fine transition-colors',
                        !revealed &&
                          'cursor-pointer border-line bg-surface-sunken text-ink-2 hover:border-accent hover:text-ink',
                        revealed && isAnswer && 'border-ok bg-ok-soft font-semibold text-ok',
                        revealed && isChosen && !isAnswer && 'border-bad bg-bad-soft text-bad',
                        revealed && !isAnswer && !isChosen && 'border-line bg-surface text-ink-3 opacity-60'
                      )}
                    >
                      <span className="font-mono font-semibold">{lbl})</span>
                      <span className="font-serif text-reading-option break-words">{wb.word}</span>
                    </button>
                  )
                })}
              </div>
            )}

            {/* 长篇匹配段落字母选择 */}
            {current.passageType === 'matching' && (
              <div className="mt-4 flex flex-wrap gap-2">
                {(paragraphLabels.length > 0
                  ? paragraphLabels
                  : ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']
                ).map((lbl) => {
                  const isChosen = selected === lbl
                  const isAnswer = lbl === current.answerLabel
                  return (
                    <button
                      key={lbl}
                      type="button"
                      disabled={revealed}
                      onClick={() => choose(lbl)}
                      className={cn(
                        'flex h-10 min-w-10 items-center justify-center rounded-ctl border px-3 font-mono text-body font-semibold transition-colors',
                        !revealed &&
                          'cursor-pointer border-line bg-surface-sunken text-ink-2 hover:border-accent hover:text-accent',
                        revealed && isAnswer && 'border-ok bg-ok text-ok-ink',
                        revealed && isChosen && !isAnswer && 'border-bad bg-bad text-bad-ink',
                        revealed && !isAnswer && !isChosen && 'border-line bg-surface text-ink-3 opacity-55'
                      )}
                    >
                      {lbl}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {revealed && (
            <div className="rise-subtle space-y-4 border-t border-line bg-surface-sunken/50 px-5 py-4">
              <div className="grid grid-cols-1 gap-3 border-b border-line pb-4 sm:grid-cols-2">
                <div className="flex items-center gap-2.5">
                  {isCorrect ? (
                    <CheckCircleIcon size="md" className="shrink-0 text-ok" />
                  ) : (
                    <AlertCircleIcon size="md" className="shrink-0 text-bad" />
                  )}
                  <div>
                    <div className="text-caption text-ink-3">你的作答</div>
                    <div
                      className={cn(
                        'font-mono text-body font-semibold',
                        isCorrect ? 'text-ok' : 'text-bad'
                      )}
                    >
                      {formatLabel(selected)} ·{' '}
                      {isCorrect
                        ? strictClearMode
                          ? '正确（严格模式已自动清零为已掌握）'
                          : '正确（已掌握）'
                        : strictClearMode
                          ? '错误（严格模式已打回未掌握）'
                          : '错误（待复习）'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 sm:border-l sm:border-line sm:pl-4">
                  <CheckCircleIcon size="md" className="shrink-0 text-ok" />
                  <div>
                    <div className="text-caption text-ink-3">正确答案</div>
                    <div className="font-mono text-body font-semibold text-ok">
                      {formatLabel(current.answerLabel)}
                    </div>
                  </div>
                </div>
              </div>

              {current.locateParagraphText && (
                <div className="rounded-ctl border border-accent/25 bg-surface px-3.5 py-2.5">
                  <div className="mb-1 text-micro font-semibold text-accent uppercase">
                    原文定位 · Paragraph {current.locatePara}
                  </div>
                  <p lang="en" className="font-serif text-reading leading-[1.7] text-ink">
                    {current.locateParagraphText}
                  </p>
                </div>
              )}

              {current.explanation && (
                <div className="rounded-ctl border border-line bg-surface px-3.5 py-3">
                  <MarkdownView text={current.explanation} />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {onRequestAi ? (
                  <Button
                    size="sm"
                    variant="subtle"
                    leftIcon={<SparklesIcon size="xs" />}
                    onClick={() => onRequestAi(current)}
                  >
                    AI 深度精讲
                  </Button>
                ) : (
                  <span />
                )}
                <Button variant="primary" rightIcon={<ArrowRightIcon size="xs" />} onClick={next}>
                  {index + 1 >= total ? '完成重做' : '下一题'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Surface>
    </ReviewSessionShell>
  )
}
