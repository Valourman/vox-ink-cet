import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const LAZYNOTE_BASE_URL = 'https://english-exam.lazynote.cn'
export const LAZYNOTE_CACHE_ROOT = resolve(process.cwd(), '.tmp', 'lazynote')

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
}

export interface FetchCachedOptions {
  category: string
  key: string
  url: string
  force?: boolean
  minBytes?: number
  timeoutMs?: number
  maxRetries?: number
}

export class RateLimitOrBlockError extends Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
    message: string
  ) {
    super(message)
    this.name = 'RateLimitOrBlockError'
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, '_')
}

export async function fetchTextWithRetry(
  url: string,
  options?: { timeoutMs?: number; maxRetries?: number }
): Promise<string> {
  const timeoutMs = options?.timeoutMs ?? 20_000
  const maxRetries = options?.maxRetries ?? 3
  let lastErr: unknown

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(url, {
        headers: DEFAULT_HEADERS,
        signal: controller.signal
      })
      clearTimeout(timer)

      if (res.status === 403 || res.status === 429) {
        const msg = `目标站点返回 HTTP ${res.status}（触发访问限制或限流）：${url}`
        if (res.status === 403 || attempt === maxRetries) {
          throw new RateLimitOrBlockError(res.status, url, msg)
        }
        const backoff = 1500 * Math.pow(2, attempt)
        await sleep(backoff)
        continue
      }

      if (res.status === 404) {
        throw new Error(`HTTP 404 Not Found: ${url}`)
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}: ${url}`)
      }

      const text = await res.text()
      if (
        /captcha|cf-challenge|verify you are human|人机验证/i.test(text) &&
        text.length < 20_000
      ) {
        throw new RateLimitOrBlockError(res.status, url, `检测到人机验证拦截页面：${url}`)
      }
      return text
    } catch (err) {
      clearTimeout(timer)
      if (err instanceof RateLimitOrBlockError) {
        throw err
      }
      lastErr = err
      if (attempt < maxRetries) {
        await sleep(800 * Math.pow(2, attempt))
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
}

export async function fetchCachedHtml(opts: FetchCachedOptions): Promise<string> {
  const minBytes = opts.minBytes ?? 500
  const filePath = join(LAZYNOTE_BASE_URL ? LAZYNOTE_CACHE_ROOT : '', opts.category, `${sanitizeKey(opts.key)}.html`)

  if (!opts.force && existsSync(filePath)) {
    try {
      const st = statSync(filePath)
      if (st.size > minBytes) {
        return readFileSync(filePath, 'utf8')
      }
    } catch {
      // ignore cache read errors and re-fetch
    }
  }

  const html = await fetchTextWithRetry(opts.url, {
    timeoutMs: opts.timeoutMs,
    maxRetries: opts.maxRetries
  })

  if (html.length <= minBytes) {
    throw new Error(`响应内容过短 (${html.length} bytes): ${opts.url}`)
  }

  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, html, 'utf8')
  return html
}

export async function fetchSitemapLocs(sitemapName: string, force = false): Promise<string[]> {
  const url = `${LAZYNOTE_BASE_URL}/${sitemapName.replace(/^\//, '')}`
  const xml = await fetchCachedHtml({
    category: 'sitemaps',
    key: sitemapName.replace(/\.xml$/i, ''),
    url,
    force,
    minBytes: 100
  })
  return [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]!.trim())
}

export async function runConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  onProgress?: (done: number, total: number) => void
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0
  let completed = 0
  const total = items.length

  async function runner(): Promise<void> {
    while (true) {
      const idx = nextIndex++
      if (idx >= total) break
      results[idx] = await worker(items[idx]!, idx)
      completed++
      if (onProgress && (completed % 25 === 0 || completed === total)) {
        onProgress(completed, total)
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () => runner())
  await Promise.all(workers)
  return results
}

export function cleanText(input: string): string {
  return input
    .replace(/\u00a0|\u2002|\u2003/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
