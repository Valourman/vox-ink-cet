import { ipcMain } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/ipc-channels'
import { paperRepo } from '../db/repositories/paper.repository'
import { hydratePaperDetailAudio } from '../services/media/audio-resolver.service'
import { guard, ipcFail } from '../utils/errors'
import { parseOrFail, typedValidatedHandle } from './helpers'

/**
 * 试卷通道。三段式：① Zod 校验入参 → ② 调仓储 → ③ 结构化错误。
 * 注意 paper:detail 的返回体不含 answerLabel，答案只在交卷后出现。
 */

const detailInput = z.object({ paperId: z.number().int().positive() })

const listLoopHistoryInput = z
  .object({
    limit: z.number().int().positive().max(200).optional()
  })
  .optional()

const recordLoopInput = z
  .object({
    paperId: z.number().int().positive(),
    section: z.string().trim().min(1).max(16),
    startMs: z.number().int().min(0),
    endMs: z.number().int().positive(),
    excerptEn: z.string().trim().min(1).max(4000),
    excerptZh: z.string().trim().max(4000).nullable().optional()
  })
  .refine((v) => v.endMs > v.startMs, { message: 'endMs 必须大于 startMs', path: ['endMs'] })

const deleteLoopInput = z.object({ id: z.number().int().positive() })

export function registerPaperIpc(): void {
  ipcMain.handle(IPC.PAPER_LIST, () => guard(() => paperRepo.list()))

  ipcMain.handle(IPC.PAPER_DETAIL, (_event, raw: unknown) =>
    guard(() => {
      const { paperId } = parseOrFail(detailInput, raw, 'paperId 必须为正整数')
      const detail = paperRepo.findDetail(paperId)
      if (!detail) ipcFail('NOT_FOUND', `试卷 ${paperId} 不存在`)
      return hydratePaperDetailAudio(detail, paperRepo.getAudioSourceMap([detail.paper.id]))
    })
  )

  typedValidatedHandle(
    IPC.PAPER_LIST_LOOP_HISTORY,
    listLoopHistoryInput,
    '循环足迹查询参数不合法',
    (input) => paperRepo.listLoopHistory(input?.limit)
  )

  typedValidatedHandle(
    IPC.PAPER_RECORD_LOOP,
    recordLoopInput,
    '记录循环足迹参数不合法',
    (input) => {
      const meta = paperRepo.findMetaById(input.paperId)
      if (!meta) ipcFail('NOT_FOUND', `试卷 ${input.paperId} 不存在`)
      return paperRepo.recordLoop(input)
    }
  )

  typedValidatedHandle(
    IPC.PAPER_DELETE_LOOP,
    deleteLoopInput,
    'id 必须为正整数',
    (input) => paperRepo.deleteLoop(input.id)
  )
}
