import { z } from 'zod'
import { IPC } from '../../shared/ipc-channels'
import { dictationRepo } from '../db/repositories/dictation.repository'
import { typedValidatedHandle } from './helpers'

const submitInputSchema = z
  .object({
    transcriptId: z.number().int().positive(),
    paperId: z.number().int().positive(),
    section: z.enum(['A', 'B', 'C']),
    inputText: z.string().max(2000),
    score: z.number().min(0).max(1),
    passed: z.boolean()
  })
  .strict()

const statsInputSchema = z
  .object({
    paperId: z.number().int().positive()
  })
  .strict()

export function registerDictationIpc(): void {
  typedValidatedHandle(IPC.DICTATION_SUBMIT, submitInputSchema, '听写提交参数不合法', (input) =>
    dictationRepo.submit(input)
  )

  typedValidatedHandle(IPC.DICTATION_STATS, statsInputSchema, '听写统计参数不合法', ({ paperId }) =>
    dictationRepo.getStats(paperId)
  )
}
