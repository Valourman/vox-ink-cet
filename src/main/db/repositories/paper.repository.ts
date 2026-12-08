import { basename } from 'node:path'
import type Database from 'better-sqlite3'
import { getDictData, lemmatizeWord } from '../../services/vocab/dict.service'
import { getDb } from '../index'
import { toQuestionType, toSection } from './common'
import {
  CET4_SECTION_TITLES,
  CET6_SECTION_TITLES,
  type AudioAssetInfo,
  type ExamLevel,
  type ListeningDifficultyLevel,
  type ListeningDifficultyMeta,
  type ListeningLoopHistoryItem,
  type PaperDetail,
  type PaperSummary,
  type PaperUpsertInput,
  type PeaksPayload,
  type QuestionDetail,
  type RecordListeningLoopInput,
  type SectionCode,
  type SectionGroup,
  type StemSource,
  type TranscriptLine
} from '../../../shared/types/domain'

/**
 * 试卷聚合根仓储。删除试卷依赖 ON DELETE CASCADE 级联清理子表。
 *
 * 所有查询走 better-sqlite3 预编译语句：列表页必须一次查完（子查询聚合），
 * 严禁「先查卷再逐卷查题数」的 N+1。
 */

const SECTIONS: SectionCode[] = ['A', 'B', 'C']
const ATTEMPT_SUBMITTED = 'submitted'

export interface OptionsScanSource {
  questions: Array<{ id: number; qNo: number; section: SectionCode }>
  optionsByQuestion: Map<number, Array<{ label: string; content: string }>>
}

export interface SectionPreviewSource {
  title: string
  level: string
  questions: Array<{
    id: number
    qNo: number
    type: string
    stem: string | null
    options: Array<{ label: string; content: string }>
  }>
}

export interface PaperMeta {
  id: number
  title: string
  level: 'CET4' | 'CET6'
}

export interface PaperAudioSource {
  filePath: string
  level: string
}

export interface PaperRepository {
  count(): number
  list(): PaperSummary[]
  findMetaById(paperId: number): PaperMeta | null
  findDetail(paperId: number): PaperDetail | null
  getAudioSourceMap(paperIds: number[]): Map<number, PaperAudioSource>
  getOptionsScanSource(paperId: number): OptionsScanSource | null
  getSectionPreviewSource(paperId: number, section: SectionCode): SectionPreviewSource | null
  listLoopHistory(limit?: number): ListeningLoopHistoryItem[]
  recordLoop(input: RecordListeningLoopInput): ListeningLoopHistoryItem
  deleteLoop(id: number): void
  upsert(input: PaperUpsertInput): number
  remove(paperId: number): void
}

interface PaperMetaRow {
  id: number
  title: string
  level: string | null
}

type QuestionUpsertRow = PaperUpsertInput['questions'][number] & {
  topic?: string | null
  topicSource?: string | null
}

type TranscriptUpsertRow = PaperUpsertInput['transcripts'][number] & {
  aligned?: 0 | 1 | boolean | null
}

interface PaperListRow {
  id: number
  year: number
  month: number
  set_no: number
  title: string
  level?: string
  duration_ms: number | null
  question_count: number
  last_score: number | null
  attempt_count: number
}

interface AudioRow {
  id: number
  file_path: string
  duration_ms: number
  peaks: string | null
}

interface QuestionRow {
  id: number
  section: string
  q_no: number
  type: string
  stem: string | null
  stem_source: string | null
  audio_start_ms: number | null
  audio_end_ms: number | null
}

interface OptionRow {
  question_id: number
  label: string
  content: string
}

interface TranscriptRow {
  id: number
  section: string
  seq: number
  speaker: string | null
  text_en: string
  text_zh: string | null
  start_ms: number
  end_ms: number
  question_id: number | null
  aligned: number
}

interface LoopHistoryRow {
  id: number
  paper_id: number
  paper_title: string
  paper_level: string | null
  section: string
  start_ms: number
  end_ms: number
  excerpt_en: string
  excerpt_zh: string | null
  loop_count: number
  created_at: string
  updated_at: string
}

