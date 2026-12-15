import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/ipc-channels'
import { vocabRepo } from '../db/repositories/vocab.repository'
import { wordbookRepo } from '../db/repositories/wordbook.repository'
import {
  parseCustomWordbookText,
  serializeWordbookEntries
} from '../services/vocab/custom-wordbook-parser.service'
import { lookupWordAiEnriched, lookupWordEnriched } from '../services/vocab/vocab-lookup.service'
import { translateExampleWithAi } from '../services/vocab/vocab-ai-lookup.service'
import { isAborted, toAiFailure } from '../services/agent/agent-runtime'
import { scanPaperOptions } from '../services/vocab/option-scan.service'
import { IpcFailure, guard, guardAsync, ipcFail } from '../utils/errors'
import { parseOrFail } from './helpers'
import type { WordbookId } from '../../shared/types/domain'

const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024

const addInputSchema = z.object({
  word: z.string().trim().min(1).max(100),
  definition: z.string().max(2000),
  phonetic: z.string().max(100).nullable().optional(),
  sourceQuestionId: z.number().int().positive().nullable().optional(),
  sourceContext: z.string().max(500).nullable().optional(),
  sourceContextZh: z.string().max(800).nullable().optional()
})

const addBatchInputSchema = z.object({
  items: z.array(addInputSchema).min(1).max(200)
})

const scanOptionsInputSchema = z.object({
  paperId: z.number().int().positive()
})

const listInputSchema = z
  .object({
    filter: z.enum(['all', 'due', 'mastered', 'learning']).optional(),
    search: z.string().max(100).optional()
  })
  .optional()

const lookupInputSchema = z.object({
  word: z.string().trim().min(1).max(120),
  sourceType: z.string().trim().min(1).max(64).optional(),
  sourceId: z.number().int().positive().optional(),
  contextEn: z.string().max(500).optional(),
  contextZh: z.string().max(800).optional()
})

const lookupHistoryInputSchema = z
  .object({
    sort: z.enum(['freq_desc', 'recent', 'oldest', 'alpha']).optional(),
    onlyNotSaved: z.boolean().optional(),
    search: z.string().max(100).optional(),
    limit: z.number().int().min(1).max(500).optional()
  })
  .optional()

const clearLookupHistoryInputSchema = z
  .object({
    wordLower: z.string().trim().min(1).max(120).optional()
  })
  .optional()

const lookupAiInputSchema = z.object({
  word: z.string().trim().min(1).max(120),
  context: z.string().max(800).nullable().optional(),
  requestId: z.string().trim().min(1).max(128).optional(),
  forceRefresh: z.boolean().optional()
})

const translateExampleInputSchema = z.object({
  word: z.string().trim().min(1).max(120),
  exampleEn: z.string().trim().min(1).max(1000),
  vocabId: z.number().int().positive().optional(),
  bookId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/)
    .optional(),
  requestId: z.string().trim().min(1).max(128).optional(),
  forceRefresh: z.boolean().optional()
})

const reviewInputSchema = z.object({
  id: z.number().int().positive(),
  rating: z.number().int().min(0).max(5),
  durationMs: z.number().finite().min(0).max(600000).optional()
})

const deleteInputSchema = z.object({
  id: z.number().int().positive()
})

const bookIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/)

const cardModeEnum = z.enum([
  'flashcard',
  'choice',
  'spelling',
  'reverse_choice',
  'listen_choice',
  'context_cloze'
])

const studyModeEnum = z.enum([
  'flashcard',
  'choice',
  'spelling',
  'reverse_choice',
  'listen_choice',
  'context_cloze',
  'mixed'
])

const srsPresetEnum = z.enum(['standard', 'ebbinghaus', 'sprint', 'relaxed'])
const orderPolicyEnum = z.enum(['freq_desc', 'sequential', 'random', 'hard_first'])
const queuePolicyEnum = z.enum([
  'review_first',
  'new_first',
  'interleave',
  'review_only',
  'new_only'
])
const wordbookLevelEnum = z.enum(['CET4', 'CET6', 'ALL', 'CUSTOM'])

const startBookSessionSchema = z.object({
  bookId: bookIdSchema,
  mode: studyModeEnum,
  limit: z.number().int().min(1).max(100).optional(),
  extraNew: z.boolean().optional(),
  orderPolicy: orderPolicyEnum.optional(),
  queuePolicy: queuePolicyEnum.optional(),
  mixedModes: z.array(cardModeEnum).min(1).max(6).optional(),
  srsPreset: srsPresetEnum.optional()
})

