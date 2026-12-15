/**
 * 官方结构化听力解析纯函数解析器（主进程 / 渲染进程共享）。
 *
 * 解析 `questions.explanation` 中的：
 * 【答案】/【定位】/【信号】/【替换】/【排除】及 5 类细分题型。
 *
 * 内置两项红队一致性守卫：
 * 1. 【排除】严禁按 A/B/C/D 字母硬匹配，必须按英文内容相似度绑定到真实 options；
 * 2. 计算 isAligned（【定位】与原文词重叠 >= 0.35 且 【答案】与四选项最高重叠 >= 0.45），
 *    不通过时标记 isAligned: false，供上游静默降级（不反链定位句、不自动预填错因标签）。
 */
import type { OptionItem, WrongBookPresetTag } from './types/domain'
import {
  QUESTION_SUB_TYPES,
  type ParsedDistractor,
  type ParsedExplanation,
  type ParsedParaphrase,
  type QuestionSubType
} from './types/section-drill'

const ENGLISH_STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet', 'for', 'of', 'in', 'on', 'at', 'to',
  'by', 'with', 'from', 'into', 'onto', 'upon', 'out', 'off', 'over', 'under', 'about', 'as',
  'than', 'that', 'this', 'these', 'those', 'it', 'its', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can',
  'could', 'may', 'might', 'must', 'not', 'no', 'yes', 'he', 'him', 'his', 'she', 'her', 'hers',
  'they', 'them', 'their', 'we', 'us', 'our', 'you', 'your', 'i', 'me', 'my', 'who', 'whom',
  'whose', 'which', 'what', 'where', 'when', 'why', 'how', 'there', 'here', 'if', 'then', 'very',
  'just', 'also', 'too', 'only', 'more', 'most', 'some', 'any', 'all', 'both', 'each', 'every',
  'one', 'two', 's', 't', 're', 've', 'll', 'd', 'm', 'w'
])

const NUMBER_WORD_MAP: Record<string, string> = {
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  sixteen: '16',
  seventeen: '17',
  eighteen: '18',
  nineteen: '19',
  twenty: '20'
}

/**
 * 归一化英文文本用于定位与相似度匹配：
 * - 清洗 M:/W:/Man:/Woman: 说话人标签、破折号与省略号
 * - 展开常见英文缩略（don't -> do not 等）
 * - 归一化 % <-> percent 与数词 one..twenty <-> 1..20
 */
export function normalizeForMatch(text: string): string {
  if (!text) return ''
  let s = text
    .replace(/[’‘`]/g, "'")
    .replace(/(?:^|\s)(?:M|W|Man|Woman)\s*:\s*/gi, ' ')
    .replace(/[—–]|(?:\.\.\.|…)/g, ' ')
    .replace(/(\d+(?:\.\d+)?)\s*%/g, '$1 percent ')
    .replace(/%/g, ' percent ')
    .toLowerCase()

  s = s
    .replace(/\bper\s+cent\b/g, 'percent')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/\bcan't\b/g, 'cannot')
    .replace(/\bshan't\b/g, 'shall not')
    .replace(/\blet's\b/g, 'let us')
    .replace(/\bi'm\b/g, 'i am')
    .replace(/\b([a-z]+)n't\b/g, '$1 not')
    .replace(/\b([a-z]+)'re\b/g, '$1 are')
    .replace(/\b([a-z]+)'ve\b/g, '$1 have')
    .replace(/\b([a-z]+)'ll\b/g, '$1 will')
    .replace(/\b([a-z]+)'d\b/g, '$1 would')
    .replace(/\b(he|she|it|that|there|what|who|here|where|when|how)'s\b/g, '$1 is')

  s = s.replace(
    /\bone(?=\s+(?:percent|million|billion|thousand|hundred|year|years|month|months|week|weeks|day|days|hour|hours|minute|minutes|second|seconds|dollar|dollars|pound|pounds|euro|euros|third|fourth|fifth|half|quarter|time|times)\b)/g,
    '1'
  )
  s = s.replace(/\b([a-z]+)\b/g, (word) => NUMBER_WORD_MAP[word] ?? word)
  return s.replace(/\s+/g, ' ').trim()
}

/** 提取英文词元（小写，保留连字符拆分与数字，过滤纯单字母功能词） */
export function tokenizeEnglishWords(text: string, removeStopWords = false): string[] {
  if (!text) return []
  const cleaned = normalizeForMatch(text)
  const matches = cleaned.match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? []
  const out: string[] = []
  for (const raw of matches) {
    const token = raw.replace(/'(?:s|t|re|ve|ll|d|m)$/i, '')
    if (!token) continue
    if (token.length === 1 && !/^\d$/.test(token)) continue
    if (removeStopWords && ENGLISH_STOP_WORDS.has(token)) continue
    out.push(token)
  }
  return out
}

/** 轻量英文词干归一（复数/过去式/进行时），提升词重叠召回 */
function lightStem(word: string): string {
  if (word.length <= 3) return word
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`
  if (word.endsWith('ied') && word.length > 4) return `${word.slice(0, -3)}y`
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3)
  if (word.endsWith('ed') && word.length > 4) return word.slice(0, -2)
  if (word.endsWith('es') && word.length > 4) return word.slice(0, -2)
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1)
  return word
}

