#!/usr/bin/env tsx
/**
 * 从 https://english-exam.lazynote.cn/ 集成 CET-4 / CET-6 阅读理解全量资料：
 * 1. 保留现有 132 套试卷，补齐缺失的 15 套（2015-06/12 等），共 147 套
 * 2. 为全部篇章回填 paragraphs[].textZh（100% 中文译文）与 title
 * 3. 为全部题目回填/升级 stemZh、options[].contentZh、locatePara、结构化干净 Markdown explanation
 *
 * 用法:
 *   npx tsx scripts/ingest/integrate-lazynote-reading.ts [--force]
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
const READING_BANK_PATH = resolve(process.cwd(), 'resources/reading-bank.json')

interface ReadingParagraph {
  label?: string
  textEn: string
  textZh?: string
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
  answerLabel: string
  locatePara?: string
  explanation?: string
}

interface ReadingPassage {
  sectionCode: 'A' | 'B' | 'C1' | 'C2'
  passageType: 'banked_cloze' | 'matching' | 'careful'
  title?: string
  paragraphs: ReadingParagraph[]
  wordBank?: Array<{ label: string; word: string }>
  questions: ReadingQuestion[]
  difficulty?: number
  difficultyScore?: number
  difficultyMeta?: unknown
}

interface ReadingPaper {
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  title: string
  source: string
  passages: ReadingPassage[]
}

interface ReadingBankFile {
  version: number
  generatedAt: string
  totalPapers: number
  cet4Count: number
  cet6Count: number
  papers: ReadingPaper[]
}

interface ParsedSection {
  sectionCode: 'A' | 'B' | 'C1' | 'C2'
  passageType: 'banked_cloze' | 'matching' | 'careful'
  title?: string
  paragraphs: ReadingParagraph[]
  wordBank?: Array<{ label: string; word: string }>
  questions: ReadingQuestion[]
}

function formatRpAnaMarkdown($: cheerio.CheerioAPI, $ana: cheerio.Cheerio<any>): string {
  const blocks: string[] = []
  $ana.find('.rp-row').each((_, rowEl) => {
    const $row = $(rowEl)
    const tagRaw = cleanText($row.find('.rp-tag').first().text())
    const tag = tagRaw.replace(/^[【[]|[】\]]$/g, '').trim()
    if (!tag) return

    if (tag === '答案') {
      // answerLabel 已单独存储，解析中保留考点题型/关键提示（如副词/细节题）
      const ans = cleanText($row.find('.rp-ans').text())
      const qtype = cleanText($row.find('.rp-qtype').text())
      const headerLine = [ans, qtype].filter(Boolean).join(' ')
      if (headerLine) blocks.push(`**【答案】**\n${headerLine}`)
      return
    }

    if (tag === '定位') {
      const locEn = cleanText($row.find('.rp-locate-en').text())
      const locZh = cleanText($row.find('.rp-locate-zh').text())
      if (locEn || locZh) {
        blocks.push(`**【定位】**\n${[locEn, locZh].filter(Boolean).join('\n')}`)
        return
      }
    }

    if (tag === '选项') {
      const items: string[] = []
      $row.find('li').each((__, li) => {
        const t = cleanText($(li).text())
        if (t) items.push(t)
      })
      if (items.length > 0) {
        blocks.push(`**【选项】**\n${items.join('\n\n')}`)
        return
      }
    }

    if (tag === '竞争词' || tag === '排除' || tag === '辨邻') {
      const items: string[] = []
      $row.find('li').each((__, li) => {
        const t = cleanText($(li).text())
        if (t) items.push(t)
      })
      if (items.length > 0) {
        blocks.push(`**【${tag}】**\n${items.join('\n')}`)
        return
      }
    }

    const cloned = $row.clone()
    cloned.find('.rp-tag').remove()
    // 保留多段换行结构
    const ps = cloned.find('p')
    let body: string
    if (ps.length > 0) {
      const parts: string[] = []
      ps.each((__, p) => {
        const t = cleanText($(p).text())
        if (t) parts.push(t)
      })
      body = parts.join('\n')
    } else {
      body = cleanText(cloned.text())
    }
    if (body) {
      blocks.push(`**【${tag}】**\n${body}`)
    }
  })

  return blocks.join('\n\n')
}

function parseSectionA(html: string): ParsedSection {
  const $ = cheerio.load(html)
  const paragraphs: ReadingParagraph[] = []

  $('[id^="p-"]').each((_, el) => {
    const $el = $(el)
    const id = $el.attr('id') || ''
    if (!/^p-\d+$/.test(id)) return
    const textZh = cleanText($el.find('p.lt-zh').first().text())
    const $clone = $el.clone()
    $clone.find('p.lt-zh').remove()
    $clone.find('u').each((__, u) => {
      const n = cleanText($(u).text())
      if (/^\d+$/.test(n)) $(u).replaceWith(`{{${n}}}`)
    })
    const textEn = cleanText($clone.text())
    if (textEn) {
      paragraphs.push({ textEn, ...(textZh ? { textZh } : {}) })
    }
  })

  // 提取 A-O 词库（去重保留 15 个）
  const wordBankMap = new Map<string, string>()
  for (const m of html.matchAll(/([A-O])\)\s*<\/span>\s*<span[^>]*>([a-zA-Z-]+)<\/span>/g)) {
    const label = m[1]!
    const word = m[2]!.trim()
    if (!wordBankMap.has(label) && word) {
      wordBankMap.set(label, word)
    }
    if (wordBankMap.size >= 15) break
  }
  const wordBank = Array.from(wordBankMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([label, word]) => ({ label, word }))

  const questions: ReadingQuestion[] = []
  $('.rp-ana[aria-label]').each((_, el) => {
    const $ana = $(el)
    const labelAttr = $ana.attr('aria-label') || ''
    const qMatch = labelAttr.match(/第\s*(\d+)\s*空解析/)
    if (!qMatch) return
    const qNo = Number(qMatch[1])
    const ansRaw = cleanText($ana.find('.rp-ans').first().text())
    const ansLetterMatch = ansRaw.match(/^([A-O])\b/i)
    const answerLabel = ansLetterMatch ? ansLetterMatch[1]!.toUpperCase() : ''

    // 尝试从紧邻前面找题干（如 {{26}} 所在句）
    let stem = `__(${qNo})__`
    const prevP = $ana.prev('p')
    if (prevP.length) {
      const clone = prevP.clone()
      clone.find('u').each((__, u) => {
        const n = cleanText($(u).text())
        if (/^\d+$/.test(n)) $(u).replaceWith(`__(${n})__`)
      })
      const st = cleanText(clone.text())
      if (st) stem = st
    }

    const explanation = formatRpAnaMarkdown($, $ana)
    if (answerLabel) {
      questions.push({ qNo, stem, answerLabel, explanation })
    }
  })

  questions.sort((a, b) => a.qNo - b.qNo)
  return {
    sectionCode: 'A',
    passageType: 'banked_cloze',
    paragraphs,
    wordBank,
    questions
  }
}

function parseSectionB(html: string): ParsedSection {
  const $ = cheerio.load(html)
  const paragraphs: ReadingParagraph[] = []

  // 提取文章标题（通常在 Directions 后、p-1 前的居中粗体/h3标题）
  let title = cleanText($('h2.exam-passage-title, .exam-article-title').first().text())
  if (!title) {
    const p1 = $('#p-1').first()
    if (p1.length) {
      const prev = p1.prevAll('p, h3, div').first()
      const t = cleanText(prev.text())
      if (t && t.length > 4 && t.length < 180 && !/^Directions/i.test(t) && /[a-zA-Z]/.test(t)) {
        title = t
      }
    }
  }

  $('[id^="p-"]').each((_, el) => {
    const $el = $(el)
    const id = $el.attr('id') || ''
    if (!/^p-\d+$/.test(id)) return
    const textZh = cleanText($el.find('p.lt-zh').first().text())
    const $clone = $el.clone()
    $clone.find('p.lt-zh').remove()
    const rawEn = cleanText($clone.text())
    const lm = rawEn.match(/^([A-Z])\)\s*([\s\S]+)$/)
    if (lm) {
      paragraphs.push({
        label: lm[1]!,
        textEn: lm[2]!.trim(),
        ...(textZh ? { textZh } : {})
      })
    } else if (rawEn) {
      const label = String.fromCharCode(65 + paragraphs.length)
      paragraphs.push({ label, textEn: rawEn, ...(textZh ? { textZh } : {}) })
    }
  })

  const questions: ReadingQuestion[] = []
  $('.rp-ana[aria-label]').each((_, el) => {
    const $ana = $(el)
    const labelAttr = $ana.attr('aria-label') || ''
    const qMatch = labelAttr.match(/第\s*(\d+)\s*[题句]解析/)
    if (!qMatch) return
    const qNo = Number(qMatch[1])

    const ansRaw = cleanText($ana.find('.rp-ans').first().text()).toUpperCase()
    const ansMatch = ansRaw.match(/([A-Z])/)
    const answerLabel = ansMatch ? ansMatch[1]! : ''

    const locateBtnText = cleanText($ana.find('.rp-locate-p').first().text())
    const locMatch = locateBtnText.match(/([A-Z])/)
    const locatePara = locMatch ? locMatch[1]! : answerLabel

    // 题干与译文通常在 .rp-ana 之前的兄弟节点
    let stem = ''
    let stemZh = ''
    const $parent = $ana.parent()
    const $stemEl = $parent.find('[data-pdh-stem]').first()
    if ($stemEl.length) stem = cleanText($stemEl.text())
    const $stemZhEl = $parent.find('.lqp-stem').first()
    if ($stemZhEl.length) stemZh = cleanText($stemZhEl.text())

    if (!stem) {
      const prevTexts = $ana.prevAll().slice(0, 3)
      prevTexts.each((__, p) => {
        const t = cleanText($(p).text())
        if (!stemZh && /[\u4e00-\u9fff]/.test(t) && !/^[A-Z]/.test(t)) stemZh = t
        if (!stem && /[a-zA-Z]{5,}/.test(t)) {
          stem = t.replace(/^\d+\.\s*/, '').trim()
        }
      })
    }

    const explanation = formatRpAnaMarkdown($, $ana)
    if (answerLabel) {
      questions.push({
        qNo,
        stem,
        ...(stemZh ? { stemZh } : {}),
        answerLabel,
        ...(locatePara ? { locatePara } : {}),
        explanation
      })
    }
  })

  questions.sort((a, b) => a.qNo - b.qNo)
  return {
    sectionCode: 'B',
    passageType: 'matching',
    ...(title ? { title } : {}),
    paragraphs,
    questions
  }
}

