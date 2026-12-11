import { basename } from 'node:path'
import type Database from 'better-sqlite3'
import { getDb } from '../index'
import { ipcFail } from '../../utils/errors'
import { clampInt } from '../../utils/numbers'
import { isStrictClearModeEnabled } from './wrongbook.repository'
import { isTopicCode, type TopicCode } from '../../../shared/topics'
import {
  extractQuestionSubType,
  inferSuggestedErrorTags
} from '../../../shared/explanation-parser'
import {
  getSectionShortTitle,
  getSectionTitle,
  normalizeWrongBookTag,
  type ExamLevel,
  type MasteredLevel,
  type OptionItem,
  type PeaksPayload,
  type SectionCode,
  type StemSource
} from '../../../shared/types/domain'
import {
  QUESTION_SUB_TYPES,
  SECTION_MAX_WEIGHTED_SCORE,
  type BuiltListeningUnit,
  type ErrorTagStat,
  type ListeningUnitDetail,
  type ListeningUnitSummary,
  type MicroSkillStat,
  type QuestionSubType,
  type SectionDrillHistoryItem,
  type SectionDrillMode,
  type SectionDrillReviewItem,
  type SectionDrillSource,
  type SectionDrillStartInput,
  type SectionDrillStartPayload,
  type SectionDrillSubmitInput,
  type SectionDrillSubmitResult,
  type SectionListUnitsFilter,
  type SectionOverviewItem,
  type SectionOverviewStats,
  type SectionRecommendation,
  type SectionUnitReviewSummary,
  type UnitBuilderPaperInput,
  type UnitBuilderQuestionInput,
  type UnitBuilderTranscriptInput,
  type UnitQuestionDetail
} from '../../../shared/types/section-drill'
import { parseTags, toMastered, toQuestionType, toSection } from './common'
import { buildPaperListeningUnits } from '../../services/drill/unit-builder.service'
import { createPrng, shuffleInPlace } from '../../services/drill/compose.service'

/**
 * Section A / B / C 听力专项训练单点仓储（Phase 1 零 DB 迁移）。
 *
 * 复用现有表：
 * - `drill_sessions`（filter_json 记录 `{ kind: 'section_unit', ... }`）
 * - `drill_answers`
 * - `wrong_book`（错题重置 mastered = 0，保留并并集合并 tags/note）
 * - `activity_log`（严格写入 `kind = 'drill'`，确保 100% 汇入全科统计与连续打卡）
 *
 * ESLint 分层守卫：本仓储不 import electron / utils/paths / shared/audio-url；
 * `audioUrl` 与 `optionFocus`/`vocabScan` 由 IPC 层统一装配。
 */
export interface SectionDrillRepository {
  getSectionOverview(level?: ExamLevel): SectionOverviewStats
  listUnits(filter: SectionListUnitsFilter): ListeningUnitSummary[]
  startUnits(input: SectionDrillStartInput): SectionDrillStartPayload
  submitUnits(input: SectionDrillSubmitInput): SectionDrillSubmitResult
}

interface StoredSectionFilterMeta {
  kind: 'section_unit'
  level: ExamLevel
  section: SectionCode
  mode: SectionDrillMode
  source: SectionDrillSource
  unitKeys: string[]
  topic?: TopicCode
  subType?: QuestionSubType
  durationMs?: number
}

interface LevelUnitCatalog {
  units: BuiltListeningUnit[]
  byUnitKey: Map<string, BuiltListeningUnit>
  byQuestionId: Map<number, BuiltListeningUnit>
}

interface PaperRow {
  id: number
  level: string
  year: number
  month: number
  set_no: number
  title: string
  duration_ms: number | null
}

interface QuestionRow {
  id: number
  paper_id: number
  section: string
  q_no: number
  type: string
  stem: string | null
  stem_source: string | null
  audio_start_ms: number | null
  audio_end_ms: number | null
  answer_label: string
  explanation: string | null
  topic: string | null
}

interface OptionRow {
  question_id: number
  label: string
  content: string
}

interface TranscriptRow {
  id: number
  paper_id: number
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

interface AudioAssetRow {
  paper_id: number
  file_path: string
  duration_ms: number
  peaks: string | null
}

interface QuestionPracticeAggRow {
  question_id: number
  total_cnt: number
  correct_cnt: number
  last_at: string | null
  last_correct: number | null
}

interface WrongBookStatusRow {
  question_id: number
  mastered: number
  tags: string | null
  note: string | null
}

const SECTIONS: SectionCode[] = ['A', 'B', 'C']

function toExamLevel(raw: string | null | undefined): ExamLevel {
  return (raw ?? '').toUpperCase() === 'CET4' ? 'CET4' : 'CET6'
}

function toStemSource(raw: string | null): StemSource | null {
  return raw === 'printed' || raw === 'asr' ? raw : null
}

function round1(val: number | null): number | null {
  if (val === null || !Number.isFinite(val)) return null
  return Math.round(val * 10) / 10
}

function generateSectionSessionId(): string {
  const ts = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 8)
  return `sdrill_${ts}_${rand}`
}

function parsePeaks(raw: string | null): PeaksPayload | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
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

function mergeNormalizedTags(existing: string[], incoming: string[]): string[] {
  const seen = new Set<string>()
  const merged: string[] = []
  for (const raw of [...existing, ...incoming]) {
    if (typeof raw !== 'string') continue
    const clean = normalizeWrongBookTag(raw).slice(0, 20)
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    merged.push(clean)
    if (merged.length >= 10) break
  }
  return merged
}

function parseStoredSectionMeta(raw: string): StoredSectionFilterMeta | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const obj = parsed as Record<string, unknown>
    if (obj.kind !== 'section_unit') return null
    const level = toExamLevel(typeof obj.level === 'string' ? obj.level : 'CET6')
    const section = obj.section === 'A' || obj.section === 'B' || obj.section === 'C' ? obj.section : 'A'
    const mode: SectionDrillMode =
      obj.mode === 'timed' || obj.mode === 'wrong_retry' ? obj.mode : 'intensive'
    const source: SectionDrillSource =
      obj.source === 'manual' || obj.source === 'random' ? obj.source : 'recommended'
    const unitKeys = Array.isArray(obj.unitKeys)
      ? obj.unitKeys.filter((k): k is string => typeof k === 'string' && k.length > 0)
      : []
    const topic = isTopicCode(obj.topic) ? obj.topic : undefined
    const subType =
      typeof obj.subType === 'string' &&
      (QUESTION_SUB_TYPES as readonly string[]).includes(obj.subType)
        ? (obj.subType as QuestionSubType)
        : undefined
    const durationMs =
      typeof obj.durationMs === 'number' && Number.isFinite(obj.durationMs)
        ? Math.max(0, Math.round(obj.durationMs))
        : undefined
    return { kind: 'section_unit', level, section, mode, source, unitKeys, topic, subType, durationMs }
  } catch {
    return null
  }
}

