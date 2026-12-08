#!/usr/bin/env tsx
/**
 * 从 https://english-exam.lazynote.cn/ 集成 CET-4 / CET-6 听力真题中文译文与逐题解析：
 * - 无损补全 data/cet6.db 中 transcripts.text_zh（绝不修改 start_ms / end_ms / seq / aligned）
 * - 补齐或修复未能通过对齐守卫的 questions.explanation
 * - 完成后请运行: node scripts/export-seed-db.mjs --source data/cet6.db
 *
 * 用法:
 *   npx tsx scripts/ingest/integrate-lazynote-listening.ts [--force]
 */
import { resolve } from 'node:path'
import * as cheerio from 'cheerio'
import Database from 'better-sqlite3'
import { parseExplanation } from '../../src/shared/explanation-parser'
import {
  cleanText,
  fetchCachedHtml,
  fetchSitemapLocs,
  runConcurrent
} from './lazynote-client'

const FORCE = process.argv.includes('--force')
const DB_PATH = resolve(process.cwd(), 'data/cet6.db')

interface PaperRow {
  id: number
  level: 'CET4' | 'CET6'
  year: number
  month: number
  set_no: number
  title: string
}

interface QuestionRow {
  id: number
  q_no: number
  answer_label: string
  explanation: string | null
  options_json: string
}

interface TranscriptRow {
  id: number
  section: string
  seq: number
  speaker: string | null
  text_en: string
  text_zh: string | null
}

interface RemotePara {
  en: string
  zh: string
  speaker: 'M' | 'W' | null
}

interface RemoteSent {
  en: string
  zh: string
  speaker: 'M' | 'W' | null
  tokens: Set<string>
  paraIdx: number
}

const ENGLISH_ABBR_RE = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr|vs|etc|e\.g|i\.e|U\.S|U\.K|No|Fig|Jan|Feb|Mar|Apr|Aug|Sept|Oct|Nov|Dec)\.$/i

function splitEnglishSentences(text: string): string[] {
  const cleaned = cleanText(text)
  if (!cleaned) return []
  const parts: string[] = []
  let buf = ''
  const tokens = cleaned.split(/\s+/)
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    buf = buf ? `${buf} ${tok}` : tok
    if (/[.!?]["'”’)]*$/.test(tok) && !ENGLISH_ABBR_RE.test(tok)) {
      const next = tokens[i + 1]
      if (!next || /^[A-Z"“'(\d]/.test(next)) {
        parts.push(buf.trim())
        buf = ''
      }
    }
  }
  if (buf.trim()) parts.push(buf.trim())
  return parts.length > 0 ? parts : [cleaned]
}

function splitChineseSentences(text: string): string[] {
  const cleaned = cleanText(text)
  if (!cleaned) return []
  const parts = cleaned
    .split(/(?<=[。！？])(?![”’」』）)])/)
    .map((s) => s.trim())
    .filter(Boolean)
  return parts.length > 0 ? parts : [cleaned]
}

