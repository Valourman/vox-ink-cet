import { BrowserWindow } from 'electron'
import { IPC } from '../../shared/ipc-channels'
import { ipcFail } from '../utils/errors'
import { isMockExamGuardActive } from '../utils/window-guard'
import {
  exportDatabaseBackup,
  exportVocabCsv,
  exportWrongBookMarkdown,
  importDatabaseBackup,
  relaunchApplication
} from '../services/data/backup.service'
import { typedValidatedHandle, typedValidatedHandleAsync, voidInputSchema } from './helpers'

export function registerDataIpc(): void {
  typedValidatedHandleAsync(
    IPC.DATA_EXPORT_BACKUP,
    voidInputSchema,
    '导出备份参数不合法',
    (_input, event) => exportDatabaseBackup(BrowserWindow.fromWebContents(event.sender)),
    'UNKNOWN'
  )

  typedValidatedHandleAsync(
    IPC.DATA_IMPORT_BACKUP,
    voidInputSchema,
    '导入备份参数不合法',
    (_input, event) => {
      if (isMockExamGuardActive()) {
        ipcFail('CONFLICT', '模考或限时作答进行中，请先交卷或退出考场')
      }
      return importDatabaseBackup(BrowserWindow.fromWebContents(event.sender))
    },
    'UNKNOWN'
  )

  typedValidatedHandleAsync(
    IPC.DATA_EXPORT_VOCAB_CSV,
    voidInputSchema,
    '导出词汇参数不合法',
    (_input, event) => exportVocabCsv(BrowserWindow.fromWebContents(event.sender)),
    'UNKNOWN'
  )

  typedValidatedHandleAsync(
    IPC.DATA_EXPORT_WRONGBOOK_MD,
    voidInputSchema,
    '导出错题参数不合法',
    (_input, event) => exportWrongBookMarkdown(BrowserWindow.fromWebContents(event.sender)),
    'UNKNOWN'
  )

  typedValidatedHandle(
    IPC.DATA_RELAUNCH,
    voidInputSchema,
    '重启参数不合法',
    () => {
      if (isMockExamGuardActive()) {
        ipcFail('CONFLICT', '模考或限时作答进行中，请先交卷或退出考场')
      }
      setTimeout(() => relaunchApplication(), 150)
    },
    'UNKNOWN'
  )
}
