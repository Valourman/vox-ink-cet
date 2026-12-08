import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { openDatabase } from '../src/main/db/client'
import { runMigrations } from '../src/main/db/migrator'
import { syncFromSeedDatabase } from '../src/main/db/seed-sync'
import { toOutlineCacheTargetId } from '../src/main/services/agent/writing-translation-ai.service'

describe('写作翻译级别隔离与种子库增量同步测试', () => {
  let tmpDir: string
  let userDb: Database.Database
  let seedDb: Database.Database
  let seedPath: string

  beforeAll(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'cet-seed-sync-'))
    const userPath = join(tmpDir, 'user.db')
    seedPath = join(tmpDir, 'seed.db')
    const migDir = resolve('src/main/db/migrations')

    userDb = openDatabase(userPath)
    runMigrations(userDb, migDir)

    seedDb = openDatabase(seedPath)
    runMigrations(seedDb, migDir)
  })

  afterAll(() => {
    try {
      userDb.close()
      seedDb.close()
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('toOutlineCacheTargetId 隔离 CET-4 与 CET-6 同年月套号缓存键', () => {
    const cet6W = toOutlineCacheTargetId('2026-06-1', 'writing')
    const cet6T = toOutlineCacheTargetId('2026-06-1', 'translation')
    const cet4W = toOutlineCacheTargetId('cet4-2026-06-1', 'writing')
    const cet4T = toOutlineCacheTargetId('cet4-2026-06-1', 'translation')

    expect(new Set([cet6W, cet6T, cet4W, cet4T]).size).toBe(4)
  })

  it('syncFromSeedDatabase 增量补充新卷与空字段且完整保留用户作答记录', () => {
    const now = new Date().toISOString()

    // 1. 用户库初始状态：仅有 2025-06 CET6 第1套（无 stem/explanation/transcripts），且用户有作答记录与设置
    userDb
      .prepare(
        `INSERT INTO papers (id, year, month, set_no, title, level, total_questions, imported_at)
         VALUES (1, 2025, 6, 1, '2025年6月 CET-6 听力', 'CET6', 1, ?)`
      )
      .run(now)
    userDb
      .prepare(
        `INSERT INTO questions (id, paper_id, section, q_no, type, answer_label)
         VALUES (10, 1, 'A', 1, 'long_conversation', 'B')`
      )
      .run()
    userDb
      .prepare(`INSERT INTO options (question_id, label, content) VALUES (10, 'A', 'optA'), (10, 'B', 'optB')`)
      .run()
    userDb
      .prepare(
        `INSERT INTO attempts (id, paper_id, mode, status, started_at, total_count, correct_count)
         VALUES (1, 1, 'practice', 'submitted', ?, 1, 1)`
      )
      .run(now)
    userDb
      .prepare(
        `INSERT INTO attempt_answers (attempt_id, question_id, selected_label, is_correct)
         VALUES (1, 10, 'B', 1)`
      )
      .run()
    userDb
      .prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('ai.model', 'custom-model', ?)`)
      .run(now)

    // 2. Seed 库：含同一张 CET6 2025-06-1（已补全 stem/explanation/transcripts）+ 新增 CET4 2016-06-1
    seedDb
      .prepare(
        `INSERT INTO papers (id, year, month, set_no, title, level, total_questions, imported_at)
         VALUES (1, 2025, 6, 1, '2025年6月 CET-6 听力', 'CET6', 1, ?),
                (2, 2016, 6, 1, '2016年6月 CET-4 听力', 'CET4', 1, ?)`
      )
      .run(now, now)
    seedDb
      .prepare(
        `INSERT INTO audio_assets (paper_id, file_path, format, duration_ms, created_at)
         VALUES (1, '2025-06/set1.m4a', 'm4a', 1500000, ?),
                (2, '2016-06/set1.m4a', 'm4a', 1400000, ?)`
      )
      .run(now, now)
    seedDb
      .prepare(
        `INSERT INTO questions (id, paper_id, section, q_no, type, stem, stem_source, answer_label, explanation, topic, topic_source)
         VALUES (100, 1, 'A', 1, 'long_conversation', 'What did the man say?', 'printed', 'B', '【答案】B', 'daily_life', 'rule'),
                (200, 2, 'A', 1, 'news', 'What is the news about?', 'printed', 'A', '【答案】A', 'economy', 'rule')`
      )
      .run()
    seedDb
      .prepare(
        `INSERT INTO options (question_id, label, content)
         VALUES (100, 'A', 'optA'), (100, 'B', 'optB'),
                (200, 'A', 'newsA'), (200, 'B', 'newsB')`
      )
      .run()
    seedDb
      .prepare(
        `INSERT INTO transcripts (paper_id, section, seq, speaker, text_en, text_zh, start_ms, end_ms, aligned)
         VALUES (1, 'A', 1, 'M', 'Hello world.', '你好世界。', 1000, 3000, 1),
                (2, 'A', 1, NULL, 'Breaking news.', '突发新闻。', 2000, 4000, 1)`
      )
      .run()
    seedDb.close()

    // 3. 首次同步
    const r1 = syncFromSeedDatabase(userDb, seedPath)
    expect(r1.skippedBySignature).toBe(false)
    expect(r1.addedPapers).toBe(1)
    expect(r1.updatedQuestions).toBeGreaterThanOrEqual(1)
    expect(r1.filledTranscripts).toBe(2)

    // 校验用户记录保留 & 空字段已补齐
    const papersCount = (userDb.prepare(`SELECT COUNT(*) AS n FROM papers`).get() as { n: number }).n
    expect(papersCount).toBe(2)

    const q1 = userDb
      .prepare(`SELECT stem, explanation, topic FROM questions WHERE id = 10`)
      .get() as { stem: string; explanation: string; topic: string }
    expect(q1.stem).toBe('What did the man say?')
    expect(q1.explanation).toBe('【答案】B')
    expect(q1.topic).toBe('daily_life')

    const attemptCount = (userDb.prepare(`SELECT COUNT(*) AS n FROM attempts`).get() as { n: number }).n
    expect(attemptCount).toBe(1)
    const modelSetting = userDb
      .prepare(`SELECT value FROM settings WHERE key = 'ai.model'`)
      .get() as { value: string }
    expect(modelSetting.value).toBe('custom-model')

    // 4. 重复同步应被签名命中跳过
    const r2 = syncFromSeedDatabase(userDb, seedPath)
    expect(r2.skippedBySignature).toBe(true)
    expect(r2.addedPapers).toBe(0)
  })

  it('syncFromSeedDatabase 在 seed 断句更新（句数减少）时同步更新原文并无损重映射听写记录', () => {
    const tmp2 = mkdtempSync(join(tmpdir(), 'cet-seed-reseg-'))
    const migDir = resolve('src/main/db/migrations')
    const uPath = join(tmp2, 'user.db')
    const sPath = join(tmp2, 'seed.db')
    const udb = openDatabase(uPath)
    const sdb = openDatabase(sPath)
    try {
      runMigrations(udb, migDir)
      runMigrations(sdb, migDir)
      const now = new Date().toISOString()

      for (const db of [udb, sdb]) {
        db.prepare(
          `INSERT INTO papers (id, year, month, set_no, title, level, total_questions, imported_at)
           VALUES (1, 2017, 12, 1, '2017年12月 CET-4 听力', 'CET4', 1, ?)`
        ).run(now)
      }

      // 旧用户库：2 句碎片
      udb
        .prepare(
          `INSERT INTO transcripts (id, paper_id, section, seq, speaker, text_en, text_zh, start_ms, end_ms, aligned)
           VALUES (101, 1, 'A', 1, NULL, 'Addison probably', '艾迪生可能', 1000, 2000, 1),
                  (102, 1, 'A', 2, NULL, 'overheard a conversation.', '无意中听到对话。', 2000, 4000, 1)`
        )
        .run()
      udb
        .prepare(
          `INSERT INTO dictation_results (transcript_id, paper_id, section, input_text, score, passed, created_at)
           VALUES (101, 1, 'A', 'Addison probably', 0.8, 1, ?)`
        )
        .run(now)

      // 新种子库：已合并成 1 条完整句
      sdb
        .prepare(
          `INSERT INTO transcripts (paper_id, section, seq, speaker, text_en, text_zh, start_ms, end_ms, aligned)
           VALUES (1, 'A', 1, NULL, 'Addison probably overheard a conversation.', '艾迪生可能无意中听到对话。', 1000, 4000, 1)`
        )
        .run()
      sdb.close()

      const res = syncFromSeedDatabase(udb, sPath)
      expect(res.filledTranscripts).toBe(1)

      const afterTranscripts = udb
        .prepare(`SELECT id, seq, text_en FROM transcripts WHERE paper_id = 1 ORDER BY seq`)
        .all() as Array<{ id: number; seq: number; text_en: string }>
      expect(afterTranscripts).toHaveLength(1)
      expect(afterTranscripts[0].text_en).toBe('Addison probably overheard a conversation.')

      const afterDict = udb
        .prepare(`SELECT transcript_id, input_text, score FROM dictation_results WHERE paper_id = 1`)
        .all() as Array<{ transcript_id: number; input_text: string; score: number }>
      expect(afterDict).toHaveLength(1)
      expect(afterDict[0].transcript_id).toBe(afterTranscripts[0].id)
      expect(afterDict[0].input_text).toBe('Addison probably')
    } finally {
      udb.close()
      rmSync(tmp2, { recursive: true, force: true })
    }
  })

  it('真实 resources 数据集覆盖 2015-2026 全部 CET4/CET6 听力、作文与翻译', () => {
    const wtPath = resolve('resources/cet6-writing-translation.json')
    expect(existsSync(wtPath)).toBe(true)
    const wt = JSON.parse(readFileSync(wtPath, 'utf8')) as {
      totalSets: number
      sets: Array<{ id: string; level?: string; year: number }>
      strategyGuide: {
        writingRules: string[]
        translationSteps: string[]
        cet4WritingRules?: string[]
        cet4TranslationSteps?: string[]
      }
      vocabGuide: {
        writingReplacements: { verbs: unknown[]; adjectives: unknown[]; nouns: unknown[] }
        connectors: unknown[]
        templates: unknown[]
        translationThemes: unknown[]
      }
    }
    expect(wt.totalSets).toBe(152)
    expect(wt.sets).toHaveLength(152)
    expect(wt.strategyGuide.writingRules.length).toBeGreaterThanOrEqual(5)
    expect(wt.strategyGuide.cet4WritingRules?.length).toBeGreaterThanOrEqual(5)
    expect(wt.strategyGuide.cet4TranslationSteps?.length).toBeGreaterThanOrEqual(5)
    expect(wt.vocabGuide.writingReplacements.verbs.length).toBeGreaterThanOrEqual(20)
    expect(wt.vocabGuide.writingReplacements.adjectives.length).toBeGreaterThanOrEqual(18)
    expect(wt.vocabGuide.writingReplacements.nouns.length).toBeGreaterThanOrEqual(15)
    expect(wt.vocabGuide.connectors.length).toBeGreaterThanOrEqual(5)
    expect(wt.vocabGuide.templates.length).toBeGreaterThanOrEqual(10)
    expect(wt.vocabGuide.translationThemes.length).toBeGreaterThanOrEqual(8)
    const cet4Wt = wt.sets.filter((s) => s.level === 'CET4' || s.id.startsWith('cet4-'))
    const cet6Wt = wt.sets.filter((s) => s.level === 'CET6' || !s.id.startsWith('cet4-'))
    expect(cet4Wt).toHaveLength(76)
    expect(cet6Wt).toHaveLength(76)

    const years4 = new Set(cet4Wt.map((s) => s.year))
    const years6 = new Set(cet6Wt.map((s) => s.year))
    for (let y = 2015; y <= 2026; y++) {
      expect(years4.has(y)).toBe(true)
      expect(years6.has(y)).toBe(true)
    }

    const realSeedPath = resolve('resources/seed.db')
    // resources/seed.db 为 9MB+ 二进制种子库，由 .gitignore (*.db) 排除不入 Git；
    // 本地开发与打包机强制校验，CI 环境缺少该文件时跳过只读库计数检查。
    if (!process.env.CI || existsSync(realSeedPath)) {
      expect(existsSync(realSeedPath)).toBe(true)
      const sdb = new Database(realSeedPath, { readonly: true })
      try {
        const counts = sdb
          .prepare(`SELECT level, COUNT(*) AS cnt FROM papers GROUP BY level`)
          .all() as Array<{ level: string; cnt: number }>
        const byLevel = Object.fromEntries(counts.map((c) => [c.level, c.cnt]))
        expect(byLevel['CET4']).toBe(43)
        expect(byLevel['CET6']).toBe(43)
      } finally {
        sdb.close()
      }
    }
  })
})
