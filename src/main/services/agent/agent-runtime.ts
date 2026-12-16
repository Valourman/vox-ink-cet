import type { WebContents } from 'electron'
import { IPC_EVENTS } from '../../../shared/ipc-channels'
import type { AiStreamChunk, AiStreamDone } from '../../../shared/types/domain'
import { IpcFailure } from '../../utils/errors'

export type AiStreamChannel = 'content' | 'reasoning'

export type AiStreamEvent =
  | { type: 'chunk'; requestId: string; delta: string; channel?: AiStreamChannel }
  | { type: 'done'; requestId: string; ok: true }
  | { type: 'done'; requestId: string; ok: false; error: string }

const activeControllers = new Map<string, AbortController>()
/** 记录由 runIpcAiStream 预注册的 controller，供服务层复用而不触发重复注册自杀式 abort */
const streamControllers = new Map<string, AbortController>()

/**
 * 上游并发闸门。
 *
 * 连续点击多张错题卡会瞬间发起 5~8 路流式请求，上游（尤其免费额度）直接 429。
 * 这里把同时在飞的请求封顶在 MAX_CONCURRENT_AI_REQUESTS，超出的排队等待，
 * 队首释放后按 FIFO 直接交接槽位，防止新请求插队超发。
 */
const MAX_CONCURRENT_AI_REQUESTS = 3
let runningRequests = 0
const slotWaiters: Array<() => void> = []

export async function acquireAiSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new Error('[ABORTED] 请求已由用户取消')
  if (runningRequests < MAX_CONCURRENT_AI_REQUESTS) {
    runningRequests += 1
    return
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      const idx = slotWaiters.indexOf(wake)
      if (idx >= 0) slotWaiters.splice(idx, 1)
      reject(new Error('[ABORTED] 请求已由用户取消'))
    }
    const wake = (): void => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    slotWaiters.push(wake)
  })
  // 槽位由 releaseAiSlot 直接交接，runningRequests 保持不变；
  // 若被唤醒瞬间已取消，立即归还槽位再抛出取消异常。
  if (signal?.aborted) {
    releaseAiSlot()
    throw new Error('[ABORTED] 请求已由用户取消')
  }
}

export function releaseAiSlot(): void {
  const next = slotWaiters.shift()
  if (next) {
    next()
    return
  }
  runningRequests = Math.max(0, runningRequests - 1)
}

export async function withAiSlot<T>(
  signal: AbortSignal | undefined,
  fn: () => Promise<T>
): Promise<T> {
  await acquireAiSlot(signal)
  try {
    return await fn()
  } finally {
    releaseAiSlot()
  }
}

/** 正在流式处理的 requestId；同一 id 重复提交时立即返回错误避免挂死 */
const inFlightRequestIds = new Set<string>()

export function registerAbortController(requestId: string): AbortController {
  const existing = activeControllers.get(requestId)
  if (existing) {
    existing.abort()
  }
  const controller = new AbortController()
  activeControllers.set(requestId, controller)
  return controller
}

export function abortAgentRequest(requestId: string): void {
  const controller = activeControllers.get(requestId)
  if (controller) {
    controller.abort()
    activeControllers.delete(requestId)
  }
}

export function releaseAbortController(requestId: string, controller?: AbortController): void {
  const current = activeControllers.get(requestId)
  if (!current) return
  if (!controller || current === controller) {
    activeControllers.delete(requestId)
  }
}

/**
 * 为服务层绑定取消信号：
 * - 若外层 `runIpcAiStream` 已为同一 `requestId` 预注册了 controller，直接复用而不重新注册（杜绝自杀式 abort）；
 * - 若调用方传入了独立外部 `signal`（如模考并发批改的父级取消信号），为子 `requestId` 注册并级联绑定；
 * - 若均无外层托管，按常规注册并在 `release()` 时清理。
 */
