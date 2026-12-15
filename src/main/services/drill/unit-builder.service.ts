/**
 * 听力篇章单元切分、自然分段与【定位】证据窗反链纯函数引擎。
 *
 * 严格遵守 ESLint 分层禁令：本文件位于 services 层，严禁 import
 * better-sqlite3 / drizzle-orm / db/index / db/schema。
 * 所有入参均由上层仓储装配自 @shared/types/section-drill。
 */
import {
  locateBestEvidenceSpan,
  parseExplanation,
  tokenizeEnglishWords,
  type EvidenceSpanCandidate
} from '../../../shared/explanation-parser'
import {
  getSectionQuestionType,
  type ExamLevel,
  type QuestionType,
  type SectionCode,
  type TranscriptLine
} from '../../../shared/types/domain'
import type { TopicCode } from '../../../shared/topics'
import {
  formatUnitKey,
  type BuiltListeningUnit,
  type BuiltUnitQuestion,
  type EvidenceWindow,
  type QuestionSubType,
  type TranscriptParagraph,
  type UnitBuilderPaperInput,
  type UnitBuilderQuestionInput,
  type UnitBuilderTranscriptInput
} from '../../../shared/types/section-drill'

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  'twenty-one': 21,
  'twenty-two': 22,
  'twenty-three': 23,
  'twenty-four': 24,
  'twenty-five': 25
}

/** 默认每节期望单元数与兜底题组划分 */
const EXPECTED_UNIT_COUNT: Record<ExamLevel, Record<SectionCode, number>> = {
  CET6: { A: 2, B: 2, C: 3 },
  CET4: { A: 3, B: 2, C: 3 }
}

const FALLBACK_GROUP_SIZES: Record<ExamLevel, Record<SectionCode, number[]>> = {
  CET6: { A: [4, 4], B: [3, 4], C: [3, 3, 4] },
  CET4: { A: [2, 2, 3], B: [4, 4], C: [3, 3, 4] }
}

/** 识别 Section 开头/末尾导语行 */
const DIRECTIONS_LINE_RE =
  /^\s*(?:Section\s+[ABC]\.?|Directions\s*:?|In\s+this\s+section\b|At\s+the\s+end\s+of\s+each\b|Both\s+the\s+(?:conversation|passage|news|recording)\b|The\s+(?:recordings?|passages?|news\s+reports?|conversations?)\s+will\s+be\s+(?:played|spoken)\s+only\s+once\b|After\s+you\s+hear\s+a\s+question\b|Then\s+mark\s+the\s+corresponding\s+letter\b|Now\s+let'?s\s+begin\b|This\s+is\s+the\s+end\s+of\s+listening\b)/i

/** 识别单元标头行（如 Conversation 1 / Passage 2 / Recording one / Recording to[2] / Conversation when[1]） */
const UNIT_HEADER_RE =
  /^\s*(?:News\s+Report|Conversation|Passage|Recording|Talk|Lecture)\s+(?:(\d+)|(one|two|three|four)\b|(to|too|when)(?=\s*[.:!?]|\s*$))/i

/** 识别读题导语行（如 Questions 1 to 4 are based on... / Questions 5-8 are based on...） */
const QUESTIONS_RANGE_RE =
  /Questions?\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:-\w+)?)\s*(?:to|through|and|[-–—])\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:-\w+)?)\s+are\s+based\s+on/i

/** 识别单题朗读标头行（如 Question 1. / Questions 16.） */
const SINGLE_QUESTION_HEADER_RE = /^\s*Questions?\s+(\d+)\s*[.:]?$/i

/** 识别单题朗读标头 + 题干合并行（如 Question 1. What does...） */
const SINGLE_QUESTION_PREFIX_RE = /^\s*Questions?\s+(\d+)\s*[.:]\s+/i

function parseNumToken(raw: string): number | null {
  const lower = raw.trim().toLowerCase()
  if (/^\d+$/.test(lower)) return Number(lower)
  return NUMBER_WORDS[lower] ?? null
}

function isDirectionsLine(text: string): boolean {
  return DIRECTIONS_LINE_RE.test(text.trim())
}

const HEADER_ASR_WORDS: Record<string, number> = {
  when: 1,
  to: 2,
  too: 2
}

function parseUnitHeaderNo(text: string): number | null {
  const m = text.trim().match(UNIT_HEADER_RE)
  if (!m) return null
  const token = m[1] ?? m[2] ?? m[3]
  if (!token) return null
  const lower = token.trim().toLowerCase()
  return HEADER_ASR_WORDS[lower] ?? parseNumToken(lower)
}

function isPureUnitHeaderLine(text: string): boolean {
  const trimmed = text.trim()
  return /^(?:News\s+Report|Conversation|Passage|Recording|Talk|Lecture)\s+(?:\d+|one|two|three|four|to|too|when)\s*[.:]?$/i.test(
    trimmed
  )
}

function parseQuestionsRange(text: string): { fromQNo: number; toQNo: number } | null {
  const m = text.match(QUESTIONS_RANGE_RE)
  if (!m) return null
  const fromQNo = parseNumToken(m[1]!)
  const toQNo = parseNumToken(m[2]!)
  if (fromQNo === null || toQNo === null || fromQNo > toQNo) return null
  return { fromQNo, toQNo }
}

