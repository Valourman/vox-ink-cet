import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { VocabLevel, VocabLookupResult } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import { call, IpcError } from '../../lib/ipc'
import { isImeComposing } from '../../lib/shortcuts'
import { SentencePronounceButton, USPronounceButton } from './PronounceControls'

const LEVEL_LABELS: Record<VocabLevel, { text: string; tone: 'neutral' | 'brand' | 'warn' | 'ok' }> = {
  basic: { text: '基础', tone: 'neutral' },
  cet4: { text: 'CET-4', tone: 'ok' },
  cet6: { text: 'CET-6', tone: 'brand' },
  advanced: { text: '进阶', tone: 'warn' },
  phrase: { text: '短语', tone: 'brand' }
}
import {
  Badge,
  Button,
  CloseIcon,
  IconButton,
  Input,
  SparklesIcon,
  Spinner,
  toast
} from '../ui'

export interface AnchorRect {
  left: number
  top: number
  width: number
  height: number
}

interface WordLookupPopoverProps {
  word: string
  anchorRect?: AnchorRect
  x?: number
  y?: number
  onClose: () => void
  sourceType?: string | null
  sourceQuestionId?: number | null
  sourceContext?: string | null
  sourceContextZh?: string | null
}

function supportsPositionArea(): boolean {
  if (typeof window === 'undefined') return false
  return Boolean(window.CSS?.supports?.('position-area: block-end'))
}

