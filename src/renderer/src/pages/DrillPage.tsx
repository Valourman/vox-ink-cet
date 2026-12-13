import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type {
  DrillComposeResult,
  DrillItem,
  DrillSubmitResult,
  OptionLabel,
  QuestionType,
  SectionCode
} from '@shared/types/domain'
import { call } from '../lib/ipc'
import { cn } from '../lib/cn'
import { formatClockMs } from '../lib/format'
import { playerEngine } from '../lib/player-engine'
import {
  getEffectiveShortcutLabel,
  hasOpenModal,
  hasOpenPopover,
  isImeComposing,
  isShortcutCustomized,
  isShortcutRecording,
  isTextInputTarget,
  matchesShortcut
} from '../lib/shortcuts'
import { runViewTransition } from '../lib/view-transition'
import { useAnnotationContext } from '../hooks/useAnnotationContext'
import { usePlayerStore } from '../stores/player.store'
import { useSettingsStore } from '../stores/settings.store'
import Waveform from '../components/player/Waveform'
import AiExplanation from '../components/ai/AiExplanation'
import LookupableText, { isRecentWordLookupInteraction } from '../components/vocab/LookupableText'
import { ContentContainer } from '../components/layout'
import {
  AlertCircleIcon,
  Badge,
  Button,
  CheckCircleIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Collapsible,
  Dialog,
  Divider,
  EmptyState,
  InlineAlert,
  Kbd,
  PauseIcon,
  PlayIcon,
  ProgressRing,
  SectionLabel,
  Surface,
  toast
} from '../components/ui'

interface DrillPageProps {
  initialDrill: DrillComposeResult
  onExit: () => void
  onRestart: () => void
  onOpenSettings?: () => void
}

const OPTION_LABELS: readonly OptionLabel[] = ['A', 'B', 'C', 'D'] as const

const SECTION_BADGES: Record<
  SectionCode,
  { code: string; label: string; tone: 'sectionA' | 'sectionB' | 'sectionC' }
> = {
  A: { code: '01 · SECTION A', label: 'Section A', tone: 'sectionA' },
  B: { code: '02 · SECTION B', label: 'Section B', tone: 'sectionB' },
  C: { code: '03 · SECTION C', label: 'Section C', tone: 'sectionC' }
}

const TYPE_LABELS: Record<QuestionType, string> = {
  news: '新闻报道',
  long_conversation: '长对话',
  passage: '听力篇章',
  lecture: '讲座讲话'
}

/** 隔离 currentTimeMs 订阅到末端叶组件，严禁 DrillPage 主体按帧重渲染 */
function DrillTimeCode(): React.JSX.Element {
  const currentTimeMs = usePlayerStore((s) => s.currentTimeMs)
  const durationMs = usePlayerStore((s) => s.durationMs)

  return (
    <span className="tnum font-mono text-fine text-ink-2">
      <span>{formatClockMs(currentTimeMs)}</span>
      <span className="mx-1 text-ink-3">/</span>
      <span className="text-ink-3">{formatClockMs(durationMs)}</span>
    </span>
  )
}

