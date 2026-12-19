import { _electron as electron } from '../.capture-tools/node_modules/playwright-core/index.mjs'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PROMO_DIR = resolve(__dirname, '..')
const ROOT_DIR = resolve(PROMO_DIR, '..')
const ASSETS_DIR = join(PROMO_DIR, 'assets')
const TEXTURES_DIR = join(ASSETS_DIR, 'textures')
const LAYOUT_PATH = join(ASSETS_DIR, 'layout.json')
const TMP_USER_DATA = join(PROMO_DIR, '.tmp-userdata-v050')
const TMP_USER_DATA_STATS = join(PROMO_DIR, '.tmp-userdata-v050-stats')

const EXE_PATH = join(ROOT_DIR, 'release', '0.5.0', 'win-unpacked', 'VoxInk.exe')
const ELECTRON_FALLBACK = join(ROOT_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
const MAIN_JS_FALLBACK = join(ROOT_DIR, 'out', 'main', 'index.js')
const SEED_DB_PATH = join(ROOT_DIR, 'resources', 'seed.db')

const TARGET_WIDTH = 1920
const TARGET_HEIGHT = 1080
const SCALE_FACTOR = 2

const SETTINGS_KEY = 'cet6-trainer-settings'
const PATCH_MODE = process.argv.includes('--patch')
const ONLY_READING_ANNOTATED = process.argv.includes('--only-reading-annotated')

const SAMPLE_WRITING_SET_KEY = '2026-12-1'
const SAMPLE_WRITING_ESSAY = `It's generally acknowledged that with a high proficiency of English, college students are better able to present a true and full picture of China to the world. In an increasingly interconnected era, language serves not merely as a tool for communication, but as a bridge that fosters genuine cross-cultural understanding.

To begin with, fluent English enables young scholars to convey both China's rich heritage and its contemporary innovations with clarity and nuance. Whether explaining traditional aesthetics, green energy breakthroughs, or everyday campus life, accurate expression prevents unnecessary stereotypes and invites thoughtful dialogue. Moreover, when students participate in international forums, exchange programs, or digital storytelling, their authentic personal voices carry far greater resonance than abstract slogans ever could.

In conclusion, mastering English empowers today's undergraduates to become confident cultural ambassadors. By combining solid linguistic competence with deep insight into their own society, they can share China's evolving story with sincerity, poise, and global perspective.`

const SAMPLE_WRITING_FEEDBACK = `【估算分：88.5 / 106.5（原始档位：12.5/15）】

### 1. 【硬性指标核验】
- **首句照抄**：已完整逐字照抄题目给定首句，审题严谨无误。
- **词数控制**：全文 153 词，精准落在 CET-6 黄金篇幅区间（150–200 词），节奏凝练。
- **审题与结构**：三段式递进清晰（立论破题 → 文化与当代创新双维论证 → 青年文化使者升华），逻辑衔接流畅。

### 2. 【逐句红笔批改】
- **原句**：In an increasingly interconnected era, language serves not merely as a tool for communication, but as a bridge that fosters genuine cross-cultural understanding.
- **修改**：表达准确地道，可保留作为首段亮点句；若需进一步紧凑，可将 \`a tool for communication\` 凝练为 \`a communicative tool\`。
- **病因与建议**：结构工整，\`not merely... but...\` 递进自然，有效承接给定首句。

- **原句**：Whether explaining traditional aesthetics, green energy breakthroughs, or everyday campus life, accurate expression prevents unnecessary stereotypes and invites thoughtful dialogue.
- **修改**：Whether **illuminating** traditional aesthetics, green energy breakthroughs, or everyday campus life, **nuanced** expression dispels stereotypes and invites thoughtful dialogue.
- **病因与建议**：将 \`explaining\` / \`prevents\` 升级为 \`illuminating\` / \`dispels\`，动宾搭配更具学术质感。

### 3. 【词汇与句式升格清单】
- \`present a true picture\` → \`offer an authentic, multifaceted portrayal\`（立体呈现）
- \`prevents stereotypes\` → \`dispels entrenched misconceptions\`（破除刻板印象）
- \`participate in\` → \`engage constructively in\`（积极投身于）
- \`share China's story\` → \`articulate China's contemporary narrative\`（讲述当代叙事）`

function readPngDimensions(filePath) {
  const buf = readFileSync(filePath)
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  return { width, height }
}

async function waitSettle(page, ms = 850) {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready
    }
  })
  await page.waitForTimeout(ms)
}

async function getPageHeight(page) {
  return page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight))
}

async function captureCdpPng(cdp, outPath, clip = null) {
  const params = {
    format: 'png',
    fromSurface: true,
    clip: clip
      ? { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 1 }
      : { x: 0, y: 0, width: TARGET_WIDTH, height: TARGET_HEIGHT, scale: 1 }
  }
  const { data } = await cdp.send('Page.captureScreenshot', params)
  writeFileSync(outPath, Buffer.from(data, 'base64'))
}

async function setupWindowAndLightTheme(electronApp, page) {
  await electronApp.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    win.setMinimumSize(1024, 680)
    win.setContentSize(1920, 1080)
    win.center()
    win.show()
  })

  let cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: TARGET_WIDTH,
    height: TARGET_HEIGHT,
    deviceScaleFactor: SCALE_FACTOR,
    mobile: false
  })
  await page.waitForTimeout(250)

  const needsReload = await page.evaluate((storageKey) => {
    let raw = null
    try {
      raw = localStorage.getItem(storageKey)
    } catch {
      raw = null
    }
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 0 }
    const st = parsed.state || {}
    const desired = {
      onboardingCompleted: true,
      themeMode: 'light',
      preferredLightThemeId: 'editorial-paper',
      sidebarCollapsed: false,
      examTargetDate: '2026-12-19',
      dailyGoalMinutes: 45,
      targetExamLevel: 'CET6',
      transcriptMaskLevel: 'bilingual',
      sectionPreReadEnabled: false,
      sectionDrillLevel: 'CET6',
      clickWordLookup: true
    }
    const dirty = Object.entries(desired).some(([k, v]) => st[k] !== v) || document.documentElement.dataset.theme !== 'light'
    parsed.state = { ...st, ...desired }
    localStorage.setItem(storageKey, JSON.stringify(parsed))
    return dirty
  }, SETTINGS_KEY)

  if (needsReload) {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('nav[aria-label="主导航"]', { timeout: 25000 })
    cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: TARGET_WIDTH,
      height: TARGET_HEIGHT,
      deviceScaleFactor: SCALE_FACTOR,
      mobile: false
    })
  }

  // 防御性检查：确保 OnboardingWizardModal 未弹出
  const onboardingDialog = page.locator('dialog[open]').filter({ hasText: '备考档案初始化' })
  if (await onboardingDialog.count()) {
    const skipBtn = onboardingDialog.getByRole('button', { name: '跳过引导' }).first()
    if (await skipBtn.isVisible().catch(() => false)) {
      await skipBtn.click()
      await waitSettle(page, 400)
    }
  }

  const vpCheck = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    dpr: window.devicePixelRatio,
    theme: document.documentElement.dataset.theme
  }))
  console.log('[capture] Viewport metrics:', vpCheck)

  await waitSettle(page, 900)
  return cdp
}

