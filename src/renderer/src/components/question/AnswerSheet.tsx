import { useState } from 'react'
import type { SectionCode } from '@shared/types/domain'
import type { AnswerRecord } from '../../stores/attempt.store'
import { Button, ChevronRightIcon, Collapsible, Dialog, InlineAlert, Surface } from '../ui'
import { cn } from '../../lib/cn'

export interface AnswerSheetItem {
  index: number
  /** 题目主键，answers 的 key */
  questionId: number
  qNo: number
  section: SectionCode
}

interface AnswerSheetProps {
  items: AnswerSheetItem[]
  answers: Record<number, AnswerRecord>
  currentIndex: number
  submitting: boolean
  /** 交卷失败时的提示（如重复交卷的 [CONFLICT]） */
  submitError: string | null
  /** 是否为全真模考模式 */
  isMock?: boolean
  /** 音频是否已播完 */
  isAudioEnded?: boolean
  /** 外部触发打开交卷弹窗（如音频播完自动弹出） */
  forceOpenConfirm?: boolean
  /** 关闭弹窗回调 */
  onCloseConfirm?: () => void
  onJump: (index: number) => void
  onSubmit: () => void
}

/**
 * 答题卡：25 题网格 + 统计 + 原生 <Dialog> 交卷确认。
 *
 * 纯展示组件，不持有任何作答数据 —— 数据源只有 `attempt.store`，
 * 这样「已答 / 未答 / 标记」三态永远与 store 一致，不会出现副本不同步。
 */
export default function AnswerSheet({
  items,
  answers,
  currentIndex,
  submitting,
  submitError,
  isMock = false,
  isAudioEnded = false,
  forceOpenConfirm = false,
  onCloseConfirm,
  onJump,
  onSubmit
}: AnswerSheetProps): React.JSX.Element {
  const [internalConfirming, setInternalConfirming] = useState(false)
  const [gridOpen, setGridOpen] = useState(true)
  const isConfirming = forceOpenConfirm || internalConfirming

  const handleCloseConfirm = (): void => {
    setInternalConfirming(false)
    onCloseConfirm?.()
  }

  const total = items.length
  let answered = 0
  let flagged = 0
  for (const item of items) {
    const record = answers[item.questionId]
    if (record?.selectedLabel) answered += 1
    if (record?.flagged) flagged += 1
  }
  const unanswered = total - answered

  const confirmTitle =
    isMock && isAudioEnded
      ? '音频播放完毕，请确认并提交答卷'
      : isMock && !isAudioEnded
        ? '提前交卷将无法继续播放音频，确认交卷吗？'
        : unanswered > 0
          ? `还有 ${unanswered} 题未作答，确认交卷？`
          : '确认交卷？'

  const confirmDescription =
    isMock && !isAudioEnded
      ? `模考未完，提前交卷后无法回放。${unanswered > 0 ? `当前仍有 ${unanswered} 题未作答。` : ''}`
      : '交卷后立即判分，未作答的题按答错计入正确率，但不会进错题本。'

  return (
    <Surface elevation="raised" padding="none">
      <button
        type="button"
        aria-expanded={gridOpen}
        onClick={() => setGridOpen((v) => !v)}
        className="group flex w-full cursor-pointer items-center justify-between gap-2 border-b border-line px-5 py-3 text-left transition-colors hover:bg-surface-sunken/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <div className="flex items-center gap-2">
          <ChevronRightIcon
            size="sm"
            className={cn(
              'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
              gridOpen && 'rotate-90'
            )}
          />
          <h2 className="text-body font-semibold text-ink group-hover:text-accent">答题卡</h2>
        </div>
        <div className="flex items-center gap-3 font-mono text-caption tnum">
          <span className="text-ink">
            已答 {answered} <span className="text-ink-3">/ {total}</span>
          </span>
          <span className="text-warn">标记 {flagged}</span>
          <span
            className={cn(
              'rounded-pill border px-2 py-0.5 font-sans text-micro transition-colors',
              gridOpen
                ? 'border-line bg-surface-sunken/60 text-ink-3'
                : 'border-accent/35 bg-accent-soft/75 font-medium text-accent'
            )}
          >
            {gridOpen ? '收起' : '展开'}
          </span>
        </div>
      </button>

      <Collapsible open={gridOpen}>
        <div className="px-5 py-4">
        <div className="grid grid-cols-5 gap-2">
          {items.map((item) => {
            const record = answers[item.questionId]
            const isAnswered = Boolean(record?.selectedLabel)
            const isFlagged = Boolean(record?.flagged)
            const isCurrent = item.index === currentIndex

            return (
              <button
                key={item.index}
                type="button"
                onClick={() => onJump(item.index)}
                aria-label={`第 ${item.qNo} 题${isAnswered ? '，已作答' : '，未作答'}${
                  isFlagged ? '，已标记' : ''
                }`}
                aria-current={isCurrent ? 'true' : undefined}
                className={cn(
                  'relative flex h-9 items-center justify-center rounded-ctl border font-mono text-caption font-semibold tnum transition-[transform,color,background-color,border-color] duration-150 motion-safe:active:scale-95',
                  isAnswered
                    ? 'border-accent bg-accent text-accent-ink hover:bg-accent-hover'
                    : 'border-line bg-surface-sunken text-ink-3 hover:border-line-strong hover:text-ink',
                  isCurrent && 'outline-2 outline-focus outline-offset-2'
                )}
              >
                {item.qNo}
                {isFlagged && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute top-1 right-1 h-2 w-2 rounded-pill bg-warn ring-1',
                      isAnswered ? 'ring-surface shadow-sm' : 'ring-surface-sunken'
                    )}
                  />
                )}
              </button>
            )
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-ink-3">
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-xs bg-accent" />
            已答
          </span>
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 rounded-xs border border-line bg-surface-sunken"
            />
            未答
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-pill bg-warn" />
            标记
          </span>
        </div>
        </div>
      </Collapsible>

      <div className="border-t border-line px-5 py-3">
        {submitError && (
          <InlineAlert tone="bad" className="mb-2">
            {submitError}
          </InlineAlert>
        )}

        <Button
          variant="primary"
          className="h-10 w-full"
          disabled={submitting}
          onClick={() => setInternalConfirming(true)}
        >
          {submitting ? '提交中…' : '交卷'}
        </Button>
      </div>

      <Dialog
        open={isConfirming}
        onClose={handleCloseConfirm}
        size="sm"
        title={confirmTitle}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={handleCloseConfirm}>
              {isAudioEnded ? '查看答题卡' : '再检查一下'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                handleCloseConfirm()
                onSubmit()
              }}
            >
              确认交卷
            </Button>
          </>
        }
      >
        <p className="text-fine leading-relaxed text-ink-2">{confirmDescription}</p>
      </Dialog>
    </Surface>
  )
}
