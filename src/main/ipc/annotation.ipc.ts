import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { IPC } from '../../shared/ipc-channels'
import type { TextAnnotationTranslateResult } from '../../shared/types/domain'
import { aiAnalysisRepo } from '../db/repositories/ai-analysis.repository'
import { annotationRepo } from '../db/repositories/annotation.repository'
import { settingsRepo } from '../db/repositories/settings.repository'
import { bindAgentAbortSignal, isAborted, toAiFailure, withAiSlot } from '../services/agent/agent-runtime'
import {
  ANNOTATION_TRANSLATE_PROMPT_VERSION,
  buildAnnotationTranslateMessages
} from '../services/agent/prompts/annotation-translate.prompt'
import { completeChat, isLocalEndpoint, isReasoningModel } from '../services/llm/openai.provider'
import { IpcFailure } from '../utils/errors'
import { typedValidatedHandle, typedValidatedHandleAsync } from './helpers'

const targetTypeSchema = z.enum(['listening_transcript', 'reading_paragraph', 'question_option'])
const colorSchema = z.enum(['amber', 'rose', 'teal', 'violet'])

const listQuerySchema = z
  .object({
    targetType: targetTypeSchema.optional(),
    targetIds: z.array(z.string().min(1).max(200)).max(200).optional(),
    paperRef: z.string().min(1).max(200).optional(),
    color: colorSchema.optional(),
    search: z.string().max(200).optional()
  })
  .optional()

const createSchema = z
  .object({
    targetType: targetTypeSchema,
    targetId: z.string().trim().min(1).max(200),
    paperRef: z.string().trim().min(1).max(200),
    paperTitle: z.string().max(300).nullable().optional(),
    startOffset: z.number().int().min(0),
    endOffset: z.number().int().min(1),
    quoteText: z.string().min(1).max(4000),
    color: colorSchema.optional(),
    note: z.string().max(4000).nullable().optional(),
    translation: z.string().max(4000).nullable().optional()
  })
  .refine((v) => v.endOffset > v.startOffset, {
    message: 'endOffset 必须大于 startOffset',
    path: ['endOffset']
  })

const updateSchema = z.object({
  id: z.number().int().positive(),
  color: colorSchema.optional(),
  note: z.string().max(4000).nullable().optional(),
  translation: z.string().max(4000).nullable().optional()
})

const deleteSchema = z.object({
  id: z.number().int().positive()
})

const translateSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  context: z.string().max(4000).nullable().optional(),
  annotationId: z.number().int().positive().optional()
})

const colorLabelsSchema = z.object({
  amber: z.string().trim().min(1).max(24),
  rose: z.string().trim().min(1).max(24),
  teal: z.string().trim().min(1).max(24),
  violet: z.string().trim().min(1).max(24)
})

const TARGET_TYPE_ANNOTATION_ZH = 'annotation_translate'

function hashCacheId(key: string): number {
  const hex = createHash('sha1').update(key).digest('hex').slice(0, 10)
  return Number.parseInt(hex, 16)
}

function stripReasoningBlocks(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
}

function syncAnnotationTranslation(annotationId: number | undefined, translation: string): void {
  if (annotationId === undefined) return
  if (annotationRepo.findById(annotationId)) {
    annotationRepo.update({ id: annotationId, translation })
  }
}

