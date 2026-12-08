#!/usr/bin/env tsx
/**
 * 从 https://english-exam.lazynote.cn/ 集成 2015 年 12 套四六级写作与翻译真题，
 * 并清洗 resources/cet6-writing-translation.json 中存量 140 套的页尾导航脏文本。
 *
 * 用法:
 *   npx tsx scripts/ingest/integrate-lazynote-wt.ts [--force]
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
const WT_PATH = resolve(process.cwd(), 'resources/cet6-writing-translation.json')

interface WtSetDetail {
  id: string
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  sessionLabel: string
  title: string
  writing: {
    topicSummary: string
    directions: string
    openingSentence: string
    essay: string
    essayCn: string
    breakdowns: string[]
    paragraphGuides: string[]
  }
  translation: {
    category: string
    topicSummary: string
    topic: string
    sourceCn: string
    transEn: string
    cohesion: string
    overview: {
      mainIdea: string
      tense: string
      glossary: string
    }
    units: Array<{
      seq: number
      sentenceCn: string
      skeleton: string
      subordination: string
      grammar: string
      translationEn: string
    }>
  }
}

interface WtFile {
  version: string
  generatedAt: string
  totalSets: number
  sets: WtSetDetail[]
  strategyGuide: unknown
  vocabGuide: unknown
}

function stripDirtyNav(s: string): string {
  if (!s) return s
  return s
    .replace(/\s*英语(?:四|六)级\s*\d{4}年\d{1,2}月·第\d套\s*·\s*全卷构成[\s\S]*$/g, '')
    .replace(/\s*全卷构成\s*Part I[\s\S]*$/g, '')
    .trim()
}

function cleanSetStrings(set: WtSetDetail): boolean {
  let changed = false
  const cleanField = (val: string): string => {
    const next = stripDirtyNav(val)
    if (next !== val) changed = true
    return next
  }

  set.writing.topicSummary = cleanField(set.writing.topicSummary)
  set.writing.directions = cleanField(set.writing.directions)
  set.writing.openingSentence = cleanField(set.writing.openingSentence)
  set.writing.essay = cleanField(set.writing.essay)
  set.writing.essayCn = cleanField(set.writing.essayCn)
  set.writing.breakdowns = set.writing.breakdowns.map(cleanField)
  set.writing.paragraphGuides = set.writing.paragraphGuides.map(cleanField)

  set.translation.topicSummary = cleanField(set.translation.topicSummary)
  set.translation.topic = cleanField(set.translation.topic)
  set.translation.sourceCn = cleanField(set.translation.sourceCn)
  set.translation.transEn = cleanField(set.translation.transEn)
  set.translation.cohesion = cleanField(set.translation.cohesion)
  set.translation.overview.mainIdea = cleanField(set.translation.overview.mainIdea)
  set.translation.overview.tense = cleanField(set.translation.overview.tense)
  set.translation.overview.glossary = cleanField(set.translation.overview.glossary)
  for (const u of set.translation.units) {
    u.sentenceCn = cleanField(u.sentenceCn)
    u.skeleton = cleanField(u.skeleton)
    u.subordination = cleanField(u.subordination)
    u.grammar = cleanField(u.grammar)
    u.translationEn = cleanField(u.translationEn)
  }
  return changed
}

function inferTranslationCategory(topicSummary: string, sourceCn: string): string {
  const txt = `${topicSummary} ${sourceCn}`
  if (/教育|读书|阅读|学校|大学|孩子|父母|老师|尊师/.test(txt)) return '教育人文'
  if (/科技|互联网|网络|手机|快递|高铁|航天|人工智能/.test(txt)) return '现代科技'
  if (/经济|消费|旅游|电商|市场|贸易|城市/.test(txt)) return '经济发展'
  if (/生态|环保|环境|公园|森林|自然|长江|黄河|山|水/.test(txt)) return '生态环保'
  if (/历史|古代|朝代|郑和|丝绸/.test(txt)) return '历史文化'
  return '社会民生'
}

function parseWritingHtml(html: string): WtSetDetail['writing'] {
  const $ = cheerio.load(html)
  const h1 = cleanText($('h1').first().text())
  const metaDesc = $('meta[name="description"]').attr('content') || ''

  let directions = cleanText($('#directions').text()).replace(/^Directions:\s*/i, '').trim()
  const imgAlt = cleanText($('#img-1').attr('alt') || '')
  if (imgAlt) {
    directions = `${directions}\n【配图内容】${imgAlt}`
  }

  let openingSentence = ''
  const quoteMatch = directions.match(/(?:begins? with the sentence|begin with)\s*[“"]([^”"]+)[”"]/i)
  if (quoteMatch) openingSentence = quoteMatch[1]!.trim()

  const essayParas: string[] = []
  $('#essay p').each((_, el) => {
    const t = cleanText($(el).text())
    if (t) essayParas.push(t)
  })
  const essay = essayParas.join('\n\n')

  let essayCn: string
  const cnParas: string[] = []
  $('#essay-zh p').each((_, el) => {
    const t = cleanText($(el).text()).replace(/^【参考译文】\s*/, '').trim()
    if (t) cnParas.push(t)
  })
  if (cnParas.length > 0) {
    essayCn = cnParas.join('\n\n')
  } else {
    essayCn = cleanText($('#essay-zh').text()).replace(/^【参考译文】\s*/, '').trim()
  }

  const breakdowns: string[] = []
  $('#bd > div, #bd > p, #bd li').each((_, el) => {
    const t = cleanText($(el).text())
    if (t && !breakdowns.includes(t)) breakdowns.push(t)
  })
  if (breakdowns.length === 0) {
    const rawBd = cleanText($('#bd').text())
    if (rawBd) {
      const parts = rawBd.split(/(?=【第\s*\d+\s*段】)/).map((s) => s.trim()).filter(Boolean)
      breakdowns.push(...(parts.length ? parts : [rawBd]))
    }
  }

  const paragraphGuides: string[] = []
  $('[id^="pg-"]').each((_, el) => {
    const t = cleanText($(el).text())
    if (t) paragraphGuides.push(t)
  })

  let topicSummary = cleanText($('#wf-thesis').text()).replace(/^中心立意\s*/, '').trim()
  if (topicSummary.length > 60) {
    topicSummary = topicSummary.split(/[：:。]/)[0]!.trim()
  }
  if (!topicSummary) {
    const hm = h1.match(/写作（([^）]+)）/)
    topicSummary = hm ? hm[1]! : metaDesc.slice(0, 30)
  }

  return {
    topicSummary,
    directions,
    openingSentence,
    essay,
    essayCn,
    breakdowns,
    paragraphGuides
  }
}

