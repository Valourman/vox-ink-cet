/**
 * 听力原文句子重组与校对对齐：
 * 1. 修复 `inferSection` 的 CET-4 / CET-6 题型差异与单调递增约束（A → B → C 不倒退）
 * 2. 拆分粘连在同一 segment 里的多句或结构标记（如 `...the center. Conversation 1. Hi...`）
 * 3. 合并被 Whisper/PDF 硬切断的半截句子（保留对话轮次与结构标记边界）
 * 4. 使用 `.asr.json` 的词级时间戳重新做单调 LCS 对齐，得到精准的句级 startMs / endMs
 */
import type { SectionCode } from '../../src/shared/types/domain'
import {
  alignTimestamps,
  type AlignedPayload,
  type AlignedSentence,
  type AlignMetrics,
  type AsrWord
} from './align-timestamps'
import { splitSentences } from './parse-transcript'

export interface SentenceSeed {
  section: SectionCode
  speaker: string | null
  textEn: string
  textZh: string | null
  startMs: number
  endMs: number
}

export type ExamLevel = 'CET4' | 'CET6'

/** 合并时单句字符上限，防止无标点 ASR 连续段落滚雪球 */
const MAX_MERGED_CHARS = 460
/** 跨说话人短尾/短首 F0 误判允许合并的最大词数 */
const MAX_TAIL_MERGE_WORDS = 7

/** 考场结构标记后紧跟正文时需从头标记处切开（如 `News report 1. A man was left...`） */
const LEADING_MEDIA_MARKER_RE =
  /^(Conversation\s+(?:One|Two|Three|\d+)|Passage\s+(?:One|Two|Three|\d+)|News\s+Reports?\s+(?:One|Two|Three|\d+)|Recordings?\s+(?:One|Two|Three|\d+)|Lectures?\s+(?:One|Two|Three|\d+)|Directions|Section\s+[A-C])\s*([.:：])?\s+(.+)$/i

/** 段内粘连的 `Question 1` / `Conversation 2` 等未带句号前缀（先在其前补断点再拆） */
const INLINE_BOUNDARY_MARKER_RE =
  /\s+(?=(?:Questions?\s+\d+\s*(?:to|through|and|[-–])\s*\d+|Question\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b|Conversation\s+(?:One|Two|Three|\d+)\b|Passage\s+(?:One|Two|Three|\d+)\b|News\s+Reports?\s+(?:One|Two|Three|\d+)\b|Recordings?\s+(?:One|Two|Three|\d+)\b|Lectures?\s+(?:One|Two|Three|\d+)\b|Section\s+[A-C]\b))/gi

