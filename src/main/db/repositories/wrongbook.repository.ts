import type Database from 'better-sqlite3'
import { getDb } from '../index'
import { ipcFail } from '../../utils/errors'
import { clampInt } from '../../utils/numbers'
import { lookupWord } from '../../services/vocab/dict.service'
import { getWtSetById } from '../../services/writing-translation/dataset.service'
import { parseTags, toMastered, toSection } from './common'
import {
  LEGACY_WRONGBOOK_TAG_ALIAS,
  normalizeWrongBookTag,
  type MasteredLevel,
  type OptionItem,
  type ReadingParagraphItem,
  type ReadingPassageType,
  type ReadingSectionCode,
  type ReadingWordBankItem,
  type WrongBookQuery,
  type WtSetDetail,
  type WtTaskType
} from '../../../shared/types/domain'
import type {
  ListeningWrongBookItem,
  ReadingWrongBookFilter,
  ReadingWrongBookItem,
  ReadingWrongBookUpdate,
  ReadingWrongSource,
  WrongBookSummary,
  WtReviewFilter,
  WtReviewItem,
  WtReviewUpdate
} from '../../../shared/types/wrongbook'

/** 写译薄弱低分阈值（106.5 满分制的 70% = 74.55 → 74.6） */
const WT_LOW_SCORE_THRESHOLD = 74.6

/**
 * 全科错题本仓储：
 * - 听力错题：`wrong_book`（1:1 绑定 `questions`，保持 100% 向后兼容）
 * - 阅读错题：`reading_wrong_book`（1:1 绑定 `reading_questions`）
 * - 写译复盘：`writing_translation_submissions` LEFT JOIN `wt_review_book`
 * - 词汇薄弱/到期摘要：聚合 `vocab` 与 `wordbook_progress`
 */
export interface WrongBookRepository {
  // ---- 听力错题（兼容既有接口） ----
  upsert(questionId: number, at: string): void
  addBatch(questionIds: number[], defaultTag?: string): { added: number; total: number }
  list(q: WrongBookQuery): ListeningWrongBookItem[]
  update(
    questionId: number,
    patch: {
      mastered?: MasteredLevel
      note?: string | null
      tags?: string[]
      upsert?: boolean
      source?: 'manual' | 'review'
    }
  ): void

  // ---- 全科摘要 ----
  getSummary(): WrongBookSummary

  // ---- 阅读错题 ----
  upsertReading(
    questionId: number,
    selectedLabel: string | null,
    at: string,
    source?: ReadingWrongSource
  ): void
  addReadingBatch(questionIds: number[], defaultTag?: string): { added: number; total: number }
  listReading(filter?: ReadingWrongBookFilter): ReadingWrongBookItem[]
  updateReading(questionId: number, patch: ReadingWrongBookUpdate): void

  // ---- 写作与翻译复盘 ----
  listWtReviews(filter?: WtReviewFilter): WtReviewItem[]
  updateWtReview(submissionId: number, patch: WtReviewUpdate): void

  // ---- 错题复习活动打卡 ----
  recordReview(input: {
    subject: 'listening' | 'reading'
    count: number
    correctCount: number
    durationMs?: number
  }): void
}

interface WrongBookRow {
  question_id: number
  paper_id: number
  q_no: number
  paper_title: string
  section: string
  stem: string | null
  answer_label: string
  explanation: string | null
  audio_start_ms: number | null
  audio_end_ms: number | null
  last_selected_label: string | null
  wrong_count: number
  last_wrong_at: string
  mastered: number
  note: string | null
  tags: string | null
}

interface OptionRow {
  question_id: number
  label: string
  content: string
}

interface ReadingWrongRow {
  question_id: number
  paper_id: number
  passage_id: number
  level: string
  year: number
  month: number
  set_no: number
  paper_title: string
  section_code: string
  passage_type: string
  passage_title: string | null
  paragraphs_json: string
  word_bank_json: string | null
  q_no: number
  stem: string
  stem_zh: string | null
  options_json: string | null
  answer_label: string
  locate_para: string | null
  explanation: string | null
  wrong_count: number
  review_count: number
  last_selected_label: string | null
  last_wrong_at: string
  source: string
  mastered: number
  note: string | null
  tags: string | null
}

interface WtReviewRow {
  submission_id: number
  set_key: string
  task_type: string
  content: string
  word_count: number
  duration_ms: number
  ai_feedback: string | null
  ai_score: number | null
  ai_model: string | null
  created_at: string
  updated_at: string
  review_status: number | null
  review_note: string | null
  review_tags: string | null
  mock_score: number | null
  mock_title: string | null
}

function toReadingSection(raw: string): ReadingSectionCode {
  if (raw === 'A' || raw === 'B' || raw === 'C1' || raw === 'C2') return raw
  return 'C1'
}

function toPassageType(raw: string): ReadingPassageType {
  if (raw === 'banked_cloze' || raw === 'matching') return raw
  return 'careful'
}

function toLevel(raw: string): 'CET4' | 'CET6' {
  return raw === 'CET4' ? 'CET4' : 'CET6'
}

function toReadingSource(raw: string | null | undefined): ReadingWrongSource {
  return raw === 'mock' ? 'mock' : 'reading'
}

