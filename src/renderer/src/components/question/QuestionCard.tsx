import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  CET4_SECTION_TITLES,
  CET6_SECTION_TITLES,
  type OptionLabel,
  type QuestionDetail,
  type QuestionOptionFocus,
  type SectionCode
} from '@shared/types/domain'
import type { AnswerRecord } from '../../stores/attempt.store'
import { useSettingsStore } from '../../stores/settings.store'
import {
  Badge,
  BookOpenIcon,
  Button,
  CloseIcon,
  CompassIcon,
  FlagIcon,
  IconButton,
  Kbd,
  SparklesIcon,
  Surface
} from '../ui'
import { cn } from '../../lib/cn'
import {
  getEffectiveShortcutLabel,
  hasOpenModal,
  isImeComposing,
  isShortcutCustomized,
  isShortcutRecording,
  isTextInputTarget,
  matchesShortcut
} from '../../lib/shortcuts'
import LookupableText, {
  isRecentWordLookupInteraction,
  markWordLookupInteraction
} from '../vocab/LookupableText'
import OptionPreviewBulb from './OptionPreviewBulb'
import type { OfflineOptionInput } from '@shared/option-preview-heuristics'

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function renderHighlightedOptionText(text: string, highlights: readonly string[]): ReactNode {
  const clean = highlights.map((h) => h.trim()).filter(Boolean)
  if (clean.length === 0) return text
  const sorted = [...clean].sort((a, b) => b.length - a.length)
  const re = new RegExp(`(${sorted.map(escapeRegExp).join('|')})`, 'gi')
  const parts: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let idx = 0
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index))
    }
    parts.push(
      <mark
        key={`hl-${idx++}`}
        className="rounded-xs bg-warn-soft px-0.5 text-ink ring-1 ring-warn/35"
      >
        {match[0]}
      </mark>
    )
    lastIndex = match.index + match[0].length
  }
  if (lastIndex === 0) return text
  if (lastIndex < text.length) parts.push(text.slice(lastIndex))
  return parts
}

export interface QuestionCardProps {
  question: QuestionDetail
  index: number
  total: number
  record: AnswerRecord | undefined
  onSelect: (label: OptionLabel) => void
  onToggleFlag: () => void
  onPrev: () => void
  onNext: () => void
  /** 试卷级别（CET4/CET6），未传时按题型自动推断 */
  level?: 'CET4' | 'CET6'
  /** 所属 Section（A/B/C），未传时按级别与题型自动推断 */
  sectionCode?: SectionCode
  /** 是否强制隐藏题干（模考模式） */
  forceHideStem?: boolean
  /** 是否允许选项辅助（非模考模式） */
  allowOptionAid?: boolean
  questionFocus?: QuestionOptionFocus
  onOpenVocabScan?: () => void
  onOpenAiPreview?: () => void
  /** 已划除干扰项集合 */
  eliminatedLabels?: Set<OptionLabel>
  /** 右键选项或 Shift+A/B/C/D 划除/还原干扰项（不触发选答） */
  onToggleEliminate?: (label: OptionLabel) => void
  /** 选项关键词荧光高亮映射 */
  optionHighlights?: Partial<Record<OptionLabel, string[]>>
  /** 拖选选项关键词加入荧光高亮 */
  onAddOptionHighlight?: (label: OptionLabel, text: string) => void
  /** 移除选项关键词高亮 */
  onRemoveOptionHighlight?: (label: OptionLabel, text: string) => void
  /** 精听态「定位原文」按钮回调 */
  onLocateEvidence?: () => void
  /** 同篇章相邻题选项（用于计算跨题高频复现主题词） */
  siblingQuestionsOptions?: ReadonlyArray<ReadonlyArray<OfflineOptionInput>>
  /** 是否禁用交互（模考/只读锁定） */
  disabled?: boolean
  /** 是否处于全真模考模式 */
  isMockMode?: boolean
}

const OPTION_LABELS: readonly OptionLabel[] = ['A', 'B', 'C', 'D'] as const

const SECTION_INDEX: Record<SectionCode, string> = {
  A: '01',
  B: '02',
  C: '03'
}

const SECTION_TONE: Record<SectionCode, 'sectionA' | 'sectionB' | 'sectionC'> = {
  A: 'sectionA',
  B: 'sectionB',
  C: 'sectionC'
}

