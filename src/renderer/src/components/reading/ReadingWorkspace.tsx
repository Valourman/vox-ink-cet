import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import type {
  ReadingAttemptResult,
  ReadingPaperDetail,
  ReadingPassageDetail,
  ReadingQuestionDetail,
  ReadingScope,
  ReadingSectionCode
} from '@shared/types/domain'
import { call } from '../../lib/ipc'
import { cn } from '../../lib/cn'
import { useAnnotationContext } from '../../hooks/useAnnotationContext'
import { PageErrorState, PageLoadingState } from '../layout'
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  Badge,
  Button,
  ChevronRightIcon,
  ClockIcon,
  Collapsible,
  Dialog,
  InlineAlert,
  Segmented,
  Surface,
  toast,
  type SegmentedOption
} from '../ui'
import ReadingAiPanel, { type ReadingAiTrigger } from './ReadingAiPanel'
import ReadingExamPane, { type ReadingCollapsedPane, type ReadingSplitRatio } from './ReadingExamPane'

export type ReadingWorkspaceMode = 'mock' | 'practice' | 'analysis' | 'readonly'

const SPLIT_RATIO_STORAGE_KEY = 'cet6-reading-split-ratio'

const SPLIT_RATIO_OPTIONS: SegmentedOption<ReadingSplitRatio>[] = [
  { value: '40/60', label: '40/60' },
  { value: '50/50', label: '50/50' },
  { value: '60/40', label: '60/40' }
]

const WORKSPACE_MODE_OPTIONS: SegmentedOption<'practice' | 'analysis' | 'readonly'>[] = [
  { value: 'practice', label: '精练做题' },
  { value: 'analysis', label: '二刷解析' },
  { value: 'readonly', label: '纯通读' }
]

function readSavedSplitRatio(): ReadingSplitRatio {
  try {
    const raw = window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)
    if (raw === '40/60' || raw === '50/50' || raw === '60/40') return raw
  } catch {
    // ignore storage errors
  }
  return '60/40'
}

interface ReadingWorkspaceProps {
  paperId: number
  scope: ReadingScope
  mode: ReadingWorkspaceMode
  initialAttemptId?: number
  lastAttemptId?: number | null
  onBack: () => void
  onSubmittedChange?: (submitted: boolean) => void
  onOpenSettings?: () => void
  onGoWrongBook?: () => void
}

const MOCK_FULL_SEC = 40 * 60
const SUGGESTED_PACE_LABEL: Record<ReadingScope, string> = {
  full: '整卷建议 40 分钟（选词 7m · 匹配 13m · 精读 20m）',
  A: '选词填空建议 7 分钟',
  B: '长篇匹配建议 13 分钟',
  C1: '仔细阅读建议 10 分钟',
  C2: '仔细阅读建议 10 分钟'
}