interface CachedDifficulty {
  difficultyLevel: ListeningDifficultyLevel
  difficultyMeta: ListeningDifficultyMeta
}

function resolveExamLevel(level: string | null | undefined, title: string): ExamLevel {
  const upperLevel = (level ?? '').toUpperCase()
  const upperTitle = title.toUpperCase()
  if (upperLevel === 'CET4' || upperTitle.includes('CET-4') || upperTitle.includes('CET4')) {
    return 'CET4'
  }
  return 'CET6'
}

function mapLoopHistory(row: LoopHistoryRow): ListeningLoopHistoryItem {
  return {
    id: row.id,
    paperId: row.paper_id,
    paperTitle: row.paper_title,
    level: resolveExamLevel(row.paper_level, row.paper_title),
    section: row.section,
    startMs: row.start_ms,
    endMs: row.end_ms,
    excerptEn: row.excerpt_en,
    excerptZh: row.excerpt_zh,
    loopCount: row.loop_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function normalizeFingerprint(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 120)
}

function normalizeMetric(value: number, min: number, max: number): number {
  if (max <= min) return 0.5
  return (value - min) / (max - min)
}

function quantileToLevel(ratio: number): ListeningDifficultyLevel {
  if (ratio < 0.2) return 1
  if (ratio < 0.4) return 2
  if (ratio < 0.6) return 3
  if (ratio < 0.8) return 4
  return 5
}

/** 列表与详情共用的聚合 SELECT：题数、最近一次已提交得分、已提交次数 */
const PAPER_SELECT = `
  SELECT p.id, p.year, p.month, p.set_no, p.title, p.level,
         COALESCE(p.duration_ms,
                  (SELECT a.duration_ms FROM audio_assets a
                    WHERE a.paper_id = p.id ORDER BY a.id LIMIT 1)) AS duration_ms,
         (SELECT COUNT(*) FROM questions q WHERE q.paper_id = p.id) AS question_count,
         (SELECT a.scaled_score FROM attempts a
            WHERE a.paper_id = p.id AND a.status = '${ATTEMPT_SUBMITTED}'
            ORDER BY a.finished_at DESC, a.id DESC LIMIT 1) AS last_score,
         (SELECT COUNT(*) FROM attempts a
            WHERE a.paper_id = p.id AND a.status = '${ATTEMPT_SUBMITTED}') AS attempt_count
    FROM papers p`

const PAPER_ORDER = ' ORDER BY p.year DESC, p.month DESC, p.set_no ASC'

function toStemSource(raw: string | null): StemSource | null {
  if (raw === 'printed' || raw === 'asr') return raw
  return null
}

function parsePeaks(raw: string | null): PeaksPayload | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    // 兼容早期只存扁平数组的形态：当作 peaks，rms 复用同一份
    if (Array.isArray(parsed)) {
      const series = parsed as number[]
      if (series.length === 0) return null
      return { points: series.length, sampleRate: 0, durationMs: 0, peaks: series, rms: series }
    }
    if (parsed && typeof parsed === 'object') {
      const o = parsed as Record<string, unknown>
      const peaks = Array.isArray(o.peaks) ? (o.peaks as number[]) : null
      const rms = Array.isArray(o.rms) ? (o.rms as number[]) : null
      const series = peaks ?? rms
      if (!series || series.length === 0) return null
      return {
        points: typeof o.points === 'number' ? o.points : series.length,
        sampleRate: typeof o.sampleRate === 'number' ? o.sampleRate : 0,
        durationMs: typeof o.durationMs === 'number' ? o.durationMs : 0,
        peaks: peaks ?? series,
        rms: rms ?? series
      }
    }
    return null
  } catch {
    return null
  }
}

function toSummary(row: PaperListRow): PaperSummary {
  return {
    id: row.id,
    year: row.year,
    month: row.month,
    setNo: row.set_no,
    title: row.title,
    level: row.level,
    questionCount: row.question_count,
    durationMs: row.duration_ms,
    lastScore: row.last_score,
    attemptCount: row.attempt_count
  }
}

