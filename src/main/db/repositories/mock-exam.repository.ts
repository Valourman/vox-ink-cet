import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { round1 } from '../../utils/numbers'
import type {
  MockDraftPayload,
  MockExamMode,
  MockExamPayload,
  MockExamSourceType,
  MockExamStage,
  MockExamStatus,
  MockLobbyOverview,
  MockScoreReportData,
  MockSessionSummaryItem,
  MockSetSelfScoreInput,
  MockStartInput,
  MockSubmitInput,
  OptionLabel,
  SectionCode,
  WtSetDetail,
  WtSetSummary
} from '../../../shared/types/domain'
import { getDb } from '../index'
import { createPaperRepository } from './paper.repository'
import { createReadingRepository } from './reading.repository'
import { createWrongBookRepository } from './wrongbook.repository'
import { scoreAttempt } from '../../services/scoring.service'
import {
  calculateReadingScore,
  sectionCodeFromQNo
} from '../../services/reading/reading-scoring.service'
import {
  buildOfficialMockPapers,
  composeSmartMockPaper,
  type ListeningPaperMeta,
  type ReadingPaperMeta
} from '../../services/mock/mock-exam-composer.service'
import { getWtSetById, listWtSets } from '../../services/writing-translation/dataset.service'
import { ipcFail } from '../../utils/errors'
import { clampFinite, clampInt } from '../../utils/numbers'

interface MockSessionRow {
  id: string
  level: string
  mode: string
  source_type: string
  title: string
  status: string
  current_stage: string
  listening_paper_id: number
  reading_paper_id: number
  wt_set_key: string
  draft_json: string | null
  listening_attempt_id: number | null
  reading_attempt_id: number | null
  writing_submission_id: number | null
  translation_submission_id: number | null
  listening_score: number | null
  reading_score: number | null
  writing_score: number | null
  translation_score: number | null
  total_score: number | null
  started_at: string
  finished_at: string | null
  total_duration_ms: number | null
}

function toLevel(raw: string): 'CET4' | 'CET6' {
  return raw === 'CET4' ? 'CET4' : 'CET6'
}

function toMode(raw: string): MockExamMode {
  return raw === 'free' ? 'free' : 'strict'
}

function toSourceType(raw: string): MockExamSourceType {
  return raw === 'composed' ? 'composed' : 'official'
}

function toStage(raw: string): MockExamStage {
  if (raw === 'listening' || raw === 'reading_translation' || raw === 'done') return raw
  return 'writing'
}

function toStatus(raw: string): MockExamStatus {
  if (raw === 'submitted' || raw === 'abandoned') return raw
  return 'in_progress'
}

function toSection(raw: string): SectionCode {
  if (raw === 'A' || raw === 'B') return raw
  return 'C'
}

function countWords(text: string): number {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0
}

function emptyDraft(): MockDraftPayload {
  return {
    currentStage: 'writing',
    stageElapsedMs: {
      writing: 0,
      listening: 0,
      reading_translation: 0
    },
    listeningBufferRemainingSec: 0,
    writingText: '',
    translationText: '',
    listeningAnswers: {},
    readingAnswers: {},
    flaggedQuestions: {}
  }
}

export interface MockExamRepository {
  getLobbyOverview(): MockLobbyOverview
  startSession(input: MockStartInput): MockExamPayload
  saveCheckpoint(sessionId: string, draft: MockDraftPayload): void
  submitSession(input: MockSubmitInput): MockScoreReportData
  getResult(sessionId: string): MockScoreReportData
  setSelfScore(input: MockSetSelfScoreInput): MockScoreReportData
  saveSubjectiveAiResult(params: {
    sessionId: string
    taskType: 'writing' | 'translation'
    feedback: string
    score: number | null
    model: string
  }): void
  abandonSession(sessionId: string): void
}

