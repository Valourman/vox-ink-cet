import { BrowserWindow, ipcMain } from 'electron'
import { IPC, IPC_EVENTS } from '../../shared/ipc-channels'
import type { UpdateStatus } from '../../shared/types/domain'
import { guard, guardAsync, ipcFail } from '../utils/errors'
import { isMockExamGuardActive } from '../utils/window-guard'
import {
  checkForUpdates,
  downloadUpdate,
  initUpdateService,
  installUpdate
} from '../services/updater/updater.service'

export function registerUpdateIpc(): void {
  const broadcast = (status: UpdateStatus): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(IPC_EVENTS.UPDATE_STATUS, status)
    }
  }

  ipcMain.handle(IPC.UPDATE_CHECK, () =>
    guardAsync(async () => {
      initUpdateService({ onStatus: broadcast })
      return checkForUpdates()
    }, 'UPSTREAM')
  )

  ipcMain.handle(IPC.UPDATE_DOWNLOAD, () =>
    guardAsync(async () => {
      initUpdateService({ onStatus: broadcast })
      return downloadUpdate()
    }, 'UPSTREAM')
  )

  ipcMain.handle(IPC.UPDATE_INSTALL, () =>
    guard(() => {
      if (isMockExamGuardActive()) {
        ipcFail('CONFLICT', '模考或限时作答进行中，请先交卷或退出考场')
      }
      installUpdate()
    }, 'UPSTREAM')
  )
}
