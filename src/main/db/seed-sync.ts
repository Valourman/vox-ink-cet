import { createHash } from 'node:crypto'
import {
  closeSync,
  copyFileSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  unlinkSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'

export interface SeedSyncResult {
  addedPapers: number
  updatedQuestions: number
  filledTranscripts: number
  skippedBySignature: boolean
}

export interface ReadingSyncResult {
  addedPapers: number
  updatedQuestions: number
  skippedBySignature: boolean
}

const SEED_SYNC_VERSION = 'v4'
const SYNC_SIG_KEY = 'seed.syncSignature'
const SYNC_STAT_KEY = 'seed.statSignature'
const READING_SYNC_SIG_KEY = 'reading.syncSignature'
const READING_SYNC_STAT_KEY = 'reading.statSignature'

interface SeedPaperRow {
  id: number
  year: number
  month: number
  set_no: number
  title: string
  level: string
  total_questions: number
  duration_ms: number | null
  source_url: string | null
  imported_at: string
}

interface SeedAudioRow {
  file_path: string
  format: string
  duration_ms: number
  sample_rate: number | null
  channels: number | null
  byte_size: number | null
  checksum: string | null
  peaks: string | null
  created_at: string
}

interface SeedQuestionRow {
  id: number
  section: string
  q_no: number
  type: string
  stem: string | null
  stem_source: string | null
  audio_start_ms: number | null
  audio_end_ms: number | null
  answer_label: string
  explanation: string | null
  difficulty: number | null
  topic: string | null
  topic_source: string | null
}

interface SeedOptionRow {
  question_id: number
  label: string
  content: string
}

interface SeedTranscriptRow {
  section: string
  seq: number
  speaker: string | null
  text_en: string
  text_zh: string | null
  start_ms: number
  end_ms: number
  aligned: number
  question_id: number | null
}

function sha256File(filePath: string): string {
  const hash = createHash('sha256')
  const fd = openSync(filePath, 'r')
  const buf = Buffer.allocUnsafe(64 * 1024)
  try {
    let bytesRead = 0
    while ((bytesRead = readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead))
    }
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}

function removeTempDbFiles(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${dbPath}${suffix}`
    try {
      if (existsSync(file)) unlinkSync(file)
    } catch {
      // 临时文件清理失败不阻断流程
    }
  }
}

/**
 * 以只读方式打开随包种子库；在只读安装目录（如 Program Files 下的 WAL 库）报错时，
 * 依次降级为 immutable=1 URI 与拷贝到系统临时目录打开，并在 cleanup 时清理临时副本。
 */
function openSeedDatabase(seedDbPath: string): {
  db: Database.Database
  cleanup: () => void
} {
  const probe = (conn: Database.Database): void => {
    conn.prepare(`SELECT 1 FROM sqlite_master LIMIT 1`).get()
  }

  // 1. 首选常规只读打开
  try {
    const db = new Database(seedDbPath, { readonly: true, fileMustExist: true })
    try {
      probe(db)
      return { db, cleanup: () => db.close() }
    } catch (probeErr) {
      try {
        db.close()
      } catch {
        // ignore
      }
      throw probeErr
    }
  } catch (primaryErr) {
    console.warn(
      '[seed-sync] 直接打开 seed.db 失败，降级 immutable 模式：',
      primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
    )
    // 2. 只读目录降级：使用 SQLite immutable=1 URI 绕过 -shm/-wal 创建
    try {
      const uri = `${pathToFileURL(resolve(seedDbPath)).href}?immutable=1`
      const db = new Database(uri, { readonly: true, fileMustExist: true })
      try {
        probe(db)
        return { db, cleanup: () => db.close() }
      } catch (probeErr) {
        try {
          db.close()
        } catch {
          // ignore
        }
        throw probeErr
      }
    } catch (immutableErr) {
      console.warn(
        '[seed-sync] immutable 模式打开失败，降级临时拷贝只读：',
        immutableErr instanceof Error ? immutableErr.message : String(immutableErr)
      )
      // 3. 最终降级：拷贝到系统临时目录只读打开，结束时删除临时文件
      const tmpCopy = join(
        tmpdir(),
        `cet6-seed-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`
      )
      try {
        copyFileSync(seedDbPath, tmpCopy)
        const db = new Database(tmpCopy, { readonly: true, fileMustExist: true })
        try {
          probe(db)
        } catch (probeErr) {
          try {
            db.close()
          } catch {
            // ignore
          }
          throw probeErr
        }
        return {
          db,
          cleanup: () => {
            try {
              db.close()
            } finally {
              removeTempDbFiles(tmpCopy)
            }
          }
        }
      } catch (copyErr) {
        removeTempDbFiles(tmpCopy)
        const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
        const copyMsg = copyErr instanceof Error ? copyErr.message : String(copyErr)
        throw new Error(`无法打开 seed.db（原始错误: ${primaryMsg}；临时拷贝失败: ${copyMsg}）`, {
          cause: copyErr
        })
      }
    }
  }
}

/**
 * 将随包分发的 seed.db 中的新增试卷与补全字段非破坏性同步到用户库。
 * 绝不删除或覆盖用户已有的作答、错题本、生词本、听写与设置数据。
 */
export function syncFromSeedDatabase(
  targetDb: Database.Database,
  seedDbPath: string
): SeedSyncResult {
  if (!seedDbPath || !existsSync(seedDbPath)) {
    return { addedPapers: 0, updatedQuestions: 0, filledTranscripts: 0, skippedBySignature: false }
  }

  const st = statSync(seedDbPath)
  const statSignature = `${SEED_SYNC_VERSION}:${st.size}:${Math.trunc(st.mtimeMs)}`

  const getSettingStmt = targetDb.prepare<[string], { value: string }>(
    `SELECT value FROM settings WHERE key = ?`
  )
  const upsertSettingStmt = targetDb.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )

  // 一级签名（fast path）：文件 size + mtime 未变直接跳过
  const prevStatRow = getSettingStmt.get(SYNC_STAT_KEY)
  if (prevStatRow?.value === statSignature) {
    return { addedPapers: 0, updatedQuestions: 0, filledTranscripts: 0, skippedBySignature: true }
  }

  // 二级签名：stat 变化时核对全量 SHA-256；内容未变则仅刷新 stat 签名并跳过重扫
  const contentSignature = `${SEED_SYNC_VERSION}:${sha256File(seedDbPath)}`
  const prevSigRow = getSettingStmt.get(SYNC_SIG_KEY)
  if (prevSigRow?.value === contentSignature) {
    upsertSettingStmt.run(SYNC_STAT_KEY, statSignature, new Date().toISOString())
    return { addedPapers: 0, updatedQuestions: 0, filledTranscripts: 0, skippedBySignature: true }
  }

  const { db: seedDb, cleanup } = openSeedDatabase(seedDbPath)
  try {
    let addedPapers = 0
    let updatedQuestions = 0
    let filledTranscripts = 0

    const seedPapers = seedDb
      .prepare(`SELECT * FROM papers ORDER BY year, month, set_no, level`)
      .all() as SeedPaperRow[]

    // 循环外预编译全部 seedDb 查询语句，避免 86 套卷循环内重复编译 SQL
    const selectSeedAudios = seedDb.prepare<[number], SeedAudioRow>(
      `SELECT * FROM audio_assets WHERE paper_id = ? ORDER BY id`
    )
    const selectSeedQuestions = seedDb.prepare<[number], SeedQuestionRow>(
      `SELECT * FROM questions WHERE paper_id = ? ORDER BY q_no`
    )
    const selectSeedOptions = seedDb.prepare<[number], SeedOptionRow>(
      `SELECT o.question_id, o.label, o.content
         FROM options o
         JOIN questions q ON q.id = o.question_id
        WHERE q.paper_id = ?
        ORDER BY o.question_id, o.label`
    )
    const selectSeedTranscripts = seedDb.prepare<[number], SeedTranscriptRow>(
      `SELECT * FROM transcripts WHERE paper_id = ? ORDER BY seq`
    )

    // 循环外预编译全部 targetDb 查询/写入语句
    const findTargetPaper = targetDb.prepare<
      [number, number, number, string],
      { id: number }
    >(`SELECT id FROM papers WHERE year = ? AND month = ? AND set_no = ? AND level = ?`)

    const insertPaper = targetDb.prepare(
      `INSERT INTO papers (year, month, set_no, title, level, total_questions, duration_ms, source_url, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    const insertAudio = targetDb.prepare(
      `INSERT INTO audio_assets (paper_id, file_path, format, duration_ms, sample_rate, channels, byte_size, checksum, peaks, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    const insertQuestion = targetDb.prepare(
      `INSERT INTO questions (paper_id, section, q_no, type, stem, stem_source, audio_start_ms, audio_end_ms, answer_label, explanation, difficulty, topic, topic_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    const insertOption = targetDb.prepare(
      `INSERT INTO options (question_id, label, content) VALUES (?, ?, ?)`
    )

    const insertTranscript = targetDb.prepare(
      `INSERT INTO transcripts (paper_id, section, seq, speaker, text_en, text_zh, start_ms, end_ms, aligned, question_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    const findExistingAudio = targetDb.prepare<
      [number],
      { id: number; file_path: string; peaks: string | null }
    >(`SELECT id, file_path, peaks FROM audio_assets WHERE paper_id = ? ORDER BY id LIMIT 1`)

    const updateExistingQuestion = targetDb.prepare(
      `UPDATE questions
          SET stem = COALESCE(NULLIF(stem, ''), NULLIF(@stem, ''), stem),
              stem_source = COALESCE(stem_source, @stem_source),
              answer_label = @answer_label,
              explanation = @explanation,
              audio_start_ms = COALESCE(audio_start_ms, @audio_start_ms),
              audio_end_ms = COALESCE(audio_end_ms, @audio_end_ms),
              topic = COALESCE(topic, @topic),
              topic_source = COALESCE(topic_source, @topic_source)
        WHERE paper_id = @paper_id
          AND q_no = @q_no
          AND (
            stem IS NOT COALESCE(NULLIF(stem, ''), NULLIF(@stem, ''), stem)
            OR stem_source IS NOT COALESCE(stem_source, @stem_source)
            OR answer_label IS NOT @answer_label
            OR explanation IS NOT @explanation
            OR audio_start_ms IS NOT COALESCE(audio_start_ms, @audio_start_ms)
            OR audio_end_ms IS NOT COALESCE(audio_end_ms, @audio_end_ms)
            OR topic IS NOT COALESCE(topic, @topic)
            OR topic_source IS NOT COALESCE(topic_source, @topic_source)
          )`
    )

    const updateExistingAudio = targetDb.prepare(
      `UPDATE audio_assets
          SET file_path = ?,
              format = ?,
              duration_ms = ?,
              peaks = COALESCE(peaks, ?)
        WHERE id = ?`
    )

    const selectTargetTranscripts = targetDb.prepare<
      [number],
      SeedTranscriptRow & { id: number }
    >(
      `SELECT id, section, seq, speaker, text_en, text_zh, start_ms, end_ms, aligned, question_id
         FROM transcripts
        WHERE paper_id = ?
        ORDER BY seq`
    )

    const selectTargetQuestions = targetDb.prepare<[number], { id: number; q_no: number }>(
      `SELECT id, q_no FROM questions WHERE paper_id = ?`
    )

    const selectSavedDictations = targetDb.prepare<
      [number],
      {
        transcript_id: number
        section: string
        input_text: string
        score: number
        passed: number
        created_at: string
        old_text_en: string
        old_start_ms: number
        old_end_ms: number
      }
    >(
      `SELECT d.transcript_id, d.section, d.input_text, d.score, d.passed, d.created_at,
              t.text_en AS old_text_en, t.start_ms AS old_start_ms, t.end_ms AS old_end_ms
         FROM dictation_results d
         JOIN transcripts t ON t.id = d.transcript_id
        WHERE d.paper_id = ?
        ORDER BY d.id`
    )

    const deleteTargetDictationsByPaper = targetDb.prepare(
      `DELETE FROM dictation_results WHERE paper_id = ?`
    )
    const deleteTargetTranscripts = targetDb.prepare(`DELETE FROM transcripts WHERE paper_id = ?`)

    const insertDictation = targetDb.prepare(
      `INSERT INTO dictation_results
         (transcript_id, paper_id, section, input_text, score, passed, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )

    const updateTranscriptInPlace = targetDb.prepare(
      `UPDATE transcripts
          SET speaker = @speaker,
              text_en = @text_en,
              text_zh = CASE
                WHEN text_zh IS NULL OR TRIM(text_zh) = '' THEN @text_zh
                ELSE text_zh
              END,
              start_ms = @start_ms,
              end_ms = @end_ms,
              aligned = @aligned
        WHERE id = @id
          AND (
            speaker IS NOT @speaker
            OR text_en IS NOT @text_en
            OR (
              (text_zh IS NULL OR TRIM(text_zh) = '')
              AND @text_zh IS NOT NULL
              AND TRIM(@text_zh) != ''
            )
            OR start_ms IS NOT @start_ms
            OR end_ms IS NOT @end_ms
            OR aligned IS NOT @aligned
          )`
    )

    const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ')

    const syncTx = targetDb.transaction(() => {
      for (const sp of seedPapers) {
        const seedAudios = selectSeedAudios.all(sp.id)
        const seedQuestions = selectSeedQuestions.all(sp.id)
        const seedOptions = selectSeedOptions.all(sp.id)
        const seedTranscripts = selectSeedTranscripts.all(sp.id)

        const optionsBySeedQ = new Map<number, SeedOptionRow[]>()
        for (const opt of seedOptions) {
          const list = optionsBySeedQ.get(opt.question_id)
          if (list) list.push(opt)
          else optionsBySeedQ.set(opt.question_id, [opt])
        }

        const existing = findTargetPaper.get(sp.year, sp.month, sp.set_no, sp.level)

        if (!existing) {
          const info = insertPaper.run(
            sp.year,
            sp.month,
            sp.set_no,
            sp.title,
            sp.level,
            sp.total_questions,
            sp.duration_ms,
            sp.source_url,
            sp.imported_at
          )
          const newPaperId = Number(info.lastInsertRowid)
          addedPapers += 1

          for (const a of seedAudios) {
            insertAudio.run(
              newPaperId,
              a.file_path,
              a.format,
              a.duration_ms,
              a.sample_rate,
              a.channels,
              a.byte_size,
              a.checksum,
              a.peaks,
              a.created_at
            )
          }

          const qMap = new Map<number, number>()
          for (const q of seedQuestions) {
            const qInfo = insertQuestion.run(
              newPaperId,
              q.section,
              q.q_no,
              q.type,
              q.stem,
              q.stem_source,
              q.audio_start_ms,
              q.audio_end_ms,
              q.answer_label,
              q.explanation,
              q.difficulty,
              q.topic,
              q.topic_source
            )
            const newQId = Number(qInfo.lastInsertRowid)
            qMap.set(q.id, newQId)
            for (const opt of optionsBySeedQ.get(q.id) ?? []) {
              insertOption.run(newQId, opt.label, opt.content)
            }
          }

          for (const t of seedTranscripts) {
            const mappedQId = t.question_id !== null ? (qMap.get(t.question_id) ?? null) : null
            insertTranscript.run(
              newPaperId,
              t.section,
              t.seq,
              t.speaker,
              t.text_en,
              t.text_zh,
              t.start_ms,
              t.end_ms,
              t.aligned,
              mappedQId
            )
            filledTranscripts += 1
          }
          continue
        }

        // 已存在的试卷：无损补齐缺失字段
        const targetPaperId = existing.id

        // 1. 音频同步（如缺失或需要补 peaks）
        const existingAudio = findExistingAudio.get(targetPaperId)
        if (!existingAudio && seedAudios[0]) {
          const a = seedAudios[0]
          insertAudio.run(
            targetPaperId,
            a.file_path,
            a.format,
            a.duration_ms,
            a.sample_rate,
            a.channels,
            a.byte_size,
            a.checksum,
            a.peaks,
            a.created_at
          )
        } else if (existingAudio && seedAudios[0]) {
          const sa = seedAudios[0]
          if (existingAudio.file_path !== sa.file_path || (!existingAudio.peaks && sa.peaks)) {
            updateExistingAudio.run(sa.file_path, sa.format, sa.duration_ms, sa.peaks, existingAudio.id)
          }
        }

        // 2. 题目字段无损原位同步（补齐 stem/audio/topic 空字段，并权威同步修复后的 answer_label 与 explanation）
        for (const q of seedQuestions) {
          const res = updateExistingQuestion.run({
            stem: q.stem,
            stem_source: q.stem_source,
            answer_label: q.answer_label,
            explanation: q.explanation,
            audio_start_ms: q.audio_start_ms,
            audio_end_ms: q.audio_end_ms,
            topic: q.topic,
            topic_source: q.topic_source,
            paper_id: targetPaperId,
            q_no: q.q_no
          })
          if (res.changes > 0) updatedQuestions += res.changes
        }

        // 3. 原文补齐与断句同步：结构（行数/seq/section）未变时原位更新以保持 transcript.id 稳定，结构变化时无损重建并重映射听写
        if (seedTranscripts.length > 0) {
          const targetTranscripts = selectTargetTranscripts.all(targetPaperId)

          const sameStructure =
            targetTranscripts.length === seedTranscripts.length &&
            targetTranscripts.every((row, idx) => {
              const s = seedTranscripts[idx]!
              return row.seq === s.seq && row.section === s.section
            })

          if (!sameStructure) {
            const targetQMap = new Map<number, number>()
            for (const row of selectTargetQuestions.all(targetPaperId)) {
              targetQMap.set(row.q_no, row.id)
            }
            const seedQNoById = new Map<number, number>()
            for (const sq of seedQuestions) seedQNoById.set(sq.id, sq.q_no)

            // 若该卷已有用户听写记录，先备份到内存并在插入新断句后按同 section 文本/时间重映射回新 transcript_id
            const savedDictations = selectSavedDictations.all(targetPaperId)

            if (targetTranscripts.length > 0) {
              if (savedDictations.length > 0) {
                deleteTargetDictationsByPaper.run(targetPaperId)
              }
              deleteTargetTranscripts.run(targetPaperId)
            }

            const insertedRows: Array<{
              id: number
              section: string
              normText: string
              start_ms: number
              end_ms: number
            }> = []

            for (const t of seedTranscripts) {
              const qNo = t.question_id !== null ? seedQNoById.get(t.question_id) : undefined
              const mappedQId = qNo !== undefined ? (targetQMap.get(qNo) ?? null) : null
              const info = insertTranscript.run(
                targetPaperId,
                t.section,
                t.seq,
                t.speaker,
                t.text_en,
                t.text_zh,
                t.start_ms,
                t.end_ms,
                t.aligned,
                mappedQId
              )
              insertedRows.push({
                id: Number(info.lastInsertRowid),
                section: t.section,
                normText: norm(t.text_en),
                start_ms: t.start_ms,
                end_ms: t.end_ms
              })
              filledTranscripts += 1
            }

            if (savedDictations.length > 0 && insertedRows.length > 0) {
              const rowsBySection = new Map<string, typeof insertedRows>()
              for (const row of insertedRows) {
                const bucket = rowsBySection.get(row.section)
                if (bucket) bucket.push(row)
                else rowsBySection.set(row.section, [row])
              }

              for (const d of savedDictations) {
                const sectionPool = rowsBySection.get(d.section)
                const candidates =
                  sectionPool && sectionPool.length > 0 ? sectionPool : insertedRows
                const targetNorm = norm(d.old_text_en)

                // 优先在同 section 内精确匹配标准化英文文本
                let match = candidates.find((r) => r.normText === targetNorm)
                if (!match) {
                  const oldMid = (d.old_start_ms + d.old_end_ms) / 2
                  // 次优：同 section 内存在正时间重叠时取重叠最大者
                  let bestOverlap = 0
                  let bestOverlapDist = Number.POSITIVE_INFINITY
                  for (const r of candidates) {
                    const overlap =
                      Math.min(r.end_ms, d.old_end_ms) - Math.max(r.start_ms, d.old_start_ms)
                    if (overlap > 0) {
                      const dist = Math.abs((r.start_ms + r.end_ms) / 2 - oldMid)
                      if (
                        overlap > bestOverlap ||
                        (overlap === bestOverlap && dist < bestOverlapDist)
                      ) {
                        bestOverlap = overlap
                        bestOverlapDist = dist
                        match = r
                      }
                    }
                  }
                  // 兜底：无重叠时取同 section 内时间中点距离最近的句子
                  if (!match) {
                    let bestDist = Number.POSITIVE_INFINITY
                    for (const r of candidates) {
                      const dist = Math.abs((r.start_ms + r.end_ms) / 2 - oldMid)
                      if (dist < bestDist) {
                        bestDist = dist
                        match = r
                      }
                    }
                  }
                }

                const resolvedMatch = match ?? candidates[0]!
                insertDictation.run(
                  resolvedMatch.id,
                  targetPaperId,
                  resolvedMatch.section,
                  d.input_text,
                  d.score,
                  d.passed,
                  d.created_at
                )
              }
            }
          } else {
            // 结构未变：原位更新保留 transcript.id（防止前端 bookmarksByUnit 失配），同时权威同步 speaker/text_en/时间轴/空译文
            for (let idx = 0; idx < seedTranscripts.length; idx++) {
              const t = seedTranscripts[idx]!
              const targetRow = targetTranscripts[idx]!
              const info = updateTranscriptInPlace.run({
                id: targetRow.id,
                speaker: t.speaker,
                text_en: t.text_en,
                text_zh: t.text_zh,
                start_ms: t.start_ms,
                end_ms: t.end_ms,
                aligned: t.aligned
              })
              if (info.changes > 0) {
                filledTranscripts += info.changes
              }
            }
          }
        }
      }

      const nowIso = new Date().toISOString()
      upsertSettingStmt.run(SYNC_SIG_KEY, contentSignature, nowIso)
      upsertSettingStmt.run(SYNC_STAT_KEY, statSignature, nowIso)
    })

    syncTx()
    return { addedPapers, updatedQuestions, filledTranscripts, skippedBySignature: false }
  } finally {
    cleanup()
  }
}

interface ReadingBankFile {
  papers?: Array<{
    level: 'CET4' | 'CET6'
    year: number
    month: number
    setNo: number
    title: string
    passages: Array<{
      sectionCode: string
      passageType: string
      title?: string
      paragraphs: unknown[]
      wordBank?: unknown[]
      difficulty?: number
      difficultyScore?: number
      difficultyMeta?: unknown
      questions: Array<{
        qNo: number
        stem: string
        stemZh?: string
        options?: unknown[]
        answerLabel: string
        locatePara?: string
        explanation?: string
      }>
    }>
  }>
}

const READING_SYNC_VERSION = 'v3'

/**
 * 从随包分发的 resources/reading-bank.json 幂等增量同步四六级阅读真题库。
 * 对已存在套卷按唯一键原位 UPDATE 篇章与题目内容（严禁 DELETE 重建，保持
 * paper_id / passage_id / question_id 稳定不变），绝不破坏用户已有的
 * reading_attempts / reading_attempt_answers / reading_wrong_book / mock_exam_sessions 数据。
 */
export function syncReadingFromBank(
  targetDb: Database.Database,
  readingBankPath: string
): ReadingSyncResult {
  if (!readingBankPath || !existsSync(readingBankPath)) {
    return { addedPapers: 0, updatedQuestions: 0, skippedBySignature: false }
  }

  const st = statSync(readingBankPath)
  const statSignature = `${READING_SYNC_VERSION}:${st.size}:${Math.trunc(st.mtimeMs)}`

  const prevStatRow = targetDb
    .prepare(`SELECT value FROM settings WHERE key = ?`)
    .get(READING_SYNC_STAT_KEY) as { value: string } | undefined

  if (prevStatRow?.value === statSignature) {
    return { addedPapers: 0, updatedQuestions: 0, skippedBySignature: true }
  }

  const rawBuf = readFileSync(readingBankPath)
  const contentHash = createHash('sha256').update(rawBuf).digest('hex')
  const signature = `${READING_SYNC_VERSION}:${contentHash}`

  const prevRow = targetDb
    .prepare(`SELECT value FROM settings WHERE key = ?`)
    .get(READING_SYNC_SIG_KEY) as { value: string } | undefined

  if (prevRow?.value === signature) {
    targetDb
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(READING_SYNC_STAT_KEY, statSignature, new Date().toISOString())
    return { addedPapers: 0, updatedQuestions: 0, skippedBySignature: true }
  }

  const parsed = JSON.parse(rawBuf.toString('utf8')) as ReadingBankFile
  const papers = parsed.papers ?? []
  if (papers.length === 0) {
    return { addedPapers: 0, updatedQuestions: 0, skippedBySignature: false }
  }

  const findPaper = targetDb.prepare<[number, number, number, string], { id: number }>(
    `SELECT id FROM reading_papers WHERE year = ? AND month = ? AND set_no = ? AND level = ?`
  )
  const insertPaper = targetDb.prepare(
    `INSERT INTO reading_papers (level, year, month, set_no, title, question_count, imported_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  const updatePaper = targetDb.prepare(
    `UPDATE reading_papers
        SET title = @title,
            question_count = @question_count
      WHERE id = @id
        AND (title IS NOT @title OR question_count IS NOT @question_count)`
  )
  const findPassage = targetDb.prepare<[number, string], { id: number }>(
    `SELECT id FROM reading_passages WHERE paper_id = ? AND section_code = ?`
  )
  const insertPassage = targetDb.prepare(
    `INSERT INTO reading_passages
       (paper_id, section_code, passage_type, title, paragraphs_json, word_bank_json, difficulty, difficulty_score, difficulty_meta_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const updatePassage = targetDb.prepare(
    `UPDATE reading_passages
        SET passage_type = @passage_type,
            title = @title,
            paragraphs_json = @paragraphs_json,
            word_bank_json = @word_bank_json,
            difficulty = @difficulty,
            difficulty_score = @difficulty_score,
            difficulty_meta_json = @difficulty_meta_json
      WHERE id = @id
        AND (
          passage_type IS NOT @passage_type
          OR title IS NOT @title
          OR paragraphs_json IS NOT @paragraphs_json
          OR word_bank_json IS NOT @word_bank_json
          OR difficulty IS NOT @difficulty
          OR difficulty_score IS NOT @difficulty_score
          OR difficulty_meta_json IS NOT @difficulty_meta_json
        )`
  )
  const findQuestion = targetDb.prepare<[number, number], { id: number }>(
    `SELECT id FROM reading_questions WHERE paper_id = ? AND q_no = ?`
  )
  const insertQuestion = targetDb.prepare(
    `INSERT INTO reading_questions
       (paper_id, passage_id, q_no, stem, stem_zh, options_json, answer_label, locate_para, explanation)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const updateQuestionInPlace = targetDb.prepare(
    `UPDATE reading_questions
        SET passage_id = @passage_id,
            stem = @stem,
            stem_zh = @stem_zh,
            options_json = @options_json,
            answer_label = @answer_label,
            locate_para = @locate_para,
            explanation = @explanation
      WHERE id = @id
        AND (
          passage_id IS NOT @passage_id
          OR stem IS NOT @stem
          OR stem_zh IS NOT @stem_zh
          OR options_json IS NOT @options_json
          OR answer_label IS NOT @answer_label
          OR locate_para IS NOT @locate_para
          OR explanation IS NOT @explanation
        )`
  )

  let addedPapers = 0
  let updatedQuestions = 0
  const nowIso = new Date().toISOString()

  const tx = targetDb.transaction(() => {
    for (const p of papers) {
      const totalQs = p.passages.reduce((sum, sec) => sum + sec.questions.length, 0)
      const existing = findPaper.get(p.year, p.month, p.setNo, p.level)
      if (!existing) {
        const pInfo = insertPaper.run(
          p.level,
          p.year,
          p.month,
          p.setNo,
          p.title,
          totalQs,
          nowIso
        )
        const paperId = Number(pInfo.lastInsertRowid)
        addedPapers += 1

        for (const sec of p.passages) {
          const difficultyMetaJson =
            sec.difficultyMeta != null ? JSON.stringify(sec.difficultyMeta) : null
          const secInfo = insertPassage.run(
            paperId,
            sec.sectionCode,
            sec.passageType,
            sec.title ?? null,
            JSON.stringify(sec.paragraphs),
            sec.wordBank ? JSON.stringify(sec.wordBank) : null,
            sec.difficulty ?? null,
            sec.difficultyScore ?? null,
            difficultyMetaJson
          )
          const passageId = Number(secInfo.lastInsertRowid)

          for (const q of sec.questions) {
            insertQuestion.run(
              paperId,
              passageId,
              q.qNo,
              q.stem ?? '',
              q.stemZh ?? null,
              q.options ? JSON.stringify(q.options) : null,
              q.answerLabel,
              q.locatePara ?? null,
              q.explanation ?? null
            )
          }
        }
      } else {
        // 已存在套卷原位 UPDATE 篇章与题目，保持主键 ID 稳定不触发任何级联删除
        updatePaper.run({ title: p.title, question_count: totalQs, id: existing.id })

        for (const sec of p.passages) {
          const paragraphsJson = JSON.stringify(sec.paragraphs)
          const wordBankJson = sec.wordBank ? JSON.stringify(sec.wordBank) : null
          const difficultyMetaJson =
            sec.difficultyMeta != null ? JSON.stringify(sec.difficultyMeta) : null
          const existingPassage = findPassage.get(existing.id, sec.sectionCode)
          let passageId: number
          if (existingPassage) {
            passageId = existingPassage.id
            updatePassage.run({
              passage_type: sec.passageType,
              title: sec.title ?? null,
              paragraphs_json: paragraphsJson,
              word_bank_json: wordBankJson,
              difficulty: sec.difficulty ?? null,
              difficulty_score: sec.difficultyScore ?? null,
              difficulty_meta_json: difficultyMetaJson,
              id: passageId
            })
          } else {
            const secInfo = insertPassage.run(
              existing.id,
              sec.sectionCode,
              sec.passageType,
              sec.title ?? null,
              paragraphsJson,
              wordBankJson,
              sec.difficulty ?? null,
              sec.difficultyScore ?? null,
              difficultyMetaJson
            )
            passageId = Number(secInfo.lastInsertRowid)
          }

          for (const q of sec.questions) {
            const optionsJson = q.options ? JSON.stringify(q.options) : null
            const existingQuestion = findQuestion.get(existing.id, q.qNo)
            if (existingQuestion) {
              const res = updateQuestionInPlace.run({
                passage_id: passageId,
                stem: q.stem ?? '',
                stem_zh: q.stemZh ?? null,
                options_json: optionsJson,
                answer_label: q.answerLabel,
                locate_para: q.locatePara ?? null,
                explanation: q.explanation ?? null,
                id: existingQuestion.id
              })
              if (res.changes > 0) updatedQuestions += res.changes
            } else {
              insertQuestion.run(
                existing.id,
                passageId,
                q.qNo,
                q.stem ?? '',
                q.stemZh ?? null,
                optionsJson,
                q.answerLabel,
                q.locatePara ?? null,
                q.explanation ?? null
              )
              updatedQuestions += 1
            }
          }
        }
      }
    }

    const upsertSigStmt = targetDb.prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    upsertSigStmt.run(READING_SYNC_SIG_KEY, signature, nowIso)
    upsertSigStmt.run(READING_SYNC_STAT_KEY, statSignature, nowIso)
  })

  tx()
  return { addedPapers, updatedQuestions, skippedBySignature: false }
}