function parseSectionC(html: string, sectionCode: 'C1' | 'C2'): ParsedSection {
  const $ = cheerio.load(html)
  const paragraphs: ReadingParagraph[] = []

  $('[id^="p-"]').each((_, el) => {
    const $el = $(el)
    const id = $el.attr('id') || ''
    if (!/^p-\d+$/.test(id)) return
    const pNum = id.replace('p-', '')
    const textZh = cleanText($el.find('p.lt-zh').first().text())
    const $clone = $el.clone()
    $clone.find('p.lt-zh').remove()
    const textEn = cleanText($clone.text())
    if (textEn) {
      paragraphs.push({
        label: `P${pNum}`,
        textEn,
        ...(textZh ? { textZh } : {})
      })
    }
  })

  const questions: ReadingQuestion[] = []
  $('.rp-ana[aria-label]').each((_, el) => {
    const $ana = $(el)
    const labelAttr = $ana.attr('aria-label') || ''
    const qMatch = labelAttr.match(/第\s*(\d+)\s*[题句]解析/)
    if (!qMatch) return
    const qNo = Number(qMatch[1])

    const ansRaw = cleanText($ana.find('.rp-ans').first().text()).toUpperCase()
    const ansMatch = ansRaw.match(/([A-D])/)
    const answerLabel = ansMatch ? ansMatch[1]! : ''

    const locateBtnText = cleanText($ana.find('.rp-locate-p').first().text())
    const locMatch = locateBtnText.match(/(\d+)/)
    const locatePara = locMatch ? `P${locMatch[1]}` : undefined

    // 寻找包裹本道题的父块或前置兄弟
    const $block = $ana.parent()
    const stem = cleanText($block.find('[data-pdh-stem]').first().text())
    const stemZh = cleanText($block.find('.lqp-stem').first().text())

    const zhByLabel = new Map<string, string>()
    $block.find('.lqp-trans-choices li').each((__, li) => {
      const l = cleanText($(li).find('.lqp-trans-letter').text()).replace(/[)）.\s]/g, '').toUpperCase()
      const clone = $(li).clone()
      clone.find('.lqp-trans-letter').remove()
      const t = cleanText(clone.text())
      if (l && t) zhByLabel.set(l, t)
    })

    const options: ReadingOption[] = []
    $block.find('[data-pdh-letter]').each((__, optEl) => {
      const label = (cleanText($(optEl).attr('data-pdh-letter') || '')).toUpperCase()
      const content = cleanText($(optEl).text())
      if (label && content) {
        const contentZh = zhByLabel.get(label)
        options.push({ label, content, ...(contentZh ? { contentZh } : {}) })
      }
    })

    const explanation = formatRpAnaMarkdown($, $ana)
    if (answerLabel && stem) {
      questions.push({
        qNo,
        stem,
        ...(stemZh ? { stemZh } : {}),
        options,
        answerLabel,
        ...(locatePara ? { locatePara } : {}),
        explanation
      })
    }
  })

  questions.sort((a, b) => a.qNo - b.qNo)
  return {
    sectionCode,
    passageType: 'careful',
    paragraphs,
    questions
  }
}

