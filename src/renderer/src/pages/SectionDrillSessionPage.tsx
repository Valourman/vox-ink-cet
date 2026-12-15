import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  getSectionQuestionType,
  getSectionTitle,
  type OptionLabel,
  type PaperOptionScanResult,
  type QuestionDetail,
  type QuestionOptionFocus
} from '@shared/types/domain'
import type {
  ListeningUnitDetail,
  SectionDrillStartInput,
  SectionDrillStartPayload
} from '@shared/types/section-drill'
import { call } from '../lib/ipc'
import { cn } from '../lib/cn'
import { formatClockMs } from '../lib/format'
import { playerEngine } from '../lib/player-engine'
import { runCircularThemeTransition, runViewTransition } from '../lib/view-transition'
import {
  getEffectiveShortcutLabel,
  hasOpenModal,
  hasOpenPopover,
  isImeComposing,
  isShortcutRecording,
  isTextInputTarget,
  matchesShortcut
} from '../lib/shortcuts'
import { useClipPlayer } from '../hooks/useClipPlayer'
import { useAnnotationContext } from '../hooks/useAnnotationContext'
import { usePlayerStore } from '../stores/player.store'
import { useAnnotationStore } from '../stores/annotation.store'
import { useSettingsStore, type TranscriptMaskLevel } from '../stores/settings.store'
import { useSectionDrillStore } from '../stores/section-drill.store'
import type { WaveformMarker } from '../components/player/Waveform'
import { pickActiveSentenceId } from '../components/transcript/pickActiveSentence'
import QuestionCard from '../components/question/QuestionCard'
import AnswerSheet, { type AnswerSheetItem } from '../components/question/AnswerSheet'
import ElapsedTimer from '../components/question/ElapsedTimer'
import OptionVocabModal from '../components/vocab/OptionVocabModal'
import AiOptionPreview from '../components/ai/AiOptionPreview'
import { AnnotationPenButton } from '../components/annotation'
import { AmbientMixerPopover } from '../components/layout'
import UnitAudioConsole from '../components/section-drill/UnitAudioConsole'
import SectionATurnView, {
  PreReadBanner,
  TurnRhythmBar
} from '../components/section-drill/SectionATurnView'
import SectionBPassageView from '../components/section-drill/SectionBPassageView'
import SectionCLectureView, {
  LectureMarkerBar,
  LectureNotesPanel
} from '../components/section-drill/SectionCLectureView'
import SectionDrillReviewView from '../components/section-drill/SectionDrillReviewView'
import {
  Badge,
  BookOpenIcon,
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  Dialog,
  Kbd,
  LockIcon,
  MoonIcon,
  PenLineIcon,
  Segmented,
  SunIcon,
  Surface,
  toast,
  type SegmentedOption
} from '../components/ui'

export interface SectionDrillSessionPageProps {
  payload: SectionDrillStartPayload
  onExit: () => void
  onStartNext?: (input: SectionDrillStartInput) => void | Promise<void>
  onTimedLockedChange?: (locked: boolean) => void
}

type RightPaneTab = 'questions' | 'notes'
type NarrowPaneTab = 'transcript' | 'questions' | 'notes'

const MASK_CYCLE: readonly TranscriptMaskLevel[] = ['blind', 'en', 'bilingual']
const MASK_LABEL: Record<TranscriptMaskLevel, string> = {
  blind: '全盲',
  en: '仅英文',
  bilingual: '双语'
}

const ANNOTATION_TOOL_KEYS = new Set(['V', 'H', 'L', 'E'])

const MODE_LABELS: Record<SectionDrillStartPayload['mode'], string> = {
  intensive: '渐进精听',
  timed: '限时实战',
  wrong_retry: '错题重练'
}

function getPreReadHint(questionType: ReturnType<typeof getSectionQuestionType>): string {
  switch (questionType) {
    case 'long_conversation':
      return '快速扫读 4 题选项差异实词，预判对话人物关系与分歧态度，倒计时结束自动启播。'
    case 'passage':
      return '先看每题选项主语与动作词，预判文章段落推进顺序与因果转折点。'
    case 'news':
      return '紧盯首句导语中的事件主体与结果，扫读选项中的数字、地点与因果词。'
    case 'lecture':
      return '浏览选项核心学术名词与观点倾向，准备按 N 速记讲座框架与转折结论。'
  }
}

