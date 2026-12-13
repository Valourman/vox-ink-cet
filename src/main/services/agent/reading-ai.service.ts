import type { ReadingAiExplainInput, ReadingSectionCode } from '../../../shared/types/domain'
import { hashTextId } from '../../utils/hash'
import { aiAnalysisRepo } from '../../db/repositories/ai-analysis.repository'
import { readingRepo } from '../../db/repositories/reading.repository'
import { settingsRepo } from '../../db/repositories/settings.repository'
import { isLocalEndpoint, streamChat } from '../llm/openai.provider'
import {
  abortAgentRequest,
  bindAgentAbortSignal,
  type AiStreamEvent
} from './agent-runtime'
import { READING_PROMPT_VERSION, buildReadingMessages } from './prompts/reading.prompt'

export { READING_PROMPT_VERSION }

interface ReadingCacheMeta {
  answerLabel?: string | null
  sectionCode?: ReadingSectionCode | null
}

function getCacheKey(
  input: ReadingAiExplainInput,
  meta?: ReadingCacheMeta
): {
  targetType: string
  targetId: number
  promptVersion: string
} {
  const selectedNorm = input.selectedLabel?.trim().toUpperCase() || ''
  const ansNorm = meta?.answerLabel?.trim().toUpperCase() || ''
  const hasDistinctWrongChoice = Boolean(selectedNorm && ansNorm && selectedNorm !== ansNorm)

  if (input.mode === 'long_sentence') {
    const seed = `${input.paperId}:${input.passageId ?? 0}:${(input.selectedText ?? '').trim()}`
    return {
      targetType: 'reading_long_sentence',
      targetId: hashTextId(seed),
      promptVersion: READING_PROMPT_VERSION.longSentence
    }
  }

  // Section A 选词填空在 buildReadingMessages 中统一走 clozeGrammar 模板，此处同步归一化缓存键，
  // 并按 question / passage / paper 拆分独立 targetType 命名空间，避免不同表自增 ID 相互碰撞。
  const isCloze = input.mode === 'cloze_grammar' || meta?.sectionCode === 'A'
  if (isCloze) {
    if (input.questionId !== undefined) {
      return {
        targetType: hasDistinctWrongChoice
          ? `reading_cloze_q:${selectedNorm}`
          : 'reading_cloze_q',
        targetId: input.questionId,
        promptVersion: READING_PROMPT_VERSION.clozeGrammar
      }
    }
    if (input.passageId !== undefined) {
      return {
        targetType: 'reading_cloze_p',
        targetId: input.passageId,
        promptVersion: READING_PROMPT_VERSION.clozeGrammar
      }
    }
    return {
      targetType: 'reading_cloze_paper',
      targetId: input.paperId,
      promptVersion: READING_PROMPT_VERSION.clozeGrammar
    }
  }

  if (input.questionId !== undefined) {
    return {
      targetType: hasDistinctWrongChoice ? `reading_question:${selectedNorm}` : 'reading_question',
      targetId: input.questionId,
      promptVersion: READING_PROMPT_VERSION.question
    }
  }

  if (input.passageId !== undefined) {
    return {
      targetType: 'reading_passage',
      targetId: input.passageId,
      promptVersion: READING_PROMPT_VERSION.question
    }
  }

  return {
    targetType: 'reading_paper',
    targetId: input.paperId,
    promptVersion: READING_PROMPT_VERSION.question
  }
}

export const readingAiService = {
  abort(requestId: string): void {
    abortAgentRequest(requestId)
  },

  getCached(
    input: ReadingAiExplainInput
  ): { content: string; fallbackModel?: string } | null {
    const { model } = settingsRepo.getAiCredentials()
    let meta: ReadingCacheMeta | undefined
    if (input.mode !== 'long_sentence') {
      try {
        const ctx = readingRepo.getAiContext(input.paperId, input.passageId, input.questionId)
        meta = {
          answerLabel: ctx.question?.answerLabel ?? null,
          sectionCode: ctx.passage.sectionCode
        }
      } catch {
        meta = undefined
      }
    }

    const key = getCacheKey(input, meta)
    const exact = aiAnalysisRepo.find(key.targetType, key.targetId, key.promptVersion, model)
    if (exact) return { content: exact }

    // 仅查找同 targetType 的跨模型缓存；当考生传入具体错选时不再回退通用题目缓存，
    // 确保针对该误选项生成专属干扰项排雷剖析。
    const anyHit = aiAnalysisRepo.findAnyModelWithMeta(
      key.targetType,
      key.targetId,
      key.promptVersion
    )
    if (anyHit) return { content: anyHit.content, fallbackModel: anyHit.model }

    return null
  },

  async runExplain(
    input: ReadingAiExplainInput,
    requestId: string,
    push: (event: AiStreamEvent) => void,
    signal?: AbortSignal
  ): Promise<{ cached: boolean; content?: string }> {
    if (!input.forceRefresh) {
      const cached = this.getCached(input)
      if (cached) return { cached: true, content: cached.content }
    }

    const creds = settingsRepo.getAiCredentials()
    if (!creds.apiKey && !isLocalEndpoint(creds.baseUrl)) {
      throw new Error('[NO_API_KEY] 未配置 API Key，请先点击右上角「模型与设置」填写凭证')
    }

    if (input.mode === 'long_sentence' && !(input.selectedText ?? '').trim()) {
      throw new Error('[VALIDATION] 请先在左侧阅读文章中划选或指定一句需要拆解的长难句')
    }

    const ctx = readingRepo.getAiContext(input.paperId, input.passageId, input.questionId)
    const key = getCacheKey(input, {
      answerLabel: ctx.question?.answerLabel,
      sectionCode: ctx.passage.sectionCode
    })
    const messages = buildReadingMessages(input, ctx)

    const { signal: boundSignal, release } = bindAgentAbortSignal(requestId, signal)

    try {
      let accumulated = ''
      await streamChat({
        baseUrl: creds.baseUrl,
        apiKey: creds.apiKey,
        model: creds.model,
        temperature: creds.temperature,
        messages,
        signal: boundSignal,
        onChunk: (delta) => {
          accumulated += delta
          push({ type: 'chunk', requestId, delta, channel: 'content' })
        },
        onReasoningChunk: (delta) => {
          push({ type: 'chunk', requestId, delta, channel: 'reasoning' })
        }
      })

      if (accumulated.trim()) {
        aiAnalysisRepo.save(
          key.targetType,
          key.targetId,
          key.promptVersion,
          creds.model,
          accumulated
        )
      }

      return { cached: false, content: accumulated }
    } finally {
      release()
    }
  }
}
