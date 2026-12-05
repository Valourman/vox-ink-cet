/**
 * 批量修复全库 86 套试卷的听力原文断句、Section 单调性与词级时间轴：
 *
 * 1. 26 套 `forced-alignment`（CET-4 2016-12 ~ 2022-12）：
 *    用修复后的 `parseTranscript` 从原始 `*_transcript.txt` 重解析（修复 PDF 折行切断、`A 9-year-old` 误删、
 *    `negotiation:` 误删、引号后断句、复合词行尾连字符），重跑词级对齐，并无损继承原有中文翻译与说话人。
 * 2. 60 套 `asr-transcribe`（全部 CET-6 43 套 + CET-4 2016-06 + 2023-03 ~ 2026-06）：
 *    用 `resegmentTranscript` 重组碎裂片段、修复 Section 单调倒退与非对话误标说话人，并用 `.asr.json` 词级重对齐。
 * 3. 更新 `assets/processed/**\/*.aligned.json`（及 `_parsed/*.json`）和指定数据库（默认 `resources/seed.db` 与 `data/cet6.db`）。
 *
 * 用法：
 *   npx tsx scripts/ingest/repair-transcript-segmentation.ts --dry-run
 *   npx tsx scripts/ingest/repair-transcript-segmentation.ts [--db <path>]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import { openDatabase } from '../../src/main/db/client'
import { runMigrations } from '../../src/main/db/migrator'
import type { SectionCode } from '../../src/shared/types/domain'
import {
  alignTimestamps,
  checkAlignment,
  toAsrWords,
  tokenize,
  type AlignedPayload,
  type AlignMetrics,
  type AsrPayload
} from './align-timestamps'
import { parseTranscript, splitSentences } from './parse-transcript'
import {
  buildResegmentedPayload,
  isDialogueSection,
  type ExamLevel,
  type SentenceSeed
} from './resegment-transcript'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const PROCESSED_DIR = join(ROOT, 'assets', 'processed')
const MIGRATIONS_DIR = join(ROOT, 'src', 'main', 'db', 'migrations')

interface PaperRow {
  id: number
  year: number
  month: number
  setNo: number
  title: string
  level: string
}

interface DbTranscriptRow {
  seq: number
  section: SectionCode
  speaker: string | null
  textEn: string
  textZh: string | null
  startMs: number
  endMs: number
  aligned: number
}

function keyOf(p: { year: number; month: number; setNo: number }): string {
  return `${p.year}-${String(p.month).padStart(2, '0')}-set${p.setNo}`
}

function alignedPathOf(level: ExamLevel, year: number, month: number, setNo: number): string {
  const dir = `${year}-${String(month).padStart(2, '0')}`
  const file = `set${setNo}`
  return level === 'CET4'
    ? join(PROCESSED_DIR, 'cet4', dir, `${file}.aligned.json`)
    : join(PROCESSED_DIR, dir, `${file}.aligned.json`)
}

function rawTranscriptPathOf(level: ExamLevel, year: number, month: number, setNo: number): string {
  const dir = `${year}-${String(month).padStart(2, '0')}`
  const levelDir = level === 'CET4' ? 'cet4' : 'cet6'
  return join(ROOT, 'assets', 'raw', levelDir, dir, `set${setNo}_transcript.txt`)
}

function parsedJsonPathOf(level: ExamLevel, year: number, month: number, setNo: number): string {
  const levelDir = level === 'CET4' ? 'cet4' : 'cet6'
  return join(ROOT, 'assets', 'raw', levelDir, '_parsed', `${keyOf({ year, month, setNo })}.json`)
}

function joinZh(a: string | null, b: string | null): string | null {
  if (!a && !b) return null
  if (!a) return b
  if (!b) return a
  const needSpace = /[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b)
  return needSpace ? `${a} ${b}` : `${a}${b}`
}

function splitZhSentences(textZh: string): string[] {
  return textZh
    .split(/(?<=[。？！][”’）)]*)\s*/)
    .map((s) => s.trim())
    .filter((s) => s !== '')
}

