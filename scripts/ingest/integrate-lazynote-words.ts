#!/usr/bin/env tsx
/**
 * 从 https://english-exam.lazynote.cn/ 集成 CET-4 / CET-6 真题高频词条、真实考频与双语例句，
 * 增量增强 resources/wordbooks.json 中的 cet4_core 与 cet6_core。
 *
 * 用法:
 *   npx tsx scripts/ingest/integrate-lazynote-words.ts [--force]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as cheerio from 'cheerio'
import {
  cleanText,
  fetchCachedHtml,
  fetchSitemapLocs,
  runConcurrent
} from './lazynote-client'

const FORCE = process.argv.includes('--force')
const WORDBOOKS_PATH = resolve(process.cwd(), 'resources/wordbooks.json')
const DICT_PATH = resolve(process.cwd(), 'resources/dict-core.json')

interface WordbookEntry {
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

interface WordbookMeta {
  id: 'cet4_core' | 'cet6_core' | 'cet_phrases'
  title: string
  subtitle: string
  level: 'CET4' | 'CET6' | 'ALL'
  totalWords: number
}

interface WordbooksDataset {
  version: number
  generatedAt: string
  books: WordbookMeta[]
  entries: Record<'cet4_core' | 'cet6_core' | 'cet_phrases', WordbookEntry[]>
}

interface DictCore {
  entries: Record<string, [phonetic: string, translation: string, level: string]>
  lemmas: Record<string, string>
}

interface RemoteWordData {
  level: 'CET4' | 'CET6'
  word: string
  pos: string
  definition: string
  remoteFreq: number
  bestExample?: {
    exampleEn: string
    exampleZh: string
    sourcePaper: string
  }
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'not', 'but', 'are', 'was',
  'were', 'been', 'will', 'would', 'can', 'could', 'should', 'may', 'might', 'must',
  'his', 'her', 'their', 'our', 'your', 'its', 'they', 'them', 'she', 'him', 'you', 'who',
  'which', 'what', 'when', 'where', 'why', 'how', 'all', 'any', 'some', 'more', 'most',
  'other', 'such', 'only', 'also', 'than', 'into', 'over', 'about', 'after', 'before'
])

function formatSourcePaper(exam: string, yearRaw: string, badge: string, level: 'CET4' | 'CET6'): string {
  const ymMatch = yearRaw.match(/(\d{4})\s*[·.-]\s*(\d{1,2})/)
  const setMatch = badge.match(/第\s*(\d+)\s*套/)
  const year = ymMatch ? ymMatch[1] : ''
  const month = ymMatch ? ymMatch[2]!.padStart(2, '0') : ''
  const setNo = setMatch ? setMatch[1] : '1'
  if (year && month) {
    return `${year}年${month}月 ${level} 第${setNo}套`
  }
  return `${exam} ${yearRaw} ${badge}`.trim()
}

function parseWordHtml(html: string, level: 'CET4' | 'CET6', fallbackWord: string): RemoteWordData {
  const $ = cheerio.load(html)
  const lemma = cleanText($('.word-hero__lemma span').first().text()) || fallbackWord
  const posRaw = cleanText($('.word-hero__pos').first().text())
  const pos = posRaw.split('/')[0]?.trim() || posRaw
  const glossRaw = cleanText($('.word-hero__gloss').first().text())
  const definition = glossRaw.replace(/\s*\|\s*/g, '；').trim()

  const metaDesc = $('meta[name="description"]').attr('content') || ''
  const freqMatch = metaDesc.match(/出现于\s*(\d+)\s*个完整句子/)
  const cardCount = $('.sentence-card').length
  const remoteFreq = freqMatch ? Number(freqMatch[1]) : cardCount

  let bestExample: RemoteWordData['bestExample']
  let bestScore = -1

  $('.sentence-card').each((_, el) => {
    const $card = $(el)
    const en = cleanText($card.find('.sentence-card__text').text())
    const zh = cleanText($card.find('.sentence-card__translation').text())
    if (!en || !zh) return

    const wordCount = en.split(/\s+/).length
    if (wordCount < 6 || wordCount > 45) return

    const exam = cleanText($card.find('.sentence-card__exam').text())
    const yearRaw = cleanText($card.find('.sentence-card__year').text())
    const badge = cleanText($card.find('.sentence-card__badge').text())
    const yearNum = Number((yearRaw.match(/(\d{4})/) ?? [])[1] ?? 2015)

    let score = 0
    if (wordCount >= 10 && wordCount <= 26) score += 30
    else if (wordCount >= 8 && wordCount <= 34) score += 18
    score += Math.max(0, yearNum - 2015) * 2
    if (!en.startsWith('*')) score += 5

    if (score > bestScore) {
      bestScore = score
      bestExample = {
        exampleEn: en.replace(/^\*\s*/, ''),
        exampleZh: zh,
        sourcePaper: formatSourcePaper(exam, yearRaw, badge, level)
      }
    }
  })

  return {
    level,
    word: lemma,
    pos,
    definition,
    remoteFreq,
    bestExample
  }
}