function normTokens(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[a-z]{3,}/g) ?? []).slice(0, 60))
}

function tokenJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let hit = 0
  for (const w of a) if (b.has(w)) hit++
  return hit / (a.size + b.size - hit)
}

function enrichPassageFromRemote(local: ReadingPassage, remote: ParsedSection): {
  zhFilled: number
  expUpdated: number
  stemZhFilled: number
  optZhFilled: number
  answerMismatches: Array<{ qNo: number; local: string; remote: string }>
} {
  let zhFilled = 0
  let expUpdated = 0
  let stemZhFilled = 0
  let optZhFilled = 0
  const answerMismatches: Array<{ qNo: number; local: string; remote: string }> = []

  if (!local.title && remote.title) {
    local.title = remote.title
  }

  // 1. 回填段落译文
  if (local.paragraphs.length === remote.paragraphs.length) {
    for (let i = 0; i < local.paragraphs.length; i++) {
      const lp = local.paragraphs[i]!
      const rp = remote.paragraphs[i]!
      if ((!lp.textZh || !lp.textZh.trim()) && rp.textZh) {
        lp.textZh = rp.textZh
        zhFilled++
      }
    }
  } else if (local.paragraphs.length === 1 && remote.paragraphs.length > 1) {
    const mergedZh = remote.paragraphs.map((p) => p.textZh).filter(Boolean).join('\n\n')
    if (mergedZh && (!local.paragraphs[0]!.textZh || !local.paragraphs[0]!.textZh.trim())) {
      local.paragraphs[0]!.textZh = mergedZh
      zhFilled++
    }
  } else {
    const remoteTokens = remote.paragraphs.map((p) => normTokens(p.textEn))
    for (let i = 0; i < local.paragraphs.length; i++) {
      const lp = local.paragraphs[i]!
      if (lp.textZh && lp.textZh.trim()) continue
      const lt = normTokens(lp.textEn)
      let bestIdx = -1
      let bestScore = 0
      for (let j = 0; j < remote.paragraphs.length; j++) {
        const s = tokenJaccard(lt, remoteTokens[j]!)
        if (s > bestScore) {
          bestScore = s
          bestIdx = j
        }
      }
      if (bestIdx >= 0 && bestScore >= 0.35 && remote.paragraphs[bestIdx]!.textZh) {
        lp.textZh = remote.paragraphs[bestIdx]!.textZh
        zhFilled++
      } else if (remote.paragraphs[i]?.textZh) {
        lp.textZh = remote.paragraphs[i]!.textZh
        zhFilled++
      }
    }
  }

  // 2. 回填题目解析、题干译文、选项译文、定位段
  if (local.questions.length === 0 && remote.questions.length > 0) {
    local.questions = remote.questions
    expUpdated += remote.questions.filter((q) => Boolean(q.explanation)).length
    stemZhFilled += remote.questions.filter((q) => Boolean(q.stemZh)).length
    return { zhFilled, expUpdated, stemZhFilled, optZhFilled, answerMismatches }
  }

  const remoteQMap = new Map(remote.questions.map((q) => [q.qNo, q]))
  for (const lq of local.questions) {
    const rq = remoteQMap.get(lq.qNo)
    if (!rq) continue
    if (lq.answerLabel !== rq.answerLabel) {
      answerMismatches.push({ qNo: lq.qNo, local: lq.answerLabel, remote: rq.answerLabel })
    }
    if (!lq.stemZh && rq.stemZh) {
      lq.stemZh = rq.stemZh
      stemZhFilled++
    }
    if (!lq.locatePara && rq.locatePara) {
      lq.locatePara = rq.locatePara
    }
    if (lq.options && rq.options) {
      const rOptMap = new Map(rq.options.map((o) => [o.label, o]))
      for (const lo of lq.options) {
        const ro = rOptMap.get(lo.label)
        if (ro?.contentZh && (!lo.contentZh || !lo.contentZh.trim())) {
          lo.contentZh = ro.contentZh
          optZhFilled++
        }
      }
    }
    // 只要答案一致且远端有完整干净解析，统一升级替换为干净结构化 Markdown（消除全部旧 PDF 脏尾巴）
    if (lq.answerLabel === rq.answerLabel && rq.explanation && rq.explanation.length >= 40) {
      if (lq.explanation !== rq.explanation) {
        lq.explanation = rq.explanation
        expUpdated++
      }
    }
  }

  return { zhFilled, expUpdated, stemZhFilled, optZhFilled, answerMismatches }
}

