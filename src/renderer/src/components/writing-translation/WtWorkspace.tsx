import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import type {
  WtSetDetail,
  WtSubmissionRecord,
  WtTaskType,
  WtVocabGuide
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
  CloseIcon,
  Collapsible,
  Dialog,
  IconButton,
  MarkdownView,
  Segmented,
  Surface,
  Textarea,
  toast,
  type SegmentedOption
} from '../ui'
import HandwritingUploadModal from './HandwritingUploadModal'
import WtAiCoachPanel, { type WtExternalAiTrigger } from './WtAiCoachPanel'
import WtGuidedEditor, { type WtGuidedEditorHandle } from './WtGuidedEditor'
import WtReferencePanel from './WtReferencePanel'
import WtVocabGuidePanel from './WtVocabGuidePanel'

interface WtWorkspaceProps {
  setKey: string
  initialTaskType: WtTaskType
  vocabGuide: WtVocabGuide
  onBack: () => void
  onOpenSettings?: () => void
}

type RightTab = 'ai' | 'reference' | 'vocab'
type EditorMode = 'full' | 'guided'
type PendingDiscardAction =
  | { kind: 'back' }
  | { kind: 'switchTask'; nextTaskType: WtTaskType }
  | { kind: 'newBlank' }

const TASK_TYPE_OPTIONS: SegmentedOption<WtTaskType>[] = [
  { label: 'Part I 写作', value: 'writing' },
  { label: 'Part IV 翻译', value: 'translation' }
]

const EXAM_SECONDS = 30 * 60
const WARN_THRESHOLD_SEC = 300

function countEnglishWords(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).filter(Boolean).length
}

function countSentences(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/[.!?]+/).filter((s) => s.trim().length > 0).length
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

interface WtCountdownTimerHandle {
  getElapsedMs: () => number
}

/**
 * 独立 30 分钟倒计时叶组件：
 * 将每秒 setInterval 状态完全隔离在自身内，确保 WtWorkspace 与编辑器输入零每秒重渲染。
 * 剩余 ≤ 5 分钟（300s）时显式提升视觉权重。
 */
