import { writeFile } from 'node:fs/promises'
import { app, dialog, type BrowserWindow } from 'electron'
import { formatLocalDate } from '../../../shared/date'
import type { DataBackupImportResult, DataExportResult } from '../../../shared/types/domain'
import { dataRepo } from '../../db/repositories/data.repository'
import { wrongBookRepo } from '../../db/repositories/wrongbook.repository'
import { setMockExamGuard } from '../../utils/window-guard'
import { stopLanUploadSession } from '../handwriting/lan-upload.service'

const EXPORT_PAGE_SIZE = 500

function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value)
  const flattened = raw.replace(/\r?\n/g, ' ')
  // 中和电子表格公式注入（Excel / LibreOffice / Google Sheets）
  const neutralized = /^[\t\r ]*[=+\-@]/.test(flattened) ? `'${flattened}` : flattened
  const escaped = neutralized.replace(/"/g, '""')
  return `"${escaped}"`
}

function fetchAllPages<T>(fetchPage: (limit: number, offset: number) => T[]): T[] {
  const all: T[] = []
  let offset = 0
  for (;;) {
    const batch = fetchPage(EXPORT_PAGE_SIZE, offset)
    if (batch.length === 0) break
    all.push(...batch)
    if (batch.length < EXPORT_PAGE_SIZE) break
    offset += batch.length
  }
  return all
}

export async function exportDatabaseBackup(
  win?: BrowserWindow | null
): Promise<DataExportResult> {
  const options: Electron.SaveDialogOptions = {
    title: '备份本地学习数据库',
    defaultPath: `声墨四六级备份-${formatLocalDate()}.db`,
    filters: [{ name: 'SQLite 数据库文件', extensions: ['db'] }]
  }
  const result = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options)

  if (result.canceled || !result.filePath) {
    return { canceled: true }
  }

  const sizeBytes = await dataRepo.backupToFile(result.filePath)
  return {
    canceled: false,
    filePath: result.filePath,
    sizeBytes
  }
}

export async function importDatabaseBackup(
  win?: BrowserWindow | null
): Promise<DataBackupImportResult> {
  const options: Electron.OpenDialogOptions = {
    title: '选择声墨四六级数据库备份文件',
    properties: ['openFile'],
    filters: [{ name: 'SQLite 数据库文件', extensions: ['db'] }]
  }
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options)

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true, restored: false, requiresReenterApiKey: false }
  }

  const sourcePath = result.filePaths[0]!
  await dataRepo.restoreFromFile(sourcePath)
  return {
    canceled: false,
    restored: true,
    filePath: sourcePath,
    requiresReenterApiKey: true
  }
}

export async function exportVocabCsv(win?: BrowserWindow | null): Promise<DataExportResult> {
  const rows = dataRepo.listAllVocabForExport()
  const options: Electron.SaveDialogOptions = {
    title: '导出个人生词本（Anki 兼容 CSV）',
    defaultPath: `声墨四六级生词本-${formatLocalDate()}.csv`,
    filters: [{ name: 'CSV 表格文件 (UTF-8)', extensions: ['csv'] }]
  }
  const result = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options)

  if (result.canceled || !result.filePath) {
    return { canceled: true }
  }

  const header = ['Word', 'Phonetic', 'Definition', 'Context', 'Reps', 'IntervalDays', 'NextDueAt']
  const lines = [
    header.map(csvCell).join(','),
    ...rows.map((r) =>
      [
        r.word,
        r.phonetic ?? '',
        r.definition,
        r.sourceContext ?? '',
        r.srsReps,
        r.srsIntervalDays,
        r.srsDueAt ?? ''
      ]
        .map(csvCell)
        .join(',')
    )
  ]
  const content = '\uFEFF' + lines.join('\r\n') + '\r\n'
  await writeFile(result.filePath, content, 'utf8')
  return {
    canceled: false,
    filePath: result.filePath,
    count: rows.length,
    sizeBytes: Buffer.byteLength(content, 'utf8')
  }
}