export function toStemSet(text: string, removeStopWords = false): Set<string> {
  const tokens = tokenizeEnglishWords(text, removeStopWords)
  const set = new Set<string>()
  for (const tok of tokens) {
    set.add(lightStem(tok))
  }
  return set
}

/**
 * 计算源文本在目标文本中的词覆盖率：|A ∩ B| / |A|。
 * 优先按去停用词实词计算；若实词为空，回退全词元计算。
 */
export function computeWordOverlap(sourceText: string, targetText: string): number {
  const srcContent = toStemSet(sourceText, true)
  const tgtContent = toStemSet(targetText, true)
  if (srcContent.size > 0 && tgtContent.size > 0) {
    let hit = 0
    for (const w of srcContent) {
      if (tgtContent.has(w)) hit += 1
    }
    return hit / srcContent.size
  }
  const srcAll = toStemSet(sourceText, false)
  const tgtAll = toStemSet(targetText, false)
  if (srcAll.size === 0 || tgtAll.size === 0) return 0
  let hit = 0
  for (const w of srcAll) {
    if (tgtAll.has(w)) hit += 1
  }
  return hit / srcAll.size
}

/** 计算两个英文短语的双向对称词重叠（Dice 系数） */
export function computeSymmetricWordOverlap(a: string, b: string): number {
  const setA = toStemSet(a, true)
  const setB = toStemSet(b, true)
  const useA = setA.size > 0 ? setA : toStemSet(a, false)
  const useB = setB.size > 0 ? setB : toStemSet(b, false)
  if (useA.size === 0 || useB.size === 0) return 0
  let hit = 0
  for (const w of useA) {
    if (useB.has(w)) hit += 1
  }
  return (2 * hit) / (useA.size + useB.size)
}

/** 极速提取 5 类细分题型（供统计聚合直接调用） */
export function extractQuestionSubType(raw: string | null | undefined): QuestionSubType | null {
  if (!raw) return null
  const m = raw.match(/【答案】[^\n（(]*[（(]\s*([^）)\n]+?)\s*[）)]/)
  if (!m) return null
  const candidate = m[1]!.trim()
  for (const st of QUESTION_SUB_TYPES) {
    if (candidate === st || candidate.includes(st)) return st
  }
  return null
}

/** 按【答案】/【定位】/【信号】/【替换】/【排除】拆分各段文本 */
function splitExplanationBlocks(raw: string): Record<string, string> {
  const normalized = raw.replace(/\r\n/g, '\n').trim()
  const blocks: Record<string, string> = {}
  const headerRe = /【(答案|定位|信号|替换|排除)】/g
  const matches: Array<{ key: string; index: number; end: number }> = []
  let m: RegExpExecArray | null
  while ((m = headerRe.exec(normalized)) !== null) {
    matches.push({ key: m[1]!, index: m.index, end: m.index + m[0].length })
  }
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i]!
    const nextStart = i + 1 < matches.length ? matches[i + 1]!.index : normalized.length
    const body = normalized.slice(cur.end, nextStart).trim()
    blocks[cur.key] = blocks[cur.key] ? `${blocks[cur.key]}\n${body}` : body
  }
  return blocks
}

/** 判断一行文本是否以中文为主 */
function isPredominantlyChinese(line: string): boolean {
  const zhCount = (line.match(/[\u4e00-\u9fff]/g) ?? []).length
  const enCount = (line.match(/[A-Za-z]/g) ?? []).length
  if (zhCount === 0) return false
  if (enCount === 0) return true
  // 包含如“男：欢迎来到《Business Matters》”这类译文行
  if (/^(?:男|女)\s*[:：]/.test(line.trim())) return true
  return zhCount >= 4 && zhCount * 2 >= enCount
}

