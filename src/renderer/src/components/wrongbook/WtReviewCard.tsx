import { useState } from 'react'
import { stripGradingMetaBlock } from '@shared/grading-meta-strip'
import type { MasteredLevel } from '@shared/types/domain'
import {
  WT_REVIEW_PRESET_TAGS,
  type WtReviewItem,
  type WtReviewUpdate
} from '@shared/types/wrongbook'
import {
  Badge,
  Button,
  ChevronDownIcon,
  ChevronRightIcon,
  IconButton,
  MarkdownView,
  Surface,
  Tabs,
  type BadgeTone,
  type TabItem
} from '../ui'
import LookupableText from '../vocab/LookupableText'
import { Segmented, type SegmentedOption } from './Segmented'
import { WrongCardMetaEditor, formatWrongShortDate } from './WrongCardMetaEditor'

export type WtReviewPatchInput = WtReviewUpdate | ((current: WtReviewItem) => WtReviewUpdate)

type ViewPane = 'draft' | 'feedback' | 'reference'

const PRESET_TAGS: readonly string[] = WT_REVIEW_PRESET_TAGS

const STATUS_OPTIONS: SegmentedOption<MasteredLevel>[] = [
  { label: '待复盘', value: 0 },
  { label: '复盘中', value: 1 },
  { label: '已复盘', value: 2 }
]

const shortDate = formatWrongShortDate

function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return ''
  const sec = Math.round(ms / 1000)
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return m > 0 ? `${m}分${s}秒` : `${s}秒`
}

function scoreTone(score: number | null): BadgeTone {
  if (score === null) return 'neutral'
  if (score < 63.9) return 'bad'
  if (score < 74.6) return 'warn'
  return 'ok'
}

function scoreLabel(item: WtReviewItem): string {
  if (item.aiScore === null) return '待评分'
  const suffix = item.aiModel ? 'AI 评分' : item.fromMock ? '模考自评' : '评分'
  return `${item.aiScore.toFixed(1)} / 106.5 · ${suffix}`
}