async function main() {
  const dataset = JSON.parse(readFileSync(WORDBOOKS_PATH, 'utf8')) as WordbooksDataset
  const dict = JSON.parse(readFileSync(DICT_PATH, 'utf8')) as DictCore
  const locs = await fetchSitemapLocs('sitemap-words.xml', FORCE)

  const tasks: Array<{ level: 'CET4' | 'CET6'; slug: string; url: string }> = []
  for (const u of locs) {
    const m = u.match(/\/(cet4|cet6)\/words\/([^/]+)\//)
    if (m) {
      tasks.push({
        level: m[1]!.toUpperCase() as 'CET4' | 'CET6',
        slug: decodeURIComponent(m[2]!),
        url: u
      })
    }
  }

  console.log(`[words] 发现远端词条页 ${tasks.length} 个（CET4/CET6），开始并发拉取缓存...`)

  const htmlList = await runConcurrent(
    tasks,
    16,
    async (t) =>
      fetchCachedHtml({
        category: `words-${t.level.toLowerCase()}`,
        key: t.slug.toLowerCase(),
        url: t.url,
        force: FORCE
      }),
    (done, total) => {
      if (done % 400 === 0 || done === total) {
        console.log(`[words] 下载进度 ${done}/${total}`)
      }
    }
  )

  const remoteByLevel: Record<'CET4' | 'CET6', Map<string, RemoteWordData>> = {
    CET4: new Map(),
    CET6: new Map()
  }

  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i]!
    const parsed = parseWordHtml(htmlList[i]!, t.level, t.slug)
    remoteByLevel[t.level].set(parsed.word.toLowerCase(), parsed)
  }

  const cet4Map = new Map(dataset.entries.cet4_core.map((e) => [e.word.toLowerCase(), e]))
  const cet6Map = new Map(dataset.entries.cet6_core.map((e) => [e.word.toLowerCase(), e]))

  let enrichedExisting = 0
  let filledExamples = 0
  let addedCet4 = 0
  let addedCet6 = 0

  const applyToBook = (
    bookId: 'cet4_core' | 'cet6_core',
    level: 'CET4' | 'CET6'
  ) => {
    const entries = dataset.entries[bookId]
    const rMap = remoteByLevel[level]

    for (const entry of entries) {
      const r = rMap.get(entry.word.toLowerCase())
      if (!r) continue
      let touched = false
      if (r.remoteFreq > entry.examFreq) {
        entry.examFreq = r.remoteFreq
        touched = true
      }
      if (r.remoteFreq >= 2 && !entry.isHighFreq) {
        entry.isHighFreq = true
        touched = true
      }
      if (
        r.bestExample &&
        (!entry.exampleEn || !entry.exampleZh || !entry.sourcePaper)
      ) {
        entry.exampleEn = r.bestExample.exampleEn
        entry.exampleZh = r.bestExample.exampleZh
        entry.sourcePaper = r.bestExample.sourcePaper
        filledExamples++
        touched = true
      }
      if (touched) enrichedExisting++
    }

    // 补充远端真题高频词（至少出现 2 次且有释义和双语例句，且不在 CET4/CET6 任一词书中）
    for (const [lower, r] of rMap.entries()) {
      if (cet4Map.has(lower) || cet6Map.has(lower)) continue
      if (lower.length < 3 || STOP_WORDS.has(lower) || /[^a-z-]/.test(lower)) continue
      if (r.remoteFreq < 2 || !r.definition || !r.bestExample) continue

      const dictEntry = dict.entries[lower] ?? dict.entries[dict.lemmas[lower] ?? '']
      const phonetic = dictEntry?.[0] ?? ''
      const newEntry: WordbookEntry = {
        word: r.word,
        phonetic,
        pos: r.pos || '',
        definition: r.definition,
        examFreq: r.remoteFreq,
        isHighFreq: true,
        exampleEn: r.bestExample.exampleEn,
        exampleZh: r.bestExample.exampleZh,
        sourcePaper: r.bestExample.sourcePaper
      }
      entries.push(newEntry)
      if (level === 'CET4') {
        cet4Map.set(lower, newEntry)
        addedCet4++
      } else {
        cet6Map.set(lower, newEntry)
        addedCet6++
      }
    }

    entries.sort((a, b) => b.examFreq - a.examFreq || a.word.localeCompare(b.word))
  }

  applyToBook('cet4_core', 'CET4')
  applyToBook('cet6_core', 'CET6')

  for (const book of dataset.books) {
    book.totalWords = dataset.entries[book.id].length
  }
  dataset.generatedAt = new Date().toISOString()

  writeFileSync(WORDBOOKS_PATH, JSON.stringify(dataset, null, 2), 'utf8')
  console.log(
    `[words] 完成：更新现有词条 ${enrichedExisting} 个，补齐真题双语例句 ${filledExamples} 个，新增真题高频词 CET4=${addedCet4} / CET6=${addedCet6}`
  )
  console.log(
    '[words] 词书规模:',
    dataset.books.map((b) => `${b.id}=${b.totalWords}`).join(', ')
  )
}

main().catch((err) => {
  console.error('[words] 失败：', err)
  process.exit(1)
})
