import { z } from 'zod'
import { IPC } from '../../shared/ipc-channels'
import { attemptRepo } from '../db/repositories/attempt.repository'
import { paperRepo } from '../db/repositories/paper.repository'
import { ipcFail } from '../utils/errors'
import { typedValidatedHandle } from './helpers'

/**
 * 作答通道。三段式：① Zod 校验入参 → ② 调仓储 → ③ 结构化错误。
 *
 * 安全约定：`attempt:start` 与 `attempt:result` 在未交卷前都拿不到 answerLabel，
 * 答案只随 `attempt:submit` 的返回值一次性下发（见 docs/03 §2.1 答案防作弊）。
 */

const attemptIdInput = z.object({ attemptId: z.number().int().positive() })

const startInput = z.object({
  paperId: z.number().int().positive(),
  mode: z.enum(['mock', 'practice', 'review'])
})

/** 逐题作答：selectedLabel 只允许 A/B/C/D 或 null（null = 未作答） */
const submitAnswerInput = z.object({
  questionId: z.number().int().positive(),
  selectedLabel: z.enum(['A', 'B', 'C', 'D']).nullable(),
  timeSpentMs: z.number().int().min(0).max(86_400_000),
  flagged: z.boolean()
})

const submitInput = z.object({
  attemptId: z.number().int().positive(),
  // 一套卷固定 25 题；给数组设上限，避免异常入参把单次事务撑到几万行
  answers: z.array(submitAnswerInput).max(25)
})

export function registerAttemptIpc(): void {
  typedValidatedHandle(
    IPC.ATTEMPT_START,
    startInput,
    'paperId 与 mode 不合法',
    ({ paperId, mode }) => {
      const detail = paperRepo.findDetail(paperId)
      if (!detail) ipcFail('NOT_FOUND', `试卷 ${paperId} 不存在`)
      const totalCount = detail.paper.questionCount
      if (totalCount === 0) ipcFail('NOT_FOUND', `试卷 ${paperId} 没有题目`)

      const attemptId = attemptRepo.create(paperId, mode, totalCount)
      return { attemptId, totalCount }
    }
  )

  typedValidatedHandle(
    IPC.ATTEMPT_SUBMIT,
    submitInput,
    'attemptId 与 answers 不合法',
    ({ attemptId, answers }) => {
      attemptRepo.submit(attemptId, answers)

      const result = attemptRepo.findResult(attemptId)
      if (!result) ipcFail('NOT_FOUND', `作答 ${attemptId} 的结果不存在`)
      return result
    }
  )

  typedValidatedHandle(
    IPC.ATTEMPT_RESULT,
    attemptIdInput,
    'attemptId 必须为正整数',
    ({ attemptId }) => {
      const result = attemptRepo.findResult(attemptId)
      if (!result) ipcFail('NOT_FOUND', `作答 ${attemptId} 不存在或尚未提交`)
      return result
    }
  )

  typedValidatedHandle(
    IPC.ATTEMPT_ABANDON,
    attemptIdInput,
    'attemptId 必须为正整数',
    ({ attemptId }) => {
      attemptRepo.abandon(attemptId)
    }
  )
}