export default function WordLookupPopover({
  word,
  anchorRect,
  x = 0,
  y = 0,
  onClose,
  sourceType,
  sourceQuestionId,
  sourceContext,
  sourceContextZh
}: WordLookupPopoverProps): React.JSX.Element {
  const rawId = useId()
  const anchorName = `--word-lookup-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const originRef = useRef<HTMLSpanElement | null>(null)
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const mountedRef = useRef(true)
  const currentWordRef = useRef(word)
  currentWordRef.current = word
  const addSeqRef = useRef(0)
  const aiReqIdRef = useRef<string | null>(null)

  const abortPendingAi = useCallback(() => {
    const reqId = aiReqIdRef.current
    if (!reqId) return
    aiReqIdRef.current = null
    void window.api.ai.abort(reqId).catch(swallow('wordLookup.abortAi'))
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      addSeqRef.current += 1
      abortPendingAi()
    }
  }, [abortPendingAi])

  const [loading, setLoading] = useState(true)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [lookupRetryNonce, setLookupRetryNonce] = useState(0)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [result, setResult] = useState<VocabLookupResult | null>(null)
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState(false)
  const [customDef, setCustomDef] = useState('')
  const [fixedOffset, setFixedOffset] = useState<{ left: number; top: number }>({ left: 0, top: 0 })

  const rect: AnchorRect = anchorRect ?? {
    left: x,
    top: y,
    width: 1,
    height: 1
  }

  // 若祖先容器（如动画/合成层）劫持了 position: fixed 包含块，校准至真实视口坐标
  useLayoutEffect(() => {
    const origin = originRef.current
    const anchor = anchorRef.current
    if (!origin) return
    const originRect = origin.getBoundingClientRect()
    const offsetLeft = Math.round(originRect.left * 100) / 100
    const offsetTop = Math.round(originRect.top * 100) / 100
    if (anchor) {
      anchor.style.left = `${rect.left - offsetLeft}px`
      anchor.style.top = `${rect.top - offsetTop}px`
    }
    setFixedOffset((prev) =>
      prev.left === offsetLeft && prev.top === offsetTop ? prev : { left: offsetLeft, top: offsetTop }
    )
  }, [rect.left, rect.top])

  useEffect(() => {
    const el = popoverRef.current as
      | (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void })
      | null
    if (!el) return

    const handleToggle = (event: Event): void => {
      const toggleEv = event as Event & { newState?: string }
      if (toggleEv.newState === 'closed') {
        onCloseRef.current()
      }
    }

    el.addEventListener('toggle', handleToggle)
    // 延迟至同手势尾随 click 派发后的宏任务再打开，避免 popover="auto" 被立即 Light-Dismiss
    const openTimer = window.setTimeout(() => {
      try {
        if (el.isConnected && !el.matches(':popover-open')) {
          el.showPopover?.()
        }
      } catch {
        // 降级：若浏览器不支持 showPopover，保持挂载渲染
      }
    }, 20)

    return () => {
      window.clearTimeout(openTimer)
      el.removeEventListener('toggle', handleToggle)
      try {
        if (el.matches(':popover-open')) {
          el.hidePopover?.()
        }
      } catch {
        // 忽略卸载时已关闭异常
      }
    }
  }, [word, rect.left, rect.top])

  const runAiLookup = useCallback(
    async (targetWord: string, forceRefresh = false): Promise<void> => {
      abortPendingAi()
      const reqId = `pop_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      aiReqIdRef.current = reqId
      setAiLoading(true)
      setAiError(null)
      try {
        const res = await call(() =>
          window.api.vocab.lookupAi({
            word: targetWord,
            context: sourceContext ?? null,
            requestId: reqId,
            forceRefresh
          })
        )
        if (!mountedRef.current || currentWordRef.current !== targetWord || aiReqIdRef.current !== reqId) {
          return
        }
        setResult(res)
        setCustomDef(res.definition || '')
      } catch (err) {
        if (!mountedRef.current || currentWordRef.current !== targetWord || aiReqIdRef.current !== reqId) {
          return
        }
        if (err instanceof IpcError && err.code === 'ABORTED') return
        setAiError(err instanceof Error ? err.message : String(err))
      } finally {
        if (aiReqIdRef.current === reqId) {
          aiReqIdRef.current = null
        }
        if (mountedRef.current && currentWordRef.current === targetWord) {
          setAiLoading(false)
        }
      }
    },
    [abortPendingAi, sourceContext]
  )

  useEffect(() => {
    let active = true
    addSeqRef.current += 1
    abortPendingAi()
    setLoading(true)
    setLookupError(null)
    setResult(null)
    setAiLoading(false)
    setAiError(null)
    setAdding(false)
    setAdded(false)
    call(() =>
      window.api.vocab.lookup({
        word,
        ...(sourceType ? { sourceType } : {}),
        ...(sourceQuestionId != null ? { sourceId: sourceQuestionId } : {}),
        ...(sourceContext ? { contextEn: sourceContext } : {}),
        ...(sourceContextZh ? { contextZh: sourceContextZh } : {})
      })
    )
      .then((res) => {
        if (!active) return
        setResult(res)
        setCustomDef(res.definition || '')
        if (!res.found && res.aiAvailable) {
          void runAiLookup(word, false)
        }
      })
      .catch((err) => {
        if (!active) return
        setLookupError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
      abortPendingAi()
    }
  }, [word, sourceType, sourceQuestionId, sourceContext, sourceContextZh, lookupRetryNonce, abortPendingAi, runAiLookup])

  const requestClose = useCallback(() => {
    const el = popoverRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null
    try {
      if (el?.matches(':popover-open')) {
        el.hidePopover?.()
        return
      }
    } catch {
      // ignore
    }
    onCloseRef.current()
  }, [])

  const handleAddToVocab = async (): Promise<void> => {
    const targetWord = result?.found ? result.word : word
    if (!targetWord) return
    const reqWord = word
    const reqSeq = ++addSeqRef.current
    setAdding(true)
    try {
      const effectiveContext = sourceContext?.trim() || result?.exampleEn?.trim() || null
      const effectiveContextZh = sourceContext?.trim()
        ? (sourceContextZh?.trim() || null)
        : (result?.exampleZh?.trim() || null)
      await call(() =>
        window.api.vocab.add({
          word: targetWord,
          definition: customDef || result?.definition || '暂无释义',
          phonetic: result?.phonetic,
          sourceQuestionId,
          sourceContext: effectiveContext,
          sourceContextZh: effectiveContextZh
        })
      )
      if (!mountedRef.current || currentWordRef.current !== reqWord || addSeqRef.current !== reqSeq) {
        return
      }
      setAdded(true)
      toast.success(
        result?.personal ? `已更新 "${targetWord}" 的生词释义` : `已将 "${targetWord}" 加入生词本`
      )
    } catch (err) {
      if (!mountedRef.current || currentWordRef.current !== reqWord || addSeqRef.current !== reqSeq) {
        return
      }
      toast.error(`加入生词本失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      if (mountedRef.current && currentWordRef.current === reqWord && addSeqRef.current === reqSeq) {
        setAdding(false)
      }
    }
  }

  const useNativeAnchor = supportsPositionArea()
  const fallbackStyle: CSSProperties = useNativeAnchor
    ? { ['positionAnchor' as string]: anchorName }
    : {
        position: 'fixed',
        inset: 'auto',
        margin: 0,
        top: Math.max(12, Math.min(rect.top + rect.height + 8, window.innerHeight - 280)) - fixedOffset.top,
        left: Math.max(16, Math.min(rect.left + rect.width / 2 - 160, window.innerWidth - 336)) - fixedOffset.left
      }

  return (
    <>
      <span
        ref={originRef}
        aria-hidden="true"
        className="pointer-events-none fixed top-0 left-0 h-0 w-0"
      />
      <span
        ref={anchorRef}
        aria-hidden="true"
        className="pointer-events-none fixed"
        style={{
          left: rect.left - fixedOffset.left,
          top: rect.top - fixedOffset.top,
          width: Math.max(rect.width, 1),
          height: Math.max(rect.height, 1),
          ['anchorName' as string]: anchorName
        }}
      />

      <div
        ref={popoverRef}
        popover="auto"
        data-placement="bottom-start"
        role="region"
        aria-label={`词汇释义：${word}`}
        style={fallbackStyle}
        className="ui-popover ui-popover-anchored my-1.5 w-80 rounded-card border border-line-strong bg-surface p-4 text-ink shadow-float"
      >
        <div className="flex items-start justify-between gap-2 border-b border-line pb-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <strong lang="en" className="selectable font-display text-heading leading-none text-ink">
                {result?.word || word}
              </strong>
              <div className="inline-flex items-center gap-1">
                <USPronounceButton
                  word={result?.word || word}
                  accent="us"
                  className="h-6 px-2"
                />
                <USPronounceButton
                  word={result?.word || word}
                  accent="uk"
                  className="h-6 px-2"
                />
              </div>
              {result?.level && LEVEL_LABELS[result.level] && (
                <Badge tone={LEVEL_LABELS[result.level].tone} className="text-micro">
                  {LEVEL_LABELS[result.level].text}
                </Badge>
              )}
              {result?.source === 'ai' && (
                <Badge tone="brand" className="text-micro">
                  {result.aiCached ? 'AI 词条' : 'AI 释义'}
                </Badge>
              )}
              {typeof result?.lookupCount === 'number' && result.lookupCount > 0 && (
                <Badge
                  tone={result.lookupCount >= 3 && !result.personal && !added ? 'warn' : 'neutral'}
                  className="tnum text-micro"
                >
                  已查 {result.lookupCount} 次
                </Badge>
              )}
            </div>
            {result?.phonetic && (
              <p className="selectable mt-1 font-mono text-caption text-ink-3">{result.phonetic}</p>
            )}
            {result?.matchedFrom && (
              <p className="mt-0.5 text-micro text-ink-3">
                原形匹配：{result.matchedFrom} → {result.word}
              </p>
            )}
            {typeof result?.lookupCount === 'number' &&
              result.lookupCount >= 3 &&
              !result.personal &&
              !added && (
                <div className="mt-1.5 inline-flex items-center gap-1 rounded-ctl border border-warn/35 bg-warn-soft/75 px-2 py-0.5 text-micro font-medium text-warn">
                  <span>高频卡壳词 · 建议加入生词本</span>
                </div>
              )}
            {(result?.personal || (result?.wordbooks?.length ?? 0) > 0) && (
              <div className="mt-1 flex flex-wrap items-center gap-1">
                {result?.personal && (
                  <Badge tone={result.personal.mastered ? 'ok' : 'brand'} className="text-micro">
                    生词本 · {result.personal.mastered ? '已掌握' : `复习 ${result.personal.srsReps} 次`}
                  </Badge>
                )}
                {result?.wordbooks?.map((wb) => (
                  <Badge key={wb.bookId} tone="neutral" className="text-micro">
                    {wb.title} ·{' '}
                    {wb.status === 'mastered' ? '已掌握' : wb.status === 'familiar' ? '标熟' : '学习中'}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <IconButton label="关闭查词" size="sm" onClick={requestClose} className="shrink-0">
            <CloseIcon size="sm" />
          </IconButton>
        </div>

        <div className="mt-3 max-h-[55vh] min-h-12 space-y-2.5 overflow-y-auto pr-0.5">
          {loading ? (
            <div className="flex items-center justify-center gap-1.5 py-3 text-fine text-ink-3">
              <Spinner size="sm" />
              正在查询词典…
            </div>
          ) : lookupError ? (
            <div className="flex items-center justify-between gap-2 rounded-ctl border border-bad/30 bg-bad-soft px-3 py-2.5 text-fine text-bad">
              <span className="min-w-0 flex-1">查词失败：{lookupError}</span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => setLookupRetryNonce((n) => n + 1)}
              >
                重试
              </Button>
            </div>
          ) : aiLoading ? (
            <div className="flex items-center justify-between gap-2 rounded-ctl border border-line bg-surface-sunken/70 px-3 py-2.5 text-fine text-ink-2">
              <span className="flex items-center gap-1.5">
                <Spinner size="sm" />
                正在使用 AI 查词…
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  abortPendingAi()
                  setAiLoading(false)
                }}
              >
                取消
              </Button>
            </div>
          ) : result?.found ? (
            <>
              <div className="selectable whitespace-pre-wrap text-body leading-relaxed text-ink-2">
                {result.definition}
              </div>

              {result.contextNote && (
                <div className="rounded-ctl border border-accent/25 bg-accent-soft/45 px-2.5 py-2 text-fine leading-relaxed text-ink-2">
                  <span className="font-medium text-accent">本句语境：</span>
                  <span className="selectable">{result.contextNote}</span>
                </div>
              )}

              {result.exampleEn && (
                <div className="rounded-ctl border border-line bg-surface-sunken/60 px-2.5 py-2 text-caption leading-relaxed">
                  <div className="flex items-start justify-between gap-2">
                    <p lang="en" className="selectable font-serif text-fine text-ink">
                      {result.exampleEn}
                    </p>
                    <SentencePronounceButton
                      sentence={result.exampleEn}
                      compact
                      className="shrink-0"
                    />
                  </div>
                  {result.exampleZh && (
                    <p className="selectable mt-0.5 text-ink-3">{result.exampleZh}</p>
                  )}
                </div>
              )}

              {aiError && <p className="text-caption text-bad">{aiError}</p>}

              {result.aiAvailable && (
                <div className="flex justify-end">
                  <Button
                    size="xs"
                    variant="ghost"
                    leftIcon={<SparklesIcon size="xs" />}
                    onClick={() =>
                      void runAiLookup(
                        word,
                        Boolean(result.source === 'ai' && (!sourceContext || result.contextNote))
                      )
                    }
                  >
                    {sourceContext && !result.contextNote ? 'AI 语境精解' : 'AI 重新查词'}
                  </Button>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-2">
              {aiError ? (
                <div className="space-y-1.5 rounded-ctl border border-bad/30 bg-bad-soft/60 px-2.5 py-2">
                  <p className="text-caption text-bad">{aiError}</p>
                  {result?.aiAvailable && (
                    <Button
                      size="xs"
                      variant="subtle"
                      leftIcon={<SparklesIcon size="xs" />}
                      onClick={() => void runAiLookup(word, false)}
                    >
                      重试 AI 查词
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-fine text-ink-4">
                    {result?.aiAvailable
                      ? '词典暂未收录，可手动输入或启用 AI 查词：'
                      : '词典暂未收录，可手动输入释义（配置 AI 后支持自动查词）：'}
                  </p>
                  {result?.aiAvailable && (
                    <Button
                      size="xs"
                      variant="subtle"
                      leftIcon={<SparklesIcon size="xs" />}
                      onClick={() => void runAiLookup(word, false)}
                      className="shrink-0"
                    >
                      AI 查词
                    </Button>
                  )}
                </div>
              )}
              <Input
                size="sm"
                value={customDef}
                onChange={(e) => setCustomDef(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !isImeComposing(e.nativeEvent) &&
                    !loading &&
                    !aiLoading &&
                    !adding
                  ) {
                    e.preventDefault()
                    void handleAddToVocab()
                  }
                }}
                placeholder="例如：n. 概念；想法"
                aria-label="自定义释义"
              />
            </div>
          )}
        </div>

        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-line pt-2.5">
          {added ? (
            <Badge tone="ok">{result?.personal ? '已更新生词释义' : '已存入生词本'}</Badge>
          ) : result?.personal ? (
            <>
              <Badge tone={result.personal.mastered ? 'ok' : 'brand'}>
                已在生词本 ·{' '}
                {result.personal.mastered ? '已掌握' : `复习 ${result.personal.srsReps} 次`}
              </Badge>
              <Button
                variant="subtle"
                size="sm"
                onClick={() => void handleAddToVocab()}
                disabled={loading || aiLoading || adding}
                loading={adding}
              >
                {adding ? '正在更新…' : '更新生词释义'}
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleAddToVocab()}
              disabled={loading || aiLoading || adding}
              loading={adding}
              className="w-full"
            >
              {adding ? '正在存入…' : '+ 加入生词本'}
            </Button>
          )}
        </div>
      </div>
    </>
  )
}
