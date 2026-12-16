import { shell } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { IPC } from '../../shared/ipc-channels'
import { ambientService } from '../services/media/ambient.service'
import { IpcFailure, ipcFail } from '../utils/errors'
import { getUserAmbientDir, invalidateAmbientRoots } from '../utils/paths'
import { typedValidatedHandle, typedValidatedHandleAsync, voidInputSchema } from './helpers'

export function registerAmbientIpc(): void {
  typedValidatedHandle(
    IPC.AMBIENT_LIST,
    voidInputSchema,
    '白噪音列表参数不合法',
    () => ambientService.listTracks(),
    'UNKNOWN'
  )

  typedValidatedHandleAsync(
    IPC.AMBIENT_OPEN_FOLDER,
    voidInputSchema,
    '打开白噪音目录参数不合法',
    async () => {
      try {
        const userDir = getUserAmbientDir()
        if (!existsSync(userDir)) {
          mkdirSync(userDir, { recursive: true })
        }
        const openError = await shell.openPath(userDir)
        if (openError) {
          ipcFail('UNKNOWN', `打开白噪音目录失败：${openError}`)
        }
        invalidateAmbientRoots()
        return { path: userDir }
      } catch (error) {
        if (error instanceof IpcFailure) throw error
        const message = error instanceof Error ? error.message : String(error)
        ipcFail('UNKNOWN', `打开白噪音目录失败：${message}`)
      }
    },
    'UNKNOWN'
  )
}
