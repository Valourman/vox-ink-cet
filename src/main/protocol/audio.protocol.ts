import { protocol } from 'electron'
import { createReadStream, realpathSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { ReadableStream } from 'node:stream/web'
import { AUDIO_SCHEME } from '../../shared/audio-url'
import { getAllowedAssetsRealRoots } from '../utils/paths'

/**
 * 本地音频自定义协议 `cet6-audio:`。
 *
 * 背景：渲染进程源是 http://localhost，直接 `<audio src="file:///...">` 或 fetch
 * 会被 CORS 拦掉。这里在主进程把磁盘文件包装成一个「标准 + 安全」的自定义协议，
 * 渲染进程只拿到一个 URL，拿不到任何文件系统能力。
 *
 * URL 形如：cet6-audio://local/?p=<encodeURIComponent(绝对路径)>
 * 用 query 而不是 path 承载路径，是为了绕开 URL 规范化对 Windows 盘符、
 * 反斜杠、%2F 的干扰；路径穿越防护在 handle 里用 resolve 后的前缀校验兜底。
 */

const MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm'
}

/**
 * 必须在 app ready **之前**调用，否则 Chromium 不认这个 scheme，
 * fetch / <audio> 会直接报 "URL scheme not supported"。
 */
export function registerAudioSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: AUDIO_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
        bypassCSP: false
      }
    }
  ])
}

function resolveAllowedOrigin(): string | null {
  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (!rendererUrl) return null
  try {
    return new URL(rendererUrl).origin
  } catch {
    return null
  }
}

function corsHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const allowedOrigin = resolveAllowedOrigin()
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type',
    ...extra
  }
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin
    headers['Vary'] = 'Origin'
  }
  return headers
}

function fail(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' })
  })
}

/** Windows 文件系统大小写不敏感，前缀比较也要跟着不敏感 */
function isInside(root: string, target: string): boolean {
  const normalize = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p)
  const r = normalize(root.endsWith(sep) ? root.slice(0, -1) : root)
  const t = normalize(target)
  return t === r || t.startsWith(r + sep)
}

interface RangeSlice {
  start: number
  end: number
}

/** 解析 `bytes=start-end`，只支持单区间（媒体元素不会发多区间） */
function parseRange(header: string, size: number): RangeSlice | null {
  const matched = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!matched) return null

  const [, rawStart, rawEnd] = matched
  if (rawStart === '' && rawEnd === '') return null

  let start: number
  let end: number
  if (rawStart === '') {
    // bytes=-N 表示末尾 N 字节
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return null
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size - 1 : Number(rawEnd)
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  }

  if (start > end || start >= size) return null
  return { start, end: Math.min(end, size - 1) }
}

/** tsconfig.node 没有 DOM lib，BodyInit 不是全局类型，这里从 Response 构造签名反推 */
type ResponseBody = ConstructorParameters<typeof Response>[0]

function bodyOf(path: string, slice: RangeSlice | null, signal: AbortSignal): ResponseBody {
  if (signal.aborted) {
    return new ReadableStream({
      start(controller) {
        controller.close()
      }
    }) as unknown as ResponseBody
  }

  const stream = createReadStream(path, slice ?? {})
  stream.on('error', () => {
    // 防止流在取消或读取异常时抛出未捕获的 'error' 事件
  })
  const onAbort = (): void => {
    stream.destroy()
  }
  signal.addEventListener('abort', onAbort, { once: true })
  stream.once('close', () => {
    signal.removeEventListener('abort', onAbort)
  })
  // node:stream/web 的 ReadableStream 与 undici 的类型不同源，运行时等价，这里断言一次
  return Readable.toWeb(stream) as unknown as ResponseBody
}

function serve(request: Request): Response {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() })
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return fail(405, 'method not allowed')
  }

  const url = new URL(request.url)
  const rawPath = url.searchParams.get('p')
  if (!rawPath) return fail(400, 'missing p')

  let rootsSnapshot = getAllowedAssetsRealRoots()
  const target = resolve(rawPath)
  // 路径穿越防护第一层：解析后必须仍在合法的素材根目录之一之下；未命中时刷新一次缓存以兼容运行期新建目录
  if (!rootsSnapshot.allowed.some((root) => isInside(root, target))) {
    rootsSnapshot = getAllowedAssetsRealRoots(true)
    if (!rootsSnapshot.allowed.some((root) => isInside(root, target))) {
      console.warn('[audio] 拒绝越权访问：', target)
      return fail(403, 'forbidden')
    }
  }

  // 路径穿越防护第二层：前缀比较挡不住软链——根目录里一个指向外部的符号链接，
  // 字符串上完全合法。把真实路径解开后再校验一次；解不开（断链、无权限）按拒绝处理。
  let realTarget: string
  try {
    realTarget = realpathSync(target)
  } catch {
    console.warn('[audio] 拒绝访问：无法解析真实路径', target)
    return fail(403, 'forbidden')
  }
  if (!rootsSnapshot.real.some((root) => isInside(root, realTarget))) {
    rootsSnapshot = getAllowedAssetsRealRoots(true)
    if (!rootsSnapshot.real.some((root) => isInside(root, realTarget))) {
      console.warn('[audio] 拒绝软链越权访问：', realTarget)
      return fail(403, 'forbidden')
    }
  }

  let size: number
  try {
    const stat = statSync(realTarget)
    if (!stat.isFile()) return fail(404, 'not a file')
    size = stat.size
  } catch {
    return fail(404, 'not found')
  }

  const mime = MIME_BY_EXT[extname(realTarget).toLowerCase()]
  if (!mime) {
    console.warn('[audio] 拒绝非音频扩展名访问：', realTarget)
    return fail(403, 'forbidden')
  }
  const rangeHeader = request.headers.get('range')
  const slice = rangeHeader ? parseRange(rangeHeader, size) : null

  if (rangeHeader && !slice) {
    return new Response(null, {
      status: 416,
      headers: corsHeaders({ 'Content-Range': `bytes */${size}` })
    })
  }

  if (slice) {
    const headers = corsHeaders({
      'Content-Type': mime,
      'Content-Length': String(slice.end - slice.start + 1),
      'Content-Range': `bytes ${slice.start}-${slice.end}/${size}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store'
    })
    if (request.method === 'HEAD') return new Response(null, { status: 206, headers })
    return new Response(bodyOf(realTarget, slice, request.signal), { status: 206, headers })
  }

  const headers = corsHeaders({
    'Content-Type': mime,
    'Content-Length': String(size),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store'
  })
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
  return new Response(bodyOf(realTarget, null, request.signal), { status: 200, headers })
}

/** app ready 之后调用 */
export function registerAudioProtocolHandler(): void {
  protocol.handle(AUDIO_SCHEME, (request) => {
    try {
      return serve(request)
    } catch (error) {
      console.error('[audio] 协议处理异常：', error)
      return fail(500, 'internal error')
    }
  })
}
