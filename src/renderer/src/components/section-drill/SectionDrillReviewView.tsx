import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  getSectionTitle,
  normalizeWrongBookTag,
  WRONGBOOK_PRESET_TAGS,
  type TranscriptLine
} from '@shared/types/domain'
import { buildEvidenceReplayWindows } from '@shared/replay-windows'
import type {
  ListeningUnitDetail,
  SectionDrillReviewItem,
  SectionDrillStartInput,
  SectionDrillSubmitResult
} from '@shared/types/section-drill'
import type { LectureNoteItem, ReviewJumpTarget } from '../../stores/section-drill.store'
import { call } from '../../lib/ipc'
import { formatClockMs } from '../../lib/format'
import { cn } from '../../lib/cn'
import { setForegroundAudioActive } from '../../lib/audio-ducking'
import { resolveSpeaker } from '../transcript/speaker'
import SpeakerBadge from '../transcript/SpeakerBadge'
import LookupableText from '../vocab/LookupableText'
import AiExplanation from '../ai/AiExplanation'
import { WrongCardMetaEditor } from '../wrongbook/WrongCardMetaEditor'
import GranularReplayMenu from '../player/GranularReplayMenu'
import { ContentContainer } from '../layout'
import {
  AlertCircleIcon,
  ArrowRightIcon,
  Badge,
  BookmarkIcon,
  Button,
  CheckCircleIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Collapsible,
  CollapsibleSection,
  Divider,
  EmptyState,
  FlagIcon,
  HeadphonesIcon,
  MinusIcon,
  PauseIcon,
  PenLineIcon,
  PlayIcon,
  RefreshIcon,
  SectionLabel,
  Segmented,
  SparklesIcon,
  Surface,
  toast,
  type SegmentedOption
} from '../ui'

type ReviewFilter = 'all' | 'wrong' | 'bookmarked'

interface ActiveClipPlayback {
  key: string
  rate: number
  startMs?: number
  endMs?: number
}

const MODE_LABELS: Record<SectionDrillSubmitResult['mode'], string> = {
  intensive: '渐进精听',
  timed: '限时实战',
  wrong_retry: '错题重练'
}

export interface SectionDrillReviewViewProps {
  result: SectionDrillSubmitResult
  units: ListeningUnitDetail[]
  bookmarksByUnit: Record<string, number[]>
  notesByUnit: Record<string, LectureNoteItem[]>
  onExit: () => void
  onReenterStudio: (target?: Omit<ReviewJumpTarget, 'nonce'>) => void
  onStartNext?: (input: SectionDrillStartInput) => void | Promise<void>
  onUpdateItemMeta: (
    questionId: number,
    patch: { existingTags?: string[]; existingNote?: string | null; inWrongBook?: boolean }
  ) => void
}

/**
 * 专项训练训后复盘与诊断页（Editorial 纸面）。
 *
 * ⚠️ 红线守卫：
 * 1. 渲染本视图时严禁挂载 `[data-surface="studio"]`，恢复暖纸 Editorial 质感；
 * 2. 单题原音复听严禁使用 `questions.audio_start_ms`，一律消费 `item.evidenceWindow`，
 *    缺失时兜底跳所属单元起点 `[unit.audioStartMs, unit.audioEndMs]`；
 * 3. 错因标签/笔记落库统一传 `upsert: true`，保障答对标旗题也可正常归因不报错。
 */
