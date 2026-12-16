import { z } from 'zod'
import { IPC, IPC_EVENTS } from '../../shared/ipc-channels'
import { mockExamRepo } from '../db/repositories/mock-exam.repository'
import { paperRepo } from '../db/repositories/paper.repository'
import { hydratePaperDetailAudio } from '../services/media/audio-resolver.service'
import { gradeMockSubjectiveTasks } from '../services/agent/mock-subjective-ai.service'
import {
  registerAbortController,
  releaseAbortController,
  toAiFailure
} from '../services/agent/agent-runtime'
import { typedValidatedHandle, typedValidatedHandleAsync } from './helpers'
import { notifyMockFlushDone, setMockExamGuard } from '../utils/window-guard'
import type { MockStartInput } from '../../shared/types/domain'

const voidSchema = z.undefined().optional() as unknown as z.ZodType<void>

const startSchema = z
  .object({
    level: z.enum(['CET4', 'CET6']).optional(),
    sourceType: z.enum(['official', 'composed']).optional(),
    year: z.number().int().min(2000).max(2099).optional(),
    month: z.number().int().min(1).max(12).optional(),
    setNo: z.number().int().min(1).max(10).optional(),
    mode: z.enum(['strict', 'free']).optional(),
    resumeSessionId: z.string().min(1).max(100).optional()
  })
  .superRefine((val, ctx) => {
    if (!val.resumeSessionId) {
      if (!val.level) {
        ctx.addIssue({ code: 'custom', path: ['level'], message: 'level 为必填项' })
      }
      if (!val.sourceType) {
        ctx.addIssue({ code: 'custom', path: ['sourceType'], message: 'sourceType 为必填项' })
      }
      if (!val.mode) {
        ctx.addIssue({ code: 'custom', path: ['mode'], message: 'mode 为必填项' })
      }
    }
  })
  .transform(
    (val): MockStartInput => ({
      level: val.level ?? 'CET6',
      sourceType: val.sourceType ?? 'official',
      mode: val.mode ?? 'strict',
      year: val.year,
      month: val.month,
      setNo: val.setNo,
      resumeSessionId: val.resumeSessionId
    })
  )

const draftAnswerRecordSchema = z
  .record(z.string().max(64), z.string().max(16).nullable())
  .refine((rec) => Object.keys(rec).length <= 200, {
    message: '作答映射条目数不能超过 200'
  })

const draftFlaggedRecordSchema = z
  .record(z.string().max(64), z.boolean())
  .refine((rec) => Object.keys(rec).length <= 200, {
    message: '标记题号条目数不能超过 200'
  })

const draftSchema = z.object({
  currentStage: z.enum(['writing', 'listening', 'reading_translation', 'done']),
  stageElapsedMs: z.object({
    writing: z.number().finite().min(0).max(86_400_000),
    listening: z.number().finite().min(0).max(86_400_000),
    reading_translation: z.number().finite().min(0).max(86_400_000)
  }),
  listeningBufferRemainingSec: z.number().finite().min(0).max(600).optional(),
  listeningAudioTimeSec: z.number().finite().min(0).max(10_800).optional(),
  listeningAudioEnded: z.boolean().optional(),
  writingText: z.string().max(30000),
  translationText: z.string().max(30000),
  listeningAnswers: draftAnswerRecordSchema,
  readingAnswers: draftAnswerRecordSchema,
  flaggedQuestions: draftFlaggedRecordSchema
})

const checkpointSchema = z.object({
  sessionId: z.string().min(1).max(100),
  draft: draftSchema
})

const submitSchema = z.object({
  sessionId: z.string().min(1).max(100),
  draft: draftSchema
})

const sessionIdSchema = z.object({
  sessionId: z.string().min(1).max(100)
})

const gradeSubjectiveSchema = z.object({
  sessionId: z.string().min(1).max(100),
  requestId: z.string().trim().min(1).max(128).optional()
})

const selfScoreSchema = z.object({
  sessionId: z.string().min(1).max(100),
  writingScore: z.number().finite().min(0).max(106.5).nullable().optional(),
  translationScore: z.number().finite().min(0).max(106.5).nullable().optional()
})

const closeGuardSchema = z.object({
  active: z.boolean()
})

export function registerMockExamIpc(): void {
  typedValidatedHandle(
    IPC.MOCK_LIST_PAPERS,
    voidSchema,
    '获取模考大厅概览参数不合法',
    () => mockExamRepo.getLobbyOverview()
  )

  typedValidatedHandle(IPC.MOCK_START, startSchema, '开考全真模考参数不合法', (input) => {
    const payload = mockExamRepo.startSession(input)
    return {
      ...payload,
      listening: hydratePaperDetailAudio(
        payload.listening,
        paperRepo.getAudioSourceMap([payload.listening.paper.id])
      )
    }
  })

  typedValidatedHandle(
    IPC.MOCK_SAVE_CHECKPOINT,
    checkpointSchema,
    '保存模考断点参数不合法',
    ({ sessionId, draft }) => {
      mockExamRepo.saveCheckpoint(sessionId, draft)
    }
  )

  typedValidatedHandle(IPC.MOCK_SUBMIT, submitSchema, '提交全真模考参数不合法', (input) =>
    mockExamRepo.submitSession(input)
  )

  typedValidatedHandle(
    IPC.MOCK_GET_RESULT,
    sessionIdSchema,
    '查询模考成绩单参数不合法',
    ({ sessionId }) => mockExamRepo.getResult(sessionId)
  )

  typedValidatedHandleAsync(
    IPC.MOCK_GRADE_SUBJECTIVE,
    gradeSubjectiveSchema,
    '模考 AI 批改参数不合法',
    async ({ sessionId, requestId }, event) => {
      const sender = event.sender
      const controller = requestId ? registerAbortController(requestId) : undefined
      try {
        return await gradeMockSubjectiveTasks(sessionId, {
          signal: controller?.signal,
          onProgress: (progress) => {
            if (!sender.isDestroyed()) {
              sender.send(IPC_EVENTS.MOCK_GRADE_PROGRESS, progress)
            }
          }
        })
      } catch (err) {
        const failure = toAiFailure(err)
        if (failure) throw failure
        throw err
      } finally {
        if (requestId) releaseAbortController(requestId, controller)
      }
    },
    'UNKNOWN'
  )

  typedValidatedHandle(
    IPC.MOCK_SET_SELF_SCORE,
    selfScoreSchema,
    '模考离线自评分数不合法',
    (input) => mockExamRepo.setSelfScore(input)
  )

  typedValidatedHandle(IPC.MOCK_ABANDON, sessionIdSchema, '放弃模考参数不合法', ({ sessionId }) => {
    mockExamRepo.abandonSession(sessionId)
  })

  typedValidatedHandle(
    IPC.MOCK_SET_CLOSE_GUARD,
    closeGuardSchema,
    '设置模考关闭保护参数不合法',
    ({ active }) => {
      setMockExamGuard(active)
    }
  )

  typedValidatedHandle(IPC.MOCK_FLUSH_ACK, voidSchema, '模考刷新确认参数不合法', () => {
    notifyMockFlushDone()
  })
}
