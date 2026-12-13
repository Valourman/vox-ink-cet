import { useEffect, useMemo, useRef, useState } from 'react'
import type { EChartsOption } from '../../lib/echarts-setup'
import type { MockScoreReportData } from '@shared/types/domain'
import { stripGradingMetaBlock } from '@shared/grading-meta-strip'
import { swallow } from '@shared/swallow'
import { call, isMissingApiKey } from '../../lib/ipc'
import { useThemeScopeVersion } from '../../lib/css-color'
import { PageHeader } from '../layout'
import { Chart, chartPalette, tooltipBase } from '../stats'
import {
  ArrowLeftIcon,
  Badge,
  Button,
  ChevronRightIcon,
  Collapsible,
  CollapsibleSection,
  InlineAlert,
  MarkdownView,
  Slider,
  SparklesIcon,
  Surface,
  toast
} from '../ui'

interface MockScoreReportProps {
  report: MockScoreReportData
  onUpdateReport: (next: MockScoreReportData) => void
  onBackToLobby: () => void
  onOpenSettings?: () => void
  onReviewListening?: (paperId: number, attemptId: number) => void
  onReviewReading?: (paperId: number, attemptId: number) => void
  onGoWrongBook?: () => void
  onGoWritingTranslation?: () => void
}

const RUBRIC_TIERS = [
  { raw15: 2, label: '2分档（切题差/残缺）', scaled: 14.2 },
  { raw15: 5, label: '5分档（基本切题/语病多）', scaled: 35.5 },
  { raw15: 8, label: '8分档（及格线/表达尚通）', scaled: 56.8 },
  { raw15: 11, label: '11分档（良好/条理清晰）', scaled: 78.1 },
  { raw15: 14, label: '14分档（高分/语言地道）', scaled: 99.4 }
] as const