export default function SectionDrillReviewView({
  result,
  units,
  bookmarksByUnit,
  notesByUnit,
  onExit,
  onReenterStudio,
  onStartNext,
  onUpdateItemMeta
}: SectionDrillReviewViewProps): React.JSX.Element {
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [expandedAiIds, setExpandedAiIds] = useState<Set<number>>(() => new Set())
  const [expandedMetaIds, setExpandedMetaIds] = useState<Set<number>>(() => new Set())
  const [toggledItemIds, setToggledItemIds] = useState<Set<number>>(() => new Set())
  const [diagOpen, setDiagOpen] = useState(true)
  const [savingQuestionIds, setSavingQuestionIds] = useState<Set<number>>(() => new Set())
  const [startingNext, setStartingNext] = useState<'retry' | 'next' | null>(null)

  // 轻量独立单题原音复听播放器（不干扰全局 WaveSurfer）
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const stopEndSecRef = useRef<number | null>(null)
  const loadedUrlRef = useRef<string | null>(null)
  const playTokenRef = useRef(0)
  const mountedRef = useRef(true)
  const saveSeqByQuestionRef = useRef<Map<number, number>>(new Map())
  const [playingClip, setPlayingClip] = useState<ActiveClipPlayback | null>(null)

  const stopClipPlayback = useCallback(() => {
    playTokenRef.current += 1
    const audio = audioRef.current
    if (audio) {
      audio.onloadedmetadata = null
      audio.pause()
    }
    stopEndSecRef.current = null
    setPlayingClip(null)
    setForegroundAudioActive('review', false)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    const audio = new Audio()
    audio.preload = 'auto'
    audioRef.current = audio

    const onTimeUpdate = (): void => {
      const endSec = stopEndSecRef.current
      if (endSec !== null && audio.currentTime >= endSec) {
        audio.pause()
        stopEndSecRef.current = null
        setPlayingClip(null)
        setForegroundAudioActive('review', false)
      }
    }
    const onEnded = (): void => {
      stopEndSecRef.current = null
      setPlayingClip(null)
      setForegroundAudioActive('review', false)
    }
    const onError = (): void => {
      const hadIntent = stopEndSecRef.current !== null || audio.onloadedmetadata !== null
      playTokenRef.current += 1
      audio.onloadedmetadata = null
      loadedUrlRef.current = null
      stopEndSecRef.current = null
      setPlayingClip(null)
      setForegroundAudioActive('review', false)
      if (hadIntent) {
        toast.error('音频加载失败，请确认音频文件完整')
      }
    }

    audio.addEventListener('timeupdate', onTimeUpdate)
    audio.addEventListener('ended', onEnded)
    audio.addEventListener('error', onError)
    return () => {
      mountedRef.current = false
      playTokenRef.current += 1
      audio.onloadedmetadata = null
      audio.removeEventListener('timeupdate', onTimeUpdate)
      audio.removeEventListener('ended', onEnded)
      audio.removeEventListener('error', onError)
      stopEndSecRef.current = null
      loadedUrlRef.current = null
      setForegroundAudioActive('review', false)
      audio.pause()
      audio.src = ''
      audioRef.current = null
    }
  }, [])

  const playClipSegment = useCallback(
    (key: string, audioUrl: string | null, startMs: number, endMs: number, rate: number): void => {
      if (!audioUrl) {
        toast.info('当前篇章暂无可播放的音频资源')
        return
      }
      const audio = audioRef.current
      if (!audio) return

      const safeEndMs = endMs > startMs ? endMs : startMs + 2500
      if (
        playingClip?.key === key &&
        Math.abs(playingClip.rate - rate) < 1e-4 &&
        playingClip.startMs === startMs &&
        playingClip.endMs === safeEndMs
      ) {
        stopClipPlayback()
        return
      }

      const token = ++playTokenRef.current
      const startSec = Math.max(0, startMs / 1000)
      stopEndSecRef.current = safeEndMs / 1000

      const startPlay = (): void => {
        if (playTokenRef.current !== token || !mountedRef.current) return
        try {
          audio.currentTime = startSec
          audio.playbackRate = rate
          setPlayingClip({ key, rate, startMs, endMs: safeEndMs })
          setForegroundAudioActive('review', true)
          void audio.play().catch((err: unknown) => {
            if (playTokenRef.current !== token || !mountedRef.current) return
            stopEndSecRef.current = null
            setPlayingClip(null)
            setForegroundAudioActive('review', false)
            toast.error(`音频播放失败：${err instanceof Error ? err.message : String(err)}`)
          })
        } catch (err) {
          stopEndSecRef.current = null
          setPlayingClip(null)
          setForegroundAudioActive('review', false)
          toast.error(`音频定位失败：${err instanceof Error ? err.message : String(err)}`)
        }
      }

      if (loadedUrlRef.current !== audioUrl) {
        audio.pause()
        audio.onloadedmetadata = () => {
          audio.onloadedmetadata = null
          startPlay()
        }
        loadedUrlRef.current = audioUrl
        audio.src = audioUrl
        audio.load()
      } else if (audio.readyState < 1) {
        audio.onloadedmetadata = () => {
          audio.onloadedmetadata = null
          startPlay()
        }
      } else {
        audio.onloadedmetadata = null
        startPlay()
      }
    },
    [playingClip, stopClipPlayback]
  )

  const unitMap = useMemo(() => {
    const map = new Map<string, ListeningUnitDetail>()
    for (const u of units) map.set(u.unitKey, u)
    return map
  }, [units])

  const { replayWindowsByQId, evidenceLinesByQId } = useMemo(() => {
    const replayMap = new Map<number, ReturnType<typeof buildEvidenceReplayWindows>>()
    const linesMap = new Map<number, TranscriptLine[]>()
    const lineByUnitMap = new Map<string, Map<number, TranscriptLine>>()

    for (const u of units) {
      const m = new Map<number, TranscriptLine>()
      for (const l of u.transcripts) m.set(l.id, l)
      lineByUnitMap.set(u.unitKey, m)
    }

    for (const item of result.items) {
      const unit = unitMap.get(item.unitKey)
      const ev = item.evidenceWindow
      if (!unit || !ev) {
        replayMap.set(item.questionId, [])
        linesMap.set(item.questionId, [])
        continue
      }

      replayMap.set(
        item.questionId,
        buildEvidenceReplayWindows({
          qNo: item.qNo,
          evidenceWindow: ev,
          transcripts: unit.transcripts,
          bodyEndMs: unit.bodyEndMs
        })
      )

      const byId = lineByUnitMap.get(item.unitKey)!
      const ids =
        ev.evidenceTranscriptIds.length > 0
          ? ev.evidenceTranscriptIds
          : [ev.anchorTranscriptId]
      const list = ids
        .map((id) => byId.get(id))
        .filter((l): l is TranscriptLine => Boolean(l))
      if (list.length > 0) {
        linesMap.set(item.questionId, list)
      } else {
        const fallback = byId.get(ev.anchorTranscriptId)
        linesMap.set(item.questionId, fallback ? [fallback] : [])
      }
    }

    return { replayWindowsByQId: replayMap, evidenceLinesByQId: linesMap }
  }, [result.items, unitMap, units])

  // 全部标记的难点句汇总
  const allBookmarkedLines = useMemo(() => {
    const out: Array<{
      unit: ListeningUnitDetail
      line: TranscriptLine
      relTimeLabel: string
    }> = []
    for (const unit of units) {
      const ids = new Set(bookmarksByUnit[unit.unitKey] ?? [])
      if (ids.size === 0) continue
      for (const line of unit.transcripts) {
        if (!ids.has(line.id)) continue
        out.push({
          unit,
          line,
          relTimeLabel: formatClockMs(Math.max(0, line.startMs - unit.audioStartMs))
        })
      }
    }
    return out
  }, [units, bookmarksByUnit])

  // 全部 Section C 速记汇总
  const allLectureNotes = useMemo(() => {
    const out: Array<{ unit: ListeningUnitDetail; note: LectureNoteItem; relTimeLabel: string }> =
      []
    for (const unit of units) {
      const list = notesByUnit[unit.unitKey] ?? []
      for (const note of list) {
        out.push({
          unit,
          note,
          relTimeLabel: formatClockMs(Math.max(0, note.timeMs - unit.audioStartMs))
        })
      }
    }
    return out
  }, [units, notesByUnit])

  // 判定某题是否与难点书签关联（证据窗内或锚点句被标书签，或题目本身被标旗）
  const bookmarkedQuestionIds = useMemo(() => {
    const set = new Set<number>()
    for (const item of result.items) {
      if (item.flagged) {
        set.add(item.questionId)
        continue
      }
      const bmIds = bookmarksByUnit[item.unitKey] ?? []
      if (bmIds.length === 0) continue
      const unit = unitMap.get(item.unitKey)
      if (!unit) continue
      const bmSet = new Set(bmIds)
      if (item.evidenceWindow) {
        if (bmSet.has(item.evidenceWindow.anchorTranscriptId)) {
          set.add(item.questionId)
          continue
        }
        const hitInWindow = unit.transcripts.some(
          (l) =>
            bmSet.has(l.id) &&
            l.startMs >= item.evidenceWindow!.startMs - 500 &&
            l.startMs <= item.evidenceWindow!.endMs + 500
        )
        if (hitInWindow) set.add(item.questionId)
      }
    }
    return set
  }, [result.items, bookmarksByUnit, unitMap])

  const wrongItems = useMemo(
    () => result.items.filter((i) => !i.isCorrect),
    [result.items]
  )

  const visibleItems = useMemo(() => {
    if (filter === 'wrong') return wrongItems
    if (filter === 'bookmarked') {
      return result.items.filter((i) => bookmarkedQuestionIds.has(i.questionId))
    }
    return result.items
  }, [filter, result.items, wrongItems, bookmarkedQuestionIds])

  const filterOptions: SegmentedOption<ReviewFilter>[] = useMemo(
    () => [
      { label: `全部 (${result.items.length})`, value: 'all' },
      { label: `仅错题 (${wrongItems.length})`, value: 'wrong' },
      { label: `标旗 / 书签 (${bookmarkedQuestionIds.size})`, value: 'bookmarked' }
    ],
    [result.items.length, wrongItems.length, bookmarkedQuestionIds.size]
  )

  // 本轮错因分布汇总（实时随用户打标更新）
  const errorTagDistribution = useMemo(() => {
    const counts = new Map<string, number>()
    let untaggedWrong = 0
    for (const item of result.items) {
      const normalized = Array.from(new Set(item.existingTags.map(normalizeWrongBookTag)))
      if (!item.isCorrect && normalized.length === 0) {
        untaggedWrong += 1
      }
      for (const t of normalized) {
        counts.set(t, (counts.get(t) ?? 0) + 1)
      }
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
    return { sorted, untaggedWrong }
  }, [result.items])

  const persistWrongBookMeta = useCallback(
    async (
      item: SectionDrillReviewItem,
      nextTags: string[],
      nextNote: string | null,
      silent = false
    ): Promise<void> => {
      const cleanedTags = Array.from(
        new Set(nextTags.map((t) => normalizeWrongBookTag(t)).filter((t) => t.length > 0))
      )
      const prevMeta = {
        existingTags: item.existingTags,
        existingNote: item.existingNote,
        inWrongBook: item.inWrongBook
      }
      const seq = (saveSeqByQuestionRef.current.get(item.questionId) ?? 0) + 1
      saveSeqByQuestionRef.current.set(item.questionId, seq)

      // 乐观更新本地状态
      onUpdateItemMeta(item.questionId, {
        existingTags: cleanedTags,
        existingNote: nextNote,
        inWrongBook: true
      })
      setSavingQuestionIds((prev) => new Set(prev).add(item.questionId))
      try {
        await call(() =>
          window.api.wrongbook.update(item.questionId, {
            tags: cleanedTags,
            note: nextNote,
            upsert: true
          })
        )
        if (!mountedRef.current || saveSeqByQuestionRef.current.get(item.questionId) !== seq) return
        if (!silent) {
          toast.success(`Q${String(item.qNo).padStart(2, '0')} 错因复盘已同步至错题本`)
        }
      } catch (err) {
        if (!mountedRef.current) return
        if (saveSeqByQuestionRef.current.get(item.questionId) === seq) {
          onUpdateItemMeta(item.questionId, prevMeta)
        }
        toast.error(`同步错题本失败：${err instanceof Error ? err.message : String(err)}`)
      } finally {
        if (mountedRef.current && saveSeqByQuestionRef.current.get(item.questionId) === seq) {
          setSavingQuestionIds((prev) => {
            const next = new Set(prev)
            next.delete(item.questionId)
            return next
          })
        }
      }
    },
    [onUpdateItemMeta]
  )

  const handleTriggerStartNext = async (kind: 'retry' | 'next'): Promise<void> => {
    if (!onStartNext || startingNext) return
    stopClipPlayback()
    setStartingNext(kind)
    try {
      if (kind === 'retry') {
        const wrongUnitKeys = Array.from(new Set(wrongItems.map((i) => i.unitKey)))
        await onStartNext({
          level: result.level,
          section: result.section,
          mode: 'wrong_retry',
          source: wrongUnitKeys.length > 0 ? 'manual' : 'recommended',
          ...(wrongUnitKeys.length > 0 ? { unitKeys: wrongUnitKeys } : { unitCount: 1 })
        })
      } else {
        await onStartNext({
          level: result.level,
          section: result.section,
          mode: result.mode === 'wrong_retry' ? 'intensive' : result.mode,
          source: 'recommended',
          unitCount: 1
        })
      }
    } finally {
      setStartingNext(null)
    }
  }

  const accuracyPct = Math.round(result.accuracy * 100)
  const deltaPct =
    result.accuracyDelta !== null ? Math.round(result.accuracyDelta * 100) : null
  const sectionTitle = getSectionTitle(result.level, result.section)
  const sectionTone =
    result.section === 'A' ? 'sectionA' : result.section === 'B' ? 'sectionB' : 'sectionC'

  return (
    <div className="flex h-full flex-col bg-canvas text-ink">
      {/* 顶栏（Editorial 暖纸表面，绝不挂 Studio 暗场） */}
      <header
        data-app-header="true"
        className="app-drag-region app-titlebar-safe-end shrink-0 border-b border-line bg-surface"
      >
        <div className="flex h-14 items-center gap-3 px-6">
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<ChevronLeftIcon size="sm" />}
            onClick={() => {
              stopClipPlayback()
              onExit()
            }}
            className="app-no-drag -ml-2 shrink-0"
          >
            返回专项中心
          </Button>

          <Divider orientation="vertical" className="h-4 shrink-0" />

          <h1 className="min-w-0 truncate font-display text-title font-medium tracking-tight text-ink">
            {result.level} · {sectionTitle} · 专项复盘报告
          </h1>

          <Badge tone={sectionTone} className="hidden shrink-0 sm:inline-flex">
            {MODE_LABELS[result.mode]}
          </Badge>

          <div className="app-no-drag ml-auto flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              leftIcon={<HeadphonesIcon size="xs" />}
              onClick={() => {
                stopClipPlayback()
                onReenterStudio()
              }}
            >
              带书签回 Studio 精听
            </Button>

            {onStartNext && wrongItems.length > 0 && (
              <Button
                variant="primary"
                size="sm"
                loading={startingNext === 'retry'}
                disabled={startingNext !== null}
                leftIcon={<RefreshIcon size="xs" />}
                onClick={() => void handleTriggerStartNext('retry')}
              >
                重练错题 ({wrongItems.length})
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-8">
        <ContentContainer width="narrow">
          {/* 双线框专项诊断头 */}
          <Surface
            elevation="raised"
            padding="none"
            className="relative overflow-hidden border-line-strong p-2.5 sm:p-3"
          >
            <div className="rounded-ctl border border-line px-5 py-6 sm:px-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3 font-mono text-caption tracking-wider text-ink-3 uppercase">
                <div className="flex flex-wrap items-center gap-3">
                  <span>SPECIAL DRILL DIAGNOSTIC · {result.level}</span>
                  {!diagOpen && (
                    <span className="tnum font-semibold text-ink normal-case">
                      {accuracyPct}%（{result.correctCount}/{result.totalCount}）
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 normal-case">
                  <span className="tnum">
                    {sectionTitle} · {MODE_LABELS[result.mode]} · 用时 {formatClockMs(result.durationMs)}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-expanded={diagOpen}
                    onClick={() => setDiagOpen((v) => !v)}
                  >
                    <ChevronRightIcon
                      size="xs"
                      className={cn(
                        'transition-transform duration-150 motion-reduce:transition-none',
                        diagOpen && 'rotate-90'
                      )}
                    />
                    <span>{diagOpen ? '收起诊断' : '展开诊断'}</span>
                  </Button>
                </div>
              </div>

              <Collapsible open={diagOpen}>
              <div className="mt-5 grid grid-cols-1 items-center gap-5 sm:grid-cols-[auto_1fr]">
                <div className="flex flex-col items-center sm:items-start">
                  <div className="flex items-baseline gap-2">
                    <span className="tnum font-display text-display-xl leading-none tracking-tight text-ink">
                      {accuracyPct}%
                    </span>
                    <span className="tnum font-mono text-body text-ink-3">
                      {result.correctCount} / {result.totalCount} 题正确
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    {deltaPct !== null ? (
                      <Badge tone={deltaPct > 0 ? 'ok' : deltaPct < 0 ? 'bad' : 'neutral'}>
                        较专项均值 {deltaPct > 0 ? `+${deltaPct}% ↑` : deltaPct < 0 ? `${deltaPct}% ↓` : '持平'}
                      </Badge>
                    ) : (
                      <Badge tone="neutral">首次专项基准</Badge>
                    )}
                    <span className="tnum font-mono text-caption text-ink-3">
                      难点书签 {allBookmarkedLines.length} 句
                      {allLectureNotes.length > 0 ? ` · 速记 ${allLectureNotes.length} 条` : ''}
                    </span>
                  </div>
                </div>

                {/* 本轮错因分布 */}
                <div className="space-y-2 border-t border-line pt-4 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6">
                  <div className="text-caption font-medium text-ink-3">本轮错因归类分布</div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {errorTagDistribution.sorted.map(([tag, count]) => (
                      <Badge key={tag} tone="brand" className="tnum font-mono text-micro">
                        {tag} ×{count}
                      </Badge>
                    ))}
                    {errorTagDistribution.untaggedWrong > 0 && (
                      <Badge tone="warn" className="tnum font-mono text-micro">
                        待归类错题 ×{errorTagDistribution.untaggedWrong}
                      </Badge>
                    )}
                    {errorTagDistribution.sorted.length === 0 &&
                      errorTagDistribution.untaggedWrong === 0 && (
                        <span className="text-fine text-ok">本轮全对，无错因待归类</span>
                      )}
                  </div>

                  {result.unitResults.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {result.unitResults.map((ur) => (
                        <span
                          key={ur.unitKey}
                          className="rounded-xs border border-line bg-surface-sunken px-2 py-0.5 font-mono text-micro text-ink-2 tnum"
                        >
                          第{ur.unitNo}篇 {ur.correctCount}/{ur.totalCount} (
                          {Math.round(ur.accuracy * 100)}%)
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              </Collapsible>
            </div>
          </Surface>

          {/* 01 · 逐题精析与错因归类 */}
          <section className="mt-6 space-y-3">
            {(() => {
              const isItemDefaultOpen = (it: SectionDrillReviewItem): boolean =>
                !it.isCorrect || it.flagged || it.selectedLabel === null
              const isItemOpen = (it: SectionDrillReviewItem): boolean => {
                const def = isItemDefaultOpen(it)
                return toggledItemIds.has(it.questionId) ? !def : def
              }
              const allItemsOpen =
                visibleItems.length > 0 && visibleItems.every((it) => isItemOpen(it))
              const hasDefaultCollapsed = visibleItems.some((it) => !isItemDefaultOpen(it))

              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <SectionLabel index="01">逐题精析与错因归类</SectionLabel>
                    <div className="flex flex-wrap items-center gap-2">
                      {hasDefaultCollapsed && (
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-expanded={allItemsOpen}
                          onClick={() => {
                            if (allItemsOpen) {
                              setToggledItemIds(new Set())
                            } else {
                              setToggledItemIds(
                                new Set(
                                  visibleItems
                                    .filter((it) => !isItemDefaultOpen(it))
                                    .map((it) => it.questionId)
                                )
                              )
                            }
                          }}
                        >
                          {allItemsOpen ? '仅展错题/标旗' : '展开全部'}
                        </Button>
                      )}
                      <Segmented
                        size="sm"
                        aria-label="复盘题目筛选"
                        options={filterOptions}
                        value={filter}
                        onChange={setFilter}
                      />
                    </div>
                  </div>

            {visibleItems.length === 0 ? (
              <Surface elevation="raised" padding="md">
                <EmptyState
                  compact
                  title={filter === 'wrong' ? '本轮全对，没有错题' : '当前筛选下没有题目'}
                  hint="可切换回「全部」回顾每道题的同义替换与排雷分析。"
                />
              </Surface>
            ) : (
              <Surface elevation="raised" padding="none" className="divide-y divide-line overflow-hidden">
                {visibleItems.map((item) => {
                  const itemOpen = isItemOpen(item)
                  const unit = unitMap.get(item.unitKey)
                  const isUnanswered = item.selectedLabel === null
                  const parsed = item.parsedExplanation
                  const isAligned = parsed?.isAligned ?? false

                  // 单题原音复听窗：严格消费 evidenceWindow.anchorStartMs/anchorEndMs，缺失时兜底跳所属单元起点
                  const ev = item.evidenceWindow
                  const hasEvidenceWindow = Boolean(ev)
                  const clipStartMs = ev ? ev.anchorStartMs : unit?.audioStartMs ?? 0
                  const clipEndMs = ev
                    ? ev.anchorEndMs
                    : unit
                      ? Math.min(unit.audioEndMs, unit.audioStartMs + 25000)
                      : 0
                  const unitBaseMs = unit?.audioStartMs ?? 0
                  const relRangeLabel = `${formatClockMs(Math.max(0, clipStartMs - unitBaseMs))}–${formatClockMs(Math.max(0, clipEndMs - unitBaseMs))}`

                  const clipKey = `q-${item.questionId}`
                  const granularKey = `q-granular-${item.questionId}`
                  const isPlayingNormal =
                    playingClip?.key === clipKey && Math.abs(playingClip.rate - 1.0) < 1e-4
                  const isPlayingSlow =
                    playingClip?.key === clipKey && Math.abs(playingClip.rate - 0.8) < 1e-4
                  const isPlayingGranular = playingClip?.key === granularKey

                  const isLongConversation = unit?.questionType === 'long_conversation'
                  const replayWindows = replayWindowsByQId.get(item.questionId) ?? []
                  const evidenceLines = evidenceLinesByQId.get(item.questionId) ?? []
                  const anyEvidenceMissingZh = evidenceLines.some((l) => !l.textZh)

                  const showMetaEditor =
                    !item.isCorrect || item.flagged || expandedMetaIds.has(item.questionId)
                  const aiExpanded = expandedAiIds.has(item.questionId)
                  const normalizedSavedTags = Array.from(
                    new Set(item.existingTags.map(normalizeWrongBookTag))
                  )
                  const unappliedSuggestions =
                    isAligned && !item.isCorrect
                      ? item.suggestedErrorTags.filter((t) => !normalizedSavedTags.includes(t))
                      : []
                  const isSaving = savingQuestionIds.has(item.questionId)

                  return (
                    <article key={item.questionId} className="p-4 sm:p-5">
                      {/* 题头状态栏（点击可展开/收起详细精析） */}
                      <button
                        type="button"
                        aria-expanded={itemOpen}
                        onClick={() =>
                          setToggledItemIds((prev) => {
                            const next = new Set(prev)
                            if (next.has(item.questionId)) next.delete(item.questionId)
                            else next.add(item.questionId)
                            return next
                          })
                        }
                        className="group flex w-full cursor-pointer flex-wrap items-center gap-2.5 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                      >
                        <ChevronRightIcon
                          size="sm"
                          className={cn(
                            'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
                            itemOpen && 'rotate-90'
                          )}
                        />
                        <span className="tnum font-mono text-heading font-semibold text-ink group-hover:text-accent">
                          Q{String(item.qNo).padStart(2, '0')}
                        </span>

                        {parsed?.subType && (
                          <Badge tone="neutral" className="text-micro">
                            {parsed.subType}
                          </Badge>
                        )}

                        <span className="flex items-center gap-1.5 font-mono text-fine">
                          <span
                            className={cn(
                              'tnum inline-flex min-w-6 justify-center rounded-xs border px-1.5 py-0.5 text-caption font-semibold',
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
                          <span className="tnum inline-flex min-w-6 justify-center rounded-xs border border-ok/40 bg-ok-soft px-1.5 py-0.5 text-caption font-semibold text-ok">
                            {item.answerLabel}
                          </span>
                        </span>

                        <div className="ml-auto flex flex-wrap items-center gap-2">
                          {item.flagged && (
                            <Badge tone="warn" className="gap-1 text-micro">
                              <FlagIcon filled size="xs" />
                              已标旗
                            </Badge>
                          )}
                          {item.isCorrect ? (
                            <span className="inline-flex items-center gap-1 text-fine font-medium text-ok">
                              <CheckCircleIcon size="xs" />
                              答对
                            </span>
                          ) : isUnanswered ? (
                            <span className="inline-flex items-center gap-1 text-fine font-medium text-ink-3">
                              <MinusIcon size="xs" />
                              未作答
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-fine font-medium text-bad">
                              <AlertCircleIcon size="xs" />
                              答错 · 已入错题本
                            </span>
                          )}
                          <span
                            className={cn(
                              'rounded-pill border px-2 py-0.5 text-micro transition-colors',
                              itemOpen
                                ? 'border-line bg-surface-sunken/60 text-ink-3'
                                : 'border-accent/35 bg-accent-soft/75 font-medium text-accent'
                            )}
                          >
                            {itemOpen ? '收起' : '展开'}
                          </span>
                        </div>
                      </button>

                      <Collapsible open={itemOpen}>
                        <div className="pt-1">

                      {/* 单题原音复听条 */}
                      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-ctl border border-line bg-surface-sunken/70 px-3 py-2">
                        <Button
                          size="xs"
                          variant={isPlayingNormal ? 'primary' : 'outline'}
                          leftIcon={
                            isPlayingNormal ? <PauseIcon size="xs" /> : <PlayIcon size="xs" />
                          }
                          disabled={!unit?.audioUrl}
                          onClick={() =>
                            playClipSegment(
                              clipKey,
                              unit?.audioUrl ?? null,
                              clipStartMs,
                              clipEndMs,
                              1.0
                            )
                          }
                        >
                          {isPlayingNormal
                            ? '停止原音'
                            : hasEvidenceWindow
                              ? `考点原音 ${relRangeLabel} · 1.0×`
                              : `从本篇起点试听 · 1.0×`}
                        </Button>

                        <Button
                          size="xs"
                          variant={isPlayingSlow ? 'primary' : 'subtle'}
                          disabled={!unit?.audioUrl}
                          onClick={() =>
                            playClipSegment(
                              clipKey,
                              unit?.audioUrl ?? null,
                              clipStartMs,
                              clipEndMs,
                              0.8
                            )
                          }
                        >
                          {isPlayingSlow ? '停止 0.8×' : '0.8× 慢听'}
                        </Button>

                        {unit?.audioUrl && replayWindows.length > 0 && (
                          <GranularReplayMenu
                            windows={replayWindows}
                            isPlaying={isPlayingGranular}
                            activeRange={
                              isPlayingGranular &&
                              playingClip?.startMs != null &&
                              playingClip?.endMs != null
                                ? { startMs: playingClip.startMs, endMs: playingClip.endMs }
                                : null
                            }
                            onPlayWindow={(startMs, endMs) =>
                              playClipSegment(
                                granularKey,
                                unit.audioUrl ?? null,
                                startMs,
                                endMs,
                                1.0
                              )
                            }
                            onStop={stopClipPlayback}
                          />
                        )}

                        {!hasEvidenceWindow && (
                          <span className="text-micro text-ink-3">
                            （本题无精确反链，已兜底至本篇起点）
                          </span>
                        )}

                        <Button
                          size="xs"
                          variant="ghost"
                          leftIcon={<HeadphonesIcon size="xs" />}
                          onClick={() => {
                            stopClipPlayback()
                            onReenterStudio({
                              unitKey: item.unitKey,
                              timeMs: ev ? ev.anchorStartMs : clipStartMs,
                              transcriptId: ev?.anchorTranscriptId,
                              questionId: item.questionId
                            })
                          }}
                          className="ml-auto"
                        >
                          在 Studio 精听此句
                        </Button>
                      </div>

                      {/* 原文证据句 */}
                      {(evidenceLines.length > 0 || (isAligned && parsed?.locateEn)) && (
                        <div className="mt-3 rounded-r-ctl border-l-2 border-l-accent bg-accent-soft/35 px-3.5 py-2.5">
                          <div className="mb-1 flex items-center justify-between font-mono text-micro font-semibold text-accent">
                            <span>原文定位证据句</span>
                            {evidenceLines.length > 1 && (
                              <span className="tnum opacity-80">{evidenceLines.length} 句</span>
                            )}
                          </div>
                          {evidenceLines.length > 0 ? (
                            <div className="space-y-2">
                              {evidenceLines.map((evLine) => {
                                const { speaker, cleanText } = resolveSpeaker(
                                  evLine.speaker,
                                  evLine.textEn
                                )
                                const showSpeakerBadge = isLongConversation
                                  ? Boolean(speaker)
                                  : Boolean(
                                      speaker &&
                                        speaker.role !== 'male' &&
                                        speaker.role !== 'female'
                                    )
                                return (
                                  <div key={evLine.id}>
                                    <p className="max-w-[68ch] text-reading leading-[1.68] text-ink">
                                      {showSpeakerBadge && <SpeakerBadge speaker={speaker} />}
                                      <LookupableText
                                        text={cleanText}
                                        questionId={item.questionId}
                                        clickLookup
                                      />
                                    </p>
                                    {evLine.textZh && (
                                      <p className="selectable mt-1 text-fine leading-relaxed text-ink-3">
                                        {evLine.textZh}
                                      </p>
                                    )}
                                  </div>
                                )
                              })}
                              {anyEvidenceMissingZh && isAligned && parsed?.locateZh && (
                                <p className="selectable mt-1 text-fine leading-relaxed text-ink-3">
                                  {parsed.locateZh}
                                </p>
                              )}
                            </div>
                          ) : (
                            <>
                              <p className="max-w-[68ch] text-reading leading-[1.68] text-ink">
                                <LookupableText
                                  text={parsed!.locateEn!}
                                  questionId={item.questionId}
                                  clickLookup
                                />
                              </p>
                              {parsed?.locateZh && (
                                <p className="selectable mt-1 text-fine leading-relaxed text-ink-3">
                                  {parsed.locateZh}
                                </p>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      {/* 题干与选项对照 */}
                      <div className="mt-3 space-y-2">
                        {item.stem && (
                          <p className="max-w-[68ch] text-reading leading-[1.68] text-ink">
                            <LookupableText
                              text={item.stem}
                              questionId={item.questionId}
                              clickLookup
                            />
                          </p>
                        )}
                        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {item.options.map((opt) => {
                            const isRight = opt.label === item.answerLabel
                            const isWrongPicked =
                              opt.label === item.selectedLabel && !item.isCorrect
                            return (
                              <li
                                key={opt.label}
                                className={cn(
                                  'flex items-start gap-2 rounded-ctl border px-3 py-2 text-fine',
                                  isRight
                                    ? 'border-ok/40 bg-ok-soft text-ok'
                                    : isWrongPicked
                                      ? 'border-bad/40 bg-bad-soft text-bad'
                                      : 'border-line bg-surface-sunken/40 text-ink-2'
                                )}
                              >
                                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border border-current/30 font-mono text-micro font-semibold">
                                  {isRight ? <CheckIcon size="xs" /> : opt.label}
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

                      {/* 结构化【替换】与【排除】排雷卡 */}
                      {parsed && isAligned && (
                        <div className="mt-3.5 space-y-2.5 rounded-ctl border border-line bg-surface-sunken/45 p-3.5">
                          {parsed.signalNote && (
                            <div className="text-fine leading-relaxed text-ink-2">
                              <span className="mr-1.5 rounded-xs border border-line-strong bg-surface px-1.5 py-0.5 font-mono text-micro font-semibold text-ink">
                                信号
                              </span>
                              <span>{parsed.signalNote}</span>
                            </div>
                          )}

                          {parsed.paraphrases.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="font-mono text-micro font-semibold text-ok">
                                【替换】原文 ↔ 正确选项同义改写
                              </div>
                              <ul className="space-y-1">
                                {parsed.paraphrases.map((p, idx) => (
                                  <li
                                    key={idx}
                                    className="selectable flex flex-wrap items-baseline gap-1.5 text-fine text-ink-2"
                                  >
                                    <span lang="en" className="font-medium text-ink">
                                      {p.original}
                                    </span>
                                    <span className="font-mono text-accent">↔</span>
                                    <span lang="en" className="font-medium text-ok">
                                      {p.option}
                                    </span>
                                    {p.note && <span className="text-caption text-ink-3">（{p.note}）</span>}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {parsed.distractors.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="font-mono text-micro font-semibold text-warn">
                                【排除】干扰项排雷诊断
                              </div>
                              <ul className="space-y-1.5">
                                {parsed.distractors.map((d) => {
                                  const isPickedDistractor =
                                    !item.isCorrect &&
                                    item.selectedLabel?.toUpperCase() === d.label.toUpperCase()
                                  return (
                                    <li
                                      key={`${d.label}-${d.originalLabel}`}
                                      className={cn(
                                        'rounded-ctl border px-2.5 py-1.5 text-fine leading-relaxed',
                                        isPickedDistractor
                                          ? 'border-bad/45 bg-bad-soft/60 text-ink'
                                          : 'border-line bg-surface text-ink-2'
                                      )}
                                    >
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-mono text-caption font-semibold">
                                          {d.label})
                                        </span>
                                        <Badge
                                          tone={isPickedDistractor ? 'bad' : 'warn'}
                                          className="text-micro"
                                        >
                                          {d.type}
                                        </Badge>
                                        {isPickedDistractor && (
                                          <span className="font-mono text-micro font-semibold text-bad">
                                            你的误选
                                          </span>
                                        )}
                                        <span className="selectable">{d.reason}</span>
                                      </div>
                                      {d.borrowedQuote && (
                                        <p className="selectable mt-1 font-mono text-caption text-ink-3">
                                          借用原文：{d.borrowedQuote}
                                        </p>
                                      )}
                                    </li>
                                  )
                                })}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}

                      {/* 错因归类零跳转（8 项新版标签 + 自动预填推荐 + 实时 upsert 落库） */}
                      <div className="mt-3.5 border-t border-line pt-3">
                        {showMetaEditor ? (
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-caption font-medium text-ink-2">
                                错因归类与复盘笔记（点选即实时同步错题本）
                                {isSaving && (
                                  <span className="ml-2 font-mono text-micro text-accent">
                                    保存中…
                                  </span>
                                )}
                              </span>

                              {unappliedSuggestions.length > 0 && (
                                <Button
                                  size="xs"
                                  variant="subtle"
                                  leftIcon={<SparklesIcon size="xs" />}
                                  onClick={() =>
                                    void persistWrongBookMeta(
                                      item,
                                      [...normalizedSavedTags, ...unappliedSuggestions],
                                      item.existingNote
                                    )
                                  }
                                >
                                  采纳推荐：{unappliedSuggestions.join(' + ')}
                                </Button>
                              )}
                            </div>

                            {isAligned && item.suggestedErrorTags.length > 0 && !item.isCorrect && (
                              <div className="flex flex-wrap items-center gap-1.5 text-micro text-ink-3">
                                <span>系统按误选项预判推荐：</span>
                                {item.suggestedErrorTags.map((tag) => {
                                  const applied = normalizedSavedTags.includes(tag)
                                  return (
                                    <button
                                      key={tag}
                                      type="button"
                                      onClick={() => {
                                        if (applied) return
                                        void persistWrongBookMeta(
                                          item,
                                          [...normalizedSavedTags, tag],
                                          item.existingNote
                                        )
                                      }}
                                      className={cn(
                                        'rounded-pill border px-2 py-0.5 transition-colors',
                                        applied
                                          ? 'border-ok/40 bg-ok-soft text-ok'
                                          : 'border-accent/45 bg-accent-soft/75 font-medium text-accent hover:bg-accent hover:text-accent-ink'
                                      )}
                                    >
                                      {applied ? `✓ ${tag}` : `+ ${tag}`}
                                    </button>
                                  )
                                })}
                              </div>
                            )}

                            <WrongCardMetaEditor
                              tags={normalizedSavedTags}
                              presetTags={WRONGBOOK_PRESET_TAGS}
                              note={item.existingNote}
                              notePlaceholder="记录一句复盘提醒（如：cut down on 连读漏听 / 原词陷阱）…"
                              emptyNoteText="点击记录一句复盘笔记（失焦自动同步至错题本）"
                              tagInputAriaLabel={`为第 ${item.qNo} 题添加自定义错因标签`}
                              noteInputAriaLabel={`第 ${item.qNo} 题复盘笔记`}
                              onToggleTag={(tag) => {
                                const exists = normalizedSavedTags.includes(tag)
                                const next = exists
                                  ? normalizedSavedTags.filter((t) => t !== tag)
                                  : [...normalizedSavedTags, tag]
                                void persistWrongBookMeta(item, next, item.existingNote)
                              }}
                              onRemoveTag={(tag) => {
                                const next = normalizedSavedTags.filter((t) => t !== tag)
                                void persistWrongBookMeta(item, next, item.existingNote)
                              }}
                              onAddTag={(tag) => {
                                const next = [...normalizedSavedTags, tag]
                                void persistWrongBookMeta(item, next, item.existingNote)
                              }}
                              onCommitNote={(nextNote) => {
                                void persistWrongBookMeta(item, normalizedSavedTags, nextNote)
                              }}
                            />
                          </div>
                        ) : (
                          <Button
                            size="xs"
                            variant="ghost"
                            leftIcon={<PenLineIcon size="xs" />}
                            onClick={() =>
                              setExpandedMetaIds((prev) => new Set(prev).add(item.questionId))
                            }
                          >
                            补充错因标签或复盘笔记
                          </Button>
                        )}
                      </div>

                      {/* 展开 AI 针对性排雷解析 */}
                      <div className="mt-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAiIds((prev) => {
                              const next = new Set(prev)
                              if (next.has(item.questionId)) next.delete(item.questionId)
                              else next.add(item.questionId)
                              return next
                            })
                          }
                          aria-expanded={aiExpanded}
                          className="inline-flex items-center gap-1.5 text-caption font-medium text-accent hover:text-accent-hover"
                        >
                          <ChevronRightIcon
                            size="xs"
                            className={cn('transition-transform', aiExpanded && 'rotate-90')}
                          />
                          <span>
                            {aiExpanded ? '收起 AI 针对性排雷解析' : '展开 AI 针对性排雷解析'}
                          </span>
                        </button>

                        <Collapsible open={aiExpanded} unmountOnClose>
                          <div className="mt-2">
                            <AiExplanation
                              questionId={item.questionId}
                              selectedLabel={item.selectedLabel}
                            />
                          </div>
                        </Collapsible>
                      </div>
                        </div>
                      </Collapsible>
                    </article>
                  )
                })}
              </Surface>
            )}
                </>
              )
            })()}
          </section>

          {/* 02 · 训练中标记的难点句汇总 */}
          {allBookmarkedLines.length > 0 && (
            <CollapsibleSection
              variant="header"
              index="02"
              title={`训练中标记的难点句（${allBookmarkedLines.length} 句）`}
              defaultOpen
              className="mt-6"
            >
              <Surface elevation="raised" padding="none" className="divide-y divide-line">
                {allBookmarkedLines.map(({ unit, line, relTimeLabel }) => {
                  const key = `bm-${line.id}`
                  const isPlaying = playingClip?.key === key
                  const { speaker, cleanText } = resolveSpeaker(line.speaker, line.textEn)
                  return (
                    <div
                      key={`${unit.unitKey}-${line.id}`}
                      className="flex flex-wrap items-start gap-3 px-5 py-3.5"
                    >
                      <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-xs border border-warn/40 bg-warn-soft px-2 py-0.5 font-mono text-micro font-semibold text-warn tnum">
                        <BookmarkIcon size="xs" />
                        {relTimeLabel}
                      </span>

                      <div className="min-w-0 flex-1">
                        <p className="max-w-[68ch] text-reading leading-[1.68] text-ink">
                          {(unit.questionType === 'long_conversation'
                            ? Boolean(speaker)
                            : Boolean(
                                speaker &&
                                  speaker.role !== 'male' &&
                                  speaker.role !== 'female'
                              )) && <SpeakerBadge speaker={speaker} />}
                          <LookupableText text={cleanText} clickLookup />
                        </p>
                        {line.textZh && (
                          <p className="selectable mt-1 text-fine text-ink-3">{line.textZh}</p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          size="xs"
                          variant={isPlaying ? 'primary' : 'outline'}
                          leftIcon={isPlaying ? <PauseIcon size="xs" /> : <PlayIcon size="xs" />}
                          disabled={!unit.audioUrl}
                          onClick={() =>
                            playClipSegment(
                              key,
                              unit.audioUrl,
                              line.startMs,
                              Math.max(line.endMs, line.startMs + 2500),
                              1.0
                            )
                          }
                        >
                          {isPlaying ? '停止' : '复听'}
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            stopClipPlayback()
                            onReenterStudio({
                              unitKey: unit.unitKey,
                              timeMs: line.startMs,
                              transcriptId: line.id
                            })
                          }}
                        >
                          回 Studio 精听
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </Surface>
            </CollapsibleSection>
          )}

          {/* 03 · Section C 时间轴速记回看 */}
          {allLectureNotes.length > 0 && (
            <CollapsibleSection
              variant="header"
              index={allBookmarkedLines.length > 0 ? '03' : '02'}
              title={`讲座时间轴速记回看（${allLectureNotes.length} 条）`}
              defaultOpen
              className="mt-6"
            >
              <Surface elevation="raised" padding="none" className="divide-y divide-line">
                {allLectureNotes.map(({ unit, note, relTimeLabel }) => {
                  const key = `note-${note.id}`
                  const isPlaying = playingClip?.key === key
                  return (
                    <div key={note.id} className="flex items-center gap-3 px-5 py-3">
                      <button
                        type="button"
                        disabled={!unit.audioUrl}
                        onClick={() =>
                          playClipSegment(
                            key,
                            unit.audioUrl,
                            Math.max(unit.audioStartMs, note.timeMs - 1500),
                            Math.min(unit.audioEndMs, note.timeMs + 6000),
                            1.0
                          )
                        }
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1 rounded-xs border px-2 py-0.5 font-mono text-micro font-semibold tnum transition-colors',
                          isPlaying
                            ? 'border-accent bg-accent text-accent-ink'
                            : 'border-accent/40 bg-accent-soft text-accent hover:bg-accent hover:text-accent-ink'
                        )}
                      >
                        {isPlaying ? <PauseIcon size="xs" /> : <PlayIcon size="xs" />}
                        <span>{relTimeLabel}</span>
                      </button>

                      <span className="selectable min-w-0 flex-1 text-fine text-ink">
                        {note.text}
                      </span>

                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          stopClipPlayback()
                          onReenterStudio({
                            unitKey: unit.unitKey,
                            timeMs: note.timeMs
                          })
                        }}
                      >
                        定位原音
                      </Button>
                    </div>
                  )
                })}
              </Surface>
            </CollapsibleSection>
          )}

          {/* 底部三向闭环动作栏 */}
          <div className="mt-7 flex flex-wrap items-center gap-3 pb-6">
            <Button
              variant="subtle"
              onClick={() => {
                stopClipPlayback()
                onExit()
              }}
            >
              返回专项中心
            </Button>

            <Button
              variant="outline"
              leftIcon={<HeadphonesIcon size="xs" />}
              onClick={() => {
                stopClipPlayback()
                onReenterStudio()
              }}
            >
              带难点书签回 Studio 深度精听
            </Button>

            {onStartNext && wrongItems.length > 0 && (
              <Button
                variant="outline"
                loading={startingNext === 'retry'}
                disabled={startingNext !== null}
                leftIcon={<RefreshIcon size="xs" />}
                onClick={() => void handleTriggerStartNext('retry')}
              >
                仅重练本轮错题（{wrongItems.length} 题）
              </Button>
            )}

            {onStartNext && (
              <Button
                variant="primary"
                loading={startingNext === 'next'}
                disabled={startingNext !== null}
                rightIcon={<ArrowRightIcon size="xs" />}
                onClick={() => void handleTriggerStartNext('next')}
                className="ml-auto"
              >
                下一篇推荐专项
              </Button>
            )}
          </div>
        </ContentContainer>
      </main>
    </div>
  )
}
