import { BrowserWindow } from 'electron'
import { IPC, IPC_EVENTS } from '../../shared/ipc-channels'
import type { UpdateStatus } from '../../shared/types/domain'
import { ipcFail } from '../utils/errors'
import { isMockExamGuardActive } from '../utils/window-guard'
import {
  checkForUpdates,
  downloadUpdate,
  initUpdateService,
  installUpdate
} from '../services/updater/updater.service'
import { typedValidatedHandle, typedValidatedHandleAsync, voidInputSchema } from './helpers'

export function registerUpdateIpc(): void {
  const broadcast = (status: UpdateStatus): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(IPC_EVENTS.UPDATE_STATUS, status)
    }
  }

  typedValidatedHandleAsync(
    IPC.UPDATE_CHECK,
    voidInputSchema,
    '检查更新参数不合法',
    async () => {
      initUpdateService({ onStatus: broadcast })
      return checkForUpdates()
    },
    'UPSTREAM'
  )

  typedValidatedHandleAsync(
    IPC.UPDATE_DOWNLOAD,
    voidInputSchema,
    '下载更新参数不合法',
    async () => {
      initUpdateService({ onStatus: broadcast })
      return downloadUpdate()
    },
    'UPSTREAM'
  )

  typedValidatedHandle(
    IPC.UPDATE_INSTALL,
    voidInputSchema,
    '安装更新参数不合法',
    () => {
      if (isMockExamGuardActive()) {
        ipcFail('CONFLICT', '模考或限时作答进行中，请先交卷或退出考场')
      }
      installUpdate()
    },
    'UPSTREAM'
  )
}