function parseTranslationHtml(
  html: string,
  level: 'CET4' | 'CET6',
  setNo: number
): WtSetDetail['translation'] {
  const $ = cheerio.load(html)
  const h1 = cleanText($('h1').first().text())
  const topicMatch = h1.match(/·\s*([^·]+?)\s*参考译文与解析$/)
  const topicSummary = topicMatch ? topicMatch[1]!.trim() : '段落汉译英真题'
  const levelLabel = level === 'CET4' ? '四级' : '六级'
  const topic = `第${setNo}套英语${levelLabel}汉译英（段落翻译） · ${topicSummary}`

  // 提取中文原文：在 #qa 内紧跟 Directions 后的中文段落
  let sourceCn = ''
  $('#qa p, #qa div').each((_, el) => {
    const cls = $(el).attr('class') || ''
    if (/tp|rp-|tqp|meta|note|desc/.test(cls)) return
    const t = cleanText($(el).text())
    if (
      !sourceCn &&
      t.length >= 60 &&
      t.length <= 600 &&
      !/Directions|本页|整篇|全卷|参考译文|刷题/.test(t) &&
      /[\u4e00-\u9fff]/.test(t)
    ) {
      const zhRatio = (t.match(/[\u4e00-\u9fff]/g)?.length ?? 0) / t.length
      if (zhRatio > 0.5) sourceCn = t
    }
  })

  // 提取整篇参考译文
  const transParas: string[] = []
  $('.tp p, #tp p').each((_, el) => {
    const cls = $(el).attr('class') || ''
    if (/head|note|tag/.test(cls)) return
    const t = cleanText($(el).text())
    if (t && !/参考译文|考卷上只印中文|四六级 Part IV/.test(t) && /[a-zA-Z]{10,}/.test(t)) {
      transParas.push(t)
    }
  })
  const transEn = stripDirtyNav(transParas.join('\n\n'))

  const cohesion = stripDirtyNav(cleanText($('#cohesion').text()).replace(/^【衔接】\s*/, ''))

  let mainIdea = ''
  let tense = ''
  let glossary = ''
  $('#global .rp-row').each((_, row) => {
    const tag = cleanText($(row).find('.rp-tag').first().text())
    const clone = $(row).clone()
    clone.find('.rp-tag').remove()
    const body = stripDirtyNav(cleanText(clone.text()))
    if (tag.includes('主旨')) mainIdea = body
    else if (tag.includes('时态')) tense = body
    else if (tag.includes('专名') || tag.includes('词汇')) glossary = body
  })
  if (!mainIdea) {
    mainIdea = stripDirtyNav(cleanText($('#global').text()).replace(/^【主旨】\s*/, ''))
  }

  const units: WtSetDetail['translation']['units'] = []
  $('.tqp-unit').each((idx, el) => {
    const $u = $(el)
    const stemRaw = cleanText($u.find('.tqp-stem').first().text())
    const seqMatch = stemRaw.match(/^(\d+)\.\s*([\s\S]+)$/)
    const seq = seqMatch ? Number(seqMatch[1]) : idx + 1
    const sentenceCn = seqMatch ? seqMatch[2]!.trim() : stemRaw

    let skeleton = ''
    let subordination = ''
    let grammar = ''
    let translationEn = ''

    $u.find('.rp-row').each((__, row) => {
      const tag = cleanText($(row).find('.rp-tag').first().text())
      const clone = $(row).clone()
      clone.find('.rp-tag').remove()
      const body = stripDirtyNav(cleanText(clone.text()))
      if (tag.includes('主干')) skeleton = body
      else if (tag.includes('降级')) subordination = body
      else if (tag.includes('语法')) grammar = body
      else if (tag.includes('译文')) translationEn = body
    })

    units.push({
      seq,
      sentenceCn,
      skeleton,
      subordination,
      grammar,
      translationEn
    })
  })

  const finalTransEn = transEn || units.map((u) => u.translationEn).filter(Boolean).join(' ')
  const category = inferTranslationCategory(topicSummary, sourceCn)

  return {
    category,
    topicSummary,
    topic,
    sourceCn,
    transEn: finalTransEn,
    cohesion,
    overview: {
      mainIdea,
      tense,
      glossary
    },
    units
  }
}

