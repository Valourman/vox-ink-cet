import { useCallback, useEffect, useRef, useState } from 'react'
import type { SectionCode } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import { call, isMissingApiKey } from '../../lib/ipc'
import { subscribeAiRequest } from '../../lib/ai-stream'
import { nextAiRequestId } from '../../lib/ai-request-id'
import AiReasoningBlock from './AiReasoningBlock'
import {
  Badge,
  BookOpenIcon,
  Button,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  IconButton,
  InlineAlert,
  MarkdownView,
  RefreshIcon,
  SparklesIcon,
  Spinner,
  toast
} from '../ui'

interface AiOptionPreviewProps {
  paperId: number
  section: SectionCode
  onClose?: () => void
  onOpenSettings?: () => void
  onOpenVocabScan?: () => void
}

type Status = 'idle' | 'streaming' | 'done' | 'error'

export default function AiOptionPreview({
  paperId,
  section,
  onClose,
  onOpenSettings,
  onOpenVocabScan
}: AiOptionPreviewProps): React.JSX.Element {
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

  const startPreview = useCallback(
    async (forceRefresh = false) => {
      cleanupStream()
      if (activeReqIdRef.current) {
        const prevId = activeReqIdRef.current
        activeReqIdRef.current = null
        void window.api.ai.abort(prevId).catch(swallow('aiOptionPreview.abortPrev'))
      }

      lastForceRefreshRef.current = forceRefresh
      const reqId = nextAiRequestId(`opt_${paperId}_${section}`)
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
          window.api.ai.previewOptions({ paperId, section, requestId: reqId, forceRefresh })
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
        setErrorMsg(err instanceof Error ? err.message : String(err))
      }
    },
    [paperId, section, cleanupStream]
  )

  useEffect(() => {
    mountedRef.current = true
    void startPreview(false)
    return () => {
      mountedRef.current = false
      cleanupStream()
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
      if (activeReqIdRef.current) {
        const reqId = activeReqIdRef.current
        activeReqIdRef.current = null
        void window.api.ai.abort(reqId).catch(swallow('aiOptionPreview.abort'))
      }
    }
  }, [startPreview, cleanupStream])

  const handleAbort = async (): Promise<void> => {
    const reqId = activeReqIdRef.current
    if (!reqId) return
    activeReqIdRef.current = null
    cleanupStream()
    setStatus(contentRef.current.trim() ? 'done' : 'idle')
    await call(() => window.api.ai.abort(reqId)).catch(swallow('aiOptionPreview.abort'))
  }

  const handleCopy = (): void => {
    if (!content.trim()) return
    void navigator.clipboard
      ?.writeText(content)
      .then(() => {
        setCopied(true)
        toast.success('已复制选项速通导读')
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => {
          setCopied(false)
          copyTimerRef.current = null
        }, 2000)
      })
      .catch(swallow('clipboard.writeText'))
  }

  return (
    <div className="rounded-ctl border border-line bg-surface-sunken p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="brand" className="gap-1">
            <SparklesIcon size="xs" />
            Section {section} 选项速通
          </Badge>
          <Badge tone="ok">零剧透 · 仅读选项</Badge>
          {cached && (
            <Badge tone={fallbackModel ? 'warn' : 'neutral'}>
              {fallbackModel ? `沿用 ${fallbackModel} 缓存` : '命中本地缓存'}
            </Badge>
          )}
          {status === 'streaming' && (
            <span className="flex items-center gap-1.5 text-fine font-medium text-accent">
              <Spinner size="sm" />
              选项速通生成中…
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {status === 'streaming' && (
            <Button variant="subtle" size="sm" onClick={() => void handleAbort()}>
              停止
            </Button>
          )}
          {status === 'idle' && (
            <Button
              variant="subtle"
              size="sm"
              leftIcon={<RefreshIcon size="xs" />}
              onClick={() => void startPreview(lastForceRefreshRef.current)}
            >
              重新生成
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
                  {copied ? '已复制' : '复制'}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<RefreshIcon size="xs" />}
                onClick={() => void startPreview(true)}
              >
                重新生成
              </Button>
            </>
          )}
          {onClose && (
            <IconButton label="收起选项速通" size="sm" onClick={onClose}>
              <CloseIcon size="sm" />
            </IconButton>
          )}
        </div>
      </div>

      {status === 'error' && (
        <InlineAlert
          tone="bad"
          action={
            <div className="flex flex-wrap items-center gap-2">
              {isMissingApiKey(errorMsg) && onOpenSettings && (
                <Button variant="danger" size="sm" onClick={onOpenSettings}>
                  去配置 API Key
                </Button>
              )}
              {onOpenVocabScan && (
                <Button
                  variant="subtle"
                  size="sm"
                  leftIcon={<BookOpenIcon size="xs" />}
                  onClick={onOpenVocabScan}
                >
                  改用免费离线生词扫盲卡
                </Button>
              )}
              {!isMissingApiKey(errorMsg) && (
                <Button
                  variant="subtle"
                  size="sm"
                  onClick={() => void startPreview(lastForceRefreshRef.current)}
                >
                  重试
                </Button>
              )}
            </div>
          }
        >
          生成失败：{errorMsg}
        </InlineAlert>
      )}

      <AiReasoningBlock
        reasoning={reasoning}
        isThinking={status === 'streaming' && !content}
        className="mb-3"
      />

      {content ? (
        <MarkdownView text={content} />
      ) : status === 'idle' ? (
        <div className="py-6 text-center text-fine text-ink-3">
          已停止生成，点击右上角「重新生成」可继续获取选项速通。
        </div>
      ) : (
        status === 'streaming' &&
        !reasoning.trim() && (
          <div className="py-6 text-center text-fine text-ink-3">
            正在提炼话题预判、逐题选项中文意译与核心差异词…
          </div>
        )
      )}
    </div>
  )
}