function parseQuestionHeaderNo(text: string): number | null {
  const trimmed = text.trim()
  const m1 = trimmed.match(SINGLE_QUESTION_HEADER_RE)
  if (m1) return Number(m1[1])
  const m2 = trimmed.match(SINGLE_QUESTION_PREFIX_RE)
  if (m2) return Number(m2[1])
  return null
}

/** 策略 1：按题目共享时间窗分组（覆盖全部 43 套 CET-4 + 19 套 CET-6 整篇区间卷，含 paper_id=78 NULL 组） */
function tryGroupBySharedAudioWindow(
  questions: UnitBuilderQuestionInput[],
  expectedCount: number
): UnitBuilderQuestionInput[][] | null {
  if (questions.length === 0) return null
  const groups: UnitBuilderQuestionInput[][] = []
  let prevKey: string | null = null

  for (const q of questions) {
    const key =
      q.audioStartMs !== null && q.audioEndMs !== null
        ? `${q.audioStartMs}:${q.audioEndMs}`
        : 'NULL'
    if (key === prevKey && groups.length > 0) {
      groups[groups.length - 1]!.push(q)
    } else {
      groups.push([q])
      prevKey = key
    }
  }

  if (groups.length !== expectedCount) return null
  if (groups.some((g) => g.length < 2)) return null
  // 至少有一组具备真实整篇区间（>15s）才算共享整篇时间窗
  const hasLongWindow = groups.some((g) => {
    const first = g[0]!
    return (
      first.audioStartMs !== null &&
      first.audioEndMs !== null &&
      first.audioEndMs - first.audioStartMs >= 15_000
    )
  })
  return hasLongWindow ? groups : null
}

/** 策略 2：从 transcripts 的 `Questions X to Y are based on...` 精确提取每篇题号范围 */
function tryGroupByTranscriptQuestionRanges(
  questions: UnitBuilderQuestionInput[],
  transcripts: UnitBuilderTranscriptInput[],
  expectedCount: number
): UnitBuilderQuestionInput[][] | null {
  if (questions.length === 0) return null
  const minQNo = questions[0]!.qNo
  const maxQNo = questions[questions.length - 1]!.qNo

  const ranges: Array<{ fromQNo: number; toQNo: number }> = []
  const seen = new Set<string>()
  for (const t of transcripts) {
    const r = parseQuestionsRange(t.textEn)
    if (!r) continue
    if (r.fromQNo < minQNo || r.toQNo > maxQNo) continue
    const key = `${r.fromQNo}-${r.toQNo}`
    if (seen.has(key)) continue
    seen.add(key)
    ranges.push(r)
  }

  if (ranges.length === 0) return null
  ranges.sort((a, b) => a.fromQNo - b.fromQNo)

  // 补齐缺失的头部或尾部区间（例如某套卷只有第 1 篇或第 2 篇被识别出 Questions X to Y）
  const completeRanges: Array<{ fromQNo: number; toQNo: number }> = []
  let cursor = minQNo
  for (const r of ranges) {
    if (r.fromQNo > cursor) {
      completeRanges.push({ fromQNo: cursor, toQNo: r.fromQNo - 1 })
    }
    if (r.fromQNo >= cursor) {
      completeRanges.push(r)
      cursor = r.toQNo + 1
    }
  }
  if (cursor <= maxQNo) {
    completeRanges.push({ fromQNo: cursor, toQNo: maxQNo })
  }

  if (completeRanges.length !== expectedCount) return null

  const groups = completeRanges.map((r) =>
    questions.filter((q) => q.qNo >= r.fromQNo && q.qNo <= r.toQNo)
  )
  const totalAssigned = groups.reduce((acc, g) => acc + g.length, 0)
  if (totalAssigned !== questions.length || groups.some((g) => g.length < 2)) {
    return null
  }
  return groups
}

/** 策略 3：根据单元标头行时间戳将单题归属到最近的单元 */
function tryGroupByHeaderTimestamps(
  questions: UnitBuilderQuestionInput[],
  transcripts: UnitBuilderTranscriptInput[],
  expectedCount: number
): UnitBuilderQuestionInput[][] | null {
  const headers = transcripts.filter((t) => parseUnitHeaderNo(t.textEn) !== null)
  if (headers.length < expectedCount) return null

  // 取前 expectedCount 个按时间排序的标头
  const unitHeaders = headers.slice(0, expectedCount)
  const groups: UnitBuilderQuestionInput[][] = Array.from({ length: expectedCount }, () => [])

  for (const q of questions) {
    if (q.audioStartMs === null) return null
    let chosenIdx = 0
    for (let i = 0; i < unitHeaders.length; i++) {
      if (unitHeaders[i]!.startMs <= q.audioStartMs) {
        chosenIdx = i
      }
    }
    groups[chosenIdx]!.push(q)
  }

  if (groups.some((g) => g.length < 2)) return null
  return groups
}