function WtCountdownTimer({
  resetKey,
  ref
}: {
  resetKey: string
  ref?: Ref<WtCountdownTimerHandle>
}): React.JSX.Element {
  const [running, setRunning] = useState(false)
  const [remainingSec, setRemainingSec] = useState(EXAM_SECONDS)
  const startedAtRef = useRef<number>(Date.now())
  const usedTimerRef = useRef(false)

  useEffect(() => {
    setRunning(false)
    setRemainingSec(EXAM_SECONDS)
    startedAtRef.current = Date.now()
    usedTimerRef.current = false
  }, [resetKey])

  useEffect(() => {
    if (!running) return
    usedTimerRef.current = true
    const timer = window.setInterval(() => {
      setRemainingSec((prev) => (prev > 0 ? prev - 1 : 0))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [running])

  useImperativeHandle(
    ref,
    () => ({
      getElapsedMs: () => {
        if (running || usedTimerRef.current) {
          return Math.max(0, (EXAM_SECONDS - remainingSec) * 1000)
        }
        return Math.max(0, Date.now() - startedAtRef.current)
      }
    }),
    [running, remainingSec]
  )

  const isFinalFiveMinutes = remainingSec <= WARN_THRESHOLD_SEC

  return (
    <div
      className={cn(
        'inline-flex items-center gap-2 rounded-ctl border px-2.5 py-1 transition-colors',
        isFinalFiveMinutes
          ? 'border-bad/45 bg-bad-soft text-bad'
          : 'border-line bg-surface-sunken text-ink'
      )}
    >
      {isFinalFiveMinutes ? (
        <AlertTriangleIcon size="xs" className="shrink-0 text-bad" />
      ) : (
        <ClockIcon size="xs" className="shrink-0 text-ink-3" />
      )}
      <span
        aria-label={`剩余时间 ${formatClock(remainingSec)}`}
        className={cn(
          'tnum font-mono text-body font-semibold',
          isFinalFiveMinutes ? 'text-bad' : 'text-ink'
        )}
      >
        {formatClock(remainingSec)}
      </span>
      {isFinalFiveMinutes && (
        <span className="text-micro font-semibold text-bad">不足 5 分钟</span>
      )}
      <button
        type="button"
        onClick={() => setRunning((v) => !v)}
        className={cn(
          'min-h-6 rounded-sm px-2 text-caption font-medium transition-colors',
          isFinalFiveMinutes
            ? 'text-bad hover:bg-bad/15'
            : 'text-accent hover:bg-accent-soft'
        )}
      >
        {running ? '暂停' : '计时'}
      </button>
      <button
        type="button"
        onClick={() => {
          setRunning(false)
          setRemainingSec(EXAM_SECONDS)
          startedAtRef.current = Date.now()
          usedTimerRef.current = false
        }}
        className="min-h-6 rounded-sm px-2 text-caption text-ink-3 transition-colors hover:bg-surface hover:text-ink"
      >
        重置
      </button>
    </div>
  )
}

export default function WtWorkspace({
  setKey,
  initialTaskType,
  vocabGuide,
  onBack,
  onOpenSettings
}: WtWorkspaceProps): React.JSX.Element {
  const [setDetail, setSetDetail] = useState<WtSetDetail | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [taskType, setTaskType] = useState<WtTaskType>(initialTaskType)
  useAnnotationContext(`wt:${setKey}:${taskType}`, 15)
  const [rightTab, setRightTab] = useState<RightTab>('ai')
  const [editorMode, setEditorMode] = useState<EditorMode>('full')
  const [syncRevision, setSyncRevision] = useState(0)

  const [draft, setDraft] = useState('')
  const [lastSavedContent, setLastSavedContent] = useState('')
  const [currentSubId, setCurrentSubId] = useState<number | undefined>(undefined)
  const [submissions, setSubmissions] = useState<WtSubmissionRecord[]>([])
  const [showHistory, setShowHistory] = useState(false)
  const [saveTip, setSaveTip] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [pendingDiscard, setPendingDiscard] = useState<PendingDiscardAction | null>(null)
  const [pendingDeleteRecord, setPendingDeleteRecord] = useState<WtSubmissionRecord | null>(null)

  const [loadedFeedback, setLoadedFeedback] = useState<string | null>(null)
  const [loadedScore, setLoadedScore] = useState<number | null>(null)
  const [handwritingModalOpen, setHandwritingModalOpen] = useState(false)
  const [handwritingDiagnosis, setHandwritingDiagnosis] = useState<string | null>(null)
  const [aiTrigger, setAiTrigger] = useState<WtExternalAiTrigger | null>(null)
  const triggerSeqRef = useRef(0)
  const timerRef = useRef<WtCountdownTimerHandle | null>(null)
  const guidedEditorRef = useRef<WtGuidedEditorHandle | null>(null)
  const mountedRef = useRef(true)
  const activeContextRef = useRef({ setKey, taskType })
  activeContextRef.current = { setKey, taskType }
  const detailSeqRef = useRef(0)
  const historySeqRef = useRef(0)
  const saveSeqRef = useRef(0)
  const saveTipTimerRef = useRef<number | null>(null)

  const clearSaveTipTimer = useCallback(() => {
    if (saveTipTimerRef.current !== null) {
      window.clearTimeout(saveTipTimerRef.current)
      saveTipTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearSaveTipTimer()
    }
  }, [clearSaveTipTimer])

  const loadSetDetail = useCallback(() => {
    const reqSeq = ++detailSeqRef.current
    const reqSetKey = setKey
    setLoadError(null)
    setSetDetail(null)
    call(() => window.api.writingTranslation.getSet(reqSetKey))
      .then((detail) => {
        if (!mountedRef.current || detailSeqRef.current !== reqSeq) return
        if (activeContextRef.current.setKey !== reqSetKey) return
        setSetDetail(detail)
      })
      .catch((e: unknown) => {
        if (!mountedRef.current || detailSeqRef.current !== reqSeq) return
        if (activeContextRef.current.setKey !== reqSetKey) return
        setLoadError(e instanceof Error ? e.message : String(e))
      })
  }, [setKey])

  useEffect(() => {
    loadSetDetail()
  }, [loadSetDetail])

  const loadHistory = useCallback(async () => {
    const reqSeq = ++historySeqRef.current
    const reqSetKey = setKey
    const reqTaskType = taskType
    try {
      const list = await call(() =>
        window.api.writingTranslation.listSubmissions(reqSetKey, reqTaskType)
      )
      if (!mountedRef.current || historySeqRef.current !== reqSeq) return
      if (
        activeContextRef.current.setKey !== reqSetKey ||
        activeContextRef.current.taskType !== reqTaskType
      ) {
        return
      }
      setSubmissions(list)
    } catch {
      // ignore
    }
  }, [setKey, taskType])

  // 切换任务或套卷时重置编辑器状态并拉取该题型历史
  useEffect(() => {
    saveSeqRef.current += 1
    clearSaveTipTimer()
    setSaving(false)
    setDraft('')
    setLastSavedContent('')
    setCurrentSubId(undefined)
    setSubmissions([])
    setLoadedFeedback(null)
    setLoadedScore(null)
    setHandwritingDiagnosis(null)
    setSaveTip(null)
    setAiTrigger(null)
    setPendingDiscard(null)
    setPendingDeleteRecord(null)
    setSyncRevision((v) => v + 1)
    void loadHistory()
  }, [setKey, taskType, loadHistory, clearSaveTipTimer])

  const isDirty = currentSubId !== undefined ? draft !== lastSavedContent : draft.trim().length > 0

  const wordCount = useMemo(() => countEnglishWords(draft), [draft])
  const sentenceCount = useMemo(() => countSentences(draft), [draft])

  const openingCheck = useMemo(() => {
    if (!setDetail || taskType !== 'writing') return null
    const target = setDetail.writing.openingSentence.trim()
    if (!target) return null
    const normalizedDraft = draft.replace(/\s+/g, ' ').trim()
    const normalizedTarget = target.replace(/\s+/g, ' ').trim()
    if (!normalizedDraft) return 'empty'
    return normalizedDraft.startsWith(normalizedTarget) ? 'ok' : 'mismatch'
  }, [setDetail, taskType, draft])

  const isCet4 = setDetail?.level === 'CET4' || setKey.startsWith('cet4-')
  const minWords = isCet4 ? 120 : 150
  const maxWords = isCet4 ? 180 : 200

  const wordStatus = useMemo(() => {
    if (taskType !== 'writing') return null
    if (wordCount === 0) return { label: `建议 ${minWords}–${maxWords} 词`, tone: 'neutral' as const }
    if (wordCount < minWords) {
      return { label: `偏短（还差 ${minWords - wordCount} 词）`, tone: 'warn' as const }
    }
    if (wordCount <= maxWords) {
      return { label: `黄金篇幅区间（${minWords}–${maxWords}）`, tone: 'ok' as const }
    }
    return { label: `略超字数（超出 ${wordCount - maxWords} 词）`, tone: 'warn' as const }
  }, [taskType, wordCount, minWords, maxWords])

  const persistSubmission = async (): Promise<WtSubmissionRecord | null> => {
    if (!draft.trim()) return null
    const reqSeq = ++saveSeqRef.current
    const reqSetKey = setKey
    const reqTaskType = taskType
    const reqSubId = currentSubId
    const reqDraft = draft
    const reqWordCount = wordCount
    setSaving(true)
    try {
      const elapsedMs = timerRef.current?.getElapsedMs() ?? 0
      const saved = await call(() =>
        window.api.writingTranslation.saveSubmission({
          id: reqSubId,
          setKey: reqSetKey,
          taskType: reqTaskType,
          content: reqDraft,
          wordCount: reqWordCount,
          durationMs: elapsedMs
        })
      )
      if (
        !mountedRef.current ||
        saveSeqRef.current !== reqSeq ||
        activeContextRef.current.setKey !== reqSetKey ||
        activeContextRef.current.taskType !== reqTaskType
      ) {
        return null
      }
      setCurrentSubId(saved.id)
      setLastSavedContent(reqDraft)
      setSaveTip('已保存')
      toast.success('作答草稿已保存')
      clearSaveTipTimer()
      saveTipTimerRef.current = window.setTimeout(() => {
        saveTipTimerRef.current = null
        setSaveTip((t) => (t === '已保存' ? null : t))
      }, 2000)
      await loadHistory()
      return saved
    } catch (e: unknown) {
      if (
        mountedRef.current &&
        saveSeqRef.current === reqSeq &&
        activeContextRef.current.setKey === reqSetKey &&
        activeContextRef.current.taskType === reqTaskType
      ) {
        toast.error(`保存失败：${e instanceof Error ? e.message : String(e)}`)
      }
      return null
    } finally {
      if (mountedRef.current && saveSeqRef.current === reqSeq) {
        setSaving(false)
      }
    }
  }

  const handleSaveAndGrade = async (): Promise<void> => {
    const reqSetKey = setKey
    const reqTaskType = taskType
    const saved = await persistSubmission()
    if (
      !mountedRef.current ||
      activeContextRef.current.setKey !== reqSetKey ||
      activeContextRef.current.taskType !== reqTaskType
    ) {
      return
    }
    setRightTab('ai')
    triggerSeqRef.current += 1
    setAiTrigger({
      seq: triggerSeqRef.current,
      mode: 'grade',
      submissionId: saved?.id ?? currentSubId
    })
  }

  const handleTriggerPolish = (): void => {
    setRightTab('ai')
    triggerSeqRef.current += 1
    setAiTrigger({
      seq: triggerSeqRef.current,
      mode: 'polish',
      submissionId: currentSubId
    })
  }

  const handleAskAiQuestion = (question: string): void => {
    setRightTab('ai')
    triggerSeqRef.current += 1
    setAiTrigger({
      seq: triggerSeqRef.current,
      mode: 'chat',
      question
    })
  }

  const handleAiTriggerConsumed = useCallback(() => {
    setAiTrigger(null)
  }, [])

  const [promptOpen, setPromptOpen] = useState(true)
  const [diagnosisOpen, setDiagnosisOpen] = useState(true)
  const [rightPanelCollapsed, setRightPanelCollapsed] = useState(false)

  useEffect(() => {
    setPromptOpen(true)
  }, [setKey, taskType])

  useEffect(() => {
    if (handwritingDiagnosis) {
      setDiagnosisOpen(true)
    }
  }, [handwritingDiagnosis])

  const handleInsertOpening = (): void => {
    if (!setDetail?.writing.openingSentence) return
    const opening = setDetail.writing.openingSentence.trim()
    setDraft((prev) => {
      if (!prev.trim()) return `${opening} `
      if (prev.trimStart().startsWith(opening)) return prev
      return `${opening} ${prev}`
    })
    setSyncRevision((v) => v + 1)
  }

  const handleInsertVocab = (snippet: string): void => {
    if (editorMode === 'guided' && guidedEditorRef.current) {
      guidedEditorRef.current.insertSnippet(snippet)
      return
    }
    setDraft((prev) => {
      if (!prev) return `${snippet} `
      const spacer = /[\s\n]$/.test(prev) ? '' : ' '
      return `${prev}${spacer}${snippet} `
    })
    setSyncRevision((v) => v + 1)
  }

  const handleLoadRecord = (rec: WtSubmissionRecord): void => {
    setDraft(rec.content)
    setLastSavedContent(rec.content)
    setCurrentSubId(rec.id)
    setLoadedFeedback(rec.aiFeedback)
    setLoadedScore(rec.aiScore)
    setSyncRevision((v) => v + 1)
    if (rec.aiFeedback) {
      setRightTab('ai')
    }
  }

  const resetToBlankDraft = (): void => {
    setDraft('')
    setLastSavedContent('')
    setCurrentSubId(undefined)
    setLoadedFeedback(null)
    setLoadedScore(null)
    setHandwritingDiagnosis(null)
    setSyncRevision((v) => v + 1)
  }

  const handleRequestBack = (): void => {
    if (isDirty) {
      setPendingDiscard({ kind: 'back' })
      return
    }
    onBack()
  }

  const handleRequestSwitchTask = (nextTaskType: WtTaskType): void => {
    if (nextTaskType === taskType) return
    if (isDirty) {
      setPendingDiscard({ kind: 'switchTask', nextTaskType })
      return
    }
    setTaskType(nextTaskType)
  }

  const handleRequestNewBlank = (): void => {
    if (isDirty) {
      setPendingDiscard({ kind: 'newBlank' })
      return
    }
    resetToBlankDraft()
  }

  const executePendingDiscard = (): void => {
    const action = pendingDiscard
    setPendingDiscard(null)
    if (!action) return
    if (action.kind === 'back') {
      onBack()
    } else if (action.kind === 'switchTask') {
      setTaskType(action.nextTaskType)
    } else {
      resetToBlankDraft()
    }
  }

  const handleDeleteRecord = async (id: number): Promise<void> => {
    const reqSetKey = setKey
    const reqTaskType = taskType
    try {
      await call(() => window.api.writingTranslation.deleteSubmission(id))
      if (
        !mountedRef.current ||
        activeContextRef.current.setKey !== reqSetKey ||
        activeContextRef.current.taskType !== reqTaskType
      ) {
        return
      }
      if (currentSubId === id) {
        setCurrentSubId(undefined)
      }
      toast.success('已删除历史记录')
      await loadHistory()
    } catch (err) {
      if (!mountedRef.current) return
      toast.error(`删除历史记录失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  if (loadError) {
    return (
      <PageErrorState
        title="加载套卷失败"
        message={loadError}
        onRetry={loadSetDetail}
        onBack={onBack}
        backLabel="返回套卷库"
      />
    )
  }

  if (!setDetail) {
    return <PageLoadingState title="正在加载写作翻译工作台…" />
  }

  return (
    <div className="space-y-4">
      {/* 顶部工作台导航栏 */}
      <Surface elevation="raised" padding="sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              variant="subtle"
              leftIcon={<ArrowLeftIcon size="sm" />}
              onClick={handleRequestBack}
            >
              返回套卷库
            </Button>
            <div>
              <h1 tabIndex={-1} className="text-title font-semibold text-ink focus:outline-none">
                {setDetail.title}
              </h1>
              <p className="text-fine text-ink-3">
                {taskType === 'writing'
                  ? setDetail.writing.topicSummary
                  : `${setDetail.translation.category} · ${setDetail.translation.topicSummary}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* 写作 / 翻译切换 */}
            <Segmented
              aria-label="写作翻译题型切换"
              options={TASK_TYPE_OPTIONS}
              value={taskType}
              onChange={handleRequestSwitchTask}
            />

            {/* 30 分钟独立倒计时子组件 */}
            <WtCountdownTimer ref={timerRef} resetKey={`${setKey}-${taskType}`} />

            <Button
              size="sm"
              variant={rightPanelCollapsed ? 'primary' : 'outline'}
              aria-expanded={!rightPanelCollapsed}
              onClick={() => setRightPanelCollapsed((v) => !v)}
            >
              {rightPanelCollapsed ? '展开参考与 AI 栏' : '收起右侧参考栏'}
            </Button>

            {onOpenSettings && (
              <Button size="sm" variant="ghost" onClick={onOpenSettings}>
                AI 模型设置
              </Button>
            )}
          </div>
        </div>
      </Surface>

      {/* 双栏主工作区 */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* 左栏：题面 + 专注编辑器 + 历史记录 */}
        <div
          className={cn(
            'space-y-4',
            rightPanelCollapsed ? 'mx-auto w-full max-w-4xl lg:col-span-12' : 'lg:col-span-6'
          )}
        >
          <Surface elevation="raised" padding="none">
            {taskType === 'writing' ? (
              <>
                <div className="flex items-center justify-between gap-2 px-4 py-3">
                  <button
                    type="button"
                    aria-expanded={promptOpen}
                    onClick={() => setPromptOpen((v) => !v)}
                    className="group flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <ChevronRightIcon
                      size="sm"
                      className={cn(
                        'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
                        promptOpen && 'rotate-90'
                      )}
                    />
                    <Badge tone="sectionB">
                      Part I Writing（30 分钟 · {minWords}–{maxWords} 词）
                    </Badge>
                    {!promptOpen && (
                      <span className="min-w-0 flex-1 truncate text-caption text-ink-3">
                        {setDetail.writing.directions}
                      </span>
                    )}
                  </button>
                  {!promptOpen && setDetail.writing.openingSentence && (
                    <Button size="xs" variant="subtle" onClick={handleInsertOpening} className="shrink-0">
                      填入首句
                    </Button>
                  )}
                </div>
                <Collapsible open={promptOpen}>
                  <div className="space-y-3 border-t border-line px-4 py-3.5">
                    <p className="selectable text-body leading-relaxed text-ink">
                      {setDetail.writing.directions}
                    </p>
                    {setDetail.writing.openingSentence && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-accent/30 bg-accent-soft/45 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <span className="text-caption font-semibold text-accent">
                            指定给定首句（须原样照抄）：
                          </span>
                          <p className="selectable mt-0.5 font-mono text-fine text-ink">
                            {setDetail.writing.openingSentence}
                          </p>
                        </div>
                        <Button size="sm" variant="subtle" onClick={handleInsertOpening}>
                          填入首句
                        </Button>
                      </div>
                    )}
                  </div>
                </Collapsible>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 px-4 py-3">
                  <button
                    type="button"
                    aria-expanded={promptOpen}
                    onClick={() => setPromptOpen((v) => !v)}
                    className="group flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <ChevronRightIcon
                      size="sm"
                      className={cn(
                        'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
                        promptOpen && 'rotate-90'
                      )}
                    />
                    <Badge tone="sectionA">Part IV Translation（30 分钟 · 汉译英）</Badge>
                    <Badge tone="neutral">{setDetail.translation.category}</Badge>
                    {!promptOpen && (
                      <span className="min-w-0 flex-1 truncate text-caption text-ink-3">
                        {setDetail.translation.sourceCn}
                      </span>
                    )}
                  </button>
                </div>
                <Collapsible open={promptOpen}>
                  <div className="border-t border-line px-4 py-3.5">
                    <p className="selectable text-body leading-relaxed text-ink">
                      {setDetail.translation.sourceCn}
                    </p>
                  </div>
                </Collapsible>
              </>
            )}
          </Surface>

          <Surface elevation="raised" padding="sm" className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-body font-semibold text-ink">
                  {taskType === 'writing' ? '我的作文作答区' : '我的英语译文区'}
                </span>
                {saveTip && <Badge tone="ok">{saveTip}</Badge>}
                {currentSubId && <Badge tone="neutral">草稿 #{currentSubId}</Badge>}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  aria-label="作答模式切换"
                  value={editorMode}
                  onChange={(nextMode) => {
                    setEditorMode(nextMode)
                    setSyncRevision((v) => v + 1)
                  }}
                  options={[
                    { value: 'full', label: taskType === 'writing' ? '整篇写作' : '整篇翻译' },
                    { value: 'guided', label: taskType === 'writing' ? '三段引导' : '逐句精练' }
                  ]}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setHandwritingModalOpen(true)}
                >
                  拍照/粘贴手写卷
                </Button>
              </div>
            </div>

            {editorMode === 'guided' ? (
              <WtGuidedEditor
                ref={guidedEditorRef}
                setDetail={setDetail}
                taskType={taskType}
                draft={draft}
                syncRevision={syncRevision}
                isCet4={isCet4}
                onDraftChange={setDraft}
                onAskAi={handleAskAiQuestion}
              />
            ) : (
              <Textarea
                aria-label={taskType === 'writing' ? '作文作答输入框' : '译文作答输入框'}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={taskType === 'writing' ? 14 : 11}
                placeholder={
                  taskType === 'writing'
                    ? setDetail.writing.openingSentence
                      ? '建议先点上方「填入首句」，按三段式（引入立论 → 深度论证 → 总结升华）展开写作…'
                      : '请按三段式（引入立论 → 深度论证 → 总结升华）展开写作…'
                    : '请在此输入完整英语译文，注意先定主干、再做分词/从句降级并统一全篇时态…'
                }
                className="resize-y border-line bg-canvas p-4 font-sans text-reading leading-[1.68] text-ink focus:bg-surface"
              />
            )}

            {/* 统计与硬约束校验条 */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-fine">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tnum text-ink-2">
                    词数：<strong className="font-mono text-ink">{wordCount}</strong> 词
                  </span>
                  <span aria-hidden="true" className="text-line-strong">
                    |
                  </span>
                  <span className="tnum text-ink-2">
                    句数：<strong className="font-mono text-ink">{sentenceCount}</strong> 句
                  </span>
                  {wordStatus && <Badge tone={wordStatus.tone}>{wordStatus.label}</Badge>}
                  {openingCheck === 'ok' && <Badge tone="ok">首句照抄校验通过</Badge>}
                  {openingCheck === 'mismatch' && <Badge tone="bad">首句未原样照抄</Badge>}
                </div>
              </div>

              {taskType === 'writing' && (() => {
                const scaleMax = isCet4 ? 220 : 250
                const minPct = (minWords / scaleMax) * 100
                const maxPct = (maxWords / scaleMax) * 100
                const fillPct = Math.min(100, (wordCount / scaleMax) * 100)
                const barToneClass =
                  wordCount >= minWords && wordCount <= maxWords
                    ? 'bg-ok'
                    : wordCount > maxWords
                      ? 'bg-warn'
                      : 'bg-accent'
                return (
                  <div className="space-y-1.5">
                    <div
                      role="progressbar"
                      aria-label={`写作篇幅进度（黄金区间 ${minWords}–${maxWords} 词）`}
                      aria-valuemin={0}
                      aria-valuemax={maxWords}
                      aria-valuenow={wordCount}
                      aria-valuetext={`${wordCount} 词（建议 ${minWords}–${maxWords} 词）`}
                      className="relative h-2 w-full overflow-hidden rounded-pill border border-line bg-surface-sunken"
                    >
                      <div
                        aria-hidden="true"
                        className="absolute inset-y-0 bg-ok-soft"
                        style={{ left: `${minPct}%`, width: `${maxPct - minPct}%` }}
                      />
                      <div
                        aria-hidden="true"
                        className={cn(
                          'relative h-full rounded-pill transition-[width,background-color] duration-200 motion-reduce:transition-none',
                          barToneClass
                        )}
                        style={{ width: `${fillPct}%` }}
                      />
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-0 w-px bg-ok/60"
                        style={{ left: `${minPct}%` }}
                      />
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-0 w-px bg-ok/60"
                        style={{ left: `${maxPct}%` }}
                      />
                    </div>
                    <div className="relative flex items-center justify-between font-mono text-micro text-ink-3 tnum">
                      <span>0</span>
                      <span
                        className="absolute -translate-x-1/2 text-ok"
                        style={{ left: `${(minPct + maxPct) / 2}%` }}
                      >
                        黄金区间 {minWords}–{maxWords} 词
                      </span>
                      <span>{scaleMax}+ 词</span>
                    </div>
                  </div>
                )
              })()}
            </div>

            {/* 操作按钮栏 */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!draft.trim() || saving}
                  onClick={() => void handleSaveAndGrade()}
                >
                  保存并 AI 批改
                </Button>
                <Button
                  size="sm"
                  variant="subtle"
                  disabled={!draft.trim() || saving}
                  onClick={handleTriggerPolish}
                >
                  表达升格
                </Button>
                <Button
                  size="sm"
                  variant="subtle"
                  disabled={!draft.trim() || saving}
                  onClick={() => void persistSubmission()}
                >
                  {saving ? '保存中…' : '保存草稿'}
                </Button>
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowHistory((v) => !v)}
                >
                  历史记录 ({submissions.length})
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!draft && currentSubId === undefined}
                  onClick={handleRequestNewBlank}
                >
                  新建空白
                </Button>
              </div>
            </div>
          </Surface>

          {handwritingDiagnosis && (
            <Surface elevation="raised" padding="none">
              <div className="flex items-center justify-between gap-2 px-4 py-3">
                <button
                  type="button"
                  aria-expanded={diagnosisOpen}
                  onClick={() => setDiagnosisOpen((v) => !v)}
                  className="group flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <ChevronRightIcon
                    size="sm"
                    className={cn(
                      'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
                      diagnosisOpen && 'rotate-90'
                    )}
                  />
                  <Badge tone="brand">手写卷面诊断</Badge>
                  <span className="truncate text-caption text-ink-3">基于拍照导入时的原始笔迹评估</span>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-expanded={diagnosisOpen}
                    onClick={() => setDiagnosisOpen((v) => !v)}
                  >
                    {diagnosisOpen ? '收起' : '展开'}
                  </Button>
                  <IconButton
                    size="sm"
                    label="清除手写卷面诊断"
                    onClick={() => setHandwritingDiagnosis(null)}
                  >
                    <CloseIcon size="xs" />
                  </IconButton>
                </div>
              </div>
              <Collapsible open={diagnosisOpen}>
                <div className="border-t border-line px-4 py-3.5 text-fine">
                  <MarkdownView text={handwritingDiagnosis} />
                </div>
              </Collapsible>
            </Surface>
          )}

          {/* 历史练习记录 */}
          <Collapsible open={showHistory} unmountOnClose>
            <Surface elevation="raised" padding="sm" className="space-y-2.5 p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-body font-semibold text-ink">本题历史作答与批改记录</h2>
                <span className="text-caption text-ink-3">点击可载入编辑器与历史批改</span>
              </div>
              {submissions.length === 0 ? (
                <p className="py-4 text-center text-fine text-ink-3">暂无保存记录</p>
              ) : (
                <div className="divide-y divide-line">
                  {submissions.map((rec) => (
                    <div
                      key={rec.id}
                      className="flex items-center justify-between gap-2 py-2.5 first:pt-1 last:pb-1"
                    >
                      <button
                        type="button"
                        onClick={() => handleLoadRecord(rec)}
                        className="min-w-0 flex-1 text-left transition-colors hover:text-accent"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-fine">
                          <span className="tnum font-mono font-medium text-ink">
                            {formatDateTime(rec.updatedAt)}
                          </span>
                          <span className="tnum text-ink-3">{rec.wordCount} 词</span>
                          {rec.aiScore !== null && (
                            <Badge tone="brand" className="tnum">
                              估算 {rec.aiScore.toFixed(1)}
                            </Badge>
                          )}
                          {rec.aiFeedback && <Badge tone="ok">含 AI 批改</Badge>}
                        </div>
                        <p className="mt-1 truncate text-fine text-ink-3">{rec.content}</p>
                      </button>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-bad hover:bg-bad-soft"
                        onClick={() => setPendingDeleteRecord(rec)}
                      >
                        删除
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Surface>
          </Collapsible>
        </div>

        {/* 右栏：AI 名师指导 / 范文精析 / 提分词库 */}
        <div className={cn('space-y-3 lg:col-span-6', rightPanelCollapsed && 'hidden')}>
          <Segmented
            aria-label="右栏辅助面板切换"
            fullWidth
            value={rightTab}
            onChange={setRightTab}
            options={[
              { value: 'ai', label: 'AI 名师指导' },
              {
                value: 'reference',
                label: taskType === 'writing' ? '范文与拆解' : '译文与逐句精析'
              },
              { value: 'vocab', label: '提分词库速查' }
            ]}
          />

          {rightTab === 'ai' && (
            <div className="rise-subtle">
              <WtAiCoachPanel
                setDetail={setDetail}
                taskType={taskType}
                userText={draft}
                submissionId={currentSubId}
                loadedGradeFeedback={loadedFeedback}
                loadedGradeScore={loadedScore}
                externalTrigger={aiTrigger}
                onTriggerConsumed={handleAiTriggerConsumed}
                onGradeCompleted={() => {
                  void loadHistory()
                }}
                onOpenSettings={onOpenSettings}
              />
            </div>
          )}

          {rightTab === 'reference' && (
            <div className="rise-subtle">
              <WtReferencePanel key={`${setDetail.id}-${taskType}`} setDetail={setDetail} taskType={taskType} />
            </div>
          )}

          {rightTab === 'vocab' && (
            <div className="rise-subtle">
              <WtVocabGuidePanel
                vocabGuide={vocabGuide}
                compact
                onInsertText={handleInsertVocab}
              />
            </div>
          )}
        </div>
      </div>

      <HandwritingUploadModal
        open={handwritingModalOpen}
        onClose={() => setHandwritingModalOpen(false)}
        taskType={taskType}
        setKey={setKey}
        hasExistingDraft={draft.trim().length > 0}
        onOpenSettings={onOpenSettings}
        onApplyTranscript={(text, mode, diagnosis) => {
          if (mode === 'append' && draft.trim()) {
            setDraft(`${draft.trimEnd()}\n\n${text}`)
          } else {
            setDraft(text)
            if (editorMode === 'guided') {
              setEditorMode('full')
            }
          }
          if (diagnosis) {
            setHandwritingDiagnosis(diagnosis)
          }
          setSyncRevision((v) => v + 1)
          toast.success('已将手写转录内容填入作答区')
        }}
      />

      <Dialog
        open={pendingDiscard !== null}
        onClose={() => setPendingDiscard(null)}
        size="sm"
        title={
          pendingDiscard?.kind === 'back'
            ? '有未保存的作答内容，确认返回套卷库？'
            : pendingDiscard?.kind === 'switchTask'
              ? '有未保存的作答内容，确认切换题型？'
              : '有未保存的作答内容，确认新建空白？'
        }
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPendingDiscard(null)}>
              继续编辑
            </Button>
            <Button variant="danger" size="sm" onClick={executePendingDiscard}>
              {pendingDiscard?.kind === 'back'
                ? '放弃并离开'
                : pendingDiscard?.kind === 'switchTask'
                  ? '放弃并切换'
                  : '清空并新建'}
            </Button>
          </>
        }
      >
        <p className="text-fine leading-relaxed text-ink-2">
          当前编辑区存在尚未保存的修改（{wordCount} 词），继续操作将丢失这些未保存内容。
        </p>
      </Dialog>

      <Dialog
        open={pendingDeleteRecord !== null}
        onClose={() => setPendingDeleteRecord(null)}
        size="sm"
        title="确认删除该条历史作答记录？"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPendingDeleteRecord(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                const target = pendingDeleteRecord
                setPendingDeleteRecord(null)
                if (target) void handleDeleteRecord(target.id)
              }}
            >
              确认删除
            </Button>
          </>
        }
      >
        <p className="text-fine leading-relaxed text-ink-2">
          {pendingDeleteRecord
            ? `将永久删除 ${formatDateTime(pendingDeleteRecord.updatedAt)} 的作答记录（${pendingDeleteRecord.wordCount} 词）及其附带的 AI 批改反馈，删除后不可恢复。`
            : ''}
        </p>
      </Dialog>
    </div>
  )
}