async function launchApp(userDataDir = TMP_USER_DATA) {
  const usePackaged = existsSync(EXE_PATH)
  const executablePath = usePackaged ? EXE_PATH : ELECTRON_FALLBACK
  const args = usePackaged
    ? [`--user-data-dir=${userDataDir}`]
    : [MAIN_JS_FALLBACK, `--user-data-dir=${userDataDir}`]

  console.log(`[capture] Launching ${usePackaged ? 'packaged v0.5.0 exe' : 'electron.exe'}: ${executablePath}`)

  const electronApp = await electron.launch({
    executablePath,
    args,
    cwd: usePackaged ? dirname(EXE_PATH) : ROOT_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'production'
    }
  })

  const page = await electronApp.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForSelector('nav[aria-label="主导航"]', { timeout: 30000 })
  return { electronApp, page }
}

/**
 * 通用元素级透明背景 2x Cutout 截图
 */
async function captureElementTransparent(cdp, page, locator, outPath) {
  const isDialog = await locator.evaluate((el) => el.tagName === 'DIALOG' || el.getAttribute('role') === 'dialog').catch(() => false)
  if (!isDialog) {
    await locator.scrollIntoViewIfNeeded({ timeout: 2500 }).catch(() => {})
    await page.waitForTimeout(200)
  }

  const box = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, width: r.width, height: r.height }
  })
  if (!box || box.width <= 0 || box.height <= 0) {
    throw new Error(`Unable to get boundingBox for cutout: ${outPath}`)
  }

  const elHandle = await locator.elementHandle({ timeout: 5000 })
  if (!elHandle) {
    throw new Error(`Unable to get elementHandle for cutout: ${outPath}`)
  }
  await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
    color: { r: 0, g: 0, b: 0, a: 0 }
  })

  await page.evaluate((target) => {
    document.documentElement.dataset.capHtmlBg = document.documentElement.style.background || ''
    document.body.dataset.capBodyBg = document.body.style.background || ''
    document.documentElement.style.setProperty('background', 'transparent', 'important')
    document.body.style.setProperty('background', 'transparent', 'important')

    const styleTag = document.createElement('style')
    styleTag.id = '__capture_transparent_style__'
    styleTag.textContent = `
      dialog::backdrop { background: transparent !important; backdrop-filter: none !important; }
      [data-capture-hide-backdrop="true"] { background: transparent !important; backdrop-filter: none !important; }
    `
    document.head.appendChild(styleTag)

    let cur = target.parentElement
    while (cur && cur !== document.body) {
      cur.dataset.capBg = cur.style.backgroundColor || ''
      cur.dataset.capBgImg = cur.style.backgroundImage || ''
      cur.dataset.capBackdrop = cur.style.backdropFilter || ''
      cur.style.setProperty('background-color', 'transparent', 'important')
      cur.style.setProperty('background-image', 'none', 'important')
      cur.style.setProperty('backdrop-filter', 'none', 'important')
      cur = cur.parentElement
    }
  }, elHandle)

  await page.waitForTimeout(140)
  await captureCdpPng(cdp, outPath, {
    x: Math.max(0, box.x),
    y: Math.max(0, box.y),
    width: Math.min(TARGET_WIDTH - Math.max(0, box.x), box.width),
    height: Math.min(TARGET_HEIGHT - Math.max(0, box.y), box.height)
  })

  await cdp.send('Emulation.setDefaultBackgroundColorOverride')
  await page.evaluate((target) => {
    document.getElementById('__capture_transparent_style__')?.remove()
    document.documentElement.style.background = document.documentElement.dataset.capHtmlBg || ''
    document.body.style.background = document.body.dataset.capBodyBg || ''
    delete document.documentElement.dataset.capHtmlBg
    delete document.body.dataset.capBodyBg

    let cur = target.parentElement
    while (cur && cur !== document.body) {
      if ('capBg' in cur.dataset) {
        cur.style.backgroundColor = cur.dataset.capBg || ''
        cur.style.backgroundImage = cur.dataset.capBgImg || ''
        cur.style.backdropFilter = cur.dataset.capBackdrop || ''
        delete cur.dataset.capBg
        delete cur.dataset.capBgImg
        delete cur.dataset.capBackdrop
      }
      cur = cur.parentElement
    }
  }, elHandle)

  const css = {
    x: Math.round(box.x),
    y: Math.round(box.y),
    w: Math.round(box.width),
    h: Math.round(box.height)
  }
  const px = {
    x: Math.round(box.x * SCALE_FACTOR),
    y: Math.round(box.y * SCALE_FACTOR),
    w: Math.round(box.width * SCALE_FACTOR),
    h: Math.round(box.height * SCALE_FACTOR)
  }
  return { css, px, scale: SCALE_FACTOR }
}

/**
 * 在当前阅读正文里寻找适合点查的高阶英文词精确坐标（优先长度 9-14 学术词）
 */
async function findLookupWordCoords(page) {
  return page.evaluate(() => {
    const spans = Array.from(document.querySelectorAll('span[lang="en"].selectable'))
    const stop = new Set([
      'however', 'through', 'because', 'between', 'without', 'another', 'already', 'against',
      'nothing', 'someone', 'biggest', 'working', 'believe', 'believed', 'claimed', 'everyone',
      'anything', 'something', 'themselves', 'therefore', 'although', 'different', 'important'
    ])
    const candidates = []
    for (const sp of spans) {
      const spRect = sp.getBoundingClientRect()
      if (spRect.width < 220 || spRect.top < 175 || spRect.top > 560) continue
      const walker = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT)
      let node
      while ((node = walker.nextNode())) {
        const text = node.textContent || ''
        const re = /\b([A-Za-z]{8,15})\b/g
        let m
        while ((m = re.exec(text)) !== null) {
          const w = m[1].toLowerCase()
          if (stop.has(w)) continue
          // 跳过专有名词首字母大写（句首除外也尽量选全小写学术词）
          if (m[1][0] !== m[1][0].toLowerCase()) continue
          const range = document.createRange()
          range.setStart(node, m.index)
          range.setEnd(node, m.index + m[1].length)
          const r = range.getBoundingClientRect()
          if (r.width > 42 && r.top > 195 && r.bottom < 540 && r.left > 240 && r.right < 920) {
            candidates.push({ word: m[1], len: m[1].length, x: r.left + r.width / 2, y: r.top + r.height / 2 })
          }
        }
      }
    }
    candidates.sort((a, b) => b.len - a.len)
    return candidates[0] || null
  })
}

/**
 * 在阅读正文里找出 4 段互不重叠、位于单行内的英文短语坐标，用于真实鼠标拖拽创建 4 色文本高亮批注
 */
async function findFourPhraseRanges(page) {
  return page.evaluate(() => {
    const spans = Array.from(document.querySelectorAll('span[lang="en"].selectable'))
    const results = []
    for (const sp of spans) {
      if (results.length >= 4) break
      const spRect = sp.getBoundingClientRect()
      if (spRect.width < 260 || spRect.top < 170 || spRect.bottom > 860) continue
      const walker = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT)
      let foundInSpan = false
      let node
      while (!foundInSpan && (node = walker.nextNode())) {
        const text = node.textContent || ''
        // 找连续 3-5 个英文词
        const re = /\b[A-Za-z]{4,}(?:\s+[A-Za-z]{2,}){2,4}\b/g
        let m
        while ((m = re.exec(text)) !== null) {
          if (m.index < 12) continue
          const range = document.createRange()
          range.setStart(node, m.index)
          range.setEnd(node, m.index + m[0].length)
          const rects = Array.from(range.getClientRects())
          // 必须落在同一视觉行，确保拖拽选区干净稳定
          if (rects.length === 1) {
            const r = rects[0]
            if (r.width >= 120 && r.width <= 320 && r.top > 185 && r.bottom < 820 && r.left > 220 && r.right < 1020) {
              results.push({
                phrase: m[0],
                startX: r.left + 2,
                endX: r.right - 2,
                y: r.top + r.height / 2
              })
              foundInSpan = true
              break
            }
          }
        }
      }
    }
    return results
  })
}

