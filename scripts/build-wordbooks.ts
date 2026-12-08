#!/usr/bin/env tsx
/**
 * 构建四六级离线考纲词书产物 `resources/wordbooks.json`（version: 2）。
 *
 * 数据源：
 * 1. .tmp/syllabus/cet-syllabus.json（2016 修订版四六级官方考纲规范化主清单）
 * 2. resources/dict-core.json（离线词典音标、释义与词形还原映射）
 * 3. resources/seed.db（近 10 年 CET-4/6 听力真题 transcripts / questions.stem / options）
 * 4. resources/reading-bank.json（79 套 CET-4/6 阅读真题 paragraphs / wordBank / questions / options）
 * 5. D:\MCLDownload\cet6_writing_translation_guide\cet6_vocabulary\raw\cet6_sentence.jsonl（可选双语例句与音标兜底）
 *
 * 用法：
 *   npx tsx scripts/build-wordbooks.ts
 */
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3'

type VocabLevel = 'basic' | 'cet4' | 'cet6' | 'advanced' | 'phrase'
type DictEntryTuple = [phonetic: string, translation: string, level: VocabLevel]

interface CoreDictPayload {
  v: number
  entries: Record<string, DictEntryTuple>
  lemmas: Record<string, string>
}

interface SyllabusWordEntry {
  word: string
  phonetic?: string
  pos?: string
  definition?: string
  exampleEn?: string
  exampleZh?: string
  isBasicCore?: boolean
  isStarred?: boolean
}

interface SyllabusPhraseEntry {
  phrase: string
  definition: string
  level: 'cet4' | 'cet6' | 'all'
}

interface SyllabusPayload {
  generatedAt: string
  sources: Record<string, number>
  basicWords: string[]
  cet4: Record<string, SyllabusWordEntry>
  cet6: Record<string, SyllabusWordEntry>
  phrases: Record<string, SyllabusPhraseEntry>
}

interface ReadingParagraph {
  label?: string
  textEn: string
}

interface ReadingOption {
  label: string
  content: string
  contentZh?: string
}

interface ReadingQuestion {
  qNo: number
  stem: string
  stemZh?: string
  options?: ReadingOption[]
}

interface ReadingPassage {
  sectionCode: string
  passageType: string
  paragraphs: ReadingParagraph[]
  wordBank?: Array<{ label: string; word: string }>
  questions: ReadingQuestion[]
}

interface ReadingPaper {
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  title: string
  passages: ReadingPassage[]
}

interface ReadingBankPayload {
  papers: ReadingPaper[]
}

interface WordbookWordItem {
  word: string
  phonetic: string
  pos: string
  definition: string
  examFreq: number
  isHighFreq: boolean
  exampleEn?: string
  exampleZh?: string
  sourcePaper?: string
}

interface ExampleRecord {
  textEn: string
  textZh?: string
  sourcePaper: string
  level: 'CET4' | 'CET6' | 'ALL'
  kind: 'listening' | 'reading' | 'syllabus_jsonl' | 'syllabus_full'
  score: number
}

interface SupplementalWordInfo {
  phonetic?: string
  pos?: string
  definition?: string
  exampleEn?: string
  exampleZh?: string
}

interface WritingTranslationUnit {
  seq?: number
  sentenceCn?: string
  translationEn?: string
}

interface WritingTranslationSet {
  level?: 'CET4' | 'CET6'
  year?: number
  month?: number
  setNo?: number
  title?: string
  writing?: {
    essay?: string
    essayCn?: string
  }
  translation?: {
    units?: WritingTranslationUnit[]
  }
}

interface WritingTranslationPayload {
  sets?: WritingTranslationSet[]
}

const ROOT = resolve(__dirname, '..')
const SYLLABUS_PATH = join(ROOT, '.tmp', 'syllabus', 'cet-syllabus.json')
const DICT_PATH = join(ROOT, 'resources', 'dict-core.json')
const SEED_DB_PATH = join(ROOT, 'resources', 'seed.db')
const READING_BANK_PATH = join(ROOT, 'resources', 'reading-bank.json')
const WRITING_TRANS_PATH = join(ROOT, 'resources', 'cet6-writing-translation.json')
const ZH_OVERRIDES_PATH = join(ROOT, 'scripts', 'data', 'wordbook-zh-overrides.json')
const CET6_SENTENCE_JSONL =
  'D:\\MCLDownload\\cet6_writing_translation_guide\\cet6_vocabulary\\raw\\cet6_sentence.jsonl'
const OUT_PATH = join(ROOT, 'resources', 'wordbooks.json')

const BOILERPLATE_RE =
  /directions|college english test|listening comprehension|in this section, you will hear|mark the corresponding letter|answer sheet|line through|end of section|you will hear|now let us begin|questions? \d+(?:\s*(?:to|through|and|-)\s*\d+)?|after you hear a question|choose the best answer|draw a single line|you are required to|you should decide on the best choice|you have just heard/i

/** 听力/阅读考试提问句与题干特征（禁止作为词汇学习例句） */
const EXAM_QUESTION_STEM_RE =
  /^(?:questions?\s+\d+|q\s*\d+|section\s+[a-c]\b|conversation\s+(?:\d+|one|two|three)\b|passage\s+(?:\d+|one|two|three)\b|news\s+reports?\s+(?:\d+|one|two|three)\b|recordings?\s+(?:\d+|one|two|three)\b|lectures?\s+(?:\d+|one|two|three)\b|(?:what|why|how|which|where|when|who)\s+(?:does|do|did|is|are|was|were|can|could|may|might|will|would|should|has|have|had)\b)/i

/** 题干内部线索（如阅读题干 "in Paragraph 5" / "most probably means" / 听力题干 "according to the woman" / 选择题 "Which of the following"） */
const EXAM_STEM_HINT_RE =
  /\b(?:which\s+of\s+the\s+following|italicized\s+parts|in\s+para(?:graph)?\.?\s*\d+|line\s+\d+,\s*paragraph\s+\d+|most\s+probably\s+means|from\s+the\s+(?:conversation|passage|news\s+report|recording|lecture)|according\s+to\s+the\s+(?:man|woman|speaker|passage|conversation|author)|does\s+the\s+(?:man|woman|speaker|author)\s+(?:say|mean|imply|suggest|think|mention)|do\s+we\s+learn\s+(?:about|from))\b/i