function mapQuestion(row: QuestionRow, options: OptionRow[]): QuestionDetail {
  return {
    id: row.id,
    qNo: row.q_no,
    type: toQuestionType(row.type),
    stem: row.stem,
    stemSource: toStemSource(row.stem_source),
    options: options.map((o) => ({ label: o.label, content: o.content })),
    audioStartMs: row.audio_start_ms,
    audioEndMs: row.audio_end_ms
    // 刻意不含 answerLabel
  }
}

function mapTranscript(row: TranscriptRow): TranscriptLine {
  return {
    id: row.id,
    seq: row.seq,
    speaker: row.speaker,
    textEn: row.text_en,
    textZh: row.text_zh,
    startMs: row.start_ms,
    endMs: row.end_ms,
    questionId: row.question_id,
    aligned: row.aligned === 0 ? 0 : 1
  }
}

export function createPaperRepository(db: Database.Database): PaperRepository {
  const difficultyCache = new Map<number, CachedDifficulty>()
  const listStmt = db.prepare(`${PAPER_SELECT}${PAPER_ORDER}`)
  const findStmt = db.prepare(`${PAPER_SELECT} WHERE p.id = ?`)
  const findMetaStmt = db.prepare(`SELECT id, title, level FROM papers WHERE id = ?`)
  const audioStmt = db.prepare(
    `SELECT id, file_path, duration_ms, peaks FROM audio_assets WHERE paper_id = ? ORDER BY id LIMIT 1`
  )
  const questionsStmt = db.prepare(
    `SELECT id, section, q_no, type, stem, stem_source, audio_start_ms, audio_end_ms
       FROM questions WHERE paper_id = ? ORDER BY q_no`
  )
  const optionsStmt = db.prepare(
    `SELECT o.question_id, o.label, o.content FROM options o
       JOIN questions q ON q.id = o.question_id
      WHERE q.paper_id = ?
      ORDER BY o.question_id, o.label`
  )
  const transcriptsStmt = db.prepare(
    `SELECT id, section, seq, speaker, text_en, text_zh, start_ms, end_ms, question_id, aligned
       FROM transcripts WHERE paper_id = ? ORDER BY seq`
  )
  const listLoopStmt = db.prepare(
    `SELECT h.id, h.paper_id, p.title AS paper_title, p.level AS paper_level,
            h.section, h.start_ms, h.end_ms, h.excerpt_en, h.excerpt_zh,
            h.loop_count, h.created_at, h.updated_at
       FROM listening_loop_history h
       JOIN papers p ON p.id = h.paper_id
      ORDER BY h.updated_at DESC, h.id DESC
      LIMIT ?`
  )
  const findLoopByIdStmt = db.prepare(
    `SELECT h.id, h.paper_id, p.title AS paper_title, p.level AS paper_level,
            h.section, h.start_ms, h.end_ms, h.excerpt_en, h.excerpt_zh,
            h.loop_count, h.created_at, h.updated_at
       FROM listening_loop_history h
       JOIN papers p ON p.id = h.paper_id
      WHERE h.id = ?`
  )
  const findNearbyLoopStmt = db.prepare(
    `SELECT id FROM listening_loop_history
      WHERE paper_id = ? AND ABS(start_ms - ?) <= 1500 AND ABS(end_ms - ?) <= 1500
      ORDER BY updated_at DESC, id DESC
      LIMIT 1`
  )

  function ensureDifficultyCache(rows: PaperListRow[]): void {
    const uncached = rows.filter((r) => !difficultyCache.has(r.id))
    if (uncached.length === 0) return

    const dict = getDictData()
    const rawMetricsByLevel = new Map<
      ExamLevel,
      Array<{ paperId: number; meta: ListeningDifficultyMeta }>
    >()

    const ids = uncached.map((r) => r.id)
    const placeholders = ids.map(() => '?').join(',')
    const transcriptRows = db
      .prepare<
        number[],
        { paper_id: number; text_en: string; start_ms: number; end_ms: number }
      >(
        `SELECT paper_id, text_en, start_ms, end_ms
           FROM transcripts
          WHERE paper_id IN (${placeholders})
          ORDER BY paper_id, seq`
      )
      .all(...ids)

    const linesByPaper = new Map<
      number,
      Array<{ text_en: string; start_ms: number; end_ms: number }>
    >()
    for (const tr of transcriptRows) {
      const bucket = linesByPaper.get(tr.paper_id)
      if (bucket) bucket.push(tr)
      else linesByPaper.set(tr.paper_id, [tr])
    }

    for (const row of uncached) {
      const lines = linesByPaper.get(row.id)
      if (!lines || lines.length === 0) continue

      const examLevel = resolveExamLevel(row.level, row.title)
      let totalWords = 0
      let hardWords = 0
      let sentenceCount = 0
      let speakingMs = 0

      for (const line of lines) {
        const span = Math.max(0, line.end_ms - line.start_ms)
        speakingMs += span

        const parts = line.text_en.split(/[.!?]+/).filter((s) => s.trim().length > 0)
        sentenceCount += Math.max(1, parts.length)

        const tokens = line.text_en.match(/[a-zA-Z]+(?:'[a-zA-Z]+)?/g)
        if (!tokens) continue
        for (const token of tokens) {
          totalWords += 1
          const lower = token.toLowerCase()
          if (lower.length < 3) continue
          const lemma = lemmatizeWord(lower, dict)
          const entry = dict.entries[lemma]
          const wordLevel = entry?.[2]
          const isHard =
            examLevel === 'CET4'
              ? wordLevel === 'cet6' || wordLevel === 'advanced' || (!entry && lemma.length >= 6)
              : wordLevel === 'advanced' ||
                (wordLevel === 'cet6' && lemma.length >= 7) ||
                (!entry && lemma.length >= 7)
          if (isHard) hardWords += 1
        }
      }

      if (totalWords === 0) continue

      const effectiveMinutes = Math.max(
        0.5,
        (speakingMs > 0 ? speakingMs : (row.duration_ms ?? 0)) / 60_000
      )
      const meta: ListeningDifficultyMeta = {
        wpm: Math.round(totalWords / effectiveMinutes),
        hardWordRatio: Number((hardWords / totalWords).toFixed(3)),
        avgSentenceWords: Number((totalWords / Math.max(1, sentenceCount)).toFixed(1))
      }

      const cohort = rawMetricsByLevel.get(examLevel)
      if (cohort) cohort.push({ paperId: row.id, meta })
      else rawMetricsByLevel.set(examLevel, [{ paperId: row.id, meta }])
    }

    for (const cohort of rawMetricsByLevel.values()) {
      if (cohort.length === 1) {
        difficultyCache.set(cohort[0].paperId, {
          difficultyLevel: 3,
          difficultyMeta: cohort[0].meta
        })
        continue
      }

      const wpms = cohort.map((c) => c.meta.wpm)
      const ratios = cohort.map((c) => c.meta.hardWordRatio)
      const sentLens = cohort.map((c) => c.meta.avgSentenceWords)
      const minWpm = Math.min(...wpms)
      const maxWpm = Math.max(...wpms)
      const minRatio = Math.min(...ratios)
      const maxRatio = Math.max(...ratios)
      const minSent = Math.min(...sentLens)
      const maxSent = Math.max(...sentLens)

      const scored = cohort
        .map((c) => ({
          ...c,
          score:
            0.45 * normalizeMetric(c.meta.hardWordRatio, minRatio, maxRatio) +
            0.35 * normalizeMetric(c.meta.wpm, minWpm, maxWpm) +
            0.2 * normalizeMetric(c.meta.avgSentenceWords, minSent, maxSent)
        }))
        .sort((a, b) => a.score - b.score)

      const denom = scored.length - 1
      scored.forEach((item, idx) => {
        difficultyCache.set(item.paperId, {
          difficultyLevel: quantileToLevel(idx / denom),
          difficultyMeta: item.meta
        })
      })
    }
  }

  function buildDuplicateAudioMap(rows: PaperListRow[]): Map<number, string> {
    const dupMap = new Map<number, string>()
    if (rows.length === 0) return dupMap

    const audioByPaper = new Map<number, { checksum: string | null; durationMs: number | null }>()
    for (const a of db
      .prepare<[], { paper_id: number; checksum: string | null; duration_ms: number }>(
        `SELECT paper_id, checksum, duration_ms FROM audio_assets ORDER BY id`
      )
      .all()) {
      if (!audioByPaper.has(a.paper_id)) {
        audioByPaper.set(a.paper_id, { checksum: a.checksum, durationMs: a.duration_ms })
      }
    }

    const snippetByPaper = new Map<number, string>()
    const lineCountByPaper = new Map<number, number>()
    for (const t of db
      .prepare<[], { paper_id: number; text_en: string }>(
        `SELECT paper_id, text_en FROM transcripts WHERE seq <= 4 ORDER BY paper_id, seq`
      )
      .all()) {
      const count = lineCountByPaper.get(t.paper_id) ?? 0
      if (count >= 3) continue
      lineCountByPaper.set(t.paper_id, count + 1)
      const prev = snippetByPaper.get(t.paper_id) ?? ''
      snippetByPaper.set(t.paper_id, prev ? `${prev} ${t.text_en}` : t.text_en)
    }

    const seenKeys = new Map<string, number>()
    for (const row of rows) {
      const examLevel = resolveExamLevel(row.level, row.title)
      const periodPrefix = `${examLevel}:${row.year}:${row.month}`
      const audio = audioByPaper.get(row.id)
      const checksum = audio?.checksum?.trim() || ''
      const fp = normalizeFingerprint(snippetByPaper.get(row.id) ?? '')
      const durSec = Math.round((audio?.durationMs ?? row.duration_ms ?? 0) / 1000)

      const csKey = checksum ? `${periodPrefix}:cs:${checksum}` : null
      const fpKey = fp.length >= 20 ? `${periodPrefix}:fp:${durSec}:${fp}` : null

      const matchedSetNo =
        (csKey ? seenKeys.get(csKey) : undefined) ??
        (fpKey ? seenKeys.get(fpKey) : undefined)

      if (matchedSetNo !== undefined) {
        dupMap.set(row.id, `音频同第 ${matchedSetNo} 套`)
      } else {
        if (csKey) seenKeys.set(csKey, row.set_no)
        if (fpKey) seenKeys.set(fpKey, row.set_no)
      }
    }

    return dupMap
  }

  return {
    count(): number {
      const row = db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM papers`).get()
      return row?.count ?? 0
    },

    list(): PaperSummary[] {
      const rows = listStmt.all() as PaperListRow[]
      ensureDifficultyCache(rows)
      const duplicateAudioMap = buildDuplicateAudioMap(rows)

      return rows.map((row) => {
        const diff = difficultyCache.get(row.id)
        return {
          ...toSummary(row),
          duplicateAudioOfTitle: duplicateAudioMap.get(row.id) ?? null,
          difficultyLevel: diff?.difficultyLevel ?? null,
          difficultyMeta: diff?.difficultyMeta ?? null
        }
      })
    },

    findMetaById(paperId: number): PaperMeta | null {
      const row = findMetaStmt.get(paperId) as PaperMetaRow | undefined
      if (!row) return null
      const isCet4 =
        (row.level ?? '').toUpperCase() === 'CET4' ||
        row.title.toUpperCase().includes('CET-4') ||
        row.title.toUpperCase().includes('CET4')
      return {
        id: row.id,
        title: row.title,
        level: isCet4 ? 'CET4' : 'CET6'
      }
    },

    findDetail(paperId: number): PaperDetail | null {
      const paperRow = findStmt.get(paperId) as PaperListRow | undefined
      if (!paperRow) return null

      const audioRow = audioStmt.get(paperId) as AudioRow | undefined
      const audio: AudioAssetInfo | null = audioRow
        ? {
            id: audioRow.id,
            audioUrl: null,
            fileName: basename(audioRow.file_path),
            durationMs: audioRow.duration_ms,
            peaks: parsePeaks(audioRow.peaks)
          }
        : null

      const optionsByQuestion = new Map<number, OptionRow[]>()
      for (const row of optionsStmt.all(paperId) as OptionRow[]) {
        const bucket = optionsByQuestion.get(row.question_id)
        if (bucket) bucket.push(row)
        else optionsByQuestion.set(row.question_id, [row])
      }

      const questionsBySection = new Map<SectionCode, QuestionDetail[]>()
      for (const row of questionsStmt.all(paperId) as QuestionRow[]) {
        const section = toSection(row.section)
        const detail = mapQuestion(row, optionsByQuestion.get(row.id) ?? [])
        const bucket = questionsBySection.get(section)
        if (bucket) bucket.push(detail)
        else questionsBySection.set(section, [detail])
      }

      const transcriptsBySection = new Map<SectionCode, TranscriptLine[]>()
      for (const row of transcriptsStmt.all(paperId) as TranscriptRow[]) {
        const section = toSection(row.section)
        const line = mapTranscript(row)
        const bucket = transcriptsBySection.get(section)
        if (bucket) bucket.push(line)
        else transcriptsBySection.set(section, [line])
      }

      const isCet4 =
        (paperRow.level ?? '').toUpperCase() === 'CET4' ||
        paperRow.title.toUpperCase().includes('CET-4') ||
        paperRow.title.toUpperCase().includes('CET4')
      const titles = isCet4 ? CET4_SECTION_TITLES : CET6_SECTION_TITLES

      const sections: SectionGroup[] = SECTIONS.map((code) => ({
        code,
        title: titles[code],
        questions: questionsBySection.get(code) ?? [],
        transcripts: transcriptsBySection.get(code) ?? []
      }))

      return { paper: toSummary(paperRow), audio, sections }
    },

    getAudioSourceMap(paperIds: number[]): Map<number, PaperAudioSource> {
      const uniqueIds = Array.from(new Set(paperIds.filter((id) => Number.isInteger(id) && id > 0)))
      const map = new Map<number, PaperAudioSource>()
      if (uniqueIds.length === 0) return map

      const placeholders = uniqueIds.map(() => '?').join(',')
      const rows = db
        .prepare<
          number[],
          { paper_id: number; level: string; file_path: string | null }
        >(
          `SELECT p.id AS paper_id,
                  p.level,
                  (SELECT a.file_path FROM audio_assets a WHERE a.paper_id = p.id ORDER BY a.id LIMIT 1) AS file_path
             FROM papers p
            WHERE p.id IN (${placeholders})`
        )
        .all(...uniqueIds)

      for (const r of rows) {
        if (r.file_path) {
          map.set(r.paper_id, { filePath: r.file_path, level: r.level })
        }
      }
      return map
    },

    getOptionsScanSource(paperId: number): OptionsScanSource | null {
      const paperRow = findMetaStmt.get(paperId) as PaperMetaRow | undefined
      if (!paperRow) return null

      const questions = (questionsStmt.all(paperId) as QuestionRow[]).map((q) => ({
        id: q.id,
        qNo: q.q_no,
        section: toSection(q.section)
      }))

      const optionsByQuestion = new Map<number, Array<{ label: string; content: string }>>()
      for (const row of optionsStmt.all(paperId) as OptionRow[]) {
        const bucket = optionsByQuestion.get(row.question_id)
        if (bucket) bucket.push({ label: row.label, content: row.content })
        else optionsByQuestion.set(row.question_id, [{ label: row.label, content: row.content }])
      }

      return { questions, optionsByQuestion }
    },

    getSectionPreviewSource(paperId: number, section: SectionCode): SectionPreviewSource | null {
      const paperRow = findMetaStmt.get(paperId) as PaperMetaRow | undefined
      if (!paperRow) return null

      const optionsByQuestion = new Map<number, Array<{ label: string; content: string }>>()
      for (const row of optionsStmt.all(paperId) as OptionRow[]) {
        const bucket = optionsByQuestion.get(row.question_id)
        if (bucket) bucket.push({ label: row.label, content: row.content })
        else optionsByQuestion.set(row.question_id, [{ label: row.label, content: row.content }])
      }

      const questions = (questionsStmt.all(paperId) as QuestionRow[])
        .filter((q) => toSection(q.section) === section)
        .map((q) => ({
          id: q.id,
          qNo: q.q_no,
          type: q.type,
          stem: q.stem,
          options: optionsByQuestion.get(q.id) ?? []
        }))

      return {
        title: paperRow.title,
        level: paperRow.level || 'CET6',
        questions
      }
    },

    listLoopHistory(limit = 50): ListeningLoopHistoryItem[] {
      const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)))
      const rows = listLoopStmt.all(safeLimit) as LoopHistoryRow[]
      return rows.map(mapLoopHistory)
    },

    recordLoop(input: RecordListeningLoopInput): ListeningLoopHistoryItem {
      const paper = findMetaStmt.get(input.paperId) as PaperMetaRow | undefined
      if (!paper) {
        throw new Error(`试卷 ${input.paperId} 不存在`)
      }

      const startMs = Math.max(0, Math.round(input.startMs))
      const endMs = Math.max(startMs + 1, Math.round(input.endMs))
      const section = input.section.trim()
      const excerptEn = input.excerptEn.trim()
      const excerptZh = input.excerptZh?.trim() || null
      const now = new Date().toISOString()

      const existing = findNearbyLoopStmt.get(input.paperId, startMs, endMs) as
        | { id: number }
        | undefined

      let recordId: number
      if (existing) {
        recordId = existing.id
        db.prepare(
          `UPDATE listening_loop_history
              SET section = ?,
                  start_ms = ?,
                  end_ms = ?,
                  excerpt_en = ?,
                  excerpt_zh = COALESCE(?, excerpt_zh),
                  loop_count = loop_count + 1,
                  updated_at = ?
            WHERE id = ?`
        ).run(section, startMs, endMs, excerptEn, excerptZh, now, recordId)
      } else {
        const info = db
          .prepare(
            `INSERT INTO listening_loop_history
               (paper_id, section, start_ms, end_ms, excerpt_en, excerpt_zh, loop_count, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
          )
          .run(input.paperId, section, startMs, endMs, excerptEn, excerptZh, now, now)
        recordId = Number(info.lastInsertRowid)
      }

      const saved = findLoopByIdStmt.get(recordId) as LoopHistoryRow | undefined
      if (!saved) {
        throw new Error('保存循环足迹失败')
      }
      return mapLoopHistory(saved)
    },

    deleteLoop(id: number): void {
      db.prepare(`DELETE FROM listening_loop_history WHERE id = ?`).run(id)
    },

    upsert(input: PaperUpsertInput): number {
      const now = new Date().toISOString()
      const setNo = input.paper.setNo ?? 1
      const level = input.paper.level ?? 'CET6'

      const run = db.transaction((): number => {
        const existing = db
          .prepare(
            `SELECT id FROM papers WHERE year = ? AND month = ? AND set_no = ? AND level = ?`
          )
          .get(input.paper.year, input.paper.month, setNo, level) as { id: number } | undefined

        let paperId: number
        if (existing) {
          paperId = existing.id
          db.prepare(
            `UPDATE papers SET title = ?, total_questions = ?, duration_ms = ?, source_url = ?, imported_at = ?
              WHERE id = ?`
          ).run(
            input.paper.title,
            input.paper.totalQuestions ?? input.questions.length,
            input.paper.durationMs ?? null,
            input.paper.sourceUrl ?? null,
            now,
            paperId
          )
          // 重新导入：清空子表后重建，避免残留旧题号
          db.prepare(`DELETE FROM questions WHERE paper_id = ?`).run(paperId)
          db.prepare(`DELETE FROM transcripts WHERE paper_id = ?`).run(paperId)
          db.prepare(`DELETE FROM audio_assets WHERE paper_id = ?`).run(paperId)
        } else {
          const info = db
            .prepare(
              `INSERT INTO papers (year, month, set_no, title, level, total_questions, duration_ms, source_url, imported_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              input.paper.year,
              input.paper.month,
              setNo,
              input.paper.title,
              level,
              input.paper.totalQuestions ?? input.questions.length,
              input.paper.durationMs ?? null,
              input.paper.sourceUrl ?? null,
              now
            )
          paperId = Number(info.lastInsertRowid)
        }

        if (input.audio) {
          db.prepare(
            `INSERT INTO audio_assets (paper_id, file_path, format, duration_ms, sample_rate, channels, byte_size, checksum, peaks, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            paperId,
            input.audio.filePath,
            input.audio.format,
            input.audio.durationMs,
            input.audio.sampleRate ?? null,
            input.audio.channels ?? null,
            input.audio.byteSize ?? null,
            input.audio.checksum ?? null,
            input.audio.peaks ? JSON.stringify(input.audio.peaks) : null,
            now
          )
        }

        const insertQuestion = db.prepare(
          `INSERT INTO questions (paper_id, section, q_no, type, stem, stem_source, audio_start_ms, audio_end_ms, answer_label, explanation, difficulty, topic, topic_source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        const insertOption = db.prepare(
          `INSERT INTO options (question_id, label, content) VALUES (?, ?, ?)`
        )
        const idByQNo = new Map<number, number>()

        for (const rawQ of input.questions) {
          const q = rawQ as QuestionUpsertRow
          const info = insertQuestion.run(
            paperId,
            q.section,
            q.qNo,
            q.type,
            q.stem ?? null,
            q.stemSource ?? null,
            q.audioStartMs ?? null,
            q.audioEndMs ?? null,
            q.answerLabel,
            q.explanation ?? null,
            q.difficulty ?? null,
            q.topic ?? null,
            q.topicSource ?? null
          )
          const questionId = Number(info.lastInsertRowid)
          idByQNo.set(q.qNo, questionId)
          for (const option of q.options) {
            insertOption.run(questionId, option.label, option.content)
          }
        }

        const insertTranscript = db.prepare(
          `INSERT INTO transcripts (paper_id, section, seq, speaker, text_en, text_zh, start_ms, end_ms, aligned, question_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        for (const rawT of input.transcripts) {
          const t = rawT as TranscriptUpsertRow
          const aligned = t.aligned === 0 || t.aligned === false ? 0 : 1
          insertTranscript.run(
            paperId,
            t.section,
            t.seq,
            t.speaker ?? null,
            t.textEn,
            t.textZh ?? null,
            t.startMs,
            t.endMs,
            aligned,
            t.qNo == null ? null : (idByQNo.get(t.qNo) ?? null)
          )
        }

        return paperId
      })

      const id = run()
      difficultyCache.clear()
      return id
    },

    remove(paperId: number): void {
      db.prepare(`DELETE FROM papers WHERE id = ?`).run(paperId)
      difficultyCache.clear()
    }
  }
}

let cachedDb: Database.Database | null = null
let singleton: PaperRepository | null = null

/** 主进程单例。首次调用时才打开连接，保证 getDb() 里的迁移已执行；数据库重建时自动刷新。 */
function repo(): PaperRepository {
  const currentDb = getDb()
  if (!singleton || cachedDb !== currentDb) {
    cachedDb = currentDb
    singleton = createPaperRepository(currentDb)
  }
  return singleton
}

export const paperRepo: PaperRepository = {
  count: () => repo().count(),
  list: () => repo().list(),
  findMetaById: (paperId) => repo().findMetaById(paperId),
  findDetail: (paperId) => repo().findDetail(paperId),
  getAudioSourceMap: (paperIds) => repo().getAudioSourceMap(paperIds),
  getOptionsScanSource: (paperId) => repo().getOptionsScanSource(paperId),
  getSectionPreviewSource: (paperId, section) => repo().getSectionPreviewSource(paperId, section),
  listLoopHistory: (limit) => repo().listLoopHistory(limit),
  recordLoop: (input) => repo().recordLoop(input),
  deleteLoop: (id) => repo().deleteLoop(id),
  upsert: (input) => repo().upsert(input),
  remove: (paperId) => repo().remove(paperId)
}