async function seedRichStatsDatabase(dbPath) {
  const payload = {
    dbPath,
    wtSetKey: SAMPLE_WRITING_SET_KEY,
    wtEssay: SAMPLE_WRITING_ESSAY,
    wtFeedback: SAMPLE_WRITING_FEEDBACK
  }
  const payloadPath = join(TMP_USER_DATA_STATS, 'seed_payload.json')
  writeFileSync(payloadPath, JSON.stringify(payload, null, 2), 'utf8')

  const pyScript = `
import sqlite3, json
from datetime import datetime, timedelta, timezone

with open(r"${payloadPath.replace(/\\/g, '\\\\')}", "r", encoding="utf-8") as f:
    cfg = json.load(f)

conn = sqlite3.connect(cfg["dbPath"])
cur = conn.cursor()

now = datetime.now(timezone.utc)
def iso(days_ago, hour=14, minute=20):
    d = (now - timedelta(days=days_ago)).replace(hour=hour, minute=minute, second=0, microsecond=0)
    return d.strftime("%Y-%m-%dT%H:%M:%S.000Z")

papers = cur.execute("SELECT id, level, year, month, set_no, title FROM papers WHERE level='CET6' ORDER BY year DESC, month DESC, set_no ASC LIMIT 6").fetchall()
reading_papers = cur.execute("SELECT id, level, year, month, set_no, title FROM reading_papers WHERE level='CET6' ORDER BY year DESC, month DESC, set_no ASC LIMIT 6").fetchall()

# 1. 听力 5 次提交记录：刻意让 Section C 正确率约 68%，以便首页与今日计划触发「薄弱突破：Section C」
listening_scores = [168.0, 181.5, 192.0, 201.5, 214.0]
for i, p in enumerate(papers[:5]):
    pid = p[0]
    days_ago = 12 - i * 2
    started = iso(days_ago, 10, 15)
    finished = iso(days_ago, 10, 41)
    qs = cur.execute("SELECT id, section, answer_label, q_no FROM questions WHERE paper_id = ? ORDER BY q_no", (pid,)).fetchall()
    # 针对 A/B 高正确率，C 偏弱（约 60-70%）
    correct_flags = []
    for qi, (qid, sec, ans, qno) in enumerate(qs):
        if sec == 'A':
            is_ok = 1 if (qi % 7 != 6 or i >= 3) else 0
        elif sec == 'B':
            is_ok = 1 if (qi % 6 != 5 or i >= 4) else 0
        else:
            is_ok = 1 if (qi % 3 != 2) else 0
        correct_flags.append((qid, sec, ans, qno, is_ok))
    correct_cnt = sum(x[4] for x in correct_flags)
    cur.execute(
        "INSERT INTO attempts (paper_id, mode, status, started_at, finished_at, duration_ms, total_count, correct_count, scaled_score) VALUES (?, ?, 'submitted', ?, ?, ?, ?, ?, ?)",
        (pid, 'mock' if i % 2 == 0 else 'practice', started, finished, 26 * 60 * 1000, len(qs), correct_cnt, listening_scores[i])
    )
    aid = cur.lastrowid
    for qid, sec, ans, qno, is_ok in correct_flags:
        sel = ans if is_ok else ('B' if ans != 'B' else 'A')
        cur.execute(
            "INSERT INTO attempt_answers (attempt_id, question_id, selected_label, is_correct, time_spent_ms, flagged) VALUES (?, ?, ?, ?, ?, 0)",
            (aid, qid, sel, is_ok, 45000)
        )
        if not is_ok and i >= 2:
            cur.execute(
                "INSERT OR IGNORE INTO wrong_book (question_id, wrong_count, last_wrong_at, mastered, tags, updated_at) VALUES (?, 1, ?, 0, ?, ?)",
                (qid, finished, json.dumps(["同义替换", "讲座逻辑"] if sec == 'C' else ["连读弱读", "细节定位"], ensure_ascii=False), finished)
            )

# 2. 阅读 4 次作答记录
reading_scores = [174.5, 189.0, 203.5, 217.0]
reading_corrects = [20, 22, 24, 26]
for i, rp in enumerate(reading_papers[:4]):
    rpid = rp[0]
    days_ago = 10 - i * 2
    started = iso(days_ago, 15, 10)
    finished = iso(days_ago, 15, 48)
    cur.execute(
        "INSERT INTO reading_attempts (paper_id, scope, mode, duration_ms, total_count, correct_count, scaled_score, started_at, finished_at) VALUES (?, 'full', 'practice', ?, 30, ?, ?, ?, ?)",
        (rpid, 38 * 60 * 1000, reading_corrects[i], reading_scores[i], started, finished)
    )
    raid = cur.lastrowid
    rqs = cur.execute("SELECT id, answer_label FROM reading_questions WHERE paper_id = ? ORDER BY q_no", (rpid,)).fetchall()
    for qi, (rqid, rans) in enumerate(rqs):
        is_ok = 1 if qi < reading_corrects[i] else 0
        sel = rans if is_ok else ('C' if rans != 'C' else 'D')
        cur.execute(
            "INSERT INTO reading_attempt_answers (attempt_id, question_id, selected_label, is_correct) VALUES (?, ?, ?, ?)",
            (raid, rqid, sel, is_ok)
        )

# 3. 写译 4 套记录（第 1 套精确匹配 2026-12-1 并带结构化 AI 批改 Markdown）
wt_sets = [cfg["wtSetKey"], "2025-12-1", "2025-06-1", "2024-12-1"]
w_scores = [88.5, 84.0, 79.5, 75.0]
t_scores = [86.0, 82.0, 77.5, 72.5]
for i, sk in enumerate(wt_sets):
    dt = iso(i * 3 + 1, 19, 15)
    w_content = cfg["wtEssay"] if i == 0 else "With rapid technological advancement, modern higher education emphasizes critical inquiry, interdisciplinary collaboration, and lifelong learning across evolving global challenges."
    w_fb = cfg["wtFeedback"] if i == 0 else "【估算分：%.1f / 106.5】\\n\\n### 1. 【硬性指标核验】\\n- 结构清晰，论证连贯，词汇搭配自然。" % w_scores[i]
    w_wc = len(w_content.split())
    cur.execute(
        "INSERT INTO writing_translation_submissions (set_key, task_type, content, word_count, duration_ms, ai_feedback, ai_score, ai_model, created_at, updated_at) VALUES (?, 'writing', ?, ?, ?, ?, ?, 'deepseek-chat', ?, ?)",
        (sk, w_content, w_wc, 24 * 60 * 1000, w_fb, w_scores[i], dt, dt)
    )
    t_fb = "【估算分：%.1f / 106.5】\\n\\n### 1. 【整体评分诊断】\\n- 句式形合流畅，专有名词表达规范。" % t_scores[i]
    cur.execute(
        "INSERT INTO writing_translation_submissions (set_key, task_type, content, word_count, duration_ms, ai_feedback, ai_score, ai_model, created_at, updated_at) VALUES (?, 'translation', 'In recent years, green innovation and digital infrastructure have reshaped urban life across China, fostering sustainable growth and cultural vitality.', 21, ?, ?, ?, 'deepseek-chat', ?, ?)",
        (sk, 21 * 60 * 1000, t_fb, t_scores[i], dt, dt)
    )

# 4. 3 条全真模考记录（492.0 -> 537.5 -> 587.0）
mock_totals = [
    ("mock-demo-1", 11, "2025.06 CET-6 第 1 套", 168.0, 174.0, 76.0, 74.0, 492.0),
    ("mock-demo-2", 6,  "2025.12 CET-6 第 1 套", 184.0, 191.0, 82.5, 80.0, 537.5),
    ("mock-demo-3", 2,  "2026.06 CET-6 第 1 套", 204.0, 208.5, 88.5, 86.0, 587.0)
]
for idx, (mid, d_ago, mtitle, ls, rs, ws, ts, tot) in enumerate(mock_totals):
    st = iso(d_ago, 9, 0)
    ft = iso(d_ago, 11, 2)
    cur.execute(
        """INSERT INTO mock_exam_sessions
        (id, level, mode, source_type, title, status, current_stage, listening_paper_id, reading_paper_id, wt_set_key, listening_score, reading_score, writing_score, translation_score, total_score, started_at, finished_at, total_duration_ms)
        VALUES (?, 'CET6', 'strict', 'official', ?, 'submitted', 'finished', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (mid, mtitle, papers[idx][0], reading_papers[idx][0], wt_sets[idx], ls, rs, ws, ts, tot, st, ft, 122 * 60 * 1000)
    )

# 5. 考纲词书 SRS 进度（饱满度：含已熟练、熟悉、学习中与 14 个今日到期复习词）
mastered_words = [
    "sustainable","resilient","innovative","paradigm","collaborate","accelerate","coherent","empirical",
    "comprehensive","fundamental","inevitable","substantial","perspective","implement","incentive","consensus",
    "contemporary","hypothesis","mechanism","significant","transition","versatile","integrate","prominent",
    "advocate","allocate","cultivate","elaborate","fluctuate","generate","illustrate","manifest",
    "optimize","perceive","reinforce","speculate","transform","underlying","validate","yield"
]
familiar_words = [
    "ubiquitous","unprecedented","mitigate","ambiguous","catalyst","deteriorate","equilibrium","feasible",
    "hierarchy","indigenous","legitimate","magnitude","nuance","obsolete","pragmatic","reciprocal",
    "scrutiny","tangible","unanimous","viable","aesthetic","benchmark","cognitive","discourse"
]
due_words = [
    "alleviate","articulate","bolster","compelling","consolidate","disseminate","eloquent","foster",
    "implication","intrinsic","meticulous","prevail","reconcile","resonate"
]
for w in mastered_words:
    cur.execute(
        "INSERT OR IGNORE INTO wordbook_progress (book_id, word, status, srs_ease, srs_interval_days, srs_reps, srs_due_at, last_reviewed_at) VALUES ('cet6_core', ?, 'mastered', 2.6, 21, 5, ?, ?)",
        (w, iso(-14, 12), iso(2, 20))
    )
for w in familiar_words:
    cur.execute(
        "INSERT OR IGNORE INTO wordbook_progress (book_id, word, status, srs_ease, srs_interval_days, srs_reps, srs_due_at, last_reviewed_at) VALUES ('cet6_core', ?, 'familiar', 2.5, 7, 3, ?, ?)",
        (w, iso(-4, 12), iso(1, 20))
    )
for w in due_words:
    cur.execute(
        "INSERT OR IGNORE INTO wordbook_progress (book_id, word, status, srs_ease, srs_interval_days, srs_reps, srs_due_at, last_reviewed_at) VALUES ('cet6_core', ?, 'learning', 2.3, 1, 1, ?, ?)",
        (w, iso(1, 8), iso(2, 18))
    )

# 同时在个人生词本 vocab 写入 6 个典型到期核心词，让首页与词汇中心都有真实生词复习数
personal_vocab = [
    ("resilient", "/rɪˈzɪliənt/", "adj. 有韧性的；能迅速恢复的"),
    ("nuance", "/ˈnjuːɑːns/", "n. 细微差别；微妙之处"),
    ("mitigate", "/ˈmɪtɪɡeɪt/", "v. 缓和；减轻"),
    ("articulate", "/ɑːrˈtɪkjuleɪt/", "v. 清晰表达；adj. 善于表达的"),
    ("disseminate", "/dɪˈsemɪneɪt/", "v. 传播；散布"),
    ("paradigm", "/ˈpærədaɪm/", "n. 范式；典范")
]
for w, ph, df in personal_vocab:
    cur.execute(
        "INSERT OR IGNORE INTO vocab (word, phonetic, definition, srs_ease, srs_interval_days, srs_reps, srs_due_at, created_at) VALUES (?, ?, ?, 2.5, 1, 1, ?, ?)",
        (w, ph, df, iso(1, 9), iso(4, 16))
    )

# 6. 连续 14 天学习时长活动日志（用 UTC 04:00 = 北京时间 12:00 避开跨天，使今日专注精准亮起 32/45m）
for d_ago in range(0, 14):
    mins = 32 if d_ago == 0 else (26 + (d_ago % 5) * 6)
    cur.execute(
        "INSERT INTO activity_log (kind, paper_id, started_at, duration_ms) VALUES ('listening', ?, ?, ?)",
        (papers[0][0], iso(d_ago, 3, 30), int(mins * 0.56) * 60 * 1000)
    )
    cur.execute(
        "INSERT INTO activity_log (kind, paper_id, started_at, duration_ms) VALUES ('vocab', NULL, ?, ?)",
        (iso(d_ago, 5, 10), (mins - int(mins * 0.56)) * 60 * 1000)
    )

conn.commit()
conn.close()
print("Seeded rich v0.5.0 stats database successfully.")
`
  const pyPath = join(TMP_USER_DATA_STATS, 'seed_stats_v050.py')
  writeFileSync(pyPath, pyScript, 'utf8')
  execFileSync('python', [pyPath], { stdio: 'inherit' })
}