/** 英文残缺/OCR脏字符/缺数特征 */
const DIRTY_EN_RE =
  /\{\{|\}\}|__\(|__|\uFFFD|&(?:amp|quot|nbsp|lt|gt);|<[^>]+>|[\t\r\n]|_{2,}|…|\.\.\.|\[\s*[a-zA-Z]+\s*\]|\d\(\d+\)|[a-z]\s+ette\b|\bin\s+troduced\b|\bcloselyrelated\b|[a-z]-\s+[a-z]|\b(?:learn|over|nearly|about|around|more than|less than|at least|until|by)\s+(?:percent|countries|p\.m\.|a\.m\.)\b|\bdies of Japanese genes\b|\bwill see your personality\b|\bto cheek (?:my|your|the|his|her) email\b/i

/** 英文句子缺少标点后空格的明显 OCR 粘连（如 `article.I` 或 `dead,her`，排除缩写与小数） */
const OCR_MISSING_SPACE_RE = /(?:[a-z]{3,}\.[A-Z][a-z]+|[a-z]{3,},[A-Za-z]{2,})/

/** 说话人前缀（如 `M:` / `W:`） */
const SPEAKER_PREFIX_EN_RE = /^(?:[MW]|Man|Woman|Narrator)\s*[:：]/

/** 中文译文 AI 元注释 / 脏标记 / 题号前缀 */
const ZH_LEAKED_NOTE_RE =
  /[（(]\s*(?:注[：:]|承上句|此句|序号|原文|合并|接上句|此处)|(?:注[：:]|承上句|合并翻译|此处原文|原文缺失|按对应拆分|保持连贯)/
const ZH_QUESTION_OR_SPEAKER_PREFIX_RE =
  /^(?:第\s*\d+\s*题|问题\s*\d+|对话\s*\d+|短文\s*\d+|讲座\s*\d+|第一篇|第二篇|第三篇|[男女WM]\s*[:：]|问\s*[:：])/
const ZH_INLINE_QNO_RE = /第\s*\d+\s*题[：:，,]/
const ZH_DIRTY_RE = /_{2,}|\{\{|\}\}|\uFFFD|<[^>]+>|\*\*|…|\.\.\.|[\t\r\n]/
const ZH_DUP_CLAUSE_RE = /([\u4e00-\u9fff]{5,})[，。、\s]*\1/
/** 译文句末附带“。的职场环境。”这类断句继承残尾碎片 */
const ZH_FRAGMENT_TAIL_RE = /[。！？]\s*(?:的|地|得|了|着|过|吗|呢|吧)[\u4e00-\u9fff]{1,10}[。！？]$/

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one',
  'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how', 'man', 'new', 'now', 'old', 'see',
  'two', 'way', 'who', 'did', 'its', 'let', 'put', 'say', 'she', 'too', 'use', 'that', 'with',
  'have', 'this', 'will', 'your', 'from', 'they', 'know', 'want', 'been', 'good', 'much',
  'some', 'time', 'very', 'when', 'come', 'here', 'just', 'like', 'long', 'make', 'many',
  'more', 'only', 'over', 'such', 'take', 'than', 'them', 'well', 'were', 'what', 'year',
  'into', 'most', 'also', 'back', 'after', 'about', 'could', 'first', 'other', 'their',
  'there', 'these', 'think', 'those', 'three', 'under', 'water', 'where', 'which', 'while',
  'would', 'write', 'being', 'every', 'great', 'might', 'never', 'place', 'right', 'shall',
  'should', 'small', 'still', 'study', 'thing', 'through', 'today', 'world', 'does', 'doing',
  'done', 'even', 'then', 'once', 'both', 'each', 'same', 'last', 'next', 'home', 'before',
  'between', 'because', 'against', 'another', 'around', 'during', 'always', 'anything',
  'something', 'nothing', 'everything', 'someone', 'everyone', 'anyone', 'however',
  'although', 'though', 'whether', 'without', 'within', 'among', 'people', 'number',
  'woman', 'women', 'child', 'children', 'student', 'students', 'question', 'questions',
  'passage', 'speakers', 'conversation', 'following', 'according',
  // 极基础功能/小学初中高频词双保险剔除
  'food', 'may', 'why', 'lot', 'help', 'big', 'school', 'work', 'job',
  'hard', 'feel', 'end', 'start', 'set', 'body'
])

const VALID_WORD_RE = /^[a-z]{2,24}(?:-[a-z]{2,12})*$/

const STOP_PHRASES = new Set([
  'to be', 'in this', 'to do', 'of the', 'in the', 'on the', 'at the', 'for the', 'and the',
  'to the', 'with the', 'from the', 'by the', 'into the', 'about the', 'as the', 'that the',
  'a single', 'say about', 'line through', 'answer sheet', 'this section', 'each question',
  'is not', 'are not', 'was not', 'were not', 'do not', 'did not', 'does not', 'will not',
  'have to', 'has to', 'had to', 'going to', 'want to', 'need to', 'used to', 'ought to',
  'more than', 'such as', 'as well', 'the same', 'a lot', 'the world', 'one of', 'has been',
  'there are', 'have been', 'there is', 'had been', 'he is', 'she is', 'it is', 'they are',
  'we are', 'you are', 'all the', 'lot of', 'news report', 'most of', 'some of', 'many of',
  'part of', 'kind of', 'sort of', 'type of', 'number of', 'way of', 'end of', 'out of',
  'this is', 'that is', 'what is', 'which is', 'who is', 'in a', 'on a', 'at a', 'for a',
  'with a', 'as a', 'by a', 'from a', 'to a', 'of a', 'it was', 'there was', 'there were',
  'new york', 'only once', 'do in', 'and more', 'and then', 'and even', 'and how', 'and so',
  'but also', 'of all', 'in one', 'for all', 'last name', 'last year', 'more time', 'first time',
  'better than', 'less than', 'much more', 'even more', 'far more', 'much as', 'just as'
])

const BAD_PHRASE_PATTERNS: RegExp[] = [
  /^(?:he|she|it|they|we|you|i|there|here|this|that|these|those|who|what|which)\s+(?:is|are|was|were|am|be|been|has|have|had|do|does|did|will|would|can|could|may|might|must|shall|should)$/,
  /^(?:has|have|had|will|would|can|could|may|might|must|shall|should)\s+been$/,
  /^(?:the|a|an|all|some|any|each|every|this|that)\s+(?:same|world|other|lot|one|two|man|men|woman|women|day|time|way|year|people|thing|things|section|question|answer|following)$/,
  /^(?:in|on|at|of|for|to|with|by|from|into|about|as)\s+(?:the|a|an|this|that|these|those|it|them|us|him|her|all|one|two|three|both|each|some|any|many|most|more|less)$/,
  /^(?:and|or|but)\s+(?:more|then|even|how|so|also|yet|still|now|here|there|not)$/,
  /^(?:many|most|some|other|young|old|more|few|several|all|both|two|three)\s+people$/,
  /^(?:how|so|too|as|very)\s+(?:much|many|long|far|often|soon|can|do|did|will|are|is|was|were)$/,
  /^(?:can|could|may|might|must|will|would|should|do|does|did)\s+(?:do|be|have|get|make|go|see|say|know|think|take|want|need|use)$/,
  /^(?:only|just|even|far|much|less|more|better|worse)\s+(?:once|twice|more|less|than|as)$/
]

const POS_NORMALIZE_MAP: Record<string, string> = {
  n: 'n.',
  pl: 'n.',
  v: 'v.',
  vt: 'v.',
  vi: 'v.',
  aux: 'v.',
  vbl: 'v.',
  adj: 'adj.',
  a: 'adj.',
  adv: 'adv.',
  ad: 'adv.',
  prep: 'prep.',
  conj: 'conj.',
  pron: 'pron.',
  num: 'num.',
  art: 'art.',
  int: 'int.',
  interj: 'int.',
  phr: 'phr.'
}

function normalizePosToken(raw?: string): string {
  if (!raw) return ''
  const cleaned = raw.toLowerCase().trim().replace(/\.+$/, '')
  if (POS_NORMALIZE_MAP[cleaned]) return POS_NORMALIZE_MAP[cleaned]!
  const m = cleaned.match(/\b(vt|vi|aux|vbl|adj|adv|prep|conj|pron|num|art|interj|int|phr|pl|ad|n|v|a)\b/)
  return m ? (POS_NORMALIZE_MAP[m[1]!] ?? '') : ''
}

