import type Database from 'better-sqlite3'
import type {
  OptionItem,
  ReadingAttemptResult,
  ReadingCarefulPassageDifficulty,
  ReadingDifficultyMeta,
  ReadingPaperDetail,
  ReadingPaperFilter,
  ReadingPaperSummary,
  ReadingParagraphItem,
  ReadingPassageDetail,
  ReadingPassageType,
  ReadingResultItem,
  ReadingScope,
  ReadingSectionCode,
  ReadingSubmitInput,
  ReadingWordBankItem
} from '../../../shared/types/domain'
import { isReadingDifficultyLevel } from '../../../shared/reading-difficulty'
import { getDb } from '../index'
import { createWrongBookRepository } from './wrongbook.repository'
import { lookupWord } from '../../services/vocab/dict.service'
import {
  calculateReadingScore,
  sectionCodeFromQNo
} from '../../services/reading/reading-scoring.service'
import { ipcFail } from '../../utils/errors'
import { clampInt } from '../../utils/numbers'

/** 单次阅读作答耗时封顶 24 小时，防 NaN 与休眠跨天污染统计 */
const MAX_DURATION_MS = 86_400_000

interface ReadingPaperRow {
  id: number
  level: string
  year: number
  month: number
  set_no: number
  title: string
  question_count: number
}

interface ReadingPassageRow {
  id: number
  paper_id: number
  section_code: string
  passage_type: string
  title: string | null
  paragraphs_json: string
  word_bank_json: string | null
  difficulty: number | null
  difficulty_score: number | null
  difficulty_meta_json: string | null
}

interface ReadingQuestionRow {
  id: number
  paper_id: number
  passage_id: number
  q_no: number
  stem: string
  stem_zh: string | null
  options_json: string | null
  answer_label: string
  locate_para: string | null
  explanation: string | null
  section_code?: string
}

interface ReadingAttemptRow {
  id: number
  paper_id: number
  scope: string
  mode: string
  duration_ms: number
  total_count: number
  correct_count: number
  scaled_score: number
  started_at: string
  finished_at: string
}

export interface ReadingAiContext {
  paperTitle: string
  level: 'CET4' | 'CET6'
  passage: {
    id: number
    sectionCode: ReadingSectionCode
    passageType: ReadingPassageType
    title: string | null
    paragraphs: ReadingParagraphItem[]
    wordBank: ReadingWordBankItem[]
  }
  question?: {
    id: number
    qNo: number
    stem: string
    stemZh: string | null
    options: OptionItem[]
    answerLabel: string
    locatePara: string | null
    explanation: string | null
  }
}

export interface ReadingRepository {
  listPapers(filter?: ReadingPaperFilter): ReadingPaperSummary[]
  getPaper(paperId: number, scope?: ReadingScope): ReadingPaperDetail
  submit(input: ReadingSubmitInput): ReadingAttemptResult
  getResult(attemptId: number): ReadingAttemptResult
  getAiContext(paperId: number, passageId?: number, questionId?: number): ReadingAiContext
}

function toLevel(raw: string): 'CET4' | 'CET6' {
  return raw === 'CET4' ? 'CET4' : 'CET6'
}

function toSection(raw: string): ReadingSectionCode {
  if (raw === 'A' || raw === 'B' || raw === 'C1' || raw === 'C2') return raw
  return 'C1'
}

function toPassageType(raw: string): ReadingPassageType {
  if (raw === 'banked_cloze' || raw === 'matching') return raw
  return 'careful'
}