export function WtReviewCard({
  item,
  expanded,
  collapsible,
  onToggle,
  onUpdate,
  onGoWt,
  onOpenWtSet
}: {
  item: WtReviewItem
  expanded: boolean
  collapsible: boolean
  onToggle: () => void
  onUpdate: (submissionId: number, patch: WtReviewPatchInput) => void
  onGoWt?: () => void
  onOpenWtSet?: (setKey: string) => void
}): React.JSX.Element {
  const [pane, setPane] = useState<ViewPane>(item.aiFeedback ? 'feedback' : 'draft')
  const [showPrompt, setShowPrompt] = useState(true)
  const [showRefZh, setShowRefZh] = useState(false)

  const isWriting = item.taskType === 'writing'
  const update = (input: WtReviewPatchInput): void => onUpdate(item.submissionId, input)

  const paneItems: TabItem<ViewPane>[] = [
    { value: 'draft', label: '我的原稿' },
    {
      value: 'feedback',
      label: item.aiFeedback ? 'AI 批改诊断' : 'AI 批改诊断（暂无）'
    },
    { value: 'reference', label: isWriting ? '参考范文' : '参考译文' }
  ]

  // 折叠态摘要行
  if (!expanded) {
    const statusLabel = item.status === 2 ? '已复盘' : item.status === 1 ? '复盘中' : '待复盘'
    const statusTone = item.status === 2 ? 'ok' : item.status === 1 ? 'brand' : 'warn'
    return (
      <Surface elevation="flat" padding="none" className="px-4 py-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={false}
          className="flex min-h-7 w-full cursor-pointer items-center gap-2.5 text-left"
        >
          <Badge tone={isWriting ? 'sectionA' : 'sectionB'}>{isWriting ? '写作' : '翻译'}</Badge>
          <span className="min-w-0 flex-1 truncate text-fine text-ink-2">
            {item.title}
            {item.topicSummary ? ` · ${item.topicSummary}` : ''}
          </span>
          {item.aiScore !== null && (
            <Badge tone={scoreTone(item.aiScore)} className="tnum font-mono">
              {item.aiScore.toFixed(1)}
            </Badge>
          )}
          <Badge tone={statusTone}>{statusLabel}</Badge>
          <ChevronRightIcon size="sm" className="shrink-0 text-ink-3" />
        </button>
      </Surface>
    )
  }

  return (
    <Surface elevation="raised" padding="none">
      {/* 第 1 层：元数据顶栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Badge tone={isWriting ? 'sectionA' : 'sectionB'}>
            {item.level === 'CET4' ? 'CET-4' : 'CET-6'} · {isWriting ? '写作' : '翻译'}
          </Badge>
          <span className="truncate text-fine font-semibold text-ink">{item.title}</span>
          {item.topicSummary && (
            <span className="truncate text-caption text-ink-3">{item.topicSummary}</span>
          )}
          <Badge tone={scoreTone(item.aiScore)} className="tnum font-mono">
            {scoreLabel(item)}
          </Badge>
          <Badge tone={item.fromMock ? 'warn' : 'neutral'}>
            {item.fromMock ? '全真模考' : '专项练习'}
          </Badge>
          <span className="tnum font-mono text-caption text-ink-3">
            {item.wordCount} 词
            {formatDuration(item.durationMs) ? ` · ${formatDuration(item.durationMs)}` : ''}
          </span>
          <span className="tnum font-mono text-caption text-ink-3">
            {shortDate(item.updatedAt)}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {collapsible && (
            <IconButton size="sm" label="收起卡片" onClick={onToggle}>
              <ChevronDownIcon size="sm" />
            </IconButton>
          )}
          <Segmented
            size="sm"
            aria-label="写译复盘状态"
            options={STATUS_OPTIONS}
            value={item.status}
            onChange={(v) => update({ status: v })}
          />
        </div>
      </div>

      {/* 第 2 层：三视图对照区 */}
      <div className="border-b border-line px-4 pt-2 pb-4">
        <Tabs<ViewPane>
          aria-label="写译内容视图"
          items={paneItems}
          value={pane}
          onChange={setPane}
        />

        <div className="mt-3.5">
          {pane === 'draft' && (
            <div className="space-y-3">
              {item.promptText && (
                <div className="rounded-ctl border border-line bg-surface-sunken/60 px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-micro font-semibold tracking-wider text-ink-3 uppercase">
                      {isWriting ? '题目要求 (Directions)' : `翻译原文${item.category ? ` · ${item.category}` : ''}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowPrompt((v) => !v)}
                      className="text-caption text-accent hover:underline"
                    >
                      {showPrompt ? '收起题面' : '展开题面'}
                    </button>
                  </div>
                  {showPrompt && (
                    <div className="mt-1.5 space-y-1.5">
                      <p className="whitespace-pre-wrap text-fine leading-relaxed text-ink-2">
                        {item.promptText}
                      </p>
                      {item.openingSentence && (
                        <p className="rounded-xs border border-accent/25 bg-accent-soft/40 px-2.5 py-1.5 font-serif text-fine text-ink">
                          <span className="mr-1.5 font-sans text-caption font-medium text-accent">
                            给定首句：
                          </span>
                          {item.openingSentence}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-ctl border border-line bg-surface px-4 py-3">
                <div className="mb-1.5 flex items-center justify-between text-caption text-ink-3">
                  <span>我的作答原稿</span>
                  <span className="tnum font-mono">共 {item.wordCount} 词</span>
                </div>
                <p
                  lang="en"
                  className="selectable whitespace-pre-wrap font-serif text-reading leading-[1.78] text-ink"
                >
                  {item.userContent}
                </p>
              </div>
            </div>
          )}

          {pane === 'feedback' && (
            <div>
              {item.aiFeedback ? (
                <div className="rounded-ctl border border-line bg-surface px-4 py-3.5">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2 text-caption text-ink-3">
                    <span>AI 阅卷红笔精批与升格建议</span>
                    {item.aiModel && <span className="font-mono">{item.aiModel}</span>}
                  </div>
                  <MarkdownView text={stripGradingMetaBlock(item.aiFeedback)} />
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2.5 rounded-ctl border border-dashed border-line-strong bg-surface-sunken/40 px-4 py-8 text-center">
                  <p className="text-fine font-medium text-ink-2">该作答尚未进行 AI 批改</p>
                  <p className="max-w-md text-caption text-ink-3">
                    可先切到「{isWriting ? '参考范文' : '参考译文'}」自行对照复盘，或前往写作翻译工作台请求 AI 逐句批改打分。
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <Button size="xs" variant="outline" onClick={() => setPane('reference')}>
                      查看{isWriting ? '参考范文' : '参考译文'}
                    </Button>
                    {(onOpenWtSet || onGoWt) && (
                      <Button
                        size="xs"
                        variant="primary"
                        onClick={() => {
                          if (onOpenWtSet && item.setKey) {
                            onOpenWtSet(item.setKey)
                          } else {
                            onGoWt?.()
                          }
                        }}
                      >
                        前往写作翻译
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {pane === 'reference' && (
            <div className="space-y-3">
              {item.referenceText ? (
                <div className="rounded-ctl border border-ok/30 bg-surface px-4 py-3.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-micro font-semibold tracking-wider text-ok uppercase">
                      {isWriting ? '官方高分参考范文（点击英文可查词）' : '权威参考译文（点击英文可查词）'}
                    </span>
                    {item.referenceZh && (
                      <button
                        type="button"
                        onClick={() => setShowRefZh((v) => !v)}
                        className="text-caption text-accent hover:underline"
                      >
                        {showRefZh ? '隐藏中文参考' : '查看中文对照'}
                      </button>
                    )}
                  </div>
                  <p
                    lang="en"
                    className="selectable whitespace-pre-wrap font-serif text-reading leading-[1.78] text-ink"
                  >
                    <LookupableText text={item.referenceText} clickLookup />
                  </p>
                  {showRefZh && item.referenceZh && (
                    <p className="mt-3 whitespace-pre-wrap border-t border-line pt-3 text-fine leading-relaxed text-ink-3">
                      {item.referenceZh}
                    </p>
                  )}
                </div>
              ) : (
                <p className="rounded-ctl border border-line bg-surface-sunken px-3.5 py-4 text-center text-fine text-ink-3">
                  暂未找到对应套卷的参考范文数据
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 第 3 层：短板标签与复盘笔记 */}
      <div className="px-4 py-3.5">
        <WrongCardMetaEditor
          tags={item.tags}
          presetTags={PRESET_TAGS}
          note={item.note}
          notePlaceholder="记录句式升格要点、常见语法失分点或高频表达积累…"
          emptyNoteText="添加写译复盘笔记…"
          tagInputAriaLabel="自定义写译短板标签"
          noteInputAriaLabel="写译复盘笔记"
          onToggleTag={(t) =>
            update((cur) => ({
              tags: cur.tags.includes(t) ? cur.tags.filter((x) => x !== t) : [...cur.tags, t]
            }))
          }
          onRemoveTag={(t) => update((cur) => ({ tags: cur.tags.filter((x) => x !== t) }))}
          onAddTag={(t) => update((cur) => (cur.tags.includes(t) ? {} : { tags: [...cur.tags, t] }))}
          onCommitNote={(nextNote) => update({ note: nextNote })}
        />
      </div>
    </Surface>
  )
}