async function main() {
  const wt = JSON.parse(readFileSync(WT_PATH, 'utf8')) as WtFile

  // 1. 清洗存量脏尾巴
  let cleanedCount = 0
  for (const s of wt.sets) {
    if (cleanSetStrings(s)) cleanedCount++
  }

  // 2. 找出 2015 年缺失套卷（或任意远端存在但本地缺失的套卷）
  const locs = await fetchSitemapLocs('sitemap-sections.xml', FORCE)
  const remoteMap = new Map<string, { part1?: string; partIv?: string }>()
  for (const u of locs) {
    const m = u.match(/\/(cet4|cet6)\/sections\/(\d{4}-\d{2}-\d+)\/(part1|part-iv)\//)
    if (!m) continue
    const level = m[1]!.toUpperCase() as 'CET4' | 'CET6'
    const key = `${level}:${m[2]}`
    const entry = remoteMap.get(key) ?? {}
    if (m[3] === 'part1') entry.part1 = u
    else entry.partIv = u
    remoteMap.set(key, entry)
  }

  const existingKeys = new Set(
    wt.sets.map((s) => `${s.level}:${s.year}-${String(s.month).padStart(2, '0')}-${s.setNo}`)
  )

  const missing = Array.from(remoteMap.entries())
    .filter(([key, urls]) => !existingKeys.has(key) && urls.part1 && urls.partIv)
    .sort((a, b) => a[0].localeCompare(b[0]))

  console.log(`[wt] 存量清洗 ${cleanedCount} 套，待补齐缺失套卷 ${missing.length} 套...`)

  const fetched = await runConcurrent(
    missing,
    8,
    async ([key, urls]) => {
      const [wHtml, tHtml] = await Promise.all([
        fetchCachedHtml({ category: 'wt', key: `${key.replace(':', '-')}-part1`, url: urls.part1!, force: FORCE }),
        fetchCachedHtml({ category: 'wt', key: `${key.replace(':', '-')}-part-iv`, url: urls.partIv!, force: FORCE })
      ])
      return { key, wHtml, tHtml }
    },
    (done, total) => console.log(`[wt] 下载进度 ${done}/${total}`)
  )

  let added = 0
  for (const item of fetched) {
    const [level, ymSet] = item.key.split(':') as ['CET4' | 'CET6', string]
    const [yearStr, monthStr, setStr] = ymSet.split('-')
    const year = Number(yearStr)
    const month = Number(monthStr)
    const setNo = Number(setStr)
    const id = level === 'CET4' ? `cet4-${year}-${monthStr}-${setNo}` : `${year}-${monthStr}-${setNo}`

    const writing = parseWritingHtml(item.wHtml)
    const translation = parseTranslationHtml(item.tHtml, level, setNo)

    wt.sets.push({
      id,
      level,
      year,
      month,
      setNo,
      sessionLabel: `${month}月`,
      title: `${year}年${month}月 ${level === 'CET4' ? 'CET-4' : 'CET-6'} 第${setNo}套`,
      writing,
      translation
    })
    added++
  }

  wt.sets.sort((a, b) => {
    if (a.level !== b.level) return a.level.localeCompare(b.level)
    if (a.year !== b.year) return b.year - a.year
    if (a.month !== b.month) return b.month - a.month
    return a.setNo - b.setNo
  })
  wt.totalSets = wt.sets.length
  wt.generatedAt = new Date().toISOString()

  writeFileSync(WT_PATH, JSON.stringify(wt, null, 2), 'utf8')
  console.log(`[wt] 完成：总套数 ${wt.totalSets} (新增 ${added} 套，清洗存量 ${cleanedCount} 套)`)
}

main().catch((err) => {
  console.error('[wt] 失败：', err)
  process.exit(1)
})
