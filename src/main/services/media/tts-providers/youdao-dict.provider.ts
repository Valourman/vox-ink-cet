import {
  DEFAULT_BROWSER_UA,
  fetchAudioBufferWithProxy,
  type TtsSynthesizeRequest,
  type TtsSynthesizeResult
} from './types'

const DEFAULT_TIMEOUT_MS = 2500

/**
 * 有道词典发音接口：专供单词与短语真人录音（uk=1, us=2）。
 * 不用于完整英文例句（有道对未收录例句返回 HTTP 500）。
 */
export async function synthesizeWithYoudaoDict(
  req: TtsSynthesizeRequest
): Promise<TtsSynthesizeResult | null> {
  const voiceType = req.accent === 'uk' ? 1 : 2
  const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(req.text)}&type=${voiceType}`
  const buf = await fetchAudioBufferWithProxy(url, {
    timeoutMs: req.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    headers: {
      'User-Agent': DEFAULT_BROWSER_UA
    }
  })
  if (!buf) return null

  return {
    buffer: buf,
    source: 'online-dict',
    provider: 'youdao-dict',
    voiceTag: 'youdao'
  }
}
