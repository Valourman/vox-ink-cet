import { randomBytes } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  CustomWordbookCreateInput,
  CustomWordbookEntryInput,
  CustomWordbookEntryItem,
  CustomWordbookImportFromPersonalInput,
  CustomWordbookImportResult,
  CustomWordbookListEntriesQuery,
  CustomWordbookListEntriesResult,
  CustomWordbookUpdateInput,
  WordbookCardMode,
  WordbookId,
  WordbookLevel,
  WordbookReviewInput,
  WordbookReviewResult,
  WordbookSessionResult,
  WordbookStartSessionInput,
  WordbookStatus,
  WordbookSummary,
  WordbookWordCard
} from '../../../shared/types/domain'
import { getDb } from '../index'
import { formatLocalDate, isoToLocalDate } from '../../../shared/date'
import { calculateSm2 } from '../../services/srs/sm2.service'
import {
  buildChoiceOptions,
  getWordbooksDataset,
  type WordbookRawEntry,
  type WordbooksDataset
} from '../../services/vocab/wordbook.service'
import { ipcFail } from '../../utils/errors'
import { clampInt } from '../../utils/numbers'

const DEFAULT_DAILY_NEW_LIMIT = 25
const BUILTIN_IDS = new Set<string>(['cet4_core', 'cet6_core', 'cet_phrases'])
const DEFAULT_MIXED_MODES: WordbookCardMode[] = [
  'flashcard',
  'listen_choice',
  'reverse_choice',
  'spelling'
]

interface ProgressRow {
  book_id: string
  word: string
  status: string
  srs_ease: number
  srs_interval_days: number
  srs_reps: number
  srs_due_at: string | null
  last_reviewed_at: string | null
}

interface CustomWordbookRow {
  id: string
  title: string
  subtitle: string
  level: string
  created_at: string
  updated_at: string
}

interface CustomWordbookEntryRow {
  id: number
  book_id: string
  word: string
  word_lower: string
  phonetic: string
  pos: string
  definition: string
  exam_freq: number
  example_en: string | null
  example_zh: string | null
  sort_order: number
  created_at: string
  p_status: string | null
  p_reps: number | null
  p_interval: number | null
  p_due_at: string | null
}

function normalizeDailyLimit(raw: string | null): number {
  const num = raw ? Number(raw) : DEFAULT_DAILY_NEW_LIMIT
  return clampInt(num, 5, 200, DEFAULT_DAILY_NEW_LIMIT)
}

function toStatus(raw: string): WordbookStatus {
  if (raw === 'mastered' || raw === 'familiar') return raw
  return 'learning'
}

function toWordbookLevel(raw: string | undefined): WordbookLevel {
  if (raw === 'CET4' || raw === 'CET6' || raw === 'ALL' || raw === 'CUSTOM') return raw
  return 'CUSTOM'
}

