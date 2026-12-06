#!/usr/bin/env tsx
/**
 * 为 `resources/reading-bank.json` 内的全部四六级仔细阅读（Section C1/C2，共 264 篇）
 * 计算四维多指标难度分与三档分级，并原地写入 `difficulty` / `difficultyScore` / `difficultyMeta`。
 *
 * 用法：
 *   npx tsx scripts/ingest/grade-reading-difficulty.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export type ReadingDifficultyLevel = 1 | 2 | 3

export interface ReadingDifficultyMeta {
  wordCount: number
  avgSentenceLen: number
  longSentenceRatio: number
  advancedVocabRatio: number
  inferQuestionCount: number
  fkGrade: number
  tags: string[]
}

export interface GradeableParagraph {
  label?: string
  textEn: string
  textZh?: string
}

export interface GradeableOption {
  label: string
  content: string
  contentZh?: string
}

export interface GradeableQuestion {
  qNo: number
  stem: string
  stemZh?: string
  options?: GradeableOption[]
  answerLabel: string
  locatePara?: string
  explanation?: string
}

export interface GradeablePassage {
  sectionCode: string
  passageType: string
  title?: string
  paragraphs: GradeableParagraph[]
  questions: GradeableQuestion[]
  difficulty?: ReadingDifficultyLevel
  difficultyScore?: number
  difficultyMeta?: ReadingDifficultyMeta
}

export interface GradeablePaper {
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  title: string
  source: string
  passages: GradeablePassage[]
}

interface WordbookPayload {
  entries?: {
    cet4_core?: Array<{ word?: string; examFreq?: number }>
    cet6_core?: Array<{ word?: string; examFreq?: number }>
  }
}

const ROOT = resolve(__dirname, '../..')
const WORDBOOKS_PATH = resolve(ROOT, 'resources/wordbooks.json')
const READING_BANK_PATH = resolve(ROOT, 'resources/reading-bank.json')

/**
 * 基础高频功能词与常见中小学核心词（避免将基础常用词误判为高阶词汇）
 */