export function bindAgentAbortSignal(
  requestId: string,
  externalSignal?: AbortSignal
): { signal: AbortSignal; release: () => void } {
  const streamCtrl = streamControllers.get(requestId)

  if (!externalSignal) {
    if (streamCtrl) {
      return { signal: streamCtrl.signal, release: () => {} }
    }
    const controller = registerAbortController(requestId)
    return {
      signal: controller.signal,
      release: () => releaseAbortController(requestId, controller)
    }
  }

  if (streamCtrl && streamCtrl.signal === externalSignal) {
    return { signal: externalSignal, release: () => {} }
  }

  const controller = registerAbortController(requestId)
  const onExternalAbort = (): void => {
    controller.abort()
  }
  if (externalSignal.aborted) {
    controller.abort()
  } else {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }
  return {
    signal: controller.signal,
    release: () => {
      externalSignal.removeEventListener('abort', onExternalAbort)
      releaseAbortController(requestId, controller)
    }
  }
}

const VALIDATION_ERROR_TAGS = new Set([
  'NO_API_KEY',
  'CONFIG',
  'NOT_CONFIGURED',
  'VISION_NOT_SUPPORTED',
  'VALIDATION'
])
const UPSTREAM_ERROR_TAGS = new Set(['API_ERROR', 'STREAM_ERROR', 'TIMEOUT', 'UPSTREAM'])
const NETWORK_ERROR_MESSAGE =
  /fetch failed|socket hang up|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT/i

/** 用户主动取消：不算失败，调用方静默收尾 */
export function isAborted(error: unknown): boolean {
  if (error instanceof Error && error.name === 'AbortError') return true
  const message = error instanceof Error ? error.message : String(error)
  return message.startsWith('[ABORTED]')
}

/** 按 `[TAG] message` 归类；服务层推来的 done.error 也走这里，保证两条路径同一套码 */
export function classifyAiMessage(raw: string): IpcFailure {
  const matched = /^\[([A-Z0-9_]+)\]\s*([\s\S]*)$/.exec(raw)
  const tag = matched?.[1] ?? ''
  const detail = (matched?.[2] ?? raw).trim() || raw

  if (VALIDATION_ERROR_TAGS.has(tag)) return new IpcFailure('VALIDATION', detail)
  if (tag === 'NOT_FOUND') return new IpcFailure('NOT_FOUND', detail)
  if (tag === 'CONFLICT') return new IpcFailure('CONFLICT', detail)
  if (UPSTREAM_ERROR_TAGS.has(tag)) return new IpcFailure('UPSTREAM', detail)
  if (NETWORK_ERROR_MESSAGE.test(raw)) return new IpcFailure('UPSTREAM', detail)
  return new IpcFailure('UNKNOWN', detail)
}

/**
 * 归类服务层异常。
 * 返回 null 表示「用户取消」，调用方不应再推 `ai:done`——渲染层点了停止后已自行收尾，
 * 再推一条 ok:false 会把状态翻回「解析失败」。
 */
export function toAiFailure(error: unknown): IpcFailure | null {
  if (isAborted(error)) return null
  if (error instanceof IpcFailure) return error
  const raw = error instanceof Error ? error.message : String(error)
  if (error instanceof TypeError) return new IpcFailure('UPSTREAM', raw)
  return classifyAiMessage(raw)
}

const STREAM_FLUSH_INTERVAL_MS = 36

