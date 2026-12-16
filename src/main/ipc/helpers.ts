import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { IpcInvokeChannel, IpcInvokeMap } from '../../shared/ipc-contract'
import { guard, guardAsync, ipcFail, type IpcErrorCode } from '../utils/errors'

/**
 * IPC handler 统一装配：编译期绑定 `IpcInvokeMap` + 运行期强制 Zod 校验 + 结构化错误。
 *
 * 所有通过辅助函数注册的通道必须同时满足：
 * 1. 通道名与入参/出参类型受 `IpcInvokeMap` 编译期约束；
 * 2. 运行期强制经 `parseOrFail` 完成 Zod 校验，失败统一抛 `[VALIDATION]`；
 * 3. 未分类异常统一经 `guard` / `guardAsync` 按 `fallback` 归类。
 */

/** 无入参（`input: void`）通道复用的空入参 Zod schema */
export const voidInputSchema: z.ZodType<void> = z
  .undefined()
  .optional() as unknown as z.ZodType<void>

/** Zod 校验失败 → `[VALIDATION] 提示（字段: 原因）` */
export function parseOrFail<T>(schema: z.ZodType<T>, raw: unknown, hint: string): T {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const reason = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
      .join('; ')
    ipcFail('VALIDATION', `${hint}（${reason}）`)
  }
  return parsed.data
}

/** 端到端强类型同步 handler：编译期绑定 `IpcInvokeMap`，运行期强制 Zod 校验入参 */
export function typedValidatedHandle<K extends IpcInvokeChannel>(
  channel: K,
  schema: z.ZodType<IpcInvokeMap[K]['input']>,
  hint: string,
  handler: (
    input: IpcInvokeMap[K]['input'],
    event: IpcMainInvokeEvent
  ) => IpcInvokeMap[K]['output'],
  fallback: IpcErrorCode = 'DB'
): void {
  ipcMain.handle(channel, (event, raw: unknown) =>
    guard(() => handler(parseOrFail(schema, raw, hint), event), fallback)
  )
}

/** 端到端强类型异步 handler：编译期绑定 `IpcInvokeMap`，运行期强制 Zod 校验入参 */
export function typedValidatedHandleAsync<K extends IpcInvokeChannel>(
  channel: K,
  schema: z.ZodType<IpcInvokeMap[K]['input']>,
  hint: string,
  handler: (
    input: IpcInvokeMap[K]['input'],
    event: IpcMainInvokeEvent
  ) => Promise<IpcInvokeMap[K]['output']>,
  fallback: IpcErrorCode = 'DB'
): void {
  ipcMain.handle(channel, (event, raw: unknown) =>
    guardAsync(() => handler(parseOrFail(schema, raw, hint), event), fallback)
  )
}
