import type Database from 'better-sqlite3'
import type { MasteredLevel, QuestionType, SectionCode } from '../../../shared/types/domain'

/**
 * 校验并转换数据库中的 section 字符串
 */
export function toSection(raw: string): SectionCode {
  if (raw === 'A' || raw === 'B' || raw === 'C') return raw
  throw new Error(`[DB] 非法 section 值：${raw}`)
}

/**
 * 校验并转换数据库中的题目类型，支持 CET-4 news 及 CET-6 各题型
 */
export function toQuestionType(raw: string): QuestionType {
  if (raw === 'news' || raw === 'long_conversation' || raw === 'passage' || raw === 'lecture') {
    return raw
  }
  throw new Error(`[DB] 非法 type 值：${raw}`)
}

/**
 * 归一化错题掌握度
 */
export function toMastered(raw: number | null | undefined): MasteredLevel {
  if (raw === 1 || raw === 2) return raw
  return 0
}

/**
 * tags 列存 JSON 文本：NULL / 空串 / 坏 JSON / 非数组一律当空数组，绝不抛
 */
export function parseTags(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((t): t is string => typeof t === 'string' && t.length > 0)
  } catch {
    return []
  }
}

/**
 * 转义 SQL LIKE 模式中的通配符与转义符。
 */
export function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&')
}

/**
 * 检查 SQLite 中指定表是否存在。
 */
export function tableExists(db: Database.Database, tableName: string): boolean {
  const row = db
    .prepare<[string], { name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`
    )
    .get(tableName)
  return Boolean(row)
}

/**
 * 安全解析 JSON 字符串，空串或损坏 JSON 返回 fallback。
 */
export function parseJsonSafe<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/**
 * 从词典释义提取简短词性标签（如 `n.` / `v.` / `adj.`）。
 */
export function extractPosBrief(definition: string | null | undefined): string | undefined {
  if (!definition) return undefined
  const m = definition.match(/\b(n|v|vt|vi|adj|adv|prep|conj|pron)\./i)
  if (!m) return undefined
  const p = m[1]!.toLowerCase()
  return p === 'vt' || p === 'vi' ? 'v.' : `${p}.`
}
