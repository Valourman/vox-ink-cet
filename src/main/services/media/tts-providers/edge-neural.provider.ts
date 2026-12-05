import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { connect as netConnect, type Socket } from 'node:net'
import { connect as tlsConnect, type TLSSocket } from 'node:tls'
import {
  DEFAULT_EDGE_VOICE_UK,
  DEFAULT_EDGE_VOICE_US,
  EDGE_NEURAL_VOICES,
  isValidAudioBuffer,
  resolveHttpProxyForUrl,
  type ParsedHttpProxy,
  type TtsSynthesizeRequest,
  type TtsSynthesizeResult
} from './types'

const EDGE_HOST = 'speech.platform.bing.com'
const EDGE_PORT = 443
const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const CHROMIUM_FULL_VERSION = '143.0.3650.75'
const CHROMIUM_MAJOR = '143'
const SEC_MS_GEC_VERSION = `1-${CHROMIUM_FULL_VERSION}`
const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3'
const DEFAULT_TIMEOUT_MS = 3200
const WIN_EPOCH_OFFSET_SEC = 11644473600

let cachedClockSkewSec = 0

function resolveEdgeVoice(accent: 'us' | 'uk', requested?: string): string {
  const trimmed = requested?.trim()
  if (trimmed && EDGE_NEURAL_VOICES.some((v) => v.id === trimmed)) {
    return trimmed
  }
  return accent === 'uk' ? DEFAULT_EDGE_VOICE_UK : DEFAULT_EDGE_VOICE_US
}

function generateSecMsGec(clockSkewSec: number): string {
  let ticks = Math.floor(Date.now() / 1000) + clockSkewSec + WIN_EPOCH_OFFSET_SEC
  ticks -= ticks % 300
  ticks *= 10_000_000
  return createHash('sha256')
    .update(`${ticks}${TRUSTED_CLIENT_TOKEN}`, 'ascii')
    .digest('hex')
    .toUpperCase()
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function buildWsClientFrame(payload: Buffer, opcode = 0x1): Buffer {
  const maskKey = randomBytes(4)
  const len = payload.length
  let header: Buffer

  if (len < 126) {
    header = Buffer.alloc(6)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 0x80 | len
    maskKey.copy(header, 2)
  } else if (len < 65536) {
    header = Buffer.alloc(8)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 0x80 | 126
    header.writeUInt16BE(len, 2)
    maskKey.copy(header, 4)
  } else {
    header = Buffer.alloc(14)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 0x80 | 127
    header.writeBigUInt64BE(BigInt(len), 2)
    maskKey.copy(header, 10)
  }

  const masked = Buffer.allocUnsafe(len)
  for (let i = 0; i < len; i += 1) {
    masked[i] = payload[i]! ^ maskKey[i & 3]!
  }
  return Buffer.concat([header, masked])
}

function buildSpeechConfigMessage(): string {
  const timestamp = new Date().toUTCString()
  return (
    `X-Timestamp:${timestamp}\r\n` +
    `Content-Type:application/json; charset=utf-8\r\n` +
    `Path:speech.config\r\n\r\n` +
    JSON.stringify({
      context: {
        synthesis: {
          audio: {
            metadataoptions: {
              sentenceBoundaryEnabled: 'false',
              wordBoundaryEnabled: 'false'
            },
            outputFormat: OUTPUT_FORMAT
          }
        }
      }
    })
  )
}

function buildSsmlMessage(requestId: string, voice: string, text: string): string {
  const timestamp = new Date().toUTCString()
  const lang = voice.startsWith('en-GB') ? 'en-GB' : 'en-US'
  const ssml =
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang}'>` +
    `<voice name='${voice}'>` +
    `<prosody pitch='+0Hz' rate='+0%' volume='+0%'>${escapeXml(text)}</prosody>` +
    `</voice></speak>`

  return (
    `X-RequestId:${requestId}\r\n` +
    `Content-Type:application/ssml+xml\r\n` +
    `X-Timestamp:${timestamp}\r\n` +
    `Path:ssml\r\n\r\n` +
    ssml
  )
}

interface EdgeAttemptOutcome {
  buffer: Buffer | null
  retrySkewSec?: number
}

