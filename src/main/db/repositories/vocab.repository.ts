import type Database from 'better-sqlite3'
import { getDb } from '../index'
import { calculateSm2 } from '../../services/srs/sm2.service'
import { getWordbooksDataset } from '../../services/vocab/wordbook.service'
import { ipcFail } from '../../utils/errors'
import { clampInt } from '../../utils/numbers'
import type {
  VocabAddInput,
  VocabBatchAddResult,
  VocabItem,
  VocabQuery,
  VocabReviewInput
} from '../../../shared/types/domain'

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

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&')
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

function enrichAndBackfillRows(db: Database.Database, rows: VocabRow[]): VocabItem[] {
  const canPersist = hasSourceContextZhColumn(db)
  let updateStmt: Database.Statement<[string, number]> | null = null

  return rows.map((row) => {
    let zh = row.source_context_zh?.trim() || null
    if (!zh && row.source_context?.trim()) {
      const matched = lookupLocalExampleZh(row.source_context, db)
      if (matched) {
        zh = matched
        if (canPersist) {
          try {
            if (!updateStmt) {
              updateStmt = db.prepare<[string, number]>(
                `UPDATE vocab
                    SET source_context_zh = ?
                  WHERE id = ?
                    AND (source_context_zh IS NULL OR TRIM(source_context_zh) = '')`
              )
            }
            updateStmt.run(matched, row.id)
          } catch {
            // 懒回写失败不阻断读取
          }
        }
      }
    }
    return mapRow({ ...row, source_context_zh: zh })
  })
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
  }
}