export function createMockExamRepository(
  db: Database.Database,
  wtProviders: {
    listSets: () => WtSetSummary[]
    getSet: (key: string) => WtSetDetail | null
  } = { listSets: listWtSets, getSet: getWtSetById },
  nowFn: () => Date = () => new Date()
): MockExamRepository {
  const paperRepo = createPaperRepository(db)
  const readingRepo = createReadingRepository(db, nowFn)
  const wrongBook = createWrongBookRepository(db)

  function loadPaperPools(): {
    listeningPapers: ListeningPaperMeta[]
    readingPapers: ReadingPaperMeta[]
    wtSets: WtSetSummary[]
  } {
    const lRows = db
      .prepare<
        [],
        { id: number; level: string; year: number; month: number; set_no: number; title: string }
      >(`SELECT id, level, year, month, set_no, title FROM papers`)
      .all()
    const rRows = db
      .prepare<
        [],
        { id: number; level: string; year: number; month: number; set_no: number; title: string }
      >(`SELECT id, level, year, month, set_no, title FROM reading_papers`)
      .all()

    return {
      listeningPapers: lRows.map((r) => ({
        id: r.id,
        level: toLevel(r.level),
        year: r.year,
        month: r.month,
        setNo: r.set_no,
        title: r.title
      })),
      readingPapers: rRows.map((r) => ({
        id: r.id,
        level: toLevel(r.level),
        year: r.year,
        month: r.month,
        setNo: r.set_no,
        title: r.title
      })),
      wtSets: wtProviders.listSets()
    }
  }

  function getSessionOrThrow(sessionId: string): MockSessionRow {
    const row = db
      .prepare<[string], MockSessionRow>(`SELECT * FROM mock_exam_sessions WHERE id = ?`)
      .get(sessionId)
    if (!row) {
      ipcFail('NOT_FOUND', `模考会话 ${sessionId} 不存在`)
    }
    return row
  }

  function recomputeTotal(
    listeningScore: number | null,
    readingScore: number | null,
    writingScore: number | null,
    translationScore: number | null
  ): number | null {
    if (
      listeningScore !== null &&
      readingScore !== null &&
      writingScore !== null &&
      translationScore !== null
    ) {
      return round1(listeningScore + readingScore + writingScore + translationScore)
    }
    return null
  }

  function buildPayloadFromSession(
    row: MockSessionRow,
    sharedListeningAudio: boolean
  ): MockExamPayload {
    const listening = paperRepo.findDetail(row.listening_paper_id)
    if (!listening) {
      ipcFail('NOT_FOUND', `听力试卷 ${row.listening_paper_id} 不存在`)
    }
    // 模考中剥离任何听力原文以防泄题
    const sanitizedListening = {
      ...listening,
      sections: listening.sections.map((sec) => ({
        ...sec,
        transcripts: []
      }))
    }
    const reading = readingRepo.getPaper(row.reading_paper_id, 'full')
    const wt = wtProviders.getSet(row.wt_set_key)
    if (!wt) {
      ipcFail('NOT_FOUND', `写译套卷 ${row.wt_set_key} 不存在`)
    }

    let draft = emptyDraft()
    if (row.draft_json) {
      try {
        draft = { ...draft, ...(JSON.parse(row.draft_json) as Partial<MockDraftPayload>) }
      } catch {
        // ignore bad draft json
      }
    }

    return {
      sessionId: row.id,
      level: toLevel(row.level),
      mode: toMode(row.mode),
      sourceType: toSourceType(row.source_type),
      title: row.title,
      sharedListeningAudio,
      wtSetKey: row.wt_set_key,
      startedAt: row.started_at,
      draft,
      writing: {
        topicSummary: wt.writing.topicSummary,
        directions: wt.writing.directions,
        openingSentence: wt.writing.openingSentence
      },
      translation: {
        category: wt.translation.category,
        topicSummary: wt.translation.topicSummary,
        sourceCn: wt.translation.sourceCn
      },
      listening: sanitizedListening,
      reading
    }
  }

  return {
    getLobbyOverview(): MockLobbyOverview {
      const pools = loadPaperPools()

      const submittedRows = db
        .prepare<[], MockSessionRow>(
          `SELECT * FROM mock_exam_sessions WHERE status = 'submitted' ORDER BY finished_at DESC`
        )
        .all()

      const statsByPaperKey = new Map<
        string,
        { completedCount: number; bestTotalScore: number | null }
      >()
      const rPaperMap = new Map(pools.readingPapers.map((r) => [r.id, r]))

      let bestTotalScore: number | null = null
      for (const s of submittedRows) {
        if (s.total_score !== null && (bestTotalScore === null || s.total_score > bestTotalScore)) {
          bestTotalScore = s.total_score
        }
        // 仅官方整卷计入官方卷卡片战绩，避免智能拼装卷污染同阅读卷的官方战绩
        if (s.source_type !== 'official') continue
        const rp = rPaperMap.get(s.reading_paper_id)
        if (!rp) continue
        const key = `${rp.level}-${rp.year}-${rp.month}-${rp.setNo}`
        const cur = statsByPaperKey.get(key) ?? { completedCount: 0, bestTotalScore: null }
        cur.completedCount += 1
        if (s.total_score !== null && (cur.bestTotalScore === null || s.total_score > cur.bestTotalScore)) {
          cur.bestTotalScore = s.total_score
        }
        statsByPaperKey.set(key, cur)
      }

      const papers = buildOfficialMockPapers({ ...pools, statsByPaperKey })

      const incompleteRow = db
        .prepare<[], MockSessionRow>(
          `SELECT * FROM mock_exam_sessions WHERE status = 'in_progress' ORDER BY started_at DESC LIMIT 1`
        )
        .get()

      // 直接切片复用已按 finished_at DESC 查出的 submittedRows，避免重复查库
      const recentSessions: MockSessionSummaryItem[] = submittedRows.slice(0, 15).map((s) => ({
        id: s.id,
        level: toLevel(s.level),
        mode: toMode(s.mode),
        sourceType: toSourceType(s.source_type),
        title: s.title,
        status: toStatus(s.status),
        listeningScore: s.listening_score,
        readingScore: s.reading_score,
        writingScore: s.writing_score,
        translationScore: s.translation_score,
        totalScore: s.total_score,
        startedAt: s.started_at,
        finishedAt: s.finished_at
      }))

      return {
        papers,
        incompleteSession: incompleteRow
          ? {
              sessionId: incompleteRow.id,
              level: toLevel(incompleteRow.level),
              mode: toMode(incompleteRow.mode),
              sourceType: toSourceType(incompleteRow.source_type),
              title: incompleteRow.title,
              currentStage: toStage(incompleteRow.current_stage),
              startedAt: incompleteRow.started_at
            }
          : null,
        recentSessions,
        bestTotalScore
      }
    },

    startSession(input: MockStartInput): MockExamPayload {
      if (input.resumeSessionId) {
        const existing = getSessionOrThrow(input.resumeSessionId)
        if (existing.status !== 'in_progress') {
          ipcFail('CONFLICT', '该模考会话已结束，无法恢复')
        }
        let shared = false
        if (existing.source_type === 'official') {
          const lpRow = db
            .prepare<[number], { set_no: number }>(`SELECT set_no FROM papers WHERE id = ?`)
            .get(existing.listening_paper_id)
          const rpRow = db
            .prepare<[number], { set_no: number }>(`SELECT set_no FROM reading_papers WHERE id = ?`)
            .get(existing.reading_paper_id)
          shared = Boolean(lpRow && rpRow && lpRow.set_no !== rpRow.set_no)
        }
        return buildPayloadFromSession(existing, shared)
      }

      const pools = loadPaperPools()
      let listeningPaperId: number
      let readingPaperId: number
      let wtSetKey: string
      let title: string
      let sharedListeningAudio = false

      if (input.sourceType === 'official') {
        const cards = buildOfficialMockPapers(pools)
        const matched = cards.find(
          (c) =>
            c.level === input.level &&
            (input.year === undefined || c.year === input.year) &&
            (input.month === undefined || c.month === input.month) &&
            (input.setNo === undefined || c.setNo === input.setNo)
        )
        if (!matched) {
          ipcFail('NOT_FOUND', '未找到匹配的全真整卷模考套卷')
        }
        listeningPaperId = matched.listeningPaperId
        readingPaperId = matched.readingPaperId
        wtSetKey = matched.wtSetKey
        title = matched.title
        sharedListeningAudio = matched.sharedListeningAudio
      } else {
        const attemptedListeningIds = new Set(
          (
            db.prepare(`SELECT DISTINCT paper_id FROM attempts WHERE status = 'submitted'`).all() as {
              paper_id: number
            }[]
          ).map((r) => r.paper_id)
        )
        const attemptedReadingIds = new Set(
          (
            db.prepare(`SELECT DISTINCT paper_id FROM reading_attempts`).all() as {
              paper_id: number
            }[]
          ).map((r) => r.paper_id)
        )
        const attemptedWtKeys = new Set(
          (
            db.prepare(`SELECT DISTINCT set_key FROM writing_translation_submissions`).all() as {
              set_key: string
            }[]
          ).map((r) => r.set_key)
        )
        const composed = composeSmartMockPaper({
          level: input.level,
          ...pools,
          attemptedListeningIds,
          attemptedReadingIds,
          attemptedWtKeys
        })
        if (!composed) {
          ipcFail('NOT_FOUND', `当前 ${input.level} 题库不足，无法智能组卷`)
        }
        listeningPaperId = composed.listeningPaperId
        readingPaperId = composed.readingPaperId
        wtSetKey = composed.wtSetKey
        title = composed.title
      }

      const sessionId = randomUUID()
      const nowIso = nowFn().toISOString()
      const initDraft = emptyDraft()

      // 若此前有未完成的旧模考且用户主动开启新模考，在单事务中将其标记为 abandoned 并创建新会话
      db.transaction(() => {
        db.prepare(
          `UPDATE mock_exam_sessions SET status = 'abandoned', draft_json = NULL WHERE status = 'in_progress'`
        ).run()

        db.prepare(
          `INSERT INTO mock_exam_sessions (
             id, level, mode, source_type, title, status, current_stage,
             listening_paper_id, reading_paper_id, wt_set_key, draft_json, started_at
           )
           VALUES (?, ?, ?, ?, ?, 'in_progress', 'writing', ?, ?, ?, ?, ?)`
        ).run(
          sessionId,
          input.level,
          input.mode,
          input.sourceType,
          title,
          listeningPaperId,
          readingPaperId,
          wtSetKey,
          JSON.stringify(initDraft),
          nowIso
        )
      })()

      const created = getSessionOrThrow(sessionId)
      return buildPayloadFromSession(created, sharedListeningAudio)
    },

    saveCheckpoint(sessionId: string, draft: MockDraftPayload): void {
      const row = getSessionOrThrow(sessionId)
      if (row.status !== 'in_progress') return
      db.prepare(
        `UPDATE mock_exam_sessions
            SET current_stage = ?, draft_json = ?
          WHERE id = ? AND status = 'in_progress'`
      ).run(draft.currentStage, JSON.stringify(draft), sessionId)
    },

    submitSession(input: MockSubmitInput): MockScoreReportData {
      const session = getSessionOrThrow(input.sessionId)
      if (session.status === 'submitted') {
        return this.getResult(session.id)
      }
      if (session.status === 'abandoned') {
        ipcFail('CONFLICT', '该模考会话已放弃，无法交卷')
      }

      const finishedAt = nowFn()
      const finishedIso = finishedAt.toISOString()
      const draft = input.draft
      const writingDurMs = clampInt(draft.stageElapsedMs?.writing ?? 0, 0, 86_400_000, 0)
      const listenDurMs = clampInt(draft.stageElapsedMs?.listening ?? 0, 0, 86_400_000, 0)
      const readDurMs = clampInt(draft.stageElapsedMs?.reading_translation ?? 0, 0, 86_400_000, 0)
      const totalDurationMs = clampInt(writingDurMs + listenDurMs + readDurMs, 0, 259_200_000, 0)

      const listenQuestions = db
        .prepare<
          [number],
          { id: number; q_no: number; section: string; answer_label: string }
        >(`SELECT id, q_no, section, answer_label FROM questions WHERE paper_id = ? ORDER BY q_no`)
        .all(session.listening_paper_id)

      const readQuestions = db
        .prepare<
          [number],
          { id: number; q_no: number; section_code: string; answer_label: string }
        >(
          `SELECT rq.id, rq.q_no, rp.section_code, rq.answer_label
             FROM reading_questions rq
             JOIN reading_passages rp ON rp.id = rq.passage_id
            WHERE rq.paper_id = ?
            ORDER BY rq.q_no`
        )
        .all(session.reading_paper_id)

      const listenSubmitAnswers = listenQuestions.map((q) => {
        const raw = draft.listeningAnswers[q.id] ?? null
        const upper = raw ? raw.trim().toUpperCase() : null
        const normalized =
          upper === 'A' || upper === 'B' || upper === 'C' || upper === 'D'
            ? (upper as OptionLabel)
            : null
        return {
          questionId: q.id,
          selectedLabel: normalized,
          timeSpentMs: 0,
          flagged: Boolean(draft.flaggedQuestions[`L-${q.id}`])
        }
      })

      const listenScored = scoreAttempt({
        questions: listenQuestions.map((q) => ({
          id: q.id,
          qNo: q.q_no,
          section: toSection(q.section),
          answerLabel: q.answer_label
        })),
        answers: listenSubmitAnswers
      })

      const readGraded = readQuestions.map((q) => {
        const selRaw = draft.readingAnswers[q.id] ?? null
        const selectedLabel = selRaw ? selRaw.trim().toUpperCase() : null
        const ans = q.answer_label.trim().toUpperCase()
        const sectionCode =
          q.section_code === 'A' ||
          q.section_code === 'B' ||
          q.section_code === 'C1' ||
          q.section_code === 'C2'
            ? q.section_code
            : sectionCodeFromQNo(q.q_no)
        return {
          questionId: q.id,
          sectionCode,
          selectedLabel,
          isCorrect: selectedLabel !== null && selectedLabel === ans
        }
      })

      const readScored = calculateReadingScore(
        readGraded.map((g) => ({ sectionCode: g.sectionCode, isCorrect: g.isCorrect }))
      )

      const tx = db.transaction(() => {
        // 1. 写入听力 attempts + attempt_answers + wrong_book
        const lAttemptInfo = db
          .prepare(
            `INSERT INTO attempts (paper_id, mode, status, started_at, finished_at, duration_ms, total_count, correct_count, scaled_score)
             VALUES (?, 'mock', 'submitted', ?, ?, ?, ?, ?, ?)`
          )
          .run(
            session.listening_paper_id,
            session.started_at,
            finishedIso,
            listenDurMs,
            listenScored.totalCount,
            listenScored.correctCount,
            listenScored.scaledScore
          )
        const listeningAttemptId = Number(lAttemptInfo.lastInsertRowid)

        const insertListenAns = db.prepare(
          `INSERT INTO attempt_answers (attempt_id, question_id, selected_label, is_correct, time_spent_ms, flagged)
           VALUES (?, ?, ?, ?, 0, ?)`
        )
        const ansMap = new Map(listenSubmitAnswers.map((a) => [a.questionId, a]))
        for (const item of listenScored.items) {
          const submitted = ansMap.get(item.questionId)
          insertListenAns.run(
            listeningAttemptId,
            item.questionId,
            item.selectedLabel,
            item.isCorrect ? 1 : 0,
            submitted?.flagged ? 1 : 0
          )
          if (!item.isCorrect && item.selectedLabel !== null) {
            wrongBook.upsert(item.questionId, finishedIso)
          }
        }

        // 2. 写入阅读 reading_attempts + reading_attempt_answers
        const rAttemptInfo = db
          .prepare(
            `INSERT INTO reading_attempts (paper_id, scope, mode, duration_ms, total_count, correct_count, scaled_score, started_at, finished_at)
             VALUES (?, 'full', 'mock', ?, ?, ?, ?, ?, ?)`
          )
          .run(
            session.reading_paper_id,
            readDurMs,
            readScored.totalCount,
            readScored.correctCount,
            readScored.scaledScore,
            session.started_at,
            finishedIso
          )
        const readingAttemptId = Number(rAttemptInfo.lastInsertRowid)

        const insertReadAns = db.prepare(
          `INSERT INTO reading_attempt_answers (attempt_id, question_id, selected_label, is_correct)
           VALUES (?, ?, ?, ?)`
        )
        for (const g of readGraded) {
          insertReadAns.run(readingAttemptId, g.questionId, g.selectedLabel, g.isCorrect ? 1 : 0)
          if (!g.isCorrect && g.selectedLabel !== null) {
            wrongBook.upsertReading(g.questionId, g.selectedLabel, finishedIso, 'mock')
          }
        }

        // 3. 仅在写作/翻译草稿非空时写入 writing_translation_submissions，与复盘/统计过滤口径一致
        const insertWt = db.prepare(
          `INSERT INTO writing_translation_submissions
             (set_key, task_type, content, word_count, duration_ms, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        const wText = draft.writingText ?? ''
        const tText = draft.translationText ?? ''
        let writingSubmissionId: number | null = null
        if (wText.trim()) {
          const wSubInfo = insertWt.run(
            session.wt_set_key,
            'writing',
            wText,
            countWords(wText),
            writingDurMs,
            finishedIso,
            finishedIso
          )
          writingSubmissionId = Number(wSubInfo.lastInsertRowid)
        }

        let translationSubmissionId: number | null = null
        if (tText.trim()) {
          const tSubInfo = insertWt.run(
            session.wt_set_key,
            'translation',
            tText,
            countWords(tText),
            0,
            finishedIso,
            finishedIso
          )
          translationSubmissionId = Number(tSubInfo.lastInsertRowid)
        }

        // 4. 写入统一行为日志 activity_log (kind = 'mock_exam')
        db.prepare(
          `INSERT INTO activity_log (kind, paper_id, started_at, duration_ms)
           VALUES ('mock_exam', ?, ?, ?)`
        ).run(session.listening_paper_id, session.started_at, totalDurationMs)

        // 5. 更新 mock_exam_sessions 并释放 draft_json
        db.prepare(
          `UPDATE mock_exam_sessions
              SET status = 'submitted',
                  current_stage = 'done',
                  draft_json = NULL,
                  listening_attempt_id = ?,
                  reading_attempt_id = ?,
                  writing_submission_id = ?,
                  translation_submission_id = ?,
                  listening_score = ?,
                  reading_score = ?,
                  finished_at = ?,
                  total_duration_ms = ?
            WHERE id = ?`
        ).run(
          listeningAttemptId,
          readingAttemptId,
          writingSubmissionId,
          translationSubmissionId,
          listenScored.scaledScore,
          readScored.scaledScore,
          finishedIso,
          totalDurationMs,
          session.id
        )
      })

      tx()
      return this.getResult(session.id)
    },

    getResult(sessionId: string): MockScoreReportData {
      const s = getSessionOrThrow(sessionId)
      if (s.status !== 'submitted') {
        ipcFail('CONFLICT', '该模考会话尚未交卷')
      }

      const lAttempt = s.listening_attempt_id
        ? (db
            .prepare<[number], { correct_count: number; total_count: number }>(
              `SELECT correct_count, total_count FROM attempts WHERE id = ?`
            )
            .get(s.listening_attempt_id) ?? { correct_count: 0, total_count: 25 })
        : { correct_count: 0, total_count: 25 }

      const rAttempt = s.reading_attempt_id
        ? (db
            .prepare<[number], { correct_count: number; total_count: number }>(
              `SELECT correct_count, total_count FROM reading_attempts WHERE id = ?`
            )
            .get(s.reading_attempt_id) ?? { correct_count: 0, total_count: 30 })
        : { correct_count: 0, total_count: 30 }

      const wSub = s.writing_submission_id
        ? db
            .prepare<[number], { content: string; word_count: number; ai_feedback: string | null }>(
              `SELECT content, word_count, ai_feedback FROM writing_translation_submissions WHERE id = ?`
            )
            .get(s.writing_submission_id)
        : undefined

      const tSub = s.translation_submission_id
        ? db
            .prepare<[number], { content: string; word_count: number; ai_feedback: string | null }>(
              `SELECT content, word_count, ai_feedback FROM writing_translation_submissions WHERE id = ?`
            )
            .get(s.translation_submission_id)
        : undefined

      const wt = wtProviders.getSet(s.wt_set_key)

      return {
        sessionId: s.id,
        level: toLevel(s.level),
        mode: toMode(s.mode),
        sourceType: toSourceType(s.source_type),
        title: s.title,
        wtSetKey: s.wt_set_key,
        listeningPaperId: s.listening_paper_id,
        readingPaperId: s.reading_paper_id,
        startedAt: s.started_at,
        finishedAt: s.finished_at ?? s.started_at,
        totalDurationMs: s.total_duration_ms ?? 0,
        listeningScore: s.listening_score ?? 0,
        readingScore: s.reading_score ?? 0,
        writingScore: s.writing_score,
        translationScore: s.translation_score,
        totalScore: s.total_score,
        listeningAttemptId: s.listening_attempt_id,
        readingAttemptId: s.reading_attempt_id,
        writingSubmissionId: s.writing_submission_id,
        translationSubmissionId: s.translation_submission_id,
        listeningCorrect: lAttempt.correct_count,
        listeningTotal: lAttempt.total_count,
        readingCorrect: rAttempt.correct_count,
        readingTotal: rAttempt.total_count,
        writingContent: wSub?.content ?? '',
        writingWordCount: wSub?.word_count ?? 0,
        writingFeedback: wSub?.ai_feedback ?? null,
        writingReference: {
          directions: wt?.writing.directions ?? '',
          openingSentence: wt?.writing.openingSentence ?? '',
          essay: wt?.writing.essay ?? '',
          essayCn: wt?.writing.essayCn ?? ''
        },
        translationContent: tSub?.content ?? '',
        translationWordCount: tSub?.word_count ?? 0,
        translationFeedback: tSub?.ai_feedback ?? null,
        translationReference: {
          sourceCn: wt?.translation.sourceCn ?? '',
          transEn: wt?.translation.transEn ?? ''
        }
      }
    },

    setSelfScore(input: MockSetSelfScoreInput): MockScoreReportData {
      const s = getSessionOrThrow(input.sessionId)
      if (s.status !== 'submitted') {
        ipcFail('CONFLICT', '尚未交卷的模考不能评分')
      }

      const nextW =
        input.writingScore !== undefined
          ? input.writingScore === null
            ? null
            : round1(clampFinite(input.writingScore, 0, 106.5, s.writing_score ?? 0))
          : s.writing_score
      const nextT =
        input.translationScore !== undefined
          ? input.translationScore === null
            ? null
            : round1(clampFinite(input.translationScore, 0, 106.5, s.translation_score ?? 0))
          : s.translation_score

      const nextTotal = recomputeTotal(s.listening_score, s.reading_score, nextW, nextT)

      db.prepare(
        `UPDATE mock_exam_sessions
            SET writing_score = ?, translation_score = ?, total_score = ?
          WHERE id = ?`
      ).run(nextW, nextT, nextTotal, s.id)

      return this.getResult(s.id)
    },

    saveSubjectiveAiResult(params: {
      sessionId: string
      taskType: 'writing' | 'translation'
      feedback: string
      score: number | null
      model: string
    }): void {
      const s = getSessionOrThrow(params.sessionId)
      const nowIso = nowFn().toISOString()
      const subId =
        params.taskType === 'writing' ? s.writing_submission_id : s.translation_submission_id

      const validScore =
        params.score !== null && Number.isFinite(params.score)
          ? round1(clampFinite(params.score, 0, 106.5, 0))
          : null

      const tx = db.transaction(() => {
        if (subId) {
          db.prepare(
            `UPDATE writing_translation_submissions
                SET ai_feedback = ?, ai_score = COALESCE(?, ai_score), ai_model = ?, updated_at = ?
              WHERE id = ?`
          ).run(params.feedback, validScore, params.model, nowIso, subId)
        }
        // 当 AI 未解析出有效分数（null/NaN）时保留原分（含用户离线自评分），绝不清空总分
        const nextW =
          params.taskType === 'writing' ? (validScore ?? s.writing_score) : s.writing_score
        const nextT =
          params.taskType === 'translation'
            ? (validScore ?? s.translation_score)
            : s.translation_score
        const nextTotal = recomputeTotal(s.listening_score, s.reading_score, nextW, nextT)

        db.prepare(
          `UPDATE mock_exam_sessions
              SET writing_score = ?, translation_score = ?, total_score = ?
            WHERE id = ?`
        ).run(nextW, nextT, nextTotal, s.id)
      })
      tx()
    },

    abandonSession(sessionId: string): void {
      db.prepare(
        `UPDATE mock_exam_sessions
            SET status = 'abandoned', draft_json = NULL
          WHERE id = ? AND status = 'in_progress'`
      ).run(sessionId)
    }
  }
}

let singleton: MockExamRepository | null = null
let cachedDb: Database.Database | null = null

function repo(): MockExamRepository {
  const currentDb = getDb()
  if (!singleton || cachedDb !== currentDb) {
    singleton = createMockExamRepository(currentDb)
    cachedDb = currentDb
  }
  return singleton
}

export const mockExamRepo: MockExamRepository = {
  getLobbyOverview: () => repo().getLobbyOverview(),
  startSession: (input) => repo().startSession(input),
  saveCheckpoint: (sessionId, draft) => repo().saveCheckpoint(sessionId, draft),
  submitSession: (input) => repo().submitSession(input),
  getResult: (sessionId) => repo().getResult(sessionId),
  setSelfScore: (input) => repo().setSelfScore(input),
  saveSubjectiveAiResult: (params) => repo().saveSubjectiveAiResult(params),
  abandonSession: (sessionId) => repo().abandonSession(sessionId)
}
