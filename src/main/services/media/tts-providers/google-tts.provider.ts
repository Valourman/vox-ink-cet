import {
  DEFAULT_BROWSER_UA,
  fetchAudioBufferWithProxy,
  isValidAudioBuffer,
  splitTextIntoChunks,
  stripMp3Id3v2,
  type TtsSynthesizeRequest,
  type TtsSynthesizeResult
} from './types'

const CHUNK_MAX_CHARS = 180
const CHUNK_TIMEOUT_MS = 2800

async function fetchGoogleChunk(
  chunk: string,
  langTag: string,
  timeoutMs: number
): Promise<Buffer | null> {
  const url = `https://translate.googleapis.com/translate_tts?client=gtx&ie=UTF-8&tl=${encodeURIComponent(langTag)}&q=${encodeURIComponent(chunk)}`
  return fetchAudioBufferWithProxy(url, {
    timeoutMs,
    headers: {
      'User-Agent': DEFAULT_BROWSER_UA,
      Referer: 'https://translate.google.com/'
    }
  })
}

/**
 * Google Translate 自然 TTS（支持 en-US / en-GB，超 180 字符按标点智能分片并无缝拼接 MP3 帧）。
 */
export async function synthesizeWithGoogleTts(
  req: TtsSynthesizeRequest
): Promise<TtsSynthesizeResult | null> {
  const langTag = req.accent === 'uk' ? 'en-GB' : 'en-US'
  const chunks = splitTextIntoChunks(req.text, CHUNK_MAX_CHARS)
  if (chunks.length === 0) return null

  const timeoutMs = req.timeoutMs ?? CHUNK_TIMEOUT_MS
  const parts: Buffer[] = []

  for (let i = 0; i < chunks.length; i += 1) {
    const part = await fetchGoogleChunk(chunks[i]!, langTag, timeoutMs)
    if (!part) return null
    parts.push(i === 0 ? part : stripMp3Id3v2(part))
  }

  const combined = parts.length === 1 ? parts[0]! : Buffer.concat(parts)
  if (!isValidAudioBuffer(combined)) return null

  return {
    buffer: combined,
    source: 'online-tts',
    provider: 'google-tts',
    voiceTag: 'google'
  }
}