function extractPos(definition: string, fallbackPos?: string): string {
  const m = definition.match(
    /(?:^|[\s;；,，/（(&[])(vt|vi|aux|vbl|adj|adv|prep|conj|pron|num|art|interj|int|phr|pl|ad|n|v|a)\./i
  )
  if (m) {
    const mapped = POS_NORMALIZE_MAP[m[1]!.toLowerCase()]
    if (mapped) return mapped
  }

  const noDotHead = definition.match(
    /^(vt|vi|aux|vbl|adj|adv|prep|conj|pron|num|art|interj|int|phr|pl|ad|n|v|a)(?=[\s/\u4e00-\u9fff])/i
  )
  if (noDotHead) {
    const mapped = POS_NORMALIZE_MAP[noDotHead[1]!.toLowerCase()]
    if (mapped) return mapped
  }

  const fb = normalizePosToken(fallbackPos)
  if (fb) return fb

  return 'other'
}

function normalizePhonetic(raw?: string): string {
  if (!raw) return ''
  const cleaned = raw
    .trim()
    .replace(/^[[/]+|[\]/]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned ? `/${cleaned}/` : ''
}

function cleanDefinition(def: string): string {
  const s = def.replace(/\s+/g, ' ').trim()
  if (s.length <= 100) return s
  return s.slice(0, 98).replace(/[；;，,、\s]+$/, '') + '…'
}

function formatListeningPaperTitle(year: number, month: number, setNo: number, level: string): string {
  const m = String(month).padStart(2, '0')
  return `${year}年${m}月 ${level} 第${setNo}套`
}

function formatReadingPaperTitle(year: number, month: number, setNo: number, level: string): string {
  const m = String(month).padStart(2, '0')
  return `${year}年${m}月 ${level} 第${setNo}套 阅读`
}

function formatTranslationPaperTitle(year: number, month: number, setNo: number, level: string): string {
  const m = String(month).padStart(2, '0')
  return `${year}年${m}月 ${level} 第${setNo}套 翻译`
}

function isPhraseBlocked(phrase: string): boolean {
  const p = phrase.toLowerCase().trim()
  if (!p || !p.includes(' ')) return true
  if (STOP_PHRASES.has(p)) return true
  if (/[^a-z\s'-]/.test(p)) return true
  const words = p.split(/\s+/).filter(Boolean)
  if (words.length < 2 || words.length > 4) return true
  return BAD_PHRASE_PATTERNS.some((re) => re.test(p))
}

/**
 * 清洗并校验英文例句质量：
 * - 剥离牛津/柯林斯内联英文释义 `(= ...)` 并修复标点前多余空格
 * - 拒绝听力/阅读题干、考试指令、残句、填空横线、省略号截断、OCR 脏字符、过短/过长句
 */
function cleanAndValidateExampleEn(raw: string | undefined | null): string | null {
  if (!raw) return null
  const s = raw
    .replace(/\{\{\d+\}\}/g, ' ')
    .replace(/__\(\d+\)__/g, ' ')
    // 剥离词典例句中的内联英文解释 `(= ...)`
    .replace(/\s*\(\s*=[^)]*\)/g, '')
    // 修正剥离注释后残留的标点前空格（如 `office .` -> `office.`）
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

  if (!s) return null
  if (s.length < 35 || s.length > 165) return null
  if (SPEAKER_PREFIX_EN_RE.test(s)) return null
  if (BOILERPLATE_RE.test(s)) return null
  if (EXAM_QUESTION_STEM_RE.test(s)) return null
  if (EXAM_STEM_HINT_RE.test(s)) return null
  if (DIRTY_EN_RE.test(s)) return null
  if (OCR_MISSING_SPACE_RE.test(s)) return null
  // 必须以大写字母或左引号+大写字母开头
  if (!/^[A-Z]/.test(s) && !/^[“"‘'][A-Z]/.test(s)) return null
  // 必须以合法句末标点闭合（排除连字符断尾 ins- 及无标点短语）
  if (!/[.!?]["”’')]?$/.test(s)) return null
  // 拒绝英文残缺收尾连字符
  if (/-[.!?]?$/.test(s)) return null
  // 拒绝不配对的双引号（多为跨句引语被硬切后的半段）
  const asciiQuotes = (s.match(/"/g) ?? []).length
  if (asciiQuotes % 2 !== 0) return null
  const firstOpenEnQ = s.indexOf('“')
  const firstCloseEnQ = s.indexOf('”')
  if (firstCloseEnQ >= 0 && (firstOpenEnQ < 0 || firstCloseEnQ < firstOpenEnQ)) return null

  const words = s.match(/[A-Za-z]+/g) ?? []
  if (words.length < 6) return null

  return s
}

/**
 * 清洗并校验中文译文质量：
 * - 拦截 AI 元注释、题号前缀、无正常标点截断、多句串台、严重长度比异常、重复子句
 * - 不合格时返回 undefined（绝不让脏译文污染词书）
 */
function cleanAndValidateExampleZh(textEn: string, rawZh: string | undefined | null): string | undefined {
  if (!rawZh) return undefined
  const zh = rawZh.replace(/\s+/g, ' ').trim()
  if (!zh) return undefined

  if (!/[\u4e00-\u9fff]/.test(zh)) return undefined
  if (ZH_LEAKED_NOTE_RE.test(zh)) return undefined
  if (ZH_QUESTION_OR_SPEAKER_PREFIX_RE.test(zh)) return undefined
  if (ZH_INLINE_QNO_RE.test(zh)) return undefined
  if (ZH_DIRTY_RE.test(zh)) return undefined
  if (ZH_DUP_CLAUSE_RE.test(zh)) return undefined
  if (ZH_FRAGMENT_TAIL_RE.test(zh)) return undefined
  // 拒绝孤立闭合引号（典型前句译文尾部串台，如 `部分。”威廉...` 或 `搬迁实现了。”该村...`）
  const firstOpenZhQ = zh.indexOf('“')
  const firstCloseZhQ = zh.indexOf('”')
  if (firstCloseZhQ >= 0 && (firstOpenZhQ < 0 || firstCloseZhQ < firstOpenZhQ)) return undefined
  // 句首为异常闭合引号或标点（说明从上一句末尾截断串台而来）
  if (/^[”’」』）)，、。？！；：]/.test(zh)) return undefined
  // 末尾必须正常标点收尾（拦截拦腰截断译文）
  if (!/[。！？…”’"」』）)!?.]$/.test(zh)) return undefined

  const enWords = (textEn.match(/[A-Za-z]+/g) ?? []).length
  const zhChars = (zh.match(/[\u4e00-\u9fff]/g) ?? []).length
  const ratio = zhChars / Math.max(1, enWords)

  // 中英长度比极端异常：严重截断/错位 或 多句串台
  if (enWords >= 8 && ratio < 0.75) return undefined
  if (enWords >= 12 && ratio < 0.85 && zhChars < 12) return undefined
  if (enWords >= 5 && ratio > 3.6 && zhChars >= 30) return undefined

  // 单英句配多中句串台检查（例如一英配三中，或两中后仍拖截断尾巴）
  const enSentCount = textEn.split(/[.!?]+["”’']?\s+(?=[A-Z“"])/).filter((p) => p.trim().length > 0).length
  const zhSentCount = zh.split(/[。！？]+[”’"]?/).filter((p) => p.trim().length >= 3).length
  if (enSentCount === 1 && zhSentCount >= 3) return undefined

  return zh
}

/** 规则屈折还原候选（用于目标词一致性校验，覆盖常见规则变化） */
function getSimpleStems(token: string): string[] {
  const out: string[] = []
  if (token.endsWith('ies') && token.length > 4) out.push(token.slice(0, -3) + 'y')
  if (token.endsWith('es') && token.length > 3) out.push(token.slice(0, -2))
  if (token.endsWith('s') && token.length > 2) out.push(token.slice(0, -1))
  if (token.endsWith('ied') && token.length > 4) out.push(token.slice(0, -3) + 'y')
  if (token.endsWith('ed') && token.length > 3) {
    const stem = token.slice(0, -2)
    out.push(stem, token.slice(0, -1))
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      out.push(stem.slice(0, -1))
    }
  }
  if (token.endsWith('ing') && token.length > 4) {
    const stem = token.slice(0, -3)
    out.push(stem, stem + 'e')
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      out.push(stem.slice(0, -1))
    }
  }
  if (token.endsWith('ier') && token.length > 4) out.push(token.slice(0, -3) + 'y')
  if (token.endsWith('er') && token.length > 3) {
    const stem = token.slice(0, -2)
    out.push(stem, token.slice(0, -1))
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      out.push(stem.slice(0, -1))
    }
  }
  if (token.endsWith('iest') && token.length > 5) out.push(token.slice(0, -4) + 'y')
  if (token.endsWith('est') && token.length > 4) {
    const stem = token.slice(0, -3)
    out.push(stem, token.slice(0, -2))
  }
  return out
}

/** 验证英文例句确实包含目标单词（或其合法屈折变化）或目标短语 */
function sentenceMatchesTarget(
  textEn: string,
  target: string,
  dict: CoreDictPayload
): boolean {
  const normTarget = target.toLowerCase().replace(/’/g, "'").trim()
  if (!normTarget) return false

  const rawTokens = textEn.toLowerCase().match(/[a-z]+(?:['’-][a-z]+)*/g) ?? []
  const tokens = rawTokens.map((t) => t.replace(/’/g, "'"))
  if (tokens.length === 0) return false

  if (normTarget.includes(' ')) {
    const phraseParts = normTarget.split(/\s+/)
    const n = phraseParts.length
    for (let i = 0; i + n <= tokens.length; i++) {
      let ok = true
      for (let j = 0; j < n; j++) {
        const tok = tokens[i + j]!
        const expected = phraseParts[j]!
        if (tok === expected) continue
        // 允许短语首词出现屈折变化（如 falling in love -> fall in love）
        if (j === 0) {
          const lem = dict.lemmas[tok]
          if (lem === expected || getSimpleStems(tok).includes(expected)) continue
        }
        ok = false
        break
      }
      if (ok) return true
    }
    return false
  }

  // 单词匹配：精确命中、词典 lemmas 还原、或规则屈折还原
  for (const tok of tokens) {
    if (tok === normTarget) return true
    if (dict.lemmas[tok] === normTarget) return true
    if (getSimpleStems(tok).includes(normTarget)) return true
  }
  return false
}

/**
 * 例句分层打分（严禁无译文真题句覆盖高质量双语例句）：
 * - Tier 1 (3000+): 高质量双语听力真题句
 * - Tier 2 (2600+): 高质量双语阅读真题句
 * - Tier 3 (2000+): 高质量双语考纲例句（jsonl 优先于 full_list）
 * - Tier 4 (800+) : 无译文听力真题句（仅作无双语源时的兜底）
 * - Tier 5 (500+) : 无译文阅读真题句（仅作兜底）
 */
function scoreExample(
  kind: 'listening' | 'reading' | 'syllabus_jsonl' | 'syllabus_full',
  textEn: string,
  textZh: string | undefined,
  year: number
): number {
  let score: number
  if (textZh) {
    if (kind === 'listening') score = 3000
    else if (kind === 'reading') score = 2600
    else if (kind === 'syllabus_jsonl') score = 2200
    else score = 2000
  } else {
    score = kind === 'listening' ? 800 : 500
  }

  const len = textEn.length
  if (len >= 45 && len <= 135) score += 200
  else if (len >= 35 && len <= 155) score += 100
  score += Math.max(0, year - 2000)
  return score
}

function splitCleanReadingSentences(paragraph: string): string[] {
  const normalized = paragraph.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!normalized) return []

  // 保护常见缩写与数字小数点，避免误切句
  const protectedText = normalized
    .replace(/\b(Mr|Mrs|Ms|Dr|Prof|Jr|Sr|St|No|Fig|Inc|Ltd|Co|vs|etc|e\.g|i\.e|a\.m|p\.m|Jan|Feb|Mar|Apr|Aug|Sept|Oct|Nov|Dec)\./gi, '$1<DOT>')
    .replace(/\b([A-Z])\.([A-Z])\./g, '$1<DOT>$2<DOT>')
    .replace(/(\d)\.(\d)/g, '$1<DOT>$2')

  const rawParts = protectedText.split(/(?<=[.!?]["”’']?)\s+(?=[A-Z“"‘'])/)
  const out: string[] = []

  for (const part of rawParts) {
    const candidate = part
      .replace(/<DOT>/g, '.')
      .replace(/^(?:\(\d+\)|\[\d+\]|[A-Z]\)|\d+\.)\s*/, '')
      .trim()

    const cleaned = cleanAndValidateExampleEn(candidate)
    if (cleaned) out.push(cleaned)
  }

  return out
}

async function loadSupplementalSentences(
  dict: CoreDictPayload,
  syllabusWordSet: Set<string>,
  phraseSet: Set<string>
): Promise<{
  wordInfo: Map<string, SupplementalWordInfo>
  sharedWordExamples: Map<string, ExampleRecord>
  phraseExamples: Map<string, { exampleEn: string; exampleZh: string }>
}> {
  const wordInfo = new Map<string, SupplementalWordInfo>()
  const sharedWordExamples = new Map<string, ExampleRecord>()
  const phraseExamples = new Map<string, { exampleEn: string; exampleZh: string }>()
  if (!existsSync(CET6_SENTENCE_JSONL)) return { wordInfo, sharedWordExamples, phraseExamples }

  const considerShared = (key: string, rec: ExampleRecord): void => {
    const prev = sharedWordExamples.get(key)
    if (!prev || rec.score > prev.score) {
      sharedWordExamples.set(key, rec)
    }
  }

  const rl = createInterface({
    input: createReadStream(CET6_SENTENCE_JSONL, { encoding: 'utf8' }),
    crlfDelay: Infinity
  })

  for await (const line of rl) {
    if (!line.trim()) continue
    try {
      const obj = JSON.parse(line) as {
        word?: string
        us?: string
        uk?: string
        translations?: Array<{ translation?: string; type?: string }>
        sentences?: Array<{
          sentence?: string
          translation?: string
          sContent?: string
          sCn?: string
        }>
      }
      const w = (obj.word ?? '').toLowerCase().trim()
      if (!w) continue

      const phonetic = normalizePhonetic(obj.us || obj.uk)
      const firstTrans = obj.translations?.[0]
      const pos = normalizePosToken(firstTrans?.type)
      const definition = (obj.translations ?? [])
        .map((t) => `${t.type ? `${t.type}. ` : ''}${t.translation ?? ''}`.trim())
        .filter(Boolean)
        .slice(0, 2)
        .join('；')

      const validSents: Array<{ en: string; zh: string }> = []
      for (const s of obj.sentences ?? []) {
        const cleanEn = cleanAndValidateExampleEn(s.sentence ?? s.sContent)
        if (!cleanEn) continue
        const cleanZh = cleanAndValidateExampleZh(cleanEn, s.translation ?? s.sCn)
        if (!cleanZh) continue
        validSents.push({ en: cleanEn, zh: cleanZh })
      }

      // 优先选择包含目标词且长度适中的句子作为该词专属例句
      const matchingSents = validSents.filter((s) => sentenceMatchesTarget(s.en, w, dict))
      const bestSent =
        matchingSents.find((s) => s.en.length >= 45 && s.en.length <= 135) ?? matchingSents[0]

      wordInfo.set(w, {
        ...(phonetic ? { phonetic } : {}),
        ...(pos ? { pos } : {}),
        ...(definition ? { definition } : {}),
        ...(bestSent ? { exampleEn: bestSent.en, exampleZh: bestSent.zh } : {})
      })

      // 将全部高质量双语考纲例句建立倒排索引，为未命中真题双语句的词条与短语兜底
      for (const s of validSents) {
        const tokens = (s.en.toLowerCase().match(/[a-z]+(?:['’-][a-z]+)*/g) ?? []).map((t) =>
          t.replace(/’/g, "'")
        )
        if (tokens.length < 2) continue

        const sharedRec: ExampleRecord = {
          textEn: s.en,
          textZh: s.zh,
          sourcePaper: 'CET-6 考纲例句',
          level: 'ALL',
          kind: 'syllabus_jsonl',
          // 跨词共享池略低于词条专属考纲句，但显著高于无译文真题句
          score: scoreExample('syllabus_jsonl', s.en, s.zh, 2000) - 350
        }

        for (let i = 0; i < tokens.length; i++) {
          const raw = tokens[i]!
          const base = resolveWordBase(raw, dict, syllabusWordSet)
          if (base && sentenceMatchesTarget(s.en, base, dict)) {
            considerShared(base, sharedRec)
          }

          for (let n = 2; n <= 4 && i + n <= tokens.length; n++) {
            const cand = tokens.slice(i, i + n).join(' ')
            if (cand !== raw && phraseSet.has(cand) && !phraseExamples.has(cand)) {
              phraseExamples.set(cand, { exampleEn: s.en, exampleZh: s.zh })
            }
          }
        }
      }
    } catch {
      // 忽略畸形行
    }
  }

  return { wordInfo, sharedWordExamples, phraseExamples }
}

function resolveWordBase(
  raw: string,
  dict: CoreDictPayload,
  syllabusWordSet: Set<string>
): string | null {
  if (raw === 'according') return null
  if (syllabusWordSet.has(raw)) return raw
  const lemma = dict.lemmas[raw]
  if (lemma && (syllabusWordSet.has(lemma) || Object.prototype.hasOwnProperty.call(dict.entries, lemma))) {
    return lemma
  }
  if (Object.prototype.hasOwnProperty.call(dict.entries, raw)) return raw
  return null
}

function collectAllExamCorpus(
  dict: CoreDictPayload,
  syllabusWordSet: Set<string>,
  phraseSet: Set<string>
) {
  const wordFreqAll = new Map<string, number>()
  const wordFreqCet4 = new Map<string, number>()
  const wordFreqCet6 = new Map<string, number>()
  const phraseFreq = new Map<string, number>()

  const wordExamplesCet4 = new Map<string, ExampleRecord>()
  const wordExamplesCet6 = new Map<string, ExampleRecord>()
  const wordExamplesAll = new Map<string, ExampleRecord>()
  const phraseExamples = new Map<string, ExampleRecord>()

  const considerExample = (
    targetMap: Map<string, ExampleRecord>,
    key: string,
    rec: ExampleRecord
  ): void => {
    const prev = targetMap.get(key)
    if (!prev || rec.score > prev.score) {
      targetMap.set(key, rec)
    }
  }

  const processText = (
    textEn: string,
    textZh: string | undefined,
    year: number,
    sourcePaper: string,
    level: 'CET4' | 'CET6',
    kind: 'listening' | 'reading',
    allowAsExample: boolean
  ): void => {
    const cleaned = textEn.replace(/\{\{\d+\}\}/g, ' ').replace(/__\(\d+\)__/g, ' ').trim()
    if (!cleaned || BOILERPLATE_RE.test(cleaned)) return
    const tokens = cleaned.toLowerCase().match(/[a-z]+(?:['’-][a-z]+)*/g)
    if (!tokens || tokens.length === 0) return

    let exampleRec: ExampleRecord | null = null
    if (allowAsExample) {
      const validEn = cleanAndValidateExampleEn(textEn)
      if (validEn) {
        const validZh = cleanAndValidateExampleZh(validEn, textZh)
        exampleRec = {
          textEn: validEn,
          ...(validZh ? { textZh: validZh } : {}),
          sourcePaper,
          level,
          kind,
          score: scoreExample(kind, validEn, validZh, year)
        }
      }
    }

    for (let i = 0; i < tokens.length; i++) {
      const raw = tokens[i]!.replace(/’/g, "'")
      const base = resolveWordBase(raw, dict, syllabusWordSet)
      if (base) {
        wordFreqAll.set(base, (wordFreqAll.get(base) ?? 0) + 1)
        if (level === 'CET4') {
          wordFreqCet4.set(base, (wordFreqCet4.get(base) ?? 0) + 1)
        } else {
          wordFreqCet6.set(base, (wordFreqCet6.get(base) ?? 0) + 1)
        }
        if (exampleRec && sentenceMatchesTarget(exampleRec.textEn, base, dict)) {
          considerExample(wordExamplesAll, base, exampleRec)
          if (level === 'CET4') considerExample(wordExamplesCet4, base, exampleRec)
          else considerExample(wordExamplesCet6, base, exampleRec)
        }
      }

      for (let n = 2; n <= 4 && i + n <= tokens.length; n++) {
        const phrase = tokens
          .slice(i, i + n)
          .map((t) => t.replace(/’/g, "'"))
          .join(' ')
        if (phraseSet.has(phrase)) {
          phraseFreq.set(phrase, (phraseFreq.get(phrase) ?? 0) + 1)
          if (exampleRec && sentenceMatchesTarget(exampleRec.textEn, phrase, dict)) {
            considerExample(phraseExamples, phrase, exampleRec)
          }
        }
      }
    }
  }

  // 1. 听力真题（resources/seed.db）
  if (existsSync(SEED_DB_PATH)) {
    const db = new Database(SEED_DB_PATH, { readonly: true })
    try {
      const transcriptRows = db
        .prepare(
          `SELECT t.text_en AS textEn, t.text_zh AS textZh,
                  p.year, p.month, p.set_no AS setNo, p.level
             FROM transcripts t
             JOIN papers p ON p.id = t.paper_id
            ORDER BY p.year DESC, p.month DESC, p.set_no ASC, t.seq ASC`
        )
        .all() as Array<{
        textEn: string
        textZh: string | null
        year: number
        month: number
        setNo: number
        level: 'CET4' | 'CET6'
      }>

      const stemRows = db
        .prepare(
          `SELECT q.stem AS textEn, p.year, p.month, p.set_no AS setNo, p.level
             FROM questions q
             JOIN papers p ON p.id = q.paper_id
            WHERE q.stem IS NOT NULL AND q.stem != ''
            ORDER BY p.year DESC, p.month DESC, p.set_no ASC`
        )
        .all() as Array<{
        textEn: string
        year: number
        month: number
        setNo: number
        level: 'CET4' | 'CET6'
      }>

      const optionRows = db
        .prepare(
          `SELECT o.content AS textEn, p.year, p.month, p.set_no AS setNo, p.level
             FROM options o
             JOIN questions q ON q.id = o.question_id
             JOIN papers p ON p.id = q.paper_id
            ORDER BY p.year DESC, p.month DESC, p.set_no ASC`
        )
        .all() as Array<{
        textEn: string
        year: number
        month: number
        setNo: number
        level: 'CET4' | 'CET6'
      }>

      for (const r of transcriptRows) {
        const paperTitle = formatListeningPaperTitle(r.year, r.month, r.setNo, r.level)
        processText(
          r.textEn,
          r.textZh?.trim() || undefined,
          r.year,
          paperTitle,
          r.level,
          'listening',
          true
        )
      }
      for (const r of stemRows) {
        const paperTitle = formatListeningPaperTitle(r.year, r.month, r.setNo, r.level)
        processText(r.textEn, undefined, r.year, paperTitle, r.level, 'listening', false)
      }
      for (const r of optionRows) {
        const paperTitle = formatListeningPaperTitle(r.year, r.month, r.setNo, r.level)
        processText(r.textEn, undefined, r.year, paperTitle, r.level, 'listening', false)
      }
    } finally {
      db.close()
    }
  }

  // 2. 阅读真题（resources/reading-bank.json）
  if (existsSync(READING_BANK_PATH)) {
    const rb = JSON.parse(readFileSync(READING_BANK_PATH, 'utf8')) as ReadingBankPayload
    const sortedPapers = [...(rb.papers ?? [])].sort(
      (a, b) => b.year - a.year || b.month - a.month || a.setNo - b.setNo
    )

    for (const paper of sortedPapers) {
      const paperTitle = formatReadingPaperTitle(paper.year, paper.month, paper.setNo, paper.level)
      for (const passage of paper.passages ?? []) {
        for (const para of passage.paragraphs ?? []) {
          if (!para.textEn) continue
          // 全段统计词频（不直接整段当例句）
          processText(para.textEn, undefined, paper.year, paperTitle, paper.level, 'reading', false)

          // 切分干净单句绑定阅读例句（不重复累加词频，仅更新例句池）
          const sentences = splitCleanReadingSentences(para.textEn)
          for (const sent of sentences) {
            const tokens = sent.toLowerCase().match(/[a-z]+(?:['’-][a-z]+)*/g)
            if (!tokens || tokens.length === 0) continue
            const rec: ExampleRecord = {
              textEn: sent,
              sourcePaper: paperTitle,
              level: paper.level,
              kind: 'reading',
              score: scoreExample('reading', sent, undefined, paper.year)
            }
            for (let i = 0; i < tokens.length; i++) {
              const raw = tokens[i]!.replace(/’/g, "'")
              const base = resolveWordBase(raw, dict, syllabusWordSet)
              if (base && sentenceMatchesTarget(sent, base, dict)) {
                considerExample(wordExamplesAll, base, rec)
                if (paper.level === 'CET4') considerExample(wordExamplesCet4, base, rec)
                else considerExample(wordExamplesCet6, base, rec)
              }
              for (let n = 2; n <= 4 && i + n <= tokens.length; n++) {
                const phrase = tokens
                  .slice(i, i + n)
                  .map((t) => t.replace(/’/g, "'"))
                  .join(' ')
                if (phraseSet.has(phrase) && sentenceMatchesTarget(sent, phrase, dict)) {
                  considerExample(phraseExamples, phrase, rec)
                }
              }
            }
          }
        }

        for (const wb of passage.wordBank ?? []) {
          if (wb.word) {
            processText(wb.word, undefined, paper.year, paperTitle, paper.level, 'reading', false)
          }
        }

        for (const q of passage.questions ?? []) {
          if (q.stem) {
            // 长篇信息匹配题的 stem 是完整真题陈述句且附带精准 stemZh，通过质量守卫后纳入双语阅读例句池
            const allowStemAsExample =
              passage.passageType === 'matching' && Boolean(q.stemZh && q.stemZh.trim())
            processText(
              q.stem,
              allowStemAsExample ? q.stemZh : undefined,
              paper.year,
              paperTitle,
              paper.level,
              'reading',
              allowStemAsExample
            )
          }
          for (const opt of q.options ?? []) {
            if (opt.content) {
              processText(
                opt.content,
                undefined,
                paper.year,
                paperTitle,
                paper.level,
                'reading',
                false
              )
            }
          }
        }
      }
    }
  }

  // 3. 翻译真题逐句精解双语例句（resources/cet6-writing-translation.json，不计入听读考频，仅补充高质量双语真题例句池）
  if (existsSync(WRITING_TRANS_PATH)) {
    const wt = JSON.parse(readFileSync(WRITING_TRANS_PATH, 'utf8')) as WritingTranslationPayload
    const sortedSets = [...(wt.sets ?? [])].sort(
      (a, b) => (b.year ?? 0) - (a.year ?? 0) || (b.month ?? 0) - (a.month ?? 0) || (a.setNo ?? 1) - (b.setNo ?? 1)
    )
    for (const set of sortedSets) {
      const level: 'CET4' | 'CET6' = set.level === 'CET4' ? 'CET4' : 'CET6'
      const year = set.year ?? 2020
      const month = set.month ?? 6
      const setNo = set.setNo ?? 1
      const paperTitle = formatTranslationPaperTitle(year, month, setNo, level)

      for (const u of set.translation?.units ?? []) {
        const cleanEn = cleanAndValidateExampleEn(u.translationEn)
        if (!cleanEn) continue
        const cleanZh = cleanAndValidateExampleZh(cleanEn, u.sentenceCn)
        if (!cleanZh) continue

        const tokens = (cleanEn.toLowerCase().match(/[a-z]+(?:['’-][a-z]+)*/g) ?? []).map((t) =>
          t.replace(/’/g, "'")
        )
        if (tokens.length === 0) continue

        const rec: ExampleRecord = {
          textEn: cleanEn,
          textZh: cleanZh,
          sourcePaper: paperTitle,
          level,
          kind: 'reading',
          score: scoreExample('reading', cleanEn, cleanZh, year) - 50
        }

        for (let i = 0; i < tokens.length; i++) {
          const raw = tokens[i]!
          const base = resolveWordBase(raw, dict, syllabusWordSet)
          if (base && sentenceMatchesTarget(cleanEn, base, dict)) {
            considerExample(wordExamplesAll, base, rec)
            if (level === 'CET4') considerExample(wordExamplesCet4, base, rec)
            else considerExample(wordExamplesCet6, base, rec)
          }
          for (let n = 2; n <= 4 && i + n <= tokens.length; n++) {
            const phrase = tokens.slice(i, i + n).join(' ')
            if (phraseSet.has(phrase) && sentenceMatchesTarget(cleanEn, phrase, dict)) {
              considerExample(phraseExamples, phrase, rec)
            }
          }
        }
      }
    }
  }

  return {
    wordFreqAll,
    wordFreqCet4,
    wordFreqCet6,
    phraseFreq,
    wordExamplesCet4,
    wordExamplesCet6,
    wordExamplesAll,
    phraseExamples
  }
}

function loadZhOverrides(): Map<string, string> {
  const map = new Map<string, string>()
  if (!existsSync(ZH_OVERRIDES_PATH)) return map
  try {
    const raw = JSON.parse(readFileSync(ZH_OVERRIDES_PATH, 'utf8')) as Record<string, string>
    for (const [en, zh] of Object.entries(raw)) {
      if (typeof en !== 'string' || typeof zh !== 'string') continue
      const cleanZh = cleanAndValidateExampleZh(en, zh)
      if (cleanZh) map.set(en.trim(), cleanZh)
    }
  } catch {
    // 覆盖表读取失败不阻断构建
  }
  return map
}

function buildWordItem(
  word: string,
  freq: number,
  dict: CoreDictPayload,
  syllabusEntry: SyllabusWordEntry,
  sup: SupplementalWordInfo | undefined,
  sharedSupExample: ExampleRecord | undefined,
  primaryExample: ExampleRecord | undefined,
  fallbackExample: ExampleRecord | undefined,
  zhOverrides: Map<string, string>,
  bookKind: 'cet4' | 'cet6'
): WordbookWordItem | null {
  const tuple = dict.entries[word]
  const rawDef = tuple?.[1] || syllabusEntry.definition || sup?.definition || ''
  const definition = cleanDefinition(rawDef)
  if (!definition) return null

  const phonetic =
    normalizePhonetic(tuple?.[0]) ||
    normalizePhonetic(syllabusEntry.phonetic) ||
    sup?.phonetic ||
    ''

  const pos = extractPos(definition, syllabusEntry.pos || sup?.pos)

  // 收集全部通过质量守卫与目标词校验的候选例句，按优先级统一择优：
  // 高质量双语真题句 (3000/2600+) > 词条专属双语考纲句 (jsonl 2200+ > full 2000+)
  // > 考纲双语共享句 (1850+) > 无译文真题句 (800/500+)
  const candidates: ExampleRecord[] = []

  if (primaryExample && sentenceMatchesTarget(primaryExample.textEn, word, dict)) {
    // 优先本级真题（同级别微调 +15）
    candidates.push({ ...primaryExample, score: primaryExample.score + 15 })
  }
  if (fallbackExample && sentenceMatchesTarget(fallbackExample.textEn, word, dict)) {
    candidates.push(fallbackExample)
  }

  if (sup?.exampleEn && sup.exampleZh) {
    const cleanEn = cleanAndValidateExampleEn(sup.exampleEn)
    const cleanZh = cleanEn ? cleanAndValidateExampleZh(cleanEn, sup.exampleZh) : undefined
    if (cleanEn && cleanZh && sentenceMatchesTarget(cleanEn, word, dict)) {
      candidates.push({
        textEn: cleanEn,
        textZh: cleanZh,
        sourcePaper: bookKind === 'cet4' ? 'CET-4 考纲例句' : 'CET-6 考纲例句',
        level: bookKind === 'cet4' ? 'CET4' : 'CET6',
        kind: 'syllabus_jsonl',
        score: scoreExample('syllabus_jsonl', cleanEn, cleanZh, 2000)
      })
    }
  }

  if (syllabusEntry.exampleEn) {
    const cleanEn = cleanAndValidateExampleEn(syllabusEntry.exampleEn)
    const cleanZh = cleanEn ? cleanAndValidateExampleZh(cleanEn, syllabusEntry.exampleZh) : undefined
    if (cleanEn && cleanZh && sentenceMatchesTarget(cleanEn, word, dict)) {
      candidates.push({
        textEn: cleanEn,
        textZh: cleanZh,
        sourcePaper: bookKind === 'cet4' ? 'CET-4 考纲例句' : 'CET-6 考纲例句',
        level: bookKind === 'cet4' ? 'CET4' : 'CET6',
        kind: 'syllabus_full',
        score: scoreExample('syllabus_full', cleanEn, cleanZh, 2000)
      })
    }
  }

  if (sharedSupExample && sharedSupExample.textZh && sentenceMatchesTarget(sharedSupExample.textEn, word, dict)) {
    candidates.push({
      ...sharedSupExample,
      sourcePaper: bookKind === 'cet4' ? 'CET-4 考纲例句' : 'CET-6 考纲例句'
    })
  }

  candidates.sort((a, b) => b.score - a.score)
  const best = candidates[0]
  const resolvedZh = best ? (best.textZh ?? zhOverrides.get(best.textEn)) : undefined
  const exampleFields: { exampleEn?: string; exampleZh?: string; sourcePaper?: string } = best
    ? {
        exampleEn: best.textEn,
        ...(resolvedZh ? { exampleZh: resolvedZh } : {}),
        sourcePaper: best.sourcePaper
      }
    : {}

  return {
    word,
    phonetic,
    pos,
    definition,
    examFreq: freq,
    isHighFreq: freq >= 3,
    ...exampleFields
  }
}

async function main(): Promise<void> {
  if (!existsSync(SYLLABUS_PATH)) {
    throw new Error(`找不到考纲主清单：${SYLLABUS_PATH}`)
  }
  if (!existsSync(DICT_PATH)) {
    throw new Error(`找不到离线词典：${DICT_PATH}`)
  }

  const syllabus = JSON.parse(readFileSync(SYLLABUS_PATH, 'utf8')) as SyllabusPayload
  const dict = JSON.parse(readFileSync(DICT_PATH, 'utf8')) as CoreDictPayload

  const basicWordsSet = new Set<string>(
    (syllabus.basicWords ?? []).map((w) => w.toLowerCase().trim()).filter(Boolean)
  )
  const syllabusWordSet = new Set<string>([
    ...Object.keys(syllabus.cet4 ?? {}).map((w) => w.toLowerCase().trim()),
    ...Object.keys(syllabus.cet6 ?? {}).map((w) => w.toLowerCase().trim())
  ])

  const validPhraseEntries = new Map<string, SyllabusPhraseEntry>()
  for (const [k, v] of Object.entries(syllabus.phrases ?? {})) {
    const p = (v.phrase || k).toLowerCase().replace(/\s+/g, ' ').trim()
    const def = cleanDefinition(v.definition || dict.entries[p]?.[1] || '')
    if (!def || isPhraseBlocked(p)) continue
    if (!validPhraseEntries.has(p)) {
      validPhraseEntries.set(p, { ...v, phrase: p, definition: def })
    }
  }
  const phraseSet = new Set<string>(validPhraseEntries.keys())

  const corpus = collectAllExamCorpus(dict, syllabusWordSet, phraseSet)
  const sup = await loadSupplementalSentences(dict, syllabusWordSet, phraseSet)
  const zhOverrides = loadZhOverrides()

  // 将 syllabus 中高质量双语考纲例句也纳入共享双语兜底池（仅用于弥补无译文词条与短语，权重低于 jsonl）
  const indexSyllabusShared = (entriesMap: Record<string, SyllabusWordEntry> | undefined): void => {
    for (const entry of Object.values(entriesMap ?? {})) {
      if (!entry.exampleEn || !entry.exampleZh) continue
      const cleanEn = cleanAndValidateExampleEn(entry.exampleEn)
      if (!cleanEn) continue
      const cleanZh = cleanAndValidateExampleZh(cleanEn, entry.exampleZh)
      if (!cleanZh) continue
      const tokens = (cleanEn.toLowerCase().match(/[a-z]+(?:['’-][a-z]+)*/g) ?? []).map((t) =>
        t.replace(/’/g, "'")
      )
      if (tokens.length < 2) continue
      const rec: ExampleRecord = {
        textEn: cleanEn,
        textZh: cleanZh,
        sourcePaper: 'CET-4 考纲例句',
        level: 'ALL',
        kind: 'syllabus_full',
        score: scoreExample('syllabus_full', cleanEn, cleanZh, 2000) - 450
      }
      for (let i = 0; i < tokens.length; i++) {
        const raw = tokens[i]!
        const base = resolveWordBase(raw, dict, syllabusWordSet)
        if (base && sentenceMatchesTarget(cleanEn, base, dict)) {
          const prev = sup.sharedWordExamples.get(base)
          if (!prev || rec.score > prev.score) {
            sup.sharedWordExamples.set(base, rec)
          }
        }
        for (let n = 2; n <= 4 && i + n <= tokens.length; n++) {
          const cand = tokens.slice(i, i + n).join(' ')
          if (cand !== raw && phraseSet.has(cand) && !sup.phraseExamples.has(cand)) {
            sup.phraseExamples.set(cand, { exampleEn: cleanEn, exampleZh: cleanZh })
          }
        }
      }
    }
  }
  indexSyllabusShared(syllabus.cet4)
  indexSyllabusShared(syllabus.cet6)

  // 1. 构建 cet4_core：严格取自 syllabus.cet4，剔除 isBasicCore 与基础核心词，绝不混入六级星标专属词
  const cet4Words: WordbookWordItem[] = []
  const cet4WordSet = new Set<string>()
  for (const [rawKey, entry] of Object.entries(syllabus.cet4 ?? {})) {
    const w = (entry.word || rawKey).toLowerCase().trim()
    if (!w || !VALID_WORD_RE.test(w)) continue
    if (cet4WordSet.has(w)) continue
    if (entry.isBasicCore || basicWordsSet.has(w) || STOP_WORDS.has(w)) continue
    if (syllabus.cet6?.[w]?.isStarred) continue

    const freq = corpus.wordFreqCet4.get(w) ?? 0
    const item = buildWordItem(
      w,
      freq,
      dict,
      entry,
      sup.wordInfo.get(w),
      sup.sharedWordExamples.get(w),
      corpus.wordExamplesCet4.get(w),
      corpus.wordExamplesAll.get(w),
      zhOverrides,
      'cet4'
    )
    if (item) {
      cet4WordSet.add(w)
      cet4Words.push(item)
    }
  }
  cet4Words.sort((a, b) => b.examFreq - a.examFreq || a.word.localeCompare(b.word))

  // 2. 构建 cet6_core：严格取自 syllabus.cet6，剔除 basicWords 与 cet4_core 已收词，100% 保留六级星标专属词及六级增量核心词
  const cet6Words: WordbookWordItem[] = []
  const cet6WordSet = new Set<string>()
  for (const [rawKey, entry] of Object.entries(syllabus.cet6 ?? {})) {
    const w = (entry.word || rawKey).toLowerCase().trim()
    if (!w || !VALID_WORD_RE.test(w)) continue
    if (cet6WordSet.has(w)) continue
    if (basicWordsSet.has(w) || STOP_WORDS.has(w)) continue
    if (cet4WordSet.has(w)) continue

    const freq = corpus.wordFreqCet6.get(w) ?? 0
    const item = buildWordItem(
      w,
      freq,
      dict,
      entry,
      sup.wordInfo.get(w),
      sup.sharedWordExamples.get(w),
      corpus.wordExamplesCet6.get(w),
      corpus.wordExamplesAll.get(w),
      zhOverrides,
      'cet6'
    )
    if (item) {
      cet6WordSet.add(w)
      cet6Words.push(item)
    }
  }
  cet6Words.sort((a, b) => b.examFreq - a.examFreq || a.word.localeCompare(b.word))

  // 3. 构建 cet_phrases：严格取自 syllabus.phrases，结合全科听读真题考频降序排列，目标 1,200–1,500 条
  const allPhraseCandidates: WordbookWordItem[] = []
  for (const [phrase, entry] of validPhraseEntries.entries()) {
    const freq = corpus.phraseFreq.get(phrase) ?? 0
    const dictTuple = dict.entries[phrase]
    const def = cleanDefinition(entry.definition || dictTuple?.[1] || '')
    if (!def) continue

    const ex = corpus.phraseExamples.get(phrase)
    const supEx = sup.phraseExamples.get(phrase)
    // 严格遵守选句优先级：双语真题句 > 双语考纲句 > 无译文真题句
    let phraseExampleFields: { exampleEn?: string; exampleZh?: string; sourcePaper?: string } = {}
    if (ex && ex.textZh) {
      phraseExampleFields = {
        exampleEn: ex.textEn,
        exampleZh: ex.textZh,
        sourcePaper: ex.sourcePaper
      }
    } else if (supEx) {
      phraseExampleFields = {
        exampleEn: supEx.exampleEn,
        exampleZh: supEx.exampleZh,
        sourcePaper: entry.level === 'cet4' ? 'CET-4 考纲例句' : 'CET-6 考纲例句'
      }
    } else if (ex) {
      const overrideZh = zhOverrides.get(ex.textEn)
      phraseExampleFields = {
        exampleEn: ex.textEn,
        ...(overrideZh ? { exampleZh: overrideZh } : {}),
        sourcePaper: ex.sourcePaper
      }
    }

    allPhraseCandidates.push({
      word: phrase,
      phonetic: normalizePhonetic(dictTuple?.[0]),
      pos: 'phr.',
      definition: def,
      examFreq: freq,
      isHighFreq: freq >= 3,
      ...phraseExampleFields
    })
  }
  allPhraseCandidates.sort(
    (a, b) =>
      b.examFreq - a.examFreq ||
      Number(Boolean(b.exampleEn)) - Number(Boolean(a.exampleEn)) ||
      a.word.localeCompare(b.word)
  )
  const phraseWords = allPhraseCandidates.slice(0, 1500)

  const payload = {
    version: 2,
    generatedAt: new Date().toISOString(),
    books: [
      {
        id: 'cet4_core',
        title: 'CET-4 四级考纲核心词书',
        subtitle: '依据 2016 修订版四级考纲，按听读真题考频降序排列并绑定真题例句',
        level: 'CET4',
        totalWords: cet4Words.length
      },
      {
        id: 'cet6_core',
        title: 'CET-6 六级考纲核心词书',
        subtitle: '依据 2016 修订版六级考纲增量与核心词，按听读真题考频排序并绑定例句',
        level: 'CET6',
        totalWords: cet6Words.length
      },
      {
        id: 'cet_phrases',
        title: '四六级考纲高频短语与固定搭配',
        subtitle: '精选考纲核心动词短语、介词搭配与固定表达，按听读真题考频排序',
        level: 'ALL',
        totalWords: phraseWords.length
      }
    ],
    entries: {
      cet4_core: cet4Words,
      cet6_core: cet6Words,
      cet_phrases: phraseWords
    }
  }

  writeFileSync(OUT_PATH, JSON.stringify(payload), 'utf8')
  const mb = (statSync(OUT_PATH).size / 1024 / 1024).toFixed(2)
  console.log(
    `[build-wordbooks] 成功生成 ${OUT_PATH} (${mb} MB) | cet4_core=${cet4Words.length}, cet6_core=${cet6Words.length}, cet_phrases=${phraseWords.length}`
  )
}

main().catch((err) => {
  console.error('[build-wordbooks] 失败：', err)
  process.exit(1)
})
