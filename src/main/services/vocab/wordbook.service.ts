import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { shuffleInPlace } from '../../../shared/shuffle'
import type { WordbookChoiceOption, WordbookId } from '../../../shared/types/domain'
import { ipcFail } from '../../utils/errors'
import { resolveBundledResource } from '../../utils/paths'

export interface WordbookRawEntry {
  word: string
  phonetic: string
  pos: string
  definition: string
  examFreq: number
  isHighFreq: boolean
  exampleEn?: string
  exampleZh?: string
  sourcePaper?: string
}

export interface WordbookMeta {
  id: WordbookId
  title: string
  subtitle: string
  level: 'CET4' | 'CET6' | 'ALL'
  totalWords: number
}

export interface WordbooksDataset {
  version: number
  generatedAt: string
  books: WordbookMeta[]
  entries: Record<WordbookId, WordbookRawEntry[]>
}

let cachedDataset: WordbooksDataset | null = null
let warmupInFlight: Promise<void> | null = null

export function getWordbooksDataset(): WordbooksDataset {
  if (cachedDataset) return cachedDataset
  const p = resolveBundledResource('wordbooks.json')
  if (p) {
    const raw = readFileSync(p, 'utf8')
    const parsed = JSON.parse(raw) as WordbooksDataset
    if (parsed && Array.isArray(parsed.books) && parsed.entries) {
      cachedDataset = parsed
      return cachedDataset
    }
  }
  ipcFail('NOT_FOUND', '未找到考纲词书资源文件 resources/wordbooks.json')
}

/** 异步后台预热考纲词书缓存 */
export async function warmupWordbooksCache(): Promise<void> {
  if (cachedDataset) return
  if (warmupInFlight) return warmupInFlight
  const p = resolveBundledResource('wordbooks.json')
  if (!p) return
  warmupInFlight = (async () => {
    try {
      const raw = await readFile(p, 'utf8')
      if (cachedDataset) return
      const parsed = JSON.parse(raw) as WordbooksDataset
      if (cachedDataset) return
      if (parsed && Array.isArray(parsed.books) && parsed.entries) {
        cachedDataset = parsed
      }
    } catch {
      // 忽略异常，回退由同步路径处理
    } finally {
      warmupInFlight = null
    }
  })()
  return warmupInFlight
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a)
  let y = Math.abs(b)
  while (y !== 0) {
    const t = x % y
    x = y
    y = t
  }
  return x || 1
}

function pickDistractorsFromPool(
  pool: WordbookRawEntry[],
  seedWord: string,
  limit: number,
  usedWords: Set<string>,
  usedDefs: Set<string>,
  picked: WordbookChoiceOption[]
): void {
  const len = pool.length
  if (len === 0 || picked.length >= limit) return

  // 使用 32 位整型乘加哈希保证长词绝不溢出为 Infinity/NaN，且保证步长与池长度互质以覆盖全部候选
  const seed = seedWord
    .split('')
    .reduce((acc, ch) => (Math.imul(acc, 31) + ch.charCodeAt(0)) | 0, 7)
  const startIdx = (seed >>> 0) % len
  let step = Math.max(1, Math.floor(len / 17))
  while (gcd(step, len) !== 1) {
    step += 1
  }

  for (let attempt = 0; attempt < len && picked.length < limit; attempt++) {
    const idx = (startIdx + attempt * step) % len
    const cand = pool[idx]!
    const wordKey = cand.word.toLowerCase()
    if (!cand.definition || usedWords.has(wordKey) || usedDefs.has(cand.definition)) continue
    usedWords.add(wordKey)
    usedDefs.add(cand.definition)
    picked.push({ word: cand.word, definition: cand.definition })
  }
}

export function buildChoiceOptions(
  target: WordbookRawEntry,
  bookEntries: WordbookRawEntry[],
  fallbackPool?: WordbookRawEntry[]
): WordbookChoiceOption[] {
  const targetWordLower = target.word.toLowerCase()
  const samePosPool = bookEntries.filter(
    (e) =>
      e.word.toLowerCase() !== targetWordLower &&
      Boolean(target.pos) &&
      e.pos === target.pos &&
      e.definition &&
      e.definition !== target.definition
  )
  const bookFallbackPool = bookEntries.filter(
    (e) =>
      e.word.toLowerCase() !== targetWordLower &&
      e.definition &&
      e.definition !== target.definition
  )

  const picked: WordbookChoiceOption[] = []
  const usedWords = new Set<string>([targetWordLower])
  const usedDefs = new Set<string>([target.definition])

  // 1. 优先从本书同词性池挑选（同词性样本充足时），不足再从本书全词池补齐
  const primaryPool = samePosPool.length >= 12 ? samePosPool : bookFallbackPool
  pickDistractorsFromPool(primaryPool, target.word, 3, usedWords, usedDefs, picked)
  if (picked.length < 3 && primaryPool !== bookFallbackPool) {
    pickDistractorsFromPool(bookFallbackPool, target.word, 3, usedWords, usedDefs, picked)
  }

  // 2. 自定义小词库词条不足时，从外部 fallbackPool 补齐至 4 选 1
  if (picked.length < 3 && fallbackPool && fallbackPool.length > 0) {
    const extSamePos = target.pos
      ? fallbackPool.filter(
          (e) =>
            e.word.toLowerCase() !== targetWordLower &&
            e.pos === target.pos &&
            e.definition &&
            !usedDefs.has(e.definition)
        )
      : []
    if (extSamePos.length >= 12) {
      pickDistractorsFromPool(extSamePos, target.word, 3, usedWords, usedDefs, picked)
    }
    if (picked.length < 3) {
      pickDistractorsFromPool(fallbackPool, target.word, 3, usedWords, usedDefs, picked)
    }
  }

  const all: WordbookChoiceOption[] = [
    { word: target.word, definition: target.definition },
    ...picked
  ]

  return shuffleInPlace(all)
}