export function runIpcAiStream(
  sender: WebContents,
  requestId: string,
  runner: (push: (ev: AiStreamEvent) => void, signal: AbortSignal) => Promise<unknown>
): void {
  // 同一 requestId 已在飞：立刻通知前端避免静默挂死，同时不影响在飞请求
  if (inFlightRequestIds.has(requestId)) {
    console.warn('[ai] 重复的流式请求已拒绝：', requestId)
    if (!sender.isDestroyed()) {
      const donePayload: AiStreamDone = {
        requestId,
        ok: false,
        error: '请求正在处理中，请勿重复提交'
      }
      sender.send(IPC_EVENTS.AI_DONE, donePayload)
    }
    return
  }
  inFlightRequestIds.add(requestId)
  const controller = registerAbortController(requestId)
  streamControllers.set(requestId, controller)

  void (async () => {
    let doneSent = false
    const buffers: Record<AiStreamChannel, string> = {
      content: '',
      reasoning: ''
    }
    let flushTimer: ReturnType<typeof setTimeout> | null = null

    const clearPendingChunks = (): void => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      buffers.content = ''
      buffers.reasoning = ''
    }

    const flushChunks = (): void => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      if (doneSent || sender.isDestroyed()) {
        buffers.content = ''
        buffers.reasoning = ''
        return
      }
      if (buffers.reasoning) {
        const chunk: AiStreamChunk = {
          requestId,
          delta: buffers.reasoning,
          channel: 'reasoning'
        }
        buffers.reasoning = ''
        sender.send(IPC_EVENTS.AI_CHUNK, chunk)
      }
      if (buffers.content) {
        const chunk: AiStreamChunk = {
          requestId,
          delta: buffers.content,
          channel: 'content'
        }
        buffers.content = ''
        sender.send(IPC_EVENTS.AI_CHUNK, chunk)
      }
    }

    const scheduleFlush = (): void => {
      if (flushTimer !== null) return
      flushTimer = setTimeout(() => {
        flushTimer = null
        flushChunks()
      }, STREAM_FLUSH_INTERVAL_MS)
    }

    const push = (ev: AiStreamEvent): void => {
      if (ev.type === 'chunk') {
        if (doneSent || sender.isDestroyed() || !ev.delta) return
        const ch: AiStreamChannel = ev.channel === 'reasoning' ? 'reasoning' : 'content'
        buffers[ch] += ev.delta
        scheduleFlush()
        return
      }

      if (!ev.ok && isAborted(ev.error)) {
        clearPendingChunks()
        doneSent = true
        return
      }

      flushChunks()
      if (doneSent) return
      doneSent = true
      if (sender.isDestroyed()) return

      if (ev.ok) {
        const donePayload: AiStreamDone = { requestId, ok: true }
        sender.send(IPC_EVENTS.AI_DONE, donePayload)
      } else {
        const donePayload: AiStreamDone = {
          requestId,
          ok: false,
          error: classifyAiMessage(ev.error).message
        }
        sender.send(IPC_EVENTS.AI_DONE, donePayload)
      }
    }

    let slotAcquired = false
    try {
      await acquireAiSlot(controller.signal)
      slotAcquired = true
      if (controller.signal.aborted) {
        throw new Error('[ABORTED] 请求已由用户取消')
      }
      await runner(push, controller.signal)
      if (controller.signal.aborted) {
        clearPendingChunks()
        doneSent = true
        return
      }
      flushChunks()
      if (!doneSent) {
        doneSent = true
        if (!sender.isDestroyed()) {
          const donePayload: AiStreamDone = { requestId, ok: true }
          sender.send(IPC_EVENTS.AI_DONE, donePayload)
        }
      }
    } catch (err) {
      if (isAborted(err)) {
        clearPendingChunks()
        doneSent = true
        return
      }
      flushChunks()
      const failure = toAiFailure(err)
      if (!failure) {
        clearPendingChunks()
        doneSent = true
        return
      }
      if (!doneSent && !sender.isDestroyed()) {
        doneSent = true
        const donePayload: AiStreamDone = {
          requestId,
          ok: false,
          error: failure.message
        }
        sender.send(IPC_EVENTS.AI_DONE, donePayload)
      }
    } finally {
      clearPendingChunks()
      // 只有真正拿到槽位才归还，否则会把正在跑的请求的槽位「偷」走
      if (slotAcquired) releaseAiSlot()
      streamControllers.delete(requestId)
      releaseAbortController(requestId, controller)
      inFlightRequestIds.delete(requestId)
    }
  })()
}
