import { shuffleInPlace } from '../../../shared/shuffle'
import type { TopicCode } from '../../../shared/topics'
import type {
  DrillFilter,
  MasteredLevel,
  QuestionType,
  SectionCode
} from '../../../shared/types/domain'

export type { DrillFilter }

/** 候选题目数据结构（纯函数依赖字段） */
export interface CandidateItem {
  questionId: number
  section: SectionCode
  type: QuestionType
  tags: string[]
  mastered: MasteredLevel
  wrongCount: number
  lastWrongAt: string
}

/** 全题库组卷候选数据结构 */
export interface BankCandidateItem {
  questionId: number
  section: SectionCode
  type: QuestionType
  topic: TopicCode
  attemptCount: number
  accuracy: number | null
}

/**
 * 带有确定性种子的伪随机数发生器（基于 Mulberry32 算法）。
 * 保证输入同一个 sessionId 时，生成的伪随机序列严格一致且分布均匀。
 */
export function createPrng(seedStr: string): () => number {
  let h = 1779033703 ^ seedStr.length
  for (let i = 0; i < seedStr.length; i++) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  return function mulberry32(): number {
    h = Math.imul(h ^ (h >>> 16), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

export { shuffleInPlace }

/**
 * 排序比较器：
 * 1. 先按 mastered 升序（0 < 1 < 2，未掌握优先）
 * 2. 再按 wrongCount 降序（错次多的优先）
 * 3. 同分按 lastWrongAt 降序（最近错的优先）
 * 4. questionId 升序（保底稳定确定性）
 */
function compareCandidates(a: CandidateItem, b: CandidateItem): number {
  if (a.mastered !== b.mastered) {
    return a.mastered - b.mastered
  }
  if (b.wrongCount !== a.wrongCount) {
    return b.wrongCount - a.wrongCount
  }
  const timeDiff = b.lastWrongAt.localeCompare(a.lastWrongAt)
  if (timeDiff !== 0) {
    return timeDiff
  }
  return a.questionId - b.questionId
}

/**
 * 判断候选是否符合非掌握度类的硬性过滤（tags, sections, types）
 */
function matchesBaseFilters(item: CandidateItem, filter: DrillFilter): boolean {
  if (filter.sections && filter.sections.length > 0) {
    if (!filter.sections.includes(item.section)) {
      return false
    }
  }

  if (filter.types && filter.types.length > 0) {
    if (!filter.types.includes(item.type)) {
      return false
    }
  }

  if (filter.tags && filter.tags.length > 0) {
    // 任意命中一个标签即可
    const hasAnyTag = filter.tags.some((t) => item.tags.includes(t))
    if (!hasAnyTag) {
      return false
    }
  }

  return true
}

/**
 * 纯函数组卷核心算法
 *
 * @param allCandidates 数据库中提取的所有错题候选
 * @param filter 用户选择的过滤条件
 * @param sessionId 当前组卷会话 ID（作为洗牌种子）
 * @returns 最终排序与截取后的候选题列表
 */
export function composeDrill(
  allCandidates: CandidateItem[],
  filter: DrillFilter,
  sessionId: string
): CandidateItem[] {
  if (!Number.isFinite(filter.count) || filter.count <= 0) {
    return []
  }
  const targetCount = Math.floor(filter.count)

  // 1. 基础过滤：匹配 tags、sections、types
  const basePool = allCandidates.filter((item) => matchesBaseFilters(item, filter))

  // 2. 检查掌握度限制：若指定了 mastered 条件
  let pool: CandidateItem[]
  if (filter.mastered && filter.mastered.length > 0) {
    const strictPool = basePool.filter((item) => filter.mastered!.includes(item.mastered))
    if (strictPool.length >= targetCount) {
      pool = strictPool
    } else {
      // 候选不足 count 时自动放宽 mastered 条件
      pool = basePool
    }
  } else {
    pool = basePool
  }

  if (pool.length === 0) {
    return []
  }

  // 3. 基础排序：mastered 升序 -> wrongCount DESC -> lastWrongAt DESC
  const sorted = [...pool].sort(compareCandidates)

  // 4. 加权重排：前 3 名固定，其余在候选池里做一次确定性洗牌
  const head = sorted.slice(0, 3)
  const tail = sorted.slice(3)

  if (tail.length > 1) {
    const random = createPrng(sessionId)
    shuffleInPlace(tail, random)
  }

  const composed = [...head, ...tail]

  // 5. 截取期望数量
  return composed.slice(0, targetCount)
}

function compareBankCandidates(a: BankCandidateItem, b: BankCandidateItem): number {
  if (a.attemptCount !== b.attemptCount) {
    return a.attemptCount - b.attemptCount
  }
  const accA = a.accuracy ?? -1
  const accB = b.accuracy ?? -1
  if (accA !== accB) {
    return accA - accB
  }
  return a.questionId - b.questionId
}

/**
 * 全题库按主题抽题纯函数：
 * 1. 过滤 topic / sections / types；
 * 2. 排序：未练过优先（attemptCount 升序）→ 正确率低优先（null 视为 -1 排最前）→ questionId 升序；
 * 3. 前 5 名固定，其余按 sessionId 做确定性 Fisher-Yates 洗牌后截取 count。
 */
export function composeBankDrill(
  allCandidates: BankCandidateItem[],
  filter: DrillFilter,
  sessionId: string
): BankCandidateItem[] {
  if (!Number.isFinite(filter.count) || filter.count <= 0) return []
  const targetCount = Math.floor(filter.count)

  const pool = allCandidates.filter((item) => {
    if (filter.topic && item.topic !== filter.topic) return false
    if (filter.sections && filter.sections.length > 0 && !filter.sections.includes(item.section)) {
      return false
    }
    if (filter.types && filter.types.length > 0 && !filter.types.includes(item.type)) {
      return false
    }
    return true
  })

  if (pool.length === 0) {
    return []
  }

  const sorted = [...pool].sort(compareBankCandidates)
  const head = sorted.slice(0, 5)
  const tail = sorted.slice(5)

  if (tail.length > 1) {
    const random = createPrng(sessionId)
    shuffleInPlace(tail, random)
  }

  return [...head, ...tail].slice(0, targetCount)
}