const BASIC_HIGH_FREQ_WORDS = new Set([
  // 代词、冠词、介词、连词、助动词、常见副词与数词
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'because', 'as', 'until', 'while', 'of', 'at', 'by',
  'for', 'with', 'about', 'against', 'between', 'into', 'through', 'during', 'before', 'after',
  'above', 'below', 'to', 'from', 'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again',
  'further', 'then', 'once', 'here', 'there', 'when', 'where', 'why', 'how', 'all', 'any', 'both',
  'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same',
  'so', 'than', 'too', 'very', 's', 't', 'can', 'will', 'just', 'don', 'should', 'now', 'i', 'me',
  'my', 'myself', 'we', 'our', 'ours', 'ourselves', 'you', 'your', 'yours', 'yourself', 'yourselves',
  'he', 'him', 'his', 'himself', 'she', 'her', 'hers', 'herself', 'it', 'its', 'itself', 'they',
  'them', 'their', 'theirs', 'themselves', 'what', 'which', 'who', 'whom', 'this', 'that', 'these',
  'those', 'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having',
  'do', 'does', 'did', 'doing', 'would', 'could', 'ought', 'may', 'might', 'must', 'shall', 'need',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'hundred', 'thousand',
  'million', 'billion', 'first', 'second', 'third', 'last', 'next', 'many', 'much', 'little', 'less',
  'least', 'well', 'also', 'even', 'still', 'yet', 'already', 'always', 'often', 'sometimes', 'never',
  'ever', 'almost', 'nearly', 'quite', 'rather', 'really', 'actually', 'usually', 'maybe', 'perhaps',
  'however', 'though', 'although', 'since', 'unless', 'whether', 'either', 'neither', 'nor', 'else',
  // 常见基础实词（中小学阶段高频）
  'people', 'person', 'man', 'men', 'woman', 'women', 'child', 'children', 'boy', 'girl', 'family',
  'friend', 'parent', 'mother', 'father', 'home', 'house', 'room', 'door', 'window', 'table', 'chair',
  'bed', 'food', 'water', 'drink', 'eat', 'dinner', 'lunch', 'breakfast', 'coffee', 'tea', 'milk',
  'bread', 'meat', 'fruit', 'apple', 'money', 'price', 'cost', 'pay', 'buy', 'sell', 'spend', 'save',
  'store', 'shop', 'market', 'school', 'class', 'student', 'teacher', 'professor', 'book', 'page',
  'paper', 'word', 'name', 'story', 'news', 'letter', 'question', 'answer', 'problem', 'idea', 'fact',
  'reason', 'way', 'time', 'year', 'month', 'week', 'day', 'hour', 'minute', 'night', 'morning',
  'evening', 'today', 'yesterday', 'tomorrow', 'world', 'country', 'nation', 'city', 'town', 'place',
  'area', 'part', 'side', 'top', 'bottom', 'front', 'back', 'end', 'point', 'line', 'kind', 'type',
  'sort', 'lot', 'number', 'group', 'team', 'company', 'business', 'job', 'work', 'worker', 'office',
  'government', 'state', 'law', 'right', 'power', 'system', 'plan', 'goal', 'result', 'effect',
  'change', 'life', 'live', 'die', 'death', 'body', 'head', 'face', 'eye', 'hand', 'arm', 'leg',
  'foot', 'feet', 'heart', 'mind', 'brain', 'health', 'healthy', 'sick', 'ill', 'doctor', 'hospital',
  'car', 'bus', 'train', 'plane', 'road', 'street', 'drive', 'walk', 'run', 'move', 'go', 'come',
  'get', 'give', 'take', 'make', 'let', 'put', 'set', 'keep', 'hold', 'bring', 'carry', 'send',
  'turn', 'open', 'close', 'start', 'begin', 'stop', 'finish', 'try', 'use', 'find', 'look', 'see',
  'watch', 'hear', 'listen', 'say', 'tell', 'talk', 'speak', 'ask', 'call', 'know', 'think', 'feel',
  'want', 'like', 'love', 'hate', 'hope', 'wish', 'need', 'seem', 'appear', 'become', 'remain',
  'stay', 'wait', 'leave', 'reach', 'follow', 'lead', 'help', 'play', 'read', 'write', 'learn',
  'study', 'teach', 'understand', 'believe', 'remember', 'forget', 'mean', 'show', 'happen', 'grow',
  'build', 'create', 'cause', 'allow', 'win', 'lose', 'fail', 'sleep', 'wake', 'wear', 'sit', 'stand',
  'fall', 'drop', 'cut', 'break', 'hit', 'kill', 'good', 'bad', 'great', 'big', 'small', 'large',
  'little', 'long', 'short', 'high', 'low', 'tall', 'old', 'young', 'new', 'early', 'late', 'fast',
  'quick', 'slow', 'hard', 'easy', 'difficult', 'simple', 'clear', 'true', 'false', 'real', 'wrong',
  'sure', 'able', 'possible', 'important', 'necessary', 'common', 'public', 'personal', 'private',
  'special', 'different', 'similar', 'full', 'empty', 'rich', 'poor', 'free', 'busy', 'happy', 'sad',
  'angry', 'afraid', 'ready', 'safe', 'strong', 'weak', 'hot', 'cold', 'warm', 'cool', 'dark', 'light',
  'black', 'white', 'red', 'blue', 'green', 'yellow', 'nice', 'fine', 'best', 'better', 'worse', 'worst',
  'thing', 'something', 'anything', 'nothing', 'everything', 'someone', 'anyone', 'everyone', 'noone',
  'science', 'art', 'music', 'sport', 'game', 'movie', 'film', 'phone', 'computer', 'internet',
  'decision', 'choice', 'chance', 'experience', 'knowledge', 'skill', 'ability', 'worth', 'value'
])

/**
 * 句法从句与逻辑连接词
 */
const CLAUSE_CONNECTIVES = new Set([
  'which', 'that', 'although', 'though', 'whereas', 'nevertheless', 'nonetheless',
  'despite', 'unless', 'whereby', 'provided', 'consequently', 'moreover', 'furthermore',
  'however', 'therefore', 'meanwhile', 'otherwise', 'hence', 'thus', 'albeit', 'notwithstanding'
])

/**
 * 常见缩写词（分句前屏蔽其句点）
 */
const ABBR_PATTERN = /\b(?:Dr|Mr|Mrs|Ms|Prof|St|Inc|Ltd|Co|No|Fig|Vol|vs|etc|e\.g|i\.e|U\.S|U\.K|Ph\.D|a\.m|p\.m)\./gi

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

/**
 * 简单英文词形归一化（去除常见屈折/派生后缀）
 */
