import { z } from 'zod'
import { IPC } from '../../shared/ipc-channels'
import { readingRepo } from '../db/repositories/reading.repository'
import { readingAiService } from '../services/agent/reading-ai.service'
import { runIpcAiStream, toAiFailure } from '../services/agent/agent-runtime'
import { guard } from '../utils/errors'
import { typedValidatedHandle, typedValidatedHandleAsync } from './helpers'
import type {
  ReadingAiExplainResult,
  ReadingAttemptResult,
  ReadingPaperDetail,
  ReadingPaperSummary
} from '../../shared/types/domain'

const listPapersSchema = z
  .object({
    level: z.enum(['CET4', 'CET6', 'all']).optional(),
    year: z.number().int().min(2000).max(2099).optional(),
    status: z.enum(['all', 'practiced', 'unpracticed']).optional(),
    difficulty: z.union([z.literal('all'), z.literal(1), z.literal(2), z.literal(3)]).optional()
  })
  .optional()

const getPaperSchema = z.object({
  paperId: z.number().int().positive(),
  scope: z.enum(['full', 'A', 'B', 'C1', 'C2']).optional()
})

const submitSchema = z.object({
  paperId: z.number().int().positive(),
  scope: z.enum(['full', 'A', 'B', 'C1', 'C2']),
  mode: z.enum(['mock', 'practice']),
  durationMs: z.number().finite().min(0).max(86_400_000),
  startedAt: z.string().max(64).optional(),
  answers: z
    .array(
      z.object({
        questionId: z.number().int().positive(),
        selectedLabel: z.string().max(4).nullable()
      })
    )
    .max(60)
})

const resultSchema = z.object({
  attemptId: z.number().int().positive()
})

const aiExplainSchema = z.object({
  paperId: z.number().int().positive(),
  passageId: z.number().int().positive().optional(),
  questionId: z.number().int().positive().optional(),
  mode: z.enum(['question', 'long_sentence', 'cloze_grammar']),
  selectedText: z.string().max(4000).optional(),
  selectedLabel: z.string().trim().max(8).nullable().optional(),
  requestId: z.string().trim().max(128).optional(),
  forceRefresh: z.boolean().optional()
})

export function registerReadingIpc(): void {
  typedValidatedHandle(
    IPC.READING_LIST_PAPERS,
    listPapersSchema,
    '获取阅读套卷列表参数不合法',
    (filter): ReadingPaperSummary[] => readingRepo.listPapers(filter)
  )

  typedValidatedHandle(
    IPC.READING_GET_PAPER,
    getPaperSchema,
    '获取阅读试卷详情参数不合法',
    ({ paperId, scope }): ReadingPaperDetail => readingRepo.getPaper(paperId, scope ?? 'full')
  )

  typedValidatedHandle(
    IPC.READING_SUBMIT,
    submitSchema,
    '提交阅读答卷参数不合法',
    (input): ReadingAttemptResult => readingRepo.submit(input)
  )

  typedValidatedHandle(
    IPC.READING_RESULT,
    resultSchema,
    '获取阅读作答结果参数不合法',
    ({ attemptId }): ReadingAttemptResult => readingRepo.getResult(attemptId)
  )

  typedValidatedHandleAsync(
    IPC.READING_AI_EXPLAIN,
    aiExplainSchema,
    '阅读 AI 解析参数不合法',
    async (input, event): Promise<ReadingAiExplainResult> => {
      const reqId = input.requestId || `read_${input.paperId}_${input.mode}_${Date.now()}`

      try {
        if (!input.forceRefresh) {
          const cached = guard(() => readingAiService.getCached(input), 'DB')
          if (cached) {
            return {
              requestId: reqId,
              cached: true,
              cachedContent: cached.content,
              ...(cached.fallbackModel ? { fallbackModel: cached.fallbackModel } : {})
            }
          }
        }

        runIpcAiStream(event.sender, reqId, (push, signal) =>
          readingAiService.runExplain(input, reqId, push, signal)
        )

        return { requestId: reqId, cached: false }
      } catch (err) {
        const failure = toAiFailure(err)
        if (failure) throw failure
        throw err
      }
    },
    'UNKNOWN'
  )
}