/** 独立结构头（如 `Conversation 1.` / `Directions.` / `Section A.`），绝不与前后正文合并 */
const STANDALONE_HEADER_RE =
  /^(?:College English Test\b.*|Part\s+(?:\d|I{1,3})\b.*|Section\s+[A-C]\.?$|Directions[.:]?$|Conversation\s+(?:One|Two|Three|\d+)\.?$|Passage\s+(?:One|Two|Three|\d+)\.?$|News\s+Reports?\s+(?:One|Two|Three|\d+)\.?$|Recordings?\s+(?:One|Two|Three|\d+)\.?$|Lectures?\s+(?:One|Two|Three|\d+)\.?$|That's\s+the\s+end\b.*[.?!]$|This\s+is\s+the\s+end\b.*[.?!]$)/i

/** 完整结束的 `Questions X to Y are based on...` 导语 */
const COMPLETE_QUESTIONS_INTRO_RE =
  /^Questions?\s+\d+\s*(?:to|through|and|[-–])\s*\d+.*\bheard[.?!]?$/i

/** 提问句本身（`Question 1.` 或 `Question 1. What ...`），不与上文正文或下文篇目合并 */
const QUESTION_LINE_RE =
  /^(?:Questions?\s+\d+|Question\s+(?:one|two|three|four|five|six|seven|eight|nine|ten)|\bQ\s*\d+)\b/i

/** 考场 Directions 正文句（只用于清 speaker = null，不阻断断句合并） */
const DIRECTION_BODY_RE =
  /^(?:In this section\b|At the end of each\b|Both the (?:conversation|news|passage|recording)\b|After you hear a question\b|Then mark the corresponding letter\b|The recordings? will be played\b|You will hear\b|with a single line through the cent(?:er|re))/i

/** Section 切换标志（要求媒体关键词后带编号，避免正文中 `conversation to promote...` 误触发） */
const SECTION_MARKER_RE =
  /^\s*(?:section\s+([abc])\b|(conversation|passage|recording|lecture|news\s+reports?)\s+(?:one|two|three|four|five|\d+)\b|questions?\s+(\d+)\s*(?:to|through|and|[-–])\s*\d+)/i

/** 句末完整标点 */
const SENTENCE_END_PUNCT_RE = /[.?!…]["'”’)\]]*$/

/** 称呼/头衔缩写结尾（后接姓名，未完句） */
const TITLE_ABBR_END_RE = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr)\.[)"'”’]*$/

/** 国家/时间缩写结尾（需结合下文判断是否完句） */
const SOFT_ABBR_END_RE = /\b(?:U\.S|U\.K|U\.N|a\.m|p\.m|etc|e\.g|i\.e)\.[)"'”’]*$/i

/** 明显从句/介词/连词续接开头（用于判断被短尾 F0 误标不同 speaker 的同一句话） */
const CONTINUATION_START_RE =
  /^(?:[a-z]|I\b|(?:that|which|who|whom|whose|where|when|while|because|although|though|since|unless|until|and|but|or|so|for|with|from|into|onto|about|around|between|through|during|after|before|including|according)\b)/

/** 引导提问的前缀短句（如 `Based on the passage you have just heard,` + `question 13.`） */
const QUESTION_LEADIN_RE = /^(?:Based on|According to|Finally|Now|Next)\b.*,$/i

/** Whisper 停顿误加句号后的小写续接短语 */
const FALSE_PERIOD_CONTINUATION_RE =
  /^(?:and|but|or|so|which|that|who|whom|whose|where|when|while|because|although|though|since|in|on|at|by|for|with|from|to|of|into|onto|marked|including|according|known|sold|made|based)\b/

const SECTION_RANK: Record<SectionCode, number> = { A: 1, B: 2, C: 3 }

/**
 * 推断并推进 Section（严格单调不倒退：A → B → C）。
 * - CET-4: A=News Report(Q1-7), B=Conversation(Q8-15), C=Passage(Q16-25)
 * - CET-6: A=Conversation(Q1-8), B=Passage(Q9-15), C=Recording/Lecture(Q16-25)
 */
export function inferSectionMonotonic(
  text: string,
  current: SectionCode,
  level: ExamLevel = 'CET6'
): SectionCode {
  const match = SECTION_MARKER_RE.exec(text)
  if (match === null) return current

  let candidate: SectionCode = current
  if (match[1] !== undefined) {
    candidate = match[1].toUpperCase() as SectionCode
  } else if (match[2] !== undefined) {
    const kw = match[2].toLowerCase()
    if (level === 'CET4') {
      if (kw.startsWith('news')) candidate = 'A'
      else if (kw.startsWith('conversation')) candidate = 'B'
      else candidate = 'C'
    } else {
      if (kw.startsWith('conversation')) candidate = 'A'
      else if (kw.startsWith('passage')) candidate = 'B'
      else candidate = 'C'
    }
  } else if (match[3] !== undefined) {
    const from = Number(match[3])
    if (level === 'CET4') {
      if (from <= 7) candidate = 'A'
      else if (from <= 15) candidate = 'B'
      else candidate = 'C'
    } else {
      if (from <= 8) candidate = 'A'
      else if (from <= 15) candidate = 'B'
      else candidate = 'C'
    }
  }

  return SECTION_RANK[candidate] >= SECTION_RANK[current] ? candidate : current
}

export function isDialogueSection(level: ExamLevel, section: SectionCode): boolean {
  return level === 'CET4' ? section === 'B' : section === 'A'
}

function isStructureOrQuestionLine(text: string): boolean {
  const t = text.trim()
  return STANDALONE_HEADER_RE.test(t) || QUESTION_LINE_RE.test(t)
}

function isMergeBlockedPrev(text: string): boolean {
  const t = text.trim()
  if (STANDALONE_HEADER_RE.test(t)) return true
  if (COMPLETE_QUESTIONS_INTRO_RE.test(t)) return true
  return false
}

function isMergeBlockedNext(text: string): boolean {
  const t = text.trim()
  return STANDALONE_HEADER_RE.test(t) || QUESTION_LINE_RE.test(t)
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/** 切分中文翻译（仅用于一条粘连英语句被拆成多句时尽量对齐保留翻译） */
function splitZhSentences(textZh: string): string[] {
  return textZh
    .split(/(?<=[。？！][”’）)]*)\s*/)
    .map((s) => s.trim())
    .filter((s) => s !== '')
}

function joinZh(a: string | null, b: string | null): string | null {
  if (!a && !b) return null
  if (!a) return b
  if (!b) return a
  const needSpace = /[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b)
  return needSpace ? `${a} ${b}` : `${a}${b}`
}

function joinEn(a: string, b: string): string {
  const left = a.trimEnd()
  const right = b.trimStart()
  if (/[A-Za-z0-9]-$/.test(left) && /^[A-Za-z0-9]/.test(right)) {
    return `${left}${right}`
  }
  return `${left} ${right}`
}

/** 判断 cur 是否完全重复了 prev 末尾的 1~8 个词（Whisper 30s 滑窗边缘尾部回声） */
function isDuplicateTailEcho(prevText: string, curText: string): boolean {
  const norm = (w: string): string => w.toLowerCase().replace(/[^a-z0-9']/g, '')
  const prevWords = prevText.trim().split(/\s+/).map(norm).filter(Boolean)
  const curWords = curText.trim().split(/\s+/).map(norm).filter(Boolean)
  if (curWords.length === 0 || curWords.length > 8 || curWords.length >= prevWords.length) {
    return false
  }
  const tail = prevWords.slice(prevWords.length - curWords.length)
  return curWords.every((w, i) => w === tail[i])
}

/** 去掉句内因 ASR 30s 滑窗边缘偶发导致的相邻重复词（如 `"in young children."` + `"children. Excessive..."`） */
function deduplicateBoundaryWord(left: string, right: string): string {
  const leftTokens = left.trim().split(/\s+/)
  const rightTokens = right.trim().split(/\s+/)
  if (leftTokens.length === 0 || rightTokens.length === 0) return right
  const lastRaw = leftTokens[leftTokens.length - 1]
  const firstRaw = rightTokens[0]
  const norm = (w: string): string => w.toLowerCase().replace(/[^a-z0-9']/g, '')
  const lw = norm(lastRaw)
  const rw = norm(firstRaw)
  // 只有前句以句末标点结束且下一句首个词完全重复并带句末标点时（典型 30s 滑窗切片残影），才裁掉首个词
  if (lw !== '' && lw === rw && /[.?!]$/.test(lastRaw) && /[.?!]$/.test(firstRaw) && rightTokens.length > 1) {
    return rightTokens.slice(1).join(' ')
  }
  return right
}

/** 先把一条里粘连的多句和结构标记拆开 */
function splitCombinedItem(item: SentenceSeed): SentenceSeed[] {
  const preSplit = item.textEn
    .trim()
    .split(INLINE_BOUNDARY_MARKER_RE)
    .map((part) => part.trim())
    .filter((part) => part !== '')

  const rawSentences = preSplit.flatMap((part) => splitSentences(part))
  const expanded: string[] = []

  for (const s of rawSentences) {
    const markerMatch = LEADING_MEDIA_MARKER_RE.exec(s)
    if (markerMatch) {
      const head = markerMatch[1]
      const punct = markerMatch[2] ?? '.'
      const rest = markerMatch[3].trim()
      // 避免拆开 `Directions: In this section...` 后误切，或者 `Passage 1.` / `News report 1.` 紧跟正文
      if (/^Directions$/i.test(head)) {
        expanded.push(`${head}${punct === ':' ? ':' : '.'}`)
        if (rest !== '') expanded.push(rest)
      } else if (/^Section\s+[A-C]$/i.test(head)) {
        expanded.push(`${head}.`)
        if (rest !== '') expanded.push(rest)
      } else if (rest !== '' && !/^(?:are based on|to\s+\d+|and\s+\d+)/i.test(rest)) {
        expanded.push(`${head}.`)
        expanded.push(rest)
      } else {
        expanded.push(s)
      }
    } else {
      expanded.push(s)
    }
  }

  if (expanded.length <= 1) {
    const text = expanded[0] ?? item.textEn.trim()
    return [
      {
        ...item,
        textEn: text,
        speaker: isStructureOrQuestionLine(text) ? null : item.speaker
      }
    ]
  }

  // 仅当中文句数与拆分后的英文句数严格相等时才 1:1 保留译文；
  // 句数不相等时将受影响句全部置为 null 待重译，绝不再把多句合译塞给首句造成串台。
  const zhParts = item.textZh ? splitZhSentences(item.textZh) : []
  const alignedZh = zhParts.length === expanded.length

  return expanded.map((text, idx) => ({
    section: item.section,
    speaker: isStructureOrQuestionLine(text) ? null : item.speaker,
    textEn: text,
    textZh: alignedZh ? zhParts[idx] : null,
    startMs: item.startMs,
    endMs: item.endMs
  }))
}

function needsMergeWithNext(
  prevText: string,
  nextText: string
): { merge: boolean; replaceTrailingPeriodWithComma?: boolean } {
  const prev = prevText.trim()
  const next = nextText.trim()
  if (prev === '' || next === '') return { merge: false }
  if (QUESTION_LEADIN_RE.test(prev) && QUESTION_LINE_RE.test(next)) {
    return { merge: true }
  }
  if (isMergeBlockedPrev(prev) || isMergeBlockedNext(next)) return { merge: false }
  if (prev.length + 1 + next.length > MAX_MERGED_CHARS) return { merge: false }
  if (TITLE_ABBR_END_RE.test(prev)) return { merge: true }
  if (SOFT_ABBR_END_RE.test(prev)) {
    return { merge: /^[a-z,;:]/.test(next) }
  }
  if (!SENTENCE_END_PUNCT_RE.test(prev)) {
    return { merge: true }
  }
  // Whisper 停顿误加句号（如 `...the four choices.` + `marked A, B, C, and D.` / `...each month.` + `in 17 languages...`）
  if (/\.$/.test(prev) && FALSE_PERIOD_CONTINUATION_RE.test(next) && !QUESTION_LINE_RE.test(prev)) {
    return { merge: true, replaceTrailingPeriodWithComma: true }
  }
  return { merge: false }
}

function canMergeSpeakers(
  prev: SentenceSeed,
  cur: SentenceSeed,
  level: ExamLevel
): { ok: boolean; speaker: string | null } {
  if (isStructureOrQuestionLine(prev.textEn)) {
    return { ok: true, speaker: null }
  }
  if (!isDialogueSection(level, prev.section)) {
    return { ok: true, speaker: null }
  }
  if (!prev.speaker && !cur.speaker) return { ok: true, speaker: null }
  if (!prev.speaker) return { ok: true, speaker: cur.speaker }
  if (!cur.speaker) return { ok: true, speaker: prev.speaker }
  if (prev.speaker === cur.speaker) return { ok: true, speaker: prev.speaker }

  // 不同 speaker 时，只有一侧为短片段（<= 7 词）且下一句明显是语法续接，才允许合并（消除 F0 误判）
  const prevWords = countWords(prev.textEn)
  const curWords = countWords(cur.textEn)
  if (
    (curWords <= MAX_TAIL_MERGE_WORDS || prevWords <= MAX_TAIL_MERGE_WORDS) &&
    CONTINUATION_START_RE.test(cur.textEn.trim())
  ) {
    const speaker = prev.textEn.length >= cur.textEn.length ? prev.speaker : cur.speaker
    return { ok: true, speaker }
  }

  return { ok: false, speaker: prev.speaker }
}

/**
 * 句子重组主函数：
 * 1. 先拆分粘连 segment，修正单调递增 Section 并清理非对话区 speaker
 * 2. 合并被 Whisper/PDF 切断的半截句子
 * 3. 若提供了 `asrWords`，用词级单调 LCS 重算精准句级时间戳；否则按原片段首尾时间区间兜底
 */
export function resegmentTranscript(
  rawSentences: SentenceSeed[],
  options: {
    level?: ExamLevel
    asrWords?: AsrWord[]
    audioDurationMs?: number
  } = {}
): {
  sentences: Array<AlignedSentence & { section: SectionCode; speaker: string | null; textZh: string | null }>
  metrics?: AlignMetrics
} {
  const level = options.level ?? 'CET6'

  // 1. 拆分粘连片段
  const splitList: SentenceSeed[] = []
  for (const item of rawSentences) {
    if (item.textEn.trim() === '') continue
    splitList.push(...splitCombinedItem(item))
  }

  // 2. 单调修正 Section + 清理结构句、Directions 正文与非对话区 speaker
  let currentSection: SectionCode = 'A'
  for (const item of splitList) {
    currentSection = inferSectionMonotonic(item.textEn, currentSection, level)
    item.section = currentSection
    if (
      !isDialogueSection(level, item.section) ||
      isStructureOrQuestionLine(item.textEn) ||
      DIRECTION_BODY_RE.test(item.textEn.trim())
    ) {
      item.speaker = null
    }
  }

  // 3. 相邻碎片合并与滑窗回声剔除
  const merged: SentenceSeed[] = []
  for (const rawCur of splitList) {
    if (merged.length === 0) {
      merged.push({ ...rawCur })
      continue
    }

    const prev = merged[merged.length - 1]
    if (prev.section === rawCur.section && isDuplicateTailEcho(prev.textEn, rawCur.textEn)) {
      prev.endMs = Math.max(prev.endMs, rawCur.endMs)
      continue
    }

    const curText = deduplicateBoundaryWord(prev.textEn, rawCur.textEn)
    const cur: SentenceSeed = { ...rawCur, textEn: curText }

    const mergeDecision =
      prev.section === cur.section ? needsMergeWithNext(prev.textEn, cur.textEn) : { merge: false }
    if (mergeDecision.merge) {
      const spk = canMergeSpeakers(prev, cur, level)
      if (spk.ok) {
        const baseText = mergeDecision.replaceTrailingPeriodWithComma
          ? prev.textEn.trimEnd().replace(/\.$/, ',')
          : prev.textEn
        prev.textEn = joinEn(baseText, cur.textEn)
        prev.textZh = joinZh(prev.textZh, cur.textZh)
        prev.speaker = spk.speaker
        prev.endMs = Math.max(prev.endMs, cur.endMs)
        continue
      }
    }

    merged.push(cur)
  }

  // 4. 时间戳重算
  if (options.asrWords && options.asrWords.length > 0) {
    const metrics: AlignMetrics = { totalWords: 0, matchedWords: 0, wordHitRate: 0 }
    const aligned = alignTimestamps(
      merged.map((m) => m.textEn),
      options.asrWords,
      { audioDurationMs: options.audioDurationMs, metrics }
    )
    return {
      sentences: aligned.map((a, idx) => ({
        ...a,
        section: merged[idx].section,
        speaker: merged[idx].speaker,
        textZh: merged[idx].textZh
      })),
      metrics
    }
  }

  // 无 asrWords 时保证单调不重叠兜底
  let cursor = 0
  const fallback = merged.map((m, idx) => {
    const startMs = Math.max(m.startMs, cursor)
    const endMs = Math.max(m.endMs, startMs + 300)
    cursor = endMs
    return {
      seq: idx + 1,
      section: m.section,
      speaker: m.speaker,
      textEn: m.textEn,
      textZh: m.textZh,
      startMs,
      endMs,
      matched: true
    }
  })

  return { sentences: fallback }
}

/** 辅助：按对齐后文本生成 AlignedPayload（供 align-run / asr-batch 共用） */
export function buildResegmentedPayload(
  paper: AlignedPayload['paper'],
  source: string,
  model: string,
  rawSentences: SentenceSeed[],
  asrWords: AsrWord[],
  audioDurationMs?: number
): AlignedPayload {
  const level: ExamLevel = (paper.level ?? 'CET6').toUpperCase() === 'CET4' ? 'CET4' : 'CET6'
  const { sentences, metrics } = resegmentTranscript(rawSentences, {
    level,
    asrWords,
    audioDurationMs
  })

  const durations = sentences.map((s) => s.endMs - s.startMs)
  const sortedDur = [...durations].sort((a, b) => a - b)
  const medianDurMs = sortedDur.length ? sortedDur[Math.floor(sortedDur.length / 2)] : 0
  const matched = sentences.filter((s) => s.matched).length
  const overWarnMs = sentences.filter((s) => s.endMs - s.startMs > 15000).length

  return {
    paper,
    source,
    model,
    stats: {
      total: sentences.length,
      matched,
      matchRate: sentences.length ? Number((matched / sentences.length).toFixed(3)) : 0,
      wordHitRate: metrics ? Number(metrics.wordHitRate.toFixed(3)) : 1,
      medianDurMs,
      minDurMs: sortedDur[0] ?? 0,
      maxDurMs: sortedDur[sortedDur.length - 1] ?? 0,
      overlaps: 0,
      overWarnMs
    },
    sentences: sentences.map((s) => ({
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
}
