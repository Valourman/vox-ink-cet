import { app, shell } from 'electron'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { IPC } from '../../shared/ipc-channels'
import type { AppHealth } from '../../shared/types/domain'
import { paperRepo } from '../db/repositories/paper.repository'
import { getAssetRoots, getUserAssetsRoot, invalidateAssetRoots } from '../utils/paths'
import { IpcFailure, ipcFail } from '../utils/errors'
import { typedValidatedHandle, typedValidatedHandleAsync, voidInputSchema } from './helpers'

/**
 * 环境自检通道。
 *
 * dbReady 是真实探测：能查到 papers 表才算就绪（迁移失败时 getDb() 会抛，
 * 这里吞掉并降级为 false，避免自检本身把窗口搞挂）。
 */
function readPaperCount(): number | null {
  try {
    return paperRepo.count()
  } catch (error) {
    console.error('[ipc] 数据库自检失败：', error)
    return null
  }
}

/** 解析真实路径：符号链接、Windows 8.3 短名都会在这里被展开；不存在返回 null */
function realPathOrNull(target: string): string | null {
  try {
    return realpathSync(target)
  } catch {
    return null
  }
}

export function registerAppIpc(): void {
  typedValidatedHandle(IPC.APP_HEALTH, voidInputSchema, '自检参数不合法', (): AppHealth => {
    const paperCount = readPaperCount()
    // 现算：不缓存「哪个根存在」的结论，用户随时可能把素材丢进另一个候选根
    const assetsRoot = getAssetRoots().find((dir) => existsSync(dir)) ?? getUserAssetsRoot()

    return {
      ok: true,
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      platform: process.platform,
      dbReady: paperCount !== null,
      paperCount: paperCount ?? 0,
      assetsRoot,
      assetsRootExists: existsSync(assetsRoot),
      assetsRootRealPath: realPathOrNull(assetsRoot),
      timestamp: new Date().toISOString()
    }
  })

  // 内置素材打包在 app.asar 里（只读、不可打开），这里固定打开用户可写目录，
  // 用户把自定义音频丢进去即可覆盖同名内置素材（resolveAssetFile 用户目录优先）
  // 注意：guard 是同步 try/catch，抓不到 async 的 Promise 拒绝，这里自行兜住
  typedValidatedHandleAsync(
    IPC.APP_OPEN_ASSETS_FOLDER,
    voidInputSchema,
    '打开素材目录参数不合法',
    async () => {
      try {
        const assetsRoot = getUserAssetsRoot()
        if (!existsSync(assetsRoot)) {
          mkdirSync(assetsRoot, { recursive: true })
        }
        const openError = await shell.openPath(assetsRoot)
        if (openError) {
          ipcFail('UNKNOWN', `打开素材目录失败：${openError}`)
        }
        // 用户刚被带到素材目录，接下来很可能往里丢文件：让根目录缓存失效，
        // 下一个解析请求按当前磁盘状态重算
        invalidateAssetRoots()
        return { path: assetsRoot }
      } catch (error) {
        if (error instanceof IpcFailure) throw error
        const message = error instanceof Error ? error.message : String(error)
        ipcFail('UNKNOWN', `打开素材目录失败：${message}`)
      }
    },
    'UNKNOWN'
  )
}
