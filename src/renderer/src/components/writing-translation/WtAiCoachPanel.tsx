import { useCallback, useEffect, useRef, useState } from 'react'
import type { WtAiCoachMode, WtChatTurn, WtSetDetail, WtTaskType } from '@shared/types/domain'
import { extractScoreFromGradingText, stripGradingMetaBlock } from '@shared/grading-meta-strip'
import { swallow } from '@shared/swallow'
import { call, isMissingApiKey } from '../../lib/ipc'
import { subscribeAiRequest } from '../../lib/ai-stream'
import { nextAiRequestId } from '../../lib/ai-request-id'
import { isImeComposing } from '../../lib/shortcuts'
import { cn } from '../../lib/cn'
import AiReasoningBlock from '../ai/AiReasoningBlock'
import {
  Badge,
  Button,
  CheckIcon,
  CopyIcon,
  InlineAlert,
  MarkdownView,
  RefreshIcon,
  SparklesIcon,
  Spinner,
  Surface,
  Textarea,
  toast
} from '../ui'

export interface WtExternalAiTrigger {
  seq: number
  mode: WtAiCoachMode
  submissionId?: number
  question?: string
}

interface WtAiCoachPanelProps {
  setDetail: WtSetDetail
  taskType: WtTaskType
  userText: string
  submissionId?: number
  loadedGradeFeedback?: string | null
  loadedGradeScore?: number | null
  externalTrigger?: WtExternalAiTrigger | null
  onTriggerConsumed?: () => void
  onGradeCompleted?: () => void
  onOpenSettings?: () => void
}

type StreamStatus = 'idle' | 'streaming' | 'done' | 'error'

const WRITING_CHIPS = [
  '如何紧扣给定首句展开第1段？',
  '帮我构思一个地道且好写的个人事例',
  '我写的第二段有没有跑题或中式表达？'
]

const TRANSLATION_CHIPS = [
  '这句的主语该选什么，如何避免流水句？',
  '有哪些文化/专业词汇容易翻错？',
  '全文时态应该怎么切换才地道？'
]