async function main() {
  const bank = JSON.parse(readFileSync(READING_BANK_PATH, 'utf8')) as ReadingBankFile
  const locs = await fetchSitemapLocs('sitemap-sections.xml', FORCE)

  // 按 level:YYYY-MM-set -> { A?, B?, C1?, C2? } 归集 URL
  const remoteUrls = new Map<string, Partial<Record<'A' | 'B' | 'C1' | 'C2', string>>>()
  for (const u of locs) {
    const m = u.match(/\/(cet4|cet6)\/sections\/(\d{4}-\d{2}-\d+)\/(part3-section-[^/]+)\//)
    if (!m) continue
    const level = m[1]!.toUpperCase() as 'CET4' | 'CET6'
    const paperKey = `${level}:${m[2]}`
    const mod = m[3]!
    const entry = remoteUrls.get(paperKey) ?? {}
    if (mod === 'part3-section-a') entry.A = u
    else if (mod === 'part3-section-b') entry.B = u
    else if (mod === 'part3-section-c' || mod === 'part3-section-c-1') entry.C1 = u
    else if (mod === 'part3-section-c-2') entry.C2 = u
    remoteUrls.set(paperKey, entry)
  }

  const fetchTasks: Array<{ paperKey: string; sec: 'A' | 'B' | 'C1' | 'C2'; url: string }> = []
  for (const [paperKey, secs] of remoteUrls.entries()) {
    for (const sec of ['A', 'B', 'C1', 'C2'] as const) {
      if (secs[sec]) fetchTasks.push({ paperKey, sec, url: secs[sec]! })
    }
  }

  console.log(`[reading] 发现远端阅读模块页 ${fetchTasks.length} 个（覆盖 ${remoteUrls.size} 套），开始拉取缓存...`)

  const htmlResults = await runConcurrent(
    fetchTasks,
    12,
    async (t) =>
      fetchCachedHtml({
        category: 'reading',
        key: `${t.paperKey.replace(':', '-')}-${t.sec}`,
        url: t.url,
        force: FORCE
      }),
    (done, total) => {
      if (done % 100 === 0 || done === total) {
        console.log(`[reading] 下载进度 ${done}/${total}`)
      }
    }
  )

  const parsedRemote = new Map<string, Partial<Record<'A' | 'B' | 'C1' | 'C2', ParsedSection>>>()
  for (let i = 0; i < fetchTasks.length; i++) {
    const t = fetchTasks[i]!
    const html = htmlResults[i]!
    const bucket = parsedRemote.get(t.paperKey) ?? {}
    if (t.sec === 'A') bucket.A = parseSectionA(html)
    else if (t.sec === 'B') bucket.B = parseSectionB(html)
    else bucket[t.sec] = parseSectionC(html, t.sec)
    parsedRemote.set(t.paperKey, bucket)
  }

  // 同场索引（用于本地仅存共用卷与远端缺 Section A 的套卷交叉匹配）
  const remoteByYm = new Map<string, ParsedSection[]>()
  for (const [paperKey, secs] of parsedRemote.entries()) {
    const ym = paperKey.slice(0, paperKey.lastIndexOf('-'))
    const arr = remoteByYm.get(ym) ?? []
    for (const s of Object.values(secs)) {
      if (s) arr.push(s)
    }
    remoteByYm.set(ym, arr)
  }

  let totalZhFilled = 0
  let totalExpUpdated = 0
  let totalStemZhFilled = 0
  let totalOptZhFilled = 0
  let addedPapers = 0
  const allMismatches: Array<{ key: string; sec: string; qNo: number; local: string; remote: string }> = []

  const existingKeys = new Set<string>()
  for (const paper of bank.papers) {
    const key = `${paper.level}:${paper.year}-${String(paper.month).padStart(2, '0')}-${paper.setNo}`
    existingKeys.add(key)
    const remoteSecs = parsedRemote.get(key)
    const ym = `${paper.level}:${paper.year}-${String(paper.month).padStart(2, '0')}`
    const ymPool = remoteByYm.get(ym) ?? []

    for (const lp of paper.passages) {
      let rSec = remoteSecs?.[lp.sectionCode]
      if (!rSec && ymPool.length > 0) {
        // 共用卷回退：按同场同 sectionCode 英文首段相似度匹配
        const localTokens = normTokens(lp.paragraphs.map((p) => p.textEn).join(' '))
        let best: ParsedSection | undefined
        let bestScore = 0
        for (const cand of ymPool) {
          if (cand.sectionCode !== lp.sectionCode) continue
          const s = tokenJaccard(localTokens, normTokens(cand.paragraphs.map((p) => p.textEn).join(' ')))
          if (s > bestScore) {
            bestScore = s
            best = cand
          }
        }
        if (best && bestScore >= 0.45) rSec = best
      }

      if (rSec) {
        const res = enrichPassageFromRemote(lp, rSec)
        totalZhFilled += res.zhFilled
        totalExpUpdated += res.expUpdated
        totalStemZhFilled += res.stemZhFilled
        totalOptZhFilled += res.optZhFilled
        for (const mm of res.answerMismatches) {
          allMismatches.push({ key, sec: lp.sectionCode, ...mm })
        }
      }
    }
  }

  // 新增远端存在而本地缺失的套卷（预计 15 套）
  for (const [paperKey, secs] of parsedRemote.entries()) {
    if (existingKeys.has(paperKey)) continue
    const [level, ymSet] = paperKey.split(':') as ['CET4' | 'CET6', string]
    const [yearStr, monthStr, setStr] = ymSet.split('-')
    const year = Number(yearStr)
    const month = Number(monthStr)
    const setNo = Number(setStr)

    // 若缺少 A（例如共用），从同场同年月复用 Section A
    if (!secs.A) {
      const ym = `${level}:${yearStr}-${monthStr}`
      const fallbackA = (remoteByYm.get(ym) ?? []).find((s) => s.sectionCode === 'A')
      if (fallbackA) secs.A = fallbackA
    }

    if (!secs.A || !secs.B || !secs.C1 || !secs.C2) {
      console.warn(`[reading] 跳过不完整远端套卷 ${paperKey}: 存在缺失 section`)
      continue
    }

    const newPaper: ReadingPaper = {
      level,
      year,
      month,
      setNo,
      title: `${year}年${month}月 ${level === 'CET4' ? 'CET-4' : 'CET-6'} 第${setNo}套`,
      source: 'english-exam.lazynote.cn',
      passages: [secs.A, secs.B, secs.C1, secs.C2]
    }
    bank.papers.push(newPaper)
    addedPapers++
  }

  // 排序：level (CET4 -> CET6) 或保持与原有一致：year desc, month desc, setNo asc, level asc
  bank.papers.sort((a, b) => {
    if (a.level !== b.level) return a.level.localeCompare(b.level)
    if (a.year !== b.year) return b.year - a.year
    if (a.month !== b.month) return b.month - a.month
    return a.setNo - b.setNo
  })

  bank.totalPapers = bank.papers.length
  bank.cet4Count = bank.papers.filter((p) => p.level === 'CET4').length
  bank.cet6Count = bank.papers.filter((p) => p.level === 'CET6').length
  bank.generatedAt = new Date().toISOString()

  writeFileSync(READING_BANK_PATH, JSON.stringify(bank, null, 2), 'utf8')

  console.log(
    `[reading] 完成：总套数 ${bank.totalPapers} (CET4=${bank.cet4Count}, CET6=${bank.cet6Count}, 新增=${addedPapers})`
  )
  console.log(
    `[reading] 增强统计：新增段落译文 ${totalZhFilled} 段，更新/补齐解析 ${totalExpUpdated} 题，补齐题干译文 ${totalStemZhFilled} 题，补齐选项译文 ${totalOptZhFilled} 项`
  )
  console.log(`[reading] 答案字母差异数: ${allMismatches.length}`)
  if (allMismatches.length > 0 && allMismatches.length <= 25) {
    console.log('[reading] 差异清单:', JSON.stringify(allMismatches))
  }
}

main().catch((err) => {
  console.error('[reading] 失败：', err)
  process.exit(1)
})
