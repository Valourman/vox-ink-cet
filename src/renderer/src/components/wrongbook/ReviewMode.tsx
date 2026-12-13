import { useCallback, useEffect, useRef, useState } from 'react'
import type { WrongBookItem } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import { cn } from '../../lib/cn'
import { setForegroundAudioActive } from '../../lib/audio-ducking'
import { formatClockMs } from '../../lib/format'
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
  Button,
  CheckCircleIcon,
  Kbd,
  PauseIcon,
  PlayIcon,
  Surface,
  VolumeIcon,
  toast
} from '../ui'
import AiExplanation from '../ai/AiExplanation'
import LookupableText, { isRecentWordLookupInteraction } from '../vocab/LookupableText'
import {
  ReviewEmptyShell,
  ReviewFinishedShell,
  ReviewSessionShell
} from './ReviewSessionShell'
import { deriveWrongItemMeta } from './derive'
import type { WrongBookPatch } from './m4-api'

/** 解析字段当前 domain 未定义，预留可选：后端未来带上即可直接显示。 */
type ReviewQuestion = WrongBookItem & { explanation?: string | null }

/**
 * 快速复习：页内卡片模式，逐题作答即时判定。
 * 刻意绕开已验收的作答事务——不建 attempt、不调 attempt:submit、不改 wrong_count，
 * 只把 mastered 按结果落库（答对 2 / 答错 0）。
 */