/** 拆分【定位】块为英文原文句与中文译文 */
function parseLocateBlock(block: string | undefined): {
  locateEn: string | null
  locateZh: string | null
} {
  if (!block) return { locateEn: null, locateZh: null }
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  if (lines.length === 0) return { locateEn: null, locateZh: null }

  const enLines: string[] = []
  const zhLines: string[] = []
  let switchedToZh = false

  for (const line of lines) {
    if (!switchedToZh && isPredominantlyChinese(line)) {
      switchedToZh = true
    }
    if (switchedToZh) {
      zhLines.push(line)
    } else {
      enLines.push(line)
    }
  }

  const locateEn = enLines.length > 0 ? enLines.join(' ').replace(/\s+/g, ' ').trim() : null
  const locateZh = zhLines.length > 0 ? zhLines.join('').trim() : null
  return { locateEn, locateZh }
}

/** 解析【答案】块，提取子题型与英文答案正文 */
function parseAnswerBlock(block: string | undefined): {
  subType: QuestionSubType | null
  answerText: string | null
} {
  if (!block) return { subType: null, answerText: null }
  const firstLine = block.replace(/\n+/g, ' ').trim()
  let subType: QuestionSubType | null = null
  const subTypeMatch = firstLine.match(/[（(]\s*([^）)]+?)\s*[）)]/)
  if (subTypeMatch) {
    const rawSub = subTypeMatch[1]!.trim()
    for (const st of QUESTION_SUB_TYPES) {
      if (rawSub === st || rawSub.includes(st)) {
        subType = st
        break
      }
    }
  }

  // 去掉开头的字母标号和（题型）括号
  const stripped = firstLine
    .replace(/^[A-D]\s*(?:[.)）:：]\s*)?/i, '')
    .replace(/^[（(][^）)]+[）)]\s*/, '')
    .trim()

  return {
    subType,
    answerText: stripped.length > 0 ? stripped : null
  }
}

/** 解析【替换】块中的 `原文 ↔ 选项` 同义替换对 */
function parseParaphraseBlock(block: string | undefined): ParsedParaphrase[] {
  if (!block) return []
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

  const items: ParsedParaphrase[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    const arrowIdx = line.search(/[↔⇄→]|<->|->/)
    if (arrowIdx >= 0) {
      const arrowMatch = line.match(/[↔⇄→]|<->|->/)!
      const left = line.slice(0, arrowIdx).trim()
      let right = line.slice(arrowIdx + arrowMatch[0].length).trim()
      // 若箭头在行尾，右侧内容在下一行
      if (!right && i + 1 < lines.length) {
        i += 1
        right = lines[i]!.trim()
      }
      // 查看下一行是否是中文注释（不含箭头）
      let note: string | undefined
      if (i + 1 < lines.length && lines[i + 1]!.search(/[↔⇄→]|<->|->/) < 0) {
        i += 1
        note = lines[i]!.trim()
      }
      if (left || right) {
        items.push({ original: left, option: right, note })
      }
    } else if (items.length > 0) {
      const prev = items[items.length - 1]!
      prev.note = prev.note ? `${prev.note}；${line}` : line
    }
    i += 1
  }
  return items
}

interface RawDistractorEntry {
  originalLabel: string
  type: string
  reason: string
  borrowedQuote: string | null
  fullText: string
}

const KNOWN_DISTRACTOR_TYPES = [
  '原词陷阱',
  '未提及',
  '与原文相反',
  '张冠李戴',
  '偷换概念',
  '过度推断',
  '答非所问',
  '以偏概全',
  '无中生有',
  '因果倒置',
  '主体错位'
]

