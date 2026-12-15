import { BrowserWindow, ipcMain } from 'electron'
import { IPC } from '../../shared/ipc-channels'
import { guard, guardAsync, ipcFail } from '../utils/errors'
import { isMockExamGuardActive } from '../utils/window-guard'
import {
  exportDatabaseBackup,
  exportVocabCsv,
  exportWrongBookMarkdown,
  importDatabaseBackup,
  relaunchApplication
} from '../services/data/backup.service'

export function registerDataIpc(): void {
  ipcMain.handle(IPC.DATA_EXPORT_BACKUP, (event) =>
    guardAsync(() => exportDatabaseBackup(BrowserWindow.fromWebContents(event.sender)), 'UNKNOWN')
  )

  ipcMain.handle(IPC.DATA_IMPORT_BACKUP, (event) =>
    guardAsync(() => {
      if (isMockExamGuardActive()) {
        ipcFail('CONFLICT', '模考或限时作答进行中，请先交卷或退出考场')
      }
      return importDatabaseBackup(BrowserWindow.fromWebContents(event.sender))
    }, 'UNKNOWN')
  )

  ipcMain.handle(IPC.DATA_EXPORT_VOCAB_CSV, (event) =>
    guardAsync(() => exportVocabCsv(BrowserWindow.fromWebContents(event.sender)), 'UNKNOWN')
  )

  ipcMain.handle(IPC.DATA_EXPORT_WRONGBOOK_MD, (event) =>
    guardAsync(
      () => exportWrongBookMarkdown(BrowserWindow.fromWebContents(event.sender)),
      'UNKNOWN'
    )
  )

  ipcMain.handle(IPC.DATA_RELAUNCH, () =>
    guard(() => {
      if (isMockExamGuardActive()) {
        ipcFail('CONFLICT', '模考或限时作答进行中，请先交卷或退出考场')
      }
      setTimeout(() => relaunchApplication(), 150)
    }, 'UNKNOWN')
  )
}