/** 策略 4：按官方标准题数兜底分组 */
function groupByFallbackSizes(
  questions: UnitBuilderQuestionInput[],
  level: ExamLevel,
  section: SectionCode
): UnitBuilderQuestionInput[][] {
  const sizes = FALLBACK_GROUP_SIZES[level][section]
  const groups: UnitBuilderQuestionInput[][] = []
  let offset = 0
  for (let i = 0; i < sizes.length && offset < questions.length; i++) {
    const isLast = i === sizes.length - 1
    const slice = isLast
      ? questions.slice(offset)
      : questions.slice(offset, offset + sizes[i]!)
    if (slice.length > 0) groups.push(slice)
    offset += slice.length
  }
  return groups
}

function groupSectionQuestions(
  questions: UnitBuilderQuestionInput[],
  transcripts: UnitBuilderTranscriptInput[],
  level: ExamLevel,
  section: SectionCode
): { groups: UnitBuilderQuestionInput[][]; isSharedWindowMode: boolean } {
  const expectedCount = EXPECTED_UNIT_COUNT[level][section]

  const byShared = tryGroupBySharedAudioWindow(questions, expectedCount)
  if (byShared) {
    return { groups: byShared, isSharedWindowMode: true }
  }

  const byRanges = tryGroupByTranscriptQuestionRanges(questions, transcripts, expectedCount)
  if (byRanges) {
    return { groups: byRanges, isSharedWindowMode: false }
  }

  const byHeaders = tryGroupByHeaderTimestamps(questions, transcripts, expectedCount)
  if (byHeaders) {
    return { groups: byHeaders, isSharedWindowMode: false }
  }

  return {
    groups: groupByFallbackSizes(questions, level, section),
    isSharedWindowMode: false
  }
}

/** 过滤掉 Section 开头导语以及末尾串入的下一 Section 导语 */
function trimSectionDirections(
  transcripts: UnitBuilderTranscriptInput[]
): UnitBuilderTranscriptInput[] {
  if (transcripts.length === 0) return []

  // 从头部跳过 Directions（一旦遇到单元标头或非导语正文就停止）
  let startIdx = 0
  while (startIdx < transcripts.length) {
    const text = transcripts[startIdx]!.textEn
    if (parseUnitHeaderNo(text) !== null) break
    if (isDirectionsLine(text)) {
      startIdx += 1
      continue
    }
    break
  }

  // 从尾部剔除串入的下一 Section Directions（如 2024-06#1 Section A 末尾出现 "In this section, you will hear two passages."）
  let endIdx = transcripts.length - 1
  while (endIdx >= startIdx && isDirectionsLine(transcripts[endIdx]!.textEn)) {
    endIdx -= 1
  }

  return transcripts.slice(startIdx, endIdx + 1)
}

function toTranscriptLine(t: UnitBuilderTranscriptInput): TranscriptLine {
  return {
    id: t.id,
    seq: t.seq,
    speaker: t.speaker,
    textEn: t.textEn,
    textZh: t.textZh,
    startMs: t.startMs,
    endMs: t.endMs,
    questionId: t.questionId,
    aligned: t.aligned
  }
}

/** 找出单元内属于正文的原文行（排除纯标头与读题干行） */
function extractBodyTranscripts(
  unitTranscripts: TranscriptLine[],
  bodyEndMs: number
): TranscriptLine[] {
  const body = unitTranscripts.filter((line) => {
    if (line.startMs >= bodyEndMs) return false
    if (isPureUnitHeaderLine(line.textEn)) return false
    if (isDirectionsLine(line.textEn)) return false
    if (parseQuestionsRange(line.textEn) !== null) return false
    if (parseQuestionHeaderNo(line.textEn) !== null) return false
    return true
  })
  return body.length > 0 ? body : unitTranscripts
}

interface UnitEvidenceCandidate {
  span: EvidenceSpanCandidate
  lines: TranscriptLine[]
  anchorStartMs: number
}

function buildEvidenceWindowFromCandidate(
  cand: UnitEvidenceCandidate,
  questionType: QuestionType
): EvidenceWindow {
  const { span, lines } = cand
  const anchor = lines[span.anchorIndex]!
  const evidenceTranscriptIds = lines
    .slice(span.startIndex, span.endIndex + 1)
    .map((l) => l.id)
  const anchorStartMs = lines[span.startIndex]!.startMs
  const anchorEndMs = Math.max(lines[span.endIndex]!.endMs, anchorStartMs)

  let winStart = span.startIndex
  let winEnd = span.endIndex

  if (questionType === 'long_conversation') {
    const maxCtxMs = 24_000
    if (winStart > 0) {
      const prev = lines[winStart - 1]!
      const isTriggerQuestion =
        prev.speaker !== lines[winStart]!.speaker || prev.textEn.trim().endsWith('?')
      if (isTriggerQuestion && lines[winEnd]!.endMs - prev.startMs <= maxCtxMs) {
        winStart -= 1
      }
    }
    if (winEnd + 1 < lines.length) {
      const next = lines[winEnd + 1]!
      if (winEnd - winStart + 1 < 4 && next.endMs - lines[winStart]!.startMs <= maxCtxMs) {
        winEnd += 1
      }
    }
  } else {
    const maxCtxMs = 28_000
    if (winStart > 0 && lines[winEnd]!.endMs - lines[winStart - 1]!.startMs <= maxCtxMs) {
      winStart -= 1
    }
    if (winEnd + 1 < lines.length && lines[winEnd + 1]!.endMs - lines[winStart]!.startMs <= maxCtxMs) {
      winEnd += 1
    }
  }

  return {
    anchorTranscriptId: anchor.id,
    evidenceTranscriptIds,
    anchorStartMs,
    anchorEndMs,
    startMs: lines[winStart]!.startMs,
    endMs: Math.max(lines[winEnd]!.endMs, anchorEndMs)
  }
}

