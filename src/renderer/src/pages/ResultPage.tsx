import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CET4_SECTION_TITLES,
  CET6_SECTION_TITLES,
  type AttemptResult,
  type ExamLevel,
  type QuestionDetail,
  type SectionCode,
  type TranscriptLine
} from '@shared/types/domain'
import type { SectionDrillMode } from '@shared/types/section-drill'
import { call } from '../lib/ipc'
import { formatClockMs } from '../lib/format'
import { setForegroundAudioActive } from '../lib/audio-ducking'
import { cn } from '../lib/cn'
import { prefersReducedMotion } from '../lib/view-transition'
import {
  AlertCircleIcon,
  ArrowRightIcon,
  Badge,
  Button,
  CheckCircleIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Collapsible,
  Divider,
  EmptyState,
  HeadphonesIcon,
  MinusIcon,
  SectionLabel,
  Segmented,
  Surface,
  toast,
  type SegmentedOption
} from '../components/ui'
import { ContentContainer } from '../components/layout'
import AiExplanation from '../components/ai/AiExplanation'
import LookupableText from '../components/vocab/LookupableText'
import GranularReplayMenu from '../components/player/GranularReplayMenu'

interface ResultPageProps {
  result: AttemptResult
  questions?: QuestionDetail[]
  /** 试卷音频地址，用于成绩单页题级三粒度回听 */
  audioUrl?: string | null
  /** 试卷逐句原文，用于推导三粒度回听时间窗 */
  transcripts?: TranscriptLine[]
  /** 试卷级别（CET4/CET6），可选，未传时从 paperLabel/questions 自动推断 */
  level?: 'CET4' | 'CET6'
  /** 试卷标题，如「2023年6月 第1套」 */
  paperLabel: string
  onBack: () => void
  onReviewInPlayer?: () => void
  onGoWrongBook?: () => void
  onOpenSettings?: () => void
  onOpenSectionDrill?: (target: {
    level?: ExamLevel
    section?: SectionCode
    mode?: SectionDrillMode
  }) => void
  /** 嵌入 AppShell 内容区（如模考成绩单听力复盘）时隐藏窗口拖拽顶栏，避免双顶栏与双滚动条 */
  embedded?: boolean
  /** 自定义返回按钮文案，默认「返回听力真题」 */
  backLabel?: string
}

type DetailFilter = 'all' | 'wrong'

const SECTION_CODES: readonly SectionCode[] = ['A', 'B', 'C'] as const

const SECTION_INDEX: Record<SectionCode, string> = {
  A: '01',
  B: '02',
  C: '03'
}

const SECTION_BADGE_TONE: Record<SectionCode, 'sectionA' | 'sectionB' | 'sectionC'> = {
  A: 'sectionA',
  B: 'sectionB',
  C: 'sectionC'
}

function easeOutExpo(t: number): number {
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)
}

function resolvePaperLevel(
  level: 'CET4' | 'CET6' | undefined,
  paperLabel: string,
  questions?: QuestionDetail[]
): 'CET4' | 'CET6' {
  if (level) return level
  if (questions && questions.length > 0) {
    if (questions.some((q) => q.type === 'news')) return 'CET4'
    if (questions.some((q) => q.type === 'lecture')) return 'CET6'
  }
  const upper = paperLabel.toUpperCase()
  if (upper.includes('CET-4') || upper.includes('CET4') || paperLabel.includes('四级')) {
    return 'CET4'
  }
  return 'CET6'
}

/**
 * 成绩单页（招牌时刻 #3「成绩单」）。
 *
 * ⚠️ 分数口径：`scaledScore` 是 `correct/25*248.5` 的线性近似，
 * 官方报道分走常模正态转换（公式未公开），因此必须显式标注「估算分」与参考说明。
 */