function tableExists(db: Database.Database, tableName: string): boolean {
  const row = db
    .prepare<[string], { name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`
    )
    .get(tableName)
  return Boolean(row)
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&')
}

function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    const tmp = arr[i]!
    arr[i] = arr[j]!
    arr[j] = tmp
  }
  return arr
}

function extractPosFromDef(definition: string): string {
  const m = /^(vt\.|vi\.|adj\.|adv\.|prep\.|conj\.|phr\.|pron\.|num\.|art\.|int\.|n\.|v\.)(?=\s|$|\/)/i.exec(
    definition.trim()
  )
  return m ? m[1]!.toLowerCase() : ''
}

function needsChoices(mode: WordbookCardMode): boolean {
  return mode === 'choice' || mode === 'reverse_choice' || mode === 'listen_choice'
}

function assignMixedCardModes(
  items: Array<{ progress?: ProgressRow }>,
  requestedModes: WordbookCardMode[] | undefined
): WordbookCardMode[] {
  const modes =
    requestedModes && requestedModes.length > 0
      ? Array.from(new Set(requestedModes))
      : DEFAULT_MIXED_MODES
  const counts = new Map<WordbookCardMode, number>(modes.map((m) => [m, 0]))

  const tierPreference = (reps: number, isNew: boolean): WordbookCardMode[] => {
    if (isNew || reps === 0) {
      return ['flashcard', 'choice', 'listen_choice', 'reverse_choice', 'context_cloze', 'spelling']
    }
    if (reps === 1) {
      return ['listen_choice', 'reverse_choice', 'choice', 'context_cloze', 'flashcard', 'spelling']
    }
    return ['spelling', 'context_cloze', 'reverse_choice', 'listen_choice', 'choice', 'flashcard']
  }

  return items.map((item) => {
    let minCount = Infinity
    for (const c of counts.values()) {
      if (c < minCount) minCount = c
    }
    const candidates = new Set(modes.filter((m) => (counts.get(m) ?? 0) === minCount))
    const prefs = tierPreference(item.progress?.srs_reps ?? 0, !item.progress)
    const chosen = prefs.find((m) => candidates.has(m)) ?? modes[0]!
    counts.set(chosen, (counts.get(chosen) ?? 0) + 1)
    return chosen
  })
}

export interface WordbookRepository {
  listBooks(): WordbookSummary[]
  startSession(input: WordbookStartSessionInput): WordbookSessionResult
  submitBookReview(input: WordbookReviewInput): WordbookReviewResult
  markFamiliar(bookId: WordbookId, word: string): WordbookReviewResult
  /** 某词在各考纲词书中的进度（用于查词时展示词书徽章） */
  findProgressByWord(word: string): Array<{
    bookId: WordbookId
    status: WordbookStatus
    srsReps: number
    srsIntervalDays: number
  }>
  /** 个人生词本中已标记掌握的词（小写词形集合），供 startSession 跳过 */
  listMasteredWords(): Set<string>
  createCustomBook(input: CustomWordbookCreateInput): WordbookSummary
  updateCustomBook(input: CustomWordbookUpdateInput): WordbookSummary
  deleteCustomBook(bookId: WordbookId): void
  listBookEntries(query: CustomWordbookListEntriesQuery): CustomWordbookListEntriesResult
  upsertBookEntry(bookId: WordbookId, entry: CustomWordbookEntryInput): CustomWordbookEntryItem
  deleteBookEntry(bookId: WordbookId, word: string): void
  importEntries(
    bookId: WordbookId,
    entries: CustomWordbookEntryInput[],
    overwriteExisting?: boolean
  ): CustomWordbookImportResult
  importFromPersonalVocab(
    input: CustomWordbookImportFromPersonalInput
  ): CustomWordbookImportResult
  resetBookProgress(bookId: WordbookId): { cleared: number }
  listAllBookEntriesForExport(bookId: WordbookId): CustomWordbookEntryItem[]
  /** 更新自定义词书词条的例句中文译文（用于按需 AI 翻译后持久化） */
  updateCustomEntryExampleZh(bookId: WordbookId, word: string, exampleZh: string): boolean
}

export function createWordbookRepository(
  db: Database.Database,
  datasetProvider: () => WordbooksDataset = getWordbooksDataset,
  nowFn: () => Date = () => new Date()
): WordbookRepository {
  const getSettingStmt = db.prepare<[string], { value: string }>(
    `SELECT value FROM settings WHERE key = ?`
  )
  const listBookProgressStmt = db.prepare<[string], ProgressRow>(
    `SELECT book_id, word, status, srs_ease, srs_interval_days, srs_reps, srs_due_at, last_reviewed_at
       FROM wordbook_progress
      WHERE book_id = ?`
  )
  const getProgressStmt = db.prepare<[string, string], ProgressRow>(
    `SELECT book_id, word, status, srs_ease, srs_interval_days, srs_reps, srs_due_at, last_reviewed_at
       FROM wordbook_progress
      WHERE book_id = ? AND word = ?`
  )
  const upsertProgressStmt = db.prepare(
    `INSERT INTO wordbook_progress
       (book_id, word, status, srs_ease, srs_interval_days, srs_reps, srs_due_at, last_reviewed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(book_id, word) DO UPDATE SET
       status = excluded.status,
       srs_ease = excluded.srs_ease,
       srs_interval_days = excluded.srs_interval_days,
       srs_reps = excluded.srs_reps,
       srs_due_at = excluded.srs_due_at,
       last_reviewed_at = excluded.last_reviewed_at`
  )
  const insertActivityStmt = db.prepare(
    `INSERT INTO activity_log (kind, paper_id, started_at, duration_ms)
     VALUES ('vocab', NULL, ?, ?)`
  )
  /**
   * 个人生词本里已掌握的词：与 vocab.repository 的判定口径一致
   * （srs_reps >= 4 或 srs_interval_days >= 21）。
   * 选新词时跳过它们，避免「生词本背熟了、考纲词书还在当新词推」。
   */
  const selectPersonalMasteredStmt = db.prepare<[], { word: string }>(
    `SELECT word FROM vocab WHERE srs_reps >= 4 OR srs_interval_days >= 21`
  )

  function hasCustomTables(): boolean {
    return tableExists(db, 'custom_wordbooks') && tableExists(db, 'custom_wordbook_entries')
  }

  function safeDataset(): WordbooksDataset | null {
    try {
      return datasetProvider()
    } catch {
      return null
    }
  }

  function isBuiltinBookId(bookId: string, dataset: WordbooksDataset | null): boolean {
    if (BUILTIN_IDS.has(bookId)) return true
    return Boolean(dataset?.books.some((b) => b.id === bookId))
  }

  function getDailyNewLimit(): number {
    const row = getSettingStmt.get('vocab.dailyNewLimit')
    return normalizeDailyLimit(row?.value ?? null)
  }

  function computeSummaryFromEntries(
    meta: {
      id: WordbookId
      title: string
      subtitle: string
      level: WordbookLevel
      isCustom: boolean
      createdAt?: string
      updatedAt?: string
    },
    entries: WordbookRawEntry[],
    dailyNewLimit: number,
    now: Date
  ): { summary: WordbookSummary; progressMap: Map<string, ProgressRow>; entries: WordbookRawEntry[] } {
    const entryWords = new Set(entries.map((e) => e.word.toLowerCase()))
    const rows = listBookProgressStmt.all(meta.id)
    const progressMap = new Map<string, ProgressRow>()
    let learnedCount = 0
    let masteredCount = 0
    let familiarCount = 0
    let dueTodayCount = 0
    let learnedTodayCount = 0
    const nowIso = now.toISOString()
    const todayLocal = formatLocalDate(now)

    for (const r of rows) {
      const key = r.word.toLowerCase()
      if (!entryWords.has(key)) continue
      progressMap.set(key, r)
      const st = toStatus(r.status)
      if (st === 'familiar') {
        familiarCount += 1
        learnedCount += 1
        continue
      }
      learnedCount += 1
      if (st === 'mastered') masteredCount += 1
      if (r.srs_due_at && r.srs_due_at <= nowIso) {
        dueTodayCount += 1
      }
      // 今日初次进入学习的词计入今日新学消耗（按本机本地自然日匹配）
      if (r.srs_reps <= 1 && isoToLocalDate(r.last_reviewed_at) === todayLocal) {
        learnedTodayCount += 1
      }
    }

    const remainingUnlearned = Math.max(0, entries.length - learnedCount)
    const remainingNewToday = Math.min(
      remainingUnlearned,
      Math.max(0, dailyNewLimit - learnedTodayCount)
    )

    return {
      summary: {
        id: meta.id,
        title: meta.title,
        subtitle: meta.subtitle,
        level: meta.level,
        totalWords: entries.length,
        learnedCount,
        masteredCount,
        familiarCount,
        dueTodayCount,
        remainingNewToday,
        dailyNewLimit,
        isCustom: meta.isCustom,
        ...(meta.createdAt ? { createdAt: meta.createdAt } : {}),
        ...(meta.updatedAt ? { updatedAt: meta.updatedAt } : {})
      },
      progressMap,
      entries
    }
  }

  function loadCustomBookRow(bookId: string): CustomWordbookRow | undefined {
    if (!hasCustomTables()) return undefined
    return db
      .prepare<[string], CustomWordbookRow>(
        `SELECT id, title, subtitle, level, created_at, updated_at
           FROM custom_wordbooks
          WHERE id = ?`
      )
      .get(bookId)
  }

  function loadCustomBookRawEntries(bookId: string): WordbookRawEntry[] {
    if (!hasCustomTables()) return []
    const rows = db
      .prepare<
        [string],
        {
          word: string
          phonetic: string
          pos: string
          definition: string
          exam_freq: number
          example_en: string | null
          example_zh: string | null
        }
      >(
        `SELECT word, phonetic, pos, definition, exam_freq, example_en, example_zh
           FROM custom_wordbook_entries
          WHERE book_id = ?
          ORDER BY sort_order ASC, id ASC`
      )
      .all(bookId)
    return rows.map((r) => ({
      word: r.word,
      phonetic: r.phonetic,
      pos: r.pos,
      definition: r.definition,
      examFreq: r.exam_freq,
      isHighFreq: r.exam_freq > 0,
      exampleEn: r.example_en ?? undefined,
      exampleZh: r.example_zh ?? undefined
    }))
  }

  function resolveBookBundle(
    bookId: WordbookId,
    dailyNewLimit: number,
    now: Date
  ): {
    summary: WordbookSummary
    progressMap: Map<string, ProgressRow>
    entries: WordbookRawEntry[]
    dataset: WordbooksDataset | null
    isCustom: boolean
  } {
    const dataset = safeDataset()
    const builtinMeta = dataset?.books.find((b) => b.id === bookId)
    if (builtinMeta && dataset) {
      const entries = dataset.entries[bookId] ?? []
      const res = computeSummaryFromEntries(
        {
          id: builtinMeta.id,
          title: builtinMeta.title,
          subtitle: builtinMeta.subtitle,
          level: builtinMeta.level,
          isCustom: false
        },
        entries,
        dailyNewLimit,
        now
      )
      return { ...res, dataset, isCustom: false }
    }

    const customRow = loadCustomBookRow(bookId)
    if (customRow) {
      const entries = loadCustomBookRawEntries(bookId)
      const res = computeSummaryFromEntries(
        {
          id: customRow.id,
          title: customRow.title,
          subtitle: customRow.subtitle,
          level: toWordbookLevel(customRow.level),
          isCustom: true,
          createdAt: customRow.created_at,
          updatedAt: customRow.updated_at
        },
        entries,
        dailyNewLimit,
        now
      )
      return { ...res, dataset, isCustom: true }
    }

    if (BUILTIN_IDS.has(bookId) && !dataset) {
      // 保持内置词书资源缺失时的原错误行为
      datasetProvider()
    }
    ipcFail('NOT_FOUND', `词书不存在：${bookId}`)
  }

  function ensureCustomBookExists(bookId: WordbookId): CustomWordbookRow {
    const dataset = safeDataset()
    if (isBuiltinBookId(bookId, dataset)) {
      ipcFail('VALIDATION', '内置考纲词书不支持修改或删除')
    }
    if (!hasCustomTables()) {
      ipcFail('DB', '自定义词书数据表尚未就绪')
    }
    const row = loadCustomBookRow(bookId)
    if (!row) {
      ipcFail('NOT_FOUND', `自定义词书不存在：${bookId}`)
    }
    return row
  }

  function mapCustomEntryRow(r: CustomWordbookEntryRow): CustomWordbookEntryItem {
    return {
      id: r.id,
      bookId: r.book_id,
      word: r.word,
      phonetic: r.phonetic,
      pos: r.pos,
      definition: r.definition,
      examFreq: r.exam_freq,
      exampleEn: r.example_en,
      exampleZh: r.example_zh,
      sortOrder: r.sort_order,
      status: r.p_status ? toStatus(r.p_status) : 'new',
      srsReps: r.p_reps ?? 0,
      srsIntervalDays: r.p_interval ?? 0,
      srsDueAt: r.p_due_at ?? null,
      createdAt: r.created_at
    }
  }

  function getCustomEntryItem(bookId: string, wordLower: string): CustomWordbookEntryItem | null {
    const row = db
      .prepare<[string, string], CustomWordbookEntryRow>(
        `SELECT e.id, e.book_id, e.word, e.word_lower, e.phonetic, e.pos, e.definition,
                e.exam_freq, e.example_en, e.example_zh, e.sort_order, e.created_at,
                p.status AS p_status, p.srs_reps AS p_reps, p.srs_interval_days AS p_interval,
                p.srs_due_at AS p_due_at
           FROM custom_wordbook_entries e
           LEFT JOIN wordbook_progress p
             ON p.book_id = e.book_id AND p.word = e.word_lower
          WHERE e.book_id = ? AND e.word_lower = ?`
      )
      .get(bookId, wordLower)
    return row ? mapCustomEntryRow(row) : null
  }

  function buildFallbackChoicePool(
    dataset: WordbooksDataset | null,
    currentBookEntries: WordbookRawEntry[]
  ): WordbookRawEntry[] | undefined {
    if (currentBookEntries.length >= 20 || !dataset) return undefined
    const cet6 = dataset.entries['cet6_core'] ?? []
    const cet4 = dataset.entries['cet4_core'] ?? []
    const combined = [...cet6, ...cet4]
    return combined.length > 0 ? combined : undefined
  }

  function toWordCard(
    bookId: WordbookId,
    entry: WordbookRawEntry,
    progress: ProgressRow | undefined,
    cardMode: WordbookCardMode,
    allEntries: WordbookRawEntry[],
    fallbackPool: WordbookRawEntry[] | undefined,
    personalId: number | undefined
  ): WordbookWordCard {
    return {
      bookId,
      word: entry.word,
      phonetic: entry.phonetic,
      pos: entry.pos,
      definition: entry.definition,
      examFreq: entry.examFreq,
      isHighFreq: entry.isHighFreq,
      exampleEn: entry.exampleEn,
      exampleZh: entry.exampleZh,
      sourcePaper: entry.sourcePaper,
      status: progress ? toStatus(progress.status) : 'new',
      srsEase: progress?.srs_ease ?? 2.5,
      srsIntervalDays: progress?.srs_interval_days ?? 0,
      srsReps: progress?.srs_reps ?? 0,
      srsDueAt: progress?.srs_due_at ?? null,
      isNew: !progress,
      cardMode,
      ...(personalId !== undefined ? { personalId } : {}),
      ...(needsChoices(cardMode)
        ? { choices: buildChoiceOptions(entry, allEntries, fallbackPool) }
        : {})
    }
  }

  return {
    listBooks(): WordbookSummary[] {
      const dataset = datasetProvider()
      const dailyNewLimit = getDailyNewLimit()
      const now = nowFn()
      const builtin = dataset.books.map(
        (b) =>
          computeSummaryFromEntries(
            {
              id: b.id,
              title: b.title,
              subtitle: b.subtitle,
              level: b.level,
              isCustom: false
            },
            dataset.entries[b.id] ?? [],
            dailyNewLimit,
            now
          ).summary
      )

      if (!hasCustomTables()) {
        return builtin
      }

      const customRows = db
        .prepare<[], CustomWordbookRow>(
          `SELECT id, title, subtitle, level, created_at, updated_at
             FROM custom_wordbooks
            ORDER BY updated_at DESC, created_at DESC`
        )
        .all()

      if (customRows.length === 0) {
        return builtin
      }

      const custom = customRows.map((row) => {
        const entries = loadCustomBookRawEntries(row.id)
        return computeSummaryFromEntries(
          {
            id: row.id,
            title: row.title,
            subtitle: row.subtitle,
            level: toWordbookLevel(row.level),
            isCustom: true,
            createdAt: row.created_at,
            updatedAt: row.updated_at
          },
          entries,
          dailyNewLimit,
          now
        ).summary
      })

      return [...builtin, ...custom]
    },

    startSession(input: WordbookStartSessionInput): WordbookSessionResult {
      const dailyNewLimit = getDailyNewLimit()
      const now = nowFn()
      const nowIso = now.toISOString()
      const { summary, progressMap, entries, dataset } = resolveBookBundle(
        input.bookId,
        dailyNewLimit,
        now
      )

      const entryByWord = new Map<string, WordbookRawEntry>()
      const entryIndex = new Map<string, number>()
      entries.forEach((e, idx) => {
        const key = e.word.toLowerCase()
        entryByWord.set(key, e)
        if (!entryIndex.has(key)) entryIndex.set(key, idx)
      })

      const defaultLimit = Math.max(25, dailyNewLimit)
      const maxSession = clampInt(
        input.limit ?? defaultLimit,
        1,
        100,
        Math.min(100, defaultLimit)
      )

      const orderPolicy = input.orderPolicy ?? 'freq_desc'
      const queuePolicy = input.queuePolicy ?? 'review_first'

      // 1. 整理到期复习池
      const dueItems: Array<{ entry: WordbookRawEntry; progress: ProgressRow }> = []
      for (const r of progressMap.values()) {
        if (r.status === 'familiar' || !r.srs_due_at || r.srs_due_at > nowIso) continue
        const entry = entryByWord.get(r.word.toLowerCase())
        if (!entry) continue
        dueItems.push({ entry, progress: r })
      }

      if (orderPolicy === 'sequential') {
        dueItems.sort(
          (a, b) =>
            (entryIndex.get(a.entry.word.toLowerCase()) ?? 0) -
            (entryIndex.get(b.entry.word.toLowerCase()) ?? 0)
        )
      } else if (orderPolicy === 'hard_first') {
        dueItems.sort(
          (a, b) =>
            a.progress.srs_ease - b.progress.srs_ease ||
            a.progress.srs_reps - b.progress.srs_reps ||
            (a.progress.srs_due_at ?? '').localeCompare(b.progress.srs_due_at ?? '')
        )
      } else if (orderPolicy === 'random') {
        shuffleInPlace(dueItems)
      } else {
        // freq_desc 默认保持原行为：到期时间升序，同到期按考频降序
        dueItems.sort(
          (a, b) =>
            (a.progress.srs_due_at ?? '').localeCompare(b.progress.srs_due_at ?? '') ||
            b.entry.examFreq - a.entry.examFreq
        )
      }

      // 2. 整理新词池（跳过已学与个人生词本已掌握词）
      const personallyMastered = new Set(
        selectPersonalMasteredStmt.all().map((r) => r.word.toLowerCase())
      )
      const newItems: Array<{ entry: WordbookRawEntry; progress?: ProgressRow }> = []
      for (const entry of entries) {
        const key = entry.word.toLowerCase()
        if (progressMap.has(key)) continue
        if (personallyMastered.has(key)) continue
        newItems.push({ entry })
      }

      if (orderPolicy === 'random') {
        shuffleInPlace(newItems)
      } else if (orderPolicy === 'freq_desc' || orderPolicy === 'hard_first') {
        newItems.sort(
          (a, b) =>
            b.entry.examFreq - a.entry.examFreq ||
            (entryIndex.get(a.entry.word.toLowerCase()) ?? 0) -
              (entryIndex.get(b.entry.word.toLowerCase()) ?? 0)
        )
      }
      // sequential 保持 entries 原始顺序

      // 3. 按 queuePolicy 组装队列
      const allowedNewMax = input.extraNew
        ? maxSession
        : Math.min(summary.remainingNewToday, maxSession)

      const selected: Array<{ entry: WordbookRawEntry; progress?: ProgressRow }> = []

      if (queuePolicy === 'review_only') {
        selected.push(...dueItems.slice(0, maxSession))
      } else if (queuePolicy === 'new_only') {
        selected.push(...newItems.slice(0, allowedNewMax))
      } else if (queuePolicy === 'new_first') {
        const pickedNew = newItems.slice(0, allowedNewMax)
        selected.push(...pickedNew)
        const remain = Math.max(0, maxSession - selected.length)
        if (remain > 0) {
          selected.push(...dueItems.slice(0, remain))
        }
      } else if (queuePolicy === 'interleave') {
        const cappedNew = newItems.slice(0, allowedNewMax)
        let dIdx = 0
        let nIdx = 0
        while (
          selected.length < maxSession &&
          (dIdx < dueItems.length || nIdx < cappedNew.length)
        ) {
          if (dIdx < dueItems.length) {
            selected.push(dueItems[dIdx]!)
            dIdx += 1
          }
          if (selected.length < maxSession && nIdx < cappedNew.length) {
            selected.push(cappedNew[nIdx]!)
            nIdx += 1
          }
        }
      } else {
        // review_first（默认行为）
        selected.push(...dueItems.slice(0, maxSession))
        const newQuota = Math.min(allowedNewMax, Math.max(0, maxSession - selected.length))
        if (newQuota > 0) {
          selected.push(...newItems.slice(0, newQuota))
        }
      }

      // 4. 分配题型与选择题干扰项
      const cardModes: WordbookCardMode[] =
        input.mode === 'mixed'
          ? assignMixedCardModes(selected, input.mixedModes)
          : selected.map(() => input.mode as WordbookCardMode)

      const anyNeedsChoices = cardModes.some(needsChoices)
      const fallbackPool = anyNeedsChoices ? buildFallbackChoicePool(dataset, entries) : undefined

      const personalIdMap = new Map<string, number>()
      if (selected.length > 0) {
        const personalRows = db.prepare<[], { id: number; word: string }>(`SELECT id, word FROM vocab`).all()
        for (const pr of personalRows) {
          personalIdMap.set(pr.word.toLowerCase(), pr.id)
        }
      }

      const queue: WordbookWordCard[] = selected.map((item, idx) =>
        toWordCard(
          input.bookId,
          item.entry,
          item.progress,
          cardModes[idx]!,
          entries,
          fallbackPool,
          personalIdMap.get(item.entry.word.toLowerCase())
        )
      )

      return {
        book: summary,
        mode: input.mode,
        queue
      }
    },

    submitBookReview(input: WordbookReviewInput): WordbookReviewResult {
      const dailyNewLimit = getDailyNewLimit()
      const now = nowFn()
      const { entries } = resolveBookBundle(input.bookId, dailyNewLimit, now)
      const word = input.word.trim().toLowerCase()
      const exists = entries.some((e) => e.word.toLowerCase() === word)
      if (!exists) {
        ipcFail('NOT_FOUND', `词书 ${input.bookId} 中未找到单词：${input.word}`)
      }

      const existing = getProgressStmt.get(input.bookId, word)
      const nowIso = now.toISOString()

      const safeRating = clampInt(input.rating, 0, 5, 0)
      const next = calculateSm2(
        {
          reps: existing?.srs_reps ?? 0,
          intervalDays: existing?.srs_interval_days ?? 0,
          easeFactor: existing?.srs_ease ?? 2.5
        },
        safeRating,
        now,
        input.srsPreset ?? 'standard'
      )

      const status: WordbookStatus =
        next.reps >= 4 || next.intervalDays >= 21 ? 'mastered' : 'learning'
      const durationMs = clampInt(input.durationMs ?? 5000, 1000, 300_000, 5000)

      const tx = db.transaction(() => {
        upsertProgressStmt.run(
          input.bookId,
          word,
          status,
          next.easeFactor,
          next.intervalDays,
          next.reps,
          next.dueAt,
          nowIso
        )
        insertActivityStmt.run(nowIso, durationMs)
      })
      tx()

      return {
        bookId: input.bookId,
        word,
        status,
        srsEase: next.easeFactor,
        srsIntervalDays: next.intervalDays,
        srsReps: next.reps,
        srsDueAt: next.dueAt
      }
    },

    markFamiliar(bookId: WordbookId, wordRaw: string): WordbookReviewResult {
      const dailyNewLimit = getDailyNewLimit()
      const now = nowFn()
      const { entries } = resolveBookBundle(bookId, dailyNewLimit, now)
      const word = wordRaw.trim().toLowerCase()
      const exists = entries.some((e) => e.word.toLowerCase() === word)
      if (!exists) {
        ipcFail('NOT_FOUND', `词书 ${bookId} 中未找到单词：${wordRaw}`)
      }

      const nowIso = now.toISOString()
      upsertProgressStmt.run(bookId, word, 'familiar', 2.8, 365, 5, null, nowIso)

      return {
        bookId,
        word,
        status: 'familiar',
        srsEase: 2.8,
        srsIntervalDays: 365,
        srsReps: 5,
        srsDueAt: null
      }
    },

    findProgressByWord(wordRaw: string): Array<{
      bookId: WordbookId
      status: WordbookStatus
      srsReps: number
      srsIntervalDays: number
    }> {
      const word = wordRaw.trim().toLowerCase()
      if (!word) return []
      const rows = db
        .prepare<
          [string],
          { book_id: string; status: string; srs_reps: number; srs_interval_days: number }
        >(
          `SELECT book_id, status, srs_reps, srs_interval_days
             FROM wordbook_progress
            WHERE word = ?`
        )
        .all(word)
      return rows.map((r) => ({
        bookId: r.book_id,
        status: toStatus(r.status),
        srsReps: r.srs_reps,
        srsIntervalDays: r.srs_interval_days
      }))
    },

    listMasteredWords(): Set<string> {
      const rows = db
        .prepare<[], { word: string }>(
          `SELECT word FROM vocab WHERE srs_reps >= 4 OR srs_interval_days >= 21`
        )
        .all()
      return new Set(rows.map((r) => r.word.toLowerCase()))
    },

    createCustomBook(input: CustomWordbookCreateInput): WordbookSummary {
      if (!hasCustomTables()) {
        ipcFail('DB', '自定义词书数据表尚未就绪')
      }
      const title = input.title.trim()
      if (!title) {
        ipcFail('VALIDATION', '词书名称不能为空')
      }
      const subtitle = (input.subtitle ?? '').trim()
      const level = toWordbookLevel(input.level ?? 'CUSTOM')
      const id = `custom_${randomBytes(6).toString('hex')}`
      const nowIso = nowFn().toISOString()

      db.prepare(
        `INSERT INTO custom_wordbooks (id, title, subtitle, level, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, title, subtitle, level, nowIso, nowIso)

      return {
        id,
        title,
        subtitle,
        level,
        totalWords: 0,
        learnedCount: 0,
        masteredCount: 0,
        familiarCount: 0,
        dueTodayCount: 0,
        remainingNewToday: 0,
        dailyNewLimit: getDailyNewLimit(),
        isCustom: true,
        createdAt: nowIso,
        updatedAt: nowIso
      }
    },

    updateCustomBook(input: CustomWordbookUpdateInput): WordbookSummary {
      ensureCustomBookExists(input.bookId)
      const title = input.title.trim()
      if (!title) {
        ipcFail('VALIDATION', '词书名称不能为空')
      }
      const subtitle = (input.subtitle ?? '').trim()
      const level = toWordbookLevel(input.level ?? 'CUSTOM')
      const nowIso = nowFn().toISOString()

      db.prepare(
        `UPDATE custom_wordbooks
            SET title = ?, subtitle = ?, level = ?, updated_at = ?
          WHERE id = ?`
      ).run(title, subtitle, level, nowIso, input.bookId)

      return resolveBookBundle(input.bookId, getDailyNewLimit(), nowFn()).summary
    },

    deleteCustomBook(bookId: WordbookId): void {
      ensureCustomBookExists(bookId)
      const tx = db.transaction(() => {
        db.prepare(`DELETE FROM wordbook_progress WHERE book_id = ?`).run(bookId)
        db.prepare(`DELETE FROM custom_wordbooks WHERE id = ?`).run(bookId)
      })
      tx()
    },

    listBookEntries(query: CustomWordbookListEntriesQuery): CustomWordbookListEntriesResult {
      const limit = clampInt(query.limit ?? 100, 1, 500, 100)
      const offset = clampInt(query.offset ?? 0, 0, 1_000_000, 0)
      const search = query.search?.trim() ?? ''

      const dataset = safeDataset()
      const builtinMeta = dataset?.books.find((b) => b.id === query.bookId)
      if (builtinMeta && dataset) {
        const rawEntries = dataset.entries[query.bookId] ?? []
        const filtered = search
          ? rawEntries.filter(
              (e) =>
                e.word.toLowerCase().includes(search.toLowerCase()) ||
                e.definition.toLowerCase().includes(search.toLowerCase())
            )
          : rawEntries
        const progressRows = listBookProgressStmt.all(query.bookId)
        const progByWord = new Map(progressRows.map((p) => [p.word.toLowerCase(), p]))
        const slice = filtered.slice(offset, offset + limit)
        return {
          total: filtered.length,
          entries: slice.map((e, i) => {
            const prog = progByWord.get(e.word.toLowerCase())
            return {
              id: offset + i + 1,
              bookId: query.bookId,
              word: e.word,
              phonetic: e.phonetic,
              pos: e.pos,
              definition: e.definition,
              examFreq: e.examFreq,
              exampleEn: e.exampleEn ?? null,
              exampleZh: e.exampleZh ?? null,
              sortOrder: offset + i,
              status: prog ? toStatus(prog.status) : 'new',
              srsReps: prog?.srs_reps ?? 0,
              srsIntervalDays: prog?.srs_interval_days ?? 0,
              srsDueAt: prog?.srs_due_at ?? null,
              createdAt: ''
            }
          })
        }
      }

      ensureCustomBookExists(query.bookId)

      const conditions = ['e.book_id = ?']
      const params: unknown[] = [query.bookId]
      if (search) {
        const pattern = `%${escapeLike(search)}%`
        conditions.push(`(e.word LIKE ? ESCAPE '\\' OR e.definition LIKE ? ESCAPE '\\')`)
        params.push(pattern, pattern)
      }
      const whereSql = conditions.join(' AND ')

      const totalRow = db
        .prepare<unknown[], { total: number }>(
          `SELECT COUNT(*) AS total FROM custom_wordbook_entries e WHERE ${whereSql}`
        )
        .get(...params)

      const rows = db
        .prepare<unknown[], CustomWordbookEntryRow>(
          `SELECT e.id, e.book_id, e.word, e.word_lower, e.phonetic, e.pos, e.definition,
                  e.exam_freq, e.example_en, e.example_zh, e.sort_order, e.created_at,
                  p.status AS p_status, p.srs_reps AS p_reps, p.srs_interval_days AS p_interval,
                  p.srs_due_at AS p_due_at
             FROM custom_wordbook_entries e
             LEFT JOIN wordbook_progress p
               ON p.book_id = e.book_id AND p.word = e.word_lower
            WHERE ${whereSql}
            ORDER BY e.sort_order ASC, e.id ASC
            LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset)

      return {
        total: totalRow?.total ?? 0,
        entries: rows.map(mapCustomEntryRow)
      }
    },

    upsertBookEntry(bookId: WordbookId, entry: CustomWordbookEntryInput): CustomWordbookEntryItem {
      ensureCustomBookExists(bookId)
      const word = entry.word.trim().replace(/\s+/g, ' ')
      if (!word) {
        ipcFail('VALIDATION', '单词不能为空')
      }
      const wordLower = word.toLowerCase()
      const definition = entry.definition.trim() || '暂无释义'
      const phonetic = (entry.phonetic ?? '').trim()
      const pos = (entry.pos ?? '').trim() || extractPosFromDef(definition)
      const examFreq = clampInt(entry.examFreq ?? 0, 0, 100_000, 0)
      const exampleEn = entry.exampleEn?.trim() || null
      const exampleZh = entry.exampleZh?.trim() || null
      const nowIso = nowFn().toISOString()

      const tx = db.transaction(() => {
        const existing = db
          .prepare<[string, string], { id: number }>(
            `SELECT id FROM custom_wordbook_entries WHERE book_id = ? AND word_lower = ?`
          )
          .get(bookId, wordLower)

        if (existing) {
          db.prepare(
            `UPDATE custom_wordbook_entries
                SET word = ?, phonetic = ?, pos = ?, definition = ?,
                    exam_freq = ?, example_en = ?, example_zh = ?
              WHERE id = ?`
          ).run(word, phonetic, pos, definition, examFreq, exampleEn, exampleZh, existing.id)
        } else {
          const maxRow = db
            .prepare<[string], { max_sort: number }>(
              `SELECT COALESCE(MAX(sort_order), 0) AS max_sort
                 FROM custom_wordbook_entries
                WHERE book_id = ?`
            )
            .get(bookId)
          const nextSort = (maxRow?.max_sort ?? 0) + 1
          db.prepare(
            `INSERT INTO custom_wordbook_entries
               (book_id, word, word_lower, phonetic, pos, definition, exam_freq,
                example_en, example_zh, sort_order, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            bookId,
            word,
            wordLower,
            phonetic,
            pos,
            definition,
            examFreq,
            exampleEn,
            exampleZh,
            nextSort,
            nowIso
          )
        }

        db.prepare(`UPDATE custom_wordbooks SET updated_at = ? WHERE id = ?`).run(nowIso, bookId)
      })
      tx()

      const saved = getCustomEntryItem(bookId, wordLower)
      if (!saved) {
        ipcFail('DB', '保存词条失败')
      }
      return saved
    },

    deleteBookEntry(bookId: WordbookId, wordRaw: string): void {
      ensureCustomBookExists(bookId)
      const wordLower = wordRaw.trim().toLowerCase()
      if (!wordLower) return
      const nowIso = nowFn().toISOString()

      const tx = db.transaction(() => {
        db.prepare(`DELETE FROM custom_wordbook_entries WHERE book_id = ? AND word_lower = ?`).run(
          bookId,
          wordLower
        )
        db.prepare(`DELETE FROM wordbook_progress WHERE book_id = ? AND word = ?`).run(
          bookId,
          wordLower
        )
        db.prepare(`UPDATE custom_wordbooks SET updated_at = ? WHERE id = ?`).run(nowIso, bookId)
      })
      tx()
    },

    importEntries(
      bookId: WordbookId,
      entries: CustomWordbookEntryInput[],
      overwriteExisting = false
    ): CustomWordbookImportResult {
      ensureCustomBookExists(bookId)
      const nowIso = nowFn().toISOString()

      let added = 0
      let updated = 0
      let skipped = 0
      let totalInBook = 0

      const tx = db.transaction(() => {
        const existingRows = db
          .prepare<[string], { word_lower: string }>(
            `SELECT word_lower FROM custom_wordbook_entries WHERE book_id = ?`
          )
          .all(bookId)
        const existingSet = new Set(existingRows.map((r) => r.word_lower))

        const maxRow = db
          .prepare<[string], { max_sort: number }>(
            `SELECT COALESCE(MAX(sort_order), 0) AS max_sort
               FROM custom_wordbook_entries
              WHERE book_id = ?`
          )
          .get(bookId)
        let nextSort = maxRow?.max_sort ?? 0

        const insertStmt = db.prepare(
          `INSERT INTO custom_wordbook_entries
             (book_id, word, word_lower, phonetic, pos, definition, exam_freq,
              example_en, example_zh, sort_order, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        const updateStmt = db.prepare(
          `UPDATE custom_wordbook_entries
              SET word = ?, phonetic = ?, pos = ?, definition = ?,
                  exam_freq = ?, example_en = ?, example_zh = ?
            WHERE book_id = ? AND word_lower = ?`
        )

        const seenInBatch = new Set<string>()
        for (const item of entries) {
          const word = item.word.trim().replace(/\s+/g, ' ').slice(0, 100)
          if (!word) {
            skipped += 1
            continue
          }
          const wordLower = word.toLowerCase()
          if (seenInBatch.has(wordLower)) {
            skipped += 1
            continue
          }
          seenInBatch.add(wordLower)

          const definition = item.definition.trim() || '暂无释义'
          const phonetic = (item.phonetic ?? '').trim()
          const pos = (item.pos ?? '').trim() || extractPosFromDef(definition)
          const examFreq = clampInt(item.examFreq ?? 0, 0, 100_000, 0)
          const exampleEn = item.exampleEn?.trim() || null
          const exampleZh = item.exampleZh?.trim() || null

          if (existingSet.has(wordLower)) {
            if (overwriteExisting) {
              updateStmt.run(
                word,
                phonetic,
                pos,
                definition,
                examFreq,
                exampleEn,
                exampleZh,
                bookId,
                wordLower
              )
              updated += 1
            } else {
              skipped += 1
            }
          } else {
            nextSort += 1
            insertStmt.run(
              bookId,
              word,
              wordLower,
              phonetic,
              pos,
              definition,
              examFreq,
              exampleEn,
              exampleZh,
              nextSort,
              nowIso
            )
            existingSet.add(wordLower)
            added += 1
          }
        }

        db.prepare(`UPDATE custom_wordbooks SET updated_at = ? WHERE id = ?`).run(nowIso, bookId)
        const countRow = db
          .prepare<[string], { cnt: number }>(
            `SELECT COUNT(*) AS cnt FROM custom_wordbook_entries WHERE book_id = ?`
          )
          .get(bookId)
        totalInBook = countRow?.cnt ?? existingSet.size
      })
      tx()

      return { added, updated, skipped, totalInBook }
    },

    importFromPersonalVocab(
      input: CustomWordbookImportFromPersonalInput
    ): CustomWordbookImportResult {
      ensureCustomBookExists(input.bookId)
      const nowIso = nowFn().toISOString()

      let whereSql = ''
      const params: unknown[] = []
      if (input.filter === 'due') {
        whereSql = 'WHERE srs_due_at IS NOT NULL AND srs_due_at <= ?'
        params.push(nowIso)
      } else if (input.filter === 'mastered') {
        whereSql = 'WHERE srs_reps >= 4 OR srs_interval_days >= 21'
      } else if (input.filter === 'learning') {
        whereSql = 'WHERE srs_reps < 4 AND (srs_interval_days < 21 OR srs_interval_days IS NULL)'
      }

      const hasZhCol = db
        .prepare<[], { name: string }>(`PRAGMA table_info(vocab)`)
        .all()
        .some((c) => c.name === 'source_context_zh')

      const rows = db
        .prepare<
          unknown[],
          {
            word: string
            phonetic: string | null
            definition: string
            source_context: string | null
            source_context_zh?: string | null
          }
        >(
          `SELECT word, phonetic, definition, source_context${hasZhCol ? ', source_context_zh' : ''}
             FROM vocab
             ${whereSql}
            ORDER BY id DESC`
        )
        .all(...params)

      const entries: CustomWordbookEntryInput[] = rows.map((r) => ({
        word: r.word,
        phonetic: r.phonetic ?? '',
        pos: extractPosFromDef(r.definition),
        definition: r.definition,
        exampleEn: r.source_context ?? null,
        exampleZh: r.source_context_zh ?? null
      }))

      return this.importEntries(input.bookId, entries, false)
    },

    resetBookProgress(bookId: WordbookId): { cleared: number } {
      resolveBookBundle(bookId, getDailyNewLimit(), nowFn())
      const info = db.prepare(`DELETE FROM wordbook_progress WHERE book_id = ?`).run(bookId)
      return { cleared: info.changes }
    },

    listAllBookEntriesForExport(bookId: WordbookId): CustomWordbookEntryItem[] {
      const dataset = safeDataset()
      const builtinMeta = dataset?.books.find((b) => b.id === bookId)
      if (builtinMeta && dataset) {
        const rawEntries = dataset.entries[bookId] ?? []
        const progressRows = listBookProgressStmt.all(bookId)
        const progByWord = new Map(progressRows.map((p) => [p.word.toLowerCase(), p]))
        return rawEntries.map((e, i) => {
          const prog = progByWord.get(e.word.toLowerCase())
          return {
            id: i + 1,
            bookId,
            word: e.word,
            phonetic: e.phonetic,
            pos: e.pos,
            definition: e.definition,
            examFreq: e.examFreq,
            exampleEn: e.exampleEn ?? null,
            exampleZh: e.exampleZh ?? null,
            sortOrder: i,
            status: prog ? toStatus(prog.status) : 'new',
            srsReps: prog?.srs_reps ?? 0,
            srsIntervalDays: prog?.srs_interval_days ?? 0,
            srsDueAt: prog?.srs_due_at ?? null,
            createdAt: ''
          }
        })
      }

      ensureCustomBookExists(bookId)
      const rows = db
        .prepare<[string], CustomWordbookEntryRow>(
          `SELECT e.id, e.book_id, e.word, e.word_lower, e.phonetic, e.pos, e.definition,
                  e.exam_freq, e.example_en, e.example_zh, e.sort_order, e.created_at,
                  p.status AS p_status, p.srs_reps AS p_reps, p.srs_interval_days AS p_interval,
                  p.srs_due_at AS p_due_at
             FROM custom_wordbook_entries e
             LEFT JOIN wordbook_progress p
               ON p.book_id = e.book_id AND p.word = e.word_lower
            WHERE e.book_id = ?
            ORDER BY e.sort_order ASC, e.id ASC`
        )
        .all(bookId)
      return rows.map(mapCustomEntryRow)
    },

    updateCustomEntryExampleZh(bookId: WordbookId, wordRaw: string, exampleZh: string): boolean {
      const cleaned = exampleZh.trim()
      const wordLower = wordRaw.trim().toLowerCase()
      if (!cleaned || !wordLower) return false
      const dataset = safeDataset()
      if (isBuiltinBookId(bookId, dataset) || !hasCustomTables()) return false
      const info = db
        .prepare(
          `UPDATE custom_wordbook_entries
              SET example_zh = ?
            WHERE book_id = ? AND word_lower = ?`
        )
        .run(cleaned, bookId, wordLower)
      return info.changes > 0
    }
  }
}

let singleton: WordbookRepository | null = null
let cachedDb: Database.Database | null = null

function repo(): WordbookRepository {
  const currentDb = getDb()
  if (!singleton || cachedDb !== currentDb) {
    singleton = createWordbookRepository(currentDb)
    cachedDb = currentDb
  }
  return singleton
}

export const wordbookRepo: WordbookRepository = {
  listBooks: () => repo().listBooks(),
  startSession: (input) => repo().startSession(input),
  submitBookReview: (input) => repo().submitBookReview(input),
  markFamiliar: (bookId, word) => repo().markFamiliar(bookId, word),
  findProgressByWord: (word) => repo().findProgressByWord(word),
  listMasteredWords: () => repo().listMasteredWords(),
  createCustomBook: (input) => repo().createCustomBook(input),
  updateCustomBook: (input) => repo().updateCustomBook(input),
  deleteCustomBook: (bookId) => repo().deleteCustomBook(bookId),
  listBookEntries: (query) => repo().listBookEntries(query),
  upsertBookEntry: (bookId, entry) => repo().upsertBookEntry(bookId, entry),
  deleteBookEntry: (bookId, word) => repo().deleteBookEntry(bookId, word),
  importEntries: (bookId, entries, overwriteExisting) =>
    repo().importEntries(bookId, entries, overwriteExisting),
  importFromPersonalVocab: (input) => repo().importFromPersonalVocab(input),
  resetBookProgress: (bookId) => repo().resetBookProgress(bookId),
  listAllBookEntriesForExport: (bookId) => repo().listAllBookEntriesForExport(bookId),
  updateCustomEntryExampleZh: (bookId, word, exampleZh) =>
    repo().updateCustomEntryExampleZh(bookId, word, exampleZh)
}
