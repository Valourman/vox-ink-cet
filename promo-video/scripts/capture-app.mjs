import { _electron as electron } from '../.capture-tools/node_modules/playwright-core/index.mjs'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PROMO_DIR = resolve(__dirname, '..')
const ROOT_DIR = resolve(PROMO_DIR, '..')
const TEXTURES_DIR = join(PROMO_DIR, 'public', 'textures')
const LAYOUT_PATH = join(PROMO_DIR, 'public', 'layout.json')
const TMP_USER_DATA = join(PROMO_DIR, '.tmp-userdata')
const TMP_USER_DATA_STATS = join(PROMO_DIR, '.tmp-userdata-stats')

const EXE_PATH = join(ROOT_DIR, 'release', 'latest', 'win-unpacked', 'VoxInk.exe')
const ELECTRON_FALLBACK = join(ROOT_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
const MAIN_JS_FALLBACK = join(ROOT_DIR, 'out', 'main', 'index.js')
const SEED_DB_PATH = join(ROOT_DIR, 'resources', 'seed.db')

const TARGET_WIDTH = 1920
const TARGET_HEIGHT = 1080
const SCALE_FACTOR = 2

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

  const vpCheck = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    dpr: window.devicePixelRatio
  }))
  console.log('[capture] Viewport metrics:', vpCheck)

  const themeState = await page.evaluate(() => document.documentElement.dataset.theme)
  if (themeState !== 'light') {
    await page.evaluate(() => {
      try {
        const raw = localStorage.getItem('cet6-settings')
        const parsed = raw ? JSON.parse(raw) : { state: {}, version: 0 }
        parsed.state = {
          ...(parsed.state || {}),
          themeMode: 'light',
          preferredLightThemeId: 'editorial-paper',
          sidebarCollapsed: false
        }
        localStorage.setItem('cet6-settings', JSON.stringify(parsed))
      } catch {
        // ignore
      }
    })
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

  await waitSettle(page, 900)
  return cdp
}