function isValidInheritedZh(textEn: string, textZh: string | null): boolean {
  if (!textZh) return false
  const zh = textZh.replace(/\s+/g, ' ').trim()
  if (!zh || !/[\u4e00-\u9fff]/.test(zh)) return false
  // 句首为闭合标点或末尾缺失正常标点，通常是跨句截断残留
  if (/^[”’」』）)，、。？！；：]/.test(zh)) return false
  if (zh.length >= 6 && !/[。！？…”’"」』）)!?.]$/.test(zh)) return false

  const enWords = (textEn.match(/[A-Za-z]+/g) ?? []).length
  const zhChars = (zh.match(/[\u4e00-\u9fff]/g) ?? []).length
  const ratio = zhChars / Math.max(1, enWords)
  if (enWords >= 8 && ratio < 0.75) return false
  if (enWords >= 5 && ratio > 3.6 && zhChars >= 30) return false
  return true
}

/**
 * 将旧碎片句子的 textZh / speaker 按英文词重合与时间区间映射回重解析后的新句子列表。
 * 防串台原则：当英文重切导致中英句数不匹配、映射有歧义或结果比例异常时，
 * 宁可将受影响句的 textZh 置为 null 待重译，绝不强行错拼相邻句译文。
 */
function inheritZhAndSpeaker(
  newSentences: Array<{
    seq: number
    section: SectionCode
    speaker: string | null
    textEn: string
    startMs: number
    endMs: number
    matched: boolean
  }>,
  oldRows: DbTranscriptRow[],
  level: ExamLevel
): Array<{
  seq: number
  section: SectionCode
  speaker: string | null
  textEn: string
  textZh: string | null
  startMs: number
  endMs: number
  matched: boolean
}> {
  // 预处理旧行：
  // - 若旧行内部跨越句末标点且中英句数严格相等，则 1:1 细拆；
  // - 若旧行英文跨越多句但中文句数不等，无法可靠切分，置 textZh = null 避免整段串台到单一新句。
  const oldPieces: Array<{
    section: SectionCode
    speaker: string | null
    textEn: string
    textZh: string | null
    startMs: number
    endMs: number
    words: Set<string>
  }> = []

  for (const row of oldRows) {
    const enParts = splitSentences(row.textEn)
    const zhParts = row.textZh ? splitZhSentences(row.textZh) : []
    if (enParts.length > 1 && zhParts.length === enParts.length) {
      const span = Math.max(1, row.endMs - row.startMs)
      const totalChars = enParts.reduce((s, p) => s + p.length, 0) || 1
      let cursor = row.startMs
      enParts.forEach((part, idx) => {
        const dur = Math.round((span * part.length) / totalChars)
        const end = idx === enParts.length - 1 ? row.endMs : Math.min(row.endMs, cursor + dur)
        oldPieces.push({
          section: row.section,
          speaker: row.speaker,
          textEn: part,
          textZh: zhParts[idx],
          startMs: cursor,
          endMs: Math.max(end, cursor + 1),
          words: new Set(tokenize(part))
        })
        cursor = end
      })
    } else if (enParts.length > 1) {
      // 中英句数不匹配，丢弃该跨句旧译文（保留 speaker 投票与英文词对齐）
      oldPieces.push({
        section: row.section,
        speaker: row.speaker,
        textEn: row.textEn,
        textZh: null,
        startMs: row.startMs,
        endMs: row.endMs,
        words: new Set(tokenize(row.textEn))
      })
    } else {
      oldPieces.push({
        section: row.section,
        speaker: row.speaker,
        textEn: row.textEn,
        textZh: row.textZh,
        startMs: row.startMs,
        endMs: row.endMs,
        words: new Set(tokenize(row.textEn))
      })
    }
  }

  const newWordSets = newSentences.map((s) => new Set(tokenize(s.textEn)))
  const zhAcc: Array<string | null> = new Array(newSentences.length).fill(null)
  const zhTainted: boolean[] = new Array(newSentences.length).fill(false)
  const spkVote: Array<Map<string, number>> = newSentences.map(() => new Map())

  let searchStart = 0
  for (const piece of oldPieces) {
    if (piece.words.size === 0 && !piece.textZh) continue

    let bestIdx = -1
    let bestScore = 0
    let bestShared = 0
    let secondShared = 0
    // 在单调滑窗内搜索最佳匹配新句（避免远端常见短句串台）
    const limit = Math.min(newSentences.length, searchStart + 12)
    for (let i = Math.max(0, searchStart - 2); i < limit; i++) {
      if (newSentences[i].section !== piece.section) continue
      const targetWords = newWordSets[i]
      let shared = 0
      for (const w of piece.words) {
        if (targetWords.has(w)) shared += 1
      }
      if (shared === 0) continue

      // 时间重叠作为平手决胜加分
      const overlap =
        Math.max(0, Math.min(newSentences[i].endMs, piece.endMs) - Math.max(newSentences[i].startMs, piece.startMs))
      const ratio = shared / Math.max(1, piece.words.size)
      const score = shared * 10 + ratio * 5 + (overlap > 0 ? Math.min(3, overlap / 1000) : 0)
      if (score > bestScore) {
        secondShared = bestShared
        bestScore = score
        bestShared = shared
        bestIdx = i
      } else if (shared > secondShared) {
        secondShared = shared
      }
    }

    if (bestIdx >= 0 && bestScore >= 10) {
      const pieceCoverage = bestShared / Math.max(1, piece.words.size)
      const ambiguousSpan = secondShared >= 3 && pieceCoverage < 0.65
      if (!piece.textZh || ambiguousSpan) {
        // 旧片断译文缺失或跨越多个新句：标记受影响新句为不可靠，宁可留空待重译
        zhTainted[bestIdx] = true
      } else if (!zhTainted[bestIdx]) {
        zhAcc[bestIdx] = joinZh(zhAcc[bestIdx], piece.textZh)
      }
      if (piece.speaker && isDialogueSection(level, newSentences[bestIdx].section)) {
        const curMap = spkVote[bestIdx]
        curMap.set(piece.speaker, (curMap.get(piece.speaker) ?? 0) + piece.textEn.length)
      }
      if (bestIdx > searchStart) searchStart = bestIdx
    }
  }

  return newSentences.map((s, idx) => {
    let speaker = isDialogueSection(level, s.section) ? s.speaker : null
    if (isDialogueSection(level, s.section) && !speaker && spkVote[idx].size > 0) {
      let topSpk: string | null = null
      let topWeight = 0
      for (const [k, v] of spkVote[idx].entries()) {
        if (v > topWeight) {
          topWeight = v
          topSpk = k
        }
      }
      speaker = topSpk
    }
    const candidateZh = zhTainted[idx] ? null : zhAcc[idx]
    return {
      ...s,
      speaker,
      textZh: isValidInheritedZh(s.textEn, candidateZh) ? candidateZh : null
    }
  })
}

function repairPaper(
  db: ReturnType<typeof openDatabase>,
  paper: PaperRow,
  dryRun: boolean
): {
  key: string
  level: ExamLevel
  mode: string
  beforeCount: number
  afterCount: number
  badEndBefore: number
  badEndAfter: number
  wordHitRate: number
  zhPreserved: number
  payload: AlignedPayload
} {
  const level: ExamLevel = paper.level.toUpperCase() === 'CET4' ? 'CET4' : 'CET6'
  const key = keyOf(paper)
  const alignedPath = alignedPathOf(level, paper.year, paper.month, paper.setNo)
  const asrPath = alignedPath.replace(/\.aligned\.json$/, '.asr.json')

  if (!existsSync(alignedPath) || !existsSync(asrPath)) {
    throw new Error(`缺失产物文件：${alignedPath}`)
  }

  const oldAligned = JSON.parse(readFileSync(alignedPath, 'utf8')) as AlignedPayload
  const asr = JSON.parse(readFileSync(asrPath, 'utf8')) as AsrPayload
  const asrWords = toAsrWords(asr.words)

  const dbRows = db
    .prepare(
      `SELECT seq, section, speaker, text_en AS textEn, text_zh AS textZh, start_ms AS startMs, end_ms AS endMs, aligned
         FROM transcripts
        WHERE paper_id = ?
        ORDER BY seq`
    )
    .all(paper.id) as DbTranscriptRow[]

  const beforeRows: DbTranscriptRow[] =
    dbRows.length > 0
      ? dbRows
      : oldAligned.sentences.map((s) => ({
          seq: s.seq,
          section: (s.section || 'A') as SectionCode,
          speaker: s.speaker,
          textEn: s.textEn,
          textZh: s.textZh ?? null,
          startMs: s.startMs,
          endMs: s.endMs,
          aligned: s.matched ? 1 : 0
        }))

  const badEndBefore = beforeRows.filter((r) => !/[.?!…]["'”’)\]]*$/.test(r.textEn.trim())).length

  const paperMeta: AlignedPayload['paper'] = {
    year: paper.year,
    month: paper.month,
    setNo: paper.setNo,
    title: paper.title,
    level,
    durationMs: oldAligned.paper?.durationMs ?? asr.durationMs ?? null
  }

  let newPayload: AlignedPayload

  if (oldAligned.source === 'forced-alignment') {
    const rawTxtPath = rawTranscriptPathOf(level, paper.year, paper.month, paper.setNo)
    if (!existsSync(rawTxtPath)) {
      throw new Error(`找不到原始原文：${rawTxtPath}`)
    }
    const parsedTranscript = parseTranscript(readFileSync(rawTxtPath, 'utf8'))
    const metrics: AlignMetrics = { totalWords: 0, matchedWords: 0, wordHitRate: 0 }
    const aligned = alignTimestamps(
      parsedTranscript.lines.map((l) => l.textEn),
      asrWords,
      { audioDurationMs: asr.durationMs, metrics }
    )
    const stats = checkAlignment(aligned)
    const rawNew = aligned.map((a, idx) => ({
      seq: idx + 1,
      section: (parsedTranscript.lines[idx].section ?? 'A') as SectionCode,
      speaker: parsedTranscript.lines[idx].speaker,
      textEn: a.textEn,
      startMs: a.startMs,
      endMs: a.endMs,
      matched: a.matched
    }))
    const enriched = inheritZhAndSpeaker(rawNew, beforeRows, level)

    newPayload = {
      paper: paperMeta,
      source: oldAligned.source,
      model: oldAligned.model,
      stats: {
        total: stats.total,
        matched: stats.matched,
        matchRate: Number(stats.matchRate.toFixed(3)),
        wordHitRate: Number(metrics.wordHitRate.toFixed(3)),
        medianDurMs: stats.medianDurMs,
        minDurMs: stats.minDurMs,
        maxDurMs: stats.maxDurMs,
        overlaps: stats.overlaps,
        overWarnMs: stats.overWarnMs
      },
      sentences: enriched.map((s) => ({
        seq: s.seq,
        section: s.section,
        speaker: s.speaker,
        textEn: s.textEn,
        ...(s.textZh ? { textZh: s.textZh } : {}),
        startMs: s.startMs,
        endMs: s.endMs,
        matched: s.matched
      }))
    }

    if (!dryRun) {
      const parsedPath = parsedJsonPathOf(level, paper.year, paper.month, paper.setNo)
      if (existsSync(parsedPath)) {
        const parsedJson = JSON.parse(readFileSync(parsedPath, 'utf8')) as {
          transcripts?: unknown[]
        }
        parsedJson.transcripts = parsedTranscript.lines
        writeFileSync(parsedPath, `${JSON.stringify(parsedJson, null, 2)}\n`, 'utf8')
      }
    }
  } else {
    const seeds: SentenceSeed[] = beforeRows.map((r) => ({
      section: r.section,
      speaker: r.speaker,
      textEn: r.textEn,
      textZh: r.textZh,
      startMs: r.startMs,
      endMs: r.endMs
    }))
    newPayload = buildResegmentedPayload(
      paperMeta,
      oldAligned.source,
      oldAligned.model,
      seeds,
      asrWords,
      asr.durationMs
    )
  }

  if (!dryRun) {
    writeFileSync(alignedPath, `${JSON.stringify(newPayload, null, 2)}\n`, 'utf8')
  }

  const badEndAfter = newPayload.sentences.filter(
    (s) => !/[.?!…:]["'”’)\]]*$/.test(s.textEn.trim())
  ).length
  const zhPreserved = newPayload.sentences.filter((s) => Boolean(s.textZh)).length

  return {
    key,
    level,
    mode: oldAligned.source,
    beforeCount: beforeRows.length,
    afterCount: newPayload.sentences.length,
    badEndBefore,
    badEndAfter,
    wordHitRate: newPayload.stats.wordHitRate,
    zhPreserved,
    payload: newPayload
  }
}

function writePaperTranscripts(
  db: Database.Database,
  paperId: number,
  sentences: AlignedPayload['sentences']
): void {
  const del = db.prepare('DELETE FROM transcripts WHERE paper_id = ?')
  const ins = db.prepare(
    `INSERT INTO transcripts
       (paper_id, section, seq, speaker, text_en, text_zh, start_ms, end_ms, aligned, question_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  )
  const tx = db.transaction(() => {
    del.run(paperId)
    for (const s of sentences) {
      ins.run(
        paperId,
        s.section ?? 'A',
        s.seq,
        s.speaker ?? null,
        s.textEn,
        s.textZh ?? null,
        s.startMs,
        s.endMs,
        s.matched ? 1 : 0
      )
    }
  })
  tx()
}

function main(): void {
  const argv = process.argv.slice(2)
  const dryRun = argv.includes('--dry-run')
  const dbIdx = argv.indexOf('--db')
  const dbPaths =
    dbIdx >= 0 && argv[dbIdx + 1]
      ? [resolve(argv[dbIdx + 1])]
      : [join(ROOT, 'resources', 'seed.db'), join(ROOT, 'data', 'cet6.db')].filter((p) =>
          existsSync(p)
        )

  if (dbPaths.length === 0) {
    throw new Error('找不到目标数据库')
  }

  // 以第一个库（resources/seed.db）为基准列出试卷与继承现有翻译/说话人
  const primaryDbPath = dbPaths[0]
  const primaryDb = openDatabase(primaryDbPath)
  runMigrations(primaryDb, MIGRATIONS_DIR)

  const papers = primaryDb
    .prepare(
      `SELECT id, year, month, set_no AS setNo, title, level
         FROM papers
        ORDER BY level, year, month, set_no`
    )
    .all() as PaperRow[]

  console.log(`基准数据库：${primaryDbPath}（${papers.length} 套试卷）`)
  console.log(`同步目标库：${dbPaths.join(', ')}`)
  console.log(dryRun ? '模式：dry-run（只输出校验报告，不修改文件与数据库）\n' : '模式：真实写回\n')

  const results: ReturnType<typeof repairPaper>[] = []
  for (const paper of papers) {
    const res = repairPaper(primaryDb, paper, dryRun)
    results.push(res)
    if (!dryRun) {
      writePaperTranscripts(primaryDb, paper.id, res.payload.sentences)
    }
  }
  primaryDb.close()

  // 同步其余数据库（如 data/cet6.db）
  if (!dryRun && dbPaths.length > 1) {
    for (const extraPath of dbPaths.slice(1)) {
      const extraDb = openDatabase(extraPath)
      runMigrations(extraDb, MIGRATIONS_DIR)
      const findPaper = extraDb.prepare<[string, number, number, number], { id: number }>(
        `SELECT id FROM papers WHERE level = ? AND year = ? AND month = ? AND set_no = ?`
      )
      for (let i = 0; i < papers.length; i++) {
        const p = papers[i]
        const hit = findPaper.get(p.level, p.year, p.month, p.setNo)
        if (hit) {
          writePaperTranscripts(extraDb, hit.id, results[i].payload.sentences)
        }
      }
      extraDb.close()
    }
  }

  const totalBefore = results.reduce((s, r) => s + r.beforeCount, 0)
  const totalAfter = results.reduce((s, r) => s + r.afterCount, 0)
  const badBefore = results.reduce((s, r) => s + r.badEndBefore, 0)
  const badAfter = results.reduce((s, r) => s + r.badEndAfter, 0)
  const minHit = Math.min(...results.map((r) => r.wordHitRate))

  for (const r of results) {
    if (r.mode === 'forced-alignment' || r.badEndAfter > 6 || r.wordHitRate < 0.85) {
      console.log(
        `${r.level} ${r.key.padEnd(13)} [${r.mode.padEnd(16)}] ${String(r.beforeCount).padStart(3)}->${String(r.afterCount).padStart(3)} 句 | badEnd ${String(r.badEndBefore).padStart(2)}->${String(r.badEndAfter).padStart(2)} | hit=${(r.wordHitRate * 100).toFixed(1)}% | zh=${r.zhPreserved}`
      )
    }
  }

  console.log('\n' + '-'.repeat(72))
  console.log(
    `全部 ${results.length} 套汇总：总句数 ${totalBefore} -> ${totalAfter}，缺句末标点数 ${badBefore} -> ${badAfter}，最低词命中 ${(minHit * 100).toFixed(1)}%`
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main()
}
