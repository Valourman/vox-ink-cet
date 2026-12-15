import { cleanApiKey } from '../../../../shared/key-sanitizer'
import { settingsRepo } from '../../../db/repositories/settings.repository'
import { isLocalEndpoint } from '../../llm/openai.provider'
import {
  fetchAudioBufferWithProxy,
  type TtsSynthesizeRequest,
  type TtsSynthesizeResult
} from './types'

const DEFAULT_TIMEOUT_MS = 5000
const DEFAULT_OPENAI_TTS_MODEL = 'tts-1'
const ALLOWED_OPENAI_VOICES = new Set([
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse'
])

export const OPENAI_TTS_VOICES = [
  { id: 'alloy', label: 'Alloy（均衡自然）' },
  { id: 'nova', label: 'Nova（清亮女声）' },
  { id: 'shimmer', label: 'Shimmer（柔和女声）' },
  { id: 'echo', label: 'Echo（沉稳男声）' },
  { id: 'fable', label: 'Fable（叙事英伦感）' },
  { id: 'onyx', label: 'Onyx（低沉播音）' }
] as const

function resolveOpenAiVoice(accent: 'us' | 'uk', requested?: string): string {
  const normalized = requested?.trim().toLowerCase()
  if (normalized && ALLOWED_OPENAI_VOICES.has(normalized)) {
    return normalized
  }
  return accent === 'uk' ? 'fable' : 'alloy'
}

/**
 * 可选 OpenAI 兼容 `/audio/speech` TTS（复用用户已在设置中配置的 AI 凭证）。
 */
export async function synthesizeWithOpenAiTts(
  req: TtsSynthesizeRequest
): Promise<TtsSynthesizeResult | null> {
  let baseUrl: string
  let apiKey: string
  try {
    const creds = settingsRepo.getAiCredentials()
    baseUrl = creds.baseUrl?.trim() || ''
    apiKey = cleanApiKey(creds.apiKey || '')
  } catch {
    return null
  }

  if (!baseUrl) return null
  if (!apiKey && !isLocalEndpoint(baseUrl)) return null
  if (apiKey && /[^\x20-\x7e]/.test(apiKey)) return null

  let endpoint: string
  try {
    const parsed = new URL(baseUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    const cleanPath = parsed.pathname.replace(/\/chat\/completions\/?$/i, '').replace(/\/+$/, '')
    parsed.pathname = `${cleanPath}/audio/speech`
    parsed.search = ''
    parsed.hash = ''
    endpoint = parsed.toString()
  } catch {
    return null
  }
  const voice = resolveOpenAiVoice(req.accent, req.voice)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`
  }

  const buf = await fetchAudioBufferWithProxy(endpoint, {
    method: 'POST',
    timeoutMs: req.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    headers,
    body: JSON.stringify({
      model: DEFAULT_OPENAI_TTS_MODEL,
      input: req.text,
      voice,
      response_format: 'mp3'
    })
  })
  if (!buf) return null

  return {
    buffer: buf,
    source: 'online-neural',
    provider: 'openai-tts',
    voiceTag: voice
  }
}