function openTlsSocket(
  proxy: ParsedHttpProxy | null,
  timeoutMs: number
): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    let settled = false
    let proxySock: Socket | null = null
    let tlsSock: TLSSocket | null = null

    const timer = setTimeout(() => {
      fail(new Error('Edge TTS TLS connect timeout'))
    }, timeoutMs)

    const cleanup = (): void => {
      clearTimeout(timer)
    }

    const fail = (err: Error): void => {
      if (settled) return
      settled = true
      cleanup()
      tlsSock?.destroy()
      proxySock?.destroy()
      reject(err)
    }

    const succeed = (sock: TLSSocket): void => {
      if (settled) {
        sock.destroy()
        return
      }
      settled = true
      cleanup()
      resolve(sock)
    }

    if (proxy) {
      proxySock = netConnect(proxy.port, proxy.host, () => {
        proxySock?.write(
          `CONNECT ${EDGE_HOST}:${EDGE_PORT} HTTP/1.1\r\n` +
            `Host: ${EDGE_HOST}:${EDGE_PORT}\r\n` +
            `Connection: keep-alive\r\n\r\n`
        )
      })

      let connectBuf = ''
      const onProxyData = (chunk: Buffer): void => {
        connectBuf += chunk.toString('latin1')
        const idx = connectBuf.indexOf('\r\n\r\n')
        if (idx < 0) return
        proxySock?.off('data', onProxyData)
        const statusLine = connectBuf.slice(0, connectBuf.indexOf('\r\n'))
        if (!statusLine.includes(' 200 ')) {
          fail(new Error(`Proxy CONNECT failed: ${statusLine}`))
          return
        }
        tlsSock = tlsConnect(
          {
            socket: proxySock!,
            servername: EDGE_HOST
          },
          () => succeed(tlsSock!)
        )
        tlsSock.on('error', (err) => fail(err))
      }

      proxySock.on('data', onProxyData)
      proxySock.on('error', (err) => fail(err))
      proxySock.on('close', () => fail(new Error('Proxy closed before CONNECT')))
    } else {
      tlsSock = tlsConnect(
        {
          host: EDGE_HOST,
          port: EDGE_PORT,
          servername: EDGE_HOST
        },
        () => succeed(tlsSock!)
      )
      tlsSock.on('error', (err) => fail(err))
    }
  })
}