function normalizeLemmaCandidates(rawLower: string): string[] {
  const candidates = [rawLower]
  const w = rawLower
  if (w.endsWith('ies') && w.length > 4) {
    candidates.push(`${w.slice(0, -3)}y`)
  } else if (w.endsWith('es') && w.length > 4) {
    candidates.push(w.slice(0, -2))
    candidates.push(w.slice(0, -1))
  } else if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) {
    candidates.push(w.slice(0, -1))
  }
  if (w.endsWith('ied') && w.length > 4) {
    candidates.push(`${w.slice(0, -3)}y`)
  } else if (w.endsWith('ed') && w.length > 4) {
    const stem = w.slice(0, -2)
    candidates.push(stem)
    candidates.push(`${stem}e`)
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      candidates.push(stem.slice(0, -1))
    }
  }
  if (w.endsWith('ing') && w.length > 5) {
    const stem = w.slice(0, -3)
    candidates.push(stem)
    candidates.push(`${stem}e`)
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      candidates.push(stem.slice(0, -1))
    }
  }
  if (w.endsWith('ly') && w.length > 4) {
    const stem = w.slice(0, -2)
    candidates.push(stem)
    if (stem.endsWith('i')) candidates.push(`${stem.slice(0, -1)}y`)
    candidates.push(`${stem}e`)
  }
  return candidates
}

function loadWordSets(): { cet4Set: Set<string>; cet6AllSet: Set<string> } {
  const raw = JSON.parse(readFileSync(WORDBOOKS_PATH, 'utf8')) as WordbookPayload
  const cet4Set = new Set<string>()
  const cet6AllSet = new Set<string>()

  for (const item of raw.entries?.cet4_core ?? []) {
    const w = (item.word ?? '').trim().toLowerCase()
    if (w && /^[a-z]+$/.test(w)) cet4Set.add(w)
  }
  for (const w of cet4Set) cet6AllSet.add(w)
  for (const item of raw.entries?.cet6_core ?? []) {
    const w = (item.word ?? '').trim().toLowerCase()
    if (w && /^[a-z]+$/.test(w)) cet6AllSet.add(w)
  }

  return { cet4Set, cet6AllSet }
}

function isInKnownSet(wordLower: string, knownSet: Set<string>): boolean {
  for (const cand of normalizeLemmaCandidates(wordLower)) {
    if (BASIC_HIGH_FREQ_WORDS.has(cand) || knownSet.has(cand)) return true
  }
  return false
}

/**
 * 估算英文单词音节数
 */
function countSyllables(word: string): number {
  let w = word.toLowerCase().replace(/[^a-z]/g, '')
  if (!w) return 0
  if (w.length <= 3) return 1

  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '')
  w = w.replace(/^y/, '')
  const groups = w.match(/[aeiouy]{1,2}/g)
  return Math.max(1, groups ? groups.length : 1)
}

/**
 * 屏蔽缩写与小数点后分句
 */
