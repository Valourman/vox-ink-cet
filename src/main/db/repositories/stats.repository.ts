import type Database from 'better-sqlite3'
import { getDb } from '../index'
import { addLocalDays, formatLocalDate } from '../../../shared/date'
import { getWordbooksDataset } from '../../services/vocab/wordbook.service'
import { round1Nullable as round1 } from '../../utils/numbers'
import { tableExists, toQuestionType, toSection } from './common'
import type {
  AttemptMode,
  BuiltinWordbookId,
  DailyActivityPoint,
  ListeningExtraStats,
  MockExamStatsSummary,
  OverallStatsSummary,
  RadarDimensionItem,
  ReadingPassageType,
  ReadingSectionCode,
  ReadingStatsSummary,
  StatsOverview,
  StatsRange,
  SubjectBreakdownItem,
  VocabBookProgressStat,
  VocabStatsSummary,
  WordbookLevel,
  WtStatsSummary
} from '../../../shared/types/domain'

/**
 * 全科学习统计仓储。全部为派生只读查询，零数据库迁移。
 *
 * 关键口径说明：
 * 1. 向后兼容：顶层 totalAttempts / totalStudyMs / accuracyTrend / sectionAccuracy / typeAccuracy / wrongByTag
 *    保持既有听力口径（供首页 PaperLibraryPage 与既有逻辑零破坏复用）；
 *    streakDays 升级为跨全科、全历史真实连续学习天数（不随 range 截断），与 overall.streakDays 保持一致。
 * 2. 防重时长口径：全真模考交卷会同步落库 attempts / reading_attempts / writing_translation_submissions /
 *    activity_log(kind='mock_exam') / mock_exam_sessions。因此 overall.totalStudyMs 与按日时长仅汇总
 *    listening(attempts) + reading(reading_attempts) + wt(writing_translation_submissions) +
 *    vocab(activity_log WHERE kind='vocab')，绝不重复叠加 mock_exam_sessions 或 activity_log(reading/mock_exam)。
 */
export interface StatsRepository {
  overview(range: StatsRange, mode?: AttemptMode): StatsOverview
}

const DAY_MS = 86_400_000

const DEFAULT_BOOK_META: Record<
  BuiltinWordbookId,
  { title: string; level: 'CET4' | 'CET6' | 'ALL'; totalWords: number }
> = {
  cet4_core: { title: 'CET-4 核心词', level: 'CET4', totalWords: 0 },
  cet6_core: { title: 'CET-6 核心词', level: 'CET6', totalWords: 0 },
  cet_phrases: { title: '四六级高频短语', level: 'ALL', totalWords: 0 }
}

function rangeStart(range: StatsRange, now: Date): string {
  const days = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : 0
  // 'all'：任何 ISO8601 UTC 时间串都 >= ''，等价于不加时间下限
  if (days === 0) return ''
  return new Date(now.getTime() - days * DAY_MS).toISOString()
}

function dateStr(d: Date): string {
  return formatLocalDate(d)
}