/**
 * 单元级单调顺次消歧并生成每题完整 EvidenceWindow：
 * - 优先在 bodyTranscripts 中搜索；若 isAligned=true 但未命中，则在 unitTranscripts（排除读题行）兜底搜索；
 * - 多候选分差 <= 0.08 时，通过动态规划优先满足单元内题号单调递增。
 */
function deriveUnitEvidenceWindows(
  questions: Array<{ parsedExplanation: BuiltUnitQuestion['parsedExplanation'] }>,
  bodyTranscripts: TranscriptLine[],
  unitTranscripts: TranscriptLine[],
  questionType: QuestionType
): Array<EvidenceWindow | null> {
  if (questions.length === 0) return []

  const bodyTexts = bodyTranscripts.map((t) => t.textEn)
  const fallbackLines = unitTranscripts.filter(
    (line) =>
      !isPureUnitHeaderLine(line.textEn) &&
      !isDirectionsLine(line.textEn) &&
      parseQuestionsRange(line.textEn) === null &&
      parseQuestionHeaderNo(line.textEn) === null
  )
  const fallbackTexts = fallbackLines.map((t) => t.textEn)

  const perQuestionCandidates: UnitEvidenceCandidate[][] = questions.map((q) => {
    const parsed = q.parsedExplanation
    if (!parsed || !parsed.isAligned || !parsed.locateEn) return []

    const isValidCand = (c: EvidenceSpanCandidate): boolean =>
      c.score >= 0.25 || c.recall >= 0.35

    const bodyRes = locateBestEvidenceSpan(parsed.locateEn, bodyTexts, {
      maxSpan: 4,
      maxCandidates: 5
    })
    const validBody = bodyRes.candidates.filter(isValidCand)
    if (validBody.length > 0) {
      return validBody.map((span) => ({
        span,
        lines: bodyTranscripts,
        anchorStartMs: bodyTranscripts[span.anchorIndex]!.startMs
      }))
    }

    if (fallbackLines.length > 0) {
      const fbRes = locateBestEvidenceSpan(parsed.locateEn, fallbackTexts, {
        maxSpan: 4,
        maxCandidates: 5
      })
      const validFb = fbRes.candidates.filter(isValidCand)
      const pickedFb =
        validFb.length > 0
          ? validFb
          : fbRes.bestCandidate && fbRes.bestCandidate.matchedContentCount >= 2
            ? [fbRes.bestCandidate]
            : []
      if (pickedFb.length > 0) {
        return pickedFb.map((span) => ({
          span,
          lines: fallbackLines,
          anchorStartMs: fallbackLines[span.anchorIndex]!.startMs
        }))
      }
    }

    return []
  })

  // 提取有候选的题目索引，使用 DP 求满足单调递增优先的最佳候选组合（分差 <= 0.08 优先单调）
  const activeIndices = perQuestionCandidates
    .map((cands, idx) => (cands.length > 0 ? idx : -1))
    .filter((idx) => idx >= 0)

  const chosenCandidate = new Map<number, UnitEvidenceCandidate>()
  if (activeIndices.length === 1) {
    const idx = activeIndices[0]!
    chosenCandidate.set(idx, perQuestionCandidates[idx]![0]!)
  } else if (activeIndices.length > 1) {
    const INVERSION_PENALTY = 0.085
    const dp: number[][] = []
    const parent: number[][] = []

    const firstIdx = activeIndices[0]!
    dp.push(perQuestionCandidates[firstIdx]!.map((c) => c.span.score))
    parent.push(perQuestionCandidates[firstIdx]!.map(() => -1))

    for (let step = 1; step < activeIndices.length; step++) {
      const qIdx = activeIndices[step]!
      const prevQIdx = activeIndices[step - 1]!
      const curCands = perQuestionCandidates[qIdx]!
      const prevCands = perQuestionCandidates[prevQIdx]!
      const prevDp = dp[step - 1]!

      const curDp: number[] = []
      const curParent: number[] = []
      for (let k = 0; k < curCands.length; k++) {
        let bestTotal = -Infinity
        let bestP = 0
        for (let p = 0; p < prevCands.length; p++) {
          const isInversion = curCands[k]!.anchorStartMs < prevCands[p]!.anchorStartMs
          const total =
            prevDp[p]! + curCands[k]!.span.score - (isInversion ? INVERSION_PENALTY : 0)
          if (total > bestTotal) {
            bestTotal = total
            bestP = p
          }
        }
        curDp.push(bestTotal)
        curParent.push(bestP)
      }
      dp.push(curDp)
      parent.push(curParent)
    }

    const lastStep = activeIndices.length - 1
    let bestK = 0
    for (let k = 1; k < dp[lastStep]!.length; k++) {
      if (dp[lastStep]![k]! > dp[lastStep]![bestK]!) {
        bestK = k
      }
    }
    for (let step = lastStep; step >= 0; step--) {
      const qIdx = activeIndices[step]!
      chosenCandidate.set(qIdx, perQuestionCandidates[qIdx]![bestK]!)
      bestK = parent[step]![bestK]!
    }
  }

  return questions.map((_, idx) => {
    const cand = chosenCandidate.get(idx)
    return cand ? buildEvidenceWindowFromCandidate(cand, questionType) : null
  })
}

