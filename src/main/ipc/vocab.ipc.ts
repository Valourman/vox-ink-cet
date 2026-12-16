import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { BrowserWindow, dialog } from 'electron'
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
import { IpcFailure, ipcFail } from '../utils/errors'
import { typedValidatedHandle, typedValidatedHandleAsync } from './helpers'
import type { WordbookId } from '../../shared/types/domain'

const voidSchema = z.undefined().optional() as unknown as z.ZodType<void>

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
  typedValidatedHandle(IPC.VOCAB_ADD, addInputSchema, '添加生词参数不合法', (input) =>
    vocabRepo.add(input)
  )

  typedValidatedHandle(IPC.VOCAB_ADD_BATCH, addBatchInputSchema, '批量添加生词参数不合法', (input) =>
    vocabRepo.addBatch(input.items)
  )

  typedValidatedHandle(IPC.VOCAB_LIST, listInputSchema, '生词查询参数不合法', (input) =>
    vocabRepo.list(input)
  )

  typedValidatedHandle(IPC.VOCAB_LOOKUP, lookupInputSchema, '查词参数不合法', (input) =>
    lookupWordEnriched(input)
  )

  typedValidatedHandle(
    IPC.VOCAB_LOOKUP_HISTORY,
    lookupHistoryInputSchema,
    '查词足迹查询参数不合法',
    (input) => vocabRepo.listLookupHistory(input)
  )

  typedValidatedHandle(
    IPC.VOCAB_CLEAR_LOOKUP_HISTORY,
    clearLookupHistoryInputSchema,
    '清空查词足迹参数不合法',
    (parsed) => vocabRepo.clearLookupHistory(parsed?.wordLower)
  )

  typedValidatedHandleAsync(
    IPC.VOCAB_LOOKUP_AI,
    lookupAiInputSchema,
    'AI 查词参数不合法',
    async (parsed) => {
      try {
        return await lookupWordAiEnriched(parsed)
      } catch (error) {
        if (isAborted(error)) {
          throw new IpcFailure('ABORTED', '已取消 AI 查词')
        }
        const failure = toAiFailure(error)
        throw failure ?? new IpcFailure('ABORTED', '已取消 AI 查词')
      }
    },
    'UNKNOWN'
  )

  typedValidatedHandleAsync(
    IPC.VOCAB_TRANSLATE_EXAMPLE,
    translateExampleInputSchema,
    '例句翻译参数不合法',
    async (parsed) => {
      try {
        return await translateExampleWithAi(parsed)
      } catch (error) {
        if (isAborted(error)) {
          throw new IpcFailure('ABORTED', '已取消例句翻译')
        }
        const failure = toAiFailure(error)
        throw failure ?? new IpcFailure('ABORTED', '已取消例句翻译')
      }
    },
    'UNKNOWN'
  )

  typedValidatedHandle(
    IPC.VOCAB_SCAN_OPTIONS,
    scanOptionsInputSchema,
    '扫描选项参数不合法',
    ({ paperId }) => scanPaperOptions(paperId)
  )

  typedValidatedHandle(IPC.VOCAB_REVIEW, reviewInputSchema, '生词复习参数不合法', (input) =>
    vocabRepo.review(input)
  )

  typedValidatedHandle(IPC.VOCAB_DELETE, deleteInputSchema, '删除生词参数不合法', ({ id }) => {
    vocabRepo.delete(id)
  })

  typedValidatedHandle(IPC.VOCAB_LIST_BOOKS, voidSchema, '获取词书列表参数不合法', () =>
    wordbookRepo.listBooks()
  )

  typedValidatedHandle(
    IPC.VOCAB_START_SESSION,
    startBookSessionSchema,
    '开始词书训练参数不合法',
    (input) => wordbookRepo.startSession(input)
  )

  typedValidatedHandle(
    IPC.VOCAB_SUBMIT_BOOK_REVIEW,
    submitBookReviewSchema,
    '提交词书复习参数不合法',
    (input) => wordbookRepo.submitBookReview(input)
  )

  typedValidatedHandle(
    IPC.VOCAB_MARK_FAMILIAR,
    markFamiliarSchema,
    '标熟单词参数不合法',
    ({ bookId, word }) => wordbookRepo.markFamiliar(bookId as WordbookId, word)
  )

  typedValidatedHandle(
    IPC.VOCAB_BOOK_CREATE,
    customBookCreateSchema,
    '创建自定义词书参数不合法',
    (input) => wordbookRepo.createCustomBook(input)
  )

  typedValidatedHandle(
    IPC.VOCAB_BOOK_UPDATE,
    customBookUpdateSchema,
    '更新自定义词书参数不合法',
    (input) => wordbookRepo.updateCustomBook(input)
  )

  typedValidatedHandle(
    IPC.VOCAB_BOOK_DELETE,
    bookIdOnlySchema,
    '删除自定义词书参数不合法',
    ({ bookId }) => {
      wordbookRepo.deleteCustomBook(bookId)
    }
  )

  typedValidatedHandle(
    IPC.VOCAB_BOOK_LIST_ENTRIES,
    listBookEntriesSchema,
    '查询词条列表参数不合法',
    (input) => wordbookRepo.listBookEntries(input)
  )

  typedValidatedHandle(
    IPC.VOCAB_BOOK_UPSERT_ENTRY,
    upsertBookEntrySchema,
    '保存词条参数不合法',
    ({ bookId, entry }) => wordbookRepo.upsertBookEntry(bookId, entry)
  )

  typedValidatedHandle(
    IPC.VOCAB_BOOK_DELETE_ENTRY,
    deleteBookEntrySchema,
    '删除词条参数不合法',
    ({ bookId, word }) => {
      wordbookRepo.deleteBookEntry(bookId, word)
    }
  )

  typedValidatedHandle(
    IPC.VOCAB_BOOK_PARSE_IMPORT,
    parseImportSchema,
    '解析导入文本参数不合法',
    ({ rawText, format }) => parseCustomWordbookText(rawText, format ?? 'auto'),
    'VALIDATION'
  )

  typedValidatedHandleAsync(
    IPC.VOCAB_BOOK_PICK_IMPORT_FILE,
    voidSchema,
    '选择词表文件参数不合法',
    async (_input, event) => {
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
    },
    'UNKNOWN'
  )

  typedValidatedHandle(
    IPC.VOCAB_BOOK_IMPORT_ENTRIES,
    importEntriesSchema,
    '批量导入词条参数不合法',
    ({ bookId, entries, overwriteExisting }) =>
      wordbookRepo.importEntries(bookId, entries, overwriteExisting)
  )

  typedValidatedHandle(
    IPC.VOCAB_BOOK_IMPORT_FROM_PERSONAL,
    importFromPersonalSchema,
    '从生词本导入参数不合法',
    (input) => wordbookRepo.importFromPersonalVocab(input)
  )

  typedValidatedHandle(
    IPC.VOCAB_BOOK_RESET_PROGRESS,
    bookIdOnlySchema,
    '重置词书进度参数不合法',
    ({ bookId }) => wordbookRepo.resetBookProgress(bookId)
  )

  typedValidatedHandleAsync(
    IPC.VOCAB_BOOK_EXPORT,
    exportBookSchema,
    '导出词书参数不合法',
    async ({ bookId, format }, event) => {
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
    },
    'UNKNOWN'
  )
}
