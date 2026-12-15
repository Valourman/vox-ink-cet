import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import type { WtLanImagePayload, WtLanUploadSession } from '../../../shared/types/domain'

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
const SESSION_TTL_MS = 5 * 60 * 1000
const MOBILE_UPLOAD_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const VIRTUAL_IFACE_RE = /(vethernet|wsl|vmware|virtualbox|vbox|hyper-v|docker|tailscale|zerotier|loopback|tap|tun)/i

class PayloadTooLargeError extends Error {
  constructor(message = '图片体积超过 10MB 上限') {
    super(message)
    this.name = 'PayloadTooLargeError'
  }
}

interface ActiveLanSession {
  sessionId: string
  token: string
  port: number
  server: Server
  timer: ReturnType<typeof setTimeout>
  consumed: boolean
  onImage: (payload: WtLanImagePayload) => void
}

let activeSession: ActiveLanSession | null = null
let startSeq = 0

export function listLanIpv4Addresses(): string[] {
  const ifaces = networkInterfaces()
  const ranked: Array<{ address: string; score: number }> = []

  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue
    const isVirtual = VIRTUAL_IFACE_RE.test(name)
    for (const info of addrs) {
      if (info.family !== 'IPv4' || info.internal) continue
      const ip = info.address
      let score = isVirtual ? 0 : 100
      if (/^192\.168\./.test(ip)) score += 30
      else if (/^10\./.test(ip)) score += 20
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score += 10
      if (/wlan|wi-?fi|无线/i.test(name)) score += 15
      ranked.push({ address: ip, score })
    }
  }

  ranked.sort((a, b) => b.score - a.score)
  const unique: string[] = []
  for (const item of ranked) {
    if (!unique.includes(item.address)) unique.push(item.address)
  }
  return unique.length > 0 ? unique : ['127.0.0.1']
}

function safeTokenEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function detectImageMime(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 12) return null
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  return null
}

function renderMobileUploadHtml(token: string): string {
  const safeToken = token.replace(/[^a-f0-9]/gi, '')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <title>拍摄手写答题纸 - 声墨四六级</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 16px 32px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
      background: #f9f6f1;
      color: #1f1b18;
    }
    .card {
      max-width: 480px;
      margin: 0 auto;
      background: #fff;
      border: 1px solid #e5ded4;
      border-radius: 14px;
      padding: 20px;
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.05);
    }
    h1 { font-size: 18px; margin: 0 0 6px; }
    p.sub { font-size: 13px; color: #6e655e; margin: 0 0 18px; line-height: 1.5; }
    .btn {
      display: block;
      width: 100%;
      padding: 13px 16px;
      border-radius: 10px;
      border: 1px solid transparent;
      font-size: 15px;
      font-weight: 600;
      text-align: center;
      cursor: pointer;
      margin-bottom: 10px;
    }
    .btn-primary { background: #1e4b3a; color: #fff; }
    .btn-sub { background: #f2ece3; color: #2c2622; border-color: #dfd5c8; }
    input[type="file"] { display: none; }
    #previewWrap { display: none; margin-top: 14px; }
    #preview { width: 100%; max-height: 320px; object-fit: contain; border-radius: 8px; border: 1px solid #e5ded4; background: #faf8f5; }
    #status { margin-top: 12px; font-size: 13px; line-height: 1.5; color: #5b534d; }
    .ok { color: #166534 !important; font-weight: 600; }
    .err { color: #b91c1c !important; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    <h1>拍摄手写答题纸</h1>
    <p class="sub">建议在光线充足处垂直俯拍整页作文或译文，系统将自动压缩后直接传回电脑端编辑器。</p>

    <label class="btn btn-primary" for="camInput">打开后置相机拍照</label>
    <input id="camInput" type="file" accept="image/*" capture="environment" />

    <label class="btn btn-sub" for="albumInput">从手机相册选择图片</label>
    <input id="albumInput" type="file" accept="image/jpeg,image/png,image/webp,image/*" />

    <div id="previewWrap">
      <img id="preview" alt="答题纸预览" />
    </div>
    <div id="status">等待选择或拍摄图片…</div>
  </div>

  <script>
    const TOKEN = "${safeToken}";
    const camInput = document.getElementById("camInput");
    const albumInput = document.getElementById("albumInput");
    const previewWrap = document.getElementById("previewWrap");
    const preview = document.getElementById("preview");
    const statusEl = document.getElementById("status");

    function setStatus(text, cls) {
      statusEl.textContent = text;
      statusEl.className = cls || "";
    }

    function compressImage(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("读取图片失败"));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error("图片解码失败"));
          img.onload = () => {
            const maxEdge = 1600;
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            if (w > maxEdge || h > maxEdge) {
              if (w >= h) {
                h = Math.round((h * maxEdge) / w);
                w = maxEdge;
              } else {
                w = Math.round((w * maxEdge) / h);
                h = maxEdge;
              }
            }
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL("image/jpeg", 0.84));
          };
          img.src = String(reader.result);
        };
        reader.readAsDataURL(file);
      });
    }

    async function handleFile(file) {
      if (!file) return;
      try {
        setStatus("正在压缩优化图片…");
        const dataUrl = await compressImage(file);
        preview.src = dataUrl;
        previewWrap.style.display = "block";
        setStatus("正在发送到电脑端…");
        const res = await fetch("/upload?token=" + encodeURIComponent(TOKEN), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dataUrl, fileName: file.name || "handwriting.jpg" })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || "上传失败");
        }
        setStatus("已成功发送到电脑端！请回到电脑核对转录文本。", "ok");
      } catch (err) {
        setStatus("发送失败：" + (err && err.message ? err.message : String(err)), "err");
      }
    }

    camInput.addEventListener("change", (e) => handleFile(e.target.files && e.target.files[0]));
    albumInput.addEventListener("change", (e) => handleFile(e.target.files && e.target.files[0]));
  </script>