function toScope(raw: string): ReadingScope {
  if (raw === 'full' || raw === 'A' || raw === 'B' || raw === 'C1' || raw === 'C2') return raw
  return 'full'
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

export function createReadingRepository(
  db: Database.Database,
  nowFn: () => Date = () => new Date()
): ReadingRepository {
  const wrongBook = createWrongBookRepository(db)

  function getPaperRowOrThrow(paperId: number): ReadingPaperRow {
    const row = db
      .prepare<[number], ReadingPaperRow>(
        `SELECT id, level, year, month, set_no, title, question_count
           FROM reading_papers
          WHERE id = ?`
      )
      .get(paperId)
    if (!row) {
      ipcFail('NOT_FOUND', `阅读套卷 ${paperId} 不存在`)
    }
    return row
  }

  function buildPaperSummaries(papers: ReadingPaperRow[]): ReadingPaperSummary[] {
    if (papers.length === 0) return []

    const paperIds = papers.map((p) => p.id)
    const placeholders = paperIds.map(() => '?').join(',')

    const attemptRows = db
      .prepare<
        number[],
        {
          id: number
          paper_id: number
          scope: string
          scaled_score: number
          correct_count: number
          finished_at: string
        }
      >(
        `SELECT id, paper_id, scope, scaled_score, correct_count, finished_at
           FROM reading_attempts
          WHERE paper_id IN (${placeholders})
          ORDER BY finished_at DESC, id DESC`
      )
      .all(...paperIds)

    const countByPaper = new Map<number, number>()
    const latestFullByPaper = new Map<number, (typeof attemptRows)[number]>()
    const latestAnyByPaper = new Map<number, (typeof attemptRows)[number]>()

    for (const a of attemptRows) {
      countByPaper.set(a.paper_id, (countByPaper.get(a.paper_id) ?? 0) + 1)
      if (!latestAnyByPaper.has(a.paper_id)) latestAnyByPaper.set(a.paper_id, a)
      if (a.scope === 'full' && !latestFullByPaper.has(a.paper_id)) {
        latestFullByPaper.set(a.paper_id, a)
      }
    }

    const secStatsRows = db
      .prepare<
        number[],
        { paper_id: number; section_code: string; total: number; correct: number }
      >(
        `SELECT rq.paper_id,
                rp.section_code,
                COUNT(raa.id) AS total,
                SUM(CASE WHEN raa.is_correct = 1 THEN 1 ELSE 0 END) AS correct
           FROM reading_attempt_answers raa
           JOIN reading_questions rq ON rq.id = raa.question_id
           JOIN reading_passages rp ON rp.id = rq.passage_id
          WHERE rq.paper_id IN (${placeholders})
          GROUP BY rq.paper_id, rp.section_code`
      )
      .all(...paperIds)

    const secByPaper = new Map<number, Map<ReadingSectionCode, { correct: number; total: number }>>()
    for (const r of secStatsRows) {
      const m = secByPaper.get(r.paper_id) ?? new Map()
      m.set(toSection(r.section_code), { correct: r.correct, total: r.total })
      secByPaper.set(r.paper_id, m)
    }

    const carefulDiffRows = db
      .prepare<
        number[],
        {
          paper_id: number
          section_code: string
          difficulty: number | null
          difficulty_score: number | null
          difficulty_meta_json: string | null
        }
      >(
        `SELECT paper_id, section_code, difficulty, difficulty_score, difficulty_meta_json
           FROM reading_passages
          WHERE paper_id IN (${placeholders})
            AND section_code IN ('C1', 'C2')
          ORDER BY CASE section_code WHEN 'C1' THEN 1 ELSE 2 END`
      )
      .all(...paperIds)

    const diffByPaper = new Map<number, ReadingCarefulPassageDifficulty[]>()
    for (const r of carefulDiffRows) {
      if (!isReadingDifficultyLevel(r.difficulty) || r.difficulty_score == null) continue
      const meta = r.difficulty_meta_json
        ? parseJsonSafe<ReadingDifficultyMeta | null>(r.difficulty_meta_json, null)
        : null
      const list = diffByPaper.get(r.paper_id) ?? []
      list.push({
        sectionCode: r.section_code === 'C1' ? 'C1' : 'C2',
        difficulty: r.difficulty,
        difficultyScore: r.difficulty_score,
        wordCount: typeof meta?.wordCount === 'number' ? meta.wordCount : 0,
        tags: Array.isArray(meta?.tags) ? meta.tags : []
      })
      diffByPaper.set(r.paper_id, list)
    }

    return papers.map((p) => {
      const latest = latestFullByPaper.get(p.id) ?? latestAnyByPaper.get(p.id)
      const secMap = secByPaper.get(p.id)
      const sections: ReadingSectionCode[] = ['A', 'B', 'C1', 'C2']
      return {
        id: p.id,
        level: toLevel(p.level),
        year: p.year,
        month: p.month,
        setNo: p.set_no,
        title: p.title,
        questionCount: p.question_count,
        attemptCount: countByPaper.get(p.id) ?? 0,
        lastScore: latest ? latest.scaled_score : null,
        lastCorrectCount: latest ? latest.correct_count : null,
        lastAttemptId: latest ? latest.id : null,
        sectionAccuracy: sections.map((code) => ({
          code,
          correct: secMap?.get(code)?.correct ?? 0,
          total: secMap?.get(code)?.total ?? 0
        })),
        carefulDifficulties: diffByPaper.get(p.id) ?? []
      }
    })
  }

  return {
    listPapers(filter?: ReadingPaperFilter): ReadingPaperSummary[] {
      const conditions: string[] = []
      const params: unknown[] = []
      if (filter?.level && filter.level !== 'all') {
        conditions.push('level = ?')
        params.push(filter.level)
      }
      if (filter?.year !== undefined) {
        conditions.push('year = ?')
        params.push(filter.year)
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
      const rows = db
        .prepare<unknown[], ReadingPaperRow>(
          `SELECT id, level, year, month, set_no, title, question_count
             FROM reading_papers
             ${where}
            ORDER BY year DESC, month DESC, set_no ASC, level ASC`
        )
        .all(...params)

      let summaries = buildPaperSummaries(rows)
      if (filter?.status === 'practiced') {
        summaries = summaries.filter((s) => s.attemptCount > 0)
      } else if (filter?.status === 'unpracticed') {
        summaries = summaries.filter((s) => s.attemptCount === 0)
      }
      if (filter?.difficulty && filter.difficulty !== 'all') {
        summaries = summaries.filter((s) =>
          s.carefulDifficulties?.some((d) => d.difficulty === filter.difficulty)
        )
      }
      return summaries
    },

    getPaper(paperId: number, scope: ReadingScope = 'full'): ReadingPaperDetail {
      const paperRow = getPaperRowOrThrow(paperId)
      const [paperSummary] = buildPaperSummaries([paperRow])

      const passageRows = db
        .prepare<[number], ReadingPassageRow>(
          `SELECT id, paper_id, section_code, passage_type, title, paragraphs_json, word_bank_json,
                  difficulty, difficulty_score, difficulty_meta_json
             FROM reading_passages
            WHERE paper_id = ?
            ORDER BY CASE section_code WHEN 'A' THEN 1 WHEN 'B' THEN 2 WHEN 'C1' THEN 3 ELSE 4 END`
        )
        .all(paperId)

      const filteredPassages =
        scope === 'full'
          ? passageRows
          : passageRows.filter((p) => p.section_code === scope)

      type ReadingQuestionPublicRow = Omit<
        ReadingQuestionRow,
        'answer_label' | 'locate_para' | 'explanation'
      >
      const questionRows = db
        .prepare<[number], ReadingQuestionPublicRow>(
          `SELECT id, paper_id, passage_id, q_no, stem, stem_zh, options_json
             FROM reading_questions
            WHERE paper_id = ?
            ORDER BY q_no ASC`
        )
        .all(paperId)

      const qsByPassage = new Map<number, ReadingQuestionPublicRow[]>()
      for (const q of questionRows) {
        const list = qsByPassage.get(q.passage_id) ?? []
        list.push(q)
        qsByPassage.set(q.passage_id, list)
      }

      const passages: ReadingPassageDetail[] = filteredPassages.map((p) => {
        const secCode = toSection(p.section_code)
        const paragraphs = parseJsonSafe<ReadingParagraphItem[]>(p.paragraphs_json, [])
        const rawBank = parseJsonSafe<Array<{ label: string; word: string }> | null>(
          p.word_bank_json,
          null
        )

        const wordBank: ReadingWordBankItem[] | undefined = rawBank
          ? rawBank.map((item) => {
              const hit = lookupWord(item.word)
              return {
                label: item.label,
                word: item.word,
                posHint: hit.found ? extractPosBrief(hit.definition) : undefined,
                meaningHint: hit.found ? (hit.definition ?? undefined) : undefined
              }
            })
          : undefined

        const qs = (qsByPassage.get(p.id) ?? []).map((q) => ({
          id: q.id,
          qNo: q.q_no,
          sectionCode: secCode,
          stem: q.stem,
          stemZh: q.stem_zh,
          options: q.options_json
            ? parseJsonSafe<OptionItem[]>(q.options_json, [])
            : undefined
        }))

        return {
          id: p.id,
          sectionCode: secCode,
          passageType: toPassageType(p.passage_type),
          title: p.title,
          paragraphs,
          ...(wordBank ? { wordBank } : {}),
          questions: qs,
          difficulty: isReadingDifficultyLevel(p.difficulty) ? p.difficulty : null,
          difficultyScore: p.difficulty_score ?? null,
          difficultyMeta: p.difficulty_meta_json
            ? parseJsonSafe<ReadingDifficultyMeta | null>(p.difficulty_meta_json, null)
            : null
        }
      })

      return {
        paper: paperSummary!,
        passages
      }
    },

    submit(input: ReadingSubmitInput): ReadingAttemptResult {
      const paper = getPaperRowOrThrow(input.paperId)
      const qRows = db
        .prepare<[number], ReadingQuestionRow>(
          `SELECT rq.id, rq.paper_id, rq.passage_id, rq.q_no, rq.stem, rq.stem_zh,
                  rq.options_json, rq.answer_label, rq.locate_para, rq.explanation,
                  rp.section_code
             FROM reading_questions rq
             JOIN reading_passages rp ON rp.id = rq.passage_id
            WHERE rq.paper_id = ?
            ORDER BY rq.q_no ASC`
        )
        .all(input.paperId)

      const targetRows =
        input.scope === 'full'
          ? qRows
          : qRows.filter((q) => q.section_code === input.scope)

      if (targetRows.length === 0) {
        ipcFail('NOT_FOUND', `阅读套卷 ${input.paperId} 范围 ${input.scope} 没有题目`)
      }

      const selectedByQId = new Map<number, string | null>()
      for (const a of input.answers) {
        selectedByQId.set(
          a.questionId,
          a.selectedLabel ? a.selectedLabel.trim().toUpperCase() : null
        )
      }

      const items: ReadingResultItem[] = targetRows.map((q) => {
        const selectedLabel = selectedByQId.get(q.id) ?? null
        const answerLabel = q.answer_label.trim().toUpperCase()
        const secCode = toSection(q.section_code ?? sectionCodeFromQNo(q.q_no))
        return {
          questionId: q.id,
          qNo: q.q_no,
          sectionCode: secCode,
          selectedLabel,
          answerLabel,
          isCorrect: selectedLabel !== null && selectedLabel === answerLabel,
          locatePara: q.locate_para,
          explanation: q.explanation
        }
      })

      const scoreBreakdown = calculateReadingScore(
        items.map((it) => ({ sectionCode: it.sectionCode, isCorrect: it.isCorrect }))
      )

      const now = nowFn()
      const nowIso = now.toISOString()
      const durationMs = clampInt(input.durationMs, 0, MAX_DURATION_MS, 0)
      let startedAt: string
      if (typeof input.startedAt === 'string' && input.startedAt.trim().length > 0) {
        const parsedMs = Date.parse(input.startedAt)
        startedAt = Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : nowIso
      } else {
        startedAt = new Date(now.getTime() - durationMs).toISOString()
      }

      const insertAttempt = db.prepare(
        `INSERT INTO reading_attempts
           (paper_id, scope, mode, duration_ms, total_count, correct_count, scaled_score, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      const insertAnswer = db.prepare(
        `INSERT INTO reading_attempt_answers (attempt_id, question_id, selected_label, is_correct)
         VALUES (?, ?, ?, ?)`
      )
      const insertActivity = db.prepare(
        `INSERT INTO activity_log (kind, paper_id, started_at, duration_ms)
         VALUES ('reading', NULL, ?, ?)`
      )

      let attemptId = 0
      const tx = db.transaction(() => {
        const info = insertAttempt.run(
          input.paperId,
          input.scope,
          input.mode,
          durationMs,
          scoreBreakdown.totalCount,
          scoreBreakdown.correctCount,
          scoreBreakdown.scaledScore,
          startedAt,
          nowIso
        )
        attemptId = Number(info.lastInsertRowid)
        for (const it of items) {
          insertAnswer.run(attemptId, it.questionId, it.selectedLabel, it.isCorrect ? 1 : 0)
          if (!it.isCorrect && it.selectedLabel !== null) {
            wrongBook.upsertReading(it.questionId, it.selectedLabel, nowIso, 'reading')
          }
        }
        if (durationMs > 0) {
          insertActivity.run(startedAt, durationMs)
        }
      })
      tx()

      return {
        attemptId,
        paperId: paper.id,
        paperTitle: paper.title,
        level: toLevel(paper.level),
        scope: input.scope,
        mode: input.mode,
        durationMs,
        totalCount: scoreBreakdown.totalCount,
        correctCount: scoreBreakdown.correctCount,
        scaledScore: scoreBreakdown.scaledScore,
        maxScaledScore: scoreBreakdown.maxScaledScore,
        startedAt,
        finishedAt: nowIso,
        sectionStats: scoreBreakdown.sectionStats,
        items
      }
    },

    getResult(attemptId: number): ReadingAttemptResult {
      const attempt = db
        .prepare<[number], ReadingAttemptRow>(
          `SELECT id, paper_id, scope, mode, duration_ms, total_count, correct_count, scaled_score, started_at, finished_at
             FROM reading_attempts
            WHERE id = ?`
        )
        .get(attemptId)
      if (!attempt) {
        ipcFail('NOT_FOUND', `阅读作答记录 ${attemptId} 不存在`)
      }

      const paper = getPaperRowOrThrow(attempt.paper_id)
      const answerRows = db
        .prepare<
          [number],
          {
            question_id: number
            q_no: number
            section_code: string
            selected_label: string | null
            answer_label: string
            is_correct: number
            locate_para: string | null
            explanation: string | null
          }
        >(
          `SELECT raa.question_id,
                  rq.q_no,
                  rp.section_code,
                  raa.selected_label,
                  rq.answer_label,
                  raa.is_correct,
                  rq.locate_para,
                  rq.explanation
             FROM reading_attempt_answers raa
             JOIN reading_questions rq ON rq.id = raa.question_id
             JOIN reading_passages rp ON rp.id = rq.passage_id
            WHERE raa.attempt_id = ?
            ORDER BY rq.q_no ASC`
        )
        .all(attemptId)

      const items: ReadingResultItem[] = answerRows.map((r) => ({
        questionId: r.question_id,
        qNo: r.q_no,
        sectionCode: toSection(r.section_code),
        selectedLabel: r.selected_label,
        answerLabel: r.answer_label,
        isCorrect: r.is_correct === 1,
        locatePara: r.locate_para,
        explanation: r.explanation
      }))

      const breakdown = calculateReadingScore(
        items.map((it) => ({ sectionCode: it.sectionCode, isCorrect: it.isCorrect }))
      )

      return {
        attemptId: attempt.id,
        paperId: paper.id,
        paperTitle: paper.title,
        level: toLevel(paper.level),
        scope: toScope(attempt.scope),
        mode: attempt.mode === 'mock' ? 'mock' : 'practice',
        durationMs: attempt.duration_ms,
        totalCount: attempt.total_count,
        correctCount: attempt.correct_count,
        scaledScore: attempt.scaled_score,
        maxScaledScore: breakdown.maxScaledScore,
        startedAt: attempt.started_at,
        finishedAt: attempt.finished_at,
        sectionStats: breakdown.sectionStats,
        items
      }
    },

    getAiContext(paperId: number, passageId?: number, questionId?: number): ReadingAiContext {
      const paper = getPaperRowOrThrow(paperId)

      let qRow: ReadingQuestionRow | undefined
      if (questionId !== undefined) {
        qRow = db
          .prepare<[number, number], ReadingQuestionRow>(
            `SELECT id, paper_id, passage_id, q_no, stem, stem_zh, options_json, answer_label, locate_para, explanation
               FROM reading_questions
              WHERE id = ? AND paper_id = ?`
          )
          .get(questionId, paperId)
        if (!qRow) {
          ipcFail('NOT_FOUND', `阅读题目 ${questionId} 不存在`)
        }
      }

      const targetPassageId = passageId ?? qRow?.passage_id
      const pRow = targetPassageId
        ? db
            .prepare<[number, number], ReadingPassageRow>(
              `SELECT id, paper_id, section_code, passage_type, title, paragraphs_json, word_bank_json
                 FROM reading_passages
                WHERE id = ? AND paper_id = ?`
            )
            .get(targetPassageId, paperId)
        : db
            .prepare<[number], ReadingPassageRow>(
              `SELECT id, paper_id, section_code, passage_type, title, paragraphs_json, word_bank_json
                 FROM reading_passages
                WHERE paper_id = ?
                ORDER BY id ASC LIMIT 1`
            )
            .get(paperId)

      if (!pRow) {
        ipcFail('NOT_FOUND', `阅读篇章不存在`)
      }

      return {
        paperTitle: paper.title,
        level: toLevel(paper.level),
        passage: {
          id: pRow.id,
          sectionCode: toSection(pRow.section_code),
          passageType: toPassageType(pRow.passage_type),
          title: pRow.title,
          paragraphs: parseJsonSafe<ReadingParagraphItem[]>(pRow.paragraphs_json, []),
          wordBank: parseJsonSafe<ReadingWordBankItem[]>(pRow.word_bank_json, [])
        },
        ...(qRow
          ? {
              question: {
                id: qRow.id,
                qNo: qRow.q_no,
                stem: qRow.stem,
                stemZh: qRow.stem_zh,
                options: parseJsonSafe<OptionItem[]>(qRow.options_json, []),
                answerLabel: qRow.answer_label,
                locatePara: qRow.locate_para,
                explanation: qRow.explanation
              }
            }
          : {})
      }
    }
  }
}

let cachedDb: Database.Database | null = null
let singleton: ReadingRepository | null = null

function repo(): ReadingRepository {
  const currentDb = getDb()
  if (!singleton || cachedDb !== currentDb) {
    cachedDb = currentDb
    singleton = createReadingRepository(currentDb)
  }
  return singleton
}

export const readingRepo: ReadingRepository = {
  listPapers: (filter) => repo().listPapers(filter),
  getPaper: (paperId, scope) => repo().getPaper(paperId, scope),
  submit: (input) => repo().submit(input),
  getResult: (attemptId) => repo().getResult(attemptId),
  getAiContext: (paperId, passageId, questionId) =>
    repo().getAiContext(paperId, passageId, questionId)
}
