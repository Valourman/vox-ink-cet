import { ipcMain } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/ipc-channels'
import { settingsRepo } from '../db/repositories/settings.repository'
import { guard, ipcFail } from '../utils/errors'
import { parseOrFail } from './helpers'
import type { AiConfigInput } from '../../shared/types/domain'

/**
 * `settings:set` 的直写白名单。
 *
 * 只有不需要额外处理（加密、净化、类型转换）的键才允许走这条通用通道：
 * `ai.apiKey` 必须经 `settings:setAiConfig` 的 encryptSecret 路径落库，
 * 否则渲染层可写入明文密钥，也能塞任意 key 把 settings 表当键值存储用。
 */
const DIRECT_WRITABLE_KEYS = new Set([
  'ai.baseUrl',
  'ai.model',
  'ai.temperature',
  'ai.visionModel',
  'ai.visionBaseUrl',
  'vocab.activeBook',
  'vocab.dailyNewLimit',
  'wrongbook.strictClearMode'
])
const UI_KEY_RE = /^ui\.[a-zA-Z0-9._-]+$/
const MAX_KEY_LENGTH = 64
const MAX_UI_VALUE_LENGTH = 16384

function validateHttpUrlReason(raw: string, fieldName: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return `${fieldName} 不是合法的 URL`
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return `${fieldName} 仅支持 http/https 协议`
  }
  return null
}

function assertValidHttpUrl(raw: string, fieldName: string): void {
  const err = validateHttpUrlReason(raw, fieldName)
  if (err) ipcFail('VALIDATION', err)
}

const settingsGetSchema = z
  .object({
    key: z.string().min(1).max(MAX_KEY_LENGTH)
  })
  .superRefine(({ key }, ctx) => {
    if (key === 'ai.apiKey' || key === 'ai.visionApiKey') {
      ctx.addIssue({
        code: 'custom',
        path: ['key'],
        message: `${key} 不允许直读，请使用 settings:getPublicAiConfig`
      })
    }
  })

const settingsSetSchema = z
  .object({
    key: z.string().min(1).max(MAX_KEY_LENGTH),
    value: z.string().max(MAX_UI_VALUE_LENGTH)
  })
  .superRefine(({ key, value }, ctx) => {
    if (key === 'ai.apiKey' || key === 'ai.visionApiKey') {
      ctx.addIssue({
        code: 'custom',
        path: ['key'],
        message: `${key} 不允许直写，请使用 settings:setAiConfig`
      })
      return
    }

    const isUiKey = UI_KEY_RE.test(key)
    if (!DIRECT_WRITABLE_KEYS.has(key) && !isUiKey) {
      ctx.addIssue({
        code: 'custom',
        path: ['key'],
        message: `不允许写入设置项：${key}`
      })
      return
    }

    if (key === 'ai.baseUrl' || key === 'ai.visionBaseUrl') {
      if (value.length > 512) {
        ctx.addIssue({
          code: 'custom',
          path: ['value'],
          message: `${key} 长度不能超过 512`
        })
        return
      }
      const urlErr = validateHttpUrlReason(value, key)
      if (urlErr) {
        ctx.addIssue({ code: 'custom', path: ['value'], message: urlErr })
      }
      return
    }

    if (key === 'ai.model' || key === 'ai.visionModel') {
      const limit = key === 'ai.visionModel' ? 512 : 128
      if (value.length > limit) {
        ctx.addIssue({
          code: 'custom',
          path: ['value'],
          message: `${key} 长度不能超过 ${limit}`
        })
      }
      return
    }

    if (key === 'ai.temperature') {
      const trimmed = value.trim()
      const num = Number(trimmed)
      if (!trimmed || !Number.isFinite(num) || num < 0 || num > 2) {
        ctx.addIssue({
          code: 'custom',
          path: ['value'],
          message: 'ai.temperature 必须是 0 到 2 之间的有限数字'
        })
      }
      return
    }

    if (key === 'vocab.dailyNewLimit') {
      const trimmed = value.trim()
      const num = Number(trimmed)
      if (!/^\d+$/.test(trimmed) || !Number.isInteger(num) || num < 5 || num > 200) {
        ctx.addIssue({
          code: 'custom',
          path: ['value'],
          message: 'vocab.dailyNewLimit 必须是 5 到 200 之间的整数'
        })
      }
      return
    }

    if (key === 'vocab.activeBook' && value.length > 64) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'vocab.activeBook 长度不能超过 64'
      })
      return
    }

    if (key === 'wrongbook.strictClearMode' && value !== 'true' && value !== 'false') {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: "wrongbook.strictClearMode 必须是 'true' 或 'false'"
      })
    }
  })

const aiConfigInputSchema = z.object({
  baseUrl: z.string().max(512).optional(),
  apiKey: z.string().max(512).optional(),
  model: z.string().max(128).optional(),
  temperature: z.number().finite().min(0).max(2).optional(),
  visionModel: z.string().max(512).optional(),
  visionBaseUrl: z.string().max(512).optional(),
  visionApiKey: z.string().max(512).optional()
})

export function registerSettingsIpc(): void {
  ipcMain.handle(IPC.SETTINGS_GET, (_e, raw: unknown) =>
    guard(() => {
      const { key } = parseOrFail(settingsGetSchema, raw, 'settings:get 参数不合法')
      return settingsRepo.get(key)
    })
  )

  ipcMain.handle(IPC.SETTINGS_SET, (_e, raw: unknown) =>
    guard(() => {
      const { key, value } = parseOrFail(settingsSetSchema, raw, 'settings:set 参数不合法')
      settingsRepo.set(key, value)
    })
  )

  ipcMain.handle(IPC.SETTINGS_GET_PUBLIC_AI_CONFIG, () =>
    guard(() => settingsRepo.getPublicAiConfig())
  )

  ipcMain.handle(IPC.SETTINGS_SET_AI_CONFIG, (_e, raw: unknown) =>
    guard(() => {
      const input: AiConfigInput = parseOrFail(aiConfigInputSchema, raw, 'AI 配置参数不合法')
      if (input.baseUrl !== undefined) {
        assertValidHttpUrl(input.baseUrl, 'baseUrl')
      }
      if (input.visionBaseUrl !== undefined) {
        assertValidHttpUrl(input.visionBaseUrl, 'visionBaseUrl')
      }
      settingsRepo.setAiConfig(input)
      return settingsRepo.getPublicAiConfig()
    })
  )
}