/** 解析【排除】块，保留原文描述用于后续按选项内容相似度重绑定 */
function parseRawDistractors(block: string | undefined): RawDistractorEntry[] {
  if (!block) return []
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

  const chunks: Array<{ label: string; lines: string[] }> = []
  for (const line of lines) {
    const m = line.match(/^([A-D])\s*[)）.、:：]\s*(.*)$/)
    if (m) {
      chunks.push({ label: m[1]!.toUpperCase(), lines: [m[2]!.trim()] })
    } else if (chunks.length > 0) {
      chunks[chunks.length - 1]!.lines.push(line)
    }
  }

  return chunks.map((chunk) => {
    const first = chunk.lines[0] ?? ''
    let type = '干扰项'
    let restFirst = first

    // 优先匹配已知干扰项类型
    const matchedKnown = KNOWN_DISTRACTOR_TYPES.find((t) => first.startsWith(t))
    if (matchedKnown) {
      type = matchedKnown
      restFirst = first.slice(matchedKnown.length).replace(/^[:：\s—-]+/, '').trim()
    } else {
      const tokenMatch = first.match(/^([\u4e00-\u9fff]{2,8})(?:\s+|$|[：:])(.*)$/)
      if (tokenMatch) {
        type = tokenMatch[1]!
        restFirst = tokenMatch[2]!.trim()
      }
    }

    const reasonParts: string[] = []
    if (restFirst) reasonParts.push(restFirst)
    let borrowedQuote: string | null = null

    for (let i = 1; i < chunk.lines.length; i++) {
      const l = chunk.lines[i]!
      const quoteMatch = l.match(/^借用原文\s*[:：]\s*(.+)$/)
      if (quoteMatch) {
        borrowedQuote = quoteMatch[1]!.trim()
      } else {
        reasonParts.push(l)
      }
    }

    const reason = reasonParts.join(' ').replace(/\s+/g, ' ').trim()
    return {
      originalLabel: chunk.label,
      type,
      reason,
      borrowedQuote,
      fullText: reason
    }
  })
}

/**
 * 守卫①：按英文内容相似度将【排除】条目绑定到真实 options.label，
 * 严禁按 A/B/C/D 字母硬匹配（免疫 41 题选项顺序重排）。
 */
