import type { MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { hasOpenModal } from './shortcuts'
import { swallow } from '@shared/swallow'

export type ViewTransitionKind =
  | 'tab'
  | 'enter-paper'
  | 'leave-paper'
  | 'filter'
  | 'theme'
  | 'push'
  | 'pop'

export type ViewTransitionDirection = 'forward' | 'backward'

export interface RunViewTransitionOptions {
  kind: ViewTransitionKind
  direction?: ViewTransitionDirection
  update: () => void
  /** DOM 同步更新完成后、快照过渡开始前调用（可用于动态绑定 viewTransitionName） */
  afterUpdate?: (token: string) => void
  onReady?: (token: string) => void
  onFinish?: () => void
  /** 是否在弹窗打开时跳过 View Transition（默认 true，防止顶层 dialog 快照竞争） */
  skipIfModalOpen?: boolean
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function resolveTabDirection(
  fromIndex: number,
  toIndex: number
): ViewTransitionDirection | undefined {
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return undefined
  return toIndex > fromIndex ? 'forward' : 'backward'
}

export function nextVtSeq(): string {
  if (typeof document === 'undefined') return '0'
  const next = Number(document.documentElement.dataset.vtSeq || '0') + 1
  const token = String(next)
  document.documentElement.dataset.vtSeq = token
  return token
}

const vtNodeTokens = new WeakMap<HTMLElement, string>()
const vtTokenNodes = new Map<string, Set<HTMLElement>>()

export function bindVtNode(
  el: HTMLElement,
  vtName: string,
  token: string,
  list: HTMLElement[]
): void {
  const prevToken = vtNodeTokens.get(el)
  if (prevToken && prevToken !== token) {
    const prevBucket = vtTokenNodes.get(prevToken)
    prevBucket?.delete(el)
    if (prevBucket && prevBucket.size === 0) {
      vtTokenNodes.delete(prevToken)
    }
  }
  el.style.viewTransitionName = vtName
  vtNodeTokens.set(el, token)
  let bucket = vtTokenNodes.get(token)
  if (!bucket) {
    bucket = new Set<HTMLElement>()
    vtTokenNodes.set(token, bucket)
  }
  bucket.add(el)
  list.push(el)
}

export function releaseVtNodes(list: HTMLElement[], token: string): void {
  const bucket = vtTokenNodes.get(token)
  for (const el of list) {
    if (vtNodeTokens.get(el) === token) {
      el.style.viewTransitionName = ''
      vtNodeTokens.delete(el)
    }
    bucket?.delete(el)
  }
  if (bucket && bucket.size === 0) {
    vtTokenNodes.delete(token)
  }
}

function releaseVtNodesByToken(token: string): void {
  const bucket = vtTokenNodes.get(token)
  if (!bucket) return
  vtTokenNodes.delete(token)
  for (const el of bucket) {
    if (vtNodeTokens.get(el) === token) {
      el.style.viewTransitionName = ''
      vtNodeTokens.delete(el)
    }
  }
}

function releaseStaleVtNodes(currentToken: string): void {
  for (const token of Array.from(vtTokenNodes.keys())) {
    if (token !== currentToken) {
      releaseVtNodesByToken(token)
    }
  }
}

function clearVtDatasetIfCurrent(token: string, expectedKind: ViewTransitionKind): void {
  const root = document.documentElement
  if (root.dataset.vtSeq !== token) return
  if (root.dataset.vtKind === expectedKind) {
    delete root.dataset.vtKind
  }
  delete root.dataset.vtDir
}

/**
 * 统一封装 document.startViewTransition：
 * - 自动处理 prefers-reduced-motion 与浏览器兼容降级
 * - 通过递增 vtSeq 令牌避免连续快速切换导致旧回调误删新转场状态
 * - 统一管理 data-vt-kind 与 data-vt-dir 属性
 */
export function runViewTransition({
  kind,
  direction,
  update,
  afterUpdate,
  onReady,
  onFinish,
  skipIfModalOpen = true
}: RunViewTransitionOptions): void {
  if (typeof document === 'undefined') {
    update()
    onFinish?.()
    return
  }

  const token = nextVtSeq()
  const root = document.documentElement
  // 新转场开始前清理旧转场遗留的 view-transition-name，防止并发打断造成永久泄漏或同名冲突
  releaseStaleVtNodes(token)
  const blockedByModal = skipIfModalOpen && hasOpenModal()
  const canVt =
    !prefersReducedMotion() &&
    !blockedByModal &&
    typeof document.startViewTransition === 'function'

  if (!canVt) {
    delete root.dataset.vtKind
    delete root.dataset.vtDir
    update()
    afterUpdate?.(token)
    queueMicrotask(() => {
      releaseVtNodesByToken(token)
      if (root.dataset.vtSeq === token) {
        onFinish?.()
      }
    })
    return
  }

  if (kind === 'tab') {
    delete root.dataset.vtKind
  } else {
    root.dataset.vtKind = kind
  }

  if (direction) {
    root.dataset.vtDir = direction
  } else {
    delete root.dataset.vtDir
  }

  const cleanup = (): void => {
    // 无论是否被新转场抢占，总释放当前 token 绑定的节点（已被新 token 覆写的节点不会受影响）
    releaseVtNodesByToken(token)
    clearVtDatasetIfCurrent(token, kind)
    if (root.dataset.vtSeq === token) {
      onFinish?.()
    }
  }

  try {
    const transition = document.startViewTransition(() => {
      flushSync(update)
      afterUpdate?.(token)
    })

    if (onReady) {
      transition.ready
        .then(() => {
          if (root.dataset.vtSeq === token) {
            onReady(token)
          }
        })
        .catch(swallow('viewTransition.onReady'))
    } else {
      void transition.ready.catch(swallow('viewTransition.ready'))
    }

    void transition.updateCallbackDone.catch(swallow('viewTransition.updateCallbackDone'))
    void transition.finished.then(cleanup, cleanup)
  } catch {
    releaseVtNodesByToken(token)
    clearVtDatasetIfCurrent(token, kind)
    update()
    afterUpdate?.(token)
    queueMicrotask(() => {
      releaseVtNodesByToken(token)
      if (root.dataset.vtSeq === token) {
        onFinish?.()
      }
    })
  }
}

/**
 * 圆形扩散主题/暗场切换（以触发点为圆心 380ms 平滑揭晓新视图）。
 * 常用于顶栏主题切换、播放器 Studio 暗场切换。
 */
export function runCircularThemeTransition({
  event,
  update,
  duration = 380,
  skipIfModalOpen = true
}: {
  event?: MouseEvent<HTMLElement>
  update: () => void
  duration?: number
  skipIfModalOpen?: boolean
}): void {
  if (
    typeof document === 'undefined' ||
    typeof window === 'undefined' ||
    prefersReducedMotion() ||
    (skipIfModalOpen && hasOpenModal()) ||
    typeof document.startViewTransition !== 'function'
  ) {
    update()
    return
  }

  let x = window.innerWidth - 160
  let y = 24
  if (event) {
    if (event.clientX > 0 || event.clientY > 0) {
      x = event.clientX
      y = event.clientY
    } else if (event.currentTarget) {
      const rect = event.currentTarget.getBoundingClientRect()
      x = rect.left + rect.width / 2
      y = rect.top + rect.height / 2
    }
  }

  const maxRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  )

  runViewTransition({
    kind: 'theme',
    skipIfModalOpen,
    update,
    onReady: () => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${maxRadius}px at ${x}px ${y}px)`
          ]
        },
        {
          duration,
          easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
          pseudoElement: '::view-transition-new(root)'
        }
      )
    }
  })
}