export function createSectionDrillRepository(db: Database.Database): SectionDrillRepository {
  // 按 ExamLevel 缓存已切分好的篇章单元目录（当前 DB 实例生命周期内有效）
  const catalogCache = new Map<ExamLevel, LevelUnitCatalog>()

  function getCatalog(level: ExamLevel): LevelUnitCatalog {
    const cached = catalogCache.get(level)
    if (cached) return cached

    const paperRows = db
      .prepare<[string], PaperRow>(
        `SELECT p.id, p.level, p.year, p.month, p.set_no, p.title,
                COALESCE(p.duration_ms,
                         (SELECT a.duration_ms FROM audio_assets a WHERE a.paper_id = p.id ORDER BY a.id LIMIT 1)) AS duration_ms
           FROM papers p
          WHERE p.level = ?
          ORDER BY p.year DESC, p.month DESC, p.set_no ASC`
      )
      .all(level)

    if (paperRows.length === 0) {
      const empty: LevelUnitCatalog = {
        units: [],
        byUnitKey: new Map(),
        byQuestionId: new Map()
      }
      catalogCache.set(level, empty)
      return empty
    }

    const questionRows = db
      .prepare<[string], QuestionRow>(
        `SELECT q.id, q.paper_id, q.section, q.q_no, q.type, q.stem, q.stem_source,
                q.audio_start_ms, q.audio_end_ms, q.answer_label, q.explanation, q.topic
           FROM questions q
           JOIN papers p ON p.id = q.paper_id
          WHERE p.level = ?
          ORDER BY q.paper_id ASC, q.q_no ASC`
      )
      .all(level)

    const optionRows = db
      .prepare<[string], OptionRow>(
        `SELECT o.question_id, o.label, o.content
           FROM options o
           JOIN questions q ON q.id = o.question_id
           JOIN papers p ON p.id = q.paper_id
          WHERE p.level = ?
          ORDER BY o.question_id ASC, o.label ASC`
      )
      .all(level)

    const transcriptRows = db
      .prepare<[string], TranscriptRow>(
        `SELECT t.id, t.paper_id, t.section, t.seq, t.speaker, t.text_en, t.text_zh,
                t.start_ms, t.end_ms, t.question_id, t.aligned
           FROM transcripts t
           JOIN papers p ON p.id = t.paper_id
          WHERE p.level = ?
          ORDER BY t.paper_id ASC, t.seq ASC`
      )
      .all(level)

    const optionsByQuestion = new Map<number, OptionItem[]>()
    for (const o of optionRows) {
      const bucket = optionsByQuestion.get(o.question_id)
      if (bucket) bucket.push({ label: o.label, content: o.content })
      else optionsByQuestion.set(o.question_id, [{ label: o.label, content: o.content }])
    }

    const questionsByPaper = new Map<number, UnitBuilderQuestionInput[]>()
    for (const q of questionRows) {
      const item: UnitBuilderQuestionInput = {
        id: q.id,
        paperId: q.paper_id,
        section: toSection(q.section),
        qNo: q.q_no,
        type: toQuestionType(q.type),
        stem: q.stem,
        stemSource: toStemSource(q.stem_source),
        audioStartMs: q.audio_start_ms,
        audioEndMs: q.audio_end_ms,
        answerLabel: q.answer_label,
        explanation: q.explanation,
        topic: isTopicCode(q.topic) ? q.topic : null,
        options: optionsByQuestion.get(q.id) ?? []
      }
      const bucket = questionsByPaper.get(q.paper_id)
      if (bucket) bucket.push(item)
      else questionsByPaper.set(q.paper_id, [item])
    }

    const transcriptsByPaper = new Map<number, UnitBuilderTranscriptInput[]>()
    for (const t of transcriptRows) {
      const item: UnitBuilderTranscriptInput = {
        id: t.id,
        paperId: t.paper_id,
        section: toSection(t.section),
        seq: t.seq,
        speaker: t.speaker,
        textEn: t.text_en,
        textZh: t.text_zh,
        startMs: t.start_ms,
        endMs: t.end_ms,
        questionId: t.question_id,
        aligned: t.aligned === 0 ? 0 : 1
      }
      const bucket = transcriptsByPaper.get(t.paper_id)
      if (bucket) bucket.push(item)
      else transcriptsByPaper.set(t.paper_id, [item])
    }

    const allUnits: BuiltListeningUnit[] = []
    const byUnitKey = new Map<string, BuiltListeningUnit>()
    const byQuestionId = new Map<number, BuiltListeningUnit>()

    for (const p of paperRows) {
      const paperInput: UnitBuilderPaperInput = {
        id: p.id,
        level: toExamLevel(p.level),
        year: p.year,
        month: p.month,
        setNo: p.set_no,
        title: p.title,
        durationMs: p.duration_ms
      }
      const built = buildPaperListeningUnits(
        paperInput,
        questionsByPaper.get(p.id) ?? [],
        transcriptsByPaper.get(p.id) ?? []
      )
      for (const unit of built) {
        allUnits.push(unit)
        byUnitKey.set(unit.unitKey, unit)
        for (const q of unit.questions) {
          byQuestionId.set(q.id, unit)
        }
      }
    }

    const catalog: LevelUnitCatalog = { units: allUnits, byUnitKey, byQuestionId }
    catalogCache.set(level, catalog)
    return catalog
  }

  /** 读取该级别所有题目的作答聚合（合并已提交 attempt_answers 与 drill_answers）与错题状态 */
  function loadLevelPracticeState(level: ExamLevel): {
    practiceByQuestion: Map<number, QuestionPracticeAggRow>
    wrongByQuestion: Map<number, WrongBookStatusRow>
  } {
    const practiceRows = db
      .prepare<[string, string], QuestionPracticeAggRow>(
        `WITH all_ans AS (
           SELECT aa.question_id,
                  aa.is_correct,
                  COALESCE(a.finished_at, a.started_at) AS ts
             FROM attempt_answers aa
             JOIN attempts a ON a.id = aa.attempt_id
             JOIN questions q ON q.id = aa.question_id
             JOIN papers p ON p.id = q.paper_id
            WHERE a.status = 'submitted'
              AND aa.is_correct IS NOT NULL
              AND p.level = ?
           UNION ALL
           SELECT da.question_id,
                  da.is_correct,
                  da.answered_at AS ts
             FROM drill_answers da
             JOIN questions q ON q.id = da.question_id
             JOIN papers p ON p.id = q.paper_id
            WHERE da.is_correct IS NOT NULL
              AND p.level = ?
         ),
         ranked AS (
           SELECT question_id,
                  is_correct,
                  ts,
                  ROW_NUMBER() OVER (PARTITION BY question_id ORDER BY ts DESC) AS rn
             FROM all_ans
         )
         SELECT question_id,
                COUNT(*) AS total_cnt,
                SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct_cnt,
                MAX(ts) AS last_at,
                MAX(CASE WHEN rn = 1 THEN is_correct END) AS last_correct
           FROM ranked
          GROUP BY question_id`
      )
      .all(level, level)

    const wrongRows = db
      .prepare<[string], WrongBookStatusRow>(
        `SELECT w.question_id, w.mastered, w.tags, w.note
           FROM wrong_book w
           JOIN questions q ON q.id = w.question_id
           JOIN papers p ON p.id = q.paper_id
          WHERE p.level = ?`
      )
      .all(level)

    const practiceByQuestion = new Map<number, QuestionPracticeAggRow>()
    for (const r of practiceRows) {
      practiceByQuestion.set(r.question_id, r)
    }
    const wrongByQuestion = new Map<number, WrongBookStatusRow>()
    for (const w of wrongRows) {
      wrongByQuestion.set(w.question_id, w)
    }

    return { practiceByQuestion, wrongByQuestion }
  }

  /** 将 BuiltListeningUnit 转换为带用户练习态的 ListeningUnitSummary */
  function toUnitSummary(
    unit: BuiltListeningUnit,
    practiceByQuestion: Map<number, QuestionPracticeAggRow>,
    wrongByQuestion: Map<number, WrongBookStatusRow>
  ): ListeningUnitSummary {
    let practicedCount = 0
    let answeredInLastRound = 0
    let correctInLastRound = 0
    let wrongPendingCount = 0
    let lastPracticedAt: string | null = null

    for (const q of unit.questions) {
      const agg = practiceByQuestion.get(q.id)
      if (agg && agg.total_cnt > 0) {
        if (agg.total_cnt > practicedCount) practicedCount = agg.total_cnt
        answeredInLastRound += 1
        if (agg.last_correct === 1) correctInLastRound += 1
        if (agg.last_at && (!lastPracticedAt || agg.last_at > lastPracticedAt)) {
          lastPracticedAt = agg.last_at
        }
      }
      const w = wrongByQuestion.get(q.id)
      if (w && w.mastered < 2) {
        wrongPendingCount += 1
      }
    }

    const lastAccuracy =
      answeredInLastRound > 0 ? correctInLastRound / answeredInLastRound : null

    return {
      unitKey: unit.unitKey,
      paperId: unit.paperId,
      level: unit.level,
      year: unit.year,
      month: unit.month,
      setNo: unit.setNo,
      paperTitle: unit.paperTitle,
      section: unit.section,
      unitNo: unit.unitNo,
      questionType: unit.questionType,
      titleHint: unit.titleHint,
      questionCount: unit.questions.length,
      questionNos: unit.questions.map((q) => q.qNo),
      audioStartMs: unit.audioStartMs,
      audioEndMs: unit.audioEndMs,
      bodyEndMs: unit.bodyEndMs,
      durationMs: unit.durationMs,
      avgWpm: unit.avgWpm,
      wordCount: unit.wordCount,
      topics: unit.topics,
      subTypes: unit.subTypes,
      hasTextZh: unit.hasTextZh,
      practicedCount,
      lastAccuracy,
      wrongPendingCount,
      lastPracticedAt
    }
  }

  /** 查询某级别某 Section 近 5 次作答趋势（合并 attempts + drill_sessions，从旧到新） */
  function queryRecentSectionTrend(
    level: ExamLevel,
    section: SectionCode
  ): { date: string; accuracy: number; total: number }[] {
    const rows = db
      .prepare<[string, string, string, string], { ts: string; total: number; correct: number }>(
        `SELECT ts, total, correct FROM (
           SELECT COALESCE(a.finished_at, a.started_at) AS ts,
                  COUNT(aa.id) AS total,
                  SUM(CASE WHEN aa.is_correct = 1 THEN 1 ELSE 0 END) AS correct
             FROM attempts a
             JOIN attempt_answers aa ON aa.attempt_id = a.id
             JOIN questions q ON q.id = aa.question_id
             JOIN papers p ON p.id = q.paper_id
            WHERE a.status = 'submitted'
              AND aa.is_correct IS NOT NULL
              AND p.level = ?
              AND q.section = ?
            GROUP BY a.id
           UNION ALL
           SELECT COALESCE(ds.finished_at, ds.started_at) AS ts,
                  COUNT(da.id) AS total,
                  SUM(CASE WHEN da.is_correct = 1 THEN 1 ELSE 0 END) AS correct
             FROM drill_sessions ds
             JOIN drill_answers da ON da.session_id = ds.id
             JOIN questions q ON q.id = da.question_id
             JOIN papers p ON p.id = q.paper_id
            WHERE ds.finished_at IS NOT NULL
              AND da.is_correct IS NOT NULL
              AND p.level = ?
              AND q.section = ?
            GROUP BY ds.id
         )
         WHERE total > 0
         ORDER BY ts DESC
         LIMIT 5`
      )
      .all(level, section, level, section)

    return rows.reverse().map((r) => ({
      date: r.ts.slice(0, 10),
      accuracy: r.total > 0 ? r.correct / r.total : 0,
      total: r.total
    }))
  }

  /** 查询近期专项训练记录（从 drill_sessions 中筛出 kind = 'section_unit' 且同 level） */
  function queryRecentSectionHistory(
    level: ExamLevel,
    catalog: LevelUnitCatalog,
    limit = 15
  ): SectionDrillHistoryItem[] {
    const rows = db
      .prepare<
        [number],
        {
          id: string
          filter_json: string
          total_count: number
          correct_count: number
          started_at: string
          finished_at: string | null
        }
      >(
        `SELECT id, filter_json, total_count, correct_count, started_at, finished_at
           FROM drill_sessions
          WHERE finished_at IS NOT NULL
          ORDER BY started_at DESC, id DESC
          LIMIT ?`
      )
      .all(limit * 4)

    const out: SectionDrillHistoryItem[] = []
    for (const r of rows) {
      const meta = parseStoredSectionMeta(r.filter_json)
      if (!meta || meta.level !== level) continue
      const unitTitles = meta.unitKeys.map((k) => {
        const u = catalog.byUnitKey.get(k)
        return u ? `${u.paperTitle} · 第${u.unitNo}篇` : k
      })
      out.push({
        sessionId: r.id,
        level: meta.level,
        section: meta.section,
        mode: meta.mode,
        source: meta.source,
        unitKeys: meta.unitKeys,
        unitTitles,
        totalCount: r.total_count,
        correctCount: r.correct_count,
        accuracy: r.total_count > 0 ? r.correct_count / r.total_count : 0,
        durationMs: meta.durationMs ?? 0,
        startedAt: r.started_at,
        finishedAt: r.finished_at
      })
      if (out.length >= limit) break
    }
    return out
  }

  /** 批量获取整卷音频元数据（含 peaks） */
  function loadAudioAssetMap(paperIds: number[]): Map<number, AudioAssetRow> {
    const unique = Array.from(new Set(paperIds))
    const map = new Map<number, AudioAssetRow>()
    if (unique.length === 0) return map
    const placeholders = unique.map(() => '?').join(',')
    const rows = db
      .prepare<number[], AudioAssetRow>(
        `SELECT paper_id, file_path, duration_ms, peaks
           FROM audio_assets
          WHERE paper_id IN (${placeholders})
          ORDER BY id ASC`
      )
      .all(...unique)
    for (const r of rows) {
      if (!map.has(r.paper_id)) {
        map.set(r.paper_id, r)
      }
    }
    return map
  }

  /** 计算当前 level 下某 section 的历史综合正确率 */
  function querySectionAvgAccuracy(level: ExamLevel, section: SectionCode): number | null {
    const row = db
      .prepare<[string, string, string, string], { total: number; correct: number }>(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct
           FROM (
             SELECT aa.is_correct
               FROM attempt_answers aa
               JOIN attempts a ON a.id = aa.attempt_id
               JOIN questions q ON q.id = aa.question_id
               JOIN papers p ON p.id = q.paper_id
              WHERE a.status = 'submitted' AND aa.is_correct IS NOT NULL
                AND p.level = ? AND q.section = ?
             UNION ALL
             SELECT da.is_correct
               FROM drill_answers da
               JOIN questions q ON q.id = da.question_id
               JOIN papers p ON p.id = q.paper_id
              WHERE da.is_correct IS NOT NULL
                AND p.level = ? AND q.section = ?
           )`
      )
      .get(level, section, level, section)

    if (!row || row.total === 0) return null
    return row.correct / row.total
  }

  return {
    getSectionOverview(rawLevel?: ExamLevel): SectionOverviewStats {
      const level = toExamLevel(rawLevel)
      const catalog = getCatalog(level)
      const { practiceByQuestion, wrongByQuestion } = loadLevelPracticeState(level)

      // 逐句听写通过率按 section 聚合
      const dictationRows = db
        .prepare<[string], { section: string; cnt: number; passed: number }>(
          `SELECT d.section,
                  COUNT(*) AS cnt,
                  COALESCE(SUM(CASE WHEN d.passed = 1 THEN 1 ELSE 0 END), 0) AS passed
             FROM dictation_results d
             JOIN papers p ON p.id = d.paper_id
            WHERE p.level = ?
            GROUP BY d.section`
        )
        .all(level)
      const dictationBySection = new Map<SectionCode, number | null>()
      for (const d of dictationRows) {
        if (d.section === 'A' || d.section === 'B' || d.section === 'C') {
          dictationBySection.set(d.section, d.cnt > 0 ? d.passed / d.cnt : null)
        }
      }

      // 聚合各 Section 指标与 5 项微技能胜率
      const sectionUnitsMap = new Map<SectionCode, BuiltListeningUnit[]>([
        ['A', []],
        ['B', []],
        ['C', []]
      ])
      const microMap = new Map<QuestionSubType, { total: number; correct: number }>()
      for (const st of QUESTION_SUB_TYPES) {
        microMap.set(st, { total: 0, correct: 0 })
      }

      for (const unit of catalog.units) {
        sectionUnitsMap.get(unit.section)!.push(unit)
        for (const q of unit.questions) {
          const agg = practiceByQuestion.get(q.id)
          if (!agg || agg.total_cnt === 0) continue
          const st = q.parsedExplanation?.subType ?? extractQuestionSubType(q.explanation)
          if (st) {
            const bucket = microMap.get(st)!
            bucket.total += agg.total_cnt
            bucket.correct += agg.correct_cnt
          }
        }
      }

      const sections: SectionOverviewItem[] = SECTIONS.map((section) => {
        const units = sectionUnitsMap.get(section) ?? []
        let practicedUnits = 0
        let totalQuestions = 0
        let answeredQuestions = 0
        let correctQuestions = 0
        let pendingWrongCount = 0

        for (const unit of units) {
          totalQuestions += unit.questions.length
          let unitPracticed = false
          for (const q of unit.questions) {
            const agg = practiceByQuestion.get(q.id)
            if (agg && agg.total_cnt > 0) {
              unitPracticed = true
              answeredQuestions += agg.total_cnt
              correctQuestions += agg.correct_cnt
            }
            const w = wrongByQuestion.get(q.id)
            if (w && w.mastered < 2) {
              pendingWrongCount += 1
            }
          }
          if (unitPracticed) practicedUnits += 1
        }

        const accuracy = answeredQuestions > 0 ? correctQuestions / answeredQuestions : null
        const maxWeightedScore = SECTION_MAX_WEIGHTED_SCORE[level][section]
        const estimatedScore = accuracy !== null ? round1(accuracy * maxWeightedScore) : null
        const weightedLoss =
          estimatedScore !== null ? round1(Math.max(0, maxWeightedScore - estimatedScore)) : null

        return {
          section,
          title: getSectionTitle(level, section),
          shortTitle: getSectionShortTitle(level, section),
          questionType: units[0]?.questionType ?? (section === 'A' ? (level === 'CET4' ? 'news' : 'long_conversation') : section === 'B' ? (level === 'CET4' ? 'long_conversation' : 'passage') : (level === 'CET4' ? 'passage' : 'lecture')),
          totalUnits: units.length,
          practicedUnits,
          totalQuestions,
          answeredQuestions,
          correctQuestions,
          accuracy,
          recentTrend: queryRecentSectionTrend(level, section),
          pendingWrongCount,
          maxWeightedScore,
          estimatedScore,
          weightedLoss,
          dictationPassRate: dictationBySection.get(section) ?? null
        }
      })

      const microSkills: MicroSkillStat[] = QUESTION_SUB_TYPES.map((subType) => {
        const bucket = microMap.get(subType)!
        return {
          subType,
          total: bucket.total,
          correct: bucket.correct,
          accuracy: bucket.total > 0 ? bucket.correct / bucket.total : null
        }
      })

      // Top 错因分布（归一化旧 5 标签到新 8 标签）
      const tagCountMap = new Map<string, number>()
      for (const w of wrongByQuestion.values()) {
        for (const rawTag of parseTags(w.tags)) {
          const normalized = normalizeWrongBookTag(rawTag)
          if (!normalized) continue
          tagCountMap.set(normalized, (tagCountMap.get(normalized) ?? 0) + 1)
        }
      }
      const topErrorTags: ErrorTagStat[] = Array.from(tagCountMap.entries())
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
        .slice(0, 8)

      // 计算总估分与加权失分提示
      const maxTotalScore = 248.5
      const measuredSections = sections.filter((s) => s.estimatedScore !== null)
      let totalEstimatedScore: number | null = null
      if (measuredSections.length > 0) {
        const earnedWeighted = measuredSections.reduce((acc, s) => acc + (s.estimatedScore ?? 0), 0)
        const measuredMax = measuredSections.reduce((acc, s) => acc + s.maxWeightedScore, 0)
        totalEstimatedScore =
          measuredSections.length === 3
            ? round1(earnedWeighted)
            : round1((earnedWeighted / measuredMax) * maxTotalScore)
      }

      let weakestSection: SectionCode = 'C'
      let weightedLossHint: string | null
      if (measuredSections.length > 0) {
        const sortedByLoss = [...measuredSections].sort((a, b) => {
          const lossDiff = (b.weightedLoss ?? 0) - (a.weightedLoss ?? 0)
          if (Math.abs(lossDiff) > 0.05) return lossDiff
          return b.maxWeightedScore - a.maxWeightedScore
        })
        const worst = sortedByLoss[0]!
        weakestSection = worst.section
        const singleWeight = worst.section === 'C' ? '14.2' : '7.1'
        weightedLossHint = `${worst.title}单题权重 ${singleWeight} 分，当前加权失分最高（约 -${worst.weightedLoss?.toFixed(1) ?? '0.0'} 分），优先补强提分最快`
      } else {
        weightedLossHint = `Section C 占听力总分 57%（142.0 / 248.5 分），建议先做 1 篇摸底建立专属薄弱画像`
      }

      // 规则引擎生成「今日补强推荐」
      let recommendation: SectionRecommendation | null = null
      const weakestSkill = microSkills
        .filter((m) => m.total >= 3 && m.accuracy !== null)
        .sort((a, b) => (a.accuracy ?? 1) - (b.accuracy ?? 1))[0]

      const targetSecItem =
        measuredSections.length > 0
          ? sections.find((s) => s.section === weakestSection)!
          : sections.find((s) => s.section === 'A')!

      const candidateSummaries = (sectionUnitsMap.get(targetSecItem.section) ?? []).map((u) =>
        toUnitSummary(u, practiceByQuestion, wrongByQuestion)
      )

      if (candidateSummaries.length > 0) {
        if (targetSecItem.pendingWrongCount >= 3) {
          const wrongUnits = candidateSummaries
            .filter((u) => u.wrongPendingCount > 0)
            .sort(
              (a, b) =>
                b.wrongPendingCount - a.wrongPendingCount ||
                (a.lastAccuracy ?? 1) - (b.lastAccuracy ?? 1)
            )
          const picked = wrongUnits[0] ?? candidateSummaries[0]!
          recommendation = {
            section: targetSecItem.section,
            mode: 'wrong_retry',
            title: `${targetSecItem.title} · 错题攻坚`,
            reason: `当前累积 ${targetSecItem.pendingWrongCount} 道待清错题，优先回炉「${picked.paperTitle} 第${picked.unitNo}篇」逐句排查干扰陷阱`,
            unitKeys: [picked.unitKey],
            targetSubType: weakestSkill?.subType,
            estimatedMinutes: Math.max(3, Math.round(picked.durationMs / 60_000) + 2)
          }
        } else {
          // 优先推荐未练过或低分单元，若存在薄弱微技能则优先命中该微技能
          const ranked = [...candidateSummaries].sort((a, b) => {
            const aWeakSkill = weakestSkill && a.subTypes.includes(weakestSkill.subType) ? 1 : 0
            const bWeakSkill = weakestSkill && b.subTypes.includes(weakestSkill.subType) ? 1 : 0
            const aUnpracticed = a.practicedCount === 0 ? 1 : 0
            const bUnpracticed = b.practicedCount === 0 ? 1 : 0
            if (aUnpracticed !== bUnpracticed) return bUnpracticed - aUnpracticed
            if (aWeakSkill !== bWeakSkill) return bWeakSkill - aWeakSkill
            if (b.year !== a.year) return b.year - a.year
            return b.month - a.month
          })
          const picked = ranked[0]!
          const reason =
            measuredSections.length === 0
              ? `尚未建立 ${level} 专项记录，推荐从「${picked.paperTitle} 第${picked.unitNo}篇」渐进精听热身`
              : weakestSkill && picked.subTypes.includes(weakestSkill.subType)
                ? `${targetSecItem.title}加权失分最高，且「${weakestSkill.subType}」胜率仅 ${Math.round((weakestSkill.accuracy ?? 0) * 100)}%，推荐精听补强`
                : `${targetSecItem.title}当前加权失分约 ${targetSecItem.weightedLoss?.toFixed(1) ?? '0.0'} 分，推荐渐进精听 1 篇最新真题`

          recommendation = {
            section: targetSecItem.section,
            mode: 'intensive',
            title: `${targetSecItem.title} · 渐进精听`,
            reason,
            unitKeys: [picked.unitKey],
            targetSubType: weakestSkill?.subType,
            estimatedMinutes: Math.max(4, Math.round(picked.durationMs / 60_000) + 3)
          }
        }
      }

      const recentHistory = queryRecentSectionHistory(level, catalog, 15)

      return {
        level,
        sections,
        microSkills,
        topErrorTags,
        recommendation,
        recentHistory,
        totalEstimatedScore,
        maxTotalScore,
        weakestSection,
        weightedLossHint
      }
    },

    listUnits(filter: SectionListUnitsFilter): ListeningUnitSummary[] {
      const level = toExamLevel(filter.level)
      const catalog = getCatalog(level)
      const { practiceByQuestion, wrongByQuestion } = loadLevelPracticeState(level)
      const keyword = filter.search?.trim().toLowerCase() ?? ''

      const out: ListeningUnitSummary[] = []
      for (const unit of catalog.units) {
        if (unit.section !== filter.section) continue
        if (filter.year !== undefined && unit.year !== filter.year) continue
        if (filter.topic && !unit.topics.includes(filter.topic)) continue
        if (filter.subType && !unit.subTypes.includes(filter.subType)) continue

        const summary = toUnitSummary(unit, practiceByQuestion, wrongByQuestion)

        if (filter.status === 'unpracticed' && summary.practicedCount > 0) continue
        if (
          filter.status === 'weak' &&
          summary.wrongPendingCount === 0 &&
          (summary.lastAccuracy === null || summary.lastAccuracy >= 0.75)
        ) {
          continue
        }
        if (keyword) {
          const haystack = `${summary.paperTitle} ${summary.titleHint} ${summary.unitKey}`.toLowerCase()
          if (!haystack.includes(keyword)) continue
        }

        out.push(summary)
      }

      return out
    },

    startUnits(input: SectionDrillStartInput): SectionDrillStartPayload {
      const level = toExamLevel(input.level)
      const section = input.section
      const mode = input.mode
      const source = input.source
      const unitCount = clampInt(input.unitCount ?? 1, 1, 3, 1)
      const sessionId = generateSectionSessionId()
      const now = new Date().toISOString()

      const catalog = getCatalog(level)
      const { practiceByQuestion, wrongByQuestion } = loadLevelPracticeState(level)

      let selectedUnits: BuiltListeningUnit[] = []

      if (input.unitKeys && input.unitKeys.length > 0) {
        const seen = new Set<string>()
        for (const key of input.unitKeys) {
          if (seen.has(key)) continue
          const unit = catalog.byUnitKey.get(key)
          if (!unit) continue
          seen.add(key)
          selectedUnits.push(unit)
          if (selectedUnits.length >= 3) break
        }
      } else {
        // 先按 level + section + 可选 topic/subType 构池
        let pool = catalog.units.filter((u) => {
          if (u.section !== section) return false
          if (input.topic && !u.topics.includes(input.topic)) return false
          if (input.subType && !u.subTypes.includes(input.subType)) return false
          return true
        })

        // 若附加筛选后为空，回退到同 section 全池仅当非错题模式
        if (pool.length === 0 && mode !== 'wrong_retry' && !input.topic && !input.subType) {
          pool = catalog.units.filter((u) => u.section === section)
        }

        const withSummary = pool.map((u) => ({
          unit: u,
          summary: toUnitSummary(u, practiceByQuestion, wrongByQuestion)
        }))

        if (mode === 'wrong_retry') {
          const wrongPool = withSummary
            .filter((item) => item.summary.wrongPendingCount > 0)
            .sort((a, b) => {
              if (b.summary.wrongPendingCount !== a.summary.wrongPendingCount) {
                return b.summary.wrongPendingCount - a.summary.wrongPendingCount
              }
              const accA = a.summary.lastAccuracy ?? 0
              const accB = b.summary.lastAccuracy ?? 0
              if (accA !== accB) return accA - accB
              return b.unit.year - a.unit.year
            })
          selectedUnits = wrongPool.slice(0, unitCount).map((i) => i.unit)
        } else if (source === 'random') {
          const shuffled = [...pool]
          const prng = createPrng(sessionId)
          shuffleInPlace(shuffled, prng)
          selectedUnits = shuffled.slice(0, unitCount)
        } else {
          // recommended：薄弱/待清错题/未练过优先，同级按近年份 + 轻度洗牌
          const ranked = [...withSummary].sort((a, b) => {
            const scoreA =
              (a.summary.wrongPendingCount > 0 ? 30 : 0) +
              (a.summary.practicedCount === 0 ? 20 : 0) +
              (a.summary.lastAccuracy !== null && a.summary.lastAccuracy < 0.75 ? 15 : 0)
            const scoreB =
              (b.summary.wrongPendingCount > 0 ? 30 : 0) +
              (b.summary.practicedCount === 0 ? 20 : 0) +
              (b.summary.lastAccuracy !== null && b.summary.lastAccuracy < 0.75 ? 15 : 0)
            if (scoreB !== scoreA) return scoreB - scoreA
            if (b.unit.year !== a.unit.year) return b.unit.year - a.unit.year
            if (b.unit.month !== a.unit.month) return b.unit.month - a.unit.month
            return a.unit.unitNo - b.unit.unitNo
          })
          // 在 Top 候选池内保留确定性轻度多样化，避免每次点推荐永远是同一篇
          const topPool = ranked.slice(0, Math.min(ranked.length, Math.max(unitCount * 3, 6)))
          const prng = createPrng(sessionId)
          shuffleInPlace(topPool, prng)
          selectedUnits = topPool.slice(0, unitCount).map((i) => i.unit)
        }
      }

      if (selectedUnits.length === 0) {
        return {
          sessionId,
          level,
          section,
          mode,
          source,
          startedAt: now,
          units: []
        }
      }

      const audioMap = loadAudioAssetMap(selectedUnits.map((u) => u.paperId))
      const unitDetails: ListeningUnitDetail[] = selectedUnits.map((unit) => {
        const summary = toUnitSummary(unit, practiceByQuestion, wrongByQuestion)
        const audio = audioMap.get(unit.paperId)
        const focusQuestionIds: number[] = []

        const questions: UnitQuestionDetail[] = unit.questions.map((q) => {
          const w = wrongByQuestion.get(q.id)
          const isWrongPending = Boolean(w && w.mastered < 2)
          if (mode === 'wrong_retry' && isWrongPending) {
            focusQuestionIds.push(q.id)
          }
          return {
            id: q.id,
            qNo: q.qNo,
            section: q.section,
            type: q.type,
            stem: q.stem,
            stemSource: q.stemSource,
            options: q.options,
            audioStartMs: q.audioStartMs,
            audioEndMs: q.audioEndMs,
            topic: q.topic,
            subType: q.parsedExplanation?.subType ?? null,
            optionFocus: null,
            evidenceWindow: q.evidenceWindow,
            // 仅下发考点句中文译文作为缺失 textZh 时的回退，严禁下发答案字母或完整解析
            locateZhHint: q.parsedExplanation?.isAligned
              ? (q.parsedExplanation.locateZh ?? null)
              : null,
            isWrongPending,
            wrongTags: w ? parseTags(w.tags).map(normalizeWrongBookTag) : []
          }
        })

        return {
          ...summary,
          audioUrl: null,
          fileName: audio ? basename(audio.file_path) : null,
          audioDurationMs: audio?.duration_ms ?? unit.audioEndMs,
          peaks: audio ? parsePeaks(audio.peaks) : null,
          transcripts: unit.transcripts,
          paragraphs: unit.paragraphs,
          questions,
          vocabScan: [],
          focusQuestionIds: mode === 'wrong_retry' ? focusQuestionIds : undefined
        }
      })

      const totalQuestions = unitDetails.reduce((acc, u) => acc + u.questions.length, 0)
      const storedMeta: StoredSectionFilterMeta = {
        kind: 'section_unit',
        level,
        section: selectedUnits[0]!.section,
        mode,
        source,
        unitKeys: unitDetails.map((u) => u.unitKey),
        topic: input.topic,
        subType: input.subType,
        durationMs: 0
      }

      db.prepare(
        `INSERT INTO drill_sessions (id, filter_json, total_count, correct_count, started_at)
         VALUES (?, ?, ?, 0, ?)`
      ).run(sessionId, JSON.stringify(storedMeta), totalQuestions, now)

      return {
        sessionId,
        level,
        section: storedMeta.section,
        mode,
        source,
        startedAt: now,
        units: unitDetails
      }
    },

    submitUnits(input: SectionDrillSubmitInput): SectionDrillSubmitResult {
      const session = db
        .prepare<
          [string],
          { id: string; filter_json: string; started_at: string; finished_at: string | null }
        >(`SELECT id, filter_json, started_at, finished_at FROM drill_sessions WHERE id = ?`)
        .get(input.sessionId)

      if (!session) {
        ipcFail('NOT_FOUND', `专项训练会话 ${input.sessionId} 不存在`)
      }
      if (session.finished_at) {
        ipcFail('CONFLICT', `专项训练会话 ${input.sessionId} 已提交，不可重复提交`)
      }

      const meta = parseStoredSectionMeta(session.filter_json)
      if (!meta) {
        ipcFail('VALIDATION', `会话 ${input.sessionId} 不是 Section 专项会话`)
      }

      const seenQIds = new Set<number>()
      for (const ans of input.answers) {
        if (seenQIds.has(ans.questionId)) {
          ipcFail('VALIDATION', `题目 ${ans.questionId} 重复提交`)
        }
        seenQIds.add(ans.questionId)
      }

      const catalog = getCatalog(meta.level)
      const now = new Date().toISOString()
      const safeDurationMs = Math.max(0, Math.min(7_200_000, Math.round(input.durationMs)))

      // 校验并加载题目真值
      const questionIds = input.answers.map((a) => a.questionId)
      const truthMap = new Map<
        number,
        {
          id: number
          paperId: number
          qNo: number
          section: SectionCode
          stem: string | null
          answerLabel: string
          explanation: string | null
        }
      >()
      if (questionIds.length > 0) {
        const placeholders = questionIds.map(() => '?').join(',')
        const qRows = db
          .prepare<
            number[],
            {
              id: number
              paper_id: number
              q_no: number
              section: string
              stem: string | null
              answer_label: string
              explanation: string | null
            }
          >(
            `SELECT id, paper_id, q_no, section, stem, answer_label, explanation
               FROM questions
              WHERE id IN (${placeholders})`
          )
          .all(...questionIds)

        for (const q of qRows) {
          truthMap.set(q.id, {
            id: q.id,
            paperId: q.paper_id,
            qNo: q.q_no,
            section: toSection(q.section),
            stem: q.stem,
            answerLabel: q.answer_label.trim().toUpperCase(),
            explanation: q.explanation
          })
        }
        for (const a of input.answers) {
          if (!truthMap.has(a.questionId)) {
            ipcFail('VALIDATION', `题目 ${a.questionId} 不存在`)
          }
        }
      }

      const insertAnswerStmt = db.prepare(
        `INSERT INTO drill_answers (session_id, question_id, selected_label, is_correct, answered_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      const selectWrongStmt = db.prepare<
        [number],
        { mastered: number; tags: string | null; note: string | null; wrong_count: number }
      >(`SELECT mastered, tags, note, wrong_count FROM wrong_book WHERE question_id = ?`)
      const insertWrongStmt = db.prepare(
        `INSERT INTO wrong_book (question_id, wrong_count, last_wrong_at, mastered, note, tags, updated_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?)`
      )
      const updateWrongIncorrectStmt = db.prepare(
        `UPDATE wrong_book
            SET wrong_count = wrong_count + 1,
                mastered = 0,
                last_wrong_at = ?,
                tags = ?,
                updated_at = ?
          WHERE question_id = ?`
      )
      const updateWrongCorrectStmt = db.prepare(
        `UPDATE wrong_book
            SET mastered = CASE WHEN ? = 1 THEN 2 ELSE MIN(2, mastered + 1) END,
                tags = ?,
                updated_at = ?
          WHERE question_id = ?`
      )
      const updateSessionStmt = db.prepare(
        `UPDATE drill_sessions
            SET filter_json = ?,
                total_count = ?,
                correct_count = ?,
                finished_at = ?
          WHERE id = ?`
      )
      // 严禁自造新 kind：必须严格写入 'drill'，确保 stats.repository.ts 白名单 100% 计入时长与打卡
      const insertActivityStmt = db.prepare(
        `INSERT INTO activity_log (kind, paper_id, started_at, duration_ms)
         VALUES ('drill', ?, ?, ?)`
      )

      const updatedMeta: StoredSectionFilterMeta = {
        ...meta,
        durationMs: safeDurationMs
      }

      const firstUnitPaperId =
        catalog.byUnitKey.get(meta.unitKeys[0] ?? '')?.paperId ??
        (questionIds.length > 0 ? truthMap.get(questionIds[0]!)?.paperId ?? null : null)

      let correctCount = 0
      let wrongAddedCount = 0
      const reviewItems: SectionDrillReviewItem[] = []

      const tx = db.transaction(() => {
        const strictClearMode = isStrictClearModeEnabled(db)
        for (const ans of input.answers) {
          const truth = truthMap.get(ans.questionId)!
          const normalizedSelected = ans.selectedLabel
            ? ans.selectedLabel.trim().toUpperCase()
            : null
          const isCorrect =
            normalizedSelected !== null && normalizedSelected === truth.answerLabel

          if (isCorrect) correctCount += 1

          insertAnswerStmt.run(
            input.sessionId,
            ans.questionId,
            normalizedSelected,
            isCorrect ? 1 : 0,
            now
          )

          const incomingTags = Array.isArray(ans.errorTags) ? ans.errorTags : []
          const existingWrong = selectWrongStmt.get(ans.questionId)
          let finalTags = existingWrong ? parseTags(existingWrong.tags).map(normalizeWrongBookTag) : []
          const finalNote = existingWrong?.note ?? null
          let finalInWrongBook = Boolean(existingWrong)
          let finalMastered: MasteredLevel = existingWrong
            ? toMastered(existingWrong.mastered)
            : 0

          if (!isCorrect) {
            finalTags = mergeNormalizedTags(finalTags, incomingTags)
            const tagsJson = finalTags.length > 0 ? JSON.stringify(finalTags) : null
            if (existingWrong) {
              // 红队裁决：重置 mastered = 0，但保留已有 note 并并集合并 tags
              updateWrongIncorrectStmt.run(now, tagsJson, now, ans.questionId)
            } else {
              insertWrongStmt.run(ans.questionId, 1, now, 0, tagsJson, now)
              wrongAddedCount += 1
            }
            finalInWrongBook = true
            finalMastered = 0
          } else if (existingWrong) {
            finalTags = mergeNormalizedTags(finalTags, incomingTags)
            const tagsJson = finalTags.length > 0 ? JSON.stringify(finalTags) : null
            updateWrongCorrectStmt.run(
              strictClearMode ? 1 : 0,
              tagsJson,
              now,
              ans.questionId
            )
            finalMastered = strictClearMode ? 2 : toMastered(Math.min(2, existingWrong.mastered + 1))
          } else if (incomingTags.length > 0) {
            // 答对但用户在训中主动打了错因标签（如标旗疑难题）：自动 upsert 保存标签
            finalTags = mergeNormalizedTags([], incomingTags)
            const tagsJson = finalTags.length > 0 ? JSON.stringify(finalTags) : null
            insertWrongStmt.run(ans.questionId, 0, now, 1, tagsJson, now)
            finalInWrongBook = true
            finalMastered = 1
          }

          const builtUnit = catalog.byQuestionId.get(ans.questionId)
          const builtQuestion = builtUnit?.questions.find((q) => q.id === ans.questionId)
          const parsedExplanation = builtQuestion?.parsedExplanation ?? null
          const evidenceWindow = builtQuestion?.evidenceWindow ?? null
          const options = builtQuestion?.options ?? []

          const suggestedErrorTags =
            !isCorrect && normalizedSelected
              ? inferSuggestedErrorTags(parsedExplanation, normalizedSelected, options)
              : []

          reviewItems.push({
            questionId: ans.questionId,
            unitKey: builtUnit?.unitKey ?? (meta.unitKeys[0] ?? ''),
            paperId: truth.paperId,
            qNo: truth.qNo,
            section: truth.section,
            stem: truth.stem,
            options,
            selectedLabel: normalizedSelected,
            answerLabel: truth.answerLabel,
            isCorrect,
            flagged: Boolean(ans.flagged),
            timeSpentMs: Math.max(0, Math.round(ans.timeSpentMs ?? 0)),
            explanation: truth.explanation,
            parsedExplanation,
            evidenceWindow,
            suggestedErrorTags,
            existingTags: finalTags,
            existingNote: finalNote,
            inWrongBook: finalInWrongBook,
            mastered: finalMastered
          })
        }

        updateSessionStmt.run(
          JSON.stringify(updatedMeta),
          input.answers.length,
          correctCount,
          now,
          input.sessionId
        )

        if (safeDurationMs > 0 || input.answers.length > 0) {
          insertActivityStmt.run(firstUnitPaperId, session.started_at, safeDurationMs)
        }
      })

      tx()

      const totalCount = input.answers.length
      const accuracy = totalCount > 0 ? correctCount / totalCount : 0
      const sectionAvgAccuracy = querySectionAvgAccuracy(meta.level, meta.section)
      const accuracyDelta =
        sectionAvgAccuracy !== null ? Math.round((accuracy - sectionAvgAccuracy) * 1000) / 1000 : null

      // 按单元聚合复盘摘要
      const unitAggMap = new Map<string, { total: number; correct: number }>()
      for (const item of reviewItems) {
        const bucket = unitAggMap.get(item.unitKey) ?? { total: 0, correct: 0 }
        bucket.total += 1
        if (item.isCorrect) bucket.correct += 1
        unitAggMap.set(item.unitKey, bucket)
      }

      const unitOrder =
        meta.unitKeys.length > 0 ? meta.unitKeys : Array.from(unitAggMap.keys())
      const unitResults: SectionUnitReviewSummary[] = unitOrder
        .filter((k) => unitAggMap.has(k))
        .map((unitKey) => {
          const agg = unitAggMap.get(unitKey)!
          const u = catalog.byUnitKey.get(unitKey)
          return {
            unitKey,
            paperTitle: u?.paperTitle ?? unitKey,
            unitNo: u?.unitNo ?? 1,
            titleHint: u?.titleHint ?? '',
            totalCount: agg.total,
            correctCount: agg.correct,
            accuracy: agg.total > 0 ? agg.correct / agg.total : 0
          }
        })

      return {
        sessionId: input.sessionId,
        level: meta.level,
        section: meta.section,
        mode: meta.mode,
        durationMs: safeDurationMs,
        totalCount,
        correctCount,
        accuracy,
        sectionAvgAccuracy,
        accuracyDelta,
        wrongAddedCount,
        unitResults,
        items: reviewItems
      }
    }
  }
}

let singleton: SectionDrillRepository | null = null
let cachedDb: Database.Database | null = null

function repo(): SectionDrillRepository {
  const currentDb = getDb()
  if (!singleton || cachedDb !== currentDb) {
    singleton = createSectionDrillRepository(currentDb)
    cachedDb = currentDb
  }
  return singleton
}

export const sectionDrillRepo: SectionDrillRepository = {
  getSectionOverview: (level) => repo().getSectionOverview(level),
  listUnits: (filter) => repo().listUnits(filter),
  startUnits: (input) => repo().startUnits(input),
  submitUnits: (input) => repo().submitUnits(input)
}