/** 基于句间停顿 >1200ms 或考点归属自动划分自然段落 */
function buildParagraphs(
  bodyTranscripts: TranscriptLine[],
  questions: BuiltUnitQuestion[]
): TranscriptParagraph[] {
  if (bodyTranscripts.length === 0) return []

  const qNosByTranscriptId = new Map<number, number[]>()
  for (const q of questions) {
    const anchorId = q.evidenceWindow?.anchorTranscriptId
    if (!anchorId) continue
    const list = qNosByTranscriptId.get(anchorId)
    if (list) list.push(q.qNo)
    else qNosByTranscriptId.set(anchorId, [q.qNo])
  }

  const rawSegments: TranscriptLine[][] = [[]]
  let currentSegWords = 0

  for (let i = 0; i < bodyTranscripts.length; i++) {
    const cur = bodyTranscripts[i]!
    const prev = i > 0 ? bodyTranscripts[i - 1]! : null
    const currentSegment = rawSegments[rawSegments.length - 1]!
    const curWords = tokenizeEnglishWords(cur.textEn).length

    if (prev && currentSegment.length >= 2) {
      const gapMs = cur.startMs - prev.endMs
      if (gapMs > 1200 && currentSegWords >= 20) {
        rawSegments.push([cur])
        currentSegWords = curWords
        continue
      }
    }
    currentSegment.push(cur)
    currentSegWords += curWords
  }

  // 若整篇停顿紧凑只切成 1 段且句数较多（>= 8），按句数或考点均衡切分为 2–4 段
  let finalSegments = rawSegments.filter((s) => s.length > 0)
  if (finalSegments.length === 1 && bodyTranscripts.length >= 8) {
    const targetSegCount = Math.min(4, Math.max(2, Math.round(bodyTranscripts.length / 5)))
    const chunkSize = Math.ceil(bodyTranscripts.length / targetSegCount)
    finalSegments = []
    for (let i = 0; i < bodyTranscripts.length; i += chunkSize) {
      finalSegments.push(bodyTranscripts.slice(i, i + chunkSize))
    }
  }

  return finalSegments.map((seg, idx) => {
    const qNos = new Set<number>()
    for (const line of seg) {
      const matched = qNosByTranscriptId.get(line.id)
      if (matched) {
        for (const n of matched) qNos.add(n)
      }
    }
    const first = seg[0]!
    const last = seg[seg.length - 1]!
    return {
      index: idx,
      startSeq: first.seq,
      endSeq: last.seq,
      startMs: first.startMs,
      endMs: last.endMs,
      transcriptIds: seg.map((l) => l.id),
      questionNos: Array.from(qNos).sort((a, b) => a - b)
    }
  })
}

/** 提取篇章标题摘要提示（跳过标头与过短寒暄） */
function buildTitleHint(
  bodyTranscripts: TranscriptLine[],
  questionType: QuestionType,
  unitNo: number
): string {
  const candidates = bodyTranscripts
    .map((t) =>
      t.textEn
        .replace(/^\s*(?:M|W)\s*:\s*/i, '')
        .replace(UNIT_HEADER_RE, '')
        .replace(/^[,.:;\s-]+/, '')
        .trim()
    )
    .filter((t) => t.length >= 16)

  const picked =
    candidates.find((t) => !/^(?:hi|hello|good\s+(?:morning|afternoon|evening)|welcome)\b/i.test(t)) ??
    candidates[0]

  if (picked) {
    return picked.length > 72 ? `${picked.slice(0, 69).trim()}…` : picked
  }

  const labelMap: Record<QuestionType, string> = {
    news: '新闻报道',
    long_conversation: '长对话',
    passage: '听力篇章',
    lecture: '讲座讲话'
  }
  return `${labelMap[questionType]} ${unitNo}`
}

interface UnitTimeBounds {
  audioStartMs: number
  audioEndMs: number
  bodyEndMs: number
}

