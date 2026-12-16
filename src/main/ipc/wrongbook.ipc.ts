import { z } from 'zod'
import { IPC } from '../../shared/ipc-channels'
import { paperRepo } from '../db/repositories/paper.repository'
import { wrongBookRepo } from '../db/repositories/wrongbook.repository'
import { hydrateWrongBookAudio } from '../services/media/audio-resolver.service'
import { typedValidatedHandle } from './helpers'

/**
 * 全科错题本通道。三段式：① Zod 校验入参 → ② 调仓储 → ③ 结构化错误。
 * 复习场景允许下发 answerLabel（作答前的防作弊约束不在此列）。
 */

const voidSchema = z.undefined().optional() as unknown as z.ZodType<void>

const mastered = z.union([z.literal(0), z.literal(1), z.literal(2)])

const listInput = z
  .object({
    level: z.enum(['CET4', 'CET6']).optional(),
    mastered: mastered.optional(),
    tag: z.string().max(32).optional(),
    section: z.enum(['A', 'B', 'C']).optional(),
    limit: z.number().int().nonnegative().max(500).optional(),
    offset: z.number().int().nonnegative().optional()
  })
  .strict()
  .optional()

const patchInput = z
  .object({
    mastered: mastered.optional(),
    note: z.string().max(2000).nullable().optional(),
    tags: z.array(z.string().max(20)).max(10).optional(),
    upsert: z.boolean().optional(),
    source: z.enum(['manual', 'review']).optional()
  })
  .strict()
  .refine(
    (p) => p.mastered !== undefined || p.note !== undefined || p.tags !== undefined,
    { message: 'patch 至少需要 mastered / note / tags 中的一个字段' }
  )

const updateInput = z
  .object({
    questionId: z.number().int().positive(),
    patch: patchInput
  })
  .strict()

const addBatchInput = z
  .object({
    questionIds: z.array(z.number().int().positive()).min(1).max(25),
    defaultTag: z.string().trim().min(1).max(20).optional()
  })
  .strict()

const listReadingInput = z
  .object({
    level: z.enum(['CET4', 'CET6']).optional(),
    section: z.enum(['A', 'B', 'C1', 'C2', 'C']).optional(),
    mastered: mastered.optional(),
    year: z.number().int().min(2000).max(2099).optional(),
    tag: z.string().max(20).optional(),
    source: z.enum(['reading', 'mock']).optional(),
    limit: z.number().int().nonnegative().max(500).optional(),
    offset: z.number().int().nonnegative().optional()
  })
  .strict()
  .optional()

const readingPatchInput = z
  .object({
    mastered: mastered.optional(),
    note: z.string().max(2000).nullable().optional(),
    tags: z.array(z.string().max(20)).max(10).optional(),
    incrementReview: z.boolean().optional(),
    source: z.enum(['manual', 'review']).optional()
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'patch 至少需要一个字段' })

const updateReadingInput = z
  .object({
    questionId: z.number().int().positive(),
    patch: readingPatchInput
  })
  .strict()

const addReadingBatchInput = z
  .object({
    questionIds: z.array(z.number().int().positive()).min(1).max(60),
    defaultTag: z.string().trim().min(1).max(20).optional()
  })
  .strict()

const listWtInput = z
  .object({
    taskType: z.enum(['writing', 'translation']).optional(),
    level: z.enum(['CET4', 'CET6']).optional(),
    status: mastered.optional(),
    onlyLowScore: z.boolean().optional(),
    onlyGraded: z.boolean().optional(),
    tag: z.string().max(20).optional(),
    limit: z.number().int().nonnegative().max(500).optional(),
    offset: z.number().int().nonnegative().optional()
  })
  .strict()
  .optional()

const wtPatchInput = z
  .object({
    status: mastered.optional(),
    note: z.string().max(2000).nullable().optional(),
    tags: z.array(z.string().max(20)).max(10).optional()
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'patch 至少需要一个字段' })

const updateWtInput = z
  .object({
    submissionId: z.number().int().positive(),
    patch: wtPatchInput
  })
  .strict()

const recordReviewInput = z
  .object({
    subject: z.enum(['listening', 'reading']),
    count: z.number().int().nonnegative().max(500),
    correctCount: z.number().int().nonnegative().max(500),
    durationMs: z.number().finite().min(0).max(7_200_000).optional()
  })
  .strict()
  .refine((d) => d.correctCount <= d.count, {
    message: 'correctCount 不能大于 count',
    path: ['correctCount']
  })

export function registerWrongBookIpc(): void {
  typedValidatedHandle(IPC.WRONGBOOK_LIST, listInput, 'WrongBookQuery 不合法', (q) => {
    const items = wrongBookRepo.list(q ?? {})
    const paperIds = items.map((it) => it.paperId).filter((id): id is number => id !== undefined)
    return hydrateWrongBookAudio(items, paperRepo.getAudioSourceMap(paperIds))
  })

  typedValidatedHandle(
    IPC.WRONGBOOK_UPDATE,
    updateInput,
    'questionId 与 patch 不合法',
    ({ questionId, patch }) => {
      wrongBookRepo.update(questionId, patch)
    }
  )

  typedValidatedHandle(
    IPC.WRONGBOOK_ADD_BATCH,
    addBatchInput,
    'questionIds 与 defaultTag 不合法',
    ({ questionIds, defaultTag }) => wrongBookRepo.addBatch(questionIds, defaultTag)
  )

  typedValidatedHandle(IPC.WRONGBOOK_SUMMARY, voidSchema, '错题本概览参数不合法', () =>
    wrongBookRepo.getSummary()
  )

  typedValidatedHandle(
    IPC.WRONGBOOK_LIST_READING,
    listReadingInput,
    'ReadingWrongBookFilter 不合法',
    (filter) => wrongBookRepo.listReading(filter)
  )

  typedValidatedHandle(
    IPC.WRONGBOOK_UPDATE_READING,
    updateReadingInput,
    '阅读错题 questionId 与 patch 不合法',
    ({ questionId, patch }) => {
      wrongBookRepo.updateReading(questionId, patch)
    }
  )

  typedValidatedHandle(
    IPC.WRONGBOOK_ADD_READING_BATCH,
    addReadingBatchInput,
    '阅读错题 questionIds 与 defaultTag 不合法',
    ({ questionIds, defaultTag }) => wrongBookRepo.addReadingBatch(questionIds, defaultTag)
  )

  typedValidatedHandle(IPC.WRONGBOOK_LIST_WT, listWtInput, 'WtReviewFilter 不合法', (filter) =>
    wrongBookRepo.listWtReviews(filter)
  )

  typedValidatedHandle(
    IPC.WRONGBOOK_UPDATE_WT,
    updateWtInput,
    '写译复盘 submissionId 与 patch 不合法',
    ({ submissionId, patch }) => {
      wrongBookRepo.updateWtReview(submissionId, patch)
    }
  )

  typedValidatedHandle(
    IPC.WRONGBOOK_RECORD_REVIEW,
    recordReviewInput,
    '错题复习记录参数不合法',
    (input) => {
      wrongBookRepo.recordReview(input)
    }
  )
}