const submitBookReviewSchema = z.object({
  bookId: bookIdSchema,
  word: z.string().trim().min(1).max(100),
  rating: z.number().int().min(0).max(5),
  durationMs: z.number().finite().min(0).max(600000).optional(),
  srsPreset: srsPresetEnum.optional()
})

const markFamiliarSchema = z.object({
  bookId: bookIdSchema,
  word: z.string().trim().min(1).max(100)
})

const customBookCreateSchema = z.object({
  title: z.string().trim().min(1).max(80),
  subtitle: z.string().trim().max(200).optional(),
  level: wordbookLevelEnum.optional()
})

const customBookUpdateSchema = z.object({
  bookId: bookIdSchema,
  title: z.string().trim().min(1).max(80),
  subtitle: z.string().trim().max(200).optional(),
  level: wordbookLevelEnum.optional()
})

const bookIdOnlySchema = z.object({
  bookId: bookIdSchema
})

const listBookEntriesSchema = z.object({
  bookId: bookIdSchema,
  search: z.string().max(100).optional(),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional()
})

const bookEntryInputSchema = z.object({
  word: z.string().trim().min(1).max(100),
  phonetic: z.string().max(100).optional(),
  pos: z.string().max(40).optional(),
  definition: z.string().max(2000),
  examFreq: z.number().int().min(0).max(100000).optional(),
  exampleEn: z.string().max(1000).nullable().optional(),
  exampleZh: z.string().max(1000).nullable().optional()
})

const upsertBookEntrySchema = z.object({
  bookId: bookIdSchema,
  entry: bookEntryInputSchema
})

const deleteBookEntrySchema = z.object({
  bookId: bookIdSchema,
  word: z.string().trim().min(1).max(100)
})

const parseImportSchema = z.object({
  rawText: z.string().max(5_242_880),
  format: z.enum(['auto', 'txt', 'csv', 'tsv', 'json']).optional()
})

const importEntriesSchema = z.object({
  bookId: bookIdSchema,
  entries: z.array(bookEntryInputSchema).min(1).max(5000),
  overwriteExisting: z.boolean().optional()
})

const importFromPersonalSchema = z.object({
  bookId: bookIdSchema,
  filter: z.enum(['all', 'due', 'learning', 'mastered'])
})

const exportBookSchema = z.object({
  bookId: bookIdSchema,
  format: z.enum(['json', 'csv'])
})