export function ReviewMode({
  questions,
  strictClearMode = false,
  onExit,
  onUpdate,
  onOpenSettings
}: {
  questions: ReviewQuestion[]
  strictClearMode?: boolean
  onExit: () => void
  onUpdate: (questionId: number, patch: WrongBookPatch) => void
  onOpenSettings?: () => void
}): React.JSX.Element {
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const [results, setResults] = useState<boolean[]>([])
  const [finished, setFinished] = useState(false)
  const [clipPlaying, setClipPlaying] = useState(false)
  const [clipError, setClipError] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const startedAtRef = useRef<number>(Date.now())
  const activityRecordedRef = useRef<boolean>(false)

  useEffect(() => {
    setForegroundAudioActive('wrongbook', clipPlaying && !finished)
    return () => {
      setForegroundAudioActive('wrongbook', false)
    }
  }, [clipPlaying, finished])

  useEffect(() => {
    if (!finished || activityRecordedRef.current || results.length === 0) return
    activityRecordedRef.current = true
    const rightCount = results.filter(Boolean).length
    const durationMs = Math.max(0, Date.now() - startedAtRef.current)
    void window.api.wrongbook
      .recordReview({
        subject: 'listening',
        count: results.length,
        correctCount: rightCount,
        durationMs
      })
      .catch(swallow('wrongbook.recordListeningReview'))
  }, [finished, results])

  const total = questions.length
  const current = questions[index]
  const revealed = selected !== null

  const clipStartSec = Math.max(0, (current?.audioStartMs ?? 0) / 1000)
  const clipEndSec =
    current?.audioEndMs != null && current.audioEndMs > (current.audioStartMs ?? 0)
      ? current.audioEndMs / 1000
      : null

  const stopClip = useCallback((): void => {
    const audio = audioRef.current
    if (audio) {
      audio.pause()
    }
    setClipPlaying(false)
  }, [])

  useEffect(() => {
    const audio = audioRef.current
    if (audio) {
      audio.pause()
    }
    setClipPlaying(false)
    setClipError(null)
    return () => {
      if (audio) {
        audio.pause()
      }
      setForegroundAudioActive('wrongbook', false)
    }
  }, [current?.questionId, finished])

  const handleToggleClip = useCallback((): void => {
    if (!current?.audioUrl) return
    const audio = audioRef.current
    if (!audio) return

    if (clipPlaying) {
      stopClip()
      return
    }

    setClipError(null)
    const startAndPlay = (): void => {
      try {
        if (
          Math.abs(audio.currentTime - clipStartSec) > 0.3 ||
          (clipEndSec !== null && audio.currentTime >= clipEndSec)
        ) {
          audio.currentTime = clipStartSec
        }
      } catch {
        // 某些解码器在 metadata 未就绪时拒绝 seek，由 onLoadedMetadata 兜底
      }
      void audio
        .play()
        .then(() => {
          setClipPlaying(true)
        })
        .catch(() => {
          setClipPlaying(false)
          setClipError('原音片段播放失败，请检查音频文件')
          toast.error('原音片段播放失败，请检查音频文件')
        })
    }

    if (audio.readyState >= 1) {
      startAndPlay()
    } else {
      const onMeta = (): void => {
        audio.removeEventListener('loadedmetadata', onMeta)
        startAndPlay()
      }
      audio.addEventListener('loadedmetadata', onMeta)
      audio.load()
    }
  }, [current?.audioUrl, clipPlaying, clipStartSec, clipEndSec, stopClip])

  const choose = useCallback(
    (label: string): void => {
      if (!current || revealed) return
      const correct = label === current.answerLabel
      setSelected(label)
      setResults((prev) => [...prev, correct])
      onUpdate(current.questionId, { mastered: correct ? 2 : 0, source: 'review' })
    },
    [current, revealed, onUpdate]
  )

  const next = useCallback((): void => {
    if (index + 1 >= total) {
      setFinished(true)
    } else {
      setIndex((i) => i + 1)
      setSelected(null)
    }
  }, [index, total])

  // 键盘快捷键：A–D 选择，揭示后下一题，退出快捷键（带录制态/弹窗/Popover/输入框守卫）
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

      if (!revealed && current) {
        const upper = event.key.toUpperCase()
        if (current.options.some((o) => o.label === upper)) {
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
        title="当前筛选下没有可复习的错题"
        hint="请返回错题本调整筛选条件，或先完成真题练习。"
        backLabel="返回错题列表"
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
        ringLabel="快速复习正确率"
        badgeText="快速复习完成"
        summaryHint={
          strictClearMode
            ? '严格模式：答对错题已自动清零为「已掌握」，答错已打回「未掌握」'
            : '错题掌握度已按本次作答结果同步更新（答对已标为「已掌握」，答错标为「未掌握」）'
        }
        backLabel="返回错题列表"
        onExit={onExit}
      />
    )
  }

  const isCorrect = selected === current.answerLabel
  const meta = deriveWrongItemMeta(current)
  const nextLabel = getEffectiveShortcutLabel('wrongbook.next', customShortcuts, '')
  const nextCustomized = isShortcutCustomized('wrongbook.next', customShortcuts)
  const exitLabel = getEffectiveShortcutLabel('wrongbook.exit', customShortcuts, '')

  return (
    <ReviewSessionShell
      title="快速复习"
      exitLabel="退出复习"
      index={index}
      total={total}
      onExit={onExit}
      hints={
        <>
          <span className="flex items-center gap-1">
            <Kbd>A</Kbd>–<Kbd>D</Kbd> 作答
          </span>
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
              {meta.level} · Section {current.section} · {meta.typeLabel}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {current.audioUrl && (
              <Button
                size="xs"
                variant={clipPlaying ? 'primary' : 'outline'}
                leftIcon={clipPlaying ? <PauseIcon size="xs" /> : <PlayIcon size="xs" />}
                onClick={handleToggleClip}
                aria-label={clipPlaying ? '暂停原音片段' : '播放原音片段'}
                title={
                  current.audioStartMs != null &&
                  current.audioEndMs != null &&
                  current.audioEndMs > current.audioStartMs
                    ? `原音区间 ${formatClockMs(current.audioStartMs)}–${formatClockMs(current.audioEndMs)}`
                    : '播放所属原音'
                }
              >
                {clipPlaying ? '暂停原音' : '重听原音'}
                {current.audioStartMs != null &&
                  current.audioEndMs != null &&
                  current.audioEndMs > current.audioStartMs && (
                    <span className="tnum ml-1 font-mono opacity-80">
                      {formatClockMs(current.audioStartMs)}–{formatClockMs(current.audioEndMs)}
                    </span>
                  )}
              </Button>
            )}
            <span className="tnum font-mono text-caption text-ink-3">
              历史错 {current.wrongCount} 次
            </span>
          </div>
        </div>

        <div className="px-5 py-5">
          {current.audioUrl && (
            <audio
              key={`audio-${current.questionId}`}
              ref={audioRef}
              src={current.audioUrl}
              preload="metadata"
              className="hidden"
              onTimeUpdate={(e) => {
                if (clipEndSec !== null && e.currentTarget.currentTime >= clipEndSec) {
                  e.currentTarget.pause()
                  try {
                    e.currentTarget.currentTime = clipStartSec
                  } catch {
                    // ignore
                  }
                  setClipPlaying(false)
                }
              }}
              onEnded={() => setClipPlaying(false)}
              onError={() => {
                setClipPlaying(false)
                setClipError('原音片段读取失败，请检查音频素材')
              }}
            />
          )}

          {clipError && (
            <p className="mb-3 flex items-center gap-1.5 rounded-ctl border border-bad/30 bg-bad-soft px-3 py-2 text-caption text-bad">
              <VolumeIcon size="xs" className="shrink-0" />
              <span>{clipError}</span>
            </p>
          )}

          {current.stem ? (
            <p className="max-w-[68ch] text-reading leading-[1.68] text-ink">
              <LookupableText text={current.stem} questionId={current.questionId} clickLookup />
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-surface-sunken px-3 py-2 text-fine text-ink-3">
              <span>
                {current.audioUrl
                  ? '本题题干在音频中朗读，可点击右上或右侧按钮重听原音片段（点击英文可查词）'
                  : '本题题干在音频中朗读，请根据选项回顾记忆（点击英文可查词）'}
              </span>
              {current.audioUrl && (
                <Button
                  size="xs"
                  variant={clipPlaying ? 'primary' : 'subtle'}
                  leftIcon={clipPlaying ? <PauseIcon size="xs" /> : <PlayIcon size="xs" />}
                  onClick={handleToggleClip}
                >
                  {clipPlaying ? '暂停' : '听原音'}
                </Button>
              )}
            </div>
          )}

          <ul role="radiogroup" aria-label={`第 ${current.qNo} 题选项`} className="mt-4 space-y-2">
            {current.options.map((o) => {
              const isChosen = selected === o.label
              const isAnswer = o.label === current.answerLabel
              const handleRowClick = (): void => {
                if (revealed) return
                const selText = window.getSelection()?.toString().trim()
                if ((selText && selText.length > 0) || isRecentWordLookupInteraction()) {
                  return
                }
                choose(o.label)
              }
              return (
                <li key={o.label}>
                  <div
                    role="radio"
                    tabIndex={revealed ? -1 : 0}
                    aria-checked={isChosen}
                    aria-disabled={revealed}
                    onClick={handleRowClick}
                    onKeyDown={(e) => {
                      if (!revealed && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        choose(o.label)
                      }
                    }}
                    className={cn(
                      'flex min-h-11 w-full items-start gap-3 rounded-ctl border p-3 text-left transition-[transform,color,background-color,border-color] duration-[var(--dur-fast)]',
                      !revealed &&
                        'cursor-pointer border-line bg-surface-sunken text-ink-2 hover:border-line-strong hover:text-ink motion-safe:active:scale-[0.995]',
                      revealed && isAnswer && 'border-ok bg-ok-soft text-ok',
                      revealed && isChosen && !isAnswer && 'border-bad bg-bad-soft text-bad',
                      revealed &&
                        !isAnswer &&
                        !isChosen &&
                        'border-line bg-surface text-ink-3 opacity-60'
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
                      {o.label}
                    </span>
                    <LookupableText
                      text={o.content}
                      questionId={current.questionId}
                      clickLookup
                      className={cn(
                        'max-w-[68ch] flex-1 text-reading leading-[1.68]',
                        revealed && isAnswer ? 'font-medium text-ok' : 'text-ink-2'
                      )}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        </div>

        {revealed && (
          <div className="rise-subtle border-t border-line bg-surface-sunken/50 px-5 py-4 space-y-4">
            {/* 双栏对比：你的作答 vs 正确答案（颜色 + 图标 + 文字） */}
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
                    {selected} ·{' '}
                    {isCorrect
                      ? strictClearMode
                        ? '回答正确（严格模式已自动清零为已掌握）'
                        : '回答正确（已标为已掌握）'
                      : strictClearMode
                        ? '回答错误（严格模式已打回未掌握）'
                        : '回答错误（已重置为未掌握）'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 sm:border-l sm:border-line sm:pl-4">
                <CheckCircleIcon size="md" className="shrink-0 text-ok" />
                <div>
                  <div className="text-caption text-ink-3">正确答案</div>
                  <div className="font-mono text-body font-semibold text-ok">
                    {current.answerLabel}
                  </div>
                </div>
              </div>
            </div>

            {current.explanation && (
              <p className="selectable max-w-[68ch] whitespace-pre-wrap text-body leading-[1.68] text-ink-2">
                {current.explanation}
              </p>
            )}

            <AiExplanation
              questionId={current.questionId}
              selectedLabel={selected}
              onOpenSettings={onOpenSettings}
            />

            <div className="flex justify-end pt-1">
              <Button
                variant="primary"
                rightIcon={<ArrowRightIcon size="xs" />}
                onClick={next}
              >
                {index + 1 >= total ? '完成复习' : '下一题'}
              </Button>
            </div>
          </div>
        )}
        </div>
      </Surface>
    </ReviewSessionShell>
  )
}
