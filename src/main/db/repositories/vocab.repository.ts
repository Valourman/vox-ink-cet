import type Database from 'better-sqlite3'
import { getDb, getDbGeneration } from '../index'
import { calculateSm2 } from '../../services/srs/sm2.service'
import { getWordbooksDataset } from '../../services/vocab/wordbook.service'
import { ipcFail } from '../../utils/errors'
import { clampInt } from '../../utils/numbers'
import { escapeLike } from './common'
import type {
  VocabAddInput,
  VocabBatchAddResult,
  VocabItem,
  VocabQuery,
  VocabReviewInput,
  WordLookupHistoryItem,
  WordLookupHistoryQuery
} from '../../../shared/types/domain'

export interface RecordWordLookupInput {
  word: string
  phonetic?: string | null
  definition: string
  sourceType?: string
  sourceId?: number
  contextEn?: string
  contextZh?: string
}

export interface VocabRepository {
  add(input: VocabAddInput): number
  addBatch(inputs: VocabAddInput[]): VocabBatchAddResult
  list(q?: VocabQuery): VocabItem[]
  listDue(nowIso: string, limit?: number): VocabItem[]
  review(input: VocabReviewInput): VocabItem
  delete(id: number): void
  findById(id: number): VocabItem | null
  findByWord(word: string): VocabItem | null
  getMasteryMap(): Map<string, { mastered: boolean }>
  updateSourceContextZh(id: number, sourceContextZh: string): boolean
  recordLookup(input: RecordWordLookupInput): number
  listLookupHistory(query?: WordLookupHistoryQuery): WordLookupHistoryItem[]
  clearLookupHistory(wordLower?: string): number
}

interface VocabRow {
  id: number
  word: string
  phonetic: string | null
  definition: string
  source_question_id: number | null
  source_context: string | null
  source_context_zh?: string | null
  srs_ease: number
  srs_interval_days: number
  srs_reps: number
  srs_due_at: string | null
  created_at: string
}

const zhColumnCache = new WeakMap<Database.Database, boolean>()
let wordbookExampleZhMap: Map<string, string> | null = null

function hasSourceContextZhColumn(db: Database.Database): boolean {
  const cached = zhColumnCache.get(db)
  if (cached !== undefined) return cached
  try {
    const cols = db.prepare<[], { name: string }>(`PRAGMA table_info(vocab)`).all()
    const exists = cols.some((c) => c.name === 'source_context_zh')
    zhColumnCache.set(db, exists)
    return exists
  } catch {
    return false
  }
}

function normalizeSentenceKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase()
}