/** 计算同一 Section 下各个单元的 [audioStartMs, audioEndMs, bodyEndMs] */
function computeUnitTimeBounds(
  groups: UnitBuilderQuestionInput[][],
  cleanedTranscripts: UnitBuilderTranscriptInput[],
  isSharedWindowMode: boolean,
  paperDurationMs: number | null
): UnitTimeBounds[] {
  const lastTranscriptEndMs =
    cleanedTranscripts.length > 0 ? cleanedTranscripts[cleanedTranscripts.length - 1]!.endMs : 0
  const maxSectionEndMs = Math.max(paperDurationMs ?? 0, lastTranscriptEndMs + 5000)

  const headerLines = cleanedTranscripts.filter((t) => parseUnitHeaderNo(t.textEn) !== null)
  const rangeLines = cleanedTranscripts
    .map((t) => ({ line: t, range: parseQuestionsRange(t.textEn) }))
    .filter((item): item is { line: UnitBuilderTranscriptInput; range: { fromQNo: number; toQNo: number } } => item.range !== null)

  // 初步估算每组起止区间
  const prelim: Array<{
    startMs: number | null
    endMs: number | null
    bodyEndMs: number | null
    lastQEndMs: number | null
  }> = groups.map((group, idx) => {
    const unitNo = idx + 1
    const firstQ = group[0]!
    const lastQ = group[group.length - 1]!

    // 查找本组对应的 "Questions X to Y are based on..." 行
    const matchedRangeLine = rangeLines.find(
      (r) => r.range.fromQNo <= firstQ.qNo && r.range.toQNo >= firstQ.qNo
    )?.line

    // 查找本组对应的单题朗读首/尾行
    const qHeaderLines = cleanedTranscripts.filter((t) => {
      const qn = parseQuestionHeaderNo(t.textEn)
      return qn !== null && qn >= firstQ.qNo && qn <= lastQ.qNo
    })

    if (isSharedWindowMode) {
      const sharedStart = firstQ.audioStartMs
      const sharedEnd = firstQ.audioEndMs
      if (sharedStart !== null && sharedEnd !== null) {
        const bodyEndMs =
          matchedRangeLine && matchedRangeLine.startMs > sharedStart && matchedRangeLine.startMs < sharedEnd
            ? matchedRangeLine.startMs
            : qHeaderLines.length > 0 && qHeaderLines[0]!.startMs > sharedStart
              ? qHeaderLines[0]!.startMs
              : sharedEnd
        return { startMs: sharedStart, endMs: sharedEnd, bodyEndMs, lastQEndMs: sharedEnd }
      }
      // paper_id=78 Q19-22 NULL 区间：仅使用时间戳合理且严格匹配 unitNo 的标头，严禁盲目 fallback 到 headerLines[idx]
      const upperLimit = matchedRangeLine?.startMs ?? qHeaderLines[0]?.startMs ?? Infinity
      const matchedHeaderLine = headerLines.find(
        (h) => parseUnitHeaderNo(h.textEn) === unitNo && h.startMs < upperLimit - 2000
      )
      return {
        startMs: matchedHeaderLine ? matchedHeaderLine.startMs : null,
        endMs: null,
        bodyEndMs: matchedRangeLine ? matchedRangeLine.startMs : null,
        lastQEndMs: null
      }
    }

    // 单题读题时间窗模式（24 套 CET-6）
    const nonNullStarts = group
      .map((q) => q.audioStartMs)
      .filter((v): v is number => v !== null)
    const nonNullEnds = group
      .map((q) => q.audioEndMs)
      .filter((v): v is number => v !== null)

    const firstQStartMs =
      nonNullStarts.length > 0
        ? Math.min(...nonNullStarts)
        : qHeaderLines.length > 0
          ? qHeaderLines[0]!.startMs
          : null
    const lastQEndMs =
      nonNullEnds.length > 0
        ? Math.max(...nonNullEnds)
        : qHeaderLines.length > 0
          ? qHeaderLines[qHeaderLines.length - 1]!.endMs
          : null

    const bodyEndMs =
      matchedRangeLine?.startMs ??
      (qHeaderLines.length > 0 ? qHeaderLines[0]!.startMs : firstQStartMs)

    // 仅允许时间戳落在合理窗口内（早于本组读题起点）且严格匹配 unitNo 的标头生效
    const headerUpperLimit = bodyEndMs ?? firstQStartMs ?? Infinity
    const matchedHeaderLine = headerLines.find(
      (h) => parseUnitHeaderNo(h.textEn) === unitNo && h.startMs < headerUpperLimit - 2000
    )

    const startMs =
      idx === 0
        ? (matchedHeaderLine?.startMs ?? cleanedTranscripts[0]?.startMs ?? firstQStartMs)
        : (matchedHeaderLine?.startMs ?? null)

    const endMs = lastQEndMs !== null ? lastQEndMs + 12_000 : null

    return { startMs, endMs, bodyEndMs, lastQEndMs }
  })

  // 第二轮：填补相邻单元缺失的 startMs / endMs 并消除重叠
  const bounds: UnitTimeBounds[] = []
  for (let i = 0; i < prelim.length; i++) {
    const cur = prelim[i]!
    const prevPrelim = i > 0 ? prelim[i - 1]! : null
    const prevBound = i > 0 ? bounds[i - 1]! : null
    const nextPrelim = i + 1 < prelim.length ? prelim[i + 1]! : null

    let startMs = cur.startMs
    if (startMs === null) {
      if (prevBound) {
        // 寻找紧接在上一组最后一题读题结束后的第一条正文句（或标头句）
        const searchAnchorMs =
          prevPrelim?.lastQEndMs !== null && prevPrelim?.lastQEndMs !== undefined
            ? prevPrelim.lastQEndMs - 500
            : Math.max(prevBound.bodyEndMs + 1000, prevBound.audioEndMs - 12_500)
        const afterPrev = cleanedTranscripts.find(
          (t) =>
            t.startMs >= searchAnchorMs &&
            !isDirectionsLine(t.textEn) &&
            parseQuestionsRange(t.textEn) === null &&
            parseQuestionHeaderNo(t.textEn) === null
        )
        startMs = afterPrev ? afterPrev.startMs : prevBound.audioEndMs
      } else {
        startMs = cleanedTranscripts[0]?.startMs ?? 0
      }
    }

    // 若本单元 startMs 反而早于上一单元的 bodyEndMs（极端重复标头），强制拉到上一单元之后
    if (prevBound && startMs <= prevBound.bodyEndMs) {
      const searchAnchorMs =
        prevPrelim?.lastQEndMs !== null && prevPrelim?.lastQEndMs !== undefined
          ? prevPrelim.lastQEndMs - 500
          : Math.max(prevBound.bodyEndMs + 1000, prevBound.audioEndMs - 12_500)
      const afterPrev = cleanedTranscripts.find(
        (t) =>
          t.startMs > searchAnchorMs &&
          !isDirectionsLine(t.textEn) &&
          parseQuestionsRange(t.textEn) === null &&
          parseQuestionHeaderNo(t.textEn) === null
      )
      startMs = afterPrev ? afterPrev.startMs : prevBound.audioEndMs
    }

    let endMs = cur.endMs
    if (endMs === null) {
      if (nextPrelim?.startMs !== null && nextPrelim?.startMs !== undefined) {
        const beforeNext = cleanedTranscripts
          .filter((t) => t.startMs >= startMs! && t.endMs <= nextPrelim.startMs!)
          .pop()
        endMs = beforeNext ? Math.min(beforeNext.endMs + 10_000, nextPrelim.startMs - 500) : nextPrelim.startMs - 500
      } else {
        endMs = Math.min(lastTranscriptEndMs + 10_000, maxSectionEndMs)
      }
    }

    // 确保不侵入下一单元起点
    if (nextPrelim?.startMs !== null && nextPrelim?.startMs !== undefined && endMs > nextPrelim.startMs - 500) {
      endMs = Math.max(startMs + 1000, nextPrelim.startMs - 500)
    }

    // 夹紧不超过整卷总时长
    if (paperDurationMs && paperDurationMs > 0 && endMs > paperDurationMs) {
      endMs = paperDurationMs
    }
    if (endMs <= startMs) {
      endMs = startMs + 30_000
    }

    // 修正 bodyEndMs 使其落在 (startMs, endMs] 之间
    let bodyEndMs = cur.bodyEndMs ?? endMs
    if (bodyEndMs <= startMs || bodyEndMs > endMs) {
      const unitLines = cleanedTranscripts.filter(
        (t) => t.startMs >= startMs! - 500 && t.startMs < endMs!
      )
      const qRange = unitLines.find((t) => parseQuestionsRange(t.textEn) !== null)
      const firstQLine = unitLines.find((t) => parseQuestionHeaderNo(t.textEn) !== null)
      bodyEndMs = qRange?.startMs ?? firstQLine?.startMs ?? endMs
      if (bodyEndMs <= startMs || bodyEndMs > endMs) {
        bodyEndMs = endMs
      }
    }

    bounds.push({
      audioStartMs: Math.max(0, Math.round(startMs)),
      audioEndMs: Math.max(Math.round(startMs) + 1000, Math.round(endMs)),
      bodyEndMs: Math.round(bodyEndMs)
    })
  }

  // 第三轮：如果下一单元实际起点早于上一单元夹紧后的 audioEndMs，同步收紧上一单元 audioEndMs
  for (let i = 0; i < bounds.length - 1; i++) {
    const cur = bounds[i]!
    const next = bounds[i + 1]!
    if (cur.audioEndMs > next.audioStartMs - 300) {
      cur.audioEndMs = Math.max(cur.audioStartMs + 1000, next.audioStartMs - 300)
      if (cur.bodyEndMs > cur.audioEndMs) {
        cur.bodyEndMs = cur.audioEndMs
      }
    }
  }

  return bounds
}