</body>
</html>`
}

function readRequestBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let settled = false

    const fail = (err: Error): void => {
      if (settled) return
      settled = true
      req.pause()
      reject(err)
    }

    req.on('data', (chunk: Buffer) => {
      if (settled) return
      total += chunk.length
      if (total > maxBytes) {
        fail(new PayloadTooLargeError('图片体积超过 10MB 上限'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      resolve(Buffer.concat(chunks))
    })
    req.on('error', (err) => fail(err))
    req.on('aborted', () => fail(new Error('上传连接已中断')))
  })
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
  onDone?: () => void
): void {
  if (res.headersSent || res.writableEnded || res.destroyed) {
    onDone?.()
    return
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders
  })
  res.end(JSON.stringify(body), onDone)
}

function sendText(res: ServerResponse, status: number, text: string): void {
  if (res.headersSent || res.writableEnded || res.destroyed) return
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  })
  res.end(text)
}

function closeServerSafely(srv: Server): void {
  try {
    srv.closeAllConnections?.()
    srv.close()
  } catch {
    // ignore close errors
  }
}

function clearActiveSession(sessionId?: string): void {
  if (!activeSession) return
  if (sessionId && activeSession.sessionId !== sessionId) return
  const current = activeSession
  activeSession = null
  clearTimeout(current.timer)
  closeServerSafely(current.server)
}

export function stopLanUploadSession(sessionId?: string): void {
  if (!sessionId) {
    // 全局停止时推进序号，取消任何正在异步 listen 中的启动过程，避免孤儿 server 占端口
    startSeq++
  }
  clearActiveSession(sessionId)
}

export async function startLanUploadSession(
  onImage: (payload: WtLanImagePayload) => void
): Promise<WtLanUploadSession> {
  const mySeq = ++startSeq
  clearActiveSession()

  const sessionId = randomBytes(8).toString('hex')
  const token = randomBytes(16).toString('hex')
  const ips = listLanIpv4Addresses()
  let inFlightPost = false

  const server = createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1')
      const reqToken = parsedUrl.searchParams.get('token') || ''

      if (parsedUrl.pathname !== '/upload' || !safeTokenEqual(reqToken, token)) {
        sendText(res, 403, 'Invalid or expired upload token')
        return
      }

      if (req.method === 'GET') {
        if (res.headersSent || res.writableEnded || res.destroyed) return
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': MOBILE_UPLOAD_CSP
        })
        res.end(renderMobileUploadHtml(token))
        return
      }

      if (req.method === 'POST') {
        if (!activeSession || activeSession.sessionId !== sessionId || activeSession.consumed) {
          sendJson(res, 409, {
            ok: false,
            error: '当前扫码传图会话已接收图片或已关闭，请重新生成二维码'
          })
          return
        }

        if (inFlightPost) {
          sendJson(res, 429, { ok: false, error: '当前已有图片正在上传处理，请稍候' })
          return
        }

        const rawContentLength = req.headers['content-length']
        if (rawContentLength !== undefined) {
          const declaredBytes = Number(rawContentLength)
          if (Number.isFinite(declaredBytes) && declaredBytes > MAX_UPLOAD_BYTES) {
            sendJson(
              res,
              413,
              { ok: false, error: '图片体积超过 10MB 上限' },
              { Connection: 'close' },
              () => req.destroy()
            )
            return
          }
        }

        inFlightPost = true
        try {
          const raw = await readRequestBody(req, MAX_UPLOAD_BYTES)
          const contentType = (req.headers['content-type'] || '').toLowerCase()
          let imageDataUrl = ''
          let fileName = 'mobile-capture.jpg'
          let byteSize = raw.length

          if (contentType.includes('application/json')) {
            const parsedRaw: unknown = JSON.parse(raw.toString('utf-8'))
            if (typeof parsedRaw !== 'object' || parsedRaw === null || Array.isArray(parsedRaw)) {
              sendJson(res, 400, { ok: false, error: '请求体必须为合法的 JSON 对象' })
              return
            }
            const parsed = parsedRaw as Record<string, unknown>
            const dataUrl = typeof parsed.dataUrl === 'string' ? parsed.dataUrl.trim() : ''
            const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(
              dataUrl
            )
            if (!match) {
              sendJson(res, 400, { ok: false, error: '仅支持 JPEG / PNG / WebP 图片格式' })
              return
            }
            const buf = Buffer.from(match[2]!, 'base64')
            const detected = detectImageMime(buf)
            if (buf.length > MAX_UPLOAD_BYTES || !detected) {
              sendJson(res, 400, { ok: false, error: '图片内容校验未通过或体积过大' })
              return
            }
            imageDataUrl = `data:${detected};base64,${buf.toString('base64')}`
            byteSize = buf.length
            if (typeof parsed.fileName === 'string' && parsed.fileName.trim()) {
              fileName = parsed.fileName.trim().slice(0, 120)
            }
          } else if (contentType.startsWith('image/')) {
            const detected = detectImageMime(raw)
            if (!detected) {
              sendJson(res, 400, { ok: false, error: '仅支持 JPEG / PNG / WebP 图片格式' })
              return
            }
            imageDataUrl = `data:${detected};base64,${raw.toString('base64')}`
          } else {
            sendJson(res, 415, { ok: false, error: '不支持的请求类型' })
            return
          }

          if (!activeSession || activeSession.sessionId !== sessionId || activeSession.consumed) {
            sendJson(res, 409, {
              ok: false,
              error: '当前扫码传图会话已接收图片或已关闭，请重新生成二维码'
            })
            return
          }
          activeSession.consumed = true

          const payload: WtLanImagePayload = {
            sessionId,
            imageDataUrl,
            fileName,
            byteSize,
            receivedAt: new Date().toISOString()
          }

          sendJson(res, 200, { ok: true })
          onImage(payload)

          setTimeout(() => {
            stopLanUploadSession(sessionId)
          }, 300)
          return
        } finally {
          inFlightPost = false
        }
      }

      sendText(res, 405, 'Method Not Allowed')
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(
          res,
          413,
          { ok: false, error: err.message },
          { Connection: 'close' },
          () => req.destroy()
        )
        return
      }
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : '处理上传图片失败'
      })
    }
  })

  server.headersTimeout = 10_000
  server.requestTimeout = 30_000
  server.keepAliveTimeout = 5_000
  server.maxConnections = 16

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '0.0.0.0', () => {
      server.removeListener('error', reject)
      server.on('error', (err) => {
        console.warn('[lan-upload] server error:', err)
      })
      resolve()
    })
  })

  if (mySeq !== startSeq) {
    closeServerSafely(server)
    throw new Error('[LAN_UPLOAD] 上传会话已被新会话替代或已关闭')
  }

  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  if (!port) {
    closeServerSafely(server)
    throw new Error('[LAN_UPLOAD] 无法分配本地监听端口')
  }

  const timer = setTimeout(() => {
    if (activeSession?.sessionId === sessionId) {
      stopLanUploadSession(sessionId)
    } else {
      closeServerSafely(server)
    }
  }, SESSION_TTL_MS)
  if (typeof timer.unref === 'function') {
    timer.unref()
  }

  activeSession = {
    sessionId,
    token,
    port,
    server,
    timer,
    consumed: false,
    onImage
  }

  const urls = ips.map((ip) => `http://${ip}:${port}/upload?token=${token}`)
  return {
    sessionId,
    url: urls[0]!,
    urls,
    port,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    hasMultipleInterfaces: ips.length > 1
  }
}
