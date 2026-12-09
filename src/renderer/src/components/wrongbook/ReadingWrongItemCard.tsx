import { useMemo, useState } from 'react'
import type { MasteredLevel, ReadingSectionCode } from '@shared/types/domain'
import {
  READING_WRONGBOOK_PRESET_TAGS,
  type ReadingWrongBookItem,
  type ReadingWrongBookUpdate
} from '@shared/types/wrongbook'
import { cn } from '../../lib/cn'
import {
  AlertCircleIcon,
  Badge,
  BookOpenIcon,
  Button,
  CheckCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Dialog,
  IconButton,
  MarkdownView,
  SparklesIcon,
  Surface
} from '../ui'
import LookupableText, { isRecentWordLookupInteraction } from '../vocab/LookupableText'
import { Segmented, type SegmentedOption } from './Segmented'
import { WrongCardMetaEditor, formatWrongShortDate } from './WrongCardMetaEditor'

export type ReadingWrongPatchInput =
  | ReadingWrongBookUpdate
  | ((current: ReadingWrongBookItem) => ReadingWrongBookUpdate)

const PRESET_TAGS: readonly string[] = READING_WRONGBOOK_PRESET_TAGS

const LEVEL_OPTIONS: SegmentedOption<MasteredLevel>[] = [
  { label: '未掌握', value: 0 },
  { label: '模糊', value: 1 },
  { label: '已掌握', value: 2 }
]

const SECTION_LABELS: Record<ReadingSectionCode, string> = {
  A: 'Section A · 选词填空',
  B: 'Section B · 长篇匹配',
  C1: 'Section C1 · 仔细阅读',
  C2: 'Section C2 · 仔细阅读'
}

const shortDate = formatWrongShortDate