export default function ResultPage({
  result,
  questions,
  audioUrl = null,
  transcripts,
  level,
  paperLabel,
  onBack,
  onReviewInPlayer,
  onGoWrongBook,
  onOpenSettings,
  onOpenSectionDrill,
  embedded = false,
  backLabel = '返回听力真题'
}: ResultPageProps): React.JSX.Element {
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [certOpen, setCertOpen] = useState(true)
  const [detailFilter, setDetailFilter] = useState<DetailFilter>('all')
  const [addingUnanswered, setAddingUnanswered] = useState(false)
  const [unansweredAdded, setUnansweredAdded] = useState(false)
  const [playingWindow, setPlayingWindow] = useState<{
    questionId: number
    startMs: number
    endMs: number
  } | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const stopEndSecRef = useRef<number | null>(null)
  const pendingReplayRef = useRef<{ questionId: number; startMs: number; endMs: number } | null>(
    null
  )
  const scoreRef = useRef<HTMLSpanElement | null>(null)
  const reduceMotion = prefersReducedMotion()

  const stopReplay = useCallback(() => {
    const audio = audioRef.current
    if (audio) audio.pause()
    pendingReplayRef.current = null
    stopEndSecRef.current = null
    setPlayingWindow(null)
    setForegroundAudioActive('review', false)
  }, [])

  const startAudioWindow = useCallback(
    (audio: HTMLAudioElement, target: { questionId: number; startMs: number; endMs: number }) => {
      const startSec = Math.max(0, target.startMs / 1000)
      const endSec = target.endMs > target.startMs ? target.endMs / 1000 : null
      stopEndSecRef.current = endSec
      try {
        audio.currentTime = startSec
        setPlayingWindow(target)
        setForegroundAudioActive('review', true)
        void audio.play().catch((err: unknown) => {
          stopEndSecRef.current = null
          setPlayingWindow(null)
          setForegroundAudioActive('review', false)
          toast.error(`音频播放失败：${err instanceof Error ? err.message : String(err)}`)
        })
      } catch (err) {
        stopEndSecRef.current = null
        setPlayingWindow(null)
        setForegroundAudioActive('review', false)
        toast.error(`音频定位失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    []
  )

  useEffect(() => {
    const audio = new Audio()
    audio.preload = 'auto'
    audioRef.current = audio

    const onTimeUpdate = (): void => {
      const endSec = stopEndSecRef.current
      if (endSec !== null && audio.currentTime >= endSec) {
        audio.pause()
        stopEndSecRef.current = null
        setPlayingWindow(null)
        setForegroundAudioActive('review', false)
      }
    }
    const onEnded = (): void => {
      stopEndSecRef.current = null
      setPlayingWindow(null)
      setForegroundAudioActive('review', false)
    }
    const onLoadedMetadata = (): void => {
      const pending = pendingReplayRef.current
      if (!pending) return
      pendingReplayRef.current = null
      startAudioWindow(audio, pending)
    }
    const onError = (): void => {
      const hadIntent = pendingReplayRef.current !== null || stopEndSecRef.current !== null
      pendingReplayRef.current = null
      stopEndSecRef.current = null
      setPlayingWindow(null)
      setForegroundAudioActive('review', false)
      if (hadIntent) {
        toast.error('音频加载失败，请确认音频文件完整')
      }
    }

    audio.addEventListener('timeupdate', onTimeUpdate)
    audio.addEventListener('ended', onEnded)
    audio.addEventListener('loadedmetadata', onLoadedMetadata)
    audio.addEventListener('error', onError)
    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate)
      audio.removeEventListener('ended', onEnded)
      audio.removeEventListener('loadedmetadata', onLoadedMetadata)
      audio.removeEventListener('error', onError)
      pendingReplayRef.current = null
      stopEndSecRef.current = null
      setForegroundAudioActive('review', false)
      audio.pause()
      audio.src = ''
      audioRef.current = null
    }
  }, [startAudioWindow])

  const playReplayWindow = useCallback(
    (questionId: number, startMs: number, endMs: number) => {
      if (!audioUrl) return
      const audio = audioRef.current
      if (!audio) return
      const target = { questionId, startMs, endMs }

      if (audio.src !== audioUrl) {
        audio.pause()
        pendingReplayRef.current = target
        stopEndSecRef.current = null
        setPlayingWindow(null)
        audio.src = audioUrl
        audio.load()
        return
      }

      if (audio.readyState < 1) {
        pendingReplayRef.current = target
        return
      }

      pendingReplayRef.current = null
      startAudioWindow(audio, target)
    },
    [audioUrl, startAudioWindow]
  )

  useEffect(() => {
    setExpandedId(null)
    setDetailFilter('all')
    setAddingUnanswered(false)
    setUnansweredAdded(false)
    stopReplay()
  }, [result.attemptId, stopReplay])

  const questionMap = useMemo(() => {
    const map = new Map<number, QuestionDetail>()
    if (questions) {
      for (const q of questions) map.set(q.id, q)
    }
    return map
  }, [questions])

  const unansweredItems = useMemo(
    () => result.items.filter((item) => item.selectedLabel === null),
    [result.items]
  )
  const unanswered = unansweredItems.length
  const wrong = result.totalCount - result.correctCount - unanswered
  const issueCount = wrong + unanswered
  const resolvedLevel = resolvePaperLevel(level, paperLabel, questions)
  const sectionTitles = resolvedLevel === 'CET4' ? CET4_SECTION_TITLES : CET6_SECTION_TITLES
  const wrongBookCount = wrong + (unansweredAdded ? unanswered : 0)

  const handleAddUnansweredToWrongBook = async (): Promise<void> => {
    if (unansweredItems.length === 0 || addingUnanswered || unansweredAdded) return
    setAddingUnanswered(true)
    try {
      const res = await call(() =>
        window.api.wrongbook.addBatch(
          unansweredItems.map((i) => i.questionId),
          '未作答'
        )
      )
      setUnansweredAdded(true)
      toast.success(
        res.added > 0
          ? `已将 ${res.added} 道未作答题加入错题本（标为「未作答」）`
          : '这些未作答题已在错题本中'
      )
    } catch (err) {
      toast.error(`加入错题本失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setAddingUnanswered(false)
    }
  }
  const accuracyPct =
    result.totalCount === 0 ? 0 : Math.round((result.correctCount / result.totalCount) * 100)

  // rAF count-up：直接写入 scoreRef.current.textContent，全程 0 次 React setState
  useEffect(() => {
    const el = scoreRef.current
    if (!el) return

    const target = result.scaledScore
    if (prefersReducedMotion() || target <= 0) {
      el.textContent = target.toFixed(1)
      return
    }

    const duration = 520
    let rafId = 0
    let startTime: number | null = null
    el.textContent = '0.0'

    const tick = (now: number): void => {
      if (startTime === null) startTime = now
      const t = Math.min(1, (now - startTime) / duration)
      const val = target * easeOutExpo(t)
      el.textContent = val.toFixed(1)
      if (t < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        el.textContent = target.toFixed(1)
      }
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [result.attemptId, result.scaledScore])

  const filterOptions: SegmentedOption<DetailFilter>[] = useMemo(
    () => [
      { label: `全部 (${result.items.length})`, value: 'all' },
      { label: `错题 (${issueCount})`, value: 'wrong' }
    ],
    [result.items.length, issueCount]
  )

  const visibleItems = useMemo(
    () =>
      detailFilter === 'wrong'
        ? result.items.filter((item) => !item.isCorrect)
        : result.items,
    [detailFilter, result.items]
  )

  const staggerClass = reduceMotion ? '' : 'rise'

  const headerActions = (
    <>
      <Button
        variant="ghost"
        size="sm"
        leftIcon={<ChevronLeftIcon size="sm" />}
        onClick={onBack}
        className={cn(!embedded && 'app-no-drag -ml-2', 'shrink-0')}
      >
        {backLabel}
      </Button>

      <Divider orientation="vertical" className="h-4 shrink-0" />

      <h1
        tabIndex={-1}
        className="min-w-0 truncate font-display text-title font-medium tracking-tight text-ink focus:outline-none"
      >
        {paperLabel} · 成绩单
      </h1>

      <Badge tone={result.mode === 'mock' ? 'brand' : 'neutral'} className="shrink-0">
        {result.mode === 'mock' ? '全真模考' : '自主练习'}
      </Badge>

      {(onReviewInPlayer || onGoWrongBook) && (
        <div className={cn(!embedded && 'app-no-drag', 'ml-auto flex shrink-0 items-center gap-2')}>
          {onReviewInPlayer && (
            <Button
              variant="outline"
              size="sm"
              leftIcon={<HeadphonesIcon size="xs" />}
              onClick={onReviewInPlayer}
              title="回到原卷对照选项与原文重听精听"
            >
              回原卷精听复盘
            </Button>
          )}
          {onGoWrongBook && (
            <Button
              variant="primary"
              size="sm"
              rightIcon={<ArrowRightIcon size="xs" />}
              onClick={onGoWrongBook}
              title="前往错题本集中攻克错题"
            >
              前往错题本{wrongBookCount > 0 ? `（${wrongBookCount} 题）` : ''}
            </Button>
          )}
        </div>
      )}
    </>
  )

  const ContentWrapper = embedded ? 'div' : 'main'

  return (
    <div className={cn(embedded ? 'space-y-6 text-ink' : 'flex h-full flex-col bg-canvas text-ink')}>
      {embedded ? (
        <Surface elevation="raised" padding="sm">
          <div className="flex flex-wrap items-center gap-3">{headerActions}</div>
        </Surface>
      ) : (
        /* T2 标题栏安全区顶栏（退出 Studio 暗场，恢复 Editorial 纸张质感） */
        <header
          data-app-header="true"
          className="app-drag-region app-titlebar-safe-end shrink-0 border-b border-line bg-surface"
        >
          <div className="flex h-14 items-center gap-3 px-6">{headerActions}</div>
        </header>
      )}

      <ContentWrapper className={cn(embedded ? '' : 'min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-8')}>
        <ContentContainer width="narrow">
          {/* 单层证书表面 + 内部 1px 编辑双线框（无嵌套阴影卡片） */}
          <Surface
            elevation="raised"
            padding="none"
            className="relative overflow-hidden border-line-strong p-2.5 sm:p-3"
          >
            <div className="rounded-ctl border border-line px-5 py-6 sm:px-8 sm:py-7">
              {/* 证书发行眉栏 */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3 font-mono text-caption tracking-wider text-ink-3 uppercase">
                <div className="flex flex-wrap items-center gap-3">
                  <span>Acoustic Assessment Certificate</span>
                  {!certOpen && (
                    <span className="tnum font-semibold text-ink normal-case">
                      {result.scaledScore.toFixed(1)} / 248.5 · 正确率 {accuracyPct}%
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 normal-case">
                  <span className="tnum">
                    {paperLabel} · 用时 {formatClockMs(result.durationMs)}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-expanded={certOpen}
                    onClick={() => setCertOpen((v) => !v)}
                  >
                    <ChevronRightIcon
                      size="xs"
                      className={cn(
                        'transition-transform duration-150 motion-reduce:transition-none',
                        certOpen && 'rotate-90'
                      )}
                    />
                    <span>{certOpen ? '收起详情' : '展开详情'}</span>
                  </Button>
                </div>
              </div>

              <Collapsible open={certOpen}>
                <div>
                  {/* 总分 count-up 与估算分标注 */}
              <div className="mt-6 flex flex-col items-center text-center">
                <div className="flex items-baseline gap-2.5">
                  <span
                    ref={scoreRef}
                    className="tnum font-display text-display-xl leading-none tracking-tight text-ink"
                  >
                    {result.scaledScore.toFixed(1)}
                  </span>
                  <span className="tnum font-mono text-body text-ink-3">/ 248.5</span>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <Badge tone="warn">估算分</Badge>
                  <span className="tnum font-mono text-caption text-ink-3">
                    正确率 {accuracyPct}%
                  </span>
                </div>
                <p className="mt-2 max-w-md text-caption leading-relaxed text-ink-3">
                  按答对题数 / {result.totalCount} × 248.5 线性折算；官方采用常模转换，此分数仅供趋势参考
                </p>
              </div>

              {/* 4 格统计（细线分栏，非嵌套卡，克制错峰入场） */}
              <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-line pt-5 sm:grid-cols-4">
                <div
                  className={cn('border-l-2 border-ok pl-3', staggerClass)}
                  style={reduceMotion ? undefined : { animationDelay: '60ms' }}
                >
                  <dt className="text-caption text-ink-3">正确题数</dt>
                  <dd className="tnum mt-1 font-mono text-heading font-semibold text-ok">
                    {result.correctCount}
                    <span className="ml-1 text-fine font-normal text-ink-3">
                      / {result.totalCount}
                    </span>
                  </dd>
                </div>

                <div
                  className={cn('border-l-2 border-bad pl-3', staggerClass)}
                  style={reduceMotion ? undefined : { animationDelay: '120ms' }}
                >
                  <dt className="text-caption text-ink-3">答错题数</dt>
                  <dd className="tnum mt-1 font-mono text-heading font-semibold text-bad">
                    {wrong}
                  </dd>
                </div>

                <div
                  className={cn('border-l-2 border-line-strong pl-3', staggerClass)}
                  style={reduceMotion ? undefined : { animationDelay: '180ms' }}
                >
                  <dt className="text-caption text-ink-3">未作答</dt>
                  <dd className="tnum mt-1 font-mono text-heading font-semibold text-ink-2">
                    {unanswered}
                  </dd>
                </div>

                <div
                  className={cn('border-l-2 border-accent pl-3', staggerClass)}
                  style={reduceMotion ? undefined : { animationDelay: '240ms' }}
                >
                  <dt className="text-caption text-ink-3">作答用时</dt>
                  <dd className="tnum mt-1 font-mono text-heading font-semibold text-ink">
                    {formatClockMs(result.durationMs)}
                  </dd>
                </div>
              </dl>

              {/* Section 01..03 分项得分条 */}
              <div className="mt-6 border-t border-line pt-5">
                <SectionLabel index="01" className="mb-3.5">
                  分项正确率
                </SectionLabel>
                <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
                  {SECTION_CODES.map((code, idx) => {
                    const stat = result.sectionStats.find((item) => item.code === code)
                    const total = stat?.total ?? 0
                    const correct = stat?.correct ?? 0
                    const rate = total === 0 ? 0 : Math.round((correct / total) * 100)

                    return (
                      <div
                        key={code}
                        className={cn('space-y-2', staggerClass)}
                        style={reduceMotion ? undefined : { animationDelay: `${280 + idx * 60}ms` }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-caption text-ink-3">
                            {SECTION_INDEX[code]} · SECTION {code}
                          </span>
                          <Badge tone={SECTION_BADGE_TONE[code]}>
                            {sectionTitles[code].replace(/^Section\s+[A-C]\s+/, '')}
                          </Badge>
                        </div>

                        <div className="flex items-baseline gap-1">
                          <span className="tnum font-mono text-heading font-semibold text-ink">
                            {correct}
                          </span>
                          <span className="tnum font-mono text-fine text-ink-3">/ {total}</span>
                          <span className="tnum ml-auto font-mono text-fine font-semibold text-ink-2">
                            {rate}%
                          </span>
                        </div>

                        <div
                          role="progressbar"
                          aria-label={`${sectionTitles[code]} 正确率`}
                          aria-valuemin={0}
                          aria-valuenow={rate}
                          aria-valuemax={100}
                          aria-valuetext={`${correct} / ${total}（${rate}%）`}
                          className="h-1.5 overflow-hidden rounded-pill bg-surface-sunken"
                        >
                          <div
                            className="ui-progress-fill h-full rounded-pill bg-accent"
                            style={{
                              width: `${rate}%`,
                              animationDelay: reduceMotion ? undefined : `${300 + idx * 70}ms`
                            }}
                          />
                        </div>

                        {total > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const target = {
                                level: resolvedLevel,
                                section: code,
                                mode: (correct < total ? 'intensive' : 'timed') as SectionDrillMode
                              }
                              if (onOpenSectionDrill) {
                                onOpenSectionDrill(target)
                              } else {
                                window.dispatchEvent(
                                  new CustomEvent('cet6:open-section-drill', { detail: target })
                                )
                              }
                            }}
                            className={cn(
                              'inline-flex items-center gap-1 pt-0.5 text-caption transition-colors hover:underline',
                              rate < 80 ? 'font-medium text-accent' : 'text-ink-3 hover:text-ink'
                            )}
                          >
                            <span>{rate < 80 ? '专项补强此节' : '前往本节专项'}</span>
                            <ArrowRightIcon size={11} />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
                </div>
              </Collapsible>
            </div>
          </Surface>

          {/* 逐题详情区 */}
          <Surface elevation="raised" padding="none" className="mt-5 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h2 className="text-title font-semibold text-ink">逐题详情</h2>
                <span className="tnum font-mono text-caption text-ink-3">
                  答错 {wrong} 题 · 未作答 {unanswered} 题
                </span>
                {unanswered > 0 && (
                  <Button
                    size="xs"
                    variant={unansweredAdded ? 'ghost' : 'outline'}
                    disabled={addingUnanswered || unansweredAdded}
                    loading={addingUnanswered}
                    onClick={() => void handleAddUnansweredToWrongBook()}
                  >
                    {unansweredAdded
                      ? '未作答题已入错题本'
                      : `将 ${unanswered} 道未作答题加入错题本`}
                  </Button>
                )}
              </div>

              <Segmented
                size="sm"
                aria-label="逐题详情筛选"
                options={filterOptions}
                value={detailFilter}
                onChange={setDetailFilter}
              />
            </div>

            {visibleItems.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  compact
                  title="本卷全部答对"
                  hint="没有答错或漏答的题目，继续保持当前状态。"
                />
              </div>
            ) : (
              <ul>
                {visibleItems.map((item) => {
                  const isUnanswered = item.selectedLabel === null
                  const expanded = expandedId === item.questionId
                  const qDetail = questionMap.get(item.questionId)
                  const isPlayingThis = playingWindow?.questionId === item.questionId

                  return (
                    <li key={item.questionId} className="border-b border-line last:border-0">
                      <div
                        className={cn(
                          'flex min-h-11 w-full items-center gap-2 pr-5 transition-colors',
                          item.isCorrect
                            ? 'hover:bg-surface-sunken'
                            : 'bg-bad-soft/45 hover:bg-bad-soft/75'
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedId(expanded ? null : item.questionId)}
                          aria-expanded={expanded}
                          className="flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2.5 pl-5 text-left"
                        >
                          <span className="tnum w-8 shrink-0 font-mono text-fine font-semibold text-ink-3">
                            #{String(item.qNo).padStart(2, '0')}
                          </span>

                          <span className="flex items-center gap-2 font-mono text-fine">
                            <span
                              className={cn(
                                'tnum inline-flex min-w-5 justify-center rounded-xs border px-1.5 py-0.5 text-caption',
                                isUnanswered
                                  ? 'border-line bg-surface-sunken text-ink-3'
                                  : item.isCorrect
                                    ? 'border-ok/35 bg-ok-soft text-ok'
                                    : 'border-bad/35 bg-bad-soft text-bad'
                              )}
                            >
                              {isUnanswered ? '未答' : item.selectedLabel}
                            </span>
                            <ArrowRightIcon size="xs" className="text-ink-3" />
                            <span className="tnum inline-flex min-w-5 justify-center rounded-xs border border-line-strong bg-surface px-1.5 py-0.5 text-caption font-semibold text-ink">
                              {item.answerLabel}
                            </span>
                          </span>

                          <span className="ml-auto flex items-center gap-2.5">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 text-fine font-medium',
                                item.isCorrect
                                  ? 'text-ok'
                                  : isUnanswered
                                    ? 'text-ink-3'
                                    : 'text-bad'
                              )}
                            >
                              {item.isCorrect ? (
                                <>
                                  <CheckCircleIcon size="xs" />
                                  <span>正确</span>
                                </>
                              ) : isUnanswered ? (
                                <>
                                  <MinusIcon size="xs" />
                                  <span>未作答</span>
                                </>
                              ) : (
                                <>
                                  <AlertCircleIcon size="xs" />
                                  <span>错误</span>
                                </>
                              )}
                            </span>

                            <ChevronRightIcon
                              size="sm"
                              className={cn(
                                'text-ink-3 transition-transform duration-150',
                                expanded && 'rotate-90'
                              )}
                            />
                          </span>
                        </button>

                        {audioUrl && (
                          <GranularReplayMenu
                            question={qDetail ?? { id: item.questionId }}
                            transcripts={transcripts}
                            isPlaying={isPlayingThis}
                            activeRange={isPlayingThis ? playingWindow : null}
                            onPlayWindow={(startMs, endMs) =>
                              playReplayWindow(item.questionId, startMs, endMs)
                            }
                            onStop={stopReplay}
                          />
                        )}
                      </div>

                      <Collapsible open={expanded} unmountOnClose>
                        <div className="space-y-3.5 border-t border-line bg-surface-sunken px-5 py-4">
                          {(() => {
                            const detail = questionMap.get(item.questionId)
                            if (!detail) return null
                            return (
                              <div className="space-y-2.5">
                                {detail.stem && (
                                  <p className="max-w-[68ch] text-reading leading-[1.68] text-ink">
                                    <LookupableText
                                      text={detail.stem}
                                      questionId={item.questionId}
                                      clickLookup
                                    />
                                  </p>
                                )}
                                <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                  {detail.options.map((opt) => {
                                    const isRightOpt = opt.label === item.answerLabel
                                    const isWrongPicked =
                                      opt.label === item.selectedLabel && !item.isCorrect
                                    return (
                                      <li
                                        key={opt.label}
                                        className={cn(
                                          'flex items-start gap-2 rounded-ctl border px-3 py-2 text-fine',
                                          isRightOpt
                                            ? 'border-ok/40 bg-ok-soft text-ok'
                                            : isWrongPicked
                                              ? 'border-bad/40 bg-bad-soft text-bad'
                                              : 'border-line bg-surface text-ink-2'
                                        )}
                                      >
                                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border border-current/25 font-mono text-micro font-semibold">
                                          {isRightOpt ? <CheckIcon size="xs" /> : opt.label}
                                        </span>
                                        <LookupableText
                                          text={opt.content}
                                          questionId={item.questionId}
                                          clickLookup
                                          className="min-w-0 flex-1 text-reading leading-[1.68]"
                                        />
                                      </li>
                                    )
                                  })}
                                </ul>
                              </div>
                            )
                          })()}
                          {item.explanation && (
                            <p className="selectable max-w-[68ch] whitespace-pre-wrap text-body leading-[1.68] text-ink-2">
                              {item.explanation}
                            </p>
                          )}
                          <AiExplanation
                            questionId={item.questionId}
                            selectedLabel={item.selectedLabel}
                            onOpenSettings={onOpenSettings}
                          />
                        </div>
                      </Collapsible>
                    </li>
                  )
                })}
              </ul>
            )}
          </Surface>

          {/* 底部快速动作条 */}
          <div className="mt-5 flex flex-wrap items-center gap-3 pb-4">
            <Button variant="subtle" onClick={onBack}>
              {backLabel}
            </Button>
            {onReviewInPlayer && (
              <Button
                variant="outline"
                leftIcon={<HeadphonesIcon size="xs" />}
                onClick={onReviewInPlayer}
              >
                回原卷精听复盘
              </Button>
            )}
            {onGoWrongBook && (
              <Button
                variant="outline"
                rightIcon={<ArrowRightIcon size="xs" />}
                onClick={onGoWrongBook}
                title="前往错题本集中攻克所有错题"
              >
                前往错题本
              </Button>
            )}
            <span className="tnum text-caption text-ink-3">
              {wrong > 0 && unansweredAdded && unanswered > 0
                ? `答错的 ${wrong} 题与未作答的 ${unanswered} 题均已加入错题本`
                : wrong > 0
                  ? `答错的 ${wrong} 题已自动加入错题本`
                  : unansweredAdded && unanswered > 0
                    ? `未作答的 ${unanswered} 题已加入错题本`
                    : '本次作答无新增错题，记录已保存'}
            </span>
          </div>
        </ContentContainer>
      </ContentWrapper>
    </div>
  )
}
