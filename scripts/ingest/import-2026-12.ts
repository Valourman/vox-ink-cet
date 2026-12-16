#!/usr/bin/env tsx
/**
 * 2026-12 四六级真题采集诊断与自动化入库脚本。
 *
 * 用法：
 *   npx tsx scripts/ingest/import-2026-12.ts --check
 *   npx tsx scripts/ingest/import-2026-12.ts --apply [--level cet4|cet6] [--set 1|2|3] [--db <path>] [--dry-run]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPeaksPayload, decodePcm, PEAK_POINTS } from '../audio/peaks'
import { buildAlignedPayload, formatAlignSummary, type AsrWord } from './align-timestamps'
import { openDatabase } from '../../src/main/db/client'
import { runMigrations } from '../../src/main/db/migrator'
import { createPaperRepository } from '../../src/main/db/repositories/paper.repository'
import type {
  OptionItem,
  PaperUpsertInput,
  QuestionType,
  SectionCode,
  TranscriptUpsertInput
} from '../../src/shared/types/domain'

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const COLLECTED_DIR = join(ROOT, '.tmp', 'collected')
const MIGRATIONS_DIR = join(ROOT, 'src', 'main', 'db', 'migrations')

type Level = 'cet4' | 'cet6'
type SectionType = 'listening' | 'reading'

interface DiagnosticRow {
  level: Level
  section: SectionType
  setNo: number
  completeness: number
  status: string
  missing: string
  readyForApply: boolean
  completeJsonPath?: string
  audioSourcePath?: string
}

interface CompleteListeningPackage {
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  title: string
  audioPath?: string
  questions: Array<{
    qNo: number
    section: SectionCode
    type: QuestionType
    stem: string
    audioStartMs?: number | null
    audioEndMs?: number | null
    answerLabel: 'A' | 'B' | 'C' | 'D'
    options: OptionItem[]
  }>
  transcripts: Array<{
    seq: number
    section: SectionCode
    speaker: string | null
    textEn: string
    startMs?: number | null
    endMs?: number | null
    questionId?: number | null
  }>
  asrWords?: AsrWord[]
}

interface ManifestData {
  exam?: string
  coverage?: {
    writing?: { status?: string; sets?: number[] }
    translation?: { status?: string; sets?: number[] }
    listening?: { status?: string; notes?: string; sets?: Record<string, string>; missingFields?: string[] }
    reading?: { status?: string; notes?: string; sets?: Record<string, string>; missingFields?: string[] }
  }
  rsbenglish?: {
    setMapping?: Record<string, string>
    sets?: Record<
      string,
      {
        mp3?: { file?: string; durationSec?: number }
        docx?: { txtFile?: string; questionsCovered?: string }
      }
    >
  }
}

interface CliOptions {
  mode: 'check' | 'apply'
  levelFilter: Level | null
  setFilter: number | null
  dbPath: string
  dryRun: boolean
}

function defaultDbPath(): string {
  const local = join(ROOT, 'data', 'cet6.db')
  if (existsSync(local)) return local
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
    return join(appData, 'cet6-listening-trainer', 'cet6.db')
  }
  return local
}

function parseCli(argv: string[]): CliOptions {
  const hasApply = argv.includes('--apply')
  const hasCheck = argv.includes('--check')
  if (hasApply && hasCheck) {
    throw new Error('不能同时指定 --check 与 --apply')
  }

  let levelFilter: Level | null = null
  const levelIdx = argv.findIndex((a) => a === '--level')
  if (levelIdx >= 0 && argv[levelIdx + 1]) {
    const raw = argv[levelIdx + 1]!.toLowerCase()
    if (raw !== 'cet4' && raw !== 'cet6') throw new Error(`无效 --level: ${raw}`)
    levelFilter = raw
  }

  let setFilter: number | null = null
  const setIdx = argv.findIndex((a) => a === '--set')
  if (setIdx >= 0 && argv[setIdx + 1]) {
    const n = Number(argv[setIdx + 1])
    if (![1, 2, 3].includes(n)) throw new Error(`无效 --set: ${argv[setIdx + 1]}`)
    setFilter = n
  }

  const dbIdx = argv.findIndex((a) => a === '--db')
  const dbPath = dbIdx >= 0 && argv[dbIdx + 1] ? resolve(argv[dbIdx + 1]!) : defaultDbPath()

  return {
    mode: hasApply ? 'apply' : 'check',
    levelFilter,
    setFilter,
    dbPath,
    dryRun: argv.includes('--dry-run')
  }
}

function readJsonSafe<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T
  } catch {
    return null
  }
}

function findExistingAudio(level: Level, setNo: number, manifest: ManifestData | null): string | null {
  const rawDir = join(ROOT, 'assets', 'raw', level, '2026-12')
  for (const ext of ['.opus', '.m4a', '.mp3']) {
    const candidate = join(rawDir, `set${setNo}${ext}`)
    if (existsSync(candidate)) return candidate
  }

  const collectedDir = join(COLLECTED_DIR, `${level}-2026-12`)
  const rsbMp3 = manifest?.rsbenglish?.sets?.[`set${setNo}`]?.mp3?.file
  if (rsbMp3) {
    const p = join(collectedDir, rsbMp3)
    if (existsSync(p)) return p
  }
  return null
}

function validateCompleteListening(pkg: CompleteListeningPackage): { ok: boolean; score: number; missing: string[] } {
  const missing: string[] = []
  let score = 0

  const hasAudio = Boolean(pkg.audioPath && existsSync(resolve(ROOT, pkg.audioPath)))
  if (hasAudio) score += 20
  else missing.push('audio_assets (.mp3/.m4a/.opus)')

  const hasTranscript = Array.isArray(pkg.transcripts) && pkg.transcripts.length >= 20
  if (hasTranscript) score += 20
  else missing.push('transcripts (完整听力原文)')

  const questions = Array.isArray(pkg.questions) ? pkg.questions : []
  const qNos = new Set(questions.map((q) => q.qNo))
  const missingQ: number[] = []
  const missingOptionsQ: number[] = []
  const missingAnswerQ: number[] = []

  for (let q = 1; q <= 25; q++) {
    if (!qNos.has(q)) {
      missingQ.push(q)
      continue
    }
    const item = questions.find((x) => x.qNo === q)!
    const labels = new Set((item.options ?? []).map((o) => o.label))
    if (!['A', 'B', 'C', 'D'].every((l) => labels.has(l))) {
      missingOptionsQ.push(q)
    }
    if (!['A', 'B', 'C', 'D'].includes(item.answerLabel)) {
      missingAnswerQ.push(q)
    }
  }

  if (missingQ.length === 0) score += 20
  else missing.push(`缺失题干 Q${missingQ.join(',')}`)

  if (missingQ.length === 0 && missingOptionsQ.length === 0) score += 20
  else if (missingOptionsQ.length > 0) missing.push(`缺失四选项 Q${missingOptionsQ.join(',')}`)

  if (missingQ.length === 0 && missingAnswerQ.length === 0) score += 20
  else if (missingAnswerQ.length > 0) missing.push(`缺失答案 Q${missingAnswerQ.join(',')}`)

  return { ok: score === 100 && missing.length === 0, score, missing }
}

function checkListeningSet(level: Level, setNo: number, manifest: ManifestData | null): DiagnosticRow {
  const collectedDir = join(COLLECTED_DIR, `${level}-2026-12`)
  const completeCandidates = [
    join(collectedDir, `set${setNo}_complete.json`),
    join(ROOT, 'assets', 'raw', level, '2026-12', `set${setNo}_complete.json`)
  ]
  for (const path of completeCandidates) {
    const pkg = readJsonSafe<CompleteListeningPackage>(path)
    if (pkg) {
      const v = validateCompleteListening(pkg)
      return {
        level,
        section: 'listening',
        setNo,
        completeness: v.score,
        status: v.ok ? 'READY' : 'INCOMPLETE',
        missing: v.missing.length > 0 ? v.missing.join('; ') : '无（可入库）',
        readyForApply: v.ok,
        completeJsonPath: path,
        audioSourcePath: pkg.audioPath ? resolve(ROOT, pkg.audioPath) : undefined
      }
    }
  }

  const audioFile = findExistingAudio(level, setNo, manifest)

  if (level === 'cet4') {
    const rsbSet = manifest?.rsbenglish?.sets?.[`set${setNo}`]
    const transcriptFile = rsbSet?.docx?.txtFile ? join(collectedDir, 'rsbenglish', rsbSet.docx.txtFile) : null
    const hasTranscript = Boolean(transcriptFile && existsSync(transcriptFile))
    if (setNo === 1) {
      const score = (audioFile ? 20 : 0) + (hasTranscript ? 20 : 0) + 10 // +10 关键词答案速查
      return {
        level,
        section: 'listening',
        setNo,
        completeness: score,
        status: 'PARTIAL',
        missing: 'Q1-25 题干与 A/B/C/D 完整四选项（已有原声 MP3 与双语原文）',
        readyForApply: false,
        audioSourcePath: audioFile ?? undefined
      }
    }
    if (setNo === 2) {
      const score = (audioFile ? 20 : 0) + (hasTranscript ? 15 : 0) + 5
      return {
        level,
        section: 'listening',
        setNo,
        completeness: score,
        status: 'PARTIAL',
        missing: 'Q19-25 原文与速查、Q1-25 题干与 A/B/C/D 完整四选项',
        readyForApply: false,
        audioSourcePath: audioFile ?? undefined
      }
    }
    return {
      level,
      section: 'listening',
      setNo,
      completeness: 0,
      status: 'MISSING',
      missing: '原声 MP3、完整原文、Q1-25 题干/四选项/答案（rsbenglish 暂 404）',
      readyForApply: false
    }
  }

  // CET-6
  const txtPath = join(collectedDir, `listening-set${setNo}.txt`)
  const hasTxt = existsSync(txtPath)
  if (setNo === 1 || setNo === 2) {
    // 已有完整原文 + 1-25 题干 + 1-25 正确答案（缺音频 + 每题其余 3 个干扰选项）
    const score = (hasTxt ? 60 : 0) + (audioFile ? 20 : 0)
    return {
      level,
      section: 'listening',
      setNo,
      completeness: score,
      status: 'PARTIAL',
      missing: `${audioFile ? '' : '音频文件(.mp3/.m4a/.opus); '}Q1-25 每题其余 3 个干扰选项`,
      readyForApply: false,
      audioSourcePath: audioFile ?? undefined
    }
  }
  return {
    level,
    section: 'listening',
    setNo,
    completeness: 0,
    status: 'MISSING',
    missing: '音频文件、完整原文、Q1-25 题干/四选项/答案',
    readyForApply: false
  }
}

interface ReadingCheckPayload {
  passages?: Array<{
    sectionCode?: string
    paragraphs?: Array<{ label?: string; textEn?: string }>
    wordBank?: Array<{ label?: string; word?: string }>
    questions?: Array<{
      qNo?: number
      stem?: string
      options?: Array<{ label?: string; content?: string }>
      answerLabel?: string
    }>
  }>
}

function validateReadingJson(data: ReadingCheckPayload): { ok: boolean; score: number; missing: string[] } {
  const passages = data.passages ?? []
  const missing: string[] = []
  let score = 0

  const secA = passages.find((p) => p.sectionCode === 'A')
  const secAOk =
    Boolean(secA) &&
    (secA!.wordBank?.length ?? 0) === 15 &&
    (secA!.questions?.length ?? 0) === 10 &&
    (secA!.paragraphs?.some((p) => (p.textEn ?? '').includes('{{26}}')) ?? false)
  if (secAOk) score += 25
  else missing.push('Section A (Q26-35 完整短文/15词库/答案)')

  const secB = passages.find((p) => p.sectionCode === 'B')
  const secBOk = Boolean(secB) && (secB!.paragraphs?.length ?? 0) >= 10 && (secB!.questions?.length ?? 0) === 10
  if (secBOk) score += 25
  else missing.push('Section B (Q36-45 完整段落/题干/答案)')

  const secC1 = passages.find((p) => p.sectionCode === 'C1')
  const secC1Ok =
    Boolean(secC1) &&
    (secC1!.paragraphs?.length ?? 0) >= 3 &&
    (secC1!.questions?.length ?? 0) === 5 &&
    secC1!.questions!.every((q) => (q.options?.length ?? 0) === 4 && Boolean(q.answerLabel))
  if (secC1Ok) score += 25
  else missing.push('Section C1 (Q46-50 完整正文/四选项/答案)')

  const secC2 = passages.find((p) => p.sectionCode === 'C2')
  const secC2Ok =
    Boolean(secC2) &&
    (secC2!.paragraphs?.length ?? 0) >= 3 &&
    (secC2!.questions?.length ?? 0) === 5 &&
    secC2!.questions!.every((q) => (q.options?.length ?? 0) === 4 && Boolean(q.answerLabel))
  if (secC2Ok) score += 25
  else missing.push('Section C2 (Q51-55 完整正文/四选项/答案)')

  return { ok: score === 100 && missing.length === 0, score, missing }
}

function checkReadingSet(level: Level, setNo: number, manifest: ManifestData | null): DiagnosticRow {
  const readingJson = join(COLLECTED_DIR, `reading-${level}`, `2026-12-set${setNo}.json`)
  const parsed = readJsonSafe<ReadingCheckPayload>(readingJson)
  if (parsed) {
    const v = validateReadingJson(parsed)
    return {
      level,
      section: 'reading',
      setNo,
      completeness: v.score,
      status: v.ok ? 'READY' : 'INCOMPLETE',
      missing: v.missing.length > 0 ? v.missing.join('; ') : '无（可入库）',
      readyForApply: v.ok,
      completeJsonPath: readingJson
    }
  }

  const qqPath = join(COLLECTED_DIR, `${level}-2026-12`, 'qqstudent-3sets.txt')
  const hasQq = existsSync(qqPath)
  const setNote = manifest?.coverage?.reading?.sets?.[`set${setNo}`]
  const missingFields = manifest?.coverage?.reading?.missingFields?.join(', ')

  if (hasQq) {
    return {
      level,
      section: 'reading',
      setNo,
      completeness: 35,
      status: 'PARTIAL',
      missing:
        missingFields ??
        'Q26-35 完整文章与15词词库; Q36-45 完整段落正文; Q46-55 完整正文与四选项干扰项',
      readyForApply: false
    }
  }

  return {
    level,
    section: 'reading',
    setNo,
    completeness: 0,
    status: 'MISSING',
    missing: setNote ?? '完整阅读真题与答案',
    readyForApply: false
  }
}

function printDiagnosticTable(rows: DiagnosticRow[]): void {
  const header = ['Level', 'Type', 'Set', 'Score', 'Status', 'Missing / Notes']
  const data = rows.map((r) => [
    r.level.toUpperCase(),
    r.section,
    `set${r.setNo}`,
    `${r.completeness}%`,
    r.status,
    r.missing
  ])

  const widths = header.map((h, i) => Math.max(h.length, ...data.map((d) => d[i]!.length)))
  const fmt = (cols: string[]) => cols.map((c, i) => c.padEnd(widths[i]!)).join(' | ')

  console.log('\n=== 2026-12 四六级真题完整度诊断表 ===')
  console.log(fmt(header))
  console.log(widths.map((w) => '-'.repeat(w)).join('-+-'))
  for (const row of data) {
    console.log(fmt(row))
  }
}

function probeDurationMs(filePath: string): number {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'quiet', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf8' }
  ).trim()
  const sec = Number(out)
  if (!Number.isFinite(sec) || sec <= 0) {
    throw new Error(`无法读取音频时长：${filePath} (${out})`)
  }
  return Math.round(sec * 1000)
}

function transcodeToOpus(srcAudio: string, destOpus: string): number {
  mkdirSync(join(destOpus, '..'), { recursive: true })
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-y',
      '-i',
      srcAudio,
      '-ac',
      '1',
      '-ar',
      '48000',
      '-c:a',
      'libopus',
      '-b:a',
      '24k',
      '-application',
      'voip',
      '-vbr',
      'off',
      destOpus
    ],
    { stdio: 'inherit' }
  )
  const outMs = probeDurationMs(destOpus)
  const srcMs = probeDurationMs(srcAudio)
  if (Math.abs(outMs - srcMs) > 100) {
    console.warn(`[2026-12] ⚠ 容器头时长差 ${Math.abs(outMs - srcMs)}ms，请确认真实 PCM 解码时长匹配`)
  }
  return outMs
}

function applyListeningSet(row: DiagnosticRow, options: CliOptions): boolean {
  if (!row.completeJsonPath) return false
  const pkg = readJsonSafe<CompleteListeningPackage>(row.completeJsonPath)
  if (!pkg) return false

  const srcAudio = row.audioSourcePath ?? (pkg.audioPath ? resolve(ROOT, pkg.audioPath) : null)
  if (!srcAudio || !existsSync(srcAudio)) {
    console.log(`[apply] 跳过 ${row.level} set${row.setNo}：音频文件不存在`)
    return false
  }

  const destOpus = join(ROOT, 'assets', 'raw', row.level, '2026-12', `set${row.setNo}.opus`)
  console.log(`[apply] 处理 ${row.level.toUpperCase()} 2026-12 set${row.setNo} ...`)

  if (options.dryRun) {
    console.log(`  [dry-run] 将转码 ${srcAudio} -> ${destOpus}，对齐时间戳并写入 ${options.dbPath}`)
    return true
  }

  const durationMs = srcAudio === destOpus ? probeDurationMs(destOpus) : transcodeToOpus(srcAudio, destOpus)
  const pcm = decodePcm(destOpus)
  const peaksPayload = buildPeaksPayload(pcm, PEAK_POINTS)

  let alignedSentences: TranscriptUpsertInput[]
  const allHaveTs = pkg.transcripts.every((t) => typeof t.startMs === 'number' && typeof t.endMs === 'number')
  if (allHaveTs) {
    alignedSentences = pkg.transcripts.map((t) => ({
      seq: t.seq,
      section: t.section,
      speaker: t.speaker,
      textEn: t.textEn,
      startMs: t.startMs!,
      endMs: t.endMs!,
      questionId: t.questionId ?? null
    }))
  } else {
    if (!Array.isArray(pkg.asrWords) || pkg.asrWords.length === 0) {
      throw new Error(
        `${row.level} set${row.setNo} 缺少句级时间戳且未提供 asrWords，请先运行 ASR 词级识别后再 --apply`
      )
    }
    const alignResult = buildAlignedPayload(
      {
        paper: { year: pkg.year, month: pkg.month, setNo: pkg.setNo, durationMs },
        transcripts: pkg.transcripts.map((t) => ({
          seq: t.seq,
          section: t.section,
          speaker: t.speaker,
          textEn: t.textEn
        }))
      },
      { durationMs, words: pkg.asrWords }
    )
    for (const line of formatAlignSummary(`${row.level.toUpperCase()} 2026-12 set${row.setNo}`, alignResult)) {
      console.log(`  ${line}`)
    }
    alignedSentences = alignResult.payload.sentences.map((s) => ({
      seq: s.seq,
      section: s.section as SectionCode,
      speaker: s.speaker,
      textEn: s.textEn,
      startMs: s.startMs,
      endMs: s.endMs,
      questionId: null
    }))
  }

  const db = openDatabase(options.dbPath)
  try {
    runMigrations(db, MIGRATIONS_DIR)
    const repo = createPaperRepository(db)
    const input: PaperUpsertInput = {
      paper: {
        year: pkg.year,
        month: pkg.month,
        setNo: pkg.setNo,
        title: pkg.title,
        level: pkg.level,
        durationMs
      },
      audio: {
        filePath: `2026-12/set${row.setNo}.opus`,
        format: 'opus',
        durationMs,
        sampleRate: 48000,
        channels: 1,
        peaks: peaksPayload.peaks
      },
      questions: pkg.questions.map((q) => ({
        qNo: q.qNo,
        section: q.section,
        type: q.type,
        stem: q.stem,
        stemSource: 'printed',
        audioStartMs: q.audioStartMs ?? null,
        audioEndMs: q.audioEndMs ?? null,
        answerLabel: q.answerLabel,
        options: q.options
      })),
      transcripts: alignedSentences
    }
    repo.upsert(input)
    console.log(`  [db] 已写入 ${options.dbPath}: ${pkg.level} 2026-12 set${row.setNo}`)
  } finally {
    db.close()
  }

  return true
}

function main(): void {
  const options = parseCli(process.argv.slice(2))
  const levels: Level[] = options.levelFilter ? [options.levelFilter] : ['cet4', 'cet6']
  const sets = options.setFilter ? [options.setFilter] : [1, 2, 3]

  const rows: DiagnosticRow[] = []
  for (const level of levels) {
    const manifest = readJsonSafe<ManifestData>(join(COLLECTED_DIR, `${level}-2026-12`, 'manifest.json'))
    for (const setNo of sets) {
      rows.push(checkListeningSet(level, setNo, manifest))
    }
    for (const setNo of sets) {
      rows.push(checkReadingSet(level, setNo, manifest))
    }

    const wt = manifest?.coverage
    console.log(
      `[${level.toUpperCase()}] 写译状态：writing=${wt?.writing?.status ?? 'unknown'} (${(wt?.writing?.sets ?? []).join(',')}), translation=${wt?.translation?.status ?? 'unknown'} (${(wt?.translation?.sets ?? []).join(',')})`
    )
  }

  printDiagnosticTable(rows)

  if (options.mode === 'check') {
    const readyCount = rows.filter((r) => r.readyForApply).length
    console.log(`\n[check] 检查完成：共 ${rows.length} 项，达到 100% 可入库 ${readyCount} 项。`)
    return
  }

  const readyRows = rows.filter((r) => r.readyForApply)
  if (readyRows.length === 0) {
    console.log('\n[apply] 当前没有达到 100% 完整度的套卷，已安全跳过入库与种子库导出。')
    return
  }

  let appliedListening = 0
  let appliedReading = 0

  for (const row of readyRows) {
    if (row.section === 'listening') {
      if (applyListeningSet(row, options)) appliedListening++
    } else if (row.section === 'reading') {
      appliedReading++
    }
  }

  if (appliedReading > 0 && !options.dryRun) {
    console.log('[apply] 检测到完整阅读套卷，刷新 resources/reading-bank.json ...')
    execFileSync('npx', ['tsx', join(ROOT, 'scripts', 'ingest', 'import-reading.ts')], {
      stdio: 'inherit',
      shell: true
    })
  }

  if (appliedListening > 0 && !options.dryRun) {
    console.log('[apply] 导出纯净非 WAL seed.db ...')
    execFileSync('node', [join(ROOT, 'scripts', 'export-seed-db.mjs'), '--source', options.dbPath], {
      stdio: 'inherit'
    })
    execFileSync('node', [join(ROOT, 'scripts', 'check-assets.mjs')], { stdio: 'inherit' })
    execFileSync('node', [join(ROOT, 'scripts', 'audio', 'check-audio-coverage.mjs')], { stdio: 'inherit' })
  }
}

main()
