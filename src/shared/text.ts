/**
 * 转义正则表达式元字符。
 */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 剥离推理模型输出的 `<think>...</think>` 思维链块。
 */
export function stripReasoningBlocks(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
}