function resolveSectionInfo(
  questionType: QuestionDetail['type'],
  level?: 'CET4' | 'CET6',
  sectionCode?: SectionCode
): { label: string; code: string; tone: 'sectionA' | 'sectionB' | 'sectionC' } {
  const resolvedLevel: 'CET4' | 'CET6' =
    level ?? (questionType === 'news' ? 'CET4' : 'CET6')

  let resolvedSection: SectionCode
  if (sectionCode) {
    resolvedSection = sectionCode
  } else if (questionType === 'news') {
    resolvedSection = 'A'
  } else if (questionType === 'long_conversation') {
    resolvedSection = resolvedLevel === 'CET4' ? 'B' : 'A'
  } else if (questionType === 'passage') {
    resolvedSection = resolvedLevel === 'CET4' ? 'C' : 'B'
  } else {
    resolvedSection = 'C'
  }

  const titles = resolvedLevel === 'CET4' ? CET4_SECTION_TITLES : CET6_SECTION_TITLES
  const shortTitle = titles[resolvedSection].replace(/^Section\s+[A-C]\s+/, '')
  return {
    label: shortTitle,
    code: `${SECTION_INDEX[resolvedSection]} · SECTION ${resolvedSection}`,
    tone: SECTION_TONE[resolvedSection]
  }
}

/**
 * 单题作答卡片。
 *
 * 键盘映射（本组件挂载期间独占，播放器的 ←/→ 跳句在答题模式下让位）：
 *   A/B/C/D → 选中该选项
 *   ← 或 J → 上一题，→ 或 K → 下一题
 */