export default function DrillPage({
  initialDrill,
  onExit,
  onRestart,
  onOpenSettings
}: DrillPageProps): React.JSX.Element {
  const [items] = useState<DrillItem[]>(initialDrill.items)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [userAnswers, setUserAnswers] = useState<Record<number, OptionLabel>>({})
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [confirmExitOpen, setConfirmExitOpen] = useState(false)
  const [toggledDetailIds, setToggledDetailIds] = useState<Set<number>>(() => new Set())
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false)
  const [result, setResult] = useState<DrillSubmitResult | null>(null)
  const mountedRef = useRef(true)
  const submittingRef = useRef(false)
  const audioReadyUrlRef = useRef<string | null>(null)
  const optionRefs = useRef<(HTMLDivElement | null)[]>([])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      audioReadyUrlRef.current = null
      playerEngine.pause()
      usePlayerStore.getState().reset()
    }
  }, [])

  const playing = usePlayerStore((s) => s.playing)
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const currentItem: DrillItem | undefined = items[currentIndex]
  useAnnotationContext(currentItem ? `drill:${currentItem.questionId}` : 'drill:empty', 15)

  // 仅当 audioUrl 变化（或切换至无音频）时重置播放器与报错，同音频切题直接复用 Waveform
  const currentAudioUrl = currentItem?.audioUrl ?? null
  useEffect(() => {
    audioReadyUrlRef.current = null
    setAudioError(null)
    playerEngine.pause()
    usePlayerStore.getState().reset()
  }, [currentAudioUrl])

  // 同卷同音频切题且当前实例已就绪时，直接跳转至新题起点
  useEffect(() => {
    if (!currentItem?.audioUrl) return
    if (audioReadyUrlRef.current === currentItem.audioUrl) {
      playerEngine.pause()
      usePlayerStore.getState().seek(currentItem.audioStartMs ?? 0)
    }
  }, [currentItem?.questionId, currentItem?.audioUrl, currentItem?.audioStartMs])

  const handleTogglePlay = useCallback((): void => {
    const store = usePlayerStore.getState()
    if (!store.playing && currentItem) {
      const startMs = currentItem.audioStartMs ?? 0
      const endMs = currentItem.audioEndMs
      if ((endMs != null && store.currentTimeMs >= endMs) || store.currentTimeMs < startMs) {
        store.seek(startMs)
      }
      playerEngine.play()
      return
    }
    playerEngine.togglePlay()
  }, [currentItem])

  // 监听播放时钟：播放到达该题 audioEndMs 时自动暂停
  useEffect(() => {
    if (!currentItem || currentItem.audioEndMs == null) return
    const endMs = currentItem.audioEndMs
    const unsub = usePlayerStore.subscribe((state) => {
      if (state.playing && state.currentTimeMs >= endMs) {
        playerEngine.pause()
      }
    })
    return () => unsub()
  }, [currentItem])

  // 键盘快捷键监听：A/B/C/D 选择，上一题/下一题、播放/暂停支持自定义快捷键
  useEffect(() => {
    if (result) return // 结果态不响应答题快捷键

    const onKeyDown = (event: KeyboardEvent): void => {
      if (isShortcutRecording()) return
      if (isImeComposing(event) || hasOpenModal() || hasOpenPopover()) return
      if (isTextInputTarget(event.target)) return

      const custom = useSettingsStore.getState().customShortcuts
      if (matchesShortcut(event, 'answering.prevQuestion', custom)) {
        event.preventDefault()
        setCurrentIndex((prev) => Math.max(0, prev - 1))
        return
      }
      if (matchesShortcut(event, 'answering.nextQuestion', custom)) {
        event.preventDefault()
        setCurrentIndex((prev) => Math.min(items.length - 1, prev + 1))
        return
      }
      if (matchesShortcut(event, 'player.togglePlay', custom)) {
        event.preventDefault()
        handleTogglePlay()
        return
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return

      const upper = event.key.toUpperCase()
      if (OPTION_LABELS.includes(upper as OptionLabel) && currentItem) {
        event.preventDefault()
        setUserAnswers((prev) => ({
          ...prev,
          [currentItem.questionId]: upper as OptionLabel
        }))
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [items.length, currentItem, result, handleTogglePlay])

  const selectAnswer = (label: OptionLabel): void => {
    if (!currentItem) return
    setUserAnswers((prev) => ({
      ...prev,
      [currentItem.questionId]: label
    }))
  }

  const handleSubmit = async (): Promise<void> => {
    if (submitting || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    setSubmitError(null)
    try {
      const payload = {
        sessionId: initialDrill.sessionId,
        answers: items.map((it) => ({
          questionId: it.questionId,
          selectedLabel: userAnswers[it.questionId] ?? null
        }))
      }
      const res = await call(() => window.api.drill.submit(payload))
      if (!mountedRef.current) return
      audioReadyUrlRef.current = null
      playerEngine.pause()
      usePlayerStore.getState().reset()
      runViewTransition({
        kind: 'push',
        update: () => setResult(res)
      })
      toast.success('已交卷，掌握度已同步')
    } catch (e) {
      if (!mountedRef.current) return
      setSubmitError(e instanceof Error ? e.message : '交卷失败，请重试')
    } finally {
      submittingRef.current = false
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  const handleExitRequest = (): void => {
    if (result || Object.keys(userAnswers).length === 0) {
      onExit()
      return
    }
    setConfirmExitOpen(true)
  }

  // ---- 结果态（对齐 ResultPage 编辑式成绩单） ----
  if (result) {
    const total = result.total || 1
    const accuracy = Math.round((result.correct / total) * 100)
    const perQuestionMap = new Map(result.perQuestion.map((q) => [q.questionId, q]))

    return (
      <ContentContainer width="narrow" className="rise py-4">
        <Surface elevation="raised" padding="none" className="border-line-strong p-2.5 sm:p-3">
          <div className="rounded-ctl border border-line px-5 py-6 sm:px-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3 font-mono text-caption tracking-wider text-ink-3 uppercase">
              <span>Adaptive Drill Report</span>
              <span className="tnum">共 {result.total} 题 · 掌握度已同步</span>
            </div>

            <div className="mt-6 flex flex-col items-center gap-4 text-center sm:flex-row sm:justify-center sm:gap-8 sm:text-left">
              <ProgressRing
                value={result.correct}
                max={total}
                size="lg"
                tone={accuracy >= 70 ? 'ok' : accuracy >= 40 ? 'warn' : 'bad'}
                label="自适应组卷正确率"
                valueText={`${accuracy}%`}
              />

              <div>
                <Badge tone={accuracy >= 60 ? 'ok' : 'warn'}>练习完成 · 掌握度已同步</Badge>
                <div className="mt-2 flex items-baseline justify-center gap-2 sm:justify-start">
                  <span className="tnum font-display text-display-xl leading-none text-ink">
                    {result.correct}
                  </span>
                  <span className="tnum font-mono text-heading text-ink-3">
                    / {result.total}
                  </span>
                  <span className="font-sans text-body text-ink-3">题正确</span>
                </div>
                <p className="mt-1.5 text-fine text-ink-3">
                  答对题目已提升掌握度，答错题目已重置掌握度并累加错次
                </p>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3 border-t border-line pt-5">
              <Button variant="subtle" onClick={onExit}>
                返回列表
              </Button>
              <Button variant="primary" onClick={onRestart}>
                再练一次
              </Button>
            </div>
          </div>
        </Surface>

        {/* 逐题对错明细 */}
        <div className="mt-6 space-y-3">
          {(() => {
            const isDetailOpen = (qId: number, isCorrect: boolean): boolean => {
              const def = !isCorrect
              return toggledDetailIds.has(qId) ? !def : def
            }
            const allDetailsOpen =
              items.length > 0 &&
              items.every((it) =>
                isDetailOpen(it.questionId, perQuestionMap.get(it.questionId)?.isCorrect ?? false)
              )
            const hasCorrectItems = items.some(
              (it) => perQuestionMap.get(it.questionId)?.isCorrect
            )
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SectionLabel index="01" ruled className="flex-1">
                    作答明细
                  </SectionLabel>
                  {hasCorrectItems && (
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-expanded={allDetailsOpen}
                      onClick={() => {
                        if (allDetailsOpen) {
                          setToggledDetailIds(new Set())
                        } else {
                          setToggledDetailIds(
                            new Set(
                              items
                                .filter((it) => perQuestionMap.get(it.questionId)?.isCorrect)
                                .map((it) => it.questionId)
                            )
                          )
                        }
                      }}
                    >
                      {allDetailsOpen ? '仅展错题' : '展开全部'}
                    </Button>
                  )}
                </div>

                {items.map((item, idx) => {
                  const qResult = perQuestionMap.get(item.questionId)
                  const isCorrect = qResult?.isCorrect ?? false
                  const answerLabel = qResult?.answerLabel ?? ''
                  const selectedLabel = userAnswers[item.questionId] ?? null
                  const sec = SECTION_BADGES[item.section]
                  const detailOpen = isDetailOpen(item.questionId, isCorrect)

                  return (
                    <div
                      key={item.questionId}
                      className="rise-stagger"
                      style={{ '--stagger-i': idx } as CSSProperties}
                    >
                      <Surface
                        elevation="raised"
                        padding="none"
                        className={cn(!isCorrect && 'border-bad/40')}
                      >
                        <button
                          type="button"
                          aria-expanded={detailOpen}
                          onClick={() =>
                            setToggledDetailIds((prev) => {
                              const next = new Set(prev)
                              if (next.has(item.questionId)) next.delete(item.questionId)
                              else next.add(item.questionId)
                              return next
                            })
                          }
                          className={cn(
                            'group flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-surface-sunken/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                            detailOpen && 'border-b border-line'
                          )}
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <ChevronRightIcon
                              size="sm"
                              className={cn(
                                'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
                                detailOpen && 'rotate-90'
                              )}
                            />
                            <span className="tnum font-mono text-body font-semibold text-ink">
                              #{String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="text-fine text-ink-2">
                              {item.paperTitle} · 第 {item.qNo} 题
                            </span>
                            <Badge tone={sec.tone}>
                              {sec.label} · {TYPE_LABELS[item.type]}
                            </Badge>
                            {!detailOpen && (
                              <span className="tnum font-mono text-caption text-ink-3">
                                作答 {selectedLabel || '未答'} / 正解 {answerLabel}
                              </span>
                            )}
                          </div>

                          <Badge tone={isCorrect ? 'ok' : 'bad'} className="gap-1">
                            {isCorrect ? (
                              <>
                                <CheckCircleIcon size="xs" />
                                <span>答对</span>
                              </>
                            ) : (
                              <>
                                <AlertCircleIcon size="xs" />
                                <span>答错</span>
                              </>
                            )}
                          </Badge>
                        </button>

                        <Collapsible open={detailOpen}>
                          <div className="space-y-4 px-5 py-4">
                            {item.stem && (
                              <p
                                lang="en"
                                className="selectable max-w-[68ch] text-reading leading-[1.68] text-ink"
                              >
                                {item.stem}
                              </p>
                            )}

                            {/* 双栏：你的作答 vs 正确答案 */}
                            <div className="grid grid-cols-1 gap-3 border-y border-line py-3 sm:grid-cols-2">
                              <div className="flex items-center gap-2">
                                <span className="text-caption text-ink-3">你的作答：</span>
                                <span
                                  className={cn(
                                    'font-mono text-fine font-semibold',
                                    !selectedLabel
                                      ? 'text-ink-3'
                                      : isCorrect
                                        ? 'text-ok'
                                        : 'text-bad'
                                  )}
                                >
                                  {selectedLabel || '未作答'}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 sm:border-l sm:border-line sm:pl-4">
                                <span className="text-caption text-ink-3">正确答案：</span>
                                <span className="font-mono text-fine font-semibold text-ok">
                                  {answerLabel}
                                </span>
                              </div>
                            </div>

                            <ul className="space-y-1.5">
                              {item.options.map((opt) => {
                                const isRightOpt = opt.label === answerLabel
                                const isWrongPicked = opt.label === selectedLabel && !isCorrect
                                return (
                                  <li
                                    key={opt.label}
                                    className={cn(
                                      'flex items-start gap-2.5 rounded-ctl border px-3 py-2 text-fine',
                                      isRightOpt
                                        ? 'border-ok/40 bg-ok-soft text-ok'
                                        : isWrongPicked
                                          ? 'border-bad/40 bg-bad-soft text-bad'
                                          : 'border-line bg-surface-sunken/40 text-ink-2'
                                    )}
                                  >
                                    <span className="font-mono font-semibold">{opt.label}.</span>
                                    <LookupableText
                                      text={opt.content}
                                      questionId={item.questionId}
                                      clickLookup
                                      className="max-w-[68ch] flex-1 text-reading leading-[1.68]"
                                    />
                                  </li>
                                )
                              })}
                            </ul>

                            <AiExplanation
                              questionId={item.questionId}
                              selectedLabel={selectedLabel}
                              onOpenSettings={onOpenSettings}
                            />
                          </div>
                        </Collapsible>
                      </Surface>
                    </div>
                  )
                })}
              </>
            )
          })()}
        </div>
      </ContentContainer>
    )
  }

  // ---- 空题兜底 ----
  if (!currentItem) {
    return (
      <ContentContainer width="narrow" className="py-8">
        <EmptyState
          title="无作答题目"
          hint="当前组卷没有可用题目，请返回重新配置。"
          action={
            <Button variant="primary" onClick={onExit}>
              返回列表
            </Button>
          }
        />
      </ContentContainer>
    )
  }

  const selected = userAnswers[currentItem.questionId] ?? null
  const answeredCount = Object.keys(userAnswers).length
  const unansweredCount = items.length - answeredCount
  const selectedOptIndex = selected
    ? currentItem.options.findIndex((opt) => opt.label === selected)
    : -1
  const activeOptionIndex = selectedOptIndex >= 0 ? selectedOptIndex : 0
  const isLast = currentIndex === items.length - 1
  const sectionMeta = SECTION_BADGES[currentItem.section]
  const togglePlayLabel = getEffectiveShortcutLabel('player.togglePlay', customShortcuts, '')
  const prevQuestionHint = isShortcutCustomized('answering.prevQuestion', customShortcuts)
    ? getEffectiveShortcutLabel('answering.prevQuestion', customShortcuts, '')
    : '← / J'
  const nextQuestionHint = isShortcutCustomized('answering.nextQuestion', customShortcuts)
    ? getEffectiveShortcutLabel('answering.nextQuestion', customShortcuts, '')
    : '→ / K'

  return (
    <ContentContainer width="narrow" className="rise py-2">
      {/* 顶部导航与进度 */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<ChevronLeftIcon size="sm" />}
            onClick={handleExitRequest}
          >
            退出练习
          </Button>
          <Divider orientation="vertical" className="h-4" />
          <h1 tabIndex={-1} className="text-title font-semibold text-ink focus:outline-none">
            自适应组卷
          </h1>
        </div>

        <span className="tnum font-mono text-body font-semibold text-ink">
          第 {currentIndex + 1} / {items.length} 题
        </span>
      </header>

      {/* 题号进度指示条（点击可跳题，热区满足 min-h-6） */}
      <div className="mt-3 flex gap-1.5 overflow-x-auto py-1" role="group" aria-label="题目进度">
        {items.map((item, idx) => {
          const isDone = Boolean(userAnswers[item.questionId])
          const isCurrent = idx === currentIndex
          return (
            <button
              key={item.questionId}
              type="button"
              onClick={() => setCurrentIndex(idx)}
              aria-current={isCurrent ? 'step' : undefined}
              aria-label={`跳至第 ${idx + 1} 题`}
              title={`第 ${idx + 1} 题`}
              className="group flex min-h-6 min-w-5 flex-1 items-center py-1"
            >
              <span
                className={cn(
                  'block h-2 w-full rounded-pill transition-colors',
                  isCurrent
                    ? 'bg-accent'
                    : isDone
                      ? 'bg-accent/45 group-hover:bg-accent/70'
                      : 'bg-line group-hover:bg-line-strong'
                )}
              />
            </button>
          )
        })}
      </div>

      {/* 音频播放区域 */}
      <Surface elevation="raised" padding="md" className="mt-3">
        {currentItem.audioUrl ? (
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  size="sm"
                  variant="primary"
                  leftIcon={playing ? <PauseIcon size="sm" /> : <PlayIcon size="sm" />}
                  onClick={handleTogglePlay}
                >
                  {playing ? '暂停音频' : '播放音频'}
                </Button>
                <DrillTimeCode />
                {togglePlayLabel && (
                  <span className="hidden items-center gap-1 text-caption text-ink-3 sm:inline-flex">
                    <Kbd>{togglePlayLabel}</Kbd> 播放 / 暂停
                  </span>
                )}
              </div>
              <span className="max-w-xs truncate text-caption text-ink-3">
                {currentItem.paperTitle}
              </span>
            </div>

            <Waveform
              key={currentItem.audioUrl}
              url={currentItem.audioUrl}
              peaks={null}
              knownDurationMs={0}
              onError={(message) => {
                audioReadyUrlRef.current = null
                setAudioError(message || '音频文件解码或读取失败，请检查素材目录后重试')
              }}
              onReady={() => {
                setAudioError(null)
                audioReadyUrlRef.current = currentItem.audioUrl
                usePlayerStore.getState().seek(currentItem.audioStartMs ?? 0)
              }}
            />

            {audioError && (
              <InlineAlert tone="bad" className="mt-3">
                音频加载失败：{audioError}（可继续基于题干与选项纯文本作答）
              </InlineAlert>
            )}
          </div>
        ) : (
          <InlineAlert tone="warn">
            本题所属试卷音频文件未找到，已降级为纯文本作答模式。
          </InlineAlert>
        )}
      </Surface>

      {/* 题目卡片（视觉对齐 QuestionCard.tsx，切题时克制滑入） */}
      <Surface elevation="raised" padding="none" className="mt-4">
        <div key={currentItem.questionId} className="card-slide-in">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="tnum font-display text-display leading-none text-ink">
                {String(currentIndex + 1).padStart(2, '0')}
              </span>
              <span className="tnum font-mono text-caption text-ink-3">
                / {items.length} · {sectionMeta.code}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Badge tone={sectionMeta.tone}>{TYPE_LABELS[currentItem.type]}</Badge>
              {currentItem.tags.map((t) => (
                <Badge key={t} tone="neutral">
                  {t}
                </Badge>
              ))}
            </div>
          </div>

          <span className="tnum shrink-0 font-mono text-caption text-ink-3">
            {currentItem.paperTitle} · 第 {currentItem.qNo} 题
          </span>
        </div>

        <div className="px-5 py-4">
          {currentItem.stem ? (
            <p
              lang="en"
              className="selectable max-w-[68ch] text-reading leading-[1.68] text-ink"
            >
              {currentItem.stem}
            </p>
          ) : (
            <p className="rounded-ctl border border-line bg-surface-sunken px-3 py-2 text-fine text-ink-3">
              题干将在音频中朗读，试卷只展示选项（点击选项或按键盘 A–D 作答）
            </p>
          )}

          <ul role="radiogroup" aria-label={`第 ${currentItem.qNo} 题选项`} className="mt-4 space-y-2">
            {currentItem.options.map((option, optIdx) => {
              const isSelected = selected === option.label
              const handleRowClick = (): void => {
                const selText = window.getSelection()?.toString().trim()
                if ((selText && selText.length > 0) || isRecentWordLookupInteraction()) {
                  return
                }
                selectAnswer(option.label as OptionLabel)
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
                    onClick={handleRowClick}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault()
                        e.stopPropagation()
                        const count = currentItem.options.length
                        if (count === 0) return
                        const delta = e.key === 'ArrowDown' ? 1 : -1
                        const nextIdx = (optIdx + delta + count) % count
                        optionRefs.current[nextIdx]?.focus()
                        const nextOpt = currentItem.options[nextIdx]
                        if (nextOpt) {
                          selectAnswer(nextOpt.label as OptionLabel)
                        }
                        return
                      }
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        e.stopPropagation()
                        selectAnswer(option.label as OptionLabel)
                      }
                    }}
                    className={cn(
                      'flex min-h-11 w-full cursor-pointer items-start gap-3 rounded-ctl border p-3 text-left transition-[transform,color,background-color,border-color] duration-[var(--dur-fast)] motion-safe:active:scale-[0.995]',
                      isSelected
                        ? 'border-accent bg-accent-soft text-ink'
                        : 'border-line bg-surface-sunken text-ink-2 hover:border-line-strong hover:text-ink'
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border font-mono text-caption font-semibold transition-colors',
                        isSelected
                          ? 'border-accent bg-accent text-accent-ink'
                          : 'border-line-strong bg-surface text-ink-2'
                      )}
                    >
                      {option.label}
                    </span>
                    <LookupableText
                      text={option.content}
                      questionId={currentItem.questionId}
                      clickLookup
                      className={cn(
                        'max-w-[68ch] flex-1 text-reading leading-[1.68]',
                        isSelected ? 'font-medium text-ink' : 'text-ink-2'
                      )}
                    />
                  </div>
                </li>
              )
            })}
          </ul>

          {submitError && (
            <InlineAlert tone="bad" className="mt-4">
              {submitError}
            </InlineAlert>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          <Button
            variant="subtle"
            size="sm"
            onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
            disabled={currentIndex === 0 || submitting}
          >
            <span>上一题</span>
            {prevQuestionHint && <Kbd>{prevQuestionHint}</Kbd>}
          </Button>

          {isLast ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (unansweredCount > 0) {
                  setConfirmSubmitOpen(true)
                } else {
                  void handleSubmit()
                }
              }}
              loading={submitting}
            >
              {submitting ? '正在交卷…' : '交卷结算'}
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={() => setCurrentIndex((prev) => Math.min(items.length - 1, prev + 1))}
            >
              <span>下一题</span>
              {nextQuestionHint && <Kbd>{nextQuestionHint}</Kbd>}
            </Button>
          )}
        </div>
        </div>
      </Surface>

      {/* 交卷未作答二次确认 Dialog */}
      <Dialog
        open={confirmSubmitOpen}
        onClose={() => setConfirmSubmitOpen(false)}
        size="sm"
        title={`还有 ${unansweredCount} 题未作答，确认交卷？`}
        description="未作答的题目将按答错结算并同步至题库掌握度。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmSubmitOpen(false)} autoFocus>
              再检查一下
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setConfirmSubmitOpen(false)
                void handleSubmit()
              }}
            >
              确认交卷
            </Button>
          </>
        }
      >
        <p className="text-fine text-ink-2">
          你已作答{' '}
          <span className="tnum font-mono font-semibold text-ink">
            {answeredCount} / {items.length}
          </span>{' '}
          题，确认现在提交吗？
        </p>
      </Dialog>

      {/* 退出确认原生 Dialog（替代 window.confirm） */}
      <Dialog
        open={confirmExitOpen}
        onClose={() => setConfirmExitOpen(false)}
        size="sm"
        title="退出自适应组卷"
        description="当前组卷尚有未交卷的作答进度，退出后本轮作答记录不会保存。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmExitOpen(false)} autoFocus>
              继续作答
            </Button>
            <Button variant="danger" onClick={onExit}>
              确认退出
            </Button>
          </>
        }
      >
        <p className="text-fine text-ink-2">
          你已作答{' '}
          <span className="tnum font-mono font-semibold text-ink">
            {Object.keys(userAnswers).length} / {items.length}
          </span>{' '}
          题，确定要放弃本轮练习并返回吗？
        </p>
      </Dialog>
    </ContentContainer>
  )
}