/** 写库前规范化标签：trim、去空、去重、单项 ≤ 20 字符、最多 10 个（不改写用户/调用方原始标签文本） */
function normalizeTags(input: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of input) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim().slice(0, 20)
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    out.push(tag)
    if (out.length >= 10) break
  }
  return out
}

/** 根据查询标签展开新旧同义标签集合，避免升级 8 项标签后老错题筛不到 */
function expandTagFilterAliases(tag: string): string[] {
  const normalized = normalizeWrongBookTag(tag)
  const candidates = new Set<string>([tag.trim(), normalized])
  for (const [legacy, modern] of Object.entries(LEGACY_WRONGBOOK_TAG_ALIAS)) {
    if (modern === normalized) {
      candidates.add(legacy)
    }
  }
  return Array.from(candidates).filter((t) => t.length > 0)
}

function parseJsonSafe<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function extractPosBrief(definition: string | null | undefined): string | undefined {
  if (!definition) return undefined
  const m = definition.match(/\b(n|v|vt|vi|adj|adv|prep|conj|pron)\./i)
  if (!m) return undefined
  const p = m[1]!.toLowerCase()
  return p === 'vt' || p === 'vi' ? 'v.' : `${p}.`
}

function clampPaging(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  const n = Math.floor(value)
  // 非正数（尤其是负数 limit）一律视为「没给」，回退默认值；offset 的默认 0 不受影响
  return n > 0 ? n : fallback
}

function safeLookupWord(word: string): { found: boolean; definition?: string | null } {
  try {
    return lookupWord(word)
  } catch {
    return { found: false }
  }
}

function safeGetWtSet(setKey: string): WtSetDetail | null {
  try {
    return getWtSetById(setKey)
  } catch {
    return null
  }
}

function parseSetKeyFallback(setKey: string): {
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  title: string
} {
  const isCet4 = setKey.startsWith('cet4-')
  const clean = isCet4 ? setKey.slice(5) : setKey
  const parts = clean.split('-').map((p) => Number(p) || 0)
  const year = parts[0] || 0
  const month = parts[1] || 0
  const setNo = parts[2] || 1
  const level: 'CET4' | 'CET6' = isCet4 ? 'CET4' : 'CET6'
  const title =
    year > 0 && month > 0
      ? `${isCet4 ? 'CET-4' : 'CET-6'} ${year}年${month}月 第${setNo}套`
      : setKey
  return { level, year, month, setNo, title }
}