export default function WtAiCoachPanel({
  setDetail,
  taskType,
  userText,
  submissionId,
  loadedGradeFeedback,
  loadedGradeScore,
  externalTrigger,
  onTriggerConsumed,
  onGradeCompleted,
  onOpenSettings
}: WtAiCoachPanelProps): React.JSX.Element {
  const [activeMode, setActiveMode] = useState<Exclude<WtAiCoachMode, 'chat'>>('outline')
  const [status, setStatus] = useState<StreamStatus>('idle')
  const [content, setContent] = useState('')
  const [reasoning, setReasoning] = useState('')
  const [cached, setCached] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [isHistoryPreview, setIsHistoryPreview] = useState(false)

  // 自由追问对话状态
  const [chatHistory, setChatHistory] = useState<WtChatTurn[]>([])
  const [chatTurnReasonings, setChatTurnReasonings] = useState<Record<number, string>>({})
  const [chatInput, setChatInput] = useState('')
  const [chatStatus, setChatStatus] = useState<StreamStatus>('idle')
  const [chatStreamingReply, setChatStreamingReply] = useState('')
  const [chatReasoning, setChatReasoning] = useState('')
  const [chatError, setChatError] = useState<string | null>(null)

  const activeCoachReqRef = useRef<string | null>(null)
  const activeChatReqRef = useRef<string | null>(null)
  const unsubCoachRef = useRef<(() => void) | null>(null)
  const unsubChatRef = useRef<(() => void) | null>(null)
  const contentRef = useRef('')
  const chatHistoryRef = useRef<WtChatTurn[]>([])
  const chatReplyRef = useRef('')
  const chatReasoningRef = useRef('')
  const chatInputRef = useRef('')
  chatInputRef.current = chatInput
  const chatStatusRef = useRef<StreamStatus>('idle')
  chatStatusRef.current = chatStatus
  const mountedRef = useRef(true)
  const copyTimerRef = useRef<number | null>(null)
  const activeModeRef = useRef<Exclude<WtAiCoachMode, 'chat'>>('outline')
  const chatScrollRef = useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = useRef(true)
  const onGradeCompletedRef = useRef(onGradeCompleted)
  onGradeCompletedRef.current = onGradeCompleted
  const onTriggerConsumedRef = useRef(onTriggerConsumed)
  onTriggerConsumedRef.current = onTriggerConsumed

  const cleanupCoachStream = useCallback(() => {
    unsubCoachRef.current?.()
    unsubCoachRef.current = null
  }, [])

  const cleanupChatStream = useCallback(() => {
    unsubChatRef.current?.()
    unsubChatRef.current = null
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      cleanupCoachStream()
      cleanupChatStream()
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
      if (activeCoachReqRef.current) {
        const id = activeCoachReqRef.current
        activeCoachReqRef.current = null
        void window.api.ai.abort(id).catch(swallow('wtAiCoach.abortCoach'))
      }
      if (activeChatReqRef.current) {
        const id = activeChatReqRef.current
        activeChatReqRef.current = null
        void window.api.ai.abort(id).catch(swallow('wtAiCoach.abortChat'))
      }
    }
  }, [cleanupCoachStream, cleanupChatStream])

  // 切换套卷或题型时复位并退订
  useEffect(() => {
    cleanupCoachStream()
    cleanupChatStream()
    if (activeCoachReqRef.current) {
      const id = activeCoachReqRef.current
      activeCoachReqRef.current = null
      void window.api.ai.abort(id).catch(swallow('wtAiCoach.abortCoach'))
    }
    if (activeChatReqRef.current) {
      const id = activeChatReqRef.current
      activeChatReqRef.current = null
      void window.api.ai.abort(id).catch(swallow('wtAiCoach.abortChat'))
    }
    setActiveMode('outline')
    activeModeRef.current = 'outline'
    contentRef.current = ''
    setStatus('idle')
    setContent('')
    setReasoning('')
    setCached(false)
    setErrorMsg(null)
    setIsHistoryPreview(false)
    chatHistoryRef.current = []
    chatReplyRef.current = ''
    chatReasoningRef.current = ''
    setChatHistory([])
    setChatTurnReasonings({})
    setChatStreamingReply('')
    setChatReasoning('')
    setChatStatus('idle')
    setChatError(null)
  }, [setDetail.id, taskType, cleanupCoachStream, cleanupChatStream])

  // 当用户点击历史记录中的某条已批改作答时，先中止进行中的流再回显历史批改，杜绝串台
  useEffect(() => {
    if (loadedGradeFeedback) {
      cleanupCoachStream()
      if (activeCoachReqRef.current) {
        const id = activeCoachReqRef.current
        activeCoachReqRef.current = null
        void window.api.ai.abort(id).catch(swallow('wtAiCoach.abortCoach'))
      }
      setActiveMode('grade')
      activeModeRef.current = 'grade'
      contentRef.current = loadedGradeFeedback
      setStatus('done')
      setContent(loadedGradeFeedback)
      setReasoning('')
      setCached(false)
      setErrorMsg(null)
      setIsHistoryPreview(true)
    }
  }, [loadedGradeFeedback, cleanupCoachStream])

  const runCoachMode = useCallback(
    async (
      mode: Exclude<WtAiCoachMode, 'chat'>,
      options?: { forceRefresh?: boolean; overrideSubmissionId?: number }
    ) => {
      cleanupCoachStream()
      if (activeCoachReqRef.current) {
        const prev = activeCoachReqRef.current
        activeCoachReqRef.current = null
        void window.api.ai.abort(prev).catch(swallow('wtAiCoach.abortCoachPrev'))
      }

      const reqId = nextAiRequestId(`wt_${setDetail.id}_${taskType}_${mode}`)
      activeCoachReqRef.current = reqId
      activeModeRef.current = mode
      contentRef.current = ''
      setActiveMode(mode)
      setStatus('streaming')
      setContent('')
      setReasoning('')
      setCached(false)
      setErrorMsg(null)
      setIsHistoryPreview(false)

      unsubCoachRef.current = subscribeAiRequest(reqId, {
        onChunk: (delta) => {
          if (!mountedRef.current || activeCoachReqRef.current !== reqId) return
          contentRef.current += delta
          setStatus('streaming')
          setContent(contentRef.current)
        },
        onReasoningChunk: (delta) => {
          if (!mountedRef.current || activeCoachReqRef.current !== reqId) return
          setStatus('streaming')
          setReasoning((prev) => prev + delta)
        },
        onDone: (payload) => {
          if (activeCoachReqRef.current !== reqId) return
          activeCoachReqRef.current = null
          cleanupCoachStream()
          if (!mountedRef.current) return
          if (payload.ok) {
            setStatus('done')
            if (activeModeRef.current === 'grade') {
              onGradeCompletedRef.current?.()
            }
          } else {
            setStatus('error')
            setErrorMsg(payload.error || '生成中断')
          }
        }
      })

      try {
        const res = await call(() =>
          window.api.writingTranslation.aiCoach({
            setKey: setDetail.id,
            taskType,
            mode,
            userText,
            submissionId: options?.overrideSubmissionId ?? submissionId,
            requestId: reqId,
            forceRefresh: options?.forceRefresh
          })
        )
        if (!mountedRef.current || activeCoachReqRef.current !== reqId) return
        if (res.cached && res.cachedContent) {
          activeCoachReqRef.current = null
          cleanupCoachStream()
          contentRef.current = res.cachedContent
          setContent(res.cachedContent)
          setStatus('done')
          setCached(true)
        }
      } catch (err) {
        if (!mountedRef.current || activeCoachReqRef.current !== reqId) return
        activeCoachReqRef.current = null
        cleanupCoachStream()
        setStatus('error')
        setErrorMsg(err instanceof Error ? err.message : String(err))
      }
    },
    [setDetail.id, taskType, userText, submissionId, cleanupCoachStream]
  )

  const sendChatQuestion = useCallback(
    async (rawQuestion?: string): Promise<void> => {
      const q = (rawQuestion ?? chatInputRef.current).trim()
      if (!q || chatStatusRef.current === 'streaming') return

      cleanupChatStream()
      if (activeChatReqRef.current) {
        const prev = activeChatReqRef.current
        activeChatReqRef.current = null
        void window.api.ai.abort(prev).catch(swallow('wtAiCoach.abortChatPrev'))
      }

      const prevHistory = chatHistoryRef.current
      const truncatedHistory = prevHistory
        .slice(-8)
        .map((t) => ({ ...t, content: t.content.slice(0, 7500) }))
      const nextHistory = [...prevHistory, { role: 'user' as const, content: q }]
      chatHistoryRef.current = nextHistory
      chatReplyRef.current = ''
      chatReasoningRef.current = ''
      setChatHistory(nextHistory)
      if (!rawQuestion) setChatInput('')
      setChatStreamingReply('')
      setChatReasoning('')
      setChatError(null)
      setChatStatus('streaming')

      const rollbackUserTurn = (): void => {
        const current = chatHistoryRef.current
        if (
          current.length === nextHistory.length &&
          current[current.length - 1]?.role === 'user' &&
          current[current.length - 1]?.content === q
        ) {
          chatHistoryRef.current = prevHistory
          setChatHistory(prevHistory)
        }
      }

      const reqId = nextAiRequestId(`wt_chat_${setDetail.id}_${taskType}`)
      activeChatReqRef.current = reqId
      stickToBottomRef.current = true

      unsubChatRef.current = subscribeAiRequest(reqId, {
        onChunk: (delta) => {
          if (!mountedRef.current || activeChatReqRef.current !== reqId) return
          chatReplyRef.current += delta
          setChatStatus('streaming')
          setChatStreamingReply(chatReplyRef.current)
        },
        onReasoningChunk: (delta) => {
          if (!mountedRef.current || activeChatReqRef.current !== reqId) return
          chatReasoningRef.current += delta
          setChatStatus('streaming')
          setChatReasoning(chatReasoningRef.current)
        },
        onDone: (payload) => {
          if (activeChatReqRef.current !== reqId) return
          activeChatReqRef.current = null
          cleanupChatStream()
          if (!mountedRef.current) return
          if (payload.ok) {
            setChatStatus('done')
            const finalReply = chatReplyRef.current
            const finalReasoning = chatReasoningRef.current
            if (finalReply.trim()) {
              const assistantIdx = chatHistoryRef.current.length
              const updatedHistory = [
                ...chatHistoryRef.current,
                { role: 'assistant' as const, content: finalReply }
              ]
              chatHistoryRef.current = updatedHistory
              setChatHistory(updatedHistory)
              if (finalReasoning.trim()) {
                setChatTurnReasonings((prev) => ({ ...prev, [assistantIdx]: finalReasoning }))
              }
            }
            chatReplyRef.current = ''
            chatReasoningRef.current = ''
            setChatStreamingReply('')
            setChatReasoning('')
          } else {
            rollbackUserTurn()
            chatReplyRef.current = ''
            chatReasoningRef.current = ''
            setChatStreamingReply('')
            setChatReasoning('')
            setChatStatus('error')
            setChatError(payload.error || '追问生成中断')
          }
        }
      })

      try {
        await call(() =>
          window.api.writingTranslation.aiCoach({
            setKey: setDetail.id,
            taskType,
            mode: 'chat',
            userText,
            question: q,
            history: truncatedHistory,
            requestId: reqId
          })
        )
      } catch (err) {
        if (!mountedRef.current || activeChatReqRef.current !== reqId) return
        activeChatReqRef.current = null
        cleanupChatStream()
        rollbackUserTurn()
        setChatStatus('error')
        setChatError(err instanceof Error ? err.message : String(err))
      }
    },
    [setDetail.id, taskType, userText, cleanupChatStream]
  )

  const lastTriggerSeqRef = useRef<number>(0)
  useEffect(() => {
    if (!externalTrigger || externalTrigger.seq === lastTriggerSeqRef.current) return
    lastTriggerSeqRef.current = externalTrigger.seq
    onTriggerConsumedRef.current?.()
    if (externalTrigger.mode === 'chat') {
      if (externalTrigger.question?.trim()) {
        void sendChatQuestion(externalTrigger.question.trim())
      }
      return
    }
    void runCoachMode(externalTrigger.mode, {
      overrideSubmissionId: externalTrigger.submissionId
    })
  }, [externalTrigger, runCoachMode, sendChatQuestion])

  const handleAbortCoach = async (): Promise<void> => {
    const id = activeCoachReqRef.current
    if (!id) return
    activeCoachReqRef.current = null
    cleanupCoachStream()
    setStatus(contentRef.current.trim() ? 'done' : 'idle')
    await call(() => window.api.ai.abort(id)).catch(swallow('wtAiCoach.abortCoach'))
  }

  const displayContent = stripGradingMetaBlock(content, { streaming: status === 'streaming' })

  const handleCopy = (): void => {
    const cleanText = stripGradingMetaBlock(content, { streaming: false })
    if (!cleanText.trim()) return
    void navigator.clipboard
      ?.writeText(cleanText)
      .then(() => {
        setCopied(true)
        toast.success('已复制 AI 指导内容')
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => {
          setCopied(false)
          copyTimerRef.current = null
        }, 1600)
      })
      .catch(swallow('clipboard.writeText'))
  }

  const handleAbortChat = async (): Promise<void> => {
    const id = activeChatReqRef.current
    if (!id) return
    activeChatReqRef.current = null
    cleanupChatStream()
    setChatStatus('done')
    const partialReply = chatReplyRef.current
    const partialReasoning = chatReasoningRef.current
    if (partialReply.trim()) {
      const assistantIdx = chatHistoryRef.current.length
      const updatedHistory = [
        ...chatHistoryRef.current,
        { role: 'assistant' as const, content: partialReply }
      ]
      chatHistoryRef.current = updatedHistory
      setChatHistory(updatedHistory)
      if (partialReasoning.trim()) {
        setChatTurnReasonings((prev) => ({ ...prev, [assistantIdx]: partialReasoning }))
      }
    }
    chatReplyRef.current = ''
    chatReasoningRef.current = ''
    setChatStreamingReply('')
    setChatReasoning('')
    await call(() => window.api.ai.abort(id)).catch(swallow('wtAiCoach.abortChat'))
  }

  useEffect(() => {
    const el = chatScrollRef.current
    if (!el || !stickToBottomRef.current) return
    el.scrollTop = el.scrollHeight
  }, [chatHistory.length, chatStreamingReply, chatReasoning, chatStatus])

  const handleChatScroll = (): void => {
    const el = chatScrollRef.current
    if (!el) return
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    stickToBottomRef.current = distanceToBottom <= 48
  }

  const parsedScore =
    activeMode === 'grade'
      ? (isHistoryPreview
          ? loadedGradeScore ?? extractScoreFromGradingText(content)
          : extractScoreFromGradingText(content))
      : null

  const examLevelLabel =
    setDetail.level === 'CET4' || setDetail.id.startsWith('cet4-')
      ? '四级'
      : setDetail.level === 'CET6' || setDetail.id.startsWith('cet6-')
        ? '六级'
        : '四六级'

  const modeTabs: { id: Exclude<WtAiCoachMode, 'chat'>; label: string; hint: string }[] = [
    {
      id: 'outline',
      label: taskType === 'writing' ? '审题与提纲' : '破题三步指导',
      hint: '下笔前理清思路与高频词块'
    },
    {
      id: 'grade',
      label: 'AI 精批打分',
      hint: '逐句红笔纠错并估算 106.5 分制得分'
    },
    {
      id: 'polish',
      label: '表达润色升格',
      hint: '词汇替换与高分长难句重构'
    }
  ]

  const isDraftEmpty = !userText.trim()
  const chips = taskType === 'writing' ? WRITING_CHIPS : TRANSLATION_CHIPS

  return (
    <div className="space-y-4">
      {/* 顶部模式栏 */}
      <Surface elevation="raised" padding="sm" className="space-y-3 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {modeTabs.map((m) => {
              const selected = activeMode === m.id && status !== 'idle'
              const isDisabled = isDraftEmpty && (m.id === 'grade' || m.id === 'polish')
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={isDisabled}
                  title={isDisabled ? '请先在左侧输入或导入作答草稿后再使用此功能' : m.hint}
                  aria-pressed={selected}
                  onClick={() => void runCoachMode(m.id)}
                  className={cn(
                    'min-h-8 rounded-ctl border px-3 py-1 text-fine font-medium transition-colors',
                    isDisabled
                      ? 'cursor-not-allowed border-line bg-surface-sunken text-ink-4 opacity-45'
                      : selected
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-line bg-surface-sunken text-ink-2 hover:border-accent/50 hover:bg-surface hover:text-ink'
                  )}
                >
                  {m.label}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-1.5">
            {status === 'streaming' && (
              <Button size="sm" variant="subtle" onClick={() => void handleAbortCoach()}>
                停止生成
              </Button>
            )}
            {status === 'done' && displayContent.trim() && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  leftIcon={copied ? <CheckIcon size="xs" /> : <CopyIcon size="xs" />}
                  onClick={handleCopy}
                >
                  {copied ? '已复制' : '复制'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  leftIcon={<RefreshIcon size="xs" />}
                  onClick={() => void runCoachMode(activeMode, { forceRefresh: true })}
                >
                  重新生成
                </Button>
              </>
            )}
          </div>
        </div>

        {/* 状态与估算分条 */}
        {status !== 'idle' && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5 text-fine">
            <Badge tone="brand" className="gap-1">
              <SparklesIcon size="xs" />
              AI
            </Badge>
            <span className="font-medium text-ink">
              {modeTabs.find((m) => m.id === activeMode)?.label}
            </span>
            {cached && <Badge tone="neutral">命中本地缓存</Badge>}
            {isHistoryPreview && <Badge tone="neutral">历史批改记录</Badge>}
            {status === 'streaming' && (
              <span className="flex items-center gap-1.5 text-accent">
                <Spinner size="sm" />
                正在思考生成…
              </span>
            )}
            {parsedScore !== null && (
              <Badge tone="brand" className="tnum ml-auto">
                AI 估算分：{parsedScore.toFixed(1)} / 106.5（仅供参考）
              </Badge>
            )}
          </div>
        )}

        {status === 'idle' && (
          <div className="rounded-ctl border border-line bg-surface-sunken p-3 text-fine leading-relaxed text-ink-3">
            点击上方按钮获取 AI {examLevelLabel}名师实时指导：
            <strong className="text-ink-2">
              {taskType === 'writing' ? '「审题与提纲」' : '「破题三步指导」'}
            </strong>
            适合开写前理顺思路；写完草稿后可点
            <strong className="text-ink-2">「AI 精批打分」</strong>
            获取逐句纠错与估算分，或点
            <strong className="text-ink-2">「表达润色升格」</strong>
            冲击高分句式。
          </div>
        )}

        {status === 'error' && (
          <InlineAlert
            tone="bad"
            action={
              isMissingApiKey(errorMsg) && onOpenSettings ? (
                <Button size="sm" variant="danger" onClick={onOpenSettings}>
                  去配置 API Key
                </Button>
              ) : !isMissingApiKey(errorMsg) ? (
                <Button size="sm" variant="subtle" onClick={() => void runCoachMode(activeMode)}>
                  重试
                </Button>
              ) : undefined
            }
          >
            指导生成失败：{errorMsg}
          </InlineAlert>
        )}

        <AiReasoningBlock
          reasoning={reasoning}
          isThinking={status === 'streaming' && !displayContent}
        />

        {displayContent && (
          <div className="pt-1">
            <MarkdownView text={displayContent} className="max-w-none" />
          </div>
        )}
      </Surface>

      {/* 自由追问交互区 */}
      <Surface elevation="raised" padding="sm" className="space-y-3 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-body font-semibold text-ink">向 AI 导师追问</span>
            <span className="text-caption text-ink-3">结合当前题面与你的草稿实时解答</span>
          </div>
          {chatHistory.length > 0 && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                cleanupChatStream()
                if (activeChatReqRef.current) {
                  const id = activeChatReqRef.current
                  activeChatReqRef.current = null
                  void window.api.ai.abort(id).catch(swallow('wtAiCoach.abortChat'))
                }
                chatHistoryRef.current = []
                chatReplyRef.current = ''
                chatReasoningRef.current = ''
                setChatHistory([])
                setChatTurnReasonings({})
                setChatStreamingReply('')
                setChatReasoning('')
                setChatError(null)
                setChatStatus('idle')
              }}
            >
              清空对话
            </Button>
          )}
        </div>

        {/* 快捷追问芯片 */}
        <div className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={chatStatus === 'streaming'}
              onClick={() => void sendChatQuestion(chip)}
              className="min-h-7 rounded-pill border border-line bg-surface-sunken px-3 py-1 text-caption text-ink-2 transition-colors hover:border-accent/45 hover:bg-accent-soft hover:text-accent disabled:opacity-50"
            >
              {chip}
            </button>
          ))}
        </div>

        {(chatHistory.length > 0 ||
          chatStatus === 'streaming' ||
          chatStreamingReply ||
          chatReasoning.trim()) && (
          <div
            ref={chatScrollRef}
            onScroll={handleChatScroll}
            className="max-h-80 space-y-2.5 overflow-y-auto rounded-ctl border border-line bg-surface-sunken p-3"
          >
            {chatHistory.map((turn, idx) => (
              <div
                key={idx}
                className={cn(
                  'rounded-ctl border px-3 py-2 text-fine',
                  turn.role === 'user'
                    ? 'ml-6 border-accent/30 bg-accent-soft text-ink'
                    : 'mr-2 border-line bg-surface text-ink-2'
                )}
              >
                <p className="mb-1 text-micro font-semibold text-ink-3">
                  {turn.role === 'user' ? '我的提问' : 'AI 名师'}
                </p>
                {turn.role === 'user' ? (
                  <p className="selectable whitespace-pre-wrap">{turn.content}</p>
                ) : (
                  <>
                    {chatTurnReasonings[idx] && (
                      <AiReasoningBlock
                        reasoning={chatTurnReasonings[idx]}
                        isThinking={false}
                        className="mb-2"
                      />
                    )}
                    <MarkdownView text={turn.content} className="max-w-none text-fine" />
                  </>
                )}
              </div>
            ))}

            {(chatStatus === 'streaming' || chatStreamingReply || chatReasoning.trim()) && (
              <div className="mr-2 rounded-ctl border border-line bg-surface px-3 py-2 text-fine">
                {chatStatus === 'streaming' && (
                  <p className="mb-1 flex items-center gap-1.5 text-micro font-semibold text-accent">
                    <Spinner size="sm" />
                    AI 名师回复中…
                  </p>
                )}
                <AiReasoningBlock
                  reasoning={chatReasoning}
                  isThinking={chatStatus === 'streaming' && !chatStreamingReply}
                  className={chatStreamingReply ? 'mb-2' : undefined}
                />
                {chatStreamingReply && (
                  <MarkdownView text={chatStreamingReply} className="max-w-none text-fine" />
                )}
              </div>
            )}
          </div>
        )}

        {chatError && (
          <InlineAlert
            tone="bad"
            action={
              isMissingApiKey(chatError) && onOpenSettings ? (
                <Button size="sm" variant="danger" onClick={onOpenSettings}>
                  去配置
                </Button>
              ) : undefined
            }
          >
            追问失败：{chatError}
          </InlineAlert>
        )}

        <div className="flex items-end gap-2">
          <Textarea
            aria-label="向 AI 导师追问输入框"
            containerClassName="min-w-0 flex-1"
            rows={2}
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !isImeComposing(e.nativeEvent)) {
                e.preventDefault()
                void sendChatQuestion()
              }
            }}
            placeholder="输入你的疑问（Enter 发送，Shift+Enter 换行）…"
            className="resize-none text-fine"
          />
          {chatStatus === 'streaming' ? (
            <Button size="sm" variant="subtle" onClick={() => void handleAbortChat()}>
              停止
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              disabled={!chatInput.trim()}
              onClick={() => void sendChatQuestion()}
            >
              提问
            </Button>
          )}
        </div>
      </Surface>
    </div>
  )
}