export function registerVocabIpc(): void {
  ipcMain.handle(IPC.VOCAB_ADD, (_e, raw: unknown) =>
    guard(() => vocabRepo.add(parseOrFail(addInputSchema, raw, '添加生词参数不合法')))
  )

  ipcMain.handle(IPC.VOCAB_ADD_BATCH, (_e, raw: unknown) =>
    guard(() => vocabRepo.addBatch(parseOrFail(addBatchInputSchema, raw, '批量添加生词参数不合法').items))
  )

  ipcMain.handle(IPC.VOCAB_LIST, (_e, raw: unknown) =>
    guard(() => vocabRepo.list(parseOrFail(listInputSchema, raw, '生词查询参数不合法')))
  )

  ipcMain.handle(IPC.VOCAB_LOOKUP, (_e, raw: unknown) =>
    guard(() => lookupWordEnriched(parseOrFail(lookupInputSchema, raw, '查词参数不合法')))
  )

  ipcMain.handle(IPC.VOCAB_LOOKUP_HISTORY, (_e, raw: unknown) =>
    guard(() =>
      vocabRepo.listLookupHistory(
        parseOrFail(lookupHistoryInputSchema, raw, '查词足迹查询参数不合法')
      )
    )
  )

  ipcMain.handle(IPC.VOCAB_CLEAR_LOOKUP_HISTORY, (_e, raw: unknown) =>
    guard(() => {
      const parsed = parseOrFail(clearLookupHistoryInputSchema, raw, '清空查词足迹参数不合法')
      return vocabRepo.clearLookupHistory(parsed?.wordLower)
    })
  )

  ipcMain.handle(IPC.VOCAB_LOOKUP_AI, (_e, raw: unknown) =>
    guardAsync(async () => {
      const parsed = parseOrFail(lookupAiInputSchema, raw, 'AI 查词参数不合法')
      try {
        return await lookupWordAiEnriched(parsed)
      } catch (error) {
        if (isAborted(error)) {
          throw new IpcFailure('ABORTED', '已取消 AI 查词')
        }
        const failure = toAiFailure(error)
        throw failure ?? new IpcFailure('ABORTED', '已取消 AI 查词')
      }
    }, 'UNKNOWN')
  )

  ipcMain.handle(IPC.VOCAB_TRANSLATE_EXAMPLE, (_e, raw: unknown) =>
    guardAsync(async () => {
      const parsed = parseOrFail(translateExampleInputSchema, raw, '例句翻译参数不合法')
      try {
        return await translateExampleWithAi(parsed)
      } catch (error) {
        if (isAborted(error)) {
          throw new IpcFailure('ABORTED', '已取消例句翻译')
        }
        const failure = toAiFailure(error)
        throw failure ?? new IpcFailure('ABORTED', '已取消例句翻译')
      }
    }, 'UNKNOWN')
  )

  ipcMain.handle(IPC.VOCAB_SCAN_OPTIONS, (_e, raw: unknown) =>
    guard(() => scanPaperOptions(parseOrFail(scanOptionsInputSchema, raw, '扫描选项参数不合法').paperId))
  )

  ipcMain.handle(IPC.VOCAB_REVIEW, (_e, raw: unknown) =>
    guard(() => vocabRepo.review(parseOrFail(reviewInputSchema, raw, '生词复习参数不合法')))
  )

  ipcMain.handle(IPC.VOCAB_DELETE, (_e, raw: unknown) =>
    guard(() => vocabRepo.delete(parseOrFail(deleteInputSchema, raw, '删除生词参数不合法').id))
  )

  ipcMain.handle(IPC.VOCAB_LIST_BOOKS, () => guard(() => wordbookRepo.listBooks()))

  ipcMain.handle(IPC.VOCAB_START_SESSION, (_e, raw: unknown) =>
    guard(() =>
      wordbookRepo.startSession(parseOrFail(startBookSessionSchema, raw, '开始词书训练参数不合法'))
    )
  )

  ipcMain.handle(IPC.VOCAB_SUBMIT_BOOK_REVIEW, (_e, raw: unknown) =>
    guard(() =>
      wordbookRepo.submitBookReview(
        parseOrFail(submitBookReviewSchema, raw, '提交词书复习参数不合法')
      )
    )
  )

  ipcMain.handle(IPC.VOCAB_MARK_FAMILIAR, (_e, raw: unknown) =>
    guard(() => {
      const { bookId, word } = parseOrFail(markFamiliarSchema, raw, '标熟单词参数不合法')
      return wordbookRepo.markFamiliar(bookId as WordbookId, word)
    })
  )

  ipcMain.handle(IPC.VOCAB_BOOK_CREATE, (_e, raw: unknown) =>
    guard(() =>
      wordbookRepo.createCustomBook(
        parseOrFail(customBookCreateSchema, raw, '创建自定义词书参数不合法')
      )
    )
  )

  ipcMain.handle(IPC.VOCAB_BOOK_UPDATE, (_e, raw: unknown) =>
    guard(() =>
      wordbookRepo.updateCustomBook(
        parseOrFail(customBookUpdateSchema, raw, '更新自定义词书参数不合法')
      )
    )
  )

  ipcMain.handle(IPC.VOCAB_BOOK_DELETE, (_e, raw: unknown) =>
    guard(() => {
      const { bookId } = parseOrFail(bookIdOnlySchema, raw, '删除自定义词书参数不合法')
      wordbookRepo.deleteCustomBook(bookId)
    })
  )

  ipcMain.handle(IPC.VOCAB_BOOK_LIST_ENTRIES, (_e, raw: unknown) =>
    guard(() =>
      wordbookRepo.listBookEntries(parseOrFail(listBookEntriesSchema, raw, '查询词条列表参数不合法'))
    )
  )

  ipcMain.handle(IPC.VOCAB_BOOK_UPSERT_ENTRY, (_e, raw: unknown) =>
    guard(() => {
      const { bookId, entry } = parseOrFail(upsertBookEntrySchema, raw, '保存词条参数不合法')
      return wordbookRepo.upsertBookEntry(bookId, entry)
    })
  )

  ipcMain.handle(IPC.VOCAB_BOOK_DELETE_ENTRY, (_e, raw: unknown) =>
    guard(() => {
      const { bookId, word } = parseOrFail(deleteBookEntrySchema, raw, '删除词条参数不合法')
      wordbookRepo.deleteBookEntry(bookId, word)
    })
  )

  ipcMain.handle(IPC.VOCAB_BOOK_PARSE_IMPORT, (_e, raw: unknown) =>
    guard(() => {
      const { rawText, format } = parseOrFail(parseImportSchema, raw, '解析导入文本参数不合法')
      return parseCustomWordbookText(rawText, format ?? 'auto')
    }, 'VALIDATION')
  )

  ipcMain.handle(IPC.VOCAB_BOOK_PICK_IMPORT_FILE, (event) =>
    guardAsync(async () => {
      const win = BrowserWindow.fromWebContents(event.sender)
      const options: Electron.OpenDialogOptions = {
        title: '选择词表文件',
        properties: ['openFile'],
        filters: [
          { name: '词表文件 (TXT / CSV / TSV / JSON)', extensions: ['txt', 'csv', 'tsv', 'json'] }
        ]
      }
      const res = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)

      if (res.canceled || res.filePaths.length === 0) {
        return { canceled: true }
      }

      const filePath = res.filePaths[0]!
      const ext = extname(filePath).toLowerCase()
      const formatMap: Record<string, 'txt' | 'csv' | 'tsv' | 'json'> = {
        '.txt': 'txt',
        '.csv': 'csv',
        '.tsv': 'tsv',
        '.json': 'json'
      }
      const format = formatMap[ext]
      if (!format) {
        ipcFail('VALIDATION', '仅支持 .txt / .csv / .tsv / .json 格式的词表文件')
      }

      const fileStat = await stat(filePath)
      if (!fileStat.isFile()) {
        ipcFail('VALIDATION', '所选路径不是有效文件')
      }
      if (fileStat.size > MAX_IMPORT_FILE_BYTES) {
        ipcFail('VALIDATION', '词表文件体积不能超过 5MB')
      }

      const rawText = await readFile(filePath, 'utf8')
      return {
        canceled: false,
        fileName: basename(filePath),
        format,
        rawText
      }
    }, 'UNKNOWN')
  )

  ipcMain.handle(IPC.VOCAB_BOOK_IMPORT_ENTRIES, (_e, raw: unknown) =>
    guard(() => {
      const { bookId, entries, overwriteExisting } = parseOrFail(
        importEntriesSchema,
        raw,
        '批量导入词条参数不合法'
      )
      return wordbookRepo.importEntries(bookId, entries, overwriteExisting)
    })
  )

  ipcMain.handle(IPC.VOCAB_BOOK_IMPORT_FROM_PERSONAL, (_e, raw: unknown) =>
    guard(() =>
      wordbookRepo.importFromPersonalVocab(
        parseOrFail(importFromPersonalSchema, raw, '从生词本导入参数不合法')
      )
    )
  )

  ipcMain.handle(IPC.VOCAB_BOOK_RESET_PROGRESS, (_e, raw: unknown) =>
    guard(() => {
      const { bookId } = parseOrFail(bookIdOnlySchema, raw, '重置词书进度参数不合法')
      return wordbookRepo.resetBookProgress(bookId)
    })
  )

  ipcMain.handle(IPC.VOCAB_BOOK_EXPORT, (event, raw: unknown) =>
    guardAsync(async () => {
      const { bookId, format } = parseOrFail(exportBookSchema, raw, '导出词书参数不合法')
      const entries = wordbookRepo.listAllBookEntriesForExport(bookId)
      const book = wordbookRepo.listBooks().find((b) => b.id === bookId)
      const safeName = (book?.title || bookId).replace(/[\\/:*?"<>|]/g, '_')

      const win = BrowserWindow.fromWebContents(event.sender)
      const options: Electron.SaveDialogOptions = {
        title: `导出词书（${format.toUpperCase()}）`,
        defaultPath: `${safeName}.${format}`,
        filters: [
          format === 'json'
            ? { name: 'JSON 文件', extensions: ['json'] }
            : { name: 'CSV 表格文件 (UTF-8)', extensions: ['csv'] }
        ]
      }
      const res = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)

      if (res.canceled || !res.filePath) {
        return { canceled: true }
      }

      const content = serializeWordbookEntries(entries, format)
      await writeFile(res.filePath, content, 'utf8')
      return {
        canceled: false,
        filePath: res.filePath,
        count: entries.length
      }
    }, 'UNKNOWN')
  )
}