/**
 * 纯函数：将单张试卷的 questions + transcripts 切分为独立 ListeningUnit 列表。
 * 同时兼容 CET-6（每卷 7 单元：2A+2B+3C）与 CET-4（每卷 8 单元：3A+2B+3C）。
 */
export function buildPaperListeningUnits(
  paper: UnitBuilderPaperInput,
  questions: UnitBuilderQuestionInput[],
  transcripts: UnitBuilderTranscriptInput[]
): BuiltListeningUnit[] {
  const sections: SectionCode[] = ['A', 'B', 'C']
  const allUnits: BuiltListeningUnit[] = []

  for (const section of sections) {
    const secQuestions = questions
      .filter((q) => q.section === section)
      .sort((a, b) => a.qNo - b.qNo)
    if (secQuestions.length === 0) continue

    const secTranscripts = transcripts
      .filter((t) => t.section === section)
      .sort((a, b) => a.seq - b.seq)
    const cleanedTranscripts = trimSectionDirections(secTranscripts)
    const sectionTranscriptTexts = cleanedTranscripts.map((t) => t.textEn)

    const { groups, isSharedWindowMode } = groupSectionQuestions(
      secQuestions,
      cleanedTranscripts,
      paper.level,
      section
    )

    const timeBounds = computeUnitTimeBounds(
      groups,
      cleanedTranscripts,
      isSharedWindowMode,
      paper.durationMs
    )

    const questionType = getSectionQuestionType(paper.level, section)

    for (let i = 0; i < groups.length; i++) {
      const group = groups[i]!
      const bound = timeBounds[i]!
      const unitNo = i + 1
      const nextStartMs = i + 1 < timeBounds.length ? timeBounds[i + 1]!.audioStartMs : Infinity

      // 裁剪该单元时间范围内的原文行（左侧给 1500ms 容差，避免首词微偏丢失；相邻单元交界左闭右开防重复归属）
      const prevEndBoundary = i > 0 ? timeBounds[i - 1]!.audioEndMs : -Infinity
      const hasNextUnit = i + 1 < groups.length
      const unitTranscripts = cleanedTranscripts
        .filter((t) => {
          const mid = (t.startMs + t.endMs) / 2
          const lowerBound = Math.max(prevEndBoundary, bound.audioStartMs - 1500)
          const upperBound = Math.min(nextStartMs - 300, bound.audioEndMs + 1000)
          return hasNextUnit
            ? mid >= lowerBound && mid < upperBound
            : mid >= lowerBound && mid <= upperBound
        })
        .map(toTranscriptLine)

      const bodyTranscripts = extractBodyTranscripts(unitTranscripts, bound.bodyEndMs)

      const parsedList = group.map((q) =>
        parseExplanation(q.explanation, {
          options: q.options,
          answerLabel: q.answerLabel,
          sectionTranscriptTexts
        })
      )
      const evidenceWindows = deriveUnitEvidenceWindows(
        parsedList.map((parsedExplanation) => ({ parsedExplanation })),
        bodyTranscripts,
        unitTranscripts,
        questionType
      )

      const builtQuestions: BuiltUnitQuestion[] = group.map((q, qIdx) => ({
        ...q,
        parsedExplanation: parsedList[qIdx] ?? null,
        evidenceWindow: evidenceWindows[qIdx] ?? null
      }))

      const paragraphs = buildParagraphs(bodyTranscripts, builtQuestions)

      // 统计正文词数与估算语速 avgWpm
      const wordCount = bodyTranscripts.reduce(
        (acc, line) => acc + tokenizeEnglishWords(line.textEn).length,
        0
      )
      const bodyStartMs = bodyTranscripts[0]?.startMs ?? bound.audioStartMs
      const bodyActualEndMs =
        bodyTranscripts[bodyTranscripts.length - 1]?.endMs ?? bound.bodyEndMs
      const bodyDurationMs = Math.max(0, bodyActualEndMs - bodyStartMs)
      let avgWpm: number | null = null
      if (wordCount >= 15 && bodyDurationMs >= 5000) {
        const rawWpm = Math.round((wordCount / bodyDurationMs) * 60_000)
        avgWpm = Math.max(60, Math.min(260, rawWpm))
      }

      const topicSet = new Set<TopicCode>()
      const subTypeSet = new Set<QuestionSubType>()
      for (const q of builtQuestions) {
        if (q.topic) topicSet.add(q.topic)
        if (q.parsedExplanation?.subType) subTypeSet.add(q.parsedExplanation.subType)
      }

      const hasTextZh = bodyTranscripts.some(
        (t) => typeof t.textZh === 'string' && t.textZh.trim().length > 0
      )

      const unitKey = formatUnitKey({
        level: paper.level,
        year: paper.year,
        month: paper.month,
        setNo: paper.setNo,
        section,
        unitNo
      })

      allUnits.push({
        unitKey,
        paperId: paper.id,
        level: paper.level,
        year: paper.year,
        month: paper.month,
        setNo: paper.setNo,
        paperTitle: paper.title,
        section,
        unitNo,
        questionType,
        titleHint: buildTitleHint(bodyTranscripts, questionType, unitNo),
        audioStartMs: bound.audioStartMs,
        audioEndMs: bound.audioEndMs,
        bodyEndMs: bound.bodyEndMs,
        durationMs: Math.max(0, bound.audioEndMs - bound.audioStartMs),
        avgWpm,
        wordCount,
        topics: Array.from(topicSet),
        subTypes: Array.from(subTypeSet),
        hasTextZh,
        questions: builtQuestions,
        transcripts: unitTranscripts,
        paragraphs
      })
    }
  }

  return allUnits
}