function isUsableLocalZh(en: string, zh: string | null | undefined): zh is string {
  if (!zh) return false
  const trimmed = zh.trim()
  if (!trimmed || !/[\u4e00-\u9fff]/.test(trimmed)) return false
  if (/(?:（注：|\(注：|承上句|原文缺失|合并翻译)/.test(trimmed)) return false
  const enWords = (en.match(/[A-Za-z]+/g) ?? []).length
  const zhChars = (trimmed.match(/[\u4e00-\u9fff]/g) ?? []).length
  if (enWords >= 10 && zhChars / enWords < 0.6) return false
  return true
}

function getWordbookExampleZhMap(): Map<string, string> {
  if (wordbookExampleZhMap) return wordbookExampleZhMap
  const map = new Map<string, string>()
  try {
    const dataset = getWordbooksDataset()
    for (const entries of Object.values(dataset.entries)) {
      for (const entry of entries) {
        if (entry.exampleEn && isUsableLocalZh(entry.exampleEn, entry.exampleZh)) {
          const key = normalizeSentenceKey(entry.exampleEn)
          if (!map.has(key)) {
            map.set(key, entry.exampleZh.trim())
          }
        }
      }
    }
  } catch {
    // 词书未就绪时忽略，保持空表
  }
  wordbookExampleZhMap = map
  return map
}

/**
 * 尝试从本地内置词书（wordbooks.json）或听力原文表（transcripts）精准匹配例句中文译文。
 * 零网络开销，用于瞬间补全历史生词或收藏词条的来源语境译文。
 */
export function lookupLocalExampleZh(
  exampleEn: string | null | undefined,
  dbOverride?: Database.Database
): string | null {
  if (!exampleEn || !exampleEn.trim()) return null
  const trimmed = exampleEn.trim()
  const normKey = normalizeSentenceKey(trimmed)

  const fromWordbook = getWordbookExampleZhMap().get(normKey)
  if (fromWordbook) return fromWordbook

  try {
    const db = dbOverride ?? getDb()
    const row = db
      .prepare<[string], { text_zh: string | null }>(
        `SELECT text_zh
           FROM transcripts
          WHERE text_en = ?
            AND text_zh IS NOT NULL
            AND TRIM(text_zh) != ''
          LIMIT 1`
      )
      .get(trimmed)
    if (row && isUsableLocalZh(trimmed, row.text_zh)) {
      return row.text_zh.trim()
    }
  } catch {
    // transcripts 表不存在或查询异常时静默降级
  }
  return null
}

function mapRow(row: VocabRow): VocabItem {
  return {
    id: row.id,
    word: row.word,
    phonetic: row.phonetic,
    definition: row.definition,
    sourceQuestionId: row.source_question_id,
    sourceContext: row.source_context,
    sourceContextZh: row.source_context_zh ?? null,
    srsEase: row.srs_ease,
    srsIntervalDays: row.srs_interval_days,
    srsReps: row.srs_reps,
    srsDueAt: row.srs_due_at,
    createdAt: row.created_at
  }
}

const TRANSCRIPT_BATCH_SIZE = 200
const MISSED_CONTEXT_CACHE_MAX = 4000
const missedTranscriptContexts = new Set<string>()
let missedCacheDbGen = -1

function syncMissedCacheGeneration(): void {
  const gen = getDbGeneration()
  if (gen !== missedCacheDbGen) {
    missedTranscriptContexts.clear()
    missedCacheDbGen = gen
  }
}

function enrichAndBackfillRows(db: Database.Database, rows: VocabRow[]): VocabItem[] {
  syncMissedCacheGeneration()
  const canPersist = hasSourceContextZhColumn(db)
  const wordbookMap = getWordbookExampleZhMap()
  const resolvedById = new Map<number, string>()
  const missingContexts = new Set<string>()

  for (const row of rows) {
    const existingZh = row.source_context_zh?.trim()
    if (existingZh) continue
    const ctx = row.source_context?.trim()
    if (!ctx) continue

    const fromWb = wordbookMap.get(normalizeSentenceKey(ctx))
    if (fromWb) {
      resolvedById.set(row.id, fromWb)
      continue
    }
    if (!missedTranscriptContexts.has(ctx)) {
      missingContexts.add(ctx)
    }
  }

  const transcriptMatched = new Map<string, string>()
  if (missingContexts.size > 0) {
    const uniqueMissing = Array.from(missingContexts)
    try {
      for (let i = 0; i < uniqueMissing.length; i += TRANSCRIPT_BATCH_SIZE) {
        const batch = uniqueMissing.slice(i, i + TRANSCRIPT_BATCH_SIZE)
        const placeholders = batch.map(() => '?').join(', ')
        const matchedRows = db
          .prepare<string[], { text_en: string; text_zh: string | null }>(
            `SELECT text_en, text_zh
               FROM transcripts
              WHERE text_en IN (${placeholders})
                AND text_zh IS NOT NULL
                AND TRIM(text_zh) != ''`
          )
          .all(...batch)
        for (const mr of matchedRows) {
          if (!transcriptMatched.has(mr.text_en) && isUsableLocalZh(mr.text_en, mr.text_zh)) {
            transcriptMatched.set(mr.text_en, mr.text_zh!.trim())
          }
        }
      }
      if (missedTranscriptContexts.size + uniqueMissing.length > MISSED_CONTEXT_CACHE_MAX) {
        missedTranscriptContexts.clear()
      }
      for (const ctx of uniqueMissing) {
        if (!transcriptMatched.has(ctx)) {
          missedTranscriptContexts.add(ctx)
        }
      }
    } catch {
      // transcripts 表不存在或查询异常时静默降级
    }
  }

  const pendingUpdates: Array<{ id: number; zh: string }> = []
  const items = rows.map((row) => {
    let zh = row.source_context_zh?.trim() || null
    if (!zh && row.source_context?.trim()) {
      const ctx = row.source_context.trim()
      const matched = resolvedById.get(row.id) ?? transcriptMatched.get(ctx) ?? null
      if (matched) {
        zh = matched
        if (canPersist) {
          pendingUpdates.push({ id: row.id, zh: matched })
        }
      }
    }
    return mapRow({ ...row, source_context_zh: zh })
  })

  if (pendingUpdates.length > 0 && canPersist) {
    try {
      const updateStmt = db.prepare<[string, number]>(
        `UPDATE vocab
            SET source_context_zh = ?
          WHERE id = ?
            AND (source_context_zh IS NULL OR TRIM(source_context_zh) = '')`
      )
      const batchTx = db.transaction((updates: Array<{ id: number; zh: string }>) => {
        for (const u of updates) {
          updateStmt.run(u.zh, u.id)
        }
      })
      batchTx(pendingUpdates)
    } catch {
      // 懒回写失败不阻断读取
    }
  }

  return items
}

export const vocabRepo: VocabRepository = {
  add(input: VocabAddInput): number {
    const db = getDb()
    const word = input.word.trim()
    if (!word) {
      ipcFail('VALIDATION', '单词不能为空')
    }
    const hasZhCol = hasSourceContextZhColumn(db)
    const context = input.sourceContext ? input.sourceContext.trim().slice(0, 500) : null
    const resolvedZh =
      input.sourceContextZh?.trim().slice(0, 800) ||
      (context ? lookupLocalExampleZh(context, db) : null)

    const existing = db
      .prepare(
        `SELECT id, source_context${hasZhCol ? ', source_context_zh' : ''}
           FROM vocab
          WHERE word = ? COLLATE NOCASE
          LIMIT 1`
      )
      .get(word) as
      | { id: number; source_context: string | null; source_context_zh?: string | null }
      | undefined

    if (existing) {
      if (!existing.source_context && context) {
        if (hasZhCol && resolvedZh) {
          db.prepare('UPDATE vocab SET source_context = ?, source_context_zh = ? WHERE id = ?').run(
            context,
            resolvedZh,
            existing.id
          )
        } else {
          db.prepare('UPDATE vocab SET source_context = ? WHERE id = ?').run(context, existing.id)
        }
      } else if (
        hasZhCol &&
        !existing.source_context_zh &&
        resolvedZh &&
        (!context ||
          (existing.source_context &&
            normalizeSentenceKey(existing.source_context) === normalizeSentenceKey(context)))
      ) {
        db.prepare('UPDATE vocab SET source_context_zh = ? WHERE id = ?').run(
          resolvedZh,
          existing.id
        )
      }
      return existing.id
    }

    const now = new Date().toISOString()
    if (hasZhCol) {
      const stmt = db.prepare(`
        INSERT INTO vocab (
          word, phonetic, definition, source_question_id, source_context, source_context_zh,
          srs_ease, srs_interval_days, srs_reps, srs_due_at, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 2.5, 0, 0, ?, ?)
      `)
      const info = stmt.run(
        word,
        input.phonetic ?? null,
        input.definition.trim(),
        input.sourceQuestionId ?? null,
        context,
        resolvedZh,
        now,
        now
      )
      return Number(info.lastInsertRowid)
    }

    const stmt = db.prepare(`
      INSERT INTO vocab (
        word, phonetic, definition, source_question_id, source_context,
        srs_ease, srs_interval_days, srs_reps, srs_due_at, created_at
      )
      VALUES (?, ?, ?, ?, ?, 2.5, 0, 0, ?, ?)
    `)

    const info = stmt.run(
      word,
      input.phonetic ?? null,
      input.definition.trim(),
      input.sourceQuestionId ?? null,
      context,
      now, // 默认初次加入即到期可复习
      now
    )

    return Number(info.lastInsertRowid)
  },

  addBatch(inputs: VocabAddInput[]): VocabBatchAddResult {
    const db = getDb()
    const now = new Date().toISOString()
    const hasZhCol = hasSourceContextZhColumn(db)
    const selectStmt = db.prepare('SELECT id FROM vocab WHERE word = ? COLLATE NOCASE LIMIT 1')
    const insertStmt = hasZhCol
      ? db.prepare(`
          INSERT INTO vocab (
            word, phonetic, definition, source_question_id, source_context, source_context_zh,
            srs_ease, srs_interval_days, srs_reps, srs_due_at, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, 2.5, 0, 0, ?, ?)
        `)
      : db.prepare(`
          INSERT INTO vocab (
            word, phonetic, definition, source_question_id, source_context,
            srs_ease, srs_interval_days, srs_reps, srs_due_at, created_at
          )
          VALUES (?, ?, ?, ?, ?, 2.5, 0, 0, ?, ?)
        `)

    let added = 0
    let skipped = 0

    const tx = db.transaction(() => {
      const seen = new Set<string>()
      for (const item of inputs) {
        const word = item.word.trim()
        if (!word) {
          skipped += 1
          continue
        }
        const key = word.toLowerCase()
        if (seen.has(key)) {
          skipped += 1
          continue
        }
        seen.add(key)

        const existing = selectStmt.get(word) as { id: number } | undefined
        if (existing) {
          skipped += 1
          continue
        }

        const context = item.sourceContext ? item.sourceContext.trim().slice(0, 500) : null
        if (hasZhCol) {
          const resolvedZh =
            item.sourceContextZh?.trim().slice(0, 800) ||
            (context ? lookupLocalExampleZh(context, db) : null)
          insertStmt.run(
            word,
            item.phonetic ?? null,
            (item.definition || '暂无释义').trim(),
            item.sourceQuestionId ?? null,
            context,
            resolvedZh,
            now,
            now
          )
        } else {
          insertStmt.run(
            word,
            item.phonetic ?? null,
            (item.definition || '暂无释义').trim(),
            item.sourceQuestionId ?? null,
            context,
            now,
            now
          )
        }
        added += 1
      }
    })
    tx()

    return { added, skipped }
  },

  list(q?: VocabQuery): VocabItem[] {
    const db = getDb()
    const now = new Date().toISOString()
    const hasZhCol = hasSourceContextZhColumn(db)
    const conditions: string[] = []
    const params: unknown[] = []

    if (q?.filter === 'due') {
      conditions.push('(srs_due_at IS NOT NULL AND srs_due_at <= ?)')
      params.push(now)
    } else if (q?.filter === 'mastered') {
      conditions.push('(srs_reps >= 4 OR srs_interval_days >= 21)')
    } else if (q?.filter === 'learning') {
      conditions.push('(srs_reps < 4 AND (srs_interval_days < 21 OR srs_interval_days IS NULL))')
    }

    if (q?.search && q.search.trim()) {
      conditions.push("(word LIKE ? ESCAPE '\\' OR definition LIKE ? ESCAPE '\\')")
      const pattern = `%${escapeLike(q.search.trim())}%`
      params.push(pattern, pattern)
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const sql = `
      SELECT id, word, phonetic, definition, source_question_id, source_context${hasZhCol ? ', source_context_zh' : ''},
             srs_ease, srs_interval_days, srs_reps, srs_due_at, created_at
      FROM vocab
      ${whereClause}
      ORDER BY
        CASE WHEN srs_due_at IS NOT NULL AND srs_due_at <= ? THEN 0 ELSE 1 END,
        srs_due_at ASC,
        id DESC
    `

    // WHERE 子句的参数在前，ORDER BY 中的 `srs_due_at <= ?` 参数在后
    const rows = db.prepare(sql).all(...params, now) as VocabRow[]
    return enrichAndBackfillRows(db, rows)
  },

  listDue(nowIso: string, limit = 50): VocabItem[] {
    const db = getDb()
    const hasZhCol = hasSourceContextZhColumn(db)
    const safeLimit = clampInt(limit, 1, 500, 50)
    const sql = `
      SELECT id, word, phonetic, definition, source_question_id, source_context${hasZhCol ? ', source_context_zh' : ''},
             srs_ease, srs_interval_days, srs_reps, srs_due_at, created_at
      FROM vocab
      WHERE srs_due_at IS NOT NULL AND srs_due_at <= ?
      ORDER BY srs_due_at ASC
      LIMIT ?
    `
    const rows = db.prepare(sql).all(nowIso, safeLimit) as VocabRow[]
    return enrichAndBackfillRows(db, rows)
  },

  review(input: VocabReviewInput): VocabItem {
    const db = getDb()
    const current = this.findById(input.id)
    if (!current) {
      ipcFail('NOT_FOUND', `生词 ${input.id} 不存在`)
    }

    const safeRating = clampInt(input.rating, 0, 5, 0)
    const next = calculateSm2(
      {
        reps: current.srsReps,
        intervalDays: current.srsIntervalDays,
        easeFactor: current.srsEase
      },
      safeRating
    )

    const stmt = db.prepare(`
      UPDATE vocab
      SET srs_ease = ?, srs_interval_days = ?, srs_reps = ?, srs_due_at = ?
      WHERE id = ?
    `)
    const insertActivityStmt = db.prepare(`
      INSERT INTO activity_log (kind, paper_id, started_at, duration_ms)
      VALUES ('vocab', NULL, ?, ?)
    `)
    const nowIso = new Date().toISOString()
    const durationMs = clampInt(input.durationMs ?? 0, 0, 600_000, 0)

    const tx = db.transaction(() => {
      stmt.run(next.easeFactor, next.intervalDays, next.reps, next.dueAt, input.id)
      insertActivityStmt.run(nowIso, durationMs)
    })
    tx()

    return {
      ...current,
      srsEase: next.easeFactor,
      srsIntervalDays: next.intervalDays,
      srsReps: next.reps,
      srsDueAt: next.dueAt
    }
  },

  delete(id: number): void {
    const db = getDb()
    db.prepare('DELETE FROM vocab WHERE id = ?').run(id)
  },

  findById(id: number): VocabItem | null {
    const db = getDb()
    const hasZhCol = hasSourceContextZhColumn(db)
    const sql = `
      SELECT id, word, phonetic, definition, source_question_id, source_context${hasZhCol ? ', source_context_zh' : ''},
             srs_ease, srs_interval_days, srs_reps, srs_due_at, created_at
      FROM vocab
      WHERE id = ?
    `
    const row = db.prepare(sql).get(id) as VocabRow | undefined
    return row ? enrichAndBackfillRows(db, [row])[0]! : null
  },

  findByWord(word: string): VocabItem | null {
    const db = getDb()
    const hasZhCol = hasSourceContextZhColumn(db)
    const trimmed = word.trim()
    if (!trimmed) return null
    const row = db
      .prepare(
        `SELECT id, word, phonetic, definition, source_question_id, source_context${hasZhCol ? ', source_context_zh' : ''},
                srs_ease, srs_interval_days, srs_reps, srs_due_at, created_at
           FROM vocab
          WHERE word = ? COLLATE NOCASE
          LIMIT 1`
      )
      .get(trimmed) as VocabRow | undefined
    return row ? enrichAndBackfillRows(db, [row])[0]! : null
  },

  getMasteryMap(): Map<string, { mastered: boolean }> {
    const db = getDb()
    const rows = db
      .prepare(`SELECT word, srs_reps, srs_interval_days FROM vocab`)
      .all() as Array<{ word: string; srs_reps: number; srs_interval_days: number }>
    const map = new Map<string, { mastered: boolean }>()
    for (const v of rows) {
      map.set(v.word.toLowerCase(), {
        mastered: v.srs_reps >= 4 || v.srs_interval_days >= 21
      })
    }
    return map
  },

  updateSourceContextZh(id: number, sourceContextZh: string): boolean {
    const db = getDb()
    if (!hasSourceContextZhColumn(db)) return false
    const cleaned = sourceContextZh.trim().slice(0, 800)
    if (!cleaned) return false
    const info = db
      .prepare(`UPDATE vocab SET source_context_zh = ? WHERE id = ?`)
      .run(cleaned, id)
    return info.changes > 0
  },

  recordLookup(input: RecordWordLookupInput): number {
    const word = input.word.trim()
    const wordLower = word.toLowerCase()
    if (!wordLower) return 0

    const db = getDb()
    const nowIso = new Date().toISOString()
    const phonetic = input.phonetic?.trim().slice(0, 100) || null
    const definition = input.definition.trim().slice(0, 2000)
    const sourceType = input.sourceType?.trim().slice(0, 64) || null
    const sourceId =
      typeof input.sourceId === 'number' && Number.isFinite(input.sourceId) && input.sourceId > 0
        ? Math.trunc(input.sourceId)
        : null
    const contextEn = input.contextEn?.trim().slice(0, 500) || null
    const contextZh = input.contextZh?.trim().slice(0, 800) || null

    const row = db
      .prepare(
        `INSERT INTO word_lookup_log (
           word, word_lower, phonetic, definition, lookup_count,
           last_source_type, last_source_id, last_context_en, last_context_zh,
           first_looked_at, last_looked_at
         ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(word_lower) DO UPDATE SET
           word = excluded.word,
           phonetic = COALESCE(excluded.phonetic, word_lookup_log.phonetic),
           definition = CASE
             WHEN excluded.definition != '' THEN excluded.definition
             ELSE word_lookup_log.definition
           END,
           lookup_count = word_lookup_log.lookup_count + 1,
           last_source_type = COALESCE(excluded.last_source_type, word_lookup_log.last_source_type),
           last_source_id = COALESCE(excluded.last_source_id, word_lookup_log.last_source_id),
           last_context_en = COALESCE(excluded.last_context_en, word_lookup_log.last_context_en),
           last_context_zh = COALESCE(excluded.last_context_zh, word_lookup_log.last_context_zh),
           last_looked_at = excluded.last_looked_at
         RETURNING lookup_count`
      )
      .get(
        word,
        wordLower,
        phonetic,
        definition,
        sourceType,
        sourceId,
        contextEn,
        contextZh,
        nowIso,
        nowIso
      ) as { lookup_count: number } | undefined

    return row?.lookup_count ?? 1
  },

  listLookupHistory(query?: WordLookupHistoryQuery): WordLookupHistoryItem[] {
    const db = getDb()
    const where: string[] = ['1 = 1']
    const params: unknown[] = []

    if (query?.onlyNotSaved) {
      where.push(`NOT EXISTS (SELECT 1 FROM vocab v WHERE LOWER(v.word) = l.word_lower)`)
    }

    const search = query?.search?.trim()
    if (search) {
      const pattern = `%${escapeLike(search.toLowerCase())}%`
      where.push(`(l.word_lower LIKE ? ESCAPE '\\' OR LOWER(l.definition) LIKE ? ESCAPE '\\')`)
      params.push(pattern, pattern)
    }

    let orderBy: string
    switch (query?.sort) {
      case 'recent':
        orderBy = 'l.last_looked_at DESC, l.id DESC'
        break
      case 'oldest':
        orderBy = 'l.last_looked_at ASC, l.id ASC'
        break
      case 'alpha':
        orderBy = 'l.word_lower ASC'
        break
      case 'freq_desc':
      default:
        orderBy = 'l.lookup_count DESC, l.last_looked_at DESC'
        break
    }

    const limit = clampInt(query?.limit ?? 200, 1, 500, 200)
    params.push(limit)

    const rows = db
      .prepare(
        `SELECT l.id,
                l.word,
                l.word_lower,
                l.phonetic,
                l.definition,
                l.lookup_count,
                l.last_source_type,
                l.last_source_id,
                l.last_context_en,
                l.last_context_zh,
                l.first_looked_at,
                l.last_looked_at,
                CASE
                  WHEN EXISTS (SELECT 1 FROM vocab v WHERE LOWER(v.word) = l.word_lower) THEN 1
                  ELSE 0
                END AS in_personal_vocab
           FROM word_lookup_log l
          WHERE ${where.join(' AND ')}
          ORDER BY ${orderBy}
          LIMIT ?`
      )
      .all(...params) as Array<{
      id: number
      word: string
      word_lower: string
      phonetic: string | null
      definition: string
      lookup_count: number
      last_source_type: string | null
      last_source_id: number | null
      last_context_en: string | null
      last_context_zh: string | null
      first_looked_at: string
      last_looked_at: string
      in_personal_vocab: number
    }>

    return rows.map((row) => ({
      id: row.id,
      word: row.word,
      wordLower: row.word_lower,
      phonetic: row.phonetic,
      definition: row.definition,
      lookupCount: row.lookup_count,
      lastSourceType: row.last_source_type,
      lastSourceId: row.last_source_id,
      lastContextEn: row.last_context_en,
      lastContextZh: row.last_context_zh,
      firstLookedAt: row.first_looked_at,
      lastLookedAt: row.last_looked_at,
      inPersonalVocab: row.in_personal_vocab === 1
    }))
  },

  clearLookupHistory(wordLower?: string): number {
    const db = getDb()
    const normalized = wordLower?.trim().toLowerCase()
    if (normalized) {
      const info = db
        .prepare(`DELETE FROM word_lookup_log WHERE word_lower = ?`)
        .run(normalized)
      return info.changes
    }
    const info = db.prepare(`DELETE FROM word_lookup_log`).run()
    return info.changes
  }
}