function bindDistractorsToOptions(
  rawEntries: RawDistractorEntry[],
  options: OptionItem[],
  answerText: string | null,
  knownAnswerLabel?: string | null
): ParsedDistractor[] {
  if (rawEntries.length === 0) return []
  if (options.length === 0) {
    return rawEntries.map((e) => ({
      label: e.originalLabel,
      originalLabel: e.originalLabel,
      type: e.type,
      reason: e.reason,
      borrowedQuote: e.borrowedQuote
    }))
  }

  // 识别正确选项，避免把干扰项误绑到正确答案上
  let answerOptionLabel: string | null = knownAnswerLabel
    ? knownAnswerLabel.trim().toUpperCase()
    : null
  if (!answerOptionLabel && answerText) {
    let bestScore = 0
    for (const opt of options) {
      const score = computeSymmetricWordOverlap(answerText, opt.content)
      if (score > bestScore) {
        bestScore = score
        answerOptionLabel = opt.label.trim().toUpperCase()
      }
    }
    if (bestScore < 0.3) answerOptionLabel = null
  }

  const candidateOptions = options.filter(
    (opt) => opt.label.trim().toUpperCase() !== answerOptionLabel
  )
  const pool = candidateOptions.length >= rawEntries.length ? candidateOptions : options

  // 计算每条 distractor 与每个候选选项的内容匹配分（扣除 borrowedQuote 避免原文片段反干扰）
  const scoreMatrix: Array<{ entryIdx: number; label: string; score: number }> = []
  for (let i = 0; i < rawEntries.length; i++) {
    const entry = rawEntries[i]!
    // 用 reason（不含借用原文段）与选项英文内容比对：选项被引用时往往在句首或引号中出现
    const entryTextForMatch = entry.reason || entry.fullText
    const entryTokens = toStemSet(entryTextForMatch, true)
    const entryAllTokens = toStemSet(entryTextForMatch, false)
    const normEntry = normalizeForMatch(entryTextForMatch)

    for (const opt of pool) {
      const optLabel = opt.label.trim().toUpperCase()
      const optContentTokens = toStemSet(opt.content, true)
      const optAllTokens = toStemSet(opt.content, false)

      let score = 0
      if (optContentTokens.size > 0 && entryTokens.size > 0) {
        let hit = 0
        for (const tok of optContentTokens) {
          if (entryTokens.has(tok)) hit += 1
        }
        // 选项实词在排除分析中被提到的比例
        score = hit / optContentTokens.size
      } else if (optAllTokens.size > 0 && entryAllTokens.size > 0) {
        let hit = 0
        for (const tok of optAllTokens) {
          if (entryAllTokens.has(tok)) hit += 1
        }
        score = (hit / optAllTokens.size) * 0.5
      }

      // 选项整句作为子串出现在解析中时给高额加权
      const cleanOpt = normalizeForMatch(opt.content.replace(/[.?!]+$/, ''))
      if (cleanOpt.length >= 6 && normEntry.includes(cleanOpt)) {
        score += 1.0
      }

      scoreMatrix.push({ entryIdx: i, label: optLabel, score })
    }
  }

  // 按分数降序贪心做 1 对 1 匹配；仅接受 score > 0 的真实文本命中
  scoreMatrix.sort((a, b) => b.score - a.score)
  const assignedLabelByEntry = new Map<number, string>()
  const usedLabels = new Set<string>()

  for (const pair of scoreMatrix) {
    if (pair.score <= 0) break
    if (assignedLabelByEntry.has(pair.entryIdx) || usedLabels.has(pair.label)) continue
    assignedLabelByEntry.set(pair.entryIdx, pair.label)
    usedLabels.add(pair.label)
  }

  // 对个别完全未引用任何英文词的【排除】项，在剩余未分配的干扰选项中按原字母优先兜底
  const remainingPoolLabels = pool
    .map((o) => o.label.trim().toUpperCase())
    .filter((l) => !usedLabels.has(l))

  for (let i = 0; i < rawEntries.length; i++) {
    if (assignedLabelByEntry.has(i)) continue
    const orig = rawEntries[i]!.originalLabel
    const origIdx = remainingPoolLabels.indexOf(orig)
    if (origIdx >= 0) {
      assignedLabelByEntry.set(i, orig)
      remainingPoolLabels.splice(origIdx, 1)
    } else if (remainingPoolLabels.length > 0) {
      assignedLabelByEntry.set(i, remainingPoolLabels.shift()!)
    } else {
      assignedLabelByEntry.set(i, orig)
    }
  }

  return rawEntries
    .map((e, idx) => ({
      label: assignedLabelByEntry.get(idx) ?? e.originalLabel,
      originalLabel: e.originalLabel,
      type: e.type,
      reason: e.reason,
      borrowedQuote: e.borrowedQuote
    }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

export interface LocateEvidenceSpanOptions {
  /** 最大连续句跨度（默认 4） */
  maxSpan?: number
  /** 返回最多非重叠候选数（默认 5） */
  maxCandidates?: number
}

export interface EvidenceSpanCandidate {
  startIndex: number
  endIndex: number
  anchorIndex: number
  score: number
  recall: number
  precision: number
  bigramRecall: number
  matchedContentCount: number
}

export interface LocateEvidenceSpanResult {
  bestScore: number
  bestIndex: number
  bestCandidate: EvidenceSpanCandidate | null
  candidates: EvidenceSpanCandidate[]
}

function buildStemmedBigrams(stems: string[]): Set<string> {
  const bigrams = new Set<string>()
  for (let i = 0; i + 1 < stems.length; i++) {
    bigrams.add(`${stems[i]}_${stems[i + 1]}`)
  }
  return bigrams
}

function computeCompactSimilarity(a: string, b: string): number {
  const compactA = tokenizeEnglishWords(a, false).join('')
  const compactB = tokenizeEnglishWords(b, false).join('')
  if (compactA.length < 6 || compactB.length < 6) return 0
  if (compactA === compactB) return 1

  const shortS = compactA.length <= compactB.length ? compactA : compactB
  const longS = compactA.length <= compactB.length ? compactB : compactA
  if (longS.includes(shortS) && shortS.length / longS.length >= 0.65) {
    return 0.85
  }

  const countsA = new Map<string, number>()
  for (let i = 0; i + 1 < compactA.length; i++) {
    const bg = compactA.slice(i, i + 2)
    countsA.set(bg, (countsA.get(bg) ?? 0) + 1)
  }
  const countsB = new Map<string, number>()
  for (let i = 0; i + 1 < compactB.length; i++) {
    const bg = compactB.slice(i, i + 2)
    countsB.set(bg, (countsB.get(bg) ?? 0) + 1)
  }

  let overlap = 0
  for (const [bg, cntA] of countsA) {
    const cntB = countsB.get(bg) ?? 0
    if (cntB > 0) overlap += Math.min(cntA, cntB)
  }
  const total = compactA.length - 1 + (compactB.length - 1)
  const dice = total > 0 ? (2 * overlap) / total : 0
  return dice >= 0.78 ? dice : 0
}

/**
 * 在原文句列表中精确定位【定位】英文句对应的最佳连续句段（1–4 句）。
 * 支持左右端点修剪（Trimming）、recall/precision/bigramRecall 加权评分、
 * 区间内最佳锚点选择，以及 Top-5 非重叠候选输出（供单元级顺次消歧）。
 */
export function locateBestEvidenceSpan(
  locateEn: string | null,
  transcriptTexts: string[],
  options: LocateEvidenceSpanOptions = {}
): LocateEvidenceSpanResult {
  const empty: LocateEvidenceSpanResult = {
    bestScore: 0,
    bestIndex: -1,
    bestCandidate: null,
    candidates: []
  }
  if (!locateEn || transcriptTexts.length === 0) return empty

  const maxSpan = Math.max(1, Math.min(6, options.maxSpan ?? 4))
  const maxCandidates = Math.max(1, Math.min(10, options.maxCandidates ?? 5))

  const contentLocateSet = toStemSet(locateEn, true)
  const useContentOnly = contentLocateSet.size > 0
  const locateStemSet = useContentOnly ? contentLocateSet : toStemSet(locateEn, false)
  if (locateStemSet.size === 0) return empty

  const locateOrderedStems = tokenizeEnglishWords(locateEn, false).map(lightStem)
  const locateBigrams = buildStemmedBigrams(locateOrderedStems)

  const lineStemSets = transcriptTexts.map((t) => toStemSet(t, useContentOnly))
  const lineOrderedStems = transcriptTexts.map((t) =>
    tokenizeEnglishWords(t, false).map(lightStem)
  )

  // 预计算每句单句命中情况（用于端点修剪与区间内 anchorIndex 挑选）
  const lineSingleRecall: number[] = []
  const lineSingleBigramHit: number[] = []
  const lineScores: number[] = []

  for (let i = 0; i < transcriptTexts.length; i++) {
    const sSet = lineStemSets[i]!
    let hit = 0
    for (const tok of locateStemSet) {
      if (sSet.has(tok)) hit += 1
    }
    const singleRecall = hit / locateStemSet.size
    const singleBigrams = buildStemmedBigrams(lineOrderedStems[i]!)
    let bgHit = 0
    for (const bg of locateBigrams) {
      if (singleBigrams.has(bg)) bgHit += 1
    }
    const singleBgRecall = locateBigrams.size > 0 ? bgHit / locateBigrams.size : singleRecall
    lineSingleRecall.push(singleRecall)
    lineSingleBigramHit.push(bgHit)
    lineScores.push(singleRecall * 0.7 + singleBgRecall * 0.3)
  }

  type SpanEvalMetrics = {
    hit: number
    recall: number
    precision: number
    bigramRecall: number
  }
  const evalCache = new Map<number, SpanEvalMetrics>()
  const totalLines = transcriptTexts.length

  const evalSpan = (s: number, e: number): SpanEvalMetrics => {
    const cacheKey = s * totalLines + e
    const cached = evalCache.get(cacheKey)
    if (cached) return cached

    const union = new Set<string>()
    const mergedOrdered: string[] = []
    for (let k = s; k <= e; k++) {
      for (const tok of lineStemSets[k]!) union.add(tok)
      for (const tok of lineOrderedStems[k]!) mergedOrdered.push(tok)
    }
    if (union.size === 0) {
      const zero = { hit: 0, recall: 0, precision: 0, bigramRecall: 0 }
      evalCache.set(cacheKey, zero)
      return zero
    }
    let hit = 0
    for (const tok of locateStemSet) {
      if (union.has(tok)) hit += 1
    }
    const recall = hit / locateStemSet.size
    const precision = hit / union.size
    let bigramRecall = recall
    if (locateBigrams.size > 0) {
      const spanBigrams = buildStemmedBigrams(mergedOrdered)
      let bgHit = 0
      for (const bg of locateBigrams) {
        if (spanBigrams.has(bg)) bgHit += 1
      }
      bigramRecall = bgHit / locateBigrams.size
    }
    const res = { hit, recall, precision, bigramRecall }
    evalCache.set(cacheKey, res)
    return res
  }

  const seenSpans = new Set<string>()
  const allCandidates: EvidenceSpanCandidate[] = []

  for (let i = 0; i < transcriptTexts.length; i++) {
    for (let span = 1; span <= maxSpan && i + span - 1 < transcriptTexts.length; span++) {
      let s = i
      let e = i + span - 1

      // 左右端点修剪（Trimming）：裁掉对命中无实质贡献的头/尾句
      while (s < e) {
        const cur = evalSpan(s, e)
        const rightSub = evalSpan(s + 1, e)
        const leftHitDrop = cur.hit - rightSub.hit
        const leftRecallDrop = cur.recall - rightSub.recall
        if (
          (leftHitDrop <= 1 && leftRecallDrop < 0.12) ||
          (lineSingleRecall[s]! < 0.12 && lineSingleBigramHit[s]! === 0)
        ) {
          s += 1
          continue
        }

        const leftSub = evalSpan(s, e - 1)
        const rightHitDrop = cur.hit - leftSub.hit
        const rightRecallDrop = cur.recall - leftSub.recall
        if (
          (rightHitDrop <= 1 && rightRecallDrop < 0.12) ||
          (lineSingleRecall[e]! < 0.12 && lineSingleBigramHit[e]! === 0)
        ) {
          e -= 1
          continue
        }
        break
      }

      const key = `${s}:${e}`
      if (seenSpans.has(key)) continue
      seenSpans.add(key)

      const metrics = evalSpan(s, e)
      if (metrics.hit === 0) continue

      const trimmedSpan = e - s + 1
      const score =
        metrics.recall * 0.58 +
        metrics.precision * 0.18 +
        metrics.bigramRecall * 0.24 -
        0.015 * (trimmedSpan - 1)

      // 在最佳区间内选单句匹配度最高者作为 anchorIndex
      let anchorIndex = s
      let bestLineScore = -1
      for (let k = s; k <= e; k++) {
        if (lineScores[k]! > bestLineScore) {
          bestLineScore = lineScores[k]!
          anchorIndex = k
        }
      }

      allCandidates.push({
        startIndex: s,
        endIndex: e,
        anchorIndex,
        score: Math.max(0, score),
        recall: metrics.recall,
        precision: metrics.precision,
        bigramRecall: metrics.bigramRecall,
        matchedContentCount: metrics.hit
      })
    }
  }

  if (allCandidates.length === 0) return empty

  allCandidates.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-6) return b.score - a.score
    const spanA = a.endIndex - a.startIndex
    const spanB = b.endIndex - b.startIndex
    if (spanA !== spanB) return spanA - spanB
    return a.anchorIndex - b.anchorIndex
  })

  // 挑选 Top-K 非重叠候选
  const candidates: EvidenceSpanCandidate[] = []
  for (const cand of allCandidates) {
    const overlaps = candidates.some(
      (picked) => !(cand.endIndex < picked.startIndex || cand.startIndex > picked.endIndex)
    )
    if (overlaps) continue
    candidates.push(cand)
    if (candidates.length >= maxCandidates) break
  }

  const best = candidates[0] ?? null
  return {
    bestScore: best ? best.score : 0,
    bestIndex: best ? best.anchorIndex : -1,
    bestCandidate: best,
    candidates
  }
}