export function ReadingWrongItemCard({
  item,
  expanded,
  collapsible,
  selected = false,
  strictClearMode = false,
  onToggleSelect,
  onToggle,
  onUpdate,
  onRequestAi
}: {
  item: ReadingWrongBookItem
  expanded: boolean
  collapsible: boolean
  selected?: boolean
  strictClearMode?: boolean
  onToggleSelect?: () => void
  onToggle: () => void
  onUpdate: (questionId: number, patch: ReadingWrongPatchInput) => void
  onRequestAi?: (item: ReadingWrongBookItem) => void
}): React.JSX.Element {
  const [showAnswer, setShowAnswer] = useState(false)
  const [tryPick, setTryPick] = useState<string | null>(null)
  const [showWordBank, setShowWordBank] = useState(false)
  const [showLocateZh, setShowLocateZh] = useState(false)
  const [passageModalOpen, setPassageModalOpen] = useState(false)
  const [passageShowZh, setPassageShowZh] = useState(false)

  const revealed = showAnswer || tryPick !== null
  const tryCorrect = tryPick !== null && tryPick === item.answerLabel
  const sectionTone =
    item.sectionCode === 'A'
      ? 'sectionA'
      : item.sectionCode === 'B'
        ? 'sectionB'
        : 'sectionC'

  const wordByLabel = useMemo(() => {
    const m = new Map<string, string>()
    for (const wb of item.wordBank) {
      m.set(wb.label.toUpperCase(), wb.word)
    }
    return m
  }, [item.wordBank])

  const paragraphLabels = useMemo(() => {
    const labels = item.paragraphs
      .map((p) => p.label?.trim().toUpperCase())
      .filter((l): l is string => Boolean(l))
    if (labels.length > 0) return labels
    return ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']
  }, [item.paragraphs])

  const formatAnswerText = (label: string | null): string => {
    if (!label) return '未记录'
    const upper = label.toUpperCase()
    const word = wordByLabel.get(upper)
    return word ? `${upper}) ${word}` : upper
  }

  const update = (input: ReadingWrongPatchInput): void => onUpdate(item.questionId, input)

  const handleTryPick = (label: string): void => {
    const upper = label.trim().toUpperCase()
    const ok = upper === item.answerLabel
    setTryPick(upper)
    setShowAnswer(true)
    update({
      mastered: ok ? 2 : 0,
      incrementReview: true,
      source: 'review'
    })
  }

  const resetTry = (): void => {
    setTryPick(null)
    setShowAnswer(false)
  }

  // 折叠态且未就地作答时显示一行摘要
  if (!expanded && tryPick === null) {
    const masteredLabel =
      item.mastered === 2 ? '已掌握' : item.mastered === 1 ? '模糊' : '未掌握'
    const masteredTone =
      item.mastered === 2 ? 'ok' : item.mastered === 1 ? 'warn' : 'bad'
    return (
      <Surface elevation="flat" padding="none" className="px-4 py-2.5">
        <div className="flex items-center gap-2">
          {onToggleSelect && (
            <label className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center">
              <input
                type="checkbox"
                checked={selected}
                onChange={onToggleSelect}
                aria-label={`选择第 ${item.qNo} 题`}
                className="h-4 w-4 rounded-xs border-line-strong accent-accent"
              />
            </label>
          )}
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={false}
            className="flex min-h-7 flex-1 cursor-pointer items-center gap-2.5 text-left"
          >
            <span className="tnum shrink-0 font-mono text-fine font-medium text-ink-3">
              #{String(item.qNo).padStart(2, '0')}
            </span>
            <span className="min-w-0 flex-1 truncate text-fine text-ink-2">
              {item.paperTitle} · {SECTION_LABELS[item.sectionCode]}
            </span>
            <Badge tone={masteredTone}>{masteredLabel}</Badge>
            <ChevronRightIcon size="sm" className="shrink-0 text-ink-3" />
          </button>
        </div>
      </Surface>
    )
  }

  return (
    <>
      <Surface elevation="raised" padding="none" className={cn(selected && 'border-accent/60')}>
        {/* 第 1 层：顶栏元数据 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {onToggleSelect && (
              <label className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={onToggleSelect}
                  aria-label={`选择第 ${item.qNo} 题`}
                  className="h-4 w-4 rounded-xs border-line-strong accent-accent"
                />
              </label>
            )}
            <span className="tnum font-mono text-body font-semibold text-ink">
              #{String(item.qNo).padStart(2, '0')}
            </span>
            <span className="truncate text-fine font-medium text-ink-2">{item.paperTitle}</span>
            <Badge tone={sectionTone}>
              {item.level === 'CET4' ? 'CET-4' : 'CET-6'} · {SECTION_LABELS[item.sectionCode]}
            </Badge>
            <Badge tone={item.source === 'mock' ? 'warn' : 'neutral'}>
              {item.source === 'mock' ? '全真模考' : '阅读练习'}
            </Badge>
            <Badge tone="bad" className="tnum font-mono">
              错 {item.wrongCount} 次
            </Badge>
            {item.reviewCount > 0 && (
              <span className="tnum font-mono text-caption text-ink-3">
                重练 {item.reviewCount} 次
              </span>
            )}
            <span className="tnum font-mono text-caption text-ink-3">
              {shortDate(item.lastWrongAt)}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {item.paragraphs.length > 0 && (
              <Button
                size="xs"
                variant="ghost"
                leftIcon={<BookOpenIcon size="xs" />}
                onClick={() => setPassageModalOpen(true)}
              >
                查看原文
              </Button>
            )}
            {collapsible && tryPick === null && (
              <IconButton size="sm" label="收起卡片" onClick={onToggle}>
                <ChevronDownIcon size="sm" />
              </IconButton>
            )}
            {strictClearMode ? (
              <div className="flex flex-col items-end gap-1">
                <div
                  role="group"
                  aria-label="阅读错题掌握度"
                  className="inline-flex rounded-ctl border border-line bg-surface-sunken p-0.5"
                >
                  {LEVEL_OPTIONS.map((opt) => {
                    const active = item.mastered === opt.value
                    const lockMastered = opt.value === 2 && item.mastered !== 2
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={lockMastered}
                        aria-pressed={active}
                        title={
                          lockMastered
                            ? '严格模式：需在复习/重练中答对自动清零'
                            : undefined
                        }
                        onClick={() => {
                          if (lockMastered) return
                          update({ mastered: opt.value })
                        }}
                        className={cn(
                          'rounded-xs px-2.5 py-1 text-caption font-medium transition-colors',
                          active
                            ? 'bg-surface text-accent shadow-xs'
                            : lockMastered
                              ? 'cursor-not-allowed text-ink-3/50'
                              : 'text-ink-3 hover:text-ink'
                        )}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
                {item.mastered !== 2 && (
                  <span className="text-micro text-ink-3">
                    严格模式：需在复习/重练中答对自动清零
                  </span>
                )}
              </div>
            ) : (
              <Segmented
                size="sm"
                aria-label="阅读错题掌握度"
                options={LEVEL_OPTIONS}
                value={item.mastered}
                onChange={(v) => update({ mastered: v })}
              />
            )}
          </div>
        </div>

        {/* 第 2 层：题干与就地重做区 */}
        <div className="border-b border-line px-4 py-4">
          {item.passageTitle && (
            <div className="mb-2 text-caption font-medium text-ink-3">
              篇章：{item.passageTitle}
            </div>
          )}

          <p className="max-w-[72ch] font-serif text-reading-stem leading-[1.7] text-ink">
            <LookupableText text={item.stem || `第 ${item.qNo} 题`} clickLookup />
          </p>

          {revealed && item.stemZh && (
            <p className="mt-1.5 text-fine leading-relaxed text-ink-3">{item.stemZh}</p>
          )}

          {/* Section C：四选一（支持就地点击重做，复盘态不阻断内部查词） */}
          {item.passageType === 'careful' && item.options.length > 0 && (
            <ul role="radiogroup" aria-label={`第 ${item.qNo} 题选项`} className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {item.options.map((o) => {
                const label = o.label.toUpperCase()
                const isPicked = tryPick === label
                const isAnswer = revealed && label === item.answerLabel
                const isPickedWrong = tryPick === label && label !== item.answerLabel
                const isHistoricalWrong =
                  revealed &&
                  tryPick === null &&
                  item.lastSelectedLabel === label &&
                  label !== item.answerLabel
                const handleOptionClick = (): void => {
                  if (revealed) return
                  const selText = window.getSelection()?.toString().trim()
                  if ((selText && selText.length > 0) || isRecentWordLookupInteraction()) {
                    return
                  }
                  handleTryPick(label)
                }
                return (
                  <li key={label}>
                    <div
                      role="radio"
                      tabIndex={revealed ? -1 : 0}
                      aria-checked={isPicked}
                      aria-disabled={revealed || undefined}
                      onClick={handleOptionClick}
                      onKeyDown={(e) => {
                        if (!revealed && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault()
                          handleTryPick(label)
                        }
                      }}
                      className={cn(
                        'flex w-full items-start gap-2.5 rounded-ctl border px-3 py-2 text-left transition-colors',
                        !revealed &&
                          'cursor-pointer border-line bg-surface-sunken/50 text-ink-2 hover:border-accent/50 hover:bg-surface',
                        isAnswer && 'border-ok/50 bg-ok-soft text-ok',
                        (isPickedWrong || isHistoricalWrong) && 'border-bad/45 bg-bad-soft text-bad',
                        revealed &&
                          !isAnswer &&
                          !isPickedWrong &&
                          !isHistoricalWrong &&
                          'border-line bg-surface-sunken/40 text-ink-3 opacity-75'
                      )}
                    >
                      <span
                        className={cn(
                          'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border font-mono text-micro font-semibold',
                          isAnswer
                            ? 'border-ok bg-ok text-ok-ink'
                            : isPickedWrong || isHistoricalWrong
                              ? 'border-bad bg-bad text-bad-ink'
                              : 'border-line-strong bg-surface text-ink-2'
                        )}
                      >
                        {isAnswer ? <CheckIcon size="xs" /> : label}
                      </span>
                      <LookupableText
                        text={o.content}
                        clickLookup
                        className="min-w-0 flex-1 font-serif text-reading-option leading-[1.65]"
                      />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {/* Section A：选词填空 15 词库就地重做 */}
          {item.passageType === 'banked_cloze' && item.wordBank.length > 0 && (
            <div className="mt-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-caption text-ink-3">
                  选词填空 15 词库（点击词条可就地重做检验）
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setShowWordBank((v) => !v)}
                >
                  {showWordBank || revealed ? '收起词库' : '展开 15 词库就地重做'}
                </Button>
              </div>
              {(showWordBank || revealed) && (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5">
                  {item.wordBank.map((wb) => {
                    const label = wb.label.toUpperCase()
                    const isAnswer = revealed && label === item.answerLabel
                    const isWrong =
                      revealed &&
                      ((tryPick !== null && tryPick === label) ||
                        (tryPick === null && item.lastSelectedLabel === label)) &&
                      label !== item.answerLabel
                    return (
                      <button
                        key={label}
                        type="button"
                        disabled={revealed}
                        onClick={() => handleTryPick(label)}
                        title={wb.meaningHint}
                        className={cn(
                          'flex items-center gap-1.5 rounded-ctl border px-2.5 py-1.5 text-left text-caption transition-colors',
                          !revealed &&
                            'cursor-pointer border-line bg-surface-sunken/60 text-ink-2 hover:border-accent/50 hover:text-ink',
                          isAnswer && 'border-ok bg-ok-soft font-semibold text-ok',
                          isWrong && 'border-bad bg-bad-soft font-medium text-bad',
                          revealed && !isAnswer && !isWrong && 'border-line bg-surface text-ink-3 opacity-65'
                        )}
                      >
                        <span className="font-mono font-semibold">{label})</span>
                        <span className="font-serif text-reading-option break-words">{wb.word}</span>
                        {revealed && wb.posHint && (
                          <span className="ml-auto shrink-0 text-micro text-ink-3">{wb.posHint}</span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Section B：长篇匹配段落字母就地选择 */}
          {item.passageType === 'matching' && (
            <div className="mt-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-caption text-ink-3">
                  选择匹配段落字母（可先点右上「查看原文」定位）
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {paragraphLabels.map((lbl) => {
                  const isAnswer = revealed && lbl === item.answerLabel
                  const isWrong =
                    revealed &&
                    ((tryPick !== null && tryPick === lbl) ||
                      (tryPick === null && item.lastSelectedLabel === lbl)) &&
                    lbl !== item.answerLabel
                  return (
                    <button
                      key={lbl}
                      type="button"
                      disabled={revealed}
                      onClick={() => handleTryPick(lbl)}
                      className={cn(
                        'flex min-h-8 min-w-8 items-center justify-center rounded-ctl border px-2 font-mono text-reading-option leading-none font-semibold transition-colors',
                        !revealed &&
                          'cursor-pointer border-line bg-surface-sunken text-ink-2 hover:border-accent hover:text-accent',
                        isAnswer && 'border-ok bg-ok text-ok-ink',
                        isWrong && 'border-bad bg-bad text-bad-ink',
                        revealed && !isAnswer && !isWrong && 'border-line bg-surface text-ink-3 opacity-55'
                      )}
                    >
                      {lbl}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* 第 3 层：答案对比、原文定位与内置解析 */}
        <div className="border-b border-line bg-surface-sunken/40 px-4 py-3">
          {revealed ? (
            <div className="rise-subtle space-y-3">
              {tryPick !== null && (
                <div
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-2 rounded-ctl border px-3 py-2 text-fine',
                    tryCorrect
                      ? 'border-ok/40 bg-ok-soft text-ok'
                      : 'border-bad/40 bg-bad-soft text-bad'
                  )}
                >
                  <div className="flex items-center gap-2 font-medium">
                    {tryCorrect ? (
                      <>
                        <CheckCircleIcon size="sm" />
                        <span>就地检验回答正确（{formatAnswerText(tryPick)}）· 已同步标为已掌握</span>
                      </>
                    ) : (
                      <>
                        <AlertCircleIcon size="sm" />
                        <span>
                          本次作答 {formatAnswerText(tryPick)} 仍不正确，正确答案是{' '}
                          {formatAnswerText(item.answerLabel)}
                        </span>
                      </>
                    )}
                  </div>
                  <Button size="xs" variant="ghost" onClick={resetTry}>
                    再试一次
                  </Button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-caption text-ink-3">我的误选</span>
                    <Badge tone="bad" className="font-mono">
                      {formatAnswerText(item.lastSelectedLabel)}
                    </Badge>
                  </div>
                  <div className="h-3.5 w-px bg-line" aria-hidden="true" />
                  <div className="flex items-center gap-2">
                    <span className="text-caption text-ink-3">正确答案</span>
                    <Badge tone="ok" className="gap-1 font-mono">
                      <CheckIcon size="xs" />
                      {formatAnswerText(item.answerLabel)}
                    </Badge>
                  </div>
                  {item.locatePara && (
                    <>
                      <div className="h-3.5 w-px bg-line" aria-hidden="true" />
                      <div className="flex items-center gap-1.5 text-caption text-ink-3">
                        <span>定位段落</span>
                        <Badge tone="brand" className="font-mono">
                          Paragraph {item.locatePara}
                        </Badge>
                      </div>
                    </>
                  )}
                </div>

                <Button size="xs" variant="ghost" onClick={resetTry}>
                  收起解析
                </Button>
              </div>

              {/* 定位段落原句展示 */}
              {item.locateParagraphText && (
                <div className="rounded-ctl border border-accent/25 bg-surface px-3.5 py-2.5">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-micro font-semibold tracking-wider text-accent uppercase">
                      原文定位依据 · Paragraph {item.locatePara}
                    </span>
                    {item.locateParagraphZh && (
                      <button
                        type="button"
                        onClick={() => setShowLocateZh((v) => !v)}
                        className="text-caption text-accent hover:underline"
                      >
                        {showLocateZh ? '隐藏译文' : '查看段译'}
                      </button>
                    )}
                  </div>
                  <p lang="en" className="font-serif text-reading leading-[1.72] text-ink">
                    <LookupableText text={item.locateParagraphText} clickLookup />
                  </p>
                  {showLocateZh && item.locateParagraphZh && (
                    <p className="mt-2 border-t border-line pt-2 text-fine leading-relaxed text-ink-3">
                      {item.locateParagraphZh}
                    </p>
                  )}
                </div>
              )}

              {/* 内置结构化 Markdown 解析 */}
              {item.explanation && (
                <div className="rounded-ctl border border-line bg-surface px-3.5 py-3">
                  <div className="mb-1.5 text-micro font-semibold tracking-wider text-ink-3 uppercase">
                    题目精解
                  </div>
                  <MarkdownView text={item.explanation} />
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => setShowAnswer(true)}>
                  显示答案与解析
                </Button>
                {onRequestAi && (
                  <Button
                    size="sm"
                    variant="subtle"
                    leftIcon={<SparklesIcon size="xs" />}
                    onClick={() => onRequestAi(item)}
                  >
                    AI 深度精讲
                  </Button>
                )}
              </div>
              <span className="tnum text-caption text-ink-3">
                可直接点选项就地检验，或展开查看定位依据与解析
              </span>
            </div>
          )}
        </div>

        {/* 第 4 层：标签、笔记与 AI 按钮 */}
        <div className="px-4 py-3.5">
          <WrongCardMetaEditor
            tags={item.tags}
            presetTags={PRESET_TAGS}
            note={item.note}
            notePlaceholder="记录同义替换链路、定位技巧或长难句拆解…"
            emptyNoteText="添加阅读复盘笔记…"
            tagInputAriaLabel="自定义阅读错因标签"
            noteInputAriaLabel="阅读错题笔记"
            onToggleTag={(t) =>
              update((cur) => ({
                tags: cur.tags.includes(t) ? cur.tags.filter((x) => x !== t) : [...cur.tags, t]
              }))
            }
            onRemoveTag={(t) => update((cur) => ({ tags: cur.tags.filter((x) => x !== t) }))}
            onAddTag={(t) => update((cur) => (cur.tags.includes(t) ? {} : { tags: [...cur.tags, t] }))}
            onCommitNote={(nextNote) => update({ note: nextNote })}
            tagBarRight={
              revealed && onRequestAi ? (
                <Button
                  size="xs"
                  variant="subtle"
                  leftIcon={<SparklesIcon size="xs" />}
                  onClick={() => onRequestAi(item)}
                  className="ml-auto"
                >
                  AI 深度精讲
                </Button>
              ) : undefined
            }
          />
        </div>
      </Surface>

      {/* 全篇阅读原文对照弹窗 */}
      <Dialog
        open={passageModalOpen}
        onClose={() => setPassageModalOpen(false)}
        size="lg"
        title={`${item.paperTitle} · ${SECTION_LABELS[item.sectionCode]}`}
        description={item.passageTitle || `第 ${item.qNo} 题所属阅读篇章原文（点击英文可查词）`}
        bodyClassName="max-h-[72vh] space-y-3 overflow-y-auto py-4"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPassageShowZh((v) => !v)}
            >
              {passageShowZh ? '仅看英文' : '显示双语译文'}
            </Button>
            <Button size="sm" variant="primary" onClick={() => setPassageModalOpen(false)}>
              关闭
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {item.paragraphs.map((p, idx) => {
            const isLocated =
              Boolean(item.locatePara) &&
              Boolean(p.label) &&
              p.label!.trim().toUpperCase() === item.locatePara!.trim().toUpperCase()
            return (
              <div
                key={`${p.label ?? idx}`}
                className={cn(
                  'rounded-ctl border px-4 py-3',
                  isLocated
                    ? 'border-accent/50 bg-accent-soft/40'
                    : 'border-line bg-surface-sunken/40'
                )}
              >
                {p.label && (
                  <div className="mb-1 flex items-center gap-2">
                    <Badge tone={isLocated ? 'brand' : 'neutral'} className="font-mono">
                      [{p.label}]
                    </Badge>
                    {isLocated && (
                      <span className="text-caption font-medium text-accent">本题定位段</span>
                    )}
                  </div>
                )}
                <p lang="en" className="font-serif text-reading leading-[1.75] text-ink">
                  <LookupableText text={p.textEn} clickLookup />
                </p>
                {passageShowZh && p.textZh && (
                  <p className="mt-2 border-t border-line/70 pt-2 text-fine leading-relaxed text-ink-3">
                    {p.textZh}
                  </p>
                )}
              </div>
            )
          })}
        </div>
      </Dialog>
    </>
  )
}