export default function MockScoreReport({
  report,
  onUpdateReport,
  onBackToLobby,
  onOpenSettings,
  onReviewListening,
  onReviewReading,
  onGoWrongBook,
  onGoWritingTranslation
}: MockScoreReportProps): React.JSX.Element {
  const [aiGrading, setAiGrading] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [aiProgress, setAiProgress] = useState<string | null>(null)
  const aiReqIdRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const offProgressRef = useRef<(() => void) | null>(null)
  const sessionIdRef = useRef(report.sessionId)
  sessionIdRef.current = report.sessionId
  const [showRubric, setShowRubric] = useState(
    report.writingScore === null || report.translationScore === null
  )
  const [showWtFeedback, setShowWtFeedback] = useState(false)
  const [radarOpen, setRadarOpen] = useState(true)

  const [selfWriting, setSelfWriting] = useState<number>(report.writingScore ?? 56.8)
  const [selfTranslation, setSelfTranslation] = useState<number>(report.translationScore ?? 56.8)
  const [savingSelf, setSavingSelf] = useState(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      offProgressRef.current?.()
      offProgressRef.current = null
      const pendingReqId = aiReqIdRef.current
      if (pendingReqId) {
        aiReqIdRef.current = null
        void window.api.ai.abort(pendingReqId).catch(swallow('mockScoreReport.abort'))
      }
    }
  }, [])

  useEffect(() => {
    if (report.writingScore !== null) setSelfWriting(report.writingScore)
  }, [report.writingScore])

  useEffect(() => {
    if (report.translationScore !== null) setSelfTranslation(report.translationScore)
  }, [report.translationScore])

  const themeVersion = useThemeScopeVersion()
  const palette = useMemo(() => {
    void themeVersion
    return chartPalette()
  }, [themeVersion])

  const objectiveTotal = Math.round((report.listeningScore + report.readingScore) * 10) / 10
  const hasFullScore = report.totalScore !== null

  const radarOption = useMemo<EChartsOption>(() => {
    const lPct = Math.round((report.listeningScore / 248.5) * 100)
    const rPct = Math.round((report.readingScore / 248.5) * 100)
    const wPct = report.writingScore !== null ? Math.round((report.writingScore / 106.5) * 100) : 0
    const tPct =
      report.translationScore !== null ? Math.round((report.translationScore / 106.5) * 100) : 0

    return {
      backgroundColor: 'transparent',
      tooltip: {
        ...tooltipBase(palette)
      },
      radar: {
        indicator: [
          { name: '听力 (248.5)', max: 100 },
          { name: '阅读 (248.5)', max: 100 },
          { name: '写作 (106.5)', max: 100 },
          { name: '翻译 (106.5)', max: 100 }
        ],
        axisName: { color: palette.ink2, fontSize: 12 },
        splitLine: { lineStyle: { color: palette.line } },
        splitArea: { show: true, areaStyle: { color: ['transparent', palette.surfaceSunken] } },
        axisLine: { lineStyle: { color: palette.line } }
      },
      series: [
        {
          type: 'radar',
          data: [
            {
              value: [lPct, rPct, wPct, tPct],
              name: '四维能力分布',
              areaStyle: { color: palette.accentSoft },
              lineStyle: { color: palette.accent, width: 2 },
              itemStyle: { color: palette.accent }
            }
          ]
        }
      ]
    }
  }, [report, palette])

  const handleAiGrade = async (): Promise<void> => {
    if (aiGrading) return
    const targetSessionId = report.sessionId
    setAiGrading(true)
    setAiError(null)
    setAiProgress(null)
    const reqId = `mock_grade_${targetSessionId}_${Date.now()}`
    aiReqIdRef.current = reqId
    offProgressRef.current?.()
    const offProgress = window.api.mock.onGradeProgress((p) => {
      if (!mountedRef.current) return
      if (p.sessionId === targetSessionId) setAiProgress(p.label)
    })
    offProgressRef.current = offProgress
    try {
      const updated = await call(() => window.api.mock.gradeSubjective(targetSessionId, reqId))
      if (!mountedRef.current || sessionIdRef.current !== targetSessionId) return
      onUpdateReport(updated)
      setShowWtFeedback(true)
      toast.success('AI 写译精批与 710 总分合成完成！')
    } catch (e) {
      if (!mountedRef.current || sessionIdRef.current !== targetSessionId) return
      setAiError(e instanceof Error ? e.message : String(e))
      // 若写作或翻译其中一项失败而另一项已落库，尝试拉取最新成绩单以展示已落库的局部批改结果
      try {
        const partial = await call(() => window.api.mock.getResult(targetSessionId))
        if (!mountedRef.current || sessionIdRef.current !== targetSessionId) return
        onUpdateReport(partial)
        if (partial.writingFeedback || partial.translationFeedback) {
          setShowWtFeedback(true)
        }
      } catch {
        // 忽略兜底拉取失败
      }
    } finally {
      offProgress()
      if (offProgressRef.current === offProgress) {
        offProgressRef.current = null
      }
      if (aiReqIdRef.current === reqId) {
        aiReqIdRef.current = null
      }
      if (mountedRef.current) {
        setAiProgress(null)
        setAiGrading(false)
      }
    }
  }

  const handleCancelAiGrade = async (): Promise<void> => {
    const reqId = aiReqIdRef.current
    if (!reqId) return
    try {
      await window.api.ai.abort(reqId)
      toast.info('已请求取消 AI 批改，正在进行中的上游请求将尽快终止')
    } catch {
      // 取消是尽力而为
    }
  }

  const handleSaveSelfScore = async (): Promise<void> => {
    if (savingSelf) return
    const targetSessionId = report.sessionId
    setSavingSelf(true)
    try {
      const updated = await call(() =>
        window.api.mock.setSelfScore({
          sessionId: targetSessionId,
          writingScore: selfWriting,
          translationScore: selfTranslation
        })
      )
      if (!mountedRef.current || sessionIdRef.current !== targetSessionId) return
      onUpdateReport(updated)
      toast.success('已保存写译离线自评并合成 710 估算总分')
    } catch (e) {
      if (!mountedRef.current) return
      toast.error(`保存自评失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      if (mountedRef.current) {
        setSavingSelf(false)
      }
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="710 MOCK EXAM REPORT"
        title={report.title}
        description="所有分项分与 710 总分均为基于题型权重的估算分，用于横向追踪实力提升。"
        actions={
          <Button
            size="sm"
            variant="subtle"
            leftIcon={<ArrowLeftIcon size="sm" />}
            onClick={onBackToLobby}
          >
            返回模考大厅
          </Button>
        }
      />

      {/* 总分卡 + 四维雷达图 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Surface elevation="raised" padding="lg" className="space-y-5 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
            <div>
              <span className="text-caption font-medium text-ink-3">
                {hasFullScore ? '710 分制整卷估算总分' : '客观题已出分（听+读 满分 497）'}
              </span>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="tnum font-display text-5xl font-semibold tracking-tight text-accent">
                  {hasFullScore ? report.totalScore!.toFixed(1) : objectiveTotal.toFixed(1)}
                </span>
                <span className="font-mono text-body text-ink-3">
                  / {hasFullScore ? '710' : '497 (待评写译)'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasFullScore && (
                <>
                  {report.totalScore! >= 550 ? (
                    <Badge tone="ok">550+ 优秀冲刺档</Badge>
                  ) : report.totalScore! >= 425 ? (
                    <Badge tone="brand">已过 425 及格线</Badge>
                  ) : (
                    <Badge tone="warn">距 425 及格线差 {(425 - report.totalScore!).toFixed(1)} 分</Badge>
                  )}
                </>
              )}
              <Badge tone="neutral">
                用时 {Math.max(1, Math.round(report.totalDurationMs / 60000))} 分钟
              </Badge>
            </div>
          </div>

          {/* 四科得分条 */}
          <div className="space-y-3">
            {[
              {
                label: `听力 (${report.listeningCorrect}/${report.listeningTotal}题)`,
                score: report.listeningScore,
                max: 248.5
              },
              {
                label: `阅读 (${report.readingCorrect}/${report.readingTotal}题)`,
                score: report.readingScore,
                max: 248.5
              },
              {
                label: `写作 (${report.writingWordCount}词)`,
                score: report.writingScore,
                max: 106.5
              },
              {
                label: `翻译 (${report.translationWordCount}词)`,
                score: report.translationScore,
                max: 106.5
              }
            ].map((item) => {
              const pct = item.score !== null ? Math.min(100, Math.round((item.score / item.max) * 100)) : 0
              return (
                <div key={item.label} className="space-y-1">
                  <div className="flex items-center justify-between text-fine">
                    <span className="font-medium text-ink">{item.label}</span>
                    <span className="tnum font-mono text-ink-2">
                      {item.score !== null ? `${item.score.toFixed(1)} / ${item.max}` : '待评'}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-pill bg-surface-sunken">
                    <div
                      className="h-full rounded-pill bg-accent transition-[width] duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>

          {/* 单科深度复盘跳转 */}
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
            {report.listeningAttemptId && onReviewListening && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onReviewListening(report.listeningPaperId, report.listeningAttemptId!)}
              >
                去听力逐题复盘
              </Button>
            )}
            {report.readingAttemptId && onReviewReading && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onReviewReading(report.readingPaperId, report.readingAttemptId!)}
              >
                去阅读逐题复盘
              </Button>
            )}
            <Button
              size="sm"
              variant="subtle"
              onClick={() => setShowWtFeedback((v) => !v)}
            >
              {showWtFeedback ? '收起写译作答与参考范文' : '查看写译作答、精批与范文'}
            </Button>
            {onGoWrongBook && (
              <Button size="sm" variant="outline" onClick={onGoWrongBook}>
                前往错题本复盘
              </Button>
            )}
            {onGoWritingTranslation && (
              <Button size="sm" variant="ghost" onClick={onGoWritingTranslation}>
                去写译工作台精修
              </Button>
            )}
          </div>
        </Surface>

        {/* ECharts 四维能力雷达图 */}
        <Surface elevation="raised" padding="md" className="flex flex-col justify-between lg:col-span-5">
          <button
            type="button"
            aria-expanded={radarOpen}
            onClick={() => setRadarOpen((v) => !v)}
            className="group flex w-full cursor-pointer items-center justify-between gap-2 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <div>
              <h2 className="text-body font-semibold text-ink group-hover:text-accent">
                听 / 读 / 写 / 译 四维雷达诊断
              </h2>
              <p className="text-caption text-ink-3">各科按满分折算为百分制展示均衡度</p>
            </div>
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border border-line bg-surface-sunken text-ink-2">
              <ChevronRightIcon
                size="xs"
                className={`transition-transform duration-150 motion-reduce:transition-none ${radarOpen ? 'rotate-90' : ''}`}
              />
            </span>
          </button>
          <Collapsible open={radarOpen}>
            <Chart option={radarOption} className="mt-2 h-64 min-h-64" />
          </Collapsible>
        </Surface>
      </div>

      {/* 主观题合分引擎（Path A: AI 一键批改 / Path B: 离线五档自评） */}
      <Surface elevation="raised" padding="md" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-title font-semibold text-ink">主观题（写作 + 翻译）评分与合分</h2>
            <p className="text-fine text-ink-3">
              支持「AI 名师自动精批并合成 710 总分」与「纯离线对照官方范文五档自评」双路径。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              loading={aiGrading}
              leftIcon={<SparklesIcon size="xs" />}
              onClick={() => void handleAiGrade()}
            >
              {aiGrading
                ? aiProgress ?? '正在并行 AI 精批写作与翻译…'
                : '一键 AI 批改写译并生成 710 总分'}
            </Button>
            {aiGrading && (
              <Button size="sm" variant="ghost" onClick={() => void handleCancelAiGrade()}>
                取消批改
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowRubric((v) => !v)}
            >
              {showRubric ? '收起离线五档自评' : '离线对照范文五档自评'}
            </Button>
          </div>
        </div>

        {aiError && (
          <InlineAlert
            tone="bad"
            action={
              isMissingApiKey(aiError) && onOpenSettings ? (
                <Button size="xs" variant="subtle" onClick={onOpenSettings}>
                  去配置 API Key
                </Button>
              ) : undefined
            }
          >
            {aiError}
          </InlineAlert>
        )}

        <Collapsible open={showRubric} unmountOnClose>
          <div className="space-y-4 border-t border-line pt-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2.5 rounded-ctl border border-line bg-surface-sunken/50 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-fine font-semibold text-ink">Part I 写作离线五档自评</span>
                  <span className="tnum font-mono text-fine font-semibold text-accent">
                    {selfWriting.toFixed(1)} / 106.5
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {RUBRIC_TIERS.map((tier) => {
                    const active = Math.abs(selfWriting - tier.scaled) < 0.2
                    return (
                      <button
                        key={tier.raw15}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelfWriting(tier.scaled)}
                        className={`rounded-sm border px-2 py-1 text-caption transition-colors ${
                          active
                            ? 'border-accent bg-accent-soft font-semibold text-accent'
                            : 'border-line bg-surface text-ink-2 hover:border-accent/50 hover:bg-surface-sunken hover:text-ink'
                        }`}
                      >
                        {tier.raw15}分 ({tier.scaled})
                      </button>
                    )
                  })}
                </div>
                <Slider
                  min={0}
                  max={106.5}
                  step={0.5}
                  value={selfWriting}
                  onValueChange={setSelfWriting}
                  aria-label="Part I 写作离线自评分数"
                  valueText={`${selfWriting.toFixed(1)} / 106.5`}
                />
              </div>

              <div className="space-y-2.5 rounded-ctl border border-line bg-surface-sunken/50 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-fine font-semibold text-ink">Part IV 翻译离线五档自评</span>
                  <span className="tnum font-mono text-fine font-semibold text-accent">
                    {selfTranslation.toFixed(1)} / 106.5
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {RUBRIC_TIERS.map((tier) => {
                    const active = Math.abs(selfTranslation - tier.scaled) < 0.2
                    return (
                      <button
                        key={tier.raw15}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelfTranslation(tier.scaled)}
                        className={`rounded-sm border px-2 py-1 text-caption transition-colors ${
                          active
                            ? 'border-accent bg-accent-soft font-semibold text-accent'
                            : 'border-line bg-surface text-ink-2 hover:border-accent/50 hover:bg-surface-sunken hover:text-ink'
                        }`}
                      >
                        {tier.raw15}分 ({tier.scaled})
                      </button>
                    )
                  })}
                </div>
                <Slider
                  min={0}
                  max={106.5}
                  step={0.5}
                  value={selfTranslation}
                  onValueChange={setSelfTranslation}
                  aria-label="Part IV 翻译离线自评分数"
                  valueText={`${selfTranslation.toFixed(1)} / 106.5`}
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                size="sm"
                variant="primary"
                loading={savingSelf}
                onClick={() => void handleSaveSelfScore()}
              >
                保存离线自评并合成 710 总分
              </Button>
            </div>
          </div>
        </Collapsible>

        <Collapsible open={showWtFeedback} unmountOnClose>
          <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-ctl border border-line bg-surface-sunken/40 p-4">
              <h3 className="text-body font-semibold text-ink">Part I 写作作答与官方范文对照</h3>
              <p className="selectable text-caption text-ink-3">{report.writingReference.directions}</p>
              <div className="rounded-ctl border border-line bg-surface p-3 text-fine">
                <span className="mb-1 block font-semibold text-ink">你的作文：</span>
                <p className="selectable whitespace-pre-wrap text-ink-2">
                  {report.writingContent || '（未填写）'}
                </p>
              </div>
              <CollapsibleSection
                variant="subtle"
                title="参考范文"
                defaultOpen={false}
                bodyClassName="bg-surface px-3.5 py-3 text-fine"
              >
                <p className="selectable whitespace-pre-wrap text-ink-2">{report.writingReference.essay}</p>
              </CollapsibleSection>
              {report.writingFeedback && (
                <div className="rounded-ctl border border-line bg-surface p-3 text-fine">
                  <span className="mb-1 block font-semibold text-ok">AI 批改详情：</span>
                  <MarkdownView text={stripGradingMetaBlock(report.writingFeedback)} />
                </div>
              )}
            </div>

            <div className="space-y-3 rounded-ctl border border-line bg-surface-sunken/40 p-4">
              <h3 className="text-body font-semibold text-ink">Part IV 翻译作答与参考译文对照</h3>
              <p className="selectable text-caption text-ink-3">{report.translationReference.sourceCn}</p>
              <div className="rounded-ctl border border-line bg-surface p-3 text-fine">
                <span className="mb-1 block font-semibold text-ink">你的译文：</span>
                <p className="selectable whitespace-pre-wrap text-ink-2">
                  {report.translationContent || '（未填写）'}
                </p>
              </div>
              <CollapsibleSection
                variant="subtle"
                title="参考译文"
                defaultOpen={false}
                bodyClassName="bg-surface px-3.5 py-3 text-fine"
              >
                <p className="selectable whitespace-pre-wrap text-ink-2">
                  {report.translationReference.transEn}
                </p>
              </CollapsibleSection>
              {report.translationFeedback && (
                <div className="rounded-ctl border border-line bg-surface p-3 text-fine">
                  <span className="mb-1 block font-semibold text-ok">AI 批改详情：</span>
                  <MarkdownView text={stripGradingMetaBlock(report.translationFeedback)} />
                </div>
              )}
            </div>
          </div>
        </Collapsible>
      </Surface>
    </div>
  )
}