export interface ParseExplanationContext {
  options?: OptionItem[]
  /** 已知真值答案字母（如有，用于辅助干扰项重绑定避开正确项） */
  answerLabel?: string | null
  /** 同卷同 Section 的原文英文句列表（用于计算【定位】一致性守卫） */
  sectionTranscriptTexts?: string[]
}

/**
 * 纯函数解析官方结构化听力解析，内置两项红队一致性守卫。
 */
export function parseExplanation(
  raw: string | null | undefined,
  context: ParseExplanationContext = {}
): ParsedExplanation | null {
  if (!raw || !raw.trim()) return null

  const blocks = splitExplanationBlocks(raw)
  const { subType, answerText } = parseAnswerBlock(blocks['答案'])
  const { locateEn, locateZh } = parseLocateBlock(blocks['定位'])
  const signalNote = blocks['信号'] ? blocks['信号'].replace(/\n+/g, ' ').trim() : null
  const paraphrases = parseParaphraseBlock(blocks['替换'])
  const rawDistractors = parseRawDistractors(blocks['排除'])

  const options = context.options ?? []
  const distractors = bindDistractorsToOptions(
    rawDistractors,
    options,
    answerText,
    context.answerLabel
  )

  // 守卫②：计算 isAligned（【定位】与原文词重叠 >= 0.35 且 【答案】与四选项最高重叠 >= 0.45）
  let answerAligned = true
  if (options.length > 0 && answerText) {
    let maxOptOverlap = 0
    for (const opt of options) {
      const sym = computeSymmetricWordOverlap(answerText, opt.content)
      const fwd = computeWordOverlap(answerText, opt.content)
      const rev = computeWordOverlap(opt.content, answerText)
      const compactSim = computeCompactSimilarity(answerText, opt.content)
      const score = Math.max(sym, Math.min(fwd, rev), compactSim)
      if (score > maxOptOverlap) maxOptOverlap = score
    }
    answerAligned = maxOptOverlap >= 0.45
  }

  let locateAligned = true
  if (context.sectionTranscriptTexts && context.sectionTranscriptTexts.length > 0) {
    if (!locateEn) {
      locateAligned = false
    } else {
      const spanRes = locateBestEvidenceSpan(locateEn, context.sectionTranscriptTexts)
      const effectiveScore = spanRes.bestCandidate
        ? Math.max(spanRes.bestScore, spanRes.bestCandidate.recall)
        : 0
      locateAligned = effectiveScore >= 0.35
    }
  }

  const isAligned = answerAligned && locateAligned

  return {
    raw,
    subType,
    answerText,
    locateEn,
    locateZh,
    signalNote,
    paraphrases,
    distractors,
    isAligned
  }
}