function splitSentences(text: string): string[] {
  const masked = text
    .replace(/\u2026|\.\.\./g, ' ')
    .replace(/(\d)\.(\d)/g, '$1_$2')
    .replace(ABBR_PATTERN, (m) => m.replace(/\./g, '_'))
    // 单字母缩写如 J. K. Rowling
    .replace(/\b([A-Z])\./g, '$1_')

  const rawSentences = masked.split(/[.!?]+(?:\s+|["”’)\]]+\s*|$)/)
  return rawSentences
    .map((s) => s.trim())
    .filter((s) => /[A-Za-z]{2,}/.test(s))
}

/**
 * 提取句子中的词序列（保留原始大小写以识别非句首专有名词）
 */
function extractWordsWithCase(sentence: string): string[] {
  return sentence.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) ?? []
}

function tokenizeLowerLetters(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => w.length >= 1)
}

/**
 * 判定单题是否属于非直接细节定位的高阶思维题（推理/态度/主旨/词义指代/EXCEPT-NOT排除题）
 */
function isInferentialQuestion(q: GradeableQuestion): boolean {
  const stem = (q.stem ?? '').trim()
  if (
    /\b(infer|imply|implies|implied|suggest|suggests|suggested|conclude|conclusion|deduce|indicate)\b/i.test(stem) ||
    /\b(attitude|tone)\b/i.test(stem) ||
    /\b(feel about|think of|author'?s view|author'?s opinion)\b/i.test(stem) ||
    /\b(main idea|mainly about|mainly discusses|best title|primary purpose|intended to|written to|purpose of the passage)\b/i.test(stem) ||
    /\b(refers? to|mean by|meaning of|closest in meaning|stand for)\b/i.test(stem) ||
    /\b(the word|the phrase)\s+["“][^"”]+["”]/i.test(stem) ||
    /\b(EXCEPT|NOT)\b/.test(stem) ||
    /which of the following is (?:not|false)/i.test(stem)
  ) {
    return true
  }

  const exp = q.explanation ?? ''
  if (!exp) return false

  const panMatch = exp.match(/\*\*【判型】\*\*\s*([\s\S]*?)(?:\n\s*\*\*【|$)/)
  const panText = (panMatch ? panMatch[1] : exp)
    // 移除常见否定描述，避免把“没有 infer/suggest/imply 等推断标记”“属于细节题”误判为推理题
    .replace(/没有[^。\n]*推断标记/g, '')
    .replace(/非推理[^。\n]*/g, '')
    .replace(/不是推理[^。\n]*/g, '')

  if (/属于细节题|直接信息查找|具体信息|直接陈述/.test(panText) && !/概括后推出|推导出|言外之意/.test(panText)) {
    return false
  }

  return /推理|推断|言外之意|概括后推出|态度题|作者态度|情感态度|主旨|中心思想|最佳标题|写作目的|词义|指代|排除题/.test(
    panText
  )
}

/**
 * 计算单题 4 个选项间的词面重合度（6 对组合平均 Jaccard）
 */
function computeOptionOverlap(q: GradeableQuestion): number {
  const opts = q.options ?? []
  if (opts.length < 2) return 0

  const optSets = opts.map((opt) => {
    const words = tokenizeLowerLetters(opt.content)
      .map((w) => normalizeLemmaCandidates(w)[1] ?? w)
      .filter((w) => w.length >= 3 && !BASIC_HIGH_FREQ_WORDS.has(w))
    return new Set(words)
  })

  let sum = 0
  let pairs = 0
  for (let i = 0; i < optSets.length; i += 1) {
    for (let j = i + 1; j < optSets.length; j += 1) {
      const a = optSets[i]
      const b = optSets[j]
      if (a.size === 0 && b.size === 0) {
        pairs += 1
        continue
      }
      let inter = 0
      for (const w of a) {
        if (b.has(w)) inter += 1
      }
      const union = a.size + b.size - inter
      sum += union > 0 ? inter / union : 0
      pairs += 1
    }
  }
  return pairs > 0 ? sum / pairs : 0
}

interface RawPassageFeatures {
  paperIdx: number
  passageIdx: number
  level: 'CET4' | 'CET6'
  paperTitle: string
  sectionCode: string
  // 输出字段
  wordCount: number
  avgSentenceLen: number
  longSentenceRatio: number
  advancedVocabRatio: number
  inferQuestionCount: number
  fkGrade: number
  // 内部子特征
  avgWordLen: number
  avgSyllablesPerWord: number
  guiraudIndex: number
  clauseConnectiveDensity: number
  qaTotalWords: number
  optionOverlapRatio: number
  abstractNounDensity: number
}

function extractFeatures(
  paper: GradeablePaper,
  paperIdx: number,
  passage: GradeablePassage,
  passageIdx: number,
  knownSet: Set<string>
): RawPassageFeatures {
  const fullText = passage.paragraphs.map((p) => p.textEn).join('\n')
  const sentences = splitSentences(fullText)

  let totalWords = 0
  let totalLetters = 0
  let totalSyllables = 0
  let longSentenceCount = 0
  let connectiveCount = 0
  let abstractNounCount = 0
  let totalContentWords = 0
  let advancedVocabCount = 0
  const uniqueContentWords = new Set<string>()

  const abstractSuffixRegex =
    /^[a-z]{4,}(?:tions?|sions?|ments?|it(?:y|ies)|ness(?:es)?|ances?|ences?|isms?)$/

  for (const sent of sentences) {
    const tokens = extractWordsWithCase(sent)
    if (tokens.length === 0) continue

    totalWords += tokens.length
    if (tokens.length >= 25) longSentenceCount += 1

    for (let idx = 0; idx < tokens.length; idx += 1) {
      const rawTok = tokens[idx]
      const cleanLetters = rawTok.replace(/[^A-Za-z]/g, '')
      if (!cleanLetters) continue

      const lower = cleanLetters.toLowerCase()
      totalLetters += lower.length
      totalSyllables += countSyllables(lower)

      if (CLAUSE_CONNECTIVES.has(lower)) connectiveCount += 1
      if (abstractSuffixRegex.test(lower)) abstractNounCount += 1

      // 排除非句首专有名词（首字母大写且非全大写常见词，且不在句首）
      const isNonInitialCapitalized = idx > 0 && /^[A-Z][a-z]+$/.test(cleanLetters)
      if (isNonInitialCapitalized) continue

      if (lower.length < 2) continue

      totalContentWords += 1
      if (BASIC_HIGH_FREQ_WORDS.has(lower)) continue

      const lemma = normalizeLemmaCandidates(lower)[1] ?? lower
      uniqueContentWords.add(lemma)

      if (!isInKnownSet(lower, knownSet)) {
        advancedVocabCount += 1
      }
    }
  }

  const safeWords = Math.max(1, totalWords)
  const safeSentences = Math.max(1, sentences.length)
  const safeContent = Math.max(1, totalContentWords)

  const avgSentenceLen = totalWords / safeSentences
  const longSentenceRatio = (longSentenceCount / safeSentences) * 100
  const advancedVocabRatio = (advancedVocabCount / safeContent) * 100
  const avgWordLen = totalLetters / safeWords
  const avgSyllablesPerWord = totalSyllables / safeWords
  const guiraudIndex = uniqueContentWords.size / Math.sqrt(safeContent)
  const clauseConnectiveDensity = (connectiveCount / safeWords) * 100
  const fkGrade = 0.39 * avgSentenceLen + 11.8 * avgSyllablesPerWord - 15.59
  const abstractNounDensity = (abstractNounCount / safeWords) * 100

  let inferQuestionCount = 0
  let qaTotalWords = 0
  let overlapSum = 0
  const questions = passage.questions ?? []

  for (const q of questions) {
    if (isInferentialQuestion(q)) inferQuestionCount += 1
    qaTotalWords += tokenizeLowerLetters(q.stem ?? '').length
    for (const opt of q.options ?? []) {
      qaTotalWords += tokenizeLowerLetters(opt.content ?? '').length
    }
    overlapSum += computeOptionOverlap(q)
  }

  const optionOverlapRatio = questions.length > 0 ? overlapSum / questions.length : 0

  return {
    paperIdx,
    passageIdx,
    level: paper.level,
    paperTitle: paper.title,
    sectionCode: passage.sectionCode,
    wordCount: totalWords,
    avgSentenceLen: round1(avgSentenceLen),
    longSentenceRatio: round1(longSentenceRatio),
    advancedVocabRatio: round1(advancedVocabRatio),
    inferQuestionCount,
    fkGrade: round1(fkGrade),
    avgWordLen,
    avgSyllablesPerWord,
    guiraudIndex,
    clauseConnectiveDensity,
    qaTotalWords,
    optionOverlapRatio,
    abstractNounDensity
  }
}

function computeZArray(values: number[]): number[] {
  const n = values.length
  if (n === 0) return []
  const mean = values.reduce((a, b) => a + b, 0) / n
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n
  const std = Math.sqrt(variance)
  if (std < 1e-9) return values.map(() => 0)
  return values.map((v) => clamp((v - mean) / std, -2.5, 2.5))
}

function selectTags(
  difficulty: ReadingDifficultyLevel,
  z: {
    longSent: number
    avgSent: number
    advVocab: number
    inferQ: number
    overlap: number
    wordCount: number
    abstractNoun: number
  },
  inferQuestionCount: number
): string[] {
  const candidates: Array<{ tag: string; score: number }> = [
    { tag: '长难句密集', score: (z.longSent + z.avgSent) / 2 },
    { tag: '高阶词汇多', score: z.advVocab },
    { tag: '推理题偏多', score: inferQuestionCount >= 3 ? Math.max(z.inferQ, 0.9) : z.inferQ },
    { tag: '干扰项隐蔽', score: z.overlap },
    { tag: '篇章较长', score: z.wordCount },
    { tag: '语义抽象', score: z.abstractNoun }
  ]

  const threshold = difficulty === 1 ? 1.25 : 0.7
  const highTags = candidates
    .filter((c) => c.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, difficulty === 1 ? 1 : 2)
    .map((c) => c.tag)

  if (difficulty === 1) {
    const baseTags: string[] = []
    if ((z.longSent + z.avgSent + z.advVocab) / 3 <= 0.1) baseTags.push('语篇平实')
    if (inferQuestionCount <= 1) baseTags.push('定位直接')
    if (baseTags.length === 0) baseTags.push('语篇平实')
    return highTags.length > 0 ? [baseTags[0], highTags[0]] : baseTags.slice(0, 2)
  }

  if (highTags.length > 0) return highTags

  // 难度 2/3 但各维度均衡时，取最突出的 1 个特征标签
  const top = [...candidates].sort((a, b) => b.score - a.score)[0]
  return [top.tag]
}

function gradeLevelGroup(
  group: RawPassageFeatures[],
  papers: GradeablePaper[]
): Array<{
  paperTitle: string
  sectionCode: string
  difficulty: ReadingDifficultyLevel
  difficultyScore: number
  meta: ReadingDifficultyMeta
}> {
  if (group.length === 0) return []

  // 维度 1：词汇复杂度 (30%)
  const zAdv = computeZArray(group.map((g) => g.advancedVocabRatio))
  const zWordLen = computeZArray(group.map((g) => g.avgWordLen))
  const zSyll = computeZArray(group.map((g) => g.avgSyllablesPerWord))
  const zGuiraud = computeZArray(group.map((g) => g.guiraudIndex))

  // 维度 2：句法与可读性复杂度 (30%)
  const zAvgSent = computeZArray(group.map((g) => g.avgSentenceLen))
  const zLongSent = computeZArray(group.map((g) => g.longSentenceRatio))
  const zClause = computeZArray(group.map((g) => g.clauseConnectiveDensity))
  const zFk = computeZArray(group.map((g) => g.fkGrade))

  // 维度 3：题型与设问复杂度 (25%)
  const zInfer = computeZArray(group.map((g) => g.inferQuestionCount))
  const zQaWords = computeZArray(group.map((g) => g.qaTotalWords))
  const zOverlap = computeZArray(group.map((g) => g.optionOverlapRatio))

  // 维度 4：篇章体量与抽象度 (15%)
  const zWordCount = computeZArray(group.map((g) => g.wordCount))
  const zAbstract = computeZArray(group.map((g) => g.abstractNounDensity))

  const totalZs = group.map((_, i) => {
    const vocabZ = (zAdv[i] + zWordLen[i] + zSyll[i] + zGuiraud[i]) / 4
    const syntaxZ = (zAvgSent[i] + zLongSent[i] + zClause[i] + zFk[i]) / 4
    const questionZ = 0.5 * zInfer[i] + 0.25 * zQaWords[i] + 0.25 * zOverlap[i]
    const discourseZ = (zWordCount[i] + zAbstract[i]) / 2
    return 0.3 * vocabZ + 0.3 * syntaxZ + 0.25 * questionZ + 0.15 * discourseZ
  })

  const minZ = Math.min(...totalZs)
  const maxZ = Math.max(...totalZs)
  const span = maxZ - minZ

  const scored = group.map((feat, i) => {
    const score =
      span > 1e-9 ? Math.round(15 + ((totalZs[i] - minZ) / span) * 80) : 55
    return {
      idx: i,
      feat,
      totalZ: totalZs[i],
      score: clamp(score, 15, 95)
    }
  })

  // 按总分升序排列，同级别内按 30% / 45% / 25% 分位定档
  const sorted = [...scored].sort((a, b) => a.score - b.score || a.totalZ - b.totalZ)
  const n = sorted.length
  const cut1 = Math.round(n * 0.3)
  const cut2 = Math.round(n * 0.75)

  const results: Array<{
    paperTitle: string
    sectionCode: string
    difficulty: ReadingDifficultyLevel
    difficultyScore: number
    meta: ReadingDifficultyMeta
  }> = []

  for (let rank = 0; rank < n; rank += 1) {
    const item = sorted[rank]
    const difficulty: ReadingDifficultyLevel = rank < cut1 ? 1 : rank < cut2 ? 2 : 3
    const i = item.idx
    const tags = selectTags(
      difficulty,
      {
        longSent: zLongSent[i],
        avgSent: zAvgSent[i],
        advVocab: zAdv[i],
        inferQ: zInfer[i],
        overlap: zOverlap[i],
        wordCount: zWordCount[i],
        abstractNoun: zAbstract[i]
      },
      item.feat.inferQuestionCount
    )

    const meta: ReadingDifficultyMeta = {
      wordCount: item.feat.wordCount,
      avgSentenceLen: item.feat.avgSentenceLen,
      longSentenceRatio: item.feat.longSentenceRatio,
      advancedVocabRatio: item.feat.advancedVocabRatio,
      inferQuestionCount: item.feat.inferQuestionCount,
      fkGrade: item.feat.fkGrade,
      tags
    }

    const targetPassage = papers[item.feat.paperIdx].passages[item.feat.passageIdx]
    targetPassage.difficulty = difficulty
    targetPassage.difficultyScore = item.score
    targetPassage.difficultyMeta = meta

    results.push({
      paperTitle: item.feat.paperTitle,
      sectionCode: item.feat.sectionCode,
      difficulty,
      difficultyScore: item.score,
      meta
    })
  }

  return results
}

/**
 * 对阅读题库中全部 careful 阅读（C1/C2）按 CET-4 / CET-6 内部独立校准打标
 */
export function gradeReadingBankCarefulPassages(papers: GradeablePaper[]): {
  cet4: ReturnType<typeof gradeLevelGroup>
  cet6: ReturnType<typeof gradeLevelGroup>
} {
  const { cet4Set, cet6AllSet } = loadWordSets()

  const cet4Features: RawPassageFeatures[] = []
  const cet6Features: RawPassageFeatures[] = []

  for (let pIdx = 0; pIdx < papers.length; pIdx += 1) {
    const paper = papers[pIdx]
    const knownSet = paper.level === 'CET4' ? cet4Set : cet6AllSet

    for (let psgIdx = 0; psgIdx < paper.passages.length; psgIdx += 1) {
      const passage = paper.passages[psgIdx]
      if (passage.passageType !== 'careful') {
        delete passage.difficulty
        delete passage.difficultyScore
        delete passage.difficultyMeta
        continue
      }

      const feat = extractFeatures(paper, pIdx, passage, psgIdx, knownSet)
      if (paper.level === 'CET4') cet4Features.push(feat)
      else cet6Features.push(feat)
    }
  }

  const cet4 = gradeLevelGroup(cet4Features, papers)
  const cet6 = gradeLevelGroup(cet6Features, papers)
  return { cet4, cet6 }
}

function printSummary(
  label: string,
  items: ReturnType<typeof gradeLevelGroup>
): void {
  const counts = { 1: 0, 2: 0, 3: 0 }
  for (const it of items) counts[it.difficulty] += 1
  const scores = items.map((x) => x.difficultyScore)
  const minScore = Math.min(...scores)
  const maxScore = Math.max(...scores)

  console.log(
    `\n[${label}] 共 ${items.length} 篇 | 档位分布: 1(基础)=${counts[1]} 2(进阶)=${counts[2]} 3(挑战)=${counts[3]} | 分数范围: ${minScore}~${maxScore}`
  )

  const sortedDesc = [...items].sort((a, b) => b.difficultyScore - a.difficultyScore)
  const sortedAsc = [...items].sort((a, b) => a.difficultyScore - b.difficultyScore)

  console.log(`  Top 3 最难:`)
  for (const it of sortedDesc.slice(0, 3)) {
    console.log(
      `    - ${it.paperTitle} ${it.sectionCode} | score=${it.difficultyScore} (L${it.difficulty}) | ${JSON.stringify(it.meta)}`
    )
  }
  console.log(`  Top 3 最易:`)
  for (const it of sortedAsc.slice(0, 3)) {
    console.log(
      `    - ${it.paperTitle} ${it.sectionCode} | score=${it.difficultyScore} (L${it.difficulty}) | ${JSON.stringify(it.meta)}`
    )
  }
}

function main(): void {
  const bank = JSON.parse(readFileSync(READING_BANK_PATH, 'utf8')) as {
    version: number
    generatedAt: string
    totalPapers: number
    cet4Count: number
    cet6Count: number
    papers: GradeablePaper[]
  }

  const { cet4, cet6 } = gradeReadingBankCarefulPassages(bank.papers)
  writeFileSync(READING_BANK_PATH, JSON.stringify(bank), 'utf8')

  console.log(
    `[grade-reading-difficulty] 已更新 ${READING_BANK_PATH}，共打标 ${cet4.length + cet6.length} 篇 careful 阅读。`
  )
  printSummary('CET-4', cet4)
  printSummary('CET-6', cet6)
}

if (require.main === module) {
  main()
}