function tokenizeEn(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .replace(/^(?:m|w|man|woman|narrator)\s*:\s*/i, '')
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
  const out = new Set<string>()
  for (const w of cleaned.split(/\s+/)) {
    if (!w) continue
    const norm = w.replace(/'(?:s|t|re|ve|ll|d|m)$/i, '')
    if (norm.length >= 2 || /^\d+$/.test(norm)) out.add(norm)
  }
  return out
}

function overlapScore(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let hit = 0
  for (const w of a) {
    if (b.has(w)) hit++
  }
  return hit / Math.min(a.size, b.size)
}

function jaccardScore(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let hit = 0
  for (const w of a) {
    if (b.has(w)) hit++
  }
  return (2 * hit) / (a.size + b.size)
}

/** 固定旁白与指令句的标准中文译文 */
function matchBoilerplateZh(textEn: string): string | null {
  const s = cleanText(textEn)
    .toLowerCase()
    .replace(/[.,!?;:'"()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (!s) return null
  if (/^college english test band (?:4|four|6|six)$/.test(s)) {
    return s.includes('4') || s.includes('four') ? '大学英语四级考试。' : '大学英语六级考试。'
  }
  if (/^college english test band (?:4|four|6|six) part (?:2|two) listening comprehension$/.test(s)) {
    return s.includes('4') || s.includes('four')
      ? '大学英语四级考试，第二部分，听力理解。'
      : '大学英语六级考试，第二部分，听力理解。'
  }
  if (/^parts? (?:2|two)$/.test(s)) return '第二部分。'
  if (/^listening comprehension$/.test(s)) return '听力理解。'
  if (/^section ([abc])$/.test(s)) {
    const sec = s.slice(-1).toUpperCase()
    return `第 ${sec} 节。`
  }
  if (/^directions?$/.test(s)) return '答题说明。'
  if (/^in this section you will hear (two|three) (long conversations|news reports|passages|recordings)/.test(s)) {
    if (s.includes('news report')) return '在本节中，你将听到三篇新闻报道。'
    if (s.includes('long conversation')) return '在本节中，你将听到两段长对话。'
    if (s.includes('passage')) return '在本节中，你将听到两篇听力短文。'
    return '在本节中，你将听到三段讲座或讲话录音。'
  }
  if (/^at the end of each .+ you will hear/.test(s)) {
    return '在每段录音结束后，你将听到若干道问题。'
  }
  if (/^both the .+ and the questions will be spoken only once$/.test(s)) {
    return '录音内容和问题都只读一遍。'
  }
  if (/^after you hear a question/.test(s)) {
    return '听完每道问题后，请从试卷所给的 A、B、C、D 四个选项中选出最佳答案。'
  }
  if (/^then mark the corresponding letter on answer sheet/.test(s)) {
    return '然后在答题卡 1 上用横线划掉相应字母。'
  }
  if (/^conversation (one|two|1|2)$/.test(s)) {
    return s.endsWith('1') || s.endsWith('one') ? '对话 1。' : '对话 2。'
  }
  if (/^passage (one|two|1|2)$/.test(s)) {
    return s.endsWith('1') || s.endsWith('one') ? '短文 1。' : '短文 2。'
  }
  if (/^news report (one|two|three|1|2|3)$/.test(s)) {
    const n = s.includes('1') || s.includes('one') ? '1' : s.includes('2') || s.includes('two') ? '2' : '3'
    return `新闻报道 ${n}。`
  }
  if (/^(?:recording|lecture) (one|two|three|1|2|3)$/.test(s)) {
    const n = s.includes('1') || s.includes('one') ? '1' : s.includes('2') || s.includes('two') ? '2' : '3'
    return `录音 ${n}。`
  }
  if (/^now let'?s begin with (?:conversation|passage|news report|recording)/.test(s)) {
    return '现在开始第一段录音。'
  }
  if (/^questions? (\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|twenty[- ]one|twenty[- ]two|twenty[- ]three|twenty[- ]four|twenty[- ]five)\b/.test(s)) {
    const m = s.match(/^questions?\s+(.+?)\s+to\s+(.+?)\s+are based on/)
    if (m) return `以下问题基于你刚听到的录音。`
    const qm = s.match(/^question\s+(\d+)/)
    if (qm) return `第 ${qm[1]} 题。`
    return '问题。'
  }
  if (/^that'?s the end of listening comprehension/.test(s) || /^this is the end of listening/.test(s)) {
    return '听力理解部分到此结束。'
  }
  return null
}

function parseListeningHtml(html: string): {
  paragraphs: RemotePara[]
  explanations: Map<number, { answer: string; text: string }>
} {
  const $ = cheerio.load(html)
  const paragraphs: RemotePara[] = []

  $('p.lt-en').each((_, el) => {
    const $en = $(el).clone()
    $en.find('.exam-pno').remove()
    let en = cleanText($en.text())
    const $zh = $(el).next('p.lt-zh')
    let zh = $zh.length ? cleanText($zh.text()) : ''
    let speaker: 'M' | 'W' | null = null

    const spMatch = en.match(/^(M|W)\s*:\s*/i)
    if (spMatch) {
      speaker = spMatch[1]!.toUpperCase() as 'M' | 'W'
      en = en.slice(spMatch[0].length).trim()
    }
    zh = zh.replace(/^(?:M|W|男|女)\s*[:：]\s*/i, '').trim()
    if (en && zh) {
      paragraphs.push({ en, zh, speaker })
    }
  })

  const explanations = new Map<number, { answer: string; text: string }>()
  $('div.rp-ana[aria-label]').each((_, el) => {
    const label = $(el).attr('aria-label') || ''
    const qMatch = label.match(/第\s*(\d+)\s*题解析/)
    if (!qMatch) return
    const qNo = Number(qMatch[1])
    const $ana = $(el)

    let answer = ''
    let qType = ''
    let answerOptText = ''
    let locateEn = ''
    let locateZh = ''
    let signalText = ''
    const paraphrases: string[] = []
    const distractors: string[] = []

    $ana.find('.rp-row').each((__, rowEl) => {
      const $row = $(rowEl)
      const tag = cleanText($row.find('.rp-tag').first().text())
      if (tag.includes('答案')) {
        answer = cleanText($row.find('.rp-ans').text()).toUpperCase()
        qType = cleanText($row.find('.rp-qtype').text())
        const lineClone = $row.find('.rp-answer-line').clone()
        lineClone.find('.rp-ans, .rp-qtype').remove()
        answerOptText = cleanText(lineClone.text())
      } else if (tag.includes('定位')) {
        locateEn = cleanText($row.find('.rp-locate-en').text())
        locateZh = cleanText($row.find('.rp-locate-zh').text())
        if (!locateEn) {
          const cloned = $row.clone()
          cloned.find('.rp-tag').remove()
          locateEn = cleanText(cloned.text())
        }
      } else if (tag.includes('信号')) {
        const cloned = $row.clone()
        cloned.find('.rp-tag').remove()
        signalText = cleanText(cloned.text())
      } else if (tag.includes('替换')) {
        const items = $row.find('li')
        if (items.length > 0) {
          items.each((___, li) => {
            const t = cleanText($(li).text())
            if (t) paraphrases.push(t)
          })
        } else {
          const cloned = $row.clone()
          cloned.find('.rp-tag').remove()
          const t = cleanText(cloned.text())
          if (t) paraphrases.push(t)
        }
      } else if (tag.includes('排除')) {
        const items = $row.find('li')
        if (items.length > 0) {
          items.each((___, li) => {
            const t = cleanText($(li).text())
            if (t) distractors.push(t)
          })
        } else {
          const cloned = $row.clone()
          cloned.find('.rp-tag').remove()
          const t = cleanText(cloned.text())
          if (t) distractors.push(t)
        }
      }
    })

    if (!answer) return
    const lines: string[] = []
    const qTypeLabel = qType ? (qType.startsWith('（') ? qType : `（${qType}）`) : ''
    lines.push(`【答案】${answer} ${qTypeLabel}${answerOptText ? ` ${answerOptText}` : ''}`.trim())
    if (locateEn || locateZh) {
      lines.push(`【定位】${locateEn}${locateZh ? `\n${locateZh}` : ''}`)
    }
    if (signalText) {
      lines.push(`【信号】${signalText}`)
    }
    if (paraphrases.length > 0) {
      lines.push(`【替换】${paraphrases.join('\n')}`)
    }
    if (distractors.length > 0) {
      lines.push(`【排除】${distractors.join('\n')}`)
    }
    explanations.set(qNo, { answer, text: lines.join('\n') })
  })

  return { paragraphs, explanations }
}

function buildSentenceCandidates(paragraphs: RemotePara[]): RemoteSent[] {
  const out: RemoteSent[] = []
  paragraphs.forEach((p, paraIdx) => {
    const enSents = splitEnglishSentences(p.en)
    const zhSents = splitChineseSentences(p.zh)
    if (enSents.length === zhSents.length) {
      for (let i = 0; i < enSents.length; i++) {
        out.push({
          en: enSents[i]!,
          zh: zhSents[i]!,
          speaker: p.speaker,
          tokens: tokenizeEn(enSents[i]!),
          paraIdx
        })
      }
    } else if (enSents.length === 1) {
      out.push({
        en: enSents[0]!,
        zh: p.zh,
        speaker: p.speaker,
        tokens: tokenizeEn(enSents[0]!),
        paraIdx
      })
    } else {
      // 句数不等时按位置比例分配中文句，保证不丢句
      for (let i = 0; i < enSents.length; i++) {
        const start = Math.floor((i * zhSents.length) / enSents.length)
        const end = Math.max(start + 1, Math.floor(((i + 1) * zhSents.length) / enSents.length))
        const zhSlice = zhSents.slice(start, end).join('') || p.zh
        out.push({
          en: enSents[i]!,
          zh: zhSlice,
          speaker: p.speaker,
          tokens: tokenizeEn(enSents[i]!),
          paraIdx
        })
      }
    }
  })
  return out
}

function alignTranscripts(
  rows: TranscriptRow[],
  paragraphs: RemotePara[]
): Array<{ id: number; textZh: string | null; speaker: 'M' | 'W' | null }> {
  const candidates = buildSentenceCandidates(paragraphs)
  const updates: Array<{ id: number; textZh: string | null; speaker: 'M' | 'W' | null }> = []
  let cursor = 0

  for (const row of rows) {
    const needsZh = !row.text_zh || !row.text_zh.trim()
    const needsSpeaker = !row.speaker || !row.speaker.trim()
    if (!needsZh && !needsSpeaker) continue

    const bp = matchBoilerplateZh(row.text_en)
    if (bp) {
      updates.push({ id: row.id, textZh: needsZh ? bp : null, speaker: null })
      continue
    }

    const rowTokens = tokenizeEn(row.text_en)
    if (rowTokens.size === 0 || candidates.length === 0) continue

    // 在滑动窗口内优先顺序匹配，避免跨篇错配
    const winStart = Math.max(0, cursor - 4)
    const winEnd = Math.min(candidates.length, cursor + 30)
    let bestIdx = -1
    let bestScore = 0

    for (let i = winStart; i < winEnd; i++) {
      const cand = candidates[i]!
      const ov = overlapScore(rowTokens, cand.tokens)
      const jac = jaccardScore(rowTokens, cand.tokens)
      const score = ov * 0.65 + jac * 0.35
      if (score > bestScore) {
        bestScore = score
        bestIdx = i
      }
    }

    // 若局部窗口未命中，回退全卷扫描
    if (bestScore < 0.35) {
      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i]!
        const ov = overlapScore(rowTokens, cand.tokens)
        const jac = jaccardScore(rowTokens, cand.tokens)
        const score = ov * 0.65 + jac * 0.35
        if (score > bestScore) {
          bestScore = score
          bestIdx = i
        }
      }
    }

    if (bestIdx >= 0 && bestScore >= 0.35) {
      const matched = candidates[bestIdx]!
      cursor = bestIdx
      updates.push({
        id: row.id,
        textZh: needsZh ? matched.zh : null,
        speaker: needsSpeaker && matched.speaker ? matched.speaker : null
      })
    }
  }

  return updates
}

async function main() {
  const locs = await fetchSitemapLocs('sitemap-sections.xml', FORCE)
  const remoteMap = new Map<string, string>()
  for (const u of locs) {
    const m = u.match(/\/(cet4|cet6)\/sections\/listening\/(\d{4}-\d{2}-\d+)\//)
    if (m) {
      remoteMap.set(`${m[1]!.toUpperCase()}:${m[2]}`, u)
    }
  }

  const db = new Database(DB_PATH)
  try {
    const papers = db
      .prepare<[], PaperRow>(`SELECT id, level, year, month, set_no, title FROM papers ORDER BY level, year, month, set_no`)
      .all()

    const targets = papers
      .map((p) => {
        const key = `${p.level}:${p.year}-${String(p.month).padStart(2, '0')}-${p.set_no}`
        const url = remoteMap.get(key)
        return url ? { paper: p, key, url } : null
      })
      .filter((x): x is { paper: PaperRow; key: string; url: string } => x !== null)

    console.log(`[listening] 本地试卷 ${papers.length} 套，远端匹配 ${targets.length} 套，开始拉取缓存...`)

    const htmlList = await runConcurrent(
      targets,
      10,
      async (item) =>
        fetchCachedHtml({
          category: 'listening',
          key: item.key.replace(':', '-'),
          url: item.url,
          force: FORCE
        }),
      (done, total) => console.log(`[listening] 下载进度 ${done}/${total}`)
    )

    const selectQuestions = db.prepare<[number], QuestionRow>(
      `SELECT q.id, q.q_no, q.answer_label, q.explanation,
              (SELECT json_group_array(json_object('label', o.label, 'content', o.content))
                 FROM options o WHERE o.question_id = q.id) AS options_json
         FROM questions q
        WHERE q.paper_id = ?
        ORDER BY q.q_no`
    )
    const selectTranscripts = db.prepare<[number], TranscriptRow>(
      `SELECT id, section, seq, speaker, text_en, text_zh
         FROM transcripts
        WHERE paper_id = ?
        ORDER BY seq`
    )
    const updateTranscript = db.prepare(
      `UPDATE transcripts
          SET text_zh = COALESCE(NULLIF(text_zh, ''), @text_zh),
              speaker = COALESCE(speaker, @speaker)
        WHERE id = @id`
    )
    const updateQuestionExp = db.prepare(
      `UPDATE questions SET explanation = @explanation WHERE id = @id`
    )

    let totalZhFilled = 0
    let totalSpeakerFilled = 0
    let totalExpFilled = 0
    let totalExpRepaired = 0

    // 先对每套本地卷按同 level+year+month 的远端全文相似度自动匹配最佳远端套卷（防止 s1/s2 编号交叉）
    const byYm = new Map<string, Array<{ idx: number; tokens: Set<string>; setNo: number }>>()
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i]!
      const ym = `${t.paper.level}:${t.paper.year}-${String(t.paper.month).padStart(2, '0')}`
      const $ = cheerio.load(htmlList[i]!)
      const tokens = tokenizeEn($('p.lt-en').text())
      const bucket = byYm.get(ym) ?? []
      bucket.push({ idx: i, tokens, setNo: t.paper.set_no })
      byYm.set(ym, bucket)
    }

    const matchedHtmlByIdx = new Map<number, string>()
    for (let i = 0; i < targets.length; i++) {
      const { paper, key } = targets[i]!
      const ym = `${paper.level}:${paper.year}-${String(paper.month).padStart(2, '0')}`
      const cands = byYm.get(ym) ?? []
      if (cands.length <= 1) {
        matchedHtmlByIdx.set(i, htmlList[i]!)
        continue
      }
      const localText = selectTranscripts
        .all(paper.id)
        .map((r) => r.text_en)
        .join(' ')
      const localTokens = tokenizeEn(localText)
      let bestIdx = i
      let bestScore = -1
      let bestSet = paper.set_no
      for (const c of cands) {
        const s = jaccardScore(localTokens, c.tokens)
        if (s > bestScore) {
          bestScore = s
          bestIdx = c.idx
          bestSet = c.setNo
        }
      }
      if (bestSet !== paper.set_no) {
        console.log(`[listening] 自动修正套号映射 ${key} -> 远端第 ${bestSet} 套 (相似度 ${bestScore.toFixed(3)})`)
      }
      matchedHtmlByIdx.set(i, htmlList[bestIdx]!)
    }

    const tx = db.transaction(() => {
      for (let i = 0; i < targets.length; i++) {
        const { paper, key } = targets[i]!
        const parsed = parseListeningHtml(matchedHtmlByIdx.get(i) ?? htmlList[i]!)

        const tRows = selectTranscripts.all(paper.id)
        const tUpdates = alignTranscripts(tRows, parsed.paragraphs)
        for (const u of tUpdates) {
          if (u.textZh || u.speaker) {
            updateTranscript.run({ id: u.id, text_zh: u.textZh, speaker: u.speaker })
            if (u.textZh) totalZhFilled++
            if (u.speaker) totalSpeakerFilled++
          }
        }

        const qRows = selectQuestions.all(paper.id)
        for (const q of qRows) {
          const remoteExp = parsed.explanations.get(q.q_no)
          if (!remoteExp) continue
          const opts = JSON.parse(q.options_json || '[]') as Array<{ label: string; content: string }>
          const hasExp = Boolean(q.explanation && q.explanation.trim())
          if (!hasExp) {
            updateQuestionExp.run({ id: q.id, explanation: remoteExp.text })
            totalExpFilled++
          } else {
            const check = parseExplanation(q.explanation, { options: opts, answerLabel: q.answer_label })
            if (!check || !check.isAligned) {
              const newCheck = parseExplanation(remoteExp.text, { options: opts, answerLabel: q.answer_label })
              if (newCheck && newCheck.isAligned && remoteExp.answer === q.answer_label) {
                updateQuestionExp.run({ id: q.id, explanation: remoteExp.text })
                totalExpRepaired++
              }
            }
          }
        }

        const afterStats = db
          .prepare<[number], { total: number; has_zh: number }>(
            `SELECT COUNT(*) AS total, SUM(CASE WHEN text_zh IS NOT NULL AND text_zh != '' THEN 1 ELSE 0 END) AS has_zh FROM transcripts WHERE paper_id = ?`
          )
          .get(paper.id)!
        if (afterStats.has_zh < afterStats.total * 0.9) {
          console.warn(`[listening] 覆盖率提示 ${key}: ${afterStats.has_zh}/${afterStats.total}`)
        }
      }
    })

    tx()

    const summary = db
      .prepare<[], { level: string; total_t: number; has_zh: number; total_q: number; has_exp: number }>(
        `SELECT p.level,
                COUNT(t.id) AS total_t,
                SUM(CASE WHEN t.text_zh IS NOT NULL AND t.text_zh != '' THEN 1 ELSE 0 END) AS has_zh,
                (SELECT COUNT(*) FROM questions q JOIN papers p2 ON p2.id=q.paper_id WHERE p2.level=p.level) AS total_q,
                (SELECT COUNT(*) FROM questions q JOIN papers p2 ON p2.id=q.paper_id WHERE p2.level=p.level AND q.explanation IS NOT NULL AND q.explanation != '') AS has_exp
           FROM transcripts t
           JOIN papers p ON p.id = t.paper_id
          GROUP BY p.level`
      )
      .all()

    console.log(
      `[listening] 完成：新增译文 ${totalZhFilled} 句，补全 speaker ${totalSpeakerFilled} 句，补齐解析 ${totalExpFilled} 题，修复未对齐解析 ${totalExpRepaired} 题`
    )
    console.log('[listening] 全库统计:', JSON.stringify(summary))
  } finally {
    db.close()
  }
}

main().catch((err) => {
  console.error('[listening] 失败：', err)
  process.exit(1)
})