async function translateAnnotationWithAi(input: {
  text: string
  context?: string | null
  annotationId?: number
}): Promise<TextAnnotationTranslateResult> {
  const cleanText = input.text.trim().replace(/\s+/g, ' ').slice(0, 2000)
  if (!cleanText) {
    throw new IpcFailure('VALIDATION', '待翻译文本不能为空')
  }
  const cleanContext = input.context ? input.context.trim().replace(/\s+/g, ' ').slice(0, 4000) : ''
  const cacheKey = `${cleanText}\n${cleanContext}`
  const cacheId = hashCacheId(cacheKey)

  try {
    const cachedRaw = aiAnalysisRepo.findAnyModel(
      TARGET_TYPE_ANNOTATION_ZH,
      cacheId,
      ANNOTATION_TRANSLATE_PROMPT_VERSION
    )
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw) as { key?: string; translation?: string }
      if (
        parsed?.key === cacheKey &&
        typeof parsed.translation === 'string' &&
        parsed.translation.trim().length > 0
      ) {
        const translation = parsed.translation.trim()
        syncAnnotationTranslation(input.annotationId, translation)
        return { translation, cached: true }
      }
    }
  } catch {
    // 忽略损坏的缓存条目，重新请求上游
  }

  const creds = settingsRepo.getAiCredentials()
  if (!creds.apiKey && !isLocalEndpoint(creds.baseUrl)) {
    throw new IpcFailure(
      'NO_API_KEY',
      '尚未配置 AI 模型 API Key，请先在设置中填写 API Key 或本地模型地址'
    )
  }

  const reqId = `annzh_${Date.now()}_${randomUUID().slice(0, 8)}`
  const { signal, release } = bindAgentAbortSignal(reqId)

  let rawResponse: string
  try {
    rawResponse = await withAiSlot(signal, () =>
      completeChat({
        baseUrl: creds.baseUrl,
        apiKey: creds.apiKey,
        model: creds.model,
        messages: buildAnnotationTranslateMessages(cleanText, cleanContext || null),
        temperature: isReasoningModel(creds.model) ? undefined : 0.2,
        maxTokens: 480,
        timeoutMs: 45_000,
        signal
      })
    )
  } catch (error) {
    if (isAborted(error)) {
      throw new IpcFailure('ABORTED', '已取消划句翻译')
    }
    const failure = toAiFailure(error)
    throw failure ?? new IpcFailure('UPSTREAM', '划句翻译失败，请稍后重试')
  } finally {
    release()
  }

  const translation = stripReasoningBlocks(rawResponse).slice(0, 4000)
  if (!translation) {
    throw new IpcFailure('UPSTREAM', 'AI 未返回有效译文，请重试')
  }

  try {
    aiAnalysisRepo.save(
      TARGET_TYPE_ANNOTATION_ZH,
      cacheId,
      ANNOTATION_TRANSLATE_PROMPT_VERSION,
      creds.model,
      JSON.stringify({ key: cacheKey, translation })
    )
  } catch {
    // 缓存写入失败不影响返回译文
  }

  syncAnnotationTranslation(input.annotationId, translation)
  return { translation, cached: false }
}

export function registerAnnotationIpc(): void {
  typedValidatedHandle(
    IPC.ANNOTATION_LIST,
    listQuerySchema,
    '查询文本批注参数不合法',
    (query) => annotationRepo.list(query)
  )

  typedValidatedHandle(
    IPC.ANNOTATION_CREATE,
    createSchema,
    '创建文本批注参数不合法',
    (input) => annotationRepo.create(input)
  )

  typedValidatedHandle(
    IPC.ANNOTATION_UPDATE,
    updateSchema,
    '更新文本批注参数不合法',
    (input) => annotationRepo.update(input)
  )

  typedValidatedHandle(
    IPC.ANNOTATION_DELETE,
    deleteSchema,
    '删除文本批注参数不合法',
    (input) => annotationRepo.delete(input.id)
  )

  typedValidatedHandleAsync(
    IPC.ANNOTATION_TRANSLATE,
    translateSchema,
    '划句翻译参数不合法',
    (input) => translateAnnotationWithAi(input),
    'UNKNOWN'
  )

  typedValidatedHandle(
    IPC.ANNOTATION_COLOR_LABELS_GET,
    z.void(),
    '获取批注颜色标签参数不合法',
    () => annotationRepo.getColorLabels()
  )

  typedValidatedHandle(
    IPC.ANNOTATION_COLOR_LABELS_SET,
    colorLabelsSchema,
    '保存批注颜色标签参数不合法',
    (labels) => annotationRepo.setColorLabels(labels)
  )
}