export default function SectionDrillSessionPage({
  payload,
  onExit,
  onStartNext,
  onTimedLockedChange
}: SectionDrillSessionPageProps): React.JSX.Element {
  const [surfaceMode, setSurfaceMode] = useState<'studio' | undefined>('studio')
  const [audioError, setAudioError] = useState<string | null>(null)
  const [sentenceLoopEnabled, setSentenceLoopEnabled] = useState(false)
  const [dictationMode, setDictationMode] = useState(false)
  const [rightTab, setRightTab] = useState<RightPaneTab>('questions')
  const [narrowTab, setNarrowTab] = useState<NarrowPaneTab>('questions')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [confirmExitOpen, setConfirmExitOpen] = useState(false)
  const [forceConfirmSubmit, setForceConfirmSubmit] = useState(false)
  const [vocabModalOpen, setVocabModalOpen] = useState(false)
  const [aiPreviewOpen, setAiPreviewOpen] = useState(false)
  const [notesCollapsed, setNotesCollapsed] = useState(false)
  const [footerHintsOpen, setFooterHintsOpen] = useState(true)
  const [paneFocus, setPaneFocus] = useState<'both' | 'transcript-only' | 'questions-only'>('both')
  const [locateRequest, setLocateRequest] = useState<{
    transcriptId: number
    evidenceIds: number[]
    nonce: number
  } | null>(null)

  const notesInputRef = useRef<HTMLInputElement | null>(null)
  const locateNonceRef = useRef(0)
  const mountedRef = useRef(true)
  const submittingRef = useRef(false)

  // Store 状态（严禁订阅 currentTimeMs）
  const units = useSectionDrillStore((s) => s.units)
  const activeUnitIndex = useSectionDrillStore((s) => s.activeUnitIndex)
  const activeQuestionId = useSectionDrillStore((s) => s.activeQuestionId)
  const answers = useSectionDrillStore((s) => s.answers)
  const startedAtMs = useSectionDrillStore((s) => s.startedAtMs)
  const eliminatedByQuestion = useSectionDrillStore((s) => s.eliminatedByQuestion)
  const highlightsByQuestion = useSectionDrillStore((s) => s.highlightsByQuestion)
  const bookmarksByUnit = useSectionDrillStore((s) => s.bookmarksByUnit)
  const notesByUnit = useSectionDrillStore((s) => s.notesByUnit)
  const preReadActive = useSectionDrillStore((s) => s.preReadActive)
  const preReadDurationSec = useSectionDrillStore((s) => s.preReadDurationSec)
  const preReadVersion = useSectionDrillStore((s) => s.preReadVersion)
  const phase = useSectionDrillStore((s) => s.phase)
  const submitResult = useSectionDrillStore((s) => s.submitResult)
  const reviewJumpTarget = useSectionDrillStore((s) => s.reviewJumpTarget)

  const transcriptMaskLevel = useSettingsStore((s) => s.transcriptMaskLevel)
  const setTranscriptMaskLevel = useSettingsStore((s) => s.setTranscriptMaskLevel)
  const sectionPreReadEnabled = useSettingsStore((s) => s.sectionPreReadEnabled)
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      playerEngine.pause()
      usePlayerStore.getState().reset()
      useSectionDrillStore.getState().reset()
    }
  }, [])

  // 每次收到新 payload 初始化专项会话
  useEffect(() => {
    setAudioError(null)
    setSentenceLoopEnabled(false)
    setDictationMode(false)
    setRightTab('questions')
    setNarrowTab(payload.mode === 'timed' ? 'questions' : 'transcript')
    setSubmitError(null)
    setForceConfirmSubmit(false)
    setConfirmExitOpen(false)
    setVocabModalOpen(false)
    setAiPreviewOpen(false)
    setNotesCollapsed(false)
    setPaneFocus('both')
    setLocateRequest(null)
    usePlayerStore.getState().reset()
    useSectionDrillStore.getState().initSession(payload, {
      enablePreRead: useSettingsStore.getState().sectionPreReadEnabled
    })
  }, [payload])

  const effectiveUnits = units.length > 0 ? units : payload.units
  const currentUnit: ListeningUnitDetail | null =
    effectiveUnits[activeUnitIndex] ?? effectiveUnits[0] ?? null

  const questionType = getSectionQuestionType(payload.level, payload.section)
  const isLecture = questionType === 'lecture'
  const isLongConversation = questionType === 'long_conversation'
  const isPostReviewStudio = phase === 'post_review_studio'
  const isTimedLocked = payload.mode === 'timed' && phase === 'session'

  useEffect(() => {
    onTimedLockedChange?.(isTimedLocked)
    return () => {
      onTimedLockedChange?.(false)
    }
  }, [isTimedLocked, onTimedLockedChange])
  const canSeek = !isTimedLocked
  const canChangeRate = !isTimedLocked
  const effectiveMask: TranscriptMaskLevel = isTimedLocked ? 'blind' : transcriptMaskLevel

  // 全部题目线性序列（跨多篇连续切题）
  const allQuestions = useMemo(() => {
    const list: Array<{ unit: ListeningUnitDetail; unitIndex: number; question: ListeningUnitDetail['questions'][number] }> = []
    effectiveUnits.forEach((u, uIdx) => {
      for (const q of u.questions) {
        list.push({ unit: u, unitIndex: uIdx, question: q })
      }
    })
    return list
  }, [effectiveUnits])

  const currentQuestionEntryIndex = useMemo(() => {
    if (allQuestions.length === 0) return 0
    const idx = allQuestions.findIndex((item) => item.question.id === activeQuestionId)
    return idx >= 0 ? idx : 0
  }, [allQuestions, activeQuestionId])

  const currentQuestionEntry = allQuestions[currentQuestionEntryIndex] ?? null
  const currentQuestion = currentQuestionEntry?.question ?? currentUnit?.questions[0] ?? null

  // 注册圈点画笔上下文
  useAnnotationContext(
    currentUnit && currentQuestion
      ? `section-drill:${currentUnit.unitKey}:q:${currentQuestion.id}`
      : currentUnit
        ? `section-drill:${currentUnit.unitKey}`
        : null,
    20
  )

  const handleClipEnd = useCallback(() => {
    if (isTimedLocked) {
      if (activeUnitIndex < effectiveUnits.length - 1) {
        toast.info('本篇播完，可核对选项后切换下一篇或交卷结算')
      } else {
        setForceConfirmSubmit(true)
      }
    }
  }, [isTimedLocked, activeUnitIndex, effectiveUnits.length])

  const {
    isReady: audioReady,
    handleWaveformReady,
    seekClamped,
    skipBySeconds,
    jumpSentence,
    stepRate,
    syncSentenceLoopFromCurrent
  } = useClipPlayer({
    unitKey: currentUnit?.unitKey ?? '',
    audioUrl: currentUnit?.audioUrl ?? null,
    clipStartMs: currentUnit?.audioStartMs ?? 0,
    clipEndMs: currentUnit?.audioEndMs ?? 0,
    sentences: currentUnit?.transcripts ?? [],
    canSeek,
    canChangeRate,
    lockedRate: isTimedLocked ? 1.0 : undefined,
    sentenceLoopEnabled: sentenceLoopEnabled && !isTimedLocked,
    onClipEnd: handleClipEnd
  })

  // 处理从复盘页跳回 Studio 的定位目标
  useEffect(() => {
    if (!reviewJumpTarget || phase !== 'post_review_studio') return
    if (!currentUnit || currentUnit.unitKey !== reviewJumpTarget.unitKey) return
    if (!audioReady) return

    if (reviewJumpTarget.timeMs !== undefined) {
      seekClamped(reviewJumpTarget.timeMs, { autoPlay: false })
    }
    if (reviewJumpTarget.transcriptId !== undefined) {
      const targetQuestion =
        reviewJumpTarget.questionId !== undefined
          ? currentUnit.questions.find((q) => q.id === reviewJumpTarget.questionId)
          : undefined
      const evidenceIds =
        targetQuestion?.evidenceWindow?.evidenceTranscriptIds?.length
          ? targetQuestion.evidenceWindow.evidenceTranscriptIds
          : [reviewJumpTarget.transcriptId]
      setLocateRequest({
        transcriptId: reviewJumpTarget.transcriptId,
        evidenceIds,
        nonce: ++locateNonceRef.current
      })
      // 若此时字幕为全盲，自动升为仅英文方便精听定位
      if (useSettingsStore.getState().transcriptMaskLevel === 'blind') {
        setTranscriptMaskLevel('en')
      }
      setNarrowTab('transcript')
    }
    useSectionDrillStore.getState().clearReviewJumpTarget()
  }, [reviewJumpTarget, phase, currentUnit, audioReady, seekClamped, setTranscriptMaskLevel])

  // 当前篇的书签 Set、速记列表、考点译文回退、考点徽章映射、波形旗标
  const currentBookmarksSet = useMemo(
    () => new Set<number>(currentUnit ? bookmarksByUnit[currentUnit.unitKey] ?? [] : []),
    [currentUnit, bookmarksByUnit]
  )

  const currentNotes = useMemo(
    () => (currentUnit ? notesByUnit[currentUnit.unitKey] ?? [] : []),
    [currentUnit, notesByUnit]
  )

  const locateZhBySentenceId = useMemo<Record<number, string>>(() => {
    if (!currentUnit) return {}
    const map: Record<number, string> = {}
    for (const q of currentUnit.questions) {
      if (q.evidenceWindow && q.locateZhHint) {
        map[q.evidenceWindow.anchorTranscriptId] = q.locateZhHint
      }
    }
    return map
  }, [currentUnit])

  const evidenceBadgesBySentenceId = useMemo<
    Record<number, { qNo: number; questionId: number }[]>
  >(() => {
    if (!currentUnit) return {}
    const map: Record<number, { qNo: number; questionId: number }[]> = {}
    for (const q of currentUnit.questions) {
      if (!q.evidenceWindow) continue
      const sid = q.evidenceWindow.anchorTranscriptId
      if (!map[sid]) map[sid] = []
      map[sid]!.push({ qNo: q.qNo, questionId: q.id })
    }
    return map
  }, [currentUnit])

  const evidenceQuestionIdsBySentenceId = useMemo<Record<number, number[]>>(() => {
    if (!currentUnit) return {}
    const map: Record<number, number[]> = {}
    for (const q of currentUnit.questions) {
      if (!q.evidenceWindow) continue
      const ids =
        q.evidenceWindow.evidenceTranscriptIds.length > 0
          ? q.evidenceWindow.evidenceTranscriptIds
          : [q.evidenceWindow.anchorTranscriptId]
      for (const sid of ids) {
        if (!map[sid]) map[sid] = []
        if (!map[sid]!.includes(q.id)) {
          map[sid]!.push(q.id)
        }
      }
    }
    return map
  }, [currentUnit])

  const showQuestionMarkers = !isTimedLocked && effectiveMask !== 'blind'

  const waveformMarkers = useMemo<WaveformMarker[]>(() => {
    if (!currentUnit) return []
    const list: WaveformMarker[] = []
    if (showQuestionMarkers) {
      for (const q of currentUnit.questions) {
        if (!q.evidenceWindow) continue
        list.push({
          id: `q-${q.id}`,
          timeMs: q.evidenceWindow.anchorStartMs,
          label: `Q${q.qNo}`,
          kind: 'question'
        })
      }
    }
    for (const line of currentUnit.transcripts) {
      if (!currentBookmarksSet.has(line.id)) continue
      list.push({
        id: `bm-${line.id}`,
        timeMs: line.startMs,
        label: formatClockMs(Math.max(0, line.startMs - currentUnit.audioStartMs)),
        kind: 'bookmark'
      })
    }
    return list
  }, [currentUnit, showQuestionMarkers, currentBookmarksSet])

  const handleWaveformMarkerClick = useCallback(
    (marker: WaveformMarker) => {
      if (!canSeek) return
      seekClamped(marker.timeMs)
      if (marker.kind === 'question' && marker.id.startsWith('q-')) {
        const qid = Number(marker.id.slice(2))
        if (Number.isInteger(qid) && currentUnit) {
          useSectionDrillStore.getState().setActiveQuestionId(qid)
          const targetQ = currentUnit.questions.find((q) => q.id === qid)
          if (targetQ?.evidenceWindow) {
            if (useSettingsStore.getState().transcriptMaskLevel === 'blind') {
              setTranscriptMaskLevel('en')
            }
            setDictationMode(false)
            setNarrowTab('transcript')
            const ev = targetQ.evidenceWindow
            setLocateRequest({
              transcriptId: ev.anchorTranscriptId,
              evidenceIds:
                ev.evidenceTranscriptIds.length > 0
                  ? ev.evidenceTranscriptIds
                  : [ev.anchorTranscriptId],
              nonce: ++locateNonceRef.current
            })
          }
        }
      }
    },
    [canSeek, currentUnit, seekClamped, setTranscriptMaskLevel]
  )

  const handleToggleSentenceLoop = useCallback(() => {
    if (isTimedLocked) {
      toast.info('限时实战期间已锁定单句复读')
      return
    }
    setSentenceLoopEnabled((prev) => {
      const next = !prev
      const ok = syncSentenceLoopFromCurrent(next)
      if (next && !ok) {
        toast.info('当前篇暂无逐句对齐数据，无法开启单句复读')
        return false
      }
      toast.info(next ? '单句复读已开启（切句自动跟随）' : '已关闭单句复读')
      return next
    })
  }, [isTimedLocked, syncSentenceLoopFromCurrent])

  const handleToggleBookmark = useCallback(
    (sentenceId: number) => {
      if (!currentUnit) return
      const added = useSectionDrillStore.getState().toggleBookmark(currentUnit.unitKey, sentenceId)
      toast.info(added ? '已标记为难点句书签' : '已取消难点句书签')
    },
    [currentUnit]
  )

  const handleCycleMaskLevel = useCallback(() => {
    if (isTimedLocked) {
      toast.info('限时实战期间锁定全盲，交卷后自动解锁原文')
      return
    }
    const curr = useSettingsStore.getState().transcriptMaskLevel
    const idx = MASK_CYCLE.indexOf(curr)
    const next = MASK_CYCLE[(idx + 1) % MASK_CYCLE.length]!
    setTranscriptMaskLevel(next)
    toast.info(`字幕模式：${MASK_LABEL[next]}`)
  }, [isTimedLocked, setTranscriptMaskLevel])

  const handleToggleDictation = useCallback(() => {
    if (isTimedLocked) return
    setDictationMode((prev) => {
      const next = !prev
      if (!next) {
        usePlayerStore.getState().clearLoop()
      }
      return next
    })
  }, [isTimedLocked])

  const handleLocateEvidence = useCallback(() => {
    if (!currentQuestion?.evidenceWindow || !currentUnit) {
      toast.info('本题暂无精确原文反链')
      return
    }
    if (isTimedLocked) {
      toast.info('限时实战期间不可定位原文')
      return
    }
    if (useSettingsStore.getState().transcriptMaskLevel === 'blind') {
      setTranscriptMaskLevel('en')
    }
    setDictationMode(false)
    setNarrowTab('transcript')
    const ev = currentQuestion.evidenceWindow
    const evidenceIds =
      ev.evidenceTranscriptIds.length > 0 ? ev.evidenceTranscriptIds : [ev.anchorTranscriptId]
    setLocateRequest({
      transcriptId: ev.anchorTranscriptId,
      evidenceIds,
      nonce: ++locateNonceRef.current
    })
    seekClamped(ev.anchorStartMs)
  }, [currentQuestion, currentUnit, isTimedLocked, setTranscriptMaskLevel, seekClamped])

  const handleSelectUnit = useCallback(
    (idx: number) => {
      setSentenceLoopEnabled(false)
      setDictationMode(false)
      useSectionDrillStore.getState().setActiveUnitIndex(idx, {
        enablePreRead: sectionPreReadEnabled
      })
    },
    [sectionPreReadEnabled]
  )

  const handlePrevQuestion = useCallback(() => {
    if (currentQuestionEntryIndex <= 0) return
    const prev = allQuestions[currentQuestionEntryIndex - 1]
    if (prev) useSectionDrillStore.getState().setActiveQuestionId(prev.question.id)
  }, [allQuestions, currentQuestionEntryIndex])

  const handleNextQuestion = useCallback(() => {
    if (currentQuestionEntryIndex >= allQuestions.length - 1) return
    const next = allQuestions[currentQuestionEntryIndex + 1]
    if (next) useSectionDrillStore.getState().setActiveQuestionId(next.question.id)
  }, [allQuestions, currentQuestionEntryIndex])

  const handleSubmit = useCallback(async () => {
    const state = useSectionDrillStore.getState()
    if (!state.sessionId || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    setSubmitError(null)
    playerEngine.pause()
    try {
      const submitAnswers = state.buildSubmitAnswers()
      const durationMs = Math.max(0, Date.now() - state.startedAtMs)
      const res = await call(() =>
        window.api.drill.submitUnits({
          sessionId: state.sessionId!,
          durationMs,
          answers: submitAnswers
        })
      )
      if (!mountedRef.current) return
      runViewTransition({
        kind: 'leave-paper',
        skipIfModalOpen: false,
        update: () => {
          useSectionDrillStore.getState().setSubmitResult(res)
        }
      })
      toast.success('已交卷，专项复盘报告已生成')
    } catch (err) {
      if (!mountedRef.current) return
      const message = err instanceof Error ? err.message : String(err)
      setSubmitError(`交卷失败：${message}`)
    } finally {
      submittingRef.current = false
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }, [])

  // 专项工作台统一快捷键（capture 阶段确保 ←/→ 严格跳句不与 QuestionCard 冲突；严守 4 重守卫 + Alt+P 圈点笔让位）
  useEffect(() => {
    if (phase === 'review' || !currentUnit) return

    const onKeyDown = (event: KeyboardEvent): void => {
      if (isShortcutRecording()) return
      if (isImeComposing(event) || hasOpenModal()) return
      if (isTextInputTarget(event.target)) return

      // Alt+P 圈点画笔面板展开时，让位给画笔工具单键（V/H/L/E）
      const ann = useAnnotationStore.getState()
      if (ann.panelOpen) {
        const upper = event.key.toUpperCase()
        if (!event.ctrlKey && !event.metaKey && !event.altKey && ANNOTATION_TOOL_KEYS.has(upper)) {
          return
        }
      }

      const custom = useSettingsStore.getState().customShortcuts

      // 固定：← / → 在专项工作台严格用于跳句（stopImmediatePropagation 防止 QuestionCard fallback 误切题）
      if (matchesShortcut(event, 'player.prevSentence', custom)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        if (canSeek) jumpSentence(-1)
        return
      }
      if (matchesShortcut(event, 'player.nextSentence', custom)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        if (canSeek) jumpSentence(1)
        return
      }

      if (matchesShortcut(event, 'player.togglePlay', custom)) {
        event.preventDefault()
        playerEngine.togglePlay()
        return
      }

      if (matchesShortcut(event, 'sectionDrill.skipBack3', custom)) {
        event.preventDefault()
        if (canSeek) skipBySeconds(-3)
        return
      }
      if (matchesShortcut(event, 'sectionDrill.skipForward3', custom)) {
        event.preventDefault()
        if (canSeek) skipBySeconds(3)
        return
      }
      if (matchesShortcut(event, 'sectionDrill.toggleSentenceLoop', custom)) {
        event.preventDefault()
        handleToggleSentenceLoop()
        return
      }
      if (matchesShortcut(event, 'sectionDrill.rateDown', custom)) {
        event.preventDefault()
        if (canChangeRate) {
          const next = stepRate(-1)
          if (next !== null) toast.info(`倍速：${next.toFixed(1)}×`)
        }
        return
      }
      if (matchesShortcut(event, 'sectionDrill.rateUp', custom)) {
        event.preventDefault()
        if (canChangeRate) {
          const next = stepRate(1)
          if (next !== null) toast.info(`倍速：${next.toFixed(1)}×`)
        }
        return
      }
      if (matchesShortcut(event, 'sectionDrill.cycleTranscriptMask', custom)) {
        event.preventDefault()
        handleCycleMaskLevel()
        return
      }
      if (matchesShortcut(event, 'sectionDrill.toggleBookmark', custom)) {
        event.preventDefault()
        const sorted = currentUnit.transcripts.slice().sort((a, b) => a.startMs - b.startMs)
        const curMs = usePlayerStore.getState().currentTimeMs
        const activeSid = pickActiveSentenceId(curMs, sorted) ?? sorted[0]?.id ?? null
        if (activeSid !== null) {
          handleToggleBookmark(activeSid)
        }
        return
      }
      if (matchesShortcut(event, 'sectionDrill.toggleFlag', custom)) {
        event.preventDefault()
        const qid = useSectionDrillStore.getState().activeQuestionId
        if (qid !== null) {
          useSectionDrillStore.getState().toggleFlag(qid)
        }
        return
      }
      if (isLecture && matchesShortcut(event, 'sectionDrill.focusNotes', custom)) {
        event.preventDefault()
        setNotesCollapsed(false)
        setRightTab('notes')
        setNarrowTab('notes')
        requestAnimationFrame(() => {
          requestAnimationFrame(() => notesInputRef.current?.focus())
        })
        return
      }

      if (!isTimedLocked) {
        const clampToUnit = (ms: number): number =>
          Math.max(
            currentUnit.audioStartMs,
            Math.min(currentUnit.audioEndMs, Math.round(ms))
          )

        if (matchesShortcut(event, 'player.markA', custom)) {
          event.preventDefault()
          const store = usePlayerStore.getState()
          store.markA(clampToUnit(store.currentTimeMs))
          return
        }
        if (matchesShortcut(event, 'player.markB', custom)) {
          event.preventDefault()
          const store = usePlayerStore.getState()
          const ok = store.markB(clampToUnit(store.currentTimeMs))
          if (!ok) toast.info('请先设 A 点，或使 B 点晚于 A 点至少 0.5 秒')
          return
        }
        if (matchesShortcut(event, 'player.clearLoop', custom)) {
          if (!hasOpenPopover() && !(ann.panelOpen && ann.tool !== 'cursor')) {
            event.preventDefault()
            setSentenceLoopEnabled(false)
            usePlayerStore.getState().clearLoop()
          }
        }
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [
    phase,
    currentUnit,
    canSeek,
    canChangeRate,
    isTimedLocked,
    isLecture,
    jumpSentence,
    skipBySeconds,
    stepRate,
    handleToggleSentenceLoop,
    handleCycleMaskLevel,
    handleToggleBookmark
  ])

  // 组装复用 OptionVocabModal 所需的 PaperOptionScanResult
  const vocabScanPayload = useMemo<PaperOptionScanResult | null>(() => {
    if (!currentUnit) return null
    const focusByQuestion: Record<number, QuestionOptionFocus> = {}
    for (const q of currentUnit.questions) {
      if (q.optionFocus) focusByQuestion[q.id] = q.optionFocus
    }
    return {
      paperId: currentUnit.paperId,
      words: currentUnit.vocabScan,
      focusByQuestion
    }
  }, [currentUnit])

  // 构造传给 QuestionCard 的 QuestionDetail 与 AnswerRecord
  const cardQuestionDetail = useMemo<QuestionDetail | null>(() => {
    if (!currentQuestion) return null
    return {
      id: currentQuestion.id,
      qNo: currentQuestion.qNo,
      type: currentQuestion.type,
      stem: currentQuestion.stem,
      stemSource: currentQuestion.stemSource,
      options: currentQuestion.options,
      audioStartMs: currentQuestion.audioStartMs,
      audioEndMs: currentQuestion.audioEndMs
    }
  }, [currentQuestion])

  const currentEliminatedSet = useMemo(
    () =>
      new Set<OptionLabel>(
        currentQuestion ? eliminatedByQuestion[currentQuestion.id] ?? [] : []
      ),
    [currentQuestion, eliminatedByQuestion]
  )

  const currentOptionHighlights = useMemo(
    () => (currentQuestion ? highlightsByQuestion[currentQuestion.id] : undefined),
    [currentQuestion, highlightsByQuestion]
  )

  // AnswerSheet 数据（跨多篇或单篇全部题目）
  const sheetItems = useMemo<AnswerSheetItem[]>(
    () =>
      allQuestions.map((entry, idx) => ({
        index: idx,
        questionId: entry.question.id,
        qNo: entry.question.qNo,
        section: entry.question.section
      })),
    [allQuestions]
  )

  const answeredCount = useMemo(
    () => Object.values(answers).filter((a) => Boolean(a?.selectedLabel)).length,
    [answers]
  )

  const handleSeekClamped = useCallback((ms: number) => seekClamped(ms), [seekClamped])

  const handleEvidenceBadgeClick = useCallback((qid: number) => {
    useSectionDrillStore.getState().setActiveQuestionId(qid)
    setRightTab('questions')
    setNarrowTab('questions')
  }, [])

  // ============================================================================
  // 复盘页分支：严格卸载 [data-surface="studio"]，回归 Editorial 纸面
  // ============================================================================
  const reviewMatchesPayload =
    Boolean(submitResult) &&
    submitResult!.level === payload.level &&
    submitResult!.section === payload.section &&
    effectiveUnits[0]?.unitKey === payload.units[0]?.unitKey

  if (phase === 'review' && submitResult && reviewMatchesPayload) {
    return (
      <SectionDrillReviewView
        result={submitResult}
        units={effectiveUnits}
        bookmarksByUnit={bookmarksByUnit}
        notesByUnit={notesByUnit}
        onExit={onExit}
        onReenterStudio={(target) => {
          runViewTransition({
            kind: 'enter-paper',
            update: () => {
              useSectionDrillStore.getState().enterPostReviewStudio(target)
            }
          })
        }}
        onStartNext={onStartNext}
        onUpdateItemMeta={(questionId, patch) => {
          useSectionDrillStore.getState().updateReviewItemMeta(questionId, patch)
        }}
      />
    )
  }

  const sectionTitle = getSectionTitle(payload.level, payload.section)
  const sectionTone =
    payload.section === 'A' ? 'sectionA' : payload.section === 'B' ? 'sectionB' : 'sectionC'
  const sectionIndex = payload.section === 'A' ? '01' : payload.section === 'B' ? '02' : '03'

  const narrowTabOptions: SegmentedOption<NarrowPaneTab>[] = isLecture
    ? [
        { label: '讲座原文', value: 'transcript' },
        { label: `作答 (${answeredCount}/${allQuestions.length})`, value: 'questions' },
        { label: `速记 (${currentNotes.length})`, value: 'notes' }
      ]
    : [
        { label: isLongConversation ? '对话流' : '原文段落', value: 'transcript' },
        { label: `作答 (${answeredCount}/${allQuestions.length})`, value: 'questions' }
      ]

  const rightTabOptions: SegmentedOption<RightPaneTab>[] = [
    { label: `作答区 (${answeredCount}/${allQuestions.length})`, value: 'questions' },
    { label: `大纲与速记 (${currentNotes.length})`, value: 'notes' }
  ]

  const focusNotesLabel = getEffectiveShortcutLabel('sectionDrill.focusNotes', customShortcuts, 'N')

  const afterWaveformSlot =
    currentUnit && isLongConversation ? (
      <TurnRhythmBar
        lines={currentUnit.transcripts}
        clipStartMs={currentUnit.audioStartMs}
        clipEndMs={currentUnit.audioEndMs}
        bodyEndMs={currentUnit.bodyEndMs}
        canSeek={canSeek}
        onSeek={(ms) => seekClamped(ms)}
      />
    ) : currentUnit && isLecture ? (
      <LectureMarkerBar
        unit={currentUnit}
        showQuestionMarkers={showQuestionMarkers}
        bookmarkedSentenceIds={currentBookmarksSet}
        canSeek={canSeek}
        vocabCount={currentUnit.vocabScan.length}
        onJumpMs={(ms, questionId) => {
          seekClamped(ms)
          if (questionId !== undefined) {
            useSectionDrillStore.getState().setActiveQuestionId(questionId)
            if (!isTimedLocked) {
              const targetQ = currentUnit.questions.find((q) => q.id === questionId)
              if (targetQ?.evidenceWindow) {
                if (useSettingsStore.getState().transcriptMaskLevel === 'blind') {
                  setTranscriptMaskLevel('en')
                }
                setDictationMode(false)
                const ev = targetQ.evidenceWindow
                setLocateRequest({
                  transcriptId: ev.anchorTranscriptId,
                  evidenceIds:
                    ev.evidenceTranscriptIds.length > 0
                      ? ev.evidenceTranscriptIds
                      : [ev.anchorTranscriptId],
                  nonce: ++locateNonceRef.current
                })
                setNarrowTab('transcript')
              }
            }
          }
        }}
        onOpenVocabScan={!isTimedLocked ? () => setVocabModalOpen(true) : undefined}
      />
    ) : undefined

  const sharedTranscriptProps = currentUnit
    ? {
        unit: currentUnit,
        maskLevel: effectiveMask,
        isTimedLocked,
        dictationMode,
        canSeek,
        bookmarkedSentenceIds: currentBookmarksSet,
        locateZhBySentenceId,
        evidenceBadgesBySentenceId,
        evidenceQuestionIdsBySentenceId,
        activeQuestionId: currentQuestion?.id ?? null,
        locateRequest,
        onSeek: handleSeekClamped,
        onToggleBookmark: handleToggleBookmark,
        onEvidenceBadgeClick: handleEvidenceBadgeClick
      }
    : null

  const transcriptView = !sharedTranscriptProps ? null : isLongConversation ? (
    <SectionATurnView {...sharedTranscriptProps} />
  ) : isLecture ? (
    <SectionCLectureView {...sharedTranscriptProps} />
  ) : (
    <SectionBPassageView {...sharedTranscriptProps} />
  )

  const questionColumnContent = (
    <div className="space-y-4">
      {aiPreviewOpen && currentUnit && (
        <AiOptionPreview
          paperId={currentUnit.paperId}
          section={currentUnit.section}
          onClose={() => setAiPreviewOpen(false)}
          onOpenVocabScan={() => setVocabModalOpen(true)}
        />
      )}

      {cardQuestionDetail && currentQuestion && (
        <QuestionCard
          question={cardQuestionDetail}
          index={currentQuestionEntryIndex}
          total={allQuestions.length}
          record={answers[currentQuestion.id]}
          level={payload.level}
          sectionCode={currentQuestion.section}
          forceHideStem={isTimedLocked}
          allowOptionAid={!isTimedLocked}
          questionFocus={currentQuestion.optionFocus ?? undefined}
          eliminatedLabels={currentEliminatedSet}
          optionHighlights={currentOptionHighlights}
          onSelect={(label) =>
            useSectionDrillStore.getState().selectOption(currentQuestion.id, label)
          }
          onToggleFlag={() =>
            useSectionDrillStore.getState().toggleFlag(currentQuestion.id)
          }
          onToggleEliminate={(label) =>
            useSectionDrillStore.getState().toggleEliminate(currentQuestion.id, label)
          }
          onAddOptionHighlight={(label, text) =>
            useSectionDrillStore.getState().addOptionHighlight(currentQuestion.id, label, text)
          }
          onRemoveOptionHighlight={(label, text) =>
            useSectionDrillStore.getState().removeOptionHighlight(currentQuestion.id, label, text)
          }
          onLocateEvidence={
            !isTimedLocked && currentQuestion.evidenceWindow ? handleLocateEvidence : undefined
          }
          onOpenVocabScan={
            !isTimedLocked && currentUnit && currentUnit.vocabScan.length > 0
              ? () => setVocabModalOpen(true)
              : undefined
          }
          onOpenAiPreview={!isTimedLocked ? () => setAiPreviewOpen((v) => !v) : undefined}
          onPrev={handlePrevQuestion}
          onNext={handleNextQuestion}
        />
      )}

      {/* 复盘回 Studio 精听时，在题卡下直接展示本题答案对照 */}
      {isPostReviewStudio && submitResult && currentQuestion && (() => {
        const reviewItem = submitResult.items.find((i) => i.questionId === currentQuestion.id)
        if (!reviewItem) return null
        return (
          <Surface elevation="raised" padding="sm" className="border-accent/35 bg-accent-soft/25">
            <div className="flex flex-wrap items-center justify-between gap-2 text-fine">
              <span className="font-mono font-semibold text-ink">
                精听对照 · 正确答案 {reviewItem.answerLabel}（你的选择：
                {reviewItem.selectedLabel ?? '未答'}）
              </span>
              <Badge tone={reviewItem.isCorrect ? 'ok' : 'bad'}>
                {reviewItem.isCorrect ? '答对' : '答错'}
              </Badge>
            </div>
            {reviewItem.parsedExplanation?.isAligned &&
              reviewItem.parsedExplanation.paraphrases.length > 0 && (
                <p className="mt-1.5 text-caption text-ink-2">
                  同义替换：
                  {reviewItem.parsedExplanation.paraphrases
                    .map((p) => `${p.original} ↔ ${p.option}`)
                    .join('；')}
                </p>
              )}
          </Surface>
        )
      })()}

      {!isPostReviewStudio && (
        <AnswerSheet
          items={sheetItems}
          answers={answers}
          currentIndex={currentQuestionEntryIndex}
          submitting={submitting}
          submitError={submitError}
          isMock={isTimedLocked}
          forceOpenConfirm={forceConfirmSubmit}
          onCloseConfirm={() => setForceConfirmSubmit(false)}
          onJump={(idx) => {
            const target = allQuestions[idx]
            if (target) useSectionDrillStore.getState().setActiveQuestionId(target.question.id)
          }}
          onSubmit={() => void handleSubmit()}
        />
      )}
    </div>
  )

  const renderNotesPanel = (onCollapse?: () => void): React.JSX.Element | null =>
    currentUnit && isLecture ? (
      <LectureNotesPanel
        unit={currentUnit}
        notes={currentNotes}
        canSeek={canSeek}
        inputRef={notesInputRef}
        focusShortcutLabel={focusNotesLabel}
        onCollapse={onCollapse}
        onAddNote={(timeMs, text) =>
          useSectionDrillStore.getState().addLectureNote(currentUnit.unitKey, timeMs, text)
        }
        onRemoveNote={(noteId) =>
          useSectionDrillStore.getState().removeLectureNote(currentUnit.unitKey, noteId)
        }
        onSeek={(ms) => seekClamped(ms)}
      />
    ) : null

  return (
    <div
      data-surface={surfaceMode}
      data-mode={isTimedLocked ? 'mock' : 'practice'}
      className="vt-studio-stage flex h-full flex-col bg-canvas text-ink"
    >
      {/* Studio 顶栏 */}
      <header
        data-app-header="true"
        className="app-drag-region app-titlebar-safe-end relative z-[40] shrink-0 border-b border-line bg-surface"
      >
        <div className="flex h-14 items-center gap-2.5 px-5">
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<ChevronLeftIcon size="sm" />}
            onClick={() => {
              if (phase === 'session' && answeredCount > 0) {
                setConfirmExitOpen(true)
              } else {
                playerEngine.pause()
                onExit()
              }
            }}
            className="app-no-drag -ml-2 shrink-0"
          >
            退出
          </Button>

          <div aria-hidden="true" className="h-4 w-px shrink-0 bg-line-strong" />

          <Badge tone={sectionTone} className="shrink-0 font-mono text-micro">
            {sectionIndex} · SECTION {payload.section}
          </Badge>

          <h1 className="min-w-0 truncate text-title font-medium tracking-tight text-ink">
            {sectionTitle}
            {currentUnit && (
              <span className="ml-2 font-mono text-fine font-normal text-ink-3 tnum">
                {currentUnit.year}.{String(currentUnit.month).padStart(2, '0')} 第
                {currentUnit.setNo}套
              </span>
            )}
          </h1>

          {/* 多篇切换胶囊 */}
          {effectiveUnits.length > 1 && (
            <div className="app-no-drag hidden shrink-0 items-center gap-1 rounded-ctl border border-line bg-surface-sunken p-0.5 md:flex">
              {effectiveUnits.map((u, idx) => (
                <button
                  key={u.unitKey}
                  type="button"
                  onClick={() => handleSelectUnit(idx)}
                  className={cn(
                    'rounded-sm px-2 py-0.5 font-mono text-caption tnum transition-colors',
                    idx === activeUnitIndex
                      ? 'bg-surface font-semibold text-accent shadow-sm'
                      : 'text-ink-3 hover:text-ink'
                  )}
                >
                  第 {idx + 1}/{effectiveUnits.length} 篇
                </button>
              ))}
            </div>
          )}

          <Badge
            tone={isTimedLocked ? 'brand' : isPostReviewStudio ? 'ok' : 'neutral'}
            className="hidden shrink-0 items-center gap-1 sm:inline-flex"
          >
            {isTimedLocked && <LockIcon size="xs" />}
            {isPostReviewStudio ? '精听复盘态' : MODE_LABELS[payload.mode]}
          </Badge>

          {!isPostReviewStudio && <ElapsedTimer startedAt={startedAtMs} />}

          <div className="app-no-drag ml-auto flex shrink-0 items-center gap-2">
            {!isTimedLocked && (
              <div className="hidden min-[1060px]:block">
                <Segmented<'both' | 'transcript-only' | 'questions-only'>
                  size="sm"
                  aria-label="面板折叠布局"
                  value={paneFocus}
                  onChange={setPaneFocus}
                  options={[
                    { value: 'both', label: '双栏' },
                    { value: 'transcript-only', label: '收起题栏' },
                    { value: 'questions-only', label: '收起原文' }
                  ]}
                />
              </div>
            )}
            {isLecture && (
              <Button
                variant={notesCollapsed ? 'primary' : 'outline'}
                size="sm"
                aria-expanded={!notesCollapsed}
                leftIcon={<PenLineIcon size="xs" />}
                onClick={() => setNotesCollapsed((v) => !v)}
                className="hidden min-[1520px]:inline-flex"
              >
                {notesCollapsed ? '展开速记栏' : '收起速记栏'}
              </Button>
            )}
            {!isTimedLocked && currentUnit && currentUnit.vocabScan.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                leftIcon={<BookOpenIcon size="xs" />}
                onClick={() => setVocabModalOpen(true)}
                className="hidden xl:inline-flex"
              >
                生词扫盲 ({currentUnit.vocabScan.length})
              </Button>
            )}

            {!isTimedLocked && <AnnotationPenButton compact />}
            <AmbientMixerPopover compact />

            <Button
              variant="outline"
              size="sm"
              aria-pressed={surfaceMode === 'studio'}
              aria-label={surfaceMode === 'studio' ? '切换为跟随应用主题' : '切换为 Studio 暗场'}
              leftIcon={surfaceMode === 'studio' ? <MoonIcon size="xs" /> : <SunIcon size="xs" />}
              onClick={(e) =>
                runCircularThemeTransition({
                  event: e,
                  duration: 340,
                  update: () =>
                    setSurfaceMode((prev) => (prev === 'studio' ? undefined : 'studio'))
                })
              }
              title="切换 Studio 暗场 / 跟随应用主题"
              className="px-2 min-[1180px]:px-3"
            >
              <span className="hidden min-[1180px]:inline">
                {surfaceMode === 'studio' ? '暗场' : '主题'}
              </span>
            </Button>

            {isPostReviewStudio ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  playerEngine.pause()
                  runViewTransition({
                    kind: 'leave-paper',
                    update: () => useSectionDrillStore.getState().backToReview()
                  })
                }}
              >
                返回复盘报告
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                loading={submitting}
                disabled={submitting}
                onClick={() => setForceConfirmSubmit(true)}
              >
                交卷结算
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* 主工作区（@container/studio 容器查询响应式：双栏 / Section C 超宽三栏 / 窄屏分栏切换） */}
      <main className="@container/studio flex min-h-0 flex-1 flex-col overflow-hidden px-4 py-3.5 sm:px-5">
        {/* 预读倒计时横幅 */}
        {currentUnit && preReadActive && phase === 'session' && (
          <div className="mb-3 shrink-0">
            <PreReadBanner
              durationSec={preReadDurationSec}
              version={preReadVersion}
              sectionHint={getPreReadHint(questionType)}
              onExtend={(sec) => useSectionDrillStore.getState().extendPreRead(sec)}
              onSkipAndPlay={() => {
                useSectionDrillStore.getState().finishPreRead(currentUnit.unitKey)
                seekClamped(currentUnit.audioStartMs, { autoPlay: true })
              }}
              onComplete={() => {
                useSectionDrillStore.getState().finishPreRead(currentUnit.unitKey)
                seekClamped(currentUnit.audioStartMs, { autoPlay: true })
              }}
            />
          </div>
        )}

        {/* 窄屏顶部视图切换器（<1060px 显示） */}
        <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2 @[1060px]/studio:hidden">
          <Segmented
            size="sm"
            aria-label="窄屏内容切换"
            options={narrowTabOptions}
            value={narrowTab}
            onChange={setNarrowTab}
          />
          {effectiveUnits.length > 1 && (
            <div className="flex items-center gap-1">
              {effectiveUnits.map((u, idx) => (
                <Button
                  key={u.unitKey}
                  size="xs"
                  variant={idx === activeUnitIndex ? 'primary' : 'outline'}
                  onClick={() => handleSelectUnit(idx)}
                >
                  P{idx + 1}
                </Button>
              ))}
            </div>
          )}
        </div>

        {/* 响应式多栏网格 */}
        {(() => {
          const effectivePaneFocus = isTimedLocked ? 'both' : paneFocus
          const gridColsClass =
            effectivePaneFocus === 'questions-only'
              ? isLecture
                ? notesCollapsed
                  ? '@[1060px]/studio:grid-cols-1 @[1060px]/studio:grid-rows-[auto_minmax(0,1fr)] @[1520px]/studio:grid-cols-[minmax(0,1fr)_44px]'
                  : '@[1060px]/studio:grid-cols-1 @[1060px]/studio:grid-rows-[auto_minmax(0,1fr)] @[1520px]/studio:grid-cols-[minmax(0,1fr)_320px]'
                : '@[1060px]/studio:grid-cols-1 @[1060px]/studio:grid-rows-[auto_minmax(0,1fr)]'
              : effectivePaneFocus === 'transcript-only'
                ? isLecture
                  ? notesCollapsed
                    ? '@[1060px]/studio:grid-cols-[minmax(0,1fr)] @[1520px]/studio:grid-cols-[minmax(0,1fr)_44px]'
                    : '@[1060px]/studio:grid-cols-[minmax(0,1fr)] @[1520px]/studio:grid-cols-[minmax(0,1fr)_320px]'
                  : '@[1060px]/studio:grid-cols-1'
                : isLecture
                  ? notesCollapsed
                    ? '@[1060px]/studio:grid-cols-[minmax(0,1.34fr)_minmax(380px,1fr)] @[1520px]/studio:grid-cols-[minmax(0,1.28fr)_minmax(380px,1fr)_44px]'
                    : '@[1060px]/studio:grid-cols-[minmax(0,1.34fr)_minmax(380px,1fr)] @[1520px]/studio:grid-cols-[minmax(0,1.18fr)_minmax(360px,1fr)_320px]'
                  : '@[1060px]/studio:grid-cols-[minmax(0,1.38fr)_minmax(380px,1fr)]'

          return (
        <div
          className={cn(
            'grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden',
            gridColsClass
          )}
        >
          {/* 左栏：统一精听音频控制台 + 差异化原文视图 */}
          <div
            className={cn(
              'flex min-h-0 flex-col gap-3 overflow-hidden',
              effectivePaneFocus === 'questions-only' &&
                '@[1060px]/studio:col-span-1 @[1060px]/studio:row-span-1 @[1060px]/studio:shrink-0'
            )}
          >
            {currentUnit?.audioUrl ? (
              <UnitAudioConsole
                audioUrl={currentUnit.audioUrl}
                fileName={currentUnit.fileName}
                peaks={currentUnit.peaks}
                audioDurationMs={currentUnit.audioDurationMs}
                clipStartMs={currentUnit.audioStartMs}
                clipEndMs={currentUnit.audioEndMs}
                sentences={currentUnit.transcripts}
                markers={waveformMarkers}
                onMarkerClick={handleWaveformMarkerClick}
                isTimedLocked={isTimedLocked}
                canSeek={canSeek}
                canChangeRate={canChangeRate}
                sentenceLoopEnabled={sentenceLoopEnabled && !isTimedLocked}
                onToggleSentenceLoop={handleToggleSentenceLoop}
                maskLevel={effectiveMask}
                onChangeMaskLevel={(next) => {
                  if (!isTimedLocked) setTranscriptMaskLevel(next)
                }}
                bookmarkedSentenceIds={currentBookmarksSet}
                onToggleBookmark={handleToggleBookmark}
                dictationMode={dictationMode}
                onToggleDictation={handleToggleDictation}
                afterWaveformSlot={afterWaveformSlot}
                audioError={audioError}
                onAudioError={setAudioError}
                onAudioReady={handleWaveformReady}
                onSkipSeconds={skipBySeconds}
                onJumpSentence={(dir) => {
                  jumpSentence(dir)
                }}
              />
            ) : (
              <Surface elevation="raised" padding="md" className="border-warn/30 bg-warn-soft">
                <p className="text-body font-semibold text-warn">本篇音频资源暂不可用</p>
                <p className="mt-1 text-fine text-warn/85">
                  请确认音频包已就位，仍可浏览原文与选项。
                </p>
              </Surface>
            )}

            {/* 原文区：桌面常驻，窄屏仅 narrowTab === 'transcript' 时展示；桌面收起原文态隐藏 */}
            <div
              className={cn(
                'min-h-0 flex-1 flex-col overflow-hidden',
                effectivePaneFocus === 'questions-only'
                  ? narrowTab === 'transcript'
                    ? 'flex @[1060px]/studio:hidden'
                    : 'hidden'
                  : narrowTab === 'transcript'
                    ? 'flex'
                    : 'hidden @[1060px]/studio:flex'
              )}
            >
              {transcriptView}
            </div>

            {/* 窄屏作答 / 速记槽位（<1060px） */}
            {narrowTab === 'questions' && (
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8 @[1060px]/studio:hidden">
                {questionColumnContent}
              </div>
            )}
            {narrowTab === 'notes' && isLecture && (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden @[1060px]/studio:hidden">
                {renderNotesPanel()}
              </div>
            )}
          </div>

          {/* 中/右栏：标准桌面与超宽屏题目作答区（标准桌面 Section C 支持作答/速记 Tab） */}
          <div
            className={cn(
              'hidden min-h-0 flex-col gap-3 overflow-hidden',
              effectivePaneFocus === 'transcript-only'
                ? '@[1060px]/studio:hidden'
                : '@[1060px]/studio:flex',
              effectivePaneFocus === 'questions-only' &&
                '@[1060px]/studio:col-start-1'
            )}
          >
            {isLecture && (
              <div className="flex shrink-0 items-center justify-between @[1520px]/studio:hidden">
                <Segmented
                  size="sm"
                  aria-label="右栏视图切换"
                  options={rightTabOptions}
                  value={rightTab}
                  onChange={setRightTab}
                />
              </div>
            )}

            {isLecture && rightTab === 'notes' ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden @[1520px]/studio:hidden">
                {renderNotesPanel()}
              </div>
            ) : null}

            <div
              className={cn(
                'min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6',
                isLecture && rightTab === 'notes' && 'hidden @[1520px]/studio:block'
              )}
            >
              {questionColumnContent}
            </div>
          </div>

          {/* 超宽屏第三栏（>=1520px 内容区，对应 >=1600px 桌面）：Section C 常驻/可折叠讲座速记板 */}
          {isLecture && (
            <div
              className={cn(
                'hidden min-h-0 flex-col overflow-hidden @[1520px]/studio:flex',
                effectivePaneFocus === 'questions-only' && '@[1520px]/studio:col-start-2 @[1520px]/studio:row-start-1 @[1520px]/studio:row-span-2'
              )}
            >
              {notesCollapsed ? (
                <Surface elevation="raised" padding="none" className="flex h-full flex-col overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={false}
                    aria-label="展开讲座速记与大纲"
                    title="展开讲座速记与大纲"
                    onClick={() => setNotesCollapsed(false)}
                    className="group flex h-full w-full cursor-pointer flex-col items-center justify-between py-3 text-ink-2 transition-colors hover:bg-surface-sunken/50 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <ChevronLeftIcon size="sm" className="shrink-0 text-ink-3 group-hover:text-accent" />
                    <div className="flex flex-col items-center gap-2">
                      <PenLineIcon size="sm" className="shrink-0 text-accent" />
                      <span className="text-caption font-medium tracking-widest [writing-mode:vertical-rl]">
                        讲座速记与大纲
                      </span>
                    </div>
                    <div className="flex flex-col items-center gap-1">
                      <Badge tone={currentNotes.length > 0 ? 'brand' : 'neutral'} className="tnum px-1.5 py-0 text-micro">
                        {currentNotes.length}
                      </Badge>
                      {focusNotesLabel && <Kbd>{focusNotesLabel}</Kbd>}
                    </div>
                  </button>
                </Surface>
              ) : (
                renderNotesPanel(() => setNotesCollapsed(true))
              )}
            </div>
          )}
        </div>
          )
        })()}

        {/* 底部极简快捷键提示条（支持收起） */}
        <footer className="mt-2 hidden shrink-0 items-center justify-between gap-2 border-t border-line pt-1.5 text-caption text-ink-3 @[1060px]/studio:flex">
          {footerHintsOpen ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="flex items-center gap-1">
                <Kbd>Space</Kbd> 播放/暂停
              </span>
              {canSeek && (
                <>
                  <span className="flex items-center gap-1">
                    <Kbd>,</Kbd>
                    <Kbd>.</Kbd> ±3s
                  </span>
                  <span className="flex items-center gap-1">
                    <Kbd>←</Kbd>
                    <Kbd>→</Kbd> 跳句
                  </span>
                  <span className="flex items-center gap-1">
                    <Kbd>R</Kbd> 单句复读
                  </span>
                  <span className="flex items-center gap-1">
                    <Kbd>-</Kbd>
                    <Kbd>=</Kbd> 倍速
                  </span>
                </>
              )}
              {!isTimedLocked && (
                <span className="flex items-center gap-1">
                  <Kbd>T</Kbd> 字幕遮罩
                </span>
              )}
              <span className="flex items-center gap-1">
                <Kbd>M</Kbd> 难点书签
              </span>
              <span className="flex items-center gap-1">
                <Kbd>J</Kbd>
                <Kbd>K</Kbd> 切题
              </span>
              <span className="flex items-center gap-1">
                <Kbd>A–D</Kbd> 选答 / <Kbd>Shift+A–D</Kbd> 排除 / <Kbd>F</Kbd> 标旗
              </span>
              {isLecture && (
                <span className="flex items-center gap-1">
                  <Kbd>{focusNotesLabel}</Kbd> 速记
                </span>
              )}
            </div>
          ) : (
            <span className="text-micro text-ink-4">快捷键提示已收起</span>
          )}
          <Button
            size="xs"
            variant="ghost"
            aria-expanded={footerHintsOpen}
            onClick={() => setFooterHintsOpen((v) => !v)}
            className="ml-auto shrink-0"
          >
            <ChevronRightIcon
              size="xs"
              className={cn(
                'transition-transform duration-150 motion-reduce:transition-none',
                footerHintsOpen && 'rotate-90'
              )}
            />
            <span>{footerHintsOpen ? '收起快捷键' : '快捷键'}</span>
          </Button>
        </footer>
      </main>

      {/* 听前生词扫盲弹窗（复用 OptionVocabModal） */}
      {currentUnit && (
        <OptionVocabModal
          open={vocabModalOpen}
          onClose={() => setVocabModalOpen(false)}
          paperTitle={`${currentUnit.paperTitle} · ${sectionTitle}`}
          scanData={vocabScanPayload}
          loading={false}
          error={null}
          onReload={() => {}}
        />
      )}

      {/* 未交卷退出确认弹窗 */}
      <Dialog
        open={confirmExitOpen}
        onClose={() => setConfirmExitOpen(false)}
        size="sm"
        title="退出当前专项训练？"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmExitOpen(false)}>
              继续训练
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setConfirmExitOpen(false)
                playerEngine.pause()
                onExit()
              }}
            >
              放弃并退出
            </Button>
          </>
        }
      >
        <p className="text-fine leading-relaxed text-ink-2">
          你已作答 {answeredCount} / {allQuestions.length} 题，直接退出将不会计入本次成绩与错题本（难点书签与速记已自动保存在本地）。
        </p>
      </Dialog>
    </div>
  )
}