interface ReadingTimerHandle {
  getElapsedMs: () => number
}

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** 独立叶计时器：隔离每秒刷新，避免大篇幅阅读组件重渲染 */
function ReadingSessionTimer({
  mode,
  paused,
  onTimeout,
  ref
}: {
  mode: 'mock' | 'practice'
  paused: boolean
  onTimeout?: () => void
  ref?: Ref<ReadingTimerHandle>
}): React.JSX.Element {
  const [elapsedSec, setElapsedSec] = useState(0)
  const elapsedSecRef = useRef(0)
  const timeoutFiredRef = useRef(false)
  const onTimeoutRef = useRef(onTimeout)
  onTimeoutRef.current = onTimeout

  useEffect(() => {
    elapsedSecRef.current = 0
    setElapsedSec(0)
    timeoutFiredRef.current = false
  }, [mode])

  useEffect(() => {
    if (paused) return
    const timer = window.setInterval(() => {
      const next = elapsedSecRef.current + 1
      elapsedSecRef.current = next
      setElapsedSec(next)
      if (mode === 'mock' && next >= MOCK_FULL_SEC && !timeoutFiredRef.current) {
        timeoutFiredRef.current = true
        onTimeoutRef.current?.()
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [mode, paused])

  useImperativeHandle(
    ref,
    () => ({
      getElapsedMs: () => elapsedSecRef.current * 1000
    }),
    []
  )

  const remainingSec = Math.max(0, MOCK_FULL_SEC - elapsedSec)
  const isUrgent = mode === 'mock' && remainingSec <= 300

  return (
    <div
      className={cn(
        'inline-flex items-center gap-2 rounded-ctl border px-3 py-1 font-mono text-fine font-semibold tnum',
        isUrgent
          ? 'border-bad/45 bg-bad-soft text-bad'
          : 'border-line bg-surface-sunken text-ink'
      )}
    >
      {isUrgent ? (
        <AlertTriangleIcon size="xs" className="text-bad" />
      ) : (
        <ClockIcon size="xs" className="text-ink-3" />
      )}
      <span className="text-caption font-normal text-ink-3">
        {mode === 'mock' ? '模考倒计时' : '已用时'}
      </span>
      <span>{mode === 'mock' ? formatSec(remainingSec) : formatSec(elapsedSec)}</span>
    </div>
  )
}

export default function ReadingWorkspace({
  paperId,
  scope,
  mode,
  initialAttemptId,
  lastAttemptId = null,
  onBack,
  onSubmittedChange,
  onOpenSettings,
  onGoWrongBook
}: ReadingWorkspaceProps): React.JSX.Element {
  const [currentMode, setCurrentMode] = useState<ReadingWorkspaceMode>(mode)
  const [splitRatio, setSplitRatio] = useState<ReadingSplitRatio>(readSavedSplitRatio)
  const [collapsedPane, setCollapsedPane] = useState<ReadingCollapsedPane>('none')
  const [detail, setDetail] = useState<ReadingPaperDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<ReadingSectionCode>(
    scope === 'full' ? 'A' : scope
  )
  useAnnotationContext(`reading:${paperId}:${activeSection}`, 15)
  const [answers, setAnswers] = useState<Record<number, string | null>>({})
  const [flagged, setFlagged] = useState<Record<number, boolean>>({})
  const [showPosHints, setShowPosHints] = useState(mode === 'practice' || mode === 'analysis')
  const [highlightFocus, setHighlightFocus] = useState(mode === 'practice' || mode === 'analysis')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<ReadingAttemptResult | null>(null)
  const [scoreSummaryCollapsed, setScoreSummaryCollapsed] = useState(false)
  const [analysisResult, setAnalysisResult] = useState<ReadingAttemptResult | null>(null)
  const [addingUnanswered, setAddingUnanswered] = useState(false)
  const [unansweredAdded, setUnansweredAdded] = useState(false)
  const [confirmBackOpen, setConfirmBackOpen] = useState(false)
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false)

  useEffect(() => {
    setCurrentMode(mode)
  }, [mode])

  useEffect(() => {
    setScoreSummaryCollapsed(false)
  }, [result])

  const handleSplitRatioChange = (next: ReadingSplitRatio): void => {
    setSplitRatio(next)
    try {
      window.localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, next)
    } catch {
      // ignore storage errors
    }
  }

  const handleModeSwitch = (next: 'practice' | 'analysis' | 'readonly'): void => {
    // 模考隔离红线：mock 模式下禁止切换
    if (mode === 'mock') return
    setCurrentMode(next)
    if (next === 'analysis') {
      setShowPosHints(true)
      setHighlightFocus(true)
    }
  }

  const [aiTrigger, setAiTrigger] = useState<ReadingAiTrigger | null>(null)
  const aiSeqRef = useRef(0)
  const timerRef = useRef<ReadingTimerHandle | null>(null)
  const startedAtRef = useRef<string>(new Date().toISOString())
  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
  const onSubmittedChangeRef = useRef(onSubmittedChange)
  onSubmittedChangeRef.current = onSubmittedChange

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      loadSeqRef.current += 1
    }
  }, [])

  const isSubmitted = Boolean(result)
  useEffect(() => {
    onSubmittedChangeRef.current?.(isSubmitted)
  }, [isSubmitted])

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setError(null)
    try {
      const paperDetail = await call(() => window.api.reading.getPaper(paperId, scope))
      if (!mountedRef.current || loadSeqRef.current !== seq) return
      setDetail(paperDetail)
      const firstSec = paperDetail.passages[0]?.sectionCode ?? (scope === 'full' ? 'A' : scope)
      setActiveSection(firstSec)

      if (initialAttemptId !== undefined) {
        const res = await call(() => window.api.reading.result(initialAttemptId))
        if (!mountedRef.current || loadSeqRef.current !== seq) return
        if (mode === 'analysis') {
          setAnalysisResult(res)
          setResult(null)
          setAnswers({})
        } else {
          setResult(res)
          const prefilled: Record<number, string | null> = {}
          for (const it of res.items) prefilled[it.questionId] = it.selectedLabel
          setAnswers(prefilled)
        }
      } else {
        setResult(null)
        setAnalysisResult(null)
        setAnswers({})
        startedAtRef.current = new Date().toISOString()
      }
    } catch (e) {
      if (!mountedRef.current || loadSeqRef.current !== seq) return
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [paperId, scope, initialAttemptId, mode])

  useEffect(() => {
    if (currentMode !== 'analysis' || result || analysisResult) return
    const targetAttemptId = initialAttemptId ?? lastAttemptId ?? undefined
    if (!targetAttemptId) return
    let cancelled = false
    void call(() => window.api.reading.result(targetAttemptId))
      .then((res) => {
        if (!cancelled && mountedRef.current) setAnalysisResult(res)
      })
      .catch(() => {
        // 静默忽略，二刷解析仍可正常查看题干译文与 AI 解析
      })
    return () => {
      cancelled = true
    }
  }, [currentMode, result, analysisResult, initialAttemptId, lastAttemptId])

  useEffect(() => {
    void load()
    return () => {
      loadSeqRef.current += 1
    }
  }, [load])

  const allQuestions = useMemo(
    () => detail?.passages.flatMap((p) => p.questions) ?? [],
    [detail]
  )
  const answeredCount = useMemo(
    () => allQuestions.filter((q) => Boolean(answers[q.id])).length,
    [allQuestions, answers]
  )

  const handleSubmit = useCallback(async () => {
    if (!detail || submitting || result || currentMode === 'analysis' || currentMode === 'readonly') return
    const submitMode: 'mock' | 'practice' = currentMode === 'mock' ? 'mock' : 'practice'
    setSubmitting(true)
    try {
      const elapsedMs = timerRef.current?.getElapsedMs() ?? 0
      const submitted = await call(() =>
        window.api.reading.submit({
          paperId: detail.paper.id,
          scope,
          mode: submitMode,
          durationMs: elapsedMs,
          startedAt: startedAtRef.current,
          answers: allQuestions.map((q) => ({
            questionId: q.id,
            selectedLabel: answers[q.id] ?? null
          }))
        })
      )
      if (!mountedRef.current) return
      setResult(submitted)
      toast.success(
        `交卷完成！答对 ${submitted.correctCount}/${submitted.totalCount} 题 · 估算 ${submitted.scaledScore.toFixed(1)} / ${submitted.maxScaledScore.toFixed(1)} 分`
      )
    } catch (e) {
      if (!mountedRef.current) return
      toast.error(`交卷失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }, [detail, submitting, result, scope, currentMode, allQuestions, answers])

  const openAiQuestion = (passage: ReadingPassageDetail, question: ReadingQuestionDetail): void => {
    if (!detail) return
    aiSeqRef.current += 1
    setAiTrigger({
      seq: aiSeqRef.current,
      paperId: detail.paper.id,
      passageId: passage.id,
      questionId: question.id,
      mode: 'question',
      title: `第 ${question.qNo} 题 AI 同义替换与选项解析`,
      selectedLabel: answers[question.id] ?? null
    })
  }

  const openAiCloze = (passage: ReadingPassageDetail, question: ReadingQuestionDetail): void => {
    if (!detail) return
    aiSeqRef.current += 1
    setAiTrigger({
      seq: aiSeqRef.current,
      paperId: detail.paper.id,
      passageId: passage.id,
      questionId: question.id,
      mode: 'cloze_grammar',
      title: `第 ${question.qNo} 空 AI 语法槽位与词性竞争分析`,
      selectedLabel: answers[question.id] ?? null
    })
  }

  const openAiLongSentence = (passage: ReadingPassageDetail, sentence: string): void => {
    if (!detail) return
    aiSeqRef.current += 1
    setAiTrigger({
      seq: aiSeqRef.current,
      paperId: detail.paper.id,
      passageId: passage.id,
      mode: 'long_sentence',
      title: 'AI 长难句语法拆解与顺译',
      selectedText: sentence
    })
  }

  if (error) {
    return (
      <PageErrorState
        title="加载阅读试卷失败"
        message={error}
        onRetry={() => void load()}
        onBack={onBack}
        backLabel="返回阅读题库"
      />
    )
  }

  if (!detail) {
    return <PageLoadingState title="正在加载四六级阅读双栏工作台…" />
  }

  const isMockRunning = mode === 'mock' && !result
  const isAnalysisMode = currentMode === 'analysis' && mode !== 'mock'
  const isReadonlyMode = currentMode === 'readonly' && mode !== 'mock'
  const isAnsweringMode = (currentMode === 'practice' || currentMode === 'mock') && !result
  const unansweredCount = Math.max(0, allQuestions.length - answeredCount)

  const handleRequestBack = (): void => {
    if (!result && (currentMode === 'mock' || (currentMode === 'practice' && answeredCount >= 1))) {
      setConfirmBackOpen(true)
      return
    }
    onBack()
  }

  const modeBadge =
    currentMode === 'mock'
      ? { tone: 'brand' as const, label: '限时模考' }
      : isAnalysisMode
        ? { tone: 'ok' as const, label: '二刷解析' }
        : isReadonlyMode
          ? { tone: 'neutral' as const, label: '纯通读' }
          : { tone: 'neutral' as const, label: '精练复盘' }

  return (
    <div className="@container/reading-ws flex flex-col gap-4 @[920px]/reading-ws:h-[calc(100dvh-6.25rem)] @[920px]/reading-ws:min-h-[34rem]">
      {/* 顶部控制栏 */}
      <Surface elevation="raised" padding="sm" className="shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              variant="subtle"
              leftIcon={<ArrowLeftIcon size="sm" />}
              onClick={handleRequestBack}
            >
              返回题库
            </Button>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 tabIndex={-1} className="text-title font-semibold text-ink focus:outline-none">
                  {detail.paper.title}
                </h1>
                <Badge tone={modeBadge.tone}>{modeBadge.label}</Badge>
              </div>
              <p className="text-caption text-ink-3">{SUGGESTED_PACE_LABEL[scope]}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mode !== 'mock' && !result && (
              <Segmented
                size="sm"
                aria-label="阅读模式切换"
                value={currentMode === 'mock' ? 'practice' : currentMode}
                onChange={handleModeSwitch}
                options={WORKSPACE_MODE_OPTIONS}
              />
            )}

            {!isReadonlyMode && (
              <>
                <Segmented<ReadingCollapsedPane>
                  size="sm"
                  aria-label="面板折叠"
                  value={collapsedPane}
                  onChange={setCollapsedPane}
                  options={[
                    { value: 'none', label: '双栏' },
                    { value: 'right', label: '收起题目' },
                    { value: 'left', label: '收起文章' }
                  ]}
                />
                {collapsedPane === 'none' && (
                  <Segmented
                    size="sm"
                    aria-label="双栏分屏比例"
                    value={splitRatio}
                    onChange={handleSplitRatioChange}
                    options={SPLIT_RATIO_OPTIONS}
                  />
                )}
              </>
            )}

            {!isMockRunning && !isReadonlyMode && (
              <>
                {activeSection === 'A' && (
                  <Button
                    size="xs"
                    variant={showPosHints ? 'primary' : 'outline'}
                    aria-pressed={showPosHints}
                    title="在 Section A 选词填空词池中显示词性与中文提示"
                    onClick={() => setShowPosHints((v) => !v)}
                  >
                    词性透视 {showPosHints ? '开' : '关'}
                  </Button>
                )}
                {(activeSection === 'C1' || activeSection === 'C2') && (
                  <Button
                    size="xs"
                    variant={highlightFocus ? 'primary' : 'outline'}
                    aria-pressed={highlightFocus}
                    title="在 Section C 仔细阅读选项中淡化共现词、高亮差异核心词"
                    onClick={() => setHighlightFocus((v) => !v)}
                  >
                    差异焦点 {highlightFocus ? '开' : '关'}
                  </Button>
                )}
              </>
            )}

            {isAnsweringMode && (
              <ReadingSessionTimer
                ref={timerRef}
                mode={mode === 'mock' ? 'mock' : 'practice'}
                paused={Boolean(result)}
                onTimeout={() => {
                  if (mode === 'mock' && !result) {
                    toast.info('40 分钟模考时间到，正在自动交卷…')
                    void handleSubmit()
                  }
                }}
              />
            )}

            {isAnsweringMode && (
              <Button
                size="sm"
                variant="primary"
                loading={submitting}
                onClick={() => setConfirmSubmitOpen(true)}
              >
                交卷判分 ({answeredCount}/{allQuestions.length})
              </Button>
            )}
          </div>
        </div>
      </Surface>

      {isAnalysisMode && !result && !analysisResult && (
        <InlineAlert tone="info" className="shrink-0">
          二刷解析模式（不计入作答记录与错题本）：该试卷暂无历史交卷记录，本地标准答案未解锁；可直接使用段落译文对照、划词查词与右侧 AI 精析。
        </InlineAlert>
      )}

      {/* 交卷成绩汇总条 */}
      {result && (
        <Surface elevation="raised" padding="none" className="rise-subtle shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <button
              type="button"
              aria-expanded={!scoreSummaryCollapsed}
              onClick={() => setScoreSummaryCollapsed((v) => !v)}
              className="group flex min-h-8 min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-4 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <ChevronRightIcon
                size="sm"
                className={cn(
                  'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
                  !scoreSummaryCollapsed && 'rotate-90'
                )}
              />
              <div className="flex items-baseline gap-1.5">
                <span className="text-caption text-ink-3">阅读估算得分</span>
                <span className="tnum font-display text-heading font-semibold text-accent">
                  {result.scaledScore.toFixed(1)}
                </span>
                <span className="font-mono text-caption text-ink-3">
                  / {result.maxScaledScore.toFixed(1)}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5 border-l border-line pl-4">
                <span className="text-caption text-ink-3">答对</span>
                <span className="tnum font-mono text-body font-semibold text-ink">
                  {result.correctCount} / {result.totalCount}
                </span>
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-2">
              {scoreSummaryCollapsed && onGoWrongBook && (
                <Button
                  size="xs"
                  variant={result.items.some((it) => !it.isCorrect) ? 'primary' : 'subtle'}
                  onClick={onGoWrongBook}
                >
                  去阅读错题本
                </Button>
              )}
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={!scoreSummaryCollapsed}
                onClick={() => setScoreSummaryCollapsed((v) => !v)}
              >
                {scoreSummaryCollapsed ? '展开成绩详情' : '收起成绩详情'}
              </Button>
            </div>
          </div>

          <Collapsible open={!scoreSummaryCollapsed}>
            <div className="border-t border-line px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                {result.sectionStats.map((sec) => (
                  <div
                    key={sec.code}
                    className="rounded-ctl border border-line bg-surface-sunken/70 px-3 py-1.5 text-caption"
                  >
                    <span className="font-semibold text-ink">Section {sec.code}：</span>
                    <span className="tnum font-mono text-ink-2">
                      {sec.correct}/{sec.total} 题 ({sec.earnedScore.toFixed(1)}/
                      {sec.maxScore.toFixed(1)}分)
                    </span>
                  </div>
                ))}
              </div>

              {(() => {
                const unansweredIds = result.items
                  .filter((it) => it.selectedLabel === null)
                  .map((it) => it.questionId)
                const hasWrong = result.items.some((it) => !it.isCorrect)
                if (unansweredIds.length === 0 && !onGoWrongBook) return null
                return (
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
                    {unansweredIds.length > 0 && (
                      <Button
                        size="xs"
                        variant="outline"
                        loading={addingUnanswered}
                        disabled={unansweredAdded}
                        onClick={async () => {
                          setAddingUnanswered(true)
                          try {
                            const res = await call(() =>
                              window.api.wrongbook.addReadingBatch(unansweredIds, '未作答')
                            )
                            setUnansweredAdded(true)
                            toast.success(`已将 ${res.added} 道未作答题加入阅读错题本`)
                          } catch (e) {
                            toast.error(
                              `加入错题本失败：${e instanceof Error ? e.message : String(e)}`
                            )
                          } finally {
                            setAddingUnanswered(false)
                          }
                        }}
                      >
                        {unansweredAdded
                          ? '未作答题已加入错题本'
                          : `将 ${unansweredIds.length} 道未作答题加入错题本`}
                      </Button>
                    )}
                    {onGoWrongBook && (
                      <Button size="xs" variant={hasWrong ? 'primary' : 'subtle'} onClick={onGoWrongBook}>
                        去阅读错题本
                      </Button>
                    )}
                  </div>
                )
              })()}
            </div>
          </Collapsible>
        </Surface>
      )}

      {/* 核心可复用桌面双栏作答/复盘面板 */}
      <ReadingExamPane
        passages={detail.passages}
        activeSection={activeSection}
        onChangeSection={setActiveSection}
        answers={answers}
        onSelectAnswer={(qId, lbl) => setAnswers((prev) => ({ ...prev, [qId]: lbl }))}
        readonly={Boolean(result) || isAnalysisMode || isReadonlyMode}
        analysisMode={isAnalysisMode}
        readingOnly={isReadonlyMode}
        splitRatio={splitRatio}
        collapsedPane={isReadonlyMode ? 'none' : collapsedPane}
        examStrictMode={isMockRunning}
        showPosHints={showPosHints}
        highlightOptionFocus={highlightFocus}
        resultItems={(isAnalysisMode ? analysisResult?.items : undefined) ?? result?.items}
        flaggedQuestions={flagged}
        onToggleFlag={(qId) => setFlagged((prev) => ({ ...prev, [qId]: !prev[qId] }))}
        onAskAiQuestion={openAiQuestion}
        onAskAiCloze={openAiCloze}
        onAskAiLongSentence={openAiLongSentence}
        className="@[920px]/reading-ws:min-h-0 @[920px]/reading-ws:flex-1"
      />

      <ReadingAiPanel
        trigger={aiTrigger}
        onClose={() => setAiTrigger(null)}
        onOpenSettings={onOpenSettings}
      />

      <Dialog
        open={confirmBackOpen}
        onClose={() => setConfirmBackOpen(false)}
        size="sm"
        title={mode === 'mock' ? '模考尚未交卷，确认退出？' : '当前作答尚未交卷，确认返回题库？'}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmBackOpen(false)}>
              继续作答
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setConfirmBackOpen(false)
                onBack()
              }}
            >
              确认退出
            </Button>
          </>
        }
      >
        <p className="text-fine leading-relaxed text-ink-2">
          {mode === 'mock'
            ? '当前限时阅读模考尚未交卷，退出将放弃本次模考进度与作答记录。'
            : `当前已作答 ${answeredCount} / ${allQuestions.length} 题，尚未交卷判分，返回后本次作答记录不会保存。`}
        </p>
      </Dialog>

      <Dialog
        open={confirmSubmitOpen}
        onClose={() => setConfirmSubmitOpen(false)}
        size="sm"
        title={unansweredCount > 0 ? `还有 ${unansweredCount} 题未作答，确认交卷？` : '确认交卷？'}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmSubmitOpen(false)}>
              再检查一下
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={submitting}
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
        <p className="text-fine leading-relaxed text-ink-2">
          {mode === 'mock'
            ? `交卷后将立即停止计时并结算 248.5 分制阅读成绩。${unansweredCount > 0 ? `当前仍有 ${unansweredCount} 题未作答。` : ''}`
            : `交卷后立即判分并展开逐题解析。${unansweredCount > 0 ? `当前仍有 ${unansweredCount} 题未作答，未作答题按答错计入正确率。` : '所有题目均已作答。'}`}
        </p>
      </Dialog>
    </div>
  )
}