function roundInt(val: number | null): number | null {
  if (val === null || !Number.isFinite(val)) return null
  return Math.round(val)
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

function toReadingSection(raw: string): ReadingSectionCode {
  return raw === 'A' || raw === 'B' || raw === 'C1' || raw === 'C2' ? raw : 'C1'
}

function toReadingPassageType(raw: string): ReadingPassageType {
  if (raw === 'banked_cloze' || raw === 'matching') return raw
  return 'careful'
}

function toWordbookLevel(raw: string): WordbookLevel {
  if (raw === 'CET4' || raw === 'CET6' || raw === 'ALL' || raw === 'CUSTOM') return raw
  return 'CUSTOM'
}

function accuracy(correct: number, total: number): number {
  return total > 0 ? correct / total : 0
}

interface TotalsRow {
  total_attempts: number
  total_study_ms: number
  avg_score: number | null
  best_score: number | null
  total_questions: number
  correct_questions: number
}
interface DateRow {
  d: string
}
interface DailyCountRow {
  d: string
  cnt: number
}
interface DailyDurationRow {
  d: string
  study_ms: number
}
interface ExtraActivityDailyRow {
  d: string
  cnt: number
  study_ms: number
}
interface TrendRow {
  d: string
  cnt: number
  correct: number
}
interface GroupRow {
  key: string
  total: number
  correct: number
}
interface TagRow {
  tag: string
  count: number
}
interface WrongSummaryRow {
  total: number
  mastered: number
}
interface DrillSummaryRow {
  sessions: number
  total: number
  correct: number
}
interface DictationSummaryRow {
  cnt: number
  passed: number
}
interface WtStatsRow {
  total_submissions: number
  writing_count: number
  translation_count: number
  graded_writing_count: number
  graded_translation_count: number
  avg_writing_score: number | null
  avg_translation_score: number | null
  best_writing_score: number | null
  best_translation_score: number | null
  avg_writing_words: number | null
  avg_translation_words: number | null
  distinct_sets: number
  total_study_ms: number
}
interface WtTrendRow {
  d: string
  task_type: string
  score: number
  word_count: number
  set_key: string
}
interface WtDailyRow {
  d: string
  cnt: number
  study_ms: number
}
interface ReadingTotalsRow {
  total_attempts: number
  avg_score: number | null
  avg_full_score: number | null
  best_score: number | null
  total_study_ms: number
  total_questions: number
  correct_questions: number
  practiced_papers: number
}
interface CountRow {
  cnt: number
}
interface ReadingSecRow {
  section_code: string
  total: number
  correct: number
}
interface ReadingPassageTypeRow {
  passage_type: string
  total: number
  correct: number
}
interface ReadingDailyRow {
  d: string
  cnt: number
  correct: number
  study_ms: number
  avg_full_score: number | null
  avg_any_score: number | null
}
interface MockStatsRow {
  total_sessions: number
  graded_sessions: number
  pass_count: number
  best_total: number | null
  avg_total: number | null
  avg_listening: number | null
  avg_reading: number | null
  avg_writing: number | null
  avg_translation: number | null
  graded_writing_sessions: number
  graded_translation_sessions: number
  total_study_ms: number
}
interface MockTrendRow {
  id: string
  d: string
  title: string
  level: string
  total_score: number | null
  listening_score: number | null
  reading_score: number | null
  writing_score: number | null
  translation_score: number | null
  duration_ms: number
}
interface PersonalVocabRow {
  total: number
  mastered: number
  due: number
  added_in_range: number
}
interface WordbookGroupRow {
  book_id: string
  learned: number
  mastered: number
  familiar: number
  due: number
}
interface VocabDailyRow {
  d: string
  reviews: number
  study_ms: number
}

/** 可注入时钟，便于单测把「今天」固定下来，保证 streak / range 边界可预测 */
export function createStatsRepository(
  db: Database.Database,
  now: () => Date = () => new Date()
): StatsRepository {
  // ---- 听力核心 ----
  const totalsStmt = db.prepare(
    `SELECT COUNT(*) AS total_attempts,
            COALESCE(SUM(a.duration_ms), 0) AS total_study_ms,
            AVG(a.scaled_score) AS avg_score,
            MAX(a.scaled_score) AS best_score,
            COALESCE(SUM(a.total_count), 0) AS total_questions,
            COALESCE(SUM(a.correct_count), 0) AS correct_questions
       FROM attempts a
      WHERE a.status = 'submitted' AND a.started_at >= ? AND (? IS NULL OR a.mode = ?)`
  )
  const listeningDailyDurationStmt = db.prepare(
    `SELECT date(a.started_at, 'localtime') AS d,
            COALESCE(SUM(a.duration_ms), 0) AS study_ms
       FROM attempts a
      WHERE a.status = 'submitted' AND a.started_at >= ? AND (? IS NULL OR a.mode = ?)
      GROUP BY d
      ORDER BY d ASC`
  )
  const trendStmt = db.prepare(
    `SELECT date(a.started_at, 'localtime') AS d,
            COUNT(aa.id) AS cnt,
            COALESCE(SUM(CASE WHEN aa.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct
       FROM attempts a
       LEFT JOIN attempt_answers aa ON aa.attempt_id = a.id
      WHERE a.status = 'submitted' AND a.started_at >= ? AND (? IS NULL OR a.mode = ?)
      GROUP BY d
      ORDER BY d ASC`
  )
  const sectionStmt = db.prepare(
    `SELECT q.section AS key,
            COUNT(aa.id) AS total,
            COALESCE(SUM(CASE WHEN aa.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct
       FROM attempts a
       JOIN attempt_answers aa ON aa.attempt_id = a.id
       JOIN questions q ON q.id = aa.question_id
      WHERE a.status = 'submitted' AND a.started_at >= ? AND (? IS NULL OR a.mode = ?)
      GROUP BY q.section
      ORDER BY q.section ASC`
  )
  const typeStmt = db.prepare(
    `SELECT q.type AS key,
            COUNT(aa.id) AS total,
            COALESCE(SUM(CASE WHEN aa.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct
       FROM attempts a
       JOIN attempt_answers aa ON aa.attempt_id = a.id
       JOIN questions q ON q.id = aa.question_id
      WHERE a.status = 'submitted' AND a.started_at >= ? AND (? IS NULL OR a.mode = ?)
      GROUP BY q.type
      ORDER BY q.type ASC`
  )
  const tagStmt = db.prepare(
    `SELECT j.value AS tag, COUNT(*) AS count
       FROM wrong_book w
       CROSS JOIN json_each(CASE WHEN json_valid(w.tags) THEN w.tags ELSE '[]' END) j
      WHERE typeof(j.value) = 'text' AND j.value <> ''
      GROUP BY j.value
      ORDER BY count DESC, j.value ASC`
  )
  const wrongSummaryStmt = db.prepare(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN mastered = 2 THEN 1 ELSE 0 END), 0) AS mastered
       FROM wrong_book`
  )
  const drillSummaryStmt = db.prepare(
    `SELECT COUNT(*) AS sessions,
            COALESCE(SUM(total_count), 0) AS total,
            COALESCE(SUM(correct_count), 0) AS correct
       FROM drill_sessions
      WHERE finished_at IS NOT NULL AND started_at >= ?`
  )
  const dictationSummaryStmt = db.prepare(
    `SELECT COUNT(*) AS cnt,
            COALESCE(SUM(CASE WHEN passed = 1 THEN 1 ELSE 0 END), 0) AS passed
       FROM dictation_results
      WHERE created_at >= ?`
  )

  const drillDailyStmt = db.prepare(
    `SELECT date(started_at, 'localtime') AS d,
            COALESCE(SUM(total_count), 0) AS cnt
       FROM drill_sessions
      WHERE finished_at IS NOT NULL AND started_at >= ?
      GROUP BY d
      ORDER BY d ASC`
  )
  const dictationDailyStmt = db.prepare(
    `SELECT date(created_at, 'localtime') AS d,
            COUNT(*) AS cnt
       FROM dictation_results
      WHERE created_at >= ?
      GROUP BY d
      ORDER BY d ASC`
  )
  const extraActivityDailyStmt = db.prepare(
    `SELECT date(started_at, 'localtime') AS d,
            COUNT(*) AS cnt,
            COALESCE(SUM(duration_ms), 0) AS study_ms
       FROM activity_log
      WHERE kind IN ('dictation', 'drill', 'wrongbook_review') AND started_at >= ?
      GROUP BY d
      ORDER BY d ASC`
  )
  const wordbookDailyDatesStmt = db.prepare(
    `SELECT date(last_reviewed_at, 'localtime') AS d
       FROM wordbook_progress
      WHERE last_reviewed_at IS NOT NULL AND last_reviewed_at >= ?
      GROUP BY d
      ORDER BY d ASC`
  )

  // ---- 跨全科全历史连续学习天数（不随 range 截断，按本机本地自然日统计） ----
  const allSubjectDatesStmt = db.prepare(
    `SELECT d FROM (
       SELECT date(started_at, 'localtime') AS d FROM attempts WHERE status = 'submitted'
       UNION
       SELECT date(started_at, 'localtime') AS d FROM reading_attempts
       UNION
       SELECT date(created_at, 'localtime') AS d FROM writing_translation_submissions
       UNION
       SELECT date(started_at, 'localtime') AS d FROM mock_exam_sessions WHERE status = 'submitted'
       UNION
       SELECT date(last_reviewed_at, 'localtime') AS d FROM wordbook_progress WHERE last_reviewed_at IS NOT NULL
       UNION
       SELECT date(started_at, 'localtime') AS d FROM activity_log WHERE kind IN ('vocab', 'dictation', 'drill', 'wrongbook_review')
       UNION
       SELECT date(started_at, 'localtime') AS d FROM drill_sessions WHERE finished_at IS NOT NULL
       UNION
       SELECT date(created_at, 'localtime') AS d FROM dictation_results
     )
     WHERE d IS NOT NULL
     ORDER BY d DESC`
  )

  // ---- 写作与翻译（严格按 created_at 聚合，避免重跑 AI 批改把历史练习时长瞬移到今天） ----
  const wtStmt = db.prepare(
    `SELECT COUNT(*) AS total_submissions,
            COALESCE(SUM(CASE WHEN task_type = 'writing' THEN 1 ELSE 0 END), 0) AS writing_count,
            COALESCE(SUM(CASE WHEN task_type = 'translation' THEN 1 ELSE 0 END), 0) AS translation_count,
            COALESCE(SUM(CASE WHEN task_type = 'writing' AND ai_score IS NOT NULL THEN 1 ELSE 0 END), 0) AS graded_writing_count,
            COALESCE(SUM(CASE WHEN task_type = 'translation' AND ai_score IS NOT NULL THEN 1 ELSE 0 END), 0) AS graded_translation_count,
            AVG(CASE WHEN task_type = 'writing' AND ai_score IS NOT NULL THEN ai_score END) AS avg_writing_score,
            AVG(CASE WHEN task_type = 'translation' AND ai_score IS NOT NULL THEN ai_score END) AS avg_translation_score,
            MAX(CASE WHEN task_type = 'writing' AND ai_score IS NOT NULL THEN ai_score END) AS best_writing_score,
            MAX(CASE WHEN task_type = 'translation' AND ai_score IS NOT NULL THEN ai_score END) AS best_translation_score,
            AVG(CASE WHEN task_type = 'writing' AND word_count > 0 THEN word_count END) AS avg_writing_words,
            AVG(CASE WHEN task_type = 'translation' AND word_count > 0 THEN word_count END) AS avg_translation_words,
            COUNT(DISTINCT set_key) AS distinct_sets,
            COALESCE(SUM(duration_ms), 0) AS total_study_ms
       FROM writing_translation_submissions
      WHERE created_at >= ?`
  )
  const wtTrendStmt = db.prepare(
    `SELECT date(created_at, 'localtime') AS d,
            task_type,
            ai_score AS score,
            word_count,
            set_key
       FROM writing_translation_submissions
      WHERE created_at >= ? AND ai_score IS NOT NULL
      ORDER BY created_at ASC, id ASC`
  )
  const wtDailyStmt = db.prepare(
    `SELECT date(created_at, 'localtime') AS d,
            COUNT(*) AS cnt,
            COALESCE(SUM(duration_ms), 0) AS study_ms
       FROM writing_translation_submissions
      WHERE created_at >= ?
      GROUP BY d
      ORDER BY d ASC`
  )

  // ---- 阅读理解 ----
  const readingTotalsStmt = db.prepare(
    `SELECT COUNT(*) AS total_attempts,
            AVG(scaled_score) AS avg_score,
            AVG(CASE WHEN scope = 'full' THEN scaled_score END) AS avg_full_score,
            MAX(scaled_score) AS best_score,
            COALESCE(SUM(duration_ms), 0) AS total_study_ms,
            COALESCE(SUM(total_count), 0) AS total_questions,
            COALESCE(SUM(correct_count), 0) AS correct_questions,
            COUNT(DISTINCT paper_id) AS practiced_papers
       FROM reading_attempts
      WHERE started_at >= ? AND (? IS NULL OR mode = ?)`
  )
  const readingTotalPapersStmt = db.prepare(`SELECT COUNT(*) AS cnt FROM reading_papers`)
  const readingSecStmt = db.prepare(
    `SELECT rp.section_code,
            COUNT(raa.id) AS total,
            COALESCE(SUM(CASE WHEN raa.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct
       FROM reading_attempts ra
       JOIN reading_attempt_answers raa ON raa.attempt_id = ra.id
       JOIN reading_questions rq ON rq.id = raa.question_id
       JOIN reading_passages rp ON rp.id = rq.passage_id
      WHERE ra.started_at >= ? AND (? IS NULL OR ra.mode = ?)
      GROUP BY rp.section_code
      ORDER BY CASE rp.section_code WHEN 'A' THEN 1 WHEN 'B' THEN 2 WHEN 'C1' THEN 3 ELSE 4 END`
  )
  const readingPassageTypeStmt = db.prepare(
    `SELECT rp.passage_type,
            COUNT(raa.id) AS total,
            COALESCE(SUM(CASE WHEN raa.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct
       FROM reading_attempts ra
       JOIN reading_attempt_answers raa ON raa.attempt_id = ra.id
       JOIN reading_questions rq ON rq.id = raa.question_id
       JOIN reading_passages rp ON rp.id = rq.passage_id
      WHERE ra.started_at >= ? AND (? IS NULL OR ra.mode = ?)
      GROUP BY rp.passage_type
      ORDER BY CASE rp.passage_type WHEN 'banked_cloze' THEN 1 WHEN 'matching' THEN 2 ELSE 3 END`
  )
  const readingDailyStmt = db.prepare(
    `SELECT date(started_at, 'localtime') AS d,
            COALESCE(SUM(total_count), 0) AS cnt,
            COALESCE(SUM(correct_count), 0) AS correct,
            COALESCE(SUM(duration_ms), 0) AS study_ms,
            AVG(CASE WHEN scope = 'full' THEN scaled_score END) AS avg_full_score,
            AVG(scaled_score) AS avg_any_score
       FROM reading_attempts
      WHERE started_at >= ? AND (? IS NULL OR mode = ?)
      GROUP BY d
      ORDER BY d ASC`
  )

  // ---- 710 分全真整卷模考 ----
  const mockStatsStmt = db.prepare(
    `SELECT COUNT(*) AS total_sessions,
            COALESCE(SUM(CASE WHEN total_score IS NOT NULL THEN 1 ELSE 0 END), 0) AS graded_sessions,
            COALESCE(SUM(CASE WHEN total_score IS NOT NULL AND total_score >= 425 THEN 1 ELSE 0 END), 0) AS pass_count,
            MAX(total_score) AS best_total,
            AVG(total_score) AS avg_total,
            AVG(listening_score) AS avg_listening,
            AVG(reading_score) AS avg_reading,
            AVG(writing_score) AS avg_writing,
            AVG(translation_score) AS avg_translation,
            COALESCE(SUM(CASE WHEN writing_score IS NOT NULL THEN 1 ELSE 0 END), 0) AS graded_writing_sessions,
            COALESCE(SUM(CASE WHEN translation_score IS NOT NULL THEN 1 ELSE 0 END), 0) AS graded_translation_sessions,
            COALESCE(SUM(COALESCE(total_duration_ms, 0)), 0) AS total_study_ms
       FROM mock_exam_sessions
      WHERE status = 'submitted' AND started_at >= ?`
  )
  const mockTrendStmt = db.prepare(
    `SELECT id,
            date(started_at, 'localtime') AS d,
            title,
            level,
            total_score,
            listening_score,
            reading_score,
            writing_score,
            translation_score,
            COALESCE(total_duration_ms, 0) AS duration_ms
       FROM mock_exam_sessions
      WHERE status = 'submitted' AND started_at >= ?
      ORDER BY started_at ASC`
  )

  // ---- 词汇中心 ----
  const personalVocabStmt = db.prepare(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN srs_reps >= 4 OR srs_interval_days >= 21 THEN 1 ELSE 0 END), 0) AS mastered,
            COALESCE(SUM(CASE WHEN srs_due_at IS NOT NULL AND srs_due_at <= ? THEN 1 ELSE 0 END), 0) AS due,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS added_in_range
       FROM vocab`
  )
  const wordbookGroupStmt = db.prepare(
    `SELECT book_id,
            COUNT(*) AS learned,
            COALESCE(SUM(CASE WHEN status = 'mastered' THEN 1 ELSE 0 END), 0) AS mastered,
            COALESCE(SUM(CASE WHEN status = 'familiar' THEN 1 ELSE 0 END), 0) AS familiar,
            COALESCE(SUM(CASE WHEN status <> 'familiar' AND srs_due_at IS NOT NULL AND srs_due_at <= ? THEN 1 ELSE 0 END), 0) AS due
       FROM wordbook_progress
      GROUP BY book_id`
  )
  const vocabDailyStmt = db.prepare(
    `SELECT date(started_at, 'localtime') AS d,
            COUNT(*) AS reviews,
            COALESCE(SUM(duration_ms), 0) AS study_ms
       FROM activity_log
      WHERE kind = 'vocab' AND started_at >= ?
      GROUP BY d
      ORDER BY d ASC`
  )

  /**
   * 跨全科、全历史连续学习天数（按本机本地自然日计算）：
   * 从今天往前数；今天还没打卡不算断（当天尚未结束），退回昨天起算；遇到缺口立即停止。
   */
  function allSubjectStreakDays(currentNow: Date): number {
    const rows = allSubjectDatesStmt.all() as DateRow[]
    if (rows.length === 0) return 0
    const dates = new Set(rows.map((r) => r.d))

    const today = dateStr(currentNow)
    const startOffset = dates.has(today) ? 0 : 1
    let streak = 0
    for (let i = startOffset; dates.has(addLocalDays(today, -i)); i += 1) {
      streak += 1
    }
    return streak
  }

  function buildVocabBooks(groupRows: WordbookGroupRow[]): VocabBookProgressStat[] {
    const progressByBook = new Map<string, WordbookGroupRow>()
    for (const row of groupRows) {
      progressByBook.set(row.book_id, row)
    }

    let builtinBooks: VocabBookProgressStat[]
    try {
      const dataset = getWordbooksDataset()
      builtinBooks = dataset.books.map((meta) => {
        const prog = progressByBook.get(meta.id)
        const totalWords = dataset.entries[meta.id]?.length ?? meta.totalWords ?? 0
        return {
          bookId: meta.id,
          title: meta.title,
          level: meta.level,
          totalWords,
          learned: prog?.learned ?? 0,
          mastered: prog?.mastered ?? 0,
          familiar: prog?.familiar ?? 0,
          due: prog?.due ?? 0
        }
      })
    } catch {
      // 资源文件缺失或纯内存测试环境安全降级，绝不拖垮统计主流程
      const ids: BuiltinWordbookId[] = ['cet4_core', 'cet6_core', 'cet_phrases']
      builtinBooks = ids.map((bookId) => {
        const meta = DEFAULT_BOOK_META[bookId]
        const prog = progressByBook.get(bookId)
        return {
          bookId,
          title: meta.title,
          level: meta.level,
          totalWords: meta.totalWords,
          learned: prog?.learned ?? 0,
          mastered: prog?.mastered ?? 0,
          familiar: prog?.familiar ?? 0,
          due: prog?.due ?? 0
        }
      })
    }

    if (!tableExists(db, 'custom_wordbooks') || !tableExists(db, 'custom_wordbook_entries')) {
      return builtinBooks
    }

    const customRows = db
      .prepare<[], { id: string; title: string; level: string; total_words: number }>(
        `SELECT cw.id,
                cw.title,
                cw.level,
                COUNT(cwe.id) AS total_words
           FROM custom_wordbooks cw
           LEFT JOIN custom_wordbook_entries cwe ON cwe.book_id = cw.id
          GROUP BY cw.id
          ORDER BY cw.updated_at DESC, cw.created_at DESC`
      )
      .all()

    const customBooks: VocabBookProgressStat[] = customRows.map((row) => {
      const prog = progressByBook.get(row.id)
      return {
        bookId: row.id,
        title: row.title,
        level: toWordbookLevel(row.level),
        totalWords: row.total_words,
        learned: prog?.learned ?? 0,
        mastered: prog?.mastered ?? 0,
        familiar: prog?.familiar ?? 0,
        due: prog?.due ?? 0,
        isCustom: true
      }
    })

    return [...builtinBooks, ...customBooks]
  }

  return {
    overview(range: StatsRange, mode?: AttemptMode): StatsOverview {
      const currentNow = now()
      const nowIso = currentNow.toISOString()
      const start = rangeStart(range, currentNow)
      const modeParam = mode ?? null

      // 1. 听力
      const totals = totalsStmt.get(start, modeParam, modeParam) as TotalsRow
      const listeningDailyDur = listeningDailyDurationStmt.all(
        start,
        modeParam,
        modeParam
      ) as DailyDurationRow[]
      const accuracyTrend = (trendStmt.all(start, modeParam, modeParam) as TrendRow[]).map((r) => ({
        date: r.d,
        accuracy: accuracy(r.correct, r.cnt),
        count: r.cnt
      }))
      const sectionAccuracy = (sectionStmt.all(start, modeParam, modeParam) as GroupRow[]).map(
        (r) => ({
          code: toSection(r.key),
          accuracy: accuracy(r.correct, r.total),
          total: r.total
        })
      )
      const typeAccuracy = (typeStmt.all(start, modeParam, modeParam) as GroupRow[]).map((r) => ({
        type: toQuestionType(r.key),
        accuracy: accuracy(r.correct, r.total),
        total: r.total
      }))
      const wrongByTag = (tagStmt.all() as TagRow[]).map((r) => ({
        tag: r.tag,
        count: r.count
      }))
      const wrongSummary = wrongSummaryStmt.get() as WrongSummaryRow
      const drillSummary = drillSummaryStmt.get(start) as DrillSummaryRow
      const dictationSummary = dictationSummaryStmt.get(start) as DictationSummaryRow

      const listeningExtra: ListeningExtraStats = {
        avgScaledScore: round1(totals.avg_score),
        bestScaledScore: round1(totals.best_score),
        totalQuestions: totals.total_questions,
        correctQuestions: totals.correct_questions,
        overallAccuracy: accuracy(totals.correct_questions, totals.total_questions),
        wrongTotal: wrongSummary.total,
        wrongMastered: wrongSummary.mastered,
        drillSessions: drillSummary.sessions,
        drillAccuracy:
          drillSummary.total > 0 ? accuracy(drillSummary.correct, drillSummary.total) : null,
        dictationCount: dictationSummary.cnt,
        dictationPassRate:
          dictationSummary.cnt > 0 ? accuracy(dictationSummary.passed, dictationSummary.cnt) : null
      }

      // 2. 写作与翻译
      const wtRow = wtStmt.get(start) as WtStatsRow
      const wtTrendRows = wtTrendStmt.all(start) as WtTrendRow[]
      const wtDailyRows = wtDailyStmt.all(start) as WtDailyRow[]
      let wtReviewTotal = 0
      let wtReviewMastered = 0
      if (tableExists(db, 'writing_translation_submissions')) {
        const hasWtReview = tableExists(db, 'wt_review_book')
        const wtReviewSummary = db
          .prepare<[], { total: number; reviewed: number }>(
            hasWtReview
              ? `SELECT COUNT(*) AS total,
                        COALESCE(SUM(CASE WHEN COALESCE(r.status, 0) = 2 THEN 1 ELSE 0 END), 0) AS reviewed
                   FROM writing_translation_submissions s
                   LEFT JOIN wt_review_book r ON r.submission_id = s.id
                  WHERE length(trim(s.content)) > 0`
              : `SELECT COUNT(*) AS total, 0 AS reviewed
                   FROM writing_translation_submissions
                  WHERE length(trim(content)) > 0`
          )
          .get()
        if (wtReviewSummary) {
          wtReviewTotal = wtReviewSummary.total
          wtReviewMastered = wtReviewSummary.reviewed
        }
      }
      const writingTranslation: WtStatsSummary = {
        totalSubmissions: wtRow.total_submissions,
        writingCount: wtRow.writing_count,
        translationCount: wtRow.translation_count,
        avgWritingScore: round1(wtRow.avg_writing_score),
        avgTranslationScore: round1(wtRow.avg_translation_score),
        totalStudyMs: wtRow.total_study_ms,
        gradedWritingCount: wtRow.graded_writing_count,
        gradedTranslationCount: wtRow.graded_translation_count,
        bestWritingScore: round1(wtRow.best_writing_score),
        bestTranslationScore: round1(wtRow.best_translation_score),
        avgWritingWords: roundInt(wtRow.avg_writing_words),
        avgTranslationWords: roundInt(wtRow.avg_translation_words),
        distinctSets: wtRow.distinct_sets,
        reviewTotal: wtReviewTotal,
        reviewMastered: wtReviewMastered,
        scoreTrend: wtTrendRows.map((r) => ({
          date: r.d,
          taskType: r.task_type === 'translation' ? 'translation' : 'writing',
          score: round1(r.score) ?? 0,
          wordCount: r.word_count,
          setKey: r.set_key
        }))
      }

      // 3. 阅读理解
      const readingTotals = readingTotalsStmt.get(start, modeParam, modeParam) as ReadingTotalsRow
      const readingTotalPapers = (readingTotalPapersStmt.get() as CountRow).cnt
      const readingSecRows = readingSecStmt.all(start, modeParam, modeParam) as ReadingSecRow[]
      const readingPassageTypeRows = readingPassageTypeStmt.all(
        start,
        modeParam,
        modeParam
      ) as ReadingPassageTypeRow[]
      const readingDailyRows = readingDailyStmt.all(
        start,
        modeParam,
        modeParam
      ) as ReadingDailyRow[]
      let readingWrongTotal = 0
      let readingWrongMastered = 0
      if (tableExists(db, 'reading_wrong_book')) {
        const rwRow = db
          .prepare<[], { total: number; mastered: number }>(
            `SELECT COUNT(*) AS total,
                    COALESCE(SUM(CASE WHEN mastered = 2 THEN 1 ELSE 0 END), 0) AS mastered
               FROM reading_wrong_book`
          )
          .get()
        if (rwRow) {
          readingWrongTotal = rwRow.total
          readingWrongMastered = rwRow.mastered
        }
      }

      const readingOverallAccuracy = accuracy(
        readingTotals.correct_questions,
        readingTotals.total_questions
      )
      // 与雷达图口径一致：优先用整卷折算均分 avg_full_score；仅有单篇练习时用整体正确率折算至 248.5，不被单篇 35.5/71 拉低
      const readingAvgScaledScore =
        readingTotals.avg_full_score !== null
          ? readingTotals.avg_full_score
          : readingTotals.total_questions > 0
            ? readingOverallAccuracy * 248.5
            : null

      const reading: ReadingStatsSummary = {
        totalAttempts: readingTotals.total_attempts,
        avgScaledScore: round1(readingAvgScaledScore),
        bestScaledScore: round1(readingTotals.best_score),
        totalStudyMs: readingTotals.total_study_ms,
        sectionAccuracy: readingSecRows.map((r) => ({
          code: toReadingSection(r.section_code),
          accuracy: accuracy(r.correct, r.total),
          total: r.total
        })),
        totalQuestions: readingTotals.total_questions,
        correctQuestions: readingTotals.correct_questions,
        overallAccuracy: readingOverallAccuracy,
        practicedPapers: readingTotals.practiced_papers,
        totalPapers: readingTotalPapers,
        wrongTotal: readingWrongTotal,
        wrongMastered: readingWrongMastered,
        passageTypeAccuracy: readingPassageTypeRows.map((r) => ({
          type: toReadingPassageType(r.passage_type),
          accuracy: accuracy(r.correct, r.total),
          total: r.total
        })),
        accuracyTrend: readingDailyRows.map((r) => ({
          date: r.d,
          accuracy: accuracy(r.correct, r.cnt),
          count: r.cnt,
          avgScaledScore: round1(
            r.avg_full_score !== null
              ? r.avg_full_score
              : r.cnt > 0
                ? accuracy(r.correct, r.cnt) * 248.5
                : r.avg_any_score
          )
        }))
      }

      // 4. 710 分全真整卷模考
      const mockRow = mockStatsStmt.get(start) as MockStatsRow
      const mockTrendRows = mockTrendStmt.all(start) as MockTrendRow[]
      const mockExam: MockExamStatsSummary = {
        totalSessions: mockRow.total_sessions,
        bestTotalScore: round1(mockRow.best_total),
        avgTotalScore: round1(mockRow.avg_total),
        avgListeningScore: round1(mockRow.avg_listening),
        avgReadingScore: round1(mockRow.avg_reading),
        gradedSessions: mockRow.graded_sessions,
        passCount: mockRow.pass_count,
        avgWritingScore: round1(mockRow.avg_writing),
        avgTranslationScore: round1(mockRow.avg_translation),
        totalStudyMs: mockRow.total_study_ms,
        scoreTrend: mockTrendRows.map((r) => ({
          sessionId: r.id,
          date: r.d,
          title: r.title,
          level: r.level === 'CET4' ? 'CET4' : 'CET6',
          totalScore: round1(r.total_score),
          listeningScore: round1(r.listening_score),
          readingScore: round1(r.reading_score),
          writingScore: round1(r.writing_score),
          translationScore: round1(r.translation_score),
          durationMs: r.duration_ms
        }))
      }

      // 5. 词汇中心
      const personalVocab = personalVocabStmt.get(nowIso, start) as PersonalVocabRow
      const wordbookGroups = wordbookGroupStmt.all(nowIso) as WordbookGroupRow[]
      const vocabDailyRows = vocabDailyStmt.all(start) as VocabDailyRow[]
      const books = buildVocabBooks(wordbookGroups)
      const wordbookLearned = wordbookGroups.reduce((s, r) => s + r.learned, 0)
      const wordbookMastered = wordbookGroups.reduce((s, r) => s + r.mastered, 0)
      const wordbookFamiliar = wordbookGroups.reduce((s, r) => s + r.familiar, 0)
      const wordbookDue = wordbookGroups.reduce((s, r) => s + r.due, 0)
      const vocabReviewedInRange = vocabDailyRows.reduce((s, r) => s + r.reviews, 0)
      const vocabTotalStudyMs = vocabDailyRows.reduce((s, r) => s + r.study_ms, 0)

      const vocab: VocabStatsSummary = {
        personalTotal: personalVocab.total,
        personalMastered: personalVocab.mastered,
        personalDue: personalVocab.due,
        personalAddedInRange: personalVocab.added_in_range,
        wordbookLearned,
        wordbookMastered,
        wordbookFamiliar,
        wordbookDue,
        reviewedInRange: vocabReviewedInRange,
        totalStudyMs: vocabTotalStudyMs,
        books,
        dailyTrend: vocabDailyRows.map((r) => ({
          date: r.d,
          reviews: r.reviews,
          studyMs: r.study_ms
        }))
      }

      // 6. 全科去重汇总 overall（合并听写、组卷、错题复习与词书打卡日，保证 activeDays >= streakDays）
      const streak = allSubjectStreakDays(currentNow)
      const drillDailyRows = drillDailyStmt.all(start) as DailyCountRow[]
      const dictationDailyRows = dictationDailyStmt.all(start) as DailyCountRow[]
      const extraActivityDailyRows = extraActivityDailyStmt.all(start) as ExtraActivityDailyRow[]
      const wordbookDailyDates = wordbookDailyDatesStmt.all(start) as DateRow[]
      const extraActivityStudyMs = extraActivityDailyRows.reduce((s, r) => s + r.study_ms, 0)

      // 严格去重总时长：仅汇总各独立落库源（含 dictation/drill/wrongbook_review 日志），不重复叠加 mock_exam_sessions
      const listeningMs = totals.total_study_ms + extraActivityStudyMs
      const readingMs = readingTotals.total_study_ms
      const wtMs = wtRow.total_study_ms
      const vocabMs = vocabTotalStudyMs
      const overallTotalStudyMs = listeningMs + readingMs + wtMs + vocabMs

      const subjectBreakdown: SubjectBreakdownItem[] = [
        {
          subject: 'listening',
          label: '听力训练',
          studyMs: listeningMs,
          count: totals.total_attempts,
          unit: '次',
          share: overallTotalStudyMs > 0 ? listeningMs / overallTotalStudyMs : 0
        },
        {
          subject: 'reading',
          label: '阅读理解',
          studyMs: readingMs,
          count: readingTotals.total_attempts,
          unit: '次',
          share: overallTotalStudyMs > 0 ? readingMs / overallTotalStudyMs : 0
        },
        {
          subject: 'writing_translation',
          label: '写作翻译',
          studyMs: wtMs,
          count: wtRow.total_submissions,
          unit: '篇',
          share: overallTotalStudyMs > 0 ? wtMs / overallTotalStudyMs : 0
        },
        {
          subject: 'vocab',
          label: '词汇背诵',
          studyMs: vocabMs,
          count: vocabReviewedInRange,
          unit: '词次',
          share: overallTotalStudyMs > 0 ? vocabMs / overallTotalStudyMs : 0
        }
      ]

      // 合并全科按日活跃（时长严格使用无 JOIN 聚合表，避免行数膨胀）
      const dailyMap = new Map<string, DailyActivityPoint>()
      const getOrCreateDay = (d: string): DailyActivityPoint => {
        let pt = dailyMap.get(d)
        if (!pt) {
          pt = {
            date: d,
            studyMs: 0,
            listeningCount: 0,
            readingCount: 0,
            wtCount: 0,
            vocabCount: 0
          }
          dailyMap.set(d, pt)
        }
        return pt
      }

      for (const r of accuracyTrend) {
        getOrCreateDay(r.date).listeningCount += r.count
      }
      for (const r of listeningDailyDur) {
        getOrCreateDay(r.d).studyMs += r.study_ms
      }
      for (const r of drillDailyRows) {
        getOrCreateDay(r.d).listeningCount += r.cnt
      }
      for (const r of dictationDailyRows) {
        getOrCreateDay(r.d).listeningCount += r.cnt
      }
      for (const r of extraActivityDailyRows) {
        getOrCreateDay(r.d).studyMs += r.study_ms
      }
      for (const r of readingDailyRows) {
        const pt = getOrCreateDay(r.d)
        pt.readingCount += r.cnt
        pt.studyMs += r.study_ms
      }
      for (const r of wtDailyRows) {
        const pt = getOrCreateDay(r.d)
        pt.wtCount += r.cnt
        pt.studyMs += r.study_ms
      }
      for (const r of vocabDailyRows) {
        const pt = getOrCreateDay(r.d)
        pt.vocabCount += r.reviews
        pt.studyMs += r.study_ms
      }
      for (const r of wordbookDailyDates) {
        getOrCreateDay(r.d)
      }
      for (const r of mockTrendRows) {
        getOrCreateDay(r.d)
      }

      const dailyActivity = Array.from(dailyMap.values()).sort((a, b) =>
        a.date.localeCompare(b.date)
      )

      // 四科能力雷达（听力 248.5 / 阅读 248.5 / 写作 106.5 / 翻译 106.5）
      const listeningRadarScore =
        totals.avg_score !== null
          ? totals.avg_score
          : totals.total_questions > 0
            ? listeningExtra.overallAccuracy * 248.5
            : null
      const readingRadarScore = readingAvgScaledScore
      const writingRadarScore = wtRow.avg_writing_score ?? mockRow.avg_writing
      const writingSampleCount =
        wtRow.graded_writing_count > 0
          ? wtRow.graded_writing_count
          : mockRow.graded_writing_sessions
      const translationRadarScore = wtRow.avg_translation_score ?? mockRow.avg_translation
      const translationSampleCount =
        wtRow.graded_translation_count > 0
          ? wtRow.graded_translation_count
          : mockRow.graded_translation_sessions

      const radar: RadarDimensionItem[] = [
        {
          key: 'listening',
          label: '听力',
          scoreRate: listeningRadarScore !== null ? clamp01(listeningRadarScore / 248.5) : null,
          avgScore: round1(listeningRadarScore),
          maxScore: 248.5,
          sampleCount: totals.total_attempts
        },
        {
          key: 'reading',
          label: '阅读',
          scoreRate: readingRadarScore !== null ? clamp01(readingRadarScore / 248.5) : null,
          avgScore: round1(readingRadarScore),
          maxScore: 248.5,
          sampleCount: readingTotals.total_attempts
        },
        {
          key: 'writing',
          label: '写作',
          scoreRate: writingRadarScore !== null ? clamp01(writingRadarScore / 106.5) : null,
          avgScore: round1(writingRadarScore),
          maxScore: 106.5,
          sampleCount: writingSampleCount
        },
        {
          key: 'translation',
          label: '翻译',
          scoreRate: translationRadarScore !== null ? clamp01(translationRadarScore / 106.5) : null,
          avgScore: round1(translationRadarScore),
          maxScore: 106.5,
          sampleCount: translationSampleCount
        }
      ]

      const measuredRadar = radar.filter((d) => d.avgScore !== null)
      const measuredSubjects = measuredRadar.length
      let estimatedTotalScore: number | null = null
      if (measuredSubjects === 4) {
        estimatedTotalScore = round1(
          measuredRadar.reduce((sum, d) => sum + (d.avgScore ?? 0), 0)
        )
      } else if (measuredSubjects >= 2) {
        const earned = measuredRadar.reduce((sum, d) => sum + (d.avgScore ?? 0), 0)
        const maxSum = measuredRadar.reduce((sum, d) => sum + d.maxScore, 0)
        estimatedTotalScore = maxSum > 0 ? round1((earned / maxSum) * 710) : null
      }

      const overall: OverallStatsSummary = {
        totalStudyMs: overallTotalStudyMs,
        activeDays: dailyActivity.length,
        streakDays: streak,
        totalSessions:
          totals.total_attempts +
          readingTotals.total_attempts +
          wtRow.total_submissions +
          drillSummary.sessions +
          vocabDailyRows.length,
        estimatedTotalScore,
        measuredSubjects,
        subjectBreakdown,
        dailyActivity,
        radar
      }

      return {
        totalAttempts: totals.total_attempts,
        totalStudyMs: totals.total_study_ms,
        streakDays: streak,
        accuracyTrend,
        sectionAccuracy,
        typeAccuracy,
        wrongByTag,
        overall,
        listeningExtra,
        writingTranslation,
        reading,
        mockExam,
        vocab
      }
    }
  }
}

let singleton: StatsRepository | null = null
let cachedDb: Database.Database | null = null

/** 主进程单例。首次调用或数据库连接重建时自动重建，保证 getDb() 迁移与热重载一致。 */
function repo(): StatsRepository {
  const currentDb = getDb()
  if (!singleton || cachedDb !== currentDb) {
    singleton = createStatsRepository(currentDb)
    cachedDb = currentDb
  }
  return singleton
}

export const statsRepo: StatsRepository = {
  overview: (range, mode) => repo().overview(range, mode)
}
