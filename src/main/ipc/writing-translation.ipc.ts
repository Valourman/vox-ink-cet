import { z } from 'zod'
import { IPC, IPC_EVENTS } from '../../shared/ipc-channels'
import { wtSubmissionRepo } from '../db/repositories/writing-translation.repository'
import {
  getWtSetById,
  getWtVocabAndStrategy,
  listWtSets
} from '../services/writing-translation/dataset.service'
import { wtAiService } from '../services/agent/writing-translation-ai.service'
import { recognizeHandwritingImage } from '../services/agent/handwriting-ocr.service'
import { runIpcAiStream, toAiFailure } from '../services/agent/agent-runtime'
import {
  startLanUploadSession,
  stopLanUploadSession
} from '../services/handwriting/lan-upload.service'
import { guard, ipcFail } from '../utils/errors'
import { typedValidatedHandle, typedValidatedHandleAsync } from './helpers'
import type { WtLanImagePayload } from '../../shared/types/domain'

const voidSchema = z.undefined().optional() as unknown as z.ZodType<void>

const setKeySchema = z.object({
  setKey: z.string().trim().min(1).max(32)
})

const listSubmissionsSchema = z.object({
  setKey: z.string().trim().min(1).max(32),
  taskType: z.enum(['writing', 'translation'])
})

const saveSubmissionSchema = z.object({
  id: z.number().int().positive().optional(),
  setKey: z.string().trim().min(1).max(32),
  taskType: z.enum(['writing', 'translation']),
  content: z.string().max(20000),
  wordCount: z.number().int().min(0).max(50000),
  durationMs: z.number().int().min(0).max(86400000)
})

const deleteSubmissionSchema = z.object({
  id: z.number().int().positive()
})

const aiCoachSchema = z.object({
  setKey: z.string().trim().min(1).max(32),
  taskType: z.enum(['writing', 'translation']),
  mode: z.enum(['outline', 'grade', 'polish', 'chat']),
  userText: z.string().max(20000).optional(),
  submissionId: z.number().int().positive().optional(),
  question: z.string().max(4000).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(8000)
      })
    )
    .max(20)
    .optional(),
  requestId: z.string().trim().max(128).optional(),
  forceRefresh: z.boolean().optional()
})

const ocrImageSchema = z.object({
  imageDataUrl: z.string().min(32).max(15 * 1024 * 1024),
  taskType: z.enum(['writing', 'translation']).optional(),
  setKey: z.string().trim().max(32).optional(),
  requestId: z.string().trim().max(128).optional()
})

const stopLanUploadSchema = z
  .object({
    sessionId: z.string().max(64).optional()
  })
  .optional()

export function registerWritingTranslationIpc(): void {
  typedValidatedHandle(IPC.WT_LIST_SETS, voidSchema, '获取写作翻译套卷列表参数不合法', () =>
    listWtSets()
  )

  typedValidatedHandle(IPC.WT_GET_SET, setKeySchema, '获取写作翻译套卷参数不合法', ({ setKey }) => {
    const detail = getWtSetById(setKey)
    if (!detail) {
      ipcFail('NOT_FOUND', `未找到写作翻译套卷：${setKey}`)
    }
    return detail
  })

  typedValidatedHandle(IPC.WT_GET_VOCAB_GUIDE, voidSchema, '获取写作翻译词汇指南参数不合法', () =>
    getWtVocabAndStrategy()
  )

  typedValidatedHandle(
    IPC.WT_SAVE_SUBMISSION,
    saveSubmissionSchema,
    '保存写作翻译作答参数不合法',
    (input) => wtSubmissionRepo.save(input)
  )

  typedValidatedHandle(
    IPC.WT_LIST_SUBMISSIONS,
    listSubmissionsSchema,
    '查询写作翻译历史参数不合法',
    ({ setKey, taskType }) => wtSubmissionRepo.listBySet(setKey, taskType)
  )

  typedValidatedHandle(
    IPC.WT_DELETE_SUBMISSION,
    deleteSubmissionSchema,
    '删除作答记录参数不合法',
    ({ id }) => {
      wtSubmissionRepo.remove(id)
    }
  )

  typedValidatedHandleAsync(
    IPC.WT_AI_COACH,
    aiCoachSchema,
    'AI 写作翻译指导参数不合法',
    async (input, event) => {
      const reqId =
        input.requestId || `wt_${input.setKey}_${input.taskType}_${input.mode}_${Date.now()}`

      try {
        if (input.mode === 'outline' && !input.forceRefresh) {
          const cached = guard(
            () => wtAiService.getCachedOutline(input.setKey, input.taskType),
            'DB'
          )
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
          wtAiService.runCoach(input, reqId, push, { signal })
        )

        return {
          requestId: reqId,
          cached: false
        }
      } catch (err) {
        const failure = toAiFailure(err)
        if (failure) throw failure
        throw err
      }
    },
    'UNKNOWN'
  )

  typedValidatedHandleAsync(
    IPC.WT_OCR_IMAGE,
    ocrImageSchema,
    '手写识图参数不合法',
    async (input) => {
      try {
        return await recognizeHandwritingImage(input)
      } catch (err) {
        const failure = toAiFailure(err)
        if (failure) throw failure
        throw err
      }
    },
    'UNKNOWN'
  )

  typedValidatedHandleAsync(
    IPC.WT_START_LAN_UPLOAD,
    voidSchema,
    '启动局域网传图参数不合法',
    (_input, event) =>
      startLanUploadSession((payload: WtLanImagePayload) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send(IPC_EVENTS.WT_LAN_IMAGE_RECEIVED, payload)
        }
      }),
    'UNKNOWN'
  )

  typedValidatedHandle(
    IPC.WT_STOP_LAN_UPLOAD,
    stopLanUploadSchema,
    '停止局域网传图参数不合法',
    (parsed) => {
      stopLanUploadSession(parsed?.sessionId)
    },
    'UNKNOWN'
  )
}