export default function QuestionCard({
  question,
  index,
  total,
  record,
  onSelect,
  onToggleFlag,
  onPrev,
  onNext,
  level,
  sectionCode,
  forceHideStem = false,
  allowOptionAid = false,
  questionFocus,
  onOpenVocabScan,
  onOpenAiPreview,
  eliminatedLabels,
  onToggleEliminate,
  optionHighlights,
  onAddOptionHighlight,
  onRemoveOptionHighlight,
  onLocateEvidence,
  siblingQuestionsOptions,
  disabled = false,
  isMockMode = false
}: QuestionCardProps): React.JSX.Element {
  const selected = record?.selectedLabel ?? null
  const flagged = record?.flagged ?? false
  const optionRefs = useRef<(HTMLDivElement | null)[]>([])
  const [pendingHighlight, setPendingHighlight] = useState<{
    label: OptionLabel
    text: string
  } | null>(null)

  const hideStemSetting = useSettingsStore((state) => state.hideStem)
  const highlightOptionFocus = useSettingsStore((state) => state.highlightOptionFocus)
  const setHighlightOptionFocus = useSettingsStore((state) => state.setHighlightOptionFocus)
  const clickWordLookup = useSettingsStore((state) => state.clickWordLookup)
  const setClickWordLookup = useSettingsStore((state) => state.setClickWordLookup)
  const customShortcuts = useSettingsStore((state) => state.customShortcuts)
  const isStemHidden = forceHideStem || hideStemSetting
  const canShowOfflinePreview = allowOptionAid && !forceHideStem && !isMockMode && !disabled

  useEffect(() => {
    setPendingHighlight(null)
  }, [question.id])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isShortcutRecording()) return
      if (isImeComposing(event) || hasOpenModal()) return
      if (isTextInputTarget(event.target)) return

      const custom = useSettingsStore.getState().customShortcuts
      if (matchesShortcut(event, 'answering.prevQuestion', custom)) {
        event.preventDefault()
        onPrev()
        return
      }
      if (matchesShortcut(event, 'answering.nextQuestion', custom)) {
        event.preventDefault()
        onNext()
        return
      }

      if (disabled || event.metaKey || event.ctrlKey || event.altKey) return

      const upper = event.key.toUpperCase()
      if (upper === 'A' || upper === 'B' || upper === 'C' || upper === 'D') {
        event.preventDefault()
        if (event.shiftKey) {
          onToggleEliminate?.(upper as OptionLabel)
        } else {
          onSelect(upper as OptionLabel)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [disabled, onPrev, onNext, onSelect, onToggleEliminate])

  const typeInfo = resolveSectionInfo(question.type, level, sectionCode)
  const selectedOptIndex = selected
    ? question.options.findIndex((opt) => opt.label === selected)
    : -1
  const activeOptionIndex = selectedOptIndex >= 0 ? selectedOptIndex : 0
  const prevQuestionHint = isShortcutCustomized('answering.prevQuestion', customShortcuts)
    ? getEffectiveShortcutLabel('answering.prevQuestion', customShortcuts, '')
    : '← / J'
  const nextQuestionHint = isShortcutCustomized('answering.nextQuestion', customShortcuts)
    ? getEffectiveShortcutLabel('answering.nextQuestion', customShortcuts, '')
    : '→ / K'

  return (
    <Surface elevation="raised" padding="none">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-display leading-none text-ink tnum">
              {String(question.qNo).padStart(2, '0')}
            </span>
            <span className="font-mono text-caption text-ink-3 tnum">
              / {total} · {typeInfo.code}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={typeInfo.tone}>{typeInfo.label}</Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onLocateEvidence && (
            <Button
              size="xs"
              variant="subtle"
              leftIcon={<CompassIcon size="xs" />}
              onClick={onLocateEvidence}
              title="在左侧原文中定位本题证据句"
            >
              定位原文
            </Button>
          )}
          {allowOptionAid && (
            <>
              <Button
                size="xs"
                variant={highlightOptionFocus ? 'primary' : 'subtle'}
                aria-pressed={highlightOptionFocus}
                onClick={() => setHighlightOptionFocus(!highlightOptionFocus)}
                title="淡化同题共有骨架，突出差异焦点词"
              >
                差异词
              </Button>
              <Button
                size="xs"
                variant={clickWordLookup ? 'primary' : 'subtle'}
                aria-pressed={clickWordLookup}
                onClick={() => setClickWordLookup(!clickWordLookup)}
                title="点击或划选选项单词即可查词"
              >
                点词查
              </Button>
              {onOpenVocabScan && (
                <IconButton
                  label="听前生词扫盲卡"
                  variant="outline"
                  size="sm"
                  onClick={onOpenVocabScan}
                >
                  <BookOpenIcon size="sm" />
                </IconButton>
              )}
              {onOpenAiPreview && (
                <IconButton
                  label="本节 AI 选项速通"
                  variant="outline"
                  size="sm"
                  onClick={onOpenAiPreview}
                >
                  <SparklesIcon size="sm" />
                </IconButton>
              )}
            </>
          )}

          {canShowOfflinePreview && (
            <OptionPreviewBulb
              questionId={question.id}
              options={question.options}
              siblingQuestionsOptions={siblingQuestionsOptions}
              onRequestAiPreview={onOpenAiPreview}
            />
          )}

          <IconButton
            label={flagged ? '取消标记本题' : '标记本题，稍后回看'}
            active={flagged}
            disabled={disabled}
            variant="outline"
            size="sm"
            onClick={() => {
              if (!disabled) onToggleFlag()
            }}
            className={cn('shrink-0', flagged && 'border-warn/40 bg-warn-soft text-warn')}
          >
            <FlagIcon filled={flagged} size="sm" />
          </IconButton>
        </div>
      </div>

      <div className="px-5 py-4">
        {isStemHidden ? (
          <p className="rounded-ctl border border-line bg-surface-sunken px-3 py-2 text-fine text-ink-3">
            {forceHideStem
              ? '全真模考模式：题干在音频中朗读（已锁定隐藏）'
              : '考场真题模拟：题干在音频中朗读（已开启隐藏）'}
          </p>
        ) : question.stem ? (
          <p className="max-w-[68ch] text-reading leading-[1.68] text-ink">
            <LookupableText
              text={question.stem}
              questionId={question.id}
              disabled={!allowOptionAid}
              clickLookup={clickWordLookup}
            />
          </p>
        ) : (
          <p className="rounded-ctl border border-line bg-surface-sunken px-3 py-2 text-fine text-ink-3">
            题干将在音频中朗读，试卷只展示选项（点击选项或按键盘 A–D 作答）
          </p>
        )}

        <ul role="radiogroup" aria-label={`第 ${question.qNo} 题选项`} className="mt-3.5 space-y-2">
          {question.options.map((option, optIdx) => {
            const isSelected = selected === option.label
            const label = OPTION_LABELS.find((item) => item === option.label)
            const isEliminated = Boolean(label && eliminatedLabels?.has(label))
            const highlights = (label ? optionHighlights?.[label] : undefined) ?? []
            const hasHighlights = highlights.length > 0

            const handleChoose = (): void => {
              if (disabled) return
              const selText = window.getSelection()?.toString().trim()
              if ((selText && selText.length > 0) || isRecentWordLookupInteraction()) {
                return
              }
              if (label) onSelect(label)
            }

            const handleOptionMouseUp = (): void => {
              if (!label || !onAddOptionHighlight) return
              const sel = window.getSelection()
              if (!sel || sel.isCollapsed) return
              const selectedText = sel.toString().trim().replace(/\s+/g, ' ')
              if (selectedText.length >= 2 && selectedText.length <= 48) {
                setPendingHighlight({ label, text: selectedText })
              }
            }

            return (
              <li key={option.label}>
                <div
                  ref={(el) => {
                    optionRefs.current[optIdx] = el
                  }}
                  role="radio"
                  tabIndex={optIdx === activeOptionIndex ? 0 : -1}
                  aria-checked={isSelected}
                  aria-disabled={disabled || undefined}
                  onClick={handleChoose}
                  onMouseUp={handleOptionMouseUp}
                  onContextMenu={(e) => {
                    if (disabled || !label || !onToggleEliminate) return
                    e.preventDefault()
                    onToggleEliminate(label)
                  }}
                  onKeyDown={(e) => {
                    if (disabled) return
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      e.stopPropagation()
                      const count = question.options.length
                      if (count === 0) return
                      const delta = e.key === 'ArrowDown' ? 1 : -1
                      const nextIdx = (optIdx + delta + count) % count
                      optionRefs.current[nextIdx]?.focus()
                      const nextOpt = question.options[nextIdx]
                      const nextLabel = nextOpt
                        ? OPTION_LABELS.find((item) => item === nextOpt.label)
                        : undefined
                      if (nextLabel) onSelect(nextLabel)
                      return
                    }
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      e.stopPropagation()
                      if (label) onSelect(label)
                    }
                  }}
                  title={
                    onToggleEliminate
                      ? isEliminated
                        ? `右键或按 Shift+${option.label} 还原该选项`
                        : `右键或按 Shift+${option.label} 划除干扰项`
                      : undefined
                  }
                  className={cn(
                    'flex min-h-11 w-full cursor-pointer items-start gap-3 rounded-ctl border p-3 text-left transition-[transform,opacity,color,background-color,border-color] duration-[var(--dur-fast)] motion-safe:active:scale-[0.995]',
                    isSelected
                      ? 'border-accent bg-accent-soft text-ink'
                      : 'border-line bg-surface-sunken text-ink-2 hover:border-line-strong hover:text-ink',
                    isEliminated && 'opacity-45'
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border font-mono text-caption font-semibold transition-colors',
                      isSelected
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-line-strong bg-surface text-ink-2',
                      isEliminated && 'line-through'
                    )}
                  >
                    {option.label}
                  </span>
                  <div className="min-w-0 flex-1">
                    {!allowOptionAid && hasHighlights ? (
                      <span
                        lang="en"
                        className={cn(
                          'selectable block max-w-[68ch] text-reading leading-[1.68]',
                          isSelected ? 'font-medium text-ink' : 'text-ink-2',
                          isEliminated && 'line-through'
                        )}
                      >
                        {renderHighlightedOptionText(option.content, highlights)}
                      </span>
                    ) : (
                      <LookupableText
                        text={option.content}
                        questionId={question.id}
                        disabled={!allowOptionAid}
                        clickLookup={clickWordLookup}
                        highlightFocus={highlightOptionFocus}
                        focusWords={questionFocus?.focusByLabel[option.label]}
                        sharedWords={questionFocus?.sharedTokens}
                        className={cn(
                          'block max-w-[68ch] text-reading leading-[1.68]',
                          isSelected ? 'font-medium text-ink' : 'text-ink-2',
                          isEliminated && 'line-through'
                        )}
                      />
                    )}

                    {(hasHighlights ||
                      (pendingHighlight && pendingHighlight.label === label && onAddOptionHighlight)) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {highlights.map((phrase) => (
                          <span
                            key={phrase}
                            className="inline-flex items-center gap-1 rounded-xs border border-warn/40 bg-warn-soft px-1.5 py-0.5 font-mono text-micro text-ink"
                          >
                            <span>{phrase}</span>
                            {onRemoveOptionHighlight && label && (
                              <button
                                type="button"
                                aria-label={`移除高亮「${phrase}」`}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  markWordLookupInteraction()
                                  onRemoveOptionHighlight(label, phrase)
                                }}
                                className="text-ink-3 hover:text-ink"
                              >
                                <CloseIcon size={10} />
                              </button>
                            )}
                          </span>
                        ))}

                        {pendingHighlight &&
                          pendingHighlight.label === label &&
                          onAddOptionHighlight &&
                          label && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                markWordLookupInteraction()
                                onAddOptionHighlight(label, pendingHighlight.text)
                                setPendingHighlight(null)
                                window.getSelection()?.removeAllRanges()
                              }}
                              className="inline-flex items-center gap-1 rounded-xs border border-accent/45 bg-accent-soft px-2 py-0.5 text-micro font-medium text-accent transition-colors hover:bg-accent hover:text-accent-ink"
                            >
                              高亮「{pendingHighlight.text}」
                            </button>
                          )}
                      </div>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
        <Button variant="subtle" size="sm" onClick={onPrev} disabled={index === 0}>
          <span>上一题</span>
          {prevQuestionHint && <Kbd>{prevQuestionHint}</Kbd>}
        </Button>
        <Button variant="subtle" size="sm" onClick={onNext} disabled={index >= total - 1}>
          <span>下一题</span>
          {nextQuestionHint && <Kbd>{nextQuestionHint}</Kbd>}
        </Button>
      </div>
    </Surface>
  )
}
