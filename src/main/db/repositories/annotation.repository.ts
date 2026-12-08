import type Database from 'better-sqlite3'
import { getDb, getDbGeneration } from '../index'
import { ipcFail } from '../../utils/errors'
import type {
  AnnotationColorLabels,
  TextAnnotationColor,
  TextAnnotationCreateInput,
  TextAnnotationItem,
  TextAnnotationListQuery,
  TextAnnotationTargetType,
  TextAnnotationUpdateInput
} from '../../../shared/types/domain'

export const SETTINGS_KEY_ANNOTATION_COLOR_LABELS = 'annotations.colorLabels'

export const DEFAULT_ANNOTATION_COLOR_LABELS: AnnotationColorLabels = {
  amber: '同义替换',
  rose: '干扰陷阱',
  teal: '长难句',
  violet: '熟词僻义'
}

interface AnnotationRow {
  id: number
  target_type: string
  target_id: string
  paper_ref: string
  paper_title: string | null
  start_offset: number
  end_offset: number
  quote_text: string
  color: string
  note: string | null
  translation: string | null
  created_at: string
  updated_at: string
}

function toTargetType(raw: string): TextAnnotationTargetType {
  if (raw === 'listening_transcript' || raw === 'reading_paragraph' || raw === 'question_option') {
    return raw
  }
  return 'reading_paragraph'
}

function toColor(raw: string): TextAnnotationColor {
  if (raw === 'amber' || raw === 'rose' || raw === 'teal' || raw === 'violet') {
    return raw
  }
  return 'amber'
}

