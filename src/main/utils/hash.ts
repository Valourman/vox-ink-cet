import { createHash } from 'node:crypto'

/**
 * 对文本生成稳定的 40-bit 正整数缓存键（SHA-1 前 10 位十六进制）。
 */
export function hashTextId(text: string): number {
  const hex = createHash('sha1').update(text).digest('hex').slice(0, 10)
  return Number.parseInt(hex, 16)
}