function tableExists(db: Database.Database, tableName: string): boolean {
  const row = db
    .prepare<[string], { name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`
    )
    .get(tableName)
  return Boolean(row)
}

/** 读取错题本「严格清零」设置（默认 false） */
export function isStrictClearModeEnabled(db: Database.Database): boolean {
  if (!tableExists(db, 'settings')) return false
  const row = db
    .prepare<[string], { value: string }>(`SELECT value FROM settings WHERE key = ?`)
    .get('wrongbook.strictClearMode')
  return row?.value === 'true'
}

export function createWrongBookRepository(db: Database.Database): WrongBookRepository {
  /**
   * 首次答错插入一行（wrong_count = 1），再次答错累加。
   *
   * 只更新「错次 / 最近错时 / updated_at」三列：mastered / note / tags 是用户资产，
   * 答错一次不能把它们冲掉。答对的题不会进这里（见 AttemptRepository.submit）。
   */
  const upsertStmt = db.prepare(
    `INSERT INTO wrong_book (question_id, wrong_count, last_wrong_at, mastered, note, tags, updated_at)
     VALUES (?, 1, ?, 0, NULL, NULL, ?)
     ON CONFLICT(question_id) DO UPDATE SET
       wrong_count = wrong_book.wrong_count + 1,
       mastered = CASE WHEN ? = 1 THEN 0 ELSE wrong_book.mastered END,
       last_wrong_at = excluded.last_wrong_at,
       updated_at = excluded.updated_at`
  )
  const existsStmt = db.prepare(`SELECT 1 AS ok FROM wrong_book WHERE question_id = ?`)

  return {
    upsert(questionId: number, at: string): void {
      const strictFlag = isStrictClearModeEnabled(db) ? 1 : 0
      upsertStmt.run(questionId, at, at, strictFlag)
    },

    addBatch(questionIds: number[], defaultTag?: string): { added: number; total: number } {
      const uniqueIds = Array.from(new Set(questionIds.filter((id) => Number.isInteger(id) && id > 0)))
      if (uniqueIds.length === 0) return { added: 0, total: 0 }

      const now = new Date().toISOString()
      const cleanTag = defaultTag?.trim().slice(0, 20)
      const tagsJson = cleanTag ? JSON.stringify([cleanTag]) : null
      const qExistsStmt = db.prepare(`SELECT 1 AS ok FROM questions WHERE id = ?`)
      const insertStmt = db.prepare(
        `INSERT INTO wrong_book (question_id, wrong_count, last_wrong_at, mastered, note, tags, updated_at)
         VALUES (?, 1, ?, 0, NULL, ?, ?)`
      )

      let added = 0
      const tx = db.transaction(() => {
        for (const qId of uniqueIds) {
          if (!qExistsStmt.get(qId)) continue
          if (existsStmt.get(qId)) continue
          insertStmt.run(qId, now, tagsJson, now)
          added += 1
        }
      })
      tx()

      return { added, total: uniqueIds.length }
    },

    list(q: WrongBookQuery): ListeningWrongBookItem[] {
      const where: string[] = []
      const params: unknown[] = []

      if (q.level !== undefined) {
        where.push('p.level = ?')
        params.push(q.level)
      }
      if (q.mastered !== undefined) {
        where.push('w.mastered = ?')
        params.push(q.mastered)
      }
      if (q.section !== undefined) {
        where.push('q.section = ?')
        params.push(q.section)
      }
      if (q.tag !== undefined) {
        const tagMatches = expandTagFilterAliases(q.tag)
        const tagPlaceholders = tagMatches.map(() => '?').join(',')
        // 用 json_each 精确匹配元素（同时兼容旧 5 标签与新 8 标签别名），避免 LIKE 子串误命中；
        // CASE + json_valid 让 NULL / 空串 / 坏 JSON 退化为 '[]'，子查询不会抛 malformed JSON。
        where.push(
          `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(w.tags) THEN w.tags ELSE '[]' END) je WHERE je.value IN (${tagPlaceholders}))`
        )
        params.push(...tagMatches)
      }

      const limit = clampPaging(q.limit, 50)
      const offset = clampPaging(q.offset, 0)
      params.push(limit, offset)

      const sql = `
        SELECT w.question_id,
               q.paper_id,
               q.q_no,
               p.title AS paper_title,
               q.section,
               q.stem,
               q.answer_label,
               q.explanation,
               q.audio_start_ms,
               q.audio_end_ms,
               (SELECT selected_label
                  FROM (
                    SELECT aa.selected_label AS selected_label,
                           COALESCE(att.finished_at, att.started_at) AS ts,
                           aa.id AS sort_id
                      FROM attempt_answers aa
                      JOIN attempts att ON att.id = aa.attempt_id
                     WHERE aa.question_id = w.question_id
                       AND aa.is_correct = 0
                       AND aa.selected_label IS NOT NULL
                    UNION ALL
                    SELECT da.selected_label AS selected_label,
                           da.answered_at AS ts,
                           da.id AS sort_id
                      FROM drill_answers da
                     WHERE da.question_id = w.question_id
                       AND da.is_correct = 0
                       AND da.selected_label IS NOT NULL
                  )
                 ORDER BY ts DESC, sort_id DESC
                 LIMIT 1) AS last_selected_label,
               w.wrong_count,
               w.last_wrong_at,
               w.mastered,
               w.note,
               w.tags
          FROM wrong_book w
          JOIN questions q ON q.id = w.question_id
          JOIN papers p ON p.id = q.paper_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY w.last_wrong_at DESC, w.id DESC
         LIMIT ? OFFSET ?`

      const rows = db.prepare(sql).all(...params) as WrongBookRow[]
      if (rows.length === 0) return []

      // 选项单独一次性取回再按题归组：JOIN options 会让分页行数 ×4，破坏 LIMIT 语义。
      const ids = rows.map((r) => r.question_id)
      const placeholders = ids.map(() => '?').join(',')
      const optionRows = db
        .prepare(
          `SELECT question_id, label, content FROM options
            WHERE question_id IN (${placeholders})
            ORDER BY question_id, label`
        )
        .all(...ids) as OptionRow[]

      const optionsByQuestion = new Map<number, OptionItem[]>()
      for (const o of optionRows) {
        const bucket = optionsByQuestion.get(o.question_id)
        if (bucket) bucket.push({ label: o.label, content: o.content })
        else optionsByQuestion.set(o.question_id, [{ label: o.label, content: o.content }])
      }

      return rows.map((r) => ({
        questionId: r.question_id,
        paperId: r.paper_id,
        qNo: r.q_no,
        paperTitle: r.paper_title,
        section: toSection(r.section),
        stem: r.stem,
        options: optionsByQuestion.get(r.question_id) ?? [],
        answerLabel: r.answer_label,
        lastSelectedLabel: r.last_selected_label,
        explanation: r.explanation,
        audioUrl: null,
        audioStartMs: r.audio_start_ms,
        audioEndMs: r.audio_end_ms,
        wrongCount: r.wrong_count,
        lastWrongAt: r.last_wrong_at,
        mastered: toMastered(r.mastered),
        note: r.note,
        tags: parseTags(r.tags)
      }))
    },

    update(
      questionId: number,
      patch: {
        mastered?: MasteredLevel
        note?: string | null
        tags?: string[]
        upsert?: boolean
        source?: 'manual' | 'review'
      }
    ): void {
      const now = new Date().toISOString()
      const exists = Boolean(existsStmt.get(questionId))

      if (patch.mastered !== undefined) {
        const m = patch.mastered
        if (m !== 0 && m !== 1 && m !== 2) ipcFail('VALIDATION', 'mastered 只能是 0/1/2')
        if (m === 2 && patch.source !== 'review' && isStrictClearModeEnabled(db)) {
          ipcFail(
            'VALIDATION',
            '严格清零模式已开启：禁止手动标为已掌握，请在复习或重练中答对自动清零'
          )
        }
      }

      if (!exists) {
        if (!patch.upsert) {
          ipcFail('NOT_FOUND', `错题 ${questionId} 不在错题本中`)
        }
        const qExists = db
          .prepare<[number], { ok: number }>(`SELECT 1 AS ok FROM questions WHERE id = ?`)
          .get(questionId)
        if (!qExists) {
          ipcFail('NOT_FOUND', `题目 ${questionId} 不存在`)
        }
        const initMastered: MasteredLevel = patch.mastered ?? 0
        const initNote =
          patch.note === undefined || patch.note === null ? null : String(patch.note).slice(0, 2000)
        const initTags =
          patch.tags !== undefined
            ? JSON.stringify(normalizeTags(Array.isArray(patch.tags) ? patch.tags : []))
            : null
        db.prepare(
          `INSERT INTO wrong_book (question_id, wrong_count, last_wrong_at, mastered, note, tags, updated_at)
           VALUES (?, 0, ?, ?, ?, ?, ?)`
        ).run(questionId, now, initMastered, initNote, initTags, now)
        return
      }

      const sets: string[] = ['updated_at = ?']
      const params: unknown[] = [now]

      if (patch.mastered !== undefined) {
        sets.push('mastered = ?')
        params.push(patch.mastered)
      }
      if (patch.note !== undefined) {
        sets.push('note = ?')
        params.push(patch.note === null ? null : String(patch.note).slice(0, 2000))
      }
      if (patch.tags !== undefined) {
        sets.push('tags = ?')
        params.push(JSON.stringify(normalizeTags(Array.isArray(patch.tags) ? patch.tags : [])))
      }
      params.push(questionId)

      db.prepare(`UPDATE wrong_book SET ${sets.join(', ')} WHERE question_id = ?`).run(...params)
    },

    getSummary(): WrongBookSummary {
      const listeningRow = db
        .prepare<
          [],
          { total: number; unmastered: number; vague: number; mastered: number }
        >(
          `SELECT COUNT(*) AS total,
                  COALESCE(SUM(CASE WHEN mastered = 0 THEN 1 ELSE 0 END), 0) AS unmastered,
                  COALESCE(SUM(CASE WHEN mastered = 1 THEN 1 ELSE 0 END), 0) AS vague,
                  COALESCE(SUM(CASE WHEN mastered = 2 THEN 1 ELSE 0 END), 0) AS mastered
             FROM wrong_book`
        )
        .get() ?? { total: 0, unmastered: 0, vague: 0, mastered: 0 }

      let readingRow = { total: 0, unmastered: 0, vague: 0, mastered: 0 }
      if (tableExists(db, 'reading_wrong_book')) {
        readingRow =
          db
            .prepare<
              [],
              { total: number; unmastered: number; vague: number; mastered: number }
            >(
              `SELECT COUNT(*) AS total,
                      COALESCE(SUM(CASE WHEN mastered = 0 THEN 1 ELSE 0 END), 0) AS unmastered,
                      COALESCE(SUM(CASE WHEN mastered = 1 THEN 1 ELSE 0 END), 0) AS vague,
                      COALESCE(SUM(CASE WHEN mastered = 2 THEN 1 ELSE 0 END), 0) AS mastered
                 FROM reading_wrong_book`
            )
            .get() ?? readingRow
      }

      let wtRow = { total: 0, pending: 0, reviewed: 0, low_score: 0 }
      if (tableExists(db, 'writing_translation_submissions')) {
        const hasWtReview = tableExists(db, 'wt_review_book')
        const hasMockSessions = tableExists(db, 'mock_exam_sessions')
        const scoreExpr = hasMockSessions
          ? `COALESCE(
               s.ai_score,
               CASE
                 WHEN s.task_type = 'writing' THEN (
                   SELECT ms.writing_score FROM mock_exam_sessions ms
                    WHERE ms.writing_submission_id = s.id LIMIT 1
                 )
                 ELSE (
                   SELECT ms.translation_score FROM mock_exam_sessions ms
                    WHERE ms.translation_submission_id = s.id LIMIT 1
                 )
               END
             )`
          : `s.ai_score`
        const statusExpr = hasWtReview ? `COALESCE(r.status, 0)` : `0`
        const joinReview = hasWtReview ? `LEFT JOIN wt_review_book r ON r.submission_id = s.id` : ''

        wtRow =
          db
            .prepare<
              [number],
              { total: number; pending: number; reviewed: number; low_score: number }
            >(
              `SELECT COUNT(*) AS total,
                      COALESCE(SUM(CASE WHEN ${statusExpr} < 2 THEN 1 ELSE 0 END), 0) AS pending,
                      COALESCE(SUM(CASE WHEN ${statusExpr} = 2 THEN 1 ELSE 0 END), 0) AS reviewed,
                      COALESCE(SUM(CASE WHEN ${scoreExpr} IS NOT NULL AND ${scoreExpr} < ? THEN 1 ELSE 0 END), 0) AS low_score
                 FROM writing_translation_submissions s
                 ${joinReview}
                WHERE length(trim(s.content)) > 0`
            )
            .get(WT_LOW_SCORE_THRESHOLD) ?? wtRow
      }

      const nowIso = new Date().toISOString()
      const hasVocab = tableExists(db, 'vocab')
      const hasWordbook = tableExists(db, 'wordbook_progress')

      // 跨个人生词本与多本词书按 LOWER(word) 去重，避免共有词被重复计数
      const dueSelects: string[] = []
      const dueParams: string[] = []
      const weakSelects: string[] = []

      if (hasVocab) {
        dueSelects.push(
          `SELECT LOWER(word) AS w FROM vocab WHERE srs_due_at IS NOT NULL AND srs_due_at <= ?`
        )
        dueParams.push(nowIso)
        weakSelects.push(`SELECT LOWER(word) AS w FROM vocab WHERE srs_ease < 2.2`)
      }

      if (hasWordbook) {
        dueSelects.push(
          `SELECT LOWER(word) AS w FROM wordbook_progress WHERE status <> 'familiar' AND srs_due_at IS NOT NULL AND srs_due_at <= ?`
        )
        dueParams.push(nowIso)
        weakSelects.push(
          `SELECT LOWER(word) AS w FROM wordbook_progress WHERE status = 'learning' AND (srs_ease < 2.2 OR (srs_reps = 0 AND last_reviewed_at IS NOT NULL))`
        )
      }

      let vocabDueCount = 0
      let vocabWeakCount = 0

      if (dueSelects.length > 0) {
        const dueRow = db
          .prepare<string[], { cnt: number }>(
            `SELECT COUNT(DISTINCT w) AS cnt FROM (${dueSelects.join(' UNION ALL ')})`
          )
          .get(...dueParams)
        vocabDueCount = dueRow?.cnt ?? 0
      }

      if (weakSelects.length > 0) {
        const weakRow = db
          .prepare<[], { cnt: number }>(
            `SELECT COUNT(DISTINCT w) AS cnt FROM (${weakSelects.join(' UNION ALL ')})`
          )
          .get()
        vocabWeakCount = weakRow?.cnt ?? 0
      }

      return {
        listening: {
          total: listeningRow.total,
          unmastered: listeningRow.unmastered,
          vague: listeningRow.vague,
          mastered: listeningRow.mastered,
          pending: listeningRow.unmastered + listeningRow.vague
        },
        reading: {
          total: readingRow.total,
          unmastered: readingRow.unmastered,
          vague: readingRow.vague,
          mastered: readingRow.mastered,
          pending: readingRow.unmastered + readingRow.vague
        },
        writingTranslation: {
          total: wtRow.total,
          pending: wtRow.pending,
          reviewed: wtRow.reviewed,
          lowScore: wtRow.low_score
        },
        vocabDueCount,
        vocabWeakCount
      }
    },

    upsertReading(
      questionId: number,
      selectedLabel: string | null,
      at: string,
      source: ReadingWrongSource = 'reading'
    ): void {
      if (!tableExists(db, 'reading_wrong_book')) return
      const cleanLabel = selectedLabel ? selectedLabel.trim().toUpperCase() : null
      const strictFlag = isStrictClearModeEnabled(db) ? 1 : 0
      db.prepare(
        `INSERT INTO reading_wrong_book
           (question_id, wrong_count, last_selected_label, last_wrong_at, source, mastered, review_count, note, tags, updated_at)
         VALUES (?, 1, ?, ?, ?, 0, 0, NULL, NULL, ?)
         ON CONFLICT(question_id) DO UPDATE SET
           wrong_count = reading_wrong_book.wrong_count + 1,
           mastered = CASE WHEN ? = 1 THEN 0 ELSE reading_wrong_book.mastered END,
           last_selected_label = COALESCE(excluded.last_selected_label, reading_wrong_book.last_selected_label),
           last_wrong_at = excluded.last_wrong_at,
           source = excluded.source,
           updated_at = excluded.updated_at`
      ).run(questionId, cleanLabel, at, source, at, strictFlag)
    },

    addReadingBatch(questionIds: number[], defaultTag?: string): { added: number; total: number } {
      const uniqueIds = Array.from(
        new Set(questionIds.filter((id) => Number.isInteger(id) && id > 0))
      )
      if (uniqueIds.length === 0) return { added: 0, total: 0 }
      if (!tableExists(db, 'reading_wrong_book')) return { added: 0, total: uniqueIds.length }

      const now = new Date().toISOString()
      const cleanTag = defaultTag?.trim().slice(0, 20)
      const tagsJson = cleanTag ? JSON.stringify([cleanTag]) : null
      const qExistsStmt = db.prepare(`SELECT 1 AS ok FROM reading_questions WHERE id = ?`)
      const rExistsStmt = db.prepare(`SELECT 1 AS ok FROM reading_wrong_book WHERE question_id = ?`)
      const insertStmt = db.prepare(
        `INSERT INTO reading_wrong_book
           (question_id, wrong_count, last_selected_label, last_wrong_at, source, mastered, review_count, note, tags, updated_at)
         VALUES (?, 1, NULL, ?, 'reading', 0, 0, NULL, ?, ?)`
      )

      let added = 0
      const tx = db.transaction(() => {
        for (const qId of uniqueIds) {
          if (!qExistsStmt.get(qId)) continue
          if (rExistsStmt.get(qId)) continue
          insertStmt.run(qId, now, tagsJson, now)
          added += 1
        }
      })
      tx()

      return { added, total: uniqueIds.length }
    },

    listReading(filter?: ReadingWrongBookFilter): ReadingWrongBookItem[] {
      if (!tableExists(db, 'reading_wrong_book')) return []

      const where: string[] = []
      const params: unknown[] = []

      if (filter?.level) {
        where.push('p.level = ?')
        params.push(filter.level)
      }
      if (filter?.section) {
        if (filter.section === 'C') {
          where.push(`rp.section_code IN ('C1', 'C2')`)
        } else {
          where.push('rp.section_code = ?')
          params.push(filter.section)
        }
      }
      if (filter?.mastered !== undefined) {
        where.push('rw.mastered = ?')
        params.push(filter.mastered)
      }
      if (filter?.year !== undefined) {
        where.push('p.year = ?')
        params.push(filter.year)
      }
      if (filter?.source) {
        where.push('rw.source = ?')
        params.push(filter.source)
      }
      if (filter?.tag !== undefined) {
        where.push(
          `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(rw.tags) THEN rw.tags ELSE '[]' END) je WHERE je.value = ?)`
        )
        params.push(filter.tag)
      }

      const limit = clampPaging(filter?.limit, 100)
      const offset = clampPaging(filter?.offset, 0)
      params.push(limit, offset)

      const sql = `
        SELECT rw.question_id,
               rq.paper_id,
               rq.passage_id,
               p.level,
               p.year,
               p.month,
               p.set_no,
               p.title AS paper_title,
               rp.section_code,
               rp.passage_type,
               rp.title AS passage_title,
               rp.paragraphs_json,
               rp.word_bank_json,
               rq.q_no,
               rq.stem,
               rq.stem_zh,
               rq.options_json,
               rq.answer_label,
               rq.locate_para,
               rq.explanation,
               rw.wrong_count,
               rw.review_count,
               rw.last_selected_label,
               rw.last_wrong_at,
               rw.source,
               rw.mastered,
               rw.note,
               rw.tags
          FROM reading_wrong_book rw
          JOIN reading_questions rq ON rq.id = rw.question_id
          JOIN reading_passages rp ON rp.id = rq.passage_id
          JOIN reading_papers p ON p.id = rq.paper_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY rw.last_wrong_at DESC, rw.id DESC
         LIMIT ? OFFSET ?`

      const rows = db.prepare(sql).all(...params) as ReadingWrongRow[]
      if (rows.length === 0) return []

      // 同一篇文章可能有多道错题，按 passage_id 缓存解析后的段落和词库，避免重复 JSON.parse 与查词
      const passageCache = new Map<
        number,
        { paragraphs: ReadingParagraphItem[]; wordBank: ReadingWordBankItem[] }
      >()

      return rows.map((r) => {
        let parsedPassage = passageCache.get(r.passage_id)
        if (!parsedPassage) {
          const paragraphs = parseJsonSafe<ReadingParagraphItem[]>(r.paragraphs_json, [])
          const rawBank = parseJsonSafe<Array<{ label: string; word: string }> | null>(
            r.word_bank_json,
            null
          )
          const wordBank: ReadingWordBankItem[] = rawBank
            ? rawBank.map((item) => {
                const hit = safeLookupWord(item.word)
                return {
                  label: item.label,
                  word: item.word,
                  posHint: hit.found ? extractPosBrief(hit.definition) : undefined,
                  meaningHint: hit.found ? (hit.definition ?? undefined) : undefined
                }
              })
            : []
          parsedPassage = { paragraphs, wordBank }
          passageCache.set(r.passage_id, parsedPassage)
        }

        let locateParagraphText: string | null = null
        let locateParagraphZh: string | null = null
        if (r.locate_para) {
          const targetLabel = r.locate_para.trim().toUpperCase()
          const matched = parsedPassage.paragraphs.find(
            (para) => para.label && para.label.trim().toUpperCase() === targetLabel
          )
          if (matched) {
            locateParagraphText = matched.textEn
            locateParagraphZh = matched.textZh ?? null
          }
        }

        const options = r.options_json ? parseJsonSafe<OptionItem[]>(r.options_json, []) : []

        return {
          questionId: r.question_id,
          paperId: r.paper_id,
          passageId: r.passage_id,
          level: toLevel(r.level),
          year: r.year,
          month: r.month,
          setNo: r.set_no,
          paperTitle: r.paper_title,
          sectionCode: toReadingSection(r.section_code),
          passageType: toPassageType(r.passage_type),
          passageTitle: r.passage_title,
          qNo: r.q_no,
          stem: r.stem,
          stemZh: r.stem_zh,
          options,
          wordBank: parsedPassage.wordBank,
          paragraphs: parsedPassage.paragraphs,
          locatePara: r.locate_para,
          locateParagraphText,
          locateParagraphZh,
          answerLabel: r.answer_label.trim().toUpperCase(),
          lastSelectedLabel: r.last_selected_label,
          explanation: r.explanation,
          wrongCount: r.wrong_count,
          reviewCount: r.review_count,
          lastWrongAt: r.last_wrong_at,
          source: toReadingSource(r.source),
          mastered: toMastered(r.mastered),
          note: r.note,
          tags: parseTags(r.tags)
        }
      })
    },

    updateReading(questionId: number, patch: ReadingWrongBookUpdate): void {
      if (!tableExists(db, 'reading_wrong_book')) {
        ipcFail('NOT_FOUND', `阅读错题 ${questionId} 不在错题本中`)
      }
      const existing = db
        .prepare<[number], { ok: number }>(`SELECT 1 AS ok FROM reading_wrong_book WHERE question_id = ?`)
        .get(questionId)
      if (!existing) {
        ipcFail('NOT_FOUND', `阅读错题 ${questionId} 不在错题本中`)
      }

      const sets: string[] = ['updated_at = ?']
      const params: unknown[] = [new Date().toISOString()]

      if (patch.mastered !== undefined) {
        const m = patch.mastered
        if (m !== 0 && m !== 1 && m !== 2) ipcFail('VALIDATION', 'mastered 只能是 0/1/2')
        if (m === 2 && patch.source !== 'review' && isStrictClearModeEnabled(db)) {
          ipcFail(
            'VALIDATION',
            '严格清零模式已开启：禁止手动标为已掌握，请在阅读错题重做中答对自动清零'
          )
        }
        sets.push('mastered = ?')
        params.push(m)
      }
      if (patch.note !== undefined) {
        sets.push('note = ?')
        params.push(patch.note === null ? null : String(patch.note).slice(0, 2000))
      }
      if (patch.tags !== undefined) {
        sets.push('tags = ?')
        params.push(JSON.stringify(normalizeTags(Array.isArray(patch.tags) ? patch.tags : [])))
      }
      if (patch.incrementReview) {
        sets.push('review_count = review_count + 1')
      }
      params.push(questionId)

      db.prepare(`UPDATE reading_wrong_book SET ${sets.join(', ')} WHERE question_id = ?`).run(
        ...params
      )
    },

    listWtReviews(filter?: WtReviewFilter): WtReviewItem[] {
      if (!tableExists(db, 'writing_translation_submissions')) return []

      const hasWtReview = tableExists(db, 'wt_review_book')
      const hasMockSessions = tableExists(db, 'mock_exam_sessions')

      const where: string[] = ['length(trim(s.content)) > 0']
      const params: unknown[] = []

      const mockScoreExpr = hasMockSessions
        ? `CASE
             WHEN s.task_type = 'writing' THEN (
               SELECT ms.writing_score FROM mock_exam_sessions ms
                WHERE ms.writing_submission_id = s.id LIMIT 1
             )
             ELSE (
               SELECT ms.translation_score FROM mock_exam_sessions ms
                WHERE ms.translation_submission_id = s.id LIMIT 1
             )
           END`
        : `NULL`

      const mockTitleExpr = hasMockSessions
        ? `CASE
             WHEN s.task_type = 'writing' THEN (
               SELECT ms.title FROM mock_exam_sessions ms
                WHERE ms.writing_submission_id = s.id LIMIT 1
             )
             ELSE (
               SELECT ms.title FROM mock_exam_sessions ms
                WHERE ms.translation_submission_id = s.id LIMIT 1
             )
           END`
        : `NULL`

      const effectiveScoreExpr = `COALESCE(s.ai_score, ${mockScoreExpr})`
      const statusExpr = hasWtReview ? `COALESCE(r.status, 0)` : `0`

      if (filter?.taskType) {
        where.push('s.task_type = ?')
        params.push(filter.taskType)
      }
      if (filter?.level === 'CET4') {
        where.push(`s.set_key LIKE 'cet4-%'`)
      } else if (filter?.level === 'CET6') {
        where.push(`s.set_key NOT LIKE 'cet4-%'`)
      }
      if (filter?.status !== undefined) {
        where.push(`${statusExpr} = ?`)
        params.push(filter.status)
      }
      if (filter?.onlyLowScore) {
        where.push(`${effectiveScoreExpr} IS NOT NULL AND ${effectiveScoreExpr} < ?`)
        params.push(WT_LOW_SCORE_THRESHOLD)
      }
      if (filter?.onlyGraded) {
        where.push(`(${effectiveScoreExpr} IS NOT NULL OR (s.ai_feedback IS NOT NULL AND length(trim(s.ai_feedback)) > 0))`)
      }
      if (filter?.tag !== undefined) {
        if (!hasWtReview) return []
        where.push(
          `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(r.tags) THEN r.tags ELSE '[]' END) je WHERE je.value = ?)`
        )
        params.push(filter.tag)
      }

      const limit = clampPaging(filter?.limit, 100)
      const offset = clampPaging(filter?.offset, 0)
      params.push(limit, offset)

      const joinReview = hasWtReview ? `LEFT JOIN wt_review_book r ON r.submission_id = s.id` : ''
      const selectReview = hasWtReview
        ? `r.status AS review_status, r.note AS review_note, r.tags AS review_tags`
        : `0 AS review_status, NULL AS review_note, NULL AS review_tags`

      const sql = `
        SELECT s.id AS submission_id,
               s.set_key,
               s.task_type,
               s.content,
               s.word_count,
               s.duration_ms,
               s.ai_feedback,
               s.ai_score,
               s.ai_model,
               s.created_at,
               s.updated_at,
               ${selectReview},
               ${mockScoreExpr} AS mock_score,
               ${mockTitleExpr} AS mock_title
          FROM writing_translation_submissions s
          ${joinReview}
         WHERE ${where.join(' AND ')}
         ORDER BY CASE WHEN ${statusExpr} < 2 THEN 0 ELSE 1 END ASC,
                  s.updated_at DESC,
                  s.id DESC
         LIMIT ? OFFSET ?`

      const rows = db.prepare(sql).all(...params) as WtReviewRow[]
      if (rows.length === 0) return []

      const setCache = new Map<string, WtSetDetail | null>()
      return rows.map((r) => {
        if (!setCache.has(r.set_key)) {
          setCache.set(r.set_key, safeGetWtSet(r.set_key))
        }
        const detail = setCache.get(r.set_key) ?? null
        const fallback = parseSetKeyFallback(r.set_key)
        const taskType: WtTaskType = r.task_type === 'translation' ? 'translation' : 'writing'
        const level: 'CET4' | 'CET6' = detail?.level === 'CET4' ? 'CET4' : fallback.level
        const score = r.ai_score !== null ? r.ai_score : r.mock_score

        return {
          submissionId: r.submission_id,
          setKey: r.set_key,
          level,
          year: detail?.year ?? fallback.year,
          month: detail?.month ?? fallback.month,
          setNo: detail?.setNo ?? fallback.setNo,
          title: detail?.title ?? fallback.title,
          taskType,
          topicSummary:
            taskType === 'writing'
              ? (detail?.writing.topicSummary ?? '')
              : (detail?.translation.topicSummary ?? ''),
          category: taskType === 'translation' ? (detail?.translation.category ?? null) : null,
          promptText:
            taskType === 'writing'
              ? (detail?.writing.directions ?? '')
              : (detail?.translation.sourceCn ?? ''),
          openingSentence:
            taskType === 'writing' ? (detail?.writing.openingSentence || null) : null,
          userContent: r.content,
          wordCount: r.word_count,
          durationMs: r.duration_ms,
          aiScore: score,
          aiFeedback: r.ai_feedback,
          aiModel: r.ai_model,
          referenceText:
            taskType === 'writing'
              ? (detail?.writing.essay ?? '')
              : (detail?.translation.transEn ?? ''),
          referenceZh: taskType === 'writing' ? (detail?.writing.essayCn || null) : null,
          fromMock: r.mock_title !== null,
          mockTitle: r.mock_title,
          status: toMastered(r.review_status),
          note: r.review_note,
          tags: parseTags(r.review_tags),
          createdAt: r.created_at,
          updatedAt: r.updated_at
        }
      })
    },

    updateWtReview(submissionId: number, patch: WtReviewUpdate): void {
      const subExists = db
        .prepare<[number], { ok: number }>(
          `SELECT 1 AS ok FROM writing_translation_submissions WHERE id = ?`
        )
        .get(submissionId)
      if (!subExists) {
        ipcFail('NOT_FOUND', `写译作答记录 ${submissionId} 不存在`)
      }
      if (!tableExists(db, 'wt_review_book')) {
        ipcFail('DB', 'wt_review_book 表尚未初始化')
      }

      if (patch.status !== undefined && patch.status !== 0 && patch.status !== 1 && patch.status !== 2) {
        ipcFail('VALIDATION', 'status 只能是 0/1/2')
      }

      const existing = db
        .prepare<[number], { status: number; note: string | null; tags: string | null }>(
          `SELECT status, note, tags FROM wt_review_book WHERE submission_id = ?`
        )
        .get(submissionId)

      const nextStatus = patch.status !== undefined ? patch.status : (existing?.status ?? 0)
      const nextNote =
        patch.note !== undefined
          ? patch.note === null
            ? null
            : String(patch.note).slice(0, 2000)
          : (existing?.note ?? null)
      const nextTags =
        patch.tags !== undefined
          ? JSON.stringify(normalizeTags(Array.isArray(patch.tags) ? patch.tags : []))
          : (existing?.tags ?? null)
      const now = new Date().toISOString()

      db.prepare(
        `INSERT INTO wt_review_book (submission_id, status, note, tags, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(submission_id) DO UPDATE SET
           status = excluded.status,
           note = excluded.note,
           tags = excluded.tags,
           updated_at = excluded.updated_at`
      ).run(submissionId, nextStatus, nextNote, nextTags, now)
    },

    recordReview(input): void {
      const count = clampInt(input.count, 0, 10_000, 0)
      if (count === 0) return
      const correctCount = clampInt(input.correctCount, 0, count, 0)
      void correctCount
      const durationMs = clampInt(input.durationMs ?? 0, 0, 7_200_000, 0)
      const nowIso = new Date().toISOString()
      db.prepare(
        `INSERT INTO activity_log (kind, paper_id, started_at, duration_ms)
         VALUES ('wrongbook_review', NULL, ?, ?)`
      ).run(nowIso, durationMs)
    }
  }
}

let cachedDb: Database.Database | null = null
let singleton: WrongBookRepository | null = null

/** 主进程单例。首次调用时才打开连接，保证 getDb() 里的迁移已执行；数据库重建时自动刷新。 */
function repo(): WrongBookRepository {
  const currentDb = getDb()
  if (!singleton || cachedDb !== currentDb) {
    cachedDb = currentDb
    singleton = createWrongBookRepository(currentDb)
  }
  return singleton
}

export const wrongBookRepo: WrongBookRepository = {
  upsert: (questionId, at) => repo().upsert(questionId, at),
  addBatch: (questionIds, defaultTag) => repo().addBatch(questionIds, defaultTag),
  list: (q) => repo().list(q),
  update: (questionId, patch) => repo().update(questionId, patch),
  getSummary: () => repo().getSummary(),
  upsertReading: (questionId, selectedLabel, at, source) =>
    repo().upsertReading(questionId, selectedLabel, at, source),
  addReadingBatch: (questionIds, defaultTag) => repo().addReadingBatch(questionIds, defaultTag),
  listReading: (filter) => repo().listReading(filter),
  updateReading: (questionId, patch) => repo().updateReading(questionId, patch),
  listWtReviews: (filter) => repo().listWtReviews(filter),
  updateWtReview: (submissionId, patch) => repo().updateWtReview(submissionId, patch),
  recordReview: (input) => repo().recordReview(input)
}