function mapRow(row: AnnotationRow): TextAnnotationItem {
  return {
    id: row.id,
    targetType: toTargetType(row.target_type),
    targetId: row.target_id,
    paperRef: row.paper_ref,
    paperTitle: row.paper_title,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    quoteText: row.quote_text,
    color: toColor(row.color),
    note: row.note,
    translation: row.translation,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

function normalizeColorLabels(raw?: Partial<Record<TextAnnotationColor, unknown>>): AnnotationColorLabels {
  const pick = (key: TextAnnotationColor): string => {
    const val = raw?.[key]
    if (typeof val === 'string') {
      const trimmed = val.trim().slice(0, 24)
      if (trimmed.length > 0) return trimmed
    }
    return DEFAULT_ANNOTATION_COLOR_LABELS[key]
  }
  return {
    amber: pick('amber'),
    rose: pick('rose'),
    teal: pick('teal'),
    violet: pick('violet')
  }
}

export interface AnnotationRepository {
  list(query?: TextAnnotationListQuery): TextAnnotationItem[]
  findById(id: number): TextAnnotationItem | null
  create(input: TextAnnotationCreateInput): TextAnnotationItem
  update(input: TextAnnotationUpdateInput): TextAnnotationItem
  delete(id: number): void
  getColorLabels(): AnnotationColorLabels
  setColorLabels(labels: AnnotationColorLabels): AnnotationColorLabels
}

export function createAnnotationRepository(db: Database.Database): AnnotationRepository {
  const selectByIdStmt = db.prepare<[number], AnnotationRow>(
    `SELECT * FROM text_annotations WHERE id = ?`
  )
  const selectSettingStmt = db.prepare<[string], { value: string }>(
    `SELECT value FROM settings WHERE key = ?`
  )
  const upsertSettingStmt = db.prepare<[string, string, string]>(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )

  return {
    list(query?: TextAnnotationListQuery): TextAnnotationItem[] {
      const conditions: string[] = []
      const params: unknown[] = []

      if (query?.targetType) {
        conditions.push('target_type = ?')
        params.push(query.targetType)
      }
      if (query?.targetIds && query.targetIds.length > 0) {
        const placeholders = query.targetIds.map(() => '?').join(', ')
        conditions.push(`target_id IN (${placeholders})`)
        params.push(...query.targetIds)
      }
      if (query?.paperRef) {
        conditions.push('paper_ref = ?')
        params.push(query.paperRef)
      }
      if (query?.color) {
        conditions.push('color = ?')
        params.push(query.color)
      }
      if (query?.search && query.search.trim().length > 0) {
        const pattern = `%${escapeLike(query.search.trim())}%`
        conditions.push(
          `(quote_text LIKE ? ESCAPE '\\' OR COALESCE(note, '') LIKE ? ESCAPE '\\' OR COALESCE(translation, '') LIKE ? ESCAPE '\\' OR COALESCE(paper_title, '') LIKE ? ESCAPE '\\')`
        )
        params.push(pattern, pattern, pattern, pattern)
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
      const sql = `SELECT * FROM text_annotations ${whereClause} ORDER BY updated_at DESC, id DESC`
      const rows = db.prepare(sql).all(...params) as AnnotationRow[]
      return rows.map(mapRow)
    },

    findById(id: number): TextAnnotationItem | null {
      const row = selectByIdStmt.get(id)
      return row ? mapRow(row) : null
    },

    create(input: TextAnnotationCreateInput): TextAnnotationItem {
      if (input.startOffset < 0 || input.endOffset <= input.startOffset) {
        ipcFail('VALIDATION', '批注起止偏移量不合法（需满足 0 <= startOffset < endOffset）')
      }
      if (!input.quoteText.trim()) {
        ipcFail('VALIDATION', '批注引用文本不能为空')
      }

      const now = new Date().toISOString()
      const color = input.color ?? 'amber'
      const paperTitle = input.paperTitle?.trim() || null
      const note = input.note !== undefined && input.note !== null ? input.note.trim() || null : null
      const translation =
        input.translation !== undefined && input.translation !== null
          ? input.translation.trim() || null
          : null

      const info = db
        .prepare(
          `INSERT INTO text_annotations (
            target_type, target_id, paper_ref, paper_title,
            start_offset, end_offset, quote_text, color, note, translation,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.targetType,
          input.targetId,
          input.paperRef,
          paperTitle,
          input.startOffset,
          input.endOffset,
          input.quoteText,
          color,
          note,
          translation,
          now,
          now
        )

      const created = selectByIdStmt.get(Number(info.lastInsertRowid))
      if (!created) {
        ipcFail('DB', '创建文本批注后读取失败')
      }
      return mapRow(created)
    },

    update(input: TextAnnotationUpdateInput): TextAnnotationItem {
      const existing = selectByIdStmt.get(input.id)
      if (!existing) {
        ipcFail('NOT_FOUND', `文本批注 ${input.id} 不存在`)
      }

      const nextColor = input.color ?? toColor(existing.color)
      const nextNote =
        input.note === undefined ? existing.note : input.note === null ? null : input.note.trim() || null
      const nextTranslation =
        input.translation === undefined
          ? existing.translation
          : input.translation === null
            ? null
            : input.translation.trim() || null
      const now = new Date().toISOString()

      db.prepare(
        `UPDATE text_annotations
         SET color = ?, note = ?, translation = ?, updated_at = ?
         WHERE id = ?`
      ).run(nextColor, nextNote, nextTranslation, now, input.id)

      const updated = selectByIdStmt.get(input.id)
      if (!updated) {
        ipcFail('DB', `更新文本批注 ${input.id} 后读取失败`)
      }
      return mapRow(updated)
    },

    delete(id: number): void {
      db.prepare(`DELETE FROM text_annotations WHERE id = ?`).run(id)
    },

    getColorLabels(): AnnotationColorLabels {
      const row = selectSettingStmt.get(SETTINGS_KEY_ANNOTATION_COLOR_LABELS)
      if (!row?.value) {
        return { ...DEFAULT_ANNOTATION_COLOR_LABELS }
      }
      try {
        const parsed = JSON.parse(row.value) as Partial<Record<TextAnnotationColor, unknown>>
        return normalizeColorLabels(parsed)
      } catch {
        return { ...DEFAULT_ANNOTATION_COLOR_LABELS }
      }
    },

    setColorLabels(labels: AnnotationColorLabels): AnnotationColorLabels {
      const normalized = normalizeColorLabels(labels)
      upsertSettingStmt.run(
        SETTINGS_KEY_ANNOTATION_COLOR_LABELS,
        JSON.stringify(normalized),
        new Date().toISOString()
      )
      return normalized
    }
  }
}

let cachedDb: Database.Database | null = null
let cachedGeneration = -1
let singleton: AnnotationRepository | null = null

function repo(): AnnotationRepository {
  const currentDb = getDb()
  const currentGen = getDbGeneration()
  if (!singleton || cachedDb !== currentDb || cachedGeneration !== currentGen) {
    cachedDb = currentDb
    cachedGeneration = currentGen
    singleton = createAnnotationRepository(currentDb)
  }
  return singleton
}

export const annotationRepo: AnnotationRepository = {
  list: (query) => repo().list(query),
  findById: (id) => repo().findById(id),
  create: (input) => repo().create(input),
  update: (input) => repo().update(input),
  delete: (id) => repo().delete(id),
  getColorLabels: () => repo().getColorLabels(),
  setColorLabels: (labels) => repo().setColorLabels(labels)
}