export async function exportWrongBookMarkdown(
  win?: BrowserWindow | null
): Promise<DataExportResult> {
  const listening = fetchAllPages((limit, offset) => wrongBookRepo.list({ limit, offset }))
  const reading = fetchAllPages((limit, offset) => wrongBookRepo.listReading({ limit, offset }))
  const wt = fetchAllPages((limit, offset) => wrongBookRepo.listWtReviews({ limit, offset }))

  const options: Electron.SaveDialogOptions = {
    title: '导出全科错题复习讲义（Markdown）',
    defaultPath: `声墨四六级全科错题讲义-${formatLocalDate()}.md`,
    filters: [{ name: 'Markdown 文档', extensions: ['md'] }]
  }
  const result = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options)

  if (result.canceled || !result.filePath) {
    return { canceled: true }
  }

  const statusText = (m: number): string => (m === 2 ? '已掌握' : m === 1 ? '模糊' : '未掌握')
  const parts: Array<string | null> = [
    `# 声墨四六级全科错题复习讲义`,
    ``,
    `> 导出时间：${new Date().toLocaleString('zh-CN', { hour12: false })}｜听力 ${listening.length} 题 · 阅读 ${reading.length} 题 · 写译 ${wt.length} 篇`,
    ``
  ]

  if (listening.length > 0) {
    parts.push(`## 一、听力错题（${listening.length} 题）`, ``)
    for (const item of listening) {
      parts.push(
        `### ${item.paperTitle} · 第 ${item.qNo} 题（Section ${item.section}）`,
        `- **状态**：${statusText(item.mastered)}｜**累计错次**：${item.wrongCount}${item.tags.length ? `｜**标签**：${item.tags.join('、')}` : ''}`,
        item.stem ? `- **题干**：${item.stem}` : null,
        ...item.options.map(
          (o) =>
            `  - ${o.label}. ${o.content}${o.label === item.answerLabel ? ' ✅' : o.label === item.lastSelectedLabel ? ' ❌(上次误选)' : ''}`
        ),
        `- **正确答案**：${item.answerLabel}`,
        item.explanation ? `- **解析**：${item.explanation}` : null,
        item.note ? `- **个人笔记**：${item.note}` : null,
        ``
      )
    }
  }

  if (reading.length > 0) {
    parts.push(`## 二、阅读理解错题（${reading.length} 题）`, ``)
    for (const item of reading) {
      parts.push(
        `### ${item.paperTitle} · 第 ${item.qNo} 题（Section ${item.sectionCode}）`,
        `- **状态**：${statusText(item.mastered)}｜**累计错次**：${item.wrongCount}${item.tags.length ? `｜**标签**：${item.tags.join('、')}` : ''}`,
        item.stem ? `- **题干**：${item.stem}` : null,
        `- **正确答案**：${item.answerLabel}${item.lastSelectedLabel ? `（上次误选：${item.lastSelectedLabel}）` : ''}`,
        item.locatePara ? `- **定位段落**：${item.locatePara}` : null,
        item.explanation ? `- **解析**：${item.explanation}` : null,
        item.note ? `- **个人笔记**：${item.note}` : null,
        ``
      )
    }
  }

  if (wt.length > 0) {
    parts.push(`## 三、写作与翻译复盘（${wt.length} 篇）`, ``)
    for (const item of wt) {
      parts.push(
        `### ${item.title} · ${item.taskType === 'writing' ? 'Part I 写作' : 'Part IV 翻译'}`,
        `- **状态**：${statusText(item.status)}｜**字数**：${item.wordCount}${item.aiScore !== null ? `｜**评分**：${item.aiScore.toFixed(1)} / 106.5` : ''}`,
        `- **题目要求**：${item.promptText}`,
        `- **我的作答**：\n\n${item.userContent}`,
        item.referenceText ? `- **参考范文/译文**：\n\n${item.referenceText}` : null,
        item.note ? `- **复盘笔记**：${item.note}` : null,
        ``
      )
    }
  }

  const md = parts.filter((line): line is string => line !== null).join('\n')
  await writeFile(result.filePath, md, 'utf8')
  return {
    canceled: false,
    filePath: result.filePath,
    count: listening.length + reading.length + wt.length,
    sizeBytes: Buffer.byteLength(md, 'utf8')
  }
}

export function relaunchApplication(): void {
  try {
    setMockExamGuard(false)
  } catch {
    // ignore
  }
  try {
    stopLanUploadSession()
  } catch {
    // ignore
  }
  try {
    dataRepo.closeForRelaunch()
  } catch {
    // ignore
  }
  app.relaunch()
  app.exit(0)
}