async function launchApp(userDataDir = TMP_USER_DATA) {
  const usePackaged = existsSync(EXE_PATH)
  const executablePath = usePackaged ? EXE_PATH : ELECTRON_FALLBACK
  const args = usePackaged
    ? [`--user-data-dir=${userDataDir}`]
    : [MAIN_JS_FALLBACK, `--user-data-dir=${userDataDir}`]

  console.log(`[capture] Launching ${usePackaged ? 'packaged exe' : 'electron.exe'}: ${executablePath}`)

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
  await locator.scrollIntoViewIfNeeded()
  await page.waitForTimeout(250)

  const box = await locator.boundingBox()
  if (!box) {
    throw new Error(`Unable to get boundingBox for cutout: ${outPath}`)
  }

  const elHandle = await locator.elementHandle()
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

  await page.waitForTimeout(120)
  await captureCdpPng(cdp, outPath, {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height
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

async function seedRichStatsDatabase(dbPath) {
  const pyScript = `
import sqlite3, json
from datetime import datetime, timedelta, timezone

conn = sqlite3.connect(r"${dbPath.replace(/\\/g, '\\\\')}")
cur = conn.cursor()

now = datetime.now(timezone.utc)
def iso(days_ago, hour=14):
    d = (now - timedelta(days=days_ago)).replace(hour=hour, minute=20, second=0, microsecond=0)
    return d.strftime("%Y-%m-%dT%H:%M:%S.000Z")

papers = cur.execute("SELECT id, level, year, month, set_no, title FROM papers ORDER BY year DESC, month DESC LIMIT 6").fetchall()
reading_papers = cur.execute("SELECT id, level, year, month, set_no, title FROM reading_papers ORDER BY year DESC, month DESC LIMIT 6").fetchall()

listening_scores = [164.5, 178.0, 189.5, 198.0, 211.5]
listening_corrects = [16, 18, 20, 21, 23]
for i, p in enumerate(papers[:5]):
    pid = p[0]
    days_ago = 12 - i * 2
    started = iso(days_ago, 10)
    finished = iso(days_ago, 10).replace(":20:00", ":46:00")
    cur.execute(
        "INSERT INTO attempts (paper_id, mode, status, started_at, finished_at, duration_ms, total_count, correct_count, scaled_score) VALUES (?, ?, 'submitted', ?, ?, ?, 25, ?, ?)",
        (pid, 'mock' if i % 2 == 0 else 'practice', started, finished, 26 * 60 * 1000, listening_corrects[i], listening_scores[i])
    )
    aid = cur.lastrowid
    qs = cur.execute("SELECT id, answer_label, q_no FROM questions WHERE paper_id = ? ORDER BY q_no", (pid,)).fetchall()
    correct_target = listening_corrects[i]
    for qi, (qid, ans, qno) in enumerate(qs):
        is_ok = 1 if qi < correct_target else 0
        sel = ans if is_ok else ('B' if ans != 'B' else 'A')
        cur.execute(
            "INSERT INTO attempt_answers (attempt_id, question_id, selected_label, is_correct, time_spent_ms, flagged) VALUES (?, ?, ?, ?, ?, 0)",
            (aid, qid, sel, is_ok, 45000)
        )
        if not is_ok and i >= 3:
            cur.execute(
                "INSERT OR IGNORE INTO wrong_book (question_id, wrong_count, last_wrong_at, mastered, tags, updated_at) VALUES (?, 1, ?, 0, ?, ?)",
                (qid, finished, json.dumps(["连读弱读", "同义替换"] if qno <= 15 else ["推断主旨", "数字细节"], ensure_ascii=False), finished)
            )

reading_scores = [171.0, 186.5, 201.0, 214.0]
reading_corrects = [19, 21, 23, 25]
for i, rp in enumerate(reading_papers[:4]):
    rpid = rp[0]
    days_ago = 10 - i * 2
    started = iso(days_ago, 15)
    finished = iso(days_ago, 15).replace(":20:00", ":58:00")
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

wt_sets = ["cet6-2025-12-1", "cet6-2025-06-1", "cet6-2024-12-1", "cet6-2024-06-1"]
w_scores = [74.5, 79.0, 84.0, 88.5]
t_scores = [71.0, 77.5, 82.5, 87.0]
for i, sk in enumerate(wt_sets):
    dt = iso(9 - i * 2, 19)
    cur.execute(
        "INSERT INTO writing_translation_submissions (set_key, task_type, content, word_count, duration_ms, ai_feedback, ai_score, ai_model, created_at, updated_at) VALUES (?, 'writing', 'In the era of rapid technological evolution...', ?, ?, '结构清晰，论证充分。', ?, 'deepseek-chat', ?, ?)",
        (sk, 155 + i * 8, 25 * 60 * 1000, w_scores[i], dt, dt)
    )
    cur.execute(
        "INSERT INTO writing_translation_submissions (set_key, task_type, content, word_count, duration_ms, ai_feedback, ai_score, ai_model, created_at, updated_at) VALUES (?, 'translation', 'In recent years, green innovation has transformed...', ?, ?, '句式地道，专有名词准确。', ?, 'deepseek-chat', ?, ?)",
        (sk, 128 + i * 6, 22 * 60 * 1000, t_scores[i], dt, dt)
    )

mock_totals = [
    ("mock-demo-1", 11, "2024.12 CET-6 第 1 套", 168.0, 174.0, 76.0, 74.0, 492.0),
    ("mock-demo-2", 6,  "2025.06 CET-6 第 1 套", 184.0, 191.0, 82.5, 80.0, 537.5),
    ("mock-demo-3", 2,  "2025.12 CET-6 第 1 套", 204.0, 208.5, 88.5, 86.0, 587.0)
]
for idx, (mid, d_ago, mtitle, ls, rs, ws, ts, tot) in enumerate(mock_totals):
    st = iso(d_ago, 9)
    ft = iso(d_ago, 11)
    cur.execute(
        """INSERT INTO mock_exam_sessions
        (id, level, mode, source_type, title, status, current_stage, listening_paper_id, reading_paper_id, wt_set_key, listening_score, reading_score, writing_score, translation_score, total_score, started_at, finished_at, total_duration_ms)
        VALUES (?, 'CET6', 'strict', 'official', ?, 'submitted', 'finished', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (mid, mtitle, papers[idx][0], reading_papers[idx][0], wt_sets[idx], ls, rs, ws, ts, tot, st, ft, 122 * 60 * 1000)
    )

words_sample = [
    ("sustainable", "mastered", 4), ("resilient", "mastered", 5), ("innovative", "familiar", 3),
    ("paradigm", "mastered", 4), ("mitigate", "learning", 2), ("ubiquitous", "familiar", 3),
    ("collaborate", "mastered", 5), ("accelerate", "mastered", 4), ("unprecedented", "familiar", 3),
    ("allocate", "learning", 1), ("coherent", "mastered", 4), ("empirical", "familiar", 3)
]
for w, st_val, reps in words_sample:
    cur.execute(
        "INSERT OR IGNORE INTO wordbook_progress (book_id, word, status, srs_ease, srs_interval_days, srs_reps, srs_due_at, last_reviewed_at) VALUES ('cet6_core', ?, ?, 2.5, 14, ?, ?, ?)",
        (w, st_val, reps, iso(-7, 12), iso(1, 20))
    )

for d_ago in range(0, 12):
    cur.execute(
        "INSERT INTO activity_log (kind, paper_id, started_at, duration_ms) VALUES ('vocab', NULL, ?, ?)",
        (iso(d_ago, 21), (14 + (d_ago % 5) * 4) * 60 * 1000)
    )

conn.commit()
conn.close()
print("Seeded rich stats data successfully.")
`
  const pyPath = join(TMP_USER_DATA, 'seed_stats.py')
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

  const layout = {
    capturedAt: new Date().toISOString(),
    appVersion: '0.4.2',
    logicalViewport: { width: TARGET_WIDTH, height: TARGET_HEIGHT },
    scaleFactor: SCALE_FACTOR,
    pageHeights: {},
    textures: {},
    elements: {}
  }

  // =========================================================================
  // Phase 1: 主应用核心界面 + Studio 暗场 + 专项训练 + 浮层 + 模考考场
  // =========================================================================
  let { electronApp, page } = await launchApp()
  let cdp
  try {
    cdp = await setupWindowAndLightTheme(electronApp, page)

    // 1. library-editorial.png & library-hero-card.png
    await page.waitForSelector('.paper-card', { timeout: 25000 })
    await waitSettle(page, 900)
    const libPath = join(TEXTURES_DIR, 'library-editorial.png')
    await captureCdpPng(cdp, libPath)
    const libDims = recordTexture(layout, 'library-editorial.png', libPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 1. library-editorial.png', libDims)

    const heroCardPath = join(TEXTURES_DIR, 'library-hero-card.png')
    const heroCardMetrics = await captureElementTransparent(cdp, page, page.locator('.paper-card').first(), heroCardPath)
    recordTexture(layout, 'library-hero-card.png', heroCardPath)
    layout.elements['library-hero-card'] = {
      ...heroCardMetrics,
      parentTexture: 'library-editorial.png',
      parentSize: libDims
    }
    console.log('[capture] 2. library-hero-card.png', layout.textures['library-hero-card.png'], heroCardMetrics.px)

    // 2. command-palette.png & command-palette-cutout.png (Ctrl+K)
    await page.keyboard.press('Control+k')
    const cmdInput = page.locator('dialog[open] input').first()
    await cmdInput.waitFor({ state: 'visible', timeout: 10000 })
    await cmdInput.fill('mock')
    await waitSettle(page, 850)
    const cmdPath = join(TEXTURES_DIR, 'command-palette.png')
    await captureCdpPng(cdp, cmdPath)
    const cmdDims = recordTexture(layout, 'command-palette.png', cmdPath)
    console.log('[capture] 3. command-palette.png', cmdDims)

    const cmdCutoutPath = join(TEXTURES_DIR, 'command-palette-cutout.png')
    const cmdCutoutMetrics = await captureElementTransparent(cdp, page, page.locator('dialog[open]').first(), cmdCutoutPath)
    recordTexture(layout, 'command-palette-cutout.png', cmdCutoutPath)
    layout.elements['command-palette-dialog'] = {
      ...cmdCutoutMetrics,
      parentTexture: 'command-palette.png',
      parentSize: cmdDims
    }
    console.log('[capture] 4. command-palette-cutout.png', layout.textures['command-palette-cutout.png'], cmdCutoutMetrics.px)
    await page.keyboard.press('Escape')
    await waitSettle(page, 500)

    // 3. ambient-mixer.png (顶栏环境白噪音混音器)
    const ambientTrigger = page.locator('button[aria-label^="专注声场"]').first()
    await ambientTrigger.waitFor({ state: 'visible', timeout: 10000 })
    await ambientTrigger.click()
    const ambientPanel = page.locator('[aria-label="专注声场混音面板"]').first()
    await ambientPanel.waitFor({ state: 'visible', timeout: 10000 })
    await waitSettle(page, 600)
    const ambientPath = join(TEXTURES_DIR, 'ambient-mixer.png')
    await captureCdpPng(cdp, ambientPath)
    recordTexture(layout, 'ambient-mixer.png', ambientPath)
    console.log('[capture] 5. ambient-mixer.png', layout.textures['ambient-mixer.png'])
    await page.keyboard.press('Escape')
    await waitSettle(page, 400)

    // 4. player-studio.png (Studio 深海暗场精听播放器)
    await page.locator('.paper-card').first().getByRole('button', { name: '自主练习' }).click()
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
    const sentenceTarget = page.locator('[data-surface="studio"]').getByText(/Many of us|Today we have invited/i).first()
    if (await sentenceTarget.count()) {
      await sentenceTarget.click().catch(() => {})
    }
    await waitSettle(page, 1200)
    const studioPath = join(TEXTURES_DIR, 'player-studio.png')
    await captureCdpPng(cdp, studioPath)
    recordTexture(layout, 'player-studio.png', studioPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 6. player-studio.png', layout.textures['player-studio.png'])

    await page.getByRole('button', { name: '返回' }).first().click()
    await page.waitForSelector('nav[aria-label="主导航"]', { timeout: 15000 })
    await waitSettle(page, 700)

    // 5. section-drill-studio.png (v0.4.2 Section A/B/C 听力专项训练工作台 - 选 Section C 展示讲座速记板/信号词)
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /听力专项/ }).click()
    await page.waitForSelector('button:has-text("快练 1 篇")', { timeout: 20000 })
    await waitSettle(page, 700)
    // 点击第 3 个「快练 1 篇」（Section C 讲座讲话）以同时展示速记板与精听波形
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
    await waitSettle(page, 1300)
    const sectionDrillPath = join(TEXTURES_DIR, 'section-drill-studio.png')
    await captureCdpPng(cdp, sectionDrillPath)
    recordTexture(layout, 'section-drill-studio.png', sectionDrillPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 7. section-drill-studio.png', layout.textures['section-drill-studio.png'])

    // 退出专项训练回到主导航
    await page.getByRole('button', { name: /返回|退出/ }).first().click()
    const confirmExitBtn = page.locator('dialog[open] button:has-text("退出")').first()
    if (await confirmExitBtn.isVisible().catch(() => false)) {
      await confirmExitBtn.click()
    }
    await page.waitForSelector('nav[aria-label="主导航"]', { timeout: 15000 })
    await waitSettle(page, 700)

    // 6. reading-split.png & 7. brush-overlay.png (阅读双栏 + 离线划词查词浮卡 + Alt+P 画笔)
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /阅读理解/ }).click()
    await page.waitForSelector('button:has-text("整卷精练")', { timeout: 20000 })
    await waitSettle(page, 600)
    await page.locator('button:has-text("整卷精练")').first().click()
    await page.waitForSelector('button:has-text("返回")', { timeout: 15000 })
    const c1Btn = page.getByRole('button', { name: /仔细阅读 1|C1/ }).first()
    if (await c1Btn.count()) {
      await c1Btn.click().catch(() => {})
    }
    await waitSettle(page, 1100)

    // 尝试点击正文英文单词触发离线划词查词浮卡
    const lookupWordBox = await page.evaluate(() => {
      const spans = Array.from(document.querySelectorAll('span[lang="en"].selectable'))
      for (const sp of spans) {
        const rect = sp.getBoundingClientRect()
        if (rect.width > 120 && rect.height > 40 && rect.top > 140 && rect.top < 500) {
          return { x: rect.left + 85, y: rect.top + 14 }
        }
      }
      return null
    })
    if (lookupWordBox) {
      await page.mouse.click(lookupWordBox.x, lookupWordBox.y)
      await waitSettle(page, 700)
    }

    const readingPath = join(TEXTURES_DIR, 'reading-split.png')
    await captureCdpPng(cdp, readingPath)
    recordTexture(layout, 'reading-split.png', readingPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 8. reading-split.png', layout.textures['reading-split.png'])

    // 关闭查词浮卡后再开启 Alt+P 圈点画笔
    await page.keyboard.press('Escape')
    await waitSettle(page, 300)

    await page.keyboard.press('Alt+p')
    await page.waitForSelector('[aria-label="做题圈点画笔工具条"]', { timeout: 8000 })
    const highlighterBtn = page.locator('[aria-label="做题圈点画笔工具条"] button[aria-label*="荧光"], [aria-label="做题圈点画笔工具条"] button[title*="荧光"]').first()
    if (await highlighterBtn.count()) {
      await highlighterBtn.click().catch(() => {})
    }
    await waitSettle(page, 300)
    await page.mouse.move(280, 360)
    await page.mouse.down()
    await page.mouse.move(540, 362, { steps: 14 })
    await page.mouse.up()
    await page.mouse.move(310, 445)
    await page.mouse.down()
    await page.mouse.move(620, 448, { steps: 16 })
    await page.mouse.up()
    await page.mouse.move(1180, 390)
    await page.mouse.down()
    await page.mouse.move(1460, 392, { steps: 12 })
    await page.mouse.up()
    await waitSettle(page, 600)
    const brushPath = join(TEXTURES_DIR, 'brush-overlay.png')
    await captureCdpPng(cdp, brushPath)
    recordTexture(layout, 'brush-overlay.png', brushPath)
    console.log('[capture] 9. brush-overlay.png', layout.textures['brush-overlay.png'])

    await page.keyboard.press('Alt+p')
    await waitSettle(page, 300)
    await page.getByRole('button', { name: /返回/ }).first().click()
    await waitSettle(page, 600)

    // 8. writing-ocr.png & writing-qr-card.png
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /写作翻译/ }).click()
    await page.waitForSelector('button:has-text("写作练习")', { timeout: 20000 })
    await waitSettle(page, 600)
    await page.locator('button:has-text("写作练习")').first().click()
    await page.waitForSelector('textarea', { timeout: 15000 })
    await page.locator('textarea').first().fill(
      'With the rapid advancement of digital technology, artificial intelligence has profoundly reshaped the landscape of modern education and workplace productivity. Rather than replacing human creativity, intelligent tools empower learners to focus on critical thinking and structured expression.'
    )
    await waitSettle(page, 800)

    // 打开手机局域网扫码传图弹窗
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
      console.log('[capture] 10. writing-ocr.png', wtDims)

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
      console.log('[capture] 11. writing-qr-card.png', layout.textures['writing-qr-card.png'], qrMetrics.px)
      await page.keyboard.press('Escape')
      await waitSettle(page, 400)
    } else {
      const wtOcrPath = join(TEXTURES_DIR, 'writing-ocr.png')
      await captureCdpPng(cdp, wtOcrPath)
      recordTexture(layout, 'writing-ocr.png', wtOcrPath, { pageHeight: await getPageHeight(page) })
      console.log('[capture] 10. writing-ocr.png', layout.textures['writing-ocr.png'])
    }

    await page.getByRole('button', { name: /返回/ }).first().click()
    await waitSettle(page, 600)

    // 9. vocab-wordbook.png (词汇中心 / 考纲词书)
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /词汇中心/ }).click()
    await page.waitForSelector('text=词汇与背诵中心', { timeout: 20000 })
    await page.waitForFunction(() => {
      const text = document.body.innerText || ''
      return !text.includes('正在加载四六级考纲词书') && !text.includes('正在读取生词本')
    }, { timeout: 20000 })
    await waitSettle(page, 1000)
    const vocabPath = join(TEXTURES_DIR, 'vocab-wordbook.png')
    await captureCdpPng(cdp, vocabPath)
    recordTexture(layout, 'vocab-wordbook.png', vocabPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 12. vocab-wordbook.png', layout.textures['vocab-wordbook.png'])

    // 10. mock-exam-studio.png (710 分全真模考考场界面)
    console.log('[capture] Navigating to mock-exam...')
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /全真模考/ }).click({ timeout: 10000 })
    await page.waitForSelector('text=710 分全真整卷模考中心', { timeout: 20000 })
    await waitSettle(page, 700)
    const startMockBtn = page.locator('button:has-text("开始全真模考")').first()
    if (await startMockBtn.count()) {
      console.log('[capture] Clicking 开始全真模考...')
      await startMockBtn.click({ timeout: 10000 })
      await page.locator('button:has-text("开始播音"), [data-surface="studio"], :text("Part I")').first().waitFor({ state: 'visible', timeout: 20000 })
      await waitSettle(page, 1200)
    }
    const mockPath = join(TEXTURES_DIR, 'mock-exam-studio.png')
    await captureCdpPng(cdp, mockPath)
    recordTexture(layout, 'mock-exam-studio.png', mockPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 13. mock-exam-studio.png', layout.textures['mock-exam-studio.png'])
  } finally {
    await safeCloseApp(electronApp)
  }

  // =========================================================================
  // Phase 2: 注入干净虚构的四科示范作答记录，采集 stats-radar.png 与 radar-cutout.png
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
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /学习统计/ }).click()
    await page.waitForSelector('text=四科能力雷达', { timeout: 20000 })
    await page.waitForFunction(() => document.querySelectorAll('canvas').length >= 3, { timeout: 15000 })
    await waitSettle(page, 1800)

    const statsPath = join(TEXTURES_DIR, 'stats-radar.png')
    await captureCdpPng(cdp2, statsPath)
    const statsDims = recordTexture(layout, 'stats-radar.png', statsPath, { pageHeight: await getPageHeight(page) })
    console.log('[capture] 14. stats-radar.png', statsDims)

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
      console.log('[capture] 15. radar-cutout.png', layout.textures['radar-cutout.png'], radarMetrics.px)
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