async function safeCloseApp(electronApp) {
  if (!electronApp) return
  const proc = electronApp.process()
  await Promise.race([
    electronApp.close().catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 4000))
  ])
  if (proc && !proc.killed) {
    try {
      proc.kill('SIGKILL')
    } catch {
      // ignore
    }
  }
}

function recordTexture(layout, name, filePath, extra = {}) {
  const dims = readPngDimensions(filePath)
  layout.textures[name] = dims
  if (extra.pageHeight !== undefined) {
    layout.pageHeights[name] = extra.pageHeight
  }
  return dims
}

async function main() {
  mkdirSync(TEXTURES_DIR, { recursive: true })
  if (existsSync(TMP_USER_DATA)) {
    rmSync(TMP_USER_DATA, { recursive: true, force: true })
  }
  mkdirSync(TMP_USER_DATA, { recursive: true })

  if (existsSync(SEED_DB_PATH)) {
    copyFileSync(SEED_DB_PATH, join(TMP_USER_DATA, 'cet6.db'))
  }

  const layout = (PATCH_MODE || ONLY_READING_ANNOTATED) && existsSync(LAYOUT_PATH)
    ? {
        ...JSON.parse(readFileSync(LAYOUT_PATH, 'utf8')),
        capturedAt: new Date().toISOString(),
        appVersion: '0.5.0'
      }
    : {
        capturedAt: new Date().toISOString(),
        appVersion: '0.5.0',
        logicalViewport: { width: TARGET_WIDTH, height: TARGET_HEIGHT },
        scaleFactor: SCALE_FACTOR,
        pageHeights: {},
        textures: {},
        elements: {}
      }

  // =========================================================================
  // 单项极速修瑕模式：仅重采干净无弹窗的 reading-annotated.png（4 色文本高亮）
  // =========================================================================
  if (ONLY_READING_ANNOTATED) {
    const { electronApp, page } = await launchApp(TMP_USER_DATA)
    try {
      const cdp = await setupWindowAndLightTheme(electronApp, page)
      await page.waitForSelector('.paper-card', { timeout: 25000 })
      await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /阅读理解/ }).click()
      await page.waitForSelector('button:has-text("整卷精练")', { timeout: 20000 })
      await waitSettle(page, 500)
      const cet6ReadingCard = page.locator('article').filter({ hasText: 'CET-6' }).first()
      if (await cet6ReadingCard.count()) {
        await cet6ReadingCard.locator('button:has-text("整卷精练")').first().click()
      } else {
        await page.locator('button:has-text("整卷精练")').first().click()
      }
      await page.waitForSelector('button:has-text("返回")', { timeout: 15000 })
      const c1Tab = page.locator('[role="tab"]:has-text("Section C1"), button:has-text("Section C1")').first()
      await c1Tab.waitFor({ state: 'visible', timeout: 10000 })
      await c1Tab.click()
      await waitSettle(page, 1000)

      const phrases = await findFourPhraseRanges(page)
      console.log('[capture] ONLY_READING_ANNOTATED phrases:', phrases.length)
      for (let i = 0; i < Math.min(4, phrases.length); i++) {
        const p = phrases[i]
        await page.mouse.move(p.startX, p.y)
        await page.mouse.down()
        await page.mouse.move(p.endX, p.y, { steps: 14 })
        await page.mouse.up()
        const toolbar = page.locator('[aria-label="划词与批注工具栏"]').first()
        const visible = await toolbar.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)
        if (visible) {
          const colorBtns = toolbar.locator('[aria-label="选择高亮颜色"] button')
          const cnt = await colorBtns.count()
          if (cnt > 0) {
            await colorBtns.nth(i % cnt).click()
            await waitSettle(page, 350)
          }
        }
        // 每标完一色立即按 Escape 清除可能残留的查词浮卡
        await page.keyboard.press('Escape')
        await page.waitForTimeout(150)
      }
      await page.evaluate(() => window.getSelection()?.removeAllRanges())
      // 多次 Escape 并点击右侧非正文空白标题区，彻底确保零查词浮卡残留
      await page.keyboard.press('Escape')
      await page.waitForTimeout(200)
      await page.keyboard.press('Escape')
      await page.mouse.click(1400, 120)
      await waitSettle(page, 500)
      // 断言无任何浮卡 dialog 打开
      const leftoverDialogs = await page.locator('[role="dialog"], dialog[open]').count()
      console.log('[capture] Leftover dialogs before capture:', leftoverDialogs)
      if (leftoverDialogs > 0) {
        await page.keyboard.press('Escape')
        await page.mouse.click(500, 100)
        await waitSettle(page, 400)
      }
      const readingAnnotatedPath = join(TEXTURES_DIR, 'reading-annotated.png')
      await captureCdpPng(cdp, readingAnnotatedPath)
      recordTexture(layout, 'reading-annotated.png', readingAnnotatedPath, { pageHeight: await getPageHeight(page) })
      console.log('[capture] Re-captured clean reading-annotated.png', layout.textures['reading-annotated.png'])
    } finally {
      await safeCloseApp(electronApp)
    }
    writeFileSync(LAYOUT_PATH, JSON.stringify(layout, null, 2) + '\n', 'utf8')
    console.log('[capture] Updated layout.json:', LAYOUT_PATH)
    return
  }

  // =========================================================================
  // Phase 1: 精听暗场 (+v0.5.0 跟读条) / 听力专项 / 双栏阅读 (+查词 +四色批注) / 写译 (+扫码) / 模考
  // =========================================================================
  let { electronApp, page } = await launchApp(TMP_USER_DATA)
  let cdp
  try {
    cdp = await setupWindowAndLightTheme(electronApp, page)
    await page.waitForSelector('.paper-card', { timeout: 25000 })
    await waitSettle(page, 900)

    if (!PATCH_MODE) {

    // 1. player-studio.png (Studio 暗场精听播放器 + 双语原文 + v0.5.0 逐句跟读 ShadowingBar)
    console.log('[capture] Capturing player-studio.png...')
    const cet6PaperCard = page.locator('.paper-card').filter({ hasText: 'CET-6' }).first()
    const targetPaperCard = (await cet6PaperCard.count()) ? cet6PaperCard : page.locator('.paper-card').first()
    await targetPaperCard.getByRole('button', { name: '自主练习' }).click()
    await page.waitForSelector('[data-surface="studio"]', { timeout: 15000 })
    await page.waitForFunction(() => {
      const h1 = document.querySelector('h1')
      const hasTitle = h1 && !h1.textContent?.includes('加载中')
      const bodyText = document.body.innerText || ''
      const waveLoading = bodyText.includes('正在解析音频波形')
      const hasSkeleton = document.querySelector('[aria-busy="true"]') !== null
      const hasEnglishTranscript = /[A-Za-z]{4,}\s+[A-Za-z]{3,}/.test(bodyText)
      return Boolean(hasTitle && !waveLoading && !hasSkeleton && hasEnglishTranscript)
    }, { timeout: 30000 })

    // 切到「二刷解析」解锁全部双语原文 + Q01 证据句徽章，同时右侧展示清晰题目解析卡
    const analysisTabBtn = page.getByRole('radio', { name: '二刷解析' }).or(page.locator('button:has-text("二刷解析")')).first()
    if (await analysisTabBtn.count()) {
      await analysisTabBtn.click().catch(() => {})
      await waitSettle(page, 700)
    }

    // 选中第 2 句对话/正文句使其高亮，并展开 v0.5.0 新增的逐句「跟读」ShadowingBar（不触发麦克风）
    const transcriptRows = page.locator('[data-surface="studio"] [data-line-id]')
    const rowCount = await transcriptRows.count()
    const targetRowIdx = rowCount > 3 ? 2 : 0
    const targetRow = transcriptRows.nth(targetRowIdx)
    if (rowCount > 0) {
      await targetRow.scrollIntoViewIfNeeded()
      await targetRow.click().catch(() => {})
      await waitSettle(page, 450)
      await targetRow.hover()
      await page.waitForTimeout(200)
      const shadowBtn = targetRow.locator('button[aria-label="单句跟读"]').first()
      if (await shadowBtn.count()) {
        await shadowBtn.click({ force: true })
        await page.locator('[aria-label="单句跟读对比"]').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
      }
    }
    await waitSettle(page, 1100)
    const studioPath = join(TEXTURES_DIR, 'player-studio.png')
    await captureCdpPng(cdp, studioPath)
    recordTexture(layout, 'player-studio.png', studioPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 1. player-studio.png', layout.textures['player-studio.png'])

    await page.getByRole('button', { name: '返回' }).first().click()
    await page.waitForSelector('nav[aria-label="主导航"]', { timeout: 15000 })
    await waitSettle(page, 700)

    // 2. section-drill-studio.png (听力专项训练 Studio 工作台 - Section C 讲座速记板与波形)
    console.log('[capture] Capturing section-drill-studio.png...')
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /听力专项/ }).click()
    await page.waitForSelector('button:has-text("快练 1 篇")', { timeout: 20000 })
    await waitSettle(page, 700)
    const quickDrillBtns = page.locator('button:has-text("快练 1 篇")')
    const drillBtnCount = await quickDrillBtns.count()
    await quickDrillBtns.nth(drillBtnCount >= 3 ? 2 : 0).click()
    await page.waitForSelector('[data-surface="studio"]', { timeout: 20000 })
    await page.waitForFunction(() => {
      const bodyText = document.body.innerText || ''
      const waveLoading = bodyText.includes('正在解析音频波形') || bodyText.includes('正在装载')
      const hasSkeleton = document.querySelector('[aria-busy="true"]') !== null
      return Boolean(!waveLoading && !hasSkeleton)
    }, { timeout: 30000 })
    // 消除预读审题横幅并切到双语字幕，同时记录 2 条讲座速记使右侧速记板饱满生动
    const skipPreRead = page.locator('button:has-text("跳过并开播"), button:has-text("跳过预读"), button:has-text("立即开始")').first()
    if (await skipPreRead.isVisible().catch(() => false)) {
      await skipPreRead.click().catch(() => {})
      await page.waitForTimeout(350)
      // 暂停自动开播，保持画面静态定格
      await page.keyboard.press('Space').catch(() => {})
      await page.waitForTimeout(250)
    }
    const bilingualBtn = page.locator('[data-surface="studio"] button:has-text("双语")').first()
    if (await bilingualBtn.isVisible().catch(() => false)) {
      await bilingualBtn.click().catch(() => {})
      await page.waitForTimeout(300)
    }
    // 点击第一句学术原文，同步波形时间戳到非 0 位置并高亮该句
    const drillRow = page.locator('[data-surface="studio"] [data-line-id]').nth(1)
    if (await drillRow.count()) {
      await drillRow.click().catch(() => {})
      await page.waitForTimeout(250)
    }
    // 动态读取当前抽到的讲座原文，提炼 2 条 100% 贴合本篇内容的学术速记并盖上时间戳
    const noteInput = page.locator('input[placeholder*="输入关键词"]').first()
    if (await noteInput.isVisible().catch(() => false)) {
      const lectureNotes = await page.evaluate(() => {
        const lines = Array.from(document.querySelectorAll('[data-surface="studio"] [data-line-id] p[lang="en"]'))
          .map((el) => (el.textContent || '').trim())
          .filter((t) => t.length > 25)
        const shorten = (s) => {
          const clean = s
            .replace(/^Q\d{1,2}\s*/i, '')
            .replace(/^[A-Za-z\s]{1,12}:\s*/, '')
            .replace(/\s+/g, ' ')
            .trim()
          const words = clean.split(' ')
          let out = ''
          for (const w of words) {
            const next = out ? `${out} ${w}` : w
            if (next.length > 40) break
            out = next
          }
          return (out || words.slice(0, 5).join(' ')).replace(/[,;:\-]+$/, '')
        }
        const n1 = lines[0] ? `↑ ${shorten(lines[0])}` : '↑ Key argument & framing'
        const n2 = lines[1] ? `★ ${shorten(lines[1])}` : '★ Evidence & contrast point'
        return [n1, n2]
      })
      for (const noteText of lectureNotes) {
        await noteInput.fill(noteText)
        await noteInput.press('Enter')
        await page.waitForTimeout(220)
      }
      await noteInput.blur()
    }
    await waitSettle(page, 1200)
    const sectionDrillPath = join(TEXTURES_DIR, 'section-drill-studio.png')
    await captureCdpPng(cdp, sectionDrillPath)
    recordTexture(layout, 'section-drill-studio.png', sectionDrillPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 2. section-drill-studio.png', layout.textures['section-drill-studio.png'])

    await page.getByRole('button', { name: /返回|退出/ }).first().click()
    const confirmExitBtn = page.locator('dialog[open] button:has-text("退出")').first()
    if (await confirmExitBtn.isVisible().catch(() => false)) {
      await confirmExitBtn.click()
    }
    await page.waitForSelector('nav[aria-label="主导航"]', { timeout: 15000 })
    await waitSettle(page, 700)

    // 3. reading-split.png (暖纸双栏阅读理解 Section C1 仔细阅读 + 真实离线划词查词浮卡)
    console.log('[capture] Capturing reading-split.png...')
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /阅读理解/ }).click()
    await page.waitForSelector('button:has-text("整卷精练")', { timeout: 20000 })
    await waitSettle(page, 600)
    const cet6ReadingCard = page.locator('article').filter({ hasText: 'CET-6' }).first()
    if (await cet6ReadingCard.count()) {
      await cet6ReadingCard.locator('button:has-text("整卷精练")').first().click()
    } else {
      await page.locator('button:has-text("整卷精练")').first().click()
    }
    await page.waitForSelector('button:has-text("返回")', { timeout: 15000 })
    const c1Tab = page.locator('[role="tab"]:has-text("Section C1"), button:has-text("Section C1")').first()
    await c1Tab.waitFor({ state: 'visible', timeout: 10000 })
    await c1Tab.click()
    await waitSettle(page, 1100)

    const lookupTarget = await findLookupWordCoords(page)
    console.log('[capture] Lookup word target:', lookupTarget)
    if (lookupTarget) {
      await page.mouse.click(lookupTarget.x, lookupTarget.y)
      await waitSettle(page, 950)
    }
    const readingPath = join(TEXTURES_DIR, 'reading-split.png')
    await captureCdpPng(cdp, readingPath)
    recordTexture(layout, 'reading-split.png', readingPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 3. reading-split.png', layout.textures['reading-split.png'])

    // 关闭查词浮卡
    await page.keyboard.press('Escape')
    await waitSettle(page, 400)

    // 4. reading-annotated.png (暖纸阅读理解 Section C1 干净 4 色文本高亮批注 + 真实选答交互)
    console.log('[capture] Capturing reading-annotated.png...')
    const phrases = await findFourPhraseRanges(page)
    console.log('[capture] Found phrase ranges for 4-color highlights:', phrases.length)
    for (let i = 0; i < Math.min(4, phrases.length); i++) {
      const p = phrases[i]
      await page.mouse.move(p.startX, p.y)
      await page.mouse.down()
      await page.mouse.move(p.endX, p.y, { steps: 14 })
      await page.mouse.up()
      const toolbar = page.locator('[aria-label="划词与批注工具栏"]').first()
      const visible = await toolbar.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)
      if (visible) {
        const colorBtns = toolbar.locator('[aria-label="选择高亮颜色"] button')
        const cnt = await colorBtns.count()
        if (cnt > 0) {
          await colorBtns.nth(i % cnt).click()
          await waitSettle(page, 350)
        }
      }
    }
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    // 清除任何意外触发的查词浮卡或批注工具栏，确保 4 色高亮画面纯净无遮挡
    await page.keyboard.press('Escape')
    await page.waitForTimeout(180)
    await page.keyboard.press('Escape')
    await page.mouse.click(1400, 120)
    await waitSettle(page, 500)
    const readingAnnotatedPath = join(TEXTURES_DIR, 'reading-annotated.png')
    await captureCdpPng(cdp, readingAnnotatedPath)
    recordTexture(layout, 'reading-annotated.png', readingAnnotatedPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 4. reading-annotated.png', layout.textures['reading-annotated.png'])

    await page.keyboard.press('Escape')
    await waitSettle(page, 300)
    await page.getByRole('button', { name: /返回/ }).first().click()
    const leaveReadingBtn = page.locator('dialog[open] button:has-text("离开"), dialog[open] button:has-text("放弃"), dialog[open] button:has-text("退出")').first()
    if (await leaveReadingBtn.isVisible().catch(() => false)) {
      await leaveReadingBtn.click()
    }
    await waitSettle(page, 600)

    // 5. writing-studio.png & 6. writing-ocr.png & writing-qr-card.png
    console.log('[capture] Capturing writing-studio.png & writing-ocr.png...')
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /写作翻译/ }).click()
    await page.waitForSelector('button:has-text("写作练习")', { timeout: 20000 })
    await waitSettle(page, 600)
    // 精准锁定 2026年12月 CET-6 第1套 (2026-12-1)
    const targetWtCard = page.locator('article').filter({ hasText: 'CET-6' }).filter({ hasText: '2026.12' }).first()
    await targetWtCard.waitFor({ state: 'visible', timeout: 10000 })
    await targetWtCard.locator('button:has-text("写作练习")').first().click()
    await page.waitForSelector('textarea[aria-label="作文作答输入框"]', { timeout: 15000 })
    const wtArea = page.locator('textarea[aria-label="作文作答输入框"]').first()
    await wtArea.fill(SAMPLE_WRITING_ESSAY)
    await wtArea.evaluate((el) => { el.scrollTop = 0 })
    // 右栏切换到「范文与拆解」并展开官方高分范文与精析
    const refTabBtn = page.locator('button:has-text("范文与拆解"), [role="radio"]:has-text("范文与拆解")').first()
    if (await refTabBtn.count()) {
      await refTabBtn.click().catch(() => {})
      await waitSettle(page, 400)
      const revealRefBtn = page.locator('button:has-text("展开高分范文与精析")').first()
      if (await revealRefBtn.isVisible().catch(() => false)) {
        await revealRefBtn.click()
      }
    }
    // 复位主容器和窗口滚动位置，确保顶部工作台导航栏完整入画
    await page.evaluate(() => {
      window.scrollTo(0, 0)
      document.querySelectorAll('main, [class*="overflow-y-auto"]').forEach((el) => {
        if (el.tagName !== 'TEXTAREA') el.scrollTop = 0
      })
    })
    await wtArea.evaluate((el) => { el.scrollTop = 0 })
    await waitSettle(page, 900)
    const wtStudioPath = join(TEXTURES_DIR, 'writing-studio.png')
    await captureCdpPng(cdp, wtStudioPath)
    recordTexture(layout, 'writing-studio.png', wtStudioPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 5. writing-studio.png', layout.textures['writing-studio.png'])

    // 打开手机局域网扫码拍答题纸弹窗
    const qrBtn = page.getByRole('button', { name: /拍照\/粘贴手写卷/ }).first()
    if (await qrBtn.count()) {
      await qrBtn.click()
      const startLanBtn = page.getByRole('button', { name: /生成扫码二维码|手机局域网扫码拍答题纸/ }).first()
      await startLanBtn.waitFor({ state: 'visible', timeout: 10000 })
      await startLanBtn.click()
      const qrSvg = page.locator('[aria-label="手机扫码拍摄答题纸二维码"]').first()
      await qrSvg.waitFor({ state: 'visible', timeout: 10000 })
      await waitSettle(page, 900)

      const wtOcrPath = join(TEXTURES_DIR, 'writing-ocr.png')
      await captureCdpPng(cdp, wtOcrPath)
      const wtDims = recordTexture(layout, 'writing-ocr.png', wtOcrPath, { pageHeight: await getPageHeight(page) })
      console.log('[capture] 6. writing-ocr.png', wtDims)

      const qrCardPath = join(TEXTURES_DIR, 'writing-qr-card.png')
      const qrDialog = page.locator('dialog[open], [role="dialog"]').filter({ has: qrSvg }).first()
      const qrTarget = (await qrDialog.count()) ? qrDialog : qrSvg.locator('xpath=ancestor::div[contains(@class,"rounded")]').first()
      const qrMetrics = await captureElementTransparent(cdp, page, qrTarget, qrCardPath)
      recordTexture(layout, 'writing-qr-card.png', qrCardPath)
      layout.elements['writing-qr-card'] = {
        ...qrMetrics,
        parentTexture: 'writing-ocr.png',
        parentSize: wtDims
      }
      console.log('[capture] 7. writing-qr-card.png', layout.textures['writing-qr-card.png'], qrMetrics.px)
      await page.keyboard.press('Escape')
      await waitSettle(page, 400)
    }

    // 返回写作套卷库（若有未保存确认弹窗则确认放弃）
    await page.getByRole('button', { name: /返回套卷库/ }).first().click()
    const discardBtn = page.locator('dialog[open] button:has-text("放弃并离开")').first()
    if (await discardBtn.isVisible().catch(() => false)) {
      await discardBtn.click()
    }
    await page.waitForSelector('nav[aria-label="主导航"]', { timeout: 15000 })
    await waitSettle(page, 600)
    }

    // 7. mock-exam-studio.png (710 分全真模考考场界面 - 官方墨黑暗场 + Part II 听力倒计时与 25 题)
    console.log('[capture] Capturing mock-exam-studio.png...')
    // 切换为官方内置暗场主题（editorial-ink）呈现沉浸暗场考场氛围
    await page.evaluate((storageKey) => {
      try {
        const raw = localStorage.getItem(storageKey)
        const parsed = raw ? JSON.parse(raw) : { state: {}, version: 0 }
        parsed.state = {
          ...(parsed.state || {}),
          onboardingCompleted: true,
          themeMode: 'dark',
          preferredDarkThemeId: 'editorial-ink'
        }
        localStorage.setItem(storageKey, JSON.stringify(parsed))
      } catch {
        // ignore
      }
    }, SETTINGS_KEY)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('nav[aria-label="主导航"]', { timeout: 25000 })
    cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: TARGET_WIDTH,
      height: TARGET_HEIGHT,
      deviceScaleFactor: SCALE_FACTOR,
      mobile: false
    })
    await waitSettle(page, 600)

    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /全真模考/ }).click({ timeout: 10000 })
    await page.waitForSelector('text=710 分全真整卷模考中心', { timeout: 20000 })
    await waitSettle(page, 700)
    const startMockBtn = page.locator('button:has-text("开始全真模考")').first()
    if (await startMockBtn.count()) {
      await startMockBtn.click({ timeout: 10000 })
      await page.locator('button:has-text("交写作并进入听力")').first().waitFor({ state: 'visible', timeout: 20000 })
      await waitSettle(page, 500)
      // 进入 Part II 听力考场，展示严格模式听音倒计时、防拖拽锁与 25 道听力题面
      await page.locator('button:has-text("交写作并进入听力")').first().click()
      const confirmToListening = page.locator('dialog[open] button:has-text("锁写作进听力")').first()
      await confirmToListening.waitFor({ state: 'visible', timeout: 8000 })
      await confirmToListening.click()
      await page.locator('text=Part II Listening Comprehension').first().waitFor({ state: 'visible', timeout: 15000 })
      await waitSettle(page, 1400)
      // 静音音频避免系统扬声器发声干扰，同时保持考场状态完整
      await page.evaluate(() => {
        document.querySelectorAll('audio').forEach((a) => { a.muted = true })
      })
      await waitSettle(page, 400)
    }
    const mockPath = join(TEXTURES_DIR, 'mock-exam-studio.png')
    await captureCdpPng(cdp, mockPath)
    recordTexture(layout, 'mock-exam-studio.png', mockPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 8. mock-exam-studio.png', layout.textures['mock-exam-studio.png'])
  } finally {
    await safeCloseApp(electronApp)
  }

  // =========================================================================
  // Phase 2: 注入干净虚构四科示范作答记录 -> 采首页总控台、今日计划、AI 批改、词书、四科雷达
  // =========================================================================
  await new Promise((resolve) => setTimeout(resolve, 1200))
  if (existsSync(TMP_USER_DATA_STATS)) {
    rmSync(TMP_USER_DATA_STATS, { recursive: true, force: true })
  }
  mkdirSync(TMP_USER_DATA_STATS, { recursive: true })
  copyFileSync(join(TMP_USER_DATA, 'cet6.db'), join(TMP_USER_DATA_STATS, 'cet6.db'))
  await seedRichStatsDatabase(join(TMP_USER_DATA_STATS, 'cet6.db'))

  const session2 = await launchApp(TMP_USER_DATA_STATS)
  electronApp = session2.electronApp
  page = session2.page
  try {
    const cdp2 = await setupWindowAndLightTheme(electronApp, page)

    // 8. library-editorial.png & library-hero-card.png (含今日学习总控台 + 考期倒计时 + 专注进度)
    console.log('[capture] Capturing library-editorial.png & library-hero-card.png...')
    await page.waitForSelector('.paper-card', { timeout: 25000 })
    await waitSettle(page, 1000)
    const libPath = join(TEXTURES_DIR, 'library-editorial.png')
    await captureCdpPng(cdp2, libPath)
    const libDims = recordTexture(layout, 'library-editorial.png', libPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 9. library-editorial.png', libDims)

    const heroCardPath = join(TEXTURES_DIR, 'library-hero-card.png')
    const heroCardMetrics = await captureElementTransparent(cdp2, page, page.locator('.paper-card').first(), heroCardPath)
    recordTexture(layout, 'library-hero-card.png', heroCardPath)
    layout.elements['library-hero-card'] = {
      ...heroCardMetrics,
      parentTexture: 'library-editorial.png',
      parentSize: libDims
    }
    console.log('[capture] 10. library-hero-card.png', layout.textures['library-hero-card.png'], heroCardMetrics.px)

    // 9. study-plan.png (v0.5.0 新功能：点击「今日计划」打开 StudyPlanDrawer)
    console.log('[capture] Capturing study-plan.png...')
    const planTrigger = page.locator('button:has-text("今日计划")').first()
    await planTrigger.waitFor({ state: 'visible', timeout: 10000 })
    await planTrigger.click()
    const planDialog = page.locator('dialog[open]').filter({ hasText: '今日备考学习计划' }).first()
    await planDialog.waitFor({ state: 'visible', timeout: 10000 })
    await waitSettle(page, 850)
    const planPath = join(TEXTURES_DIR, 'study-plan.png')
    await captureCdpPng(cdp2, planPath)
    const planDims = recordTexture(layout, 'study-plan.png', planPath)
    console.log('[capture] 11. study-plan.png', planDims)

    const planCardPath = join(TEXTURES_DIR, 'study-plan-card.png')
    const planMetrics = await captureElementTransparent(cdp2, page, planDialog, planCardPath)
    recordTexture(layout, 'study-plan-card.png', planCardPath)
    layout.elements['study-plan-card'] = {
      ...planMetrics,
      parentTexture: 'study-plan.png',
      parentSize: planDims
    }
    console.log('[capture] 12. study-plan-card.png', layout.textures['study-plan-card.png'], planMetrics.px)
    await page.keyboard.press('Escape')
    await waitSettle(page, 450)

    // 10. writing-feedback.png (写译工作台真实 AI 批改结果展示)
    console.log('[capture] Capturing writing-feedback.png...')
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /写作翻译/ }).click()
    await page.waitForSelector('button:has-text("写作练习")', { timeout: 20000 })
    await waitSettle(page, 600)
    const targetWtCard2 = page.locator('article').filter({ hasText: 'CET-6' }).filter({ hasText: '2026.12' }).first()
    await targetWtCard2.waitFor({ state: 'visible', timeout: 10000 })
    await targetWtCard2.locator('button:has-text("写作练习")').first().click()
    await page.waitForSelector('button:has-text("历史记录")', { timeout: 15000 })
    await waitSettle(page, 600)
    await page.locator('button:has-text("历史记录")').first().click()
    const historyItem = page.locator('button').filter({ hasText: '含 AI 批改' }).first()
    await historyItem.waitFor({ state: 'visible', timeout: 10000 })
    await historyItem.click()
    await page.locator('text=AI 估算分').first().waitFor({ state: 'visible', timeout: 10000 })
    // 收起历史记录列表并复位左侧与主容器滚动条，让双栏构图简洁纯净
    await page.locator('button:has-text("历史记录")').first().click()
    await page.evaluate(() => {
      window.scrollTo(0, 0)
      document.querySelectorAll('main, [class*="overflow-y-auto"]').forEach((el) => {
        if (el.tagName !== 'TEXTAREA') el.scrollTop = 0
      })
    })
    await page.locator('textarea[aria-label="作文作答输入框"]').first().evaluate((el) => { el.scrollTop = 0 }).catch(() => {})
    await waitSettle(page, 900)
    const wtFbPath = join(TEXTURES_DIR, 'writing-feedback.png')
    await captureCdpPng(cdp2, wtFbPath)
    recordTexture(layout, 'writing-feedback.png', wtFbPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 13. writing-feedback.png', layout.textures['writing-feedback.png'])

    await page.getByRole('button', { name: /返回套卷库/ }).first().click()
    await page.waitForSelector('nav[aria-label="主导航"]', { timeout: 15000 })
    await waitSettle(page, 500)

    // 11. vocab-wordbook.png (词汇中心与考纲词书 - 含饱满 SRS 进度)
    console.log('[capture] Capturing vocab-wordbook.png...')
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /词汇中心/ }).click()
    await page.waitForSelector('text=词汇与背诵中心', { timeout: 20000 })
    await page.waitForFunction(() => {
      const text = document.body.innerText || ''
      return !text.includes('正在加载四六级考纲词书') && !text.includes('正在读取生词本')
    }, { timeout: 20000 })
    await waitSettle(page, 1000)
    const vocabPath = join(TEXTURES_DIR, 'vocab-wordbook.png')
    await captureCdpPng(cdp2, vocabPath)
    recordTexture(layout, 'vocab-wordbook.png', vocabPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 14. vocab-wordbook.png', layout.textures['vocab-wordbook.png'])

    // 12. stats-radar.png & radar-cutout.png (学习统计 - ECharts 四科能力雷达 + 每日趋势)
    console.log('[capture] Capturing stats-radar.png & radar-cutout.png...')
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /学习统计/ }).click()
    await page.waitForSelector('text=四科能力雷达', { timeout: 20000 })
    await page.waitForFunction(() => document.querySelectorAll('canvas').length >= 3, { timeout: 15000 })
    await waitSettle(page, 2000)

    const statsPath = join(TEXTURES_DIR, 'stats-radar.png')
    await captureCdpPng(cdp2, statsPath)
    const statsDims = recordTexture(layout, 'stats-radar.png', statsPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 15. stats-radar.png', statsDims)

    const radarCard = page.locator('section, article, div').filter({ hasText: '四科能力雷达' }).filter({ has: page.locator('canvas') }).last()
    if (await radarCard.count()) {
      const radarCutoutPath = join(TEXTURES_DIR, 'radar-cutout.png')
      const radarMetrics = await captureElementTransparent(cdp2, page, radarCard, radarCutoutPath)
      recordTexture(layout, 'radar-cutout.png', radarCutoutPath)
      layout.elements['radar-chart-card'] = {
        ...radarMetrics,
        parentTexture: 'stats-radar.png',
        parentSize: statsDims
      }
      console.log('[capture] 16. radar-cutout.png', layout.textures['radar-cutout.png'], radarMetrics.px)
    }
  } finally {
    await safeCloseApp(electronApp)
  }

  writeFileSync(LAYOUT_PATH, JSON.stringify(layout, null, 2) + '\n', 'utf8')
  console.log('[capture] Saved layout.json:', LAYOUT_PATH)
}

main().catch((err) => {
  console.error('[capture] Fatal error:', err)
  process.exit(1)
})
