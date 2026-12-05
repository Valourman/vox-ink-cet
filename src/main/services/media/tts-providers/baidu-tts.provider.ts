import {
  DEFAULT_BROWSER_UA,
  fetchAudioBufferWithProxy,
  isValidAudioBuffer,
  splitTextIntoChunks,
  stripMp3Id3v2,
  type TtsSynthesizeRequest,
  type TtsSynthesizeResult
} from './types'

const CHUNK_MAX_CHARS = 260
const CHUNK_TIMEOUT_MS = 3500

async function fetchBaiduChunkOnce(
  chunk: string,
  lan: 'en' | 'uk',
  timeoutMs: number
): Promise<Buffer | null> {
  const url = `https://fanyi.baidu.com/gettts?lan=${lan}&text=${encodeURIComponent(chunk)}&spd=3&source=web`
  return fetchAudioBufferWithProxy(url, {
    timeoutMs,
    headers: {
      'User-Agent': DEFAULT_BROWSER_UA,
      Referer: 'https://fanyi.baidu.com/'
    }
  })
}

async function fetchBaiduChunk(
  chunk: string,
  lan: 'en' | 'uk',
  timeoutMs: number
): Promise<Buffer | null> {
  try {
    const first = await fetchBaiduChunkOnce(chunk, lan, timeoutMs)
    if (first) return first
  } catch {
    // 百度翻译偶发单次连接复位，允许短重试一次
  }
  try {
    return await fetchBaiduChunkOnce(chunk, lan, timeoutMs)
  } catch {
    return null
  }
}

/**
 * 百度翻译在线 TTS（国内直连稳定、免代理免 Key，支持美音 lan=en 与英音 lan=uk，超长句自动分片）。
 */
export async function synthesizeWithBaiduTts(
  req: TtsSynthesizeRequest
): Promise<TtsSynthesizeResult | null> {
  const lan = req.accent === 'uk' ? 'uk' : 'en'
  const chunks = splitTextIntoChunks(req.text, CHUNK_MAX_CHARS)
  if (chunks.length === 0) return null

  const timeoutMs = req.timeoutMs ?? CHUNK_TIMEOUT_MS
  const parts: Buffer[] = []

  for (let i = 0; i < chunks.length; i += 1) {
    const part = await fetchBaiduChunk(chunks[i]!, lan, timeoutMs)
    if (!part) return null
    parts.push(i === 0 ? part : stripMp3Id3v2(part))
  }

  const combined = parts.length === 1 ? parts[0]! : Buffer.concat(parts)
  if (!isValidAudioBuffer(combined)) return null

  return {
    buffer: combined,
    source: 'online-tts',
    provider: 'baidu-tts',
    voiceTag: 'baidu'
  }
}
