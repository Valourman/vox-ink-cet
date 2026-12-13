/**
 * 显式吞掉已知无害或允许降级的异步异常，并在调试控制台保留可追踪意图上下文，
 * 消除裸空 catch 回调导致的诊断黑洞。
 */
export function swallow(intent: string): (err: unknown) => void {
  return (err: unknown) => {
    if (typeof console !== 'undefined' && typeof console.debug === 'function') {
      console.debug(`[swallow] ${intent}`, err)
    }
  }
}
