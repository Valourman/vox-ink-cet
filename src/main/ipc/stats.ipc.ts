import { z } from 'zod'
import { IPC } from '../../shared/ipc-channels'
import { statsRepo } from '../db/repositories/stats.repository'
import { typedValidatedHandle } from './helpers'

/**
 * 统计通道。三段式：① Zod 校验入参 → ② 调仓储 → ③ 结构化错误。
 */

const overviewInput = z
  .object({
    range: z.enum(['7d', '30d', '90d', 'all']),
    mode: z.enum(['mock', 'practice', 'review']).optional()
  })
  .strict()

export function registerStatsIpc(): void {
  typedValidatedHandle(IPC.STATS_OVERVIEW, overviewInput, '入参不合法', ({ range, mode }) =>
    statsRepo.overview(range, mode)
  )
}