async function runEdgeAttempt(
  text: string,
  voice: string,
  proxy: ParsedHttpProxy | null,
  clockSkewSec: number,
  timeoutMs: number
): Promise<EdgeAttemptOutcome> {
  const startedAt = Date.now()
  const sock = await openTlsSocket(proxy, Math.min(timeoutMs, 2400))

  return new Promise((resolve) => {
    let settled = false
    let upgraded = false
    let rxBuf: Buffer = Buffer.alloc(0)
    const audioChunks: Buffer[] = []
    let fragOpcode = 0
    let fragParts: Buffer[] = []

    const remainingMs = Math.max(800, timeoutMs - (Date.now() - startedAt))
    const timer = setTimeout(() => {
      finish({ buffer: null })
    }, remainingMs)

    const finish = (outcome: EdgeAttemptOutcome): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        sock.destroy()
      } catch {
        // ignore
      }
      resolve(outcome)
    }

    const handleFrame = (opcode: number, payload: Buffer): void => {
      if (opcode === 0x8) {
        // Close
        const combined = audioChunks.length > 0 ? Buffer.concat(audioChunks) : null
        finish({ buffer: combined && isValidAudioBuffer(combined) ? combined : null })
        return
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        try {
          sock.write(buildWsClientFrame(payload, 0xa))
        } catch {
          // ignore
        }
        return
      }
      if (opcode === 0x1) {
        const msg = payload.toString('utf8')
        if (msg.includes('Path:turn.end')) {
          const combined = audioChunks.length > 0 ? Buffer.concat(audioChunks) : null
          finish({ buffer: combined && isValidAudioBuffer(combined) ? combined : null })
        }
        return
      }
      if (opcode === 0x2) {
        // 二进制消息格式：前 2 字节大端头长度 + ASCII 头 + 音频负载
        if (payload.length < 2) return
        const headerLen = payload.readUInt16BE(0)
        const dataOffset = 2 + headerLen
        if (dataOffset < payload.length) {
          const headerText = payload.subarray(2, dataOffset).toString('utf8')
          if (headerText.includes('Path:audio')) {
            audioChunks.push(Buffer.from(payload.subarray(dataOffset)))
          }
        }
      }
    }

    const drainFrames = (): void => {
      while (rxBuf.length >= 2) {
        const b0 = rxBuf[0]!
        const b1 = rxBuf[1]!
        const fin = (b0 & 0x80) !== 0
        const opcode = b0 & 0x0f
        const masked = (b1 & 0x80) !== 0
        let payloadLen = b1 & 0x7f
        let offset = 2

        if (payloadLen === 126) {
          if (rxBuf.length < 4) return
          payloadLen = rxBuf.readUInt16BE(2)
          offset = 4
        } else if (payloadLen === 127) {
          if (rxBuf.length < 10) return
          const bigLen = rxBuf.readBigUInt64BE(2)
          if (bigLen > BigInt(8 * 1024 * 1024)) {
            finish({ buffer: null })
            return
          }
          payloadLen = Number(bigLen)
          offset = 10
        }

        const maskLen = masked ? 4 : 0
        const frameTotal = offset + maskLen + payloadLen
        if (rxBuf.length < frameTotal) return

        let payload = rxBuf.subarray(offset + maskLen, frameTotal)
        if (masked) {
          const maskKey = rxBuf.subarray(offset, offset + 4)
          const unmasked = Buffer.allocUnsafe(payloadLen)
          for (let i = 0; i < payloadLen; i += 1) {
            unmasked[i] = payload[i]! ^ maskKey[i & 3]!
          }
          payload = unmasked
        }

        rxBuf = rxBuf.subarray(frameTotal)

        if (opcode >= 0x8) {
          handleFrame(opcode, payload)
          if (settled) return
          continue
        }

        if (opcode !== 0) {
          fragOpcode = opcode
          fragParts = [payload]
        } else if (fragOpcode !== 0) {
          fragParts.push(payload)
        }

        if (fin && fragOpcode !== 0) {
          const fullPayload = fragParts.length === 1 ? fragParts[0]! : Buffer.concat(fragParts)
          const finalOp = fragOpcode
          fragOpcode = 0
          fragParts = []
          handleFrame(finalOp, fullPayload)
          if (settled) return
        }
      }
    }

    const requestId = randomUUID().replace(/-/g, '')
    const secMsGec = generateSecMsGec(clockSkewSec)
    const muid = randomBytes(16).toString('hex').toUpperCase()
    const wsKey = randomBytes(16).toString('base64')
    const path =
      `/consumer/speech/synthesize/readaloud/edge/v1` +
      `?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
      `&ConnectionId=${requestId}` +
      `&Sec-MS-GEC=${secMsGec}` +
      `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`

    const handshake = [
      `GET ${path} HTTP/1.1`,
      `Host: ${EDGE_HOST}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${wsKey}`,
      'Sec-WebSocket-Version: 13',
      'Pragma: no-cache',
      'Cache-Control: no-cache',
      'Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
      `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR}.0.0.0`,
      `Cookie: muid=${muid};`,
      '',
      ''
    ].join('\r\n')

    sock.on('data', (chunk: Buffer) => {
      rxBuf = rxBuf.length === 0 ? chunk : Buffer.concat([rxBuf, chunk])

      if (!upgraded) {
        const sepIdx = rxBuf.indexOf('\r\n\r\n')
        if (sepIdx < 0) return

        const headText = rxBuf.subarray(0, sepIdx).toString('latin1')
        const statusLine = headText.split('\r\n')[0] ?? ''

        if (!statusLine.includes(' 101 ')) {
          if (statusLine.includes(' 403 ')) {
            const dateMatch = /^date:\s*(.+)$/im.exec(headText)
            if (dateMatch) {
              const serverMs = Date.parse(dateMatch[1]!.trim())
              if (Number.isFinite(serverMs)) {
                const skew = Math.floor(serverMs / 1000) - Math.floor(Date.now() / 1000)
                if (Math.abs(skew - clockSkewSec) >= 60) {
                  finish({ buffer: null, retrySkewSec: skew })
                  return
                }
              }
            }
          }
          finish({ buffer: null })
          return
        }

        upgraded = true
        rxBuf = rxBuf.subarray(sepIdx + 4)

        try {
          sock.write(buildWsClientFrame(Buffer.from(buildSpeechConfigMessage(), 'utf8'), 0x1))
          sock.write(buildWsClientFrame(Buffer.from(buildSsmlMessage(requestId, voice, text), 'utf8'), 0x1))
        } catch {
          finish({ buffer: null })
          return
        }
      }

      drainFrames()
    })

    sock.on('error', () => finish({ buffer: null }))
    sock.on('close', () => {
      const combined = audioChunks.length > 0 ? Buffer.concat(audioChunks) : null
      finish({ buffer: combined && isValidAudioBuffer(combined) ? combined : null })
    })

    try {
      sock.write(handshake)
    } catch {
      finish({ buffer: null })
    }
  })
}

/**
 * Microsoft Edge Read Aloud Neural TTS（零第三方依赖纯 Node TLS/WS 实现，自动适配系统代理与时钟偏移）。
 */
export async function synthesizeWithEdgeNeural(
  req: TtsSynthesizeRequest
): Promise<TtsSynthesizeResult | null> {
  const voice = resolveEdgeVoice(req.accent, req.voice)
  const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const proxy = await resolveHttpProxyForUrl(`https://${EDGE_HOST}/`)

  const first = await runEdgeAttempt(req.text, voice, proxy, cachedClockSkewSec, timeoutMs)
  if (first.buffer) {
    return {
      buffer: first.buffer,
      source: 'online-neural',
      provider: 'edge-neural',
      voiceTag: voice
    }
  }

  if (typeof first.retrySkewSec === 'number') {
    cachedClockSkewSec = first.retrySkewSec
    const second = await runEdgeAttempt(req.text, voice, proxy, cachedClockSkewSec, timeoutMs)
    if (second.buffer) {
      return {
        buffer: second.buffer,
        source: 'online-neural',
        provider: 'edge-neural',
        voiceTag: voice
      }
    }
  }

  return null
}
