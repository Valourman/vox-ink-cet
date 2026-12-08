import type {
  VocabLookupAiInput,
  VocabLookupInput,
  VocabLookupResult
} from '../../../shared/types/domain'
import { vocabRepo } from '../../db/repositories/vocab.repository'
import { wordbookRepo } from '../../db/repositories/wordbook.repository'
import { getWordbooksDataset } from './wordbook.service'
import { lookupWord } from './dict.service'
import {
  findCachedAiLookup,
  isAiLookupAvailable,
  queryWordWithAi
} from './vocab-ai-lookup.service'

function enrichLookupResult(base: VocabLookupResult): VocabLookupResult {
  const aiAvailable = base.aiAvailable ?? isAiLookupAvailable()
  const key = (base.word || '').trim().toLowerCase()
  if (!key) {
    return { ...base, aiAvailable }
  }

  const personal = vocabRepo.findByWord(key)
  const hits = wordbookRepo.findProgressByWord(key)

  const titleByBookId = new Map<string, string>()
  try {
    for (const b of getWordbooksDataset().books) {
      titleByBookId.set(b.id, b.title)
    }
  } catch {
    // 词书资源缺失时忽略内置标题
  }
  try {
    for (const b of wordbookRepo.listBooks()) {
      titleByBookId.set(b.id, b.title)
    }
  } catch {
    // 忽略异常，回退只展示 bookId
  }

  return {
    ...base,
    aiAvailable,
    personal: personal
      ? {
          mastered: personal.srsReps >= 4 || personal.srsIntervalDays >= 21,
          srsReps: personal.srsReps,
          srsIntervalDays: personal.srsIntervalDays
        }
      : null,
    wordbooks: hits.map((h) => ({
      bookId: h.bookId,
      title: titleByBookId.get(h.bookId) ?? h.bookId,
      status: h.status,
      srsReps: h.srsReps,
      srsIntervalDays: h.srsIntervalDays
    }))
  }
}

/**
 * 查词结果富化：把词典命中、历史 AI 词条缓存与「个人生词本熟练度」「考纲词书进度」双向打通。
 * 命中本地词典时自动记录查词足迹并回填最新 lookupCount。
 */
export function lookupWordEnriched(rawInput: string | VocabLookupInput): VocabLookupResult {
  const input: VocabLookupInput =
    typeof rawInput === 'string' ? { word: rawInput } : rawInput
  const rawWord = input.word
  const dictHit = lookupWord(rawWord)
  if (dictHit.found) {
    let lookupCount: number | undefined
    try {
      lookupCount = vocabRepo.recordLookup({
        word: dictHit.word || rawWord,
        phonetic: dictHit.phonetic ?? null,
        definition: dictHit.definition ?? '',
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        contextEn: input.contextEn,
        contextZh: input.contextZh
      })
    } catch (error) {
      console.warn('[vocab-lookup] 记录查词足迹失败:', error)
    }
    return enrichLookupResult({
      ...dictHit,
      source: 'dict',
      ...(lookupCount !== undefined ? { lookupCount } : {})
    })
  }
  const cachedAiHit = findCachedAiLookup(dictHit.word || rawWord)
  if (cachedAiHit) {
    return enrichLookupResult(cachedAiHit)
  }
  return enrichLookupResult(dictHit)
}

/** AI 查词（含语境精解与缓存）并装配生词本/词书进度 */
export async function lookupWordAiEnriched(input: VocabLookupAiInput): Promise<VocabLookupResult> {
  const aiResult = await queryWordWithAi(input)
  return enrichLookupResult(aiResult)
}