/**
 * 根据误选选项命中【排除】中的干扰陷阱，自动推荐 1–2 个新版 8 项错因标签。
 * 当解析未通过一致性守卫（isAligned === false）时静默降级返回空数组。
 */
export function inferSuggestedErrorTags(
  parsed: ParsedExplanation | null | undefined,
  selectedLabel: string | null | undefined,
  options?: OptionItem[]
): WrongBookPresetTag[] {
  if (!parsed || !parsed.isAligned) return []
  const normalizedSelected = selectedLabel?.trim().toUpperCase()
  if (!normalizedSelected) return []

  const tags: WrongBookPresetTag[] = []
  const pushUnique = (tag: WrongBookPresetTag): void => {
    if (!tags.includes(tag) && tags.length < 2) {
      tags.push(tag)
    }
  }

  // 若调用方另行传入了 options 且 parsed.distractors 为空，不做硬猜
  const validOptionLabels = options?.map((o) => o.label.trim().toUpperCase())
  if (validOptionLabels && validOptionLabels.length > 0 && !validOptionLabels.includes(normalizedSelected)) {
    return []
  }

  const matchedDistractor = parsed.distractors.find(
    (d) => d.label.trim().toUpperCase() === normalizedSelected
  )

  if (matchedDistractor) {
    const t = matchedDistractor.type
    if (t.includes('原词陷阱') || Boolean(matchedDistractor.borrowedQuote)) {
      pushUnique('原词陷阱')
    }
    if (t.includes('偷换概念')) {
      pushUnique('同义替换误判')
    }
    if (t.includes('张冠李戴') || t.includes('主体')) {
      pushUnique('主体/态度误判')
    }
    if (t.includes('相反')) {
      pushUnique('主体/态度误判')
      pushUnique('同义替换误判')
    }
    if (t.includes('过度推断')) {
      pushUnique('主体/态度误判')
      pushUnique('审题漏看')
    }
    if (t.includes('答非所问') || t.includes('以偏概全')) {
      pushUnique('审题漏看')
    }
    if (t.includes('未提及') || t.includes('无中生有')) {
      pushUnique('记忆/信号漏听')
      pushUnique('审题漏看')
    }
  }

  // 结合子题型与解析特征补足至 1–2 个标签
  if (tags.length < 2 && parsed.subType === '态度观点题') {
    pushUnique('主体/态度误判')
  }
  if (tags.length < 2 && parsed.paraphrases.length > 0 && tags[0] === '原词陷阱') {
    pushUnique('同义替换误判')
  }
  if (
    tags.length < 2 &&
    parsed.signalNote &&
    /转折|but|however|因果|强调|信号|开头|结尾|提问/.test(parsed.signalNote)
  ) {
    pushUnique('记忆/信号漏听')
  }
  if (tags.length === 0) {
    pushUnique(parsed.paraphrases.length > 0 ? '同义替换误判' : '记忆/信号漏听')
  }

  return tags.slice(0, 2)
}
