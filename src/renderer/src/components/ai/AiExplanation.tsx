import { useCallback, useEffect, useRef, useState } from 'react'
import { swallow } from '@shared/swallow'
import { call, isMissingApiKey } from '../../lib/ipc'
import { subscribeAiRequest } from '../../lib/ai-stream'
import { nextAiRequestId } from '../../lib/ai-request-id'
import AiReasoningBlock from './AiReasoningBlock'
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
  toast
} from '../ui'

interface AiExplanationProps {
  questionId: number
  selectedLabel?: string | null
  onOpenSettings?: () => void
}

type Status = 'idle' | 'streaming' | 'done' | 'error'

export default function AiExplanation({
  questionId,
  selectedLabel,
  onOpenSettings
}: AiExplanationProps): React.JSX.Element {
  const [status, setStatus] = useState<Status>('idle')
  const [content, setContent] = useState('')
  const [reasoning, setReasoning] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [cached, setCached] = useState(false)
  const [fallbackModel, setFallbackModel] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const activeReqIdRef = useRef<string | null>(null)
  const unsubStreamRef = useRef<(() => void) | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const lastForceRefreshRef = useRef(false)
  const contentRef = useRef('')

  const cleanupStream = useCallback(() => {
    unsubStreamRef.current?.()
    unsubStreamRef.current = null
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // questionId 或 selectedLabel 变更或卸载时，清理进行中流订阅与定时器并复位组件状态
  useEffect(() => {
    lastForceRefreshRef.current = false
    contentRef.current = ''
    setStatus('idle')
    setContent('')
    setReasoning('')
    setErrorMsg(null)
    setCached(false)
    setFallbackModel(null)
    setCopied(false)

    return () => {
      cleanupStream()
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
      if (activeReqIdRef.current) {
        const reqId = activeReqIdRef.current
        activeReqIdRef.current = null
        void window.api.ai.abort(reqId).catch(swallow('aiExplain.abort'))
      }
    }
  }, [questionId, selectedLabel, cleanupStream])

  const startAnalysis = async (forceRefresh = false): Promise<void> => {
    cleanupStream()
    if (activeReqIdRef.current) {
      const prevId = activeReqIdRef.current
      activeReqIdRef.current = null
      void window.api.ai.abort(prevId).catch(swallow('aiExplain.abortPrev'))
    }

    lastForceRefreshRef.current = forceRefresh
    const reqId = nextAiRequestId(`q_${questionId}`)
    activeReqIdRef.current = reqId
    contentRef.current = ''
    setStatus('streaming')
    setContent('')
    setReasoning('')
    setErrorMsg(null)
    setCached(false)
    setFallbackModel(null)

    unsubStreamRef.current = subscribeAiRequest(reqId, {
      onChunk: (delta) => {
        if (!mountedRef.current || activeReqIdRef.current !== reqId) return
        contentRef.current += delta
        setStatus('streaming')
        setContent(contentRef.current)
      },
      onReasoningChunk: (delta) => {
        if (!mountedRef.current || activeReqIdRef.current !== reqId) return
        setStatus('streaming')
        setReasoning((prev) => prev + delta)
      },
      onDone: (payload) => {
        if (activeReqIdRef.current !== reqId) return
        activeReqIdRef.current = null
        cleanupStream()
        if (!mountedRef.current) return
        if (payload.ok) {
          setStatus('done')
        } else {
          setStatus('error')
          setErrorMsg(payload.error || '生成中断')
        }
      }
    })

    try {
      const res = await call(() =>
        window.api.ai.explainQuestion(questionId, reqId, forceRefresh, selectedLabel)
      )
      if (!mountedRef.current || activeReqIdRef.current !== reqId) return
      if (res.cached && res.cachedContent) {
        activeReqIdRef.current = null
        cleanupStream()
        contentRef.current = res.cachedContent
        setContent(res.cachedContent)
        setStatus('done')
        setCached(true)
        setFallbackModel(res.fallbackModel ?? null)
      }
    } catch (err) {
      if (!mountedRef.current || activeReqIdRef.current !== reqId) return
      activeReqIdRef.current = null
      cleanupStream()
      setStatus('error')
      const msg = err instanceof Error ? err.message : String(err)
      setErrorMsg(msg)
    }
  }

  const handleAbort = async (): Promise<void> => {
    const reqId = activeReqIdRef.current
    if (!reqId) return
    activeReqIdRef.current = null
    cleanupStream()
    setStatus(contentRef.current.trim() ? 'done' : 'idle')
    await call(() => window.api.ai.abort(reqId)).catch(swallow('aiExplain.abort'))
  }

  const handleCopy = (): void => {
    if (!content.trim()) return
    void navigator.clipboard
      ?.writeText(content)
      .then(() => {
        setCopied(true)
        toast.success('已复制 AI 解析')
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => {
          setCopied(false)
          copyTimerRef.current = null
        }, 2000)
      })
      .catch(swallow('clipboard.writeText'))
  }

  if (status === 'idle') {
    return (
      <div className="py-2">
        <Button
          variant="primary"
          size="sm"
          leftIcon={<SparklesIcon size="sm" />}
          onClick={() => void startAnalysis()}
        >
          AI 深度名师解析
        </Button>
      </div>
    )
  }

  return (
    <div className="mt-3 rounded-ctl border border-line bg-surface-sunken p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="brand" className="gap-1">
            <SparklesIcon size="xs" />
            AI 名师解析
          </Badge>
          {cached && (
            <Badge tone={fallbackModel ? 'warn' : 'neutral'}>
              {fallbackModel ? `沿用 ${fallbackModel} 缓存` : '命中本地缓存'}
            </Badge>
          )}
          {status === 'streaming' && (
            <span className="flex items-center gap-1.5 text-fine text-accent">
              <Spinner size="sm" />
              思考生成中…
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {status === 'streaming' && (
            <Button variant="subtle" size="sm" onClick={() => void handleAbort()}>
              停止生成
            </Button>
          )}

          {status === 'done' && (
            <>
              {content.trim() && (
                <Button
                  variant="ghost"
                  size="sm"
                  leftIcon={copied ? <CheckIcon size="xs" /> : <CopyIcon size="xs" />}
                  onClick={handleCopy}
                >
                  {copied ? '已复制' : '复制解析'}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<RefreshIcon size="xs" />}
                onClick={() => void startAnalysis(true)}
              >
                重新解析
              </Button>
            </>
          )}
        </div>
      </div>

      {status === 'error' && (
        <InlineAlert
          tone="bad"
          action={
            isMissingApiKey(errorMsg) && onOpenSettings ? (
              <Button variant="danger" size="sm" onClick={onOpenSettings}>
                去配置 API Key
              </Button>
            ) : !isMissingApiKey(errorMsg) ? (
              <Button
                variant="subtle"
                size="sm"
                onClick={() => void startAnalysis(lastForceRefreshRef.current)}
              >
                重试
              </Button>
            ) : undefined
          }
        >
          解析失败：{errorMsg}
        </InlineAlert>
      )}

      <AiReasoningBlock
        reasoning={reasoning}
        isThinking={status === 'streaming' && !content}
        className={content ? 'mb-3' : undefined}
      />

      {content && <MarkdownView text={content} />}
    </div>
  )
}
