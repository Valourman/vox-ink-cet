import type { PronounceSentenceProvider } from '../../../../shared/types/domain'
import { synthesizeWithBaiduTts } from './baidu-tts.provider'
import { synthesizeWithEdgeNeural } from './edge-neural.provider'
import { synthesizeWithGoogleTts } from './google-tts.provider'
import { synthesizeWithOpenAiTts } from './openai-tts.provider'
import {
  type TtsProviderId,
  type TtsSynthesizeRequest,
  type TtsSynthesizeResult
} from './types'
import { synthesizeWithYoudaoDict } from './youdao-dict.provider'

export * from './types'
export { OPENAI_TTS_VOICES } from './openai-tts.provider'

type ProviderFn = (req: TtsSynthesizeRequest) => Promise<TtsSynthesizeResult | null>

const PROVIDER_HANDLERS: Record<TtsProviderId, ProviderFn> = {
  'youdao-dict': synthesizeWithYoudaoDict,
  'google-tts': synthesizeWithGoogleTts,
  'edge-neural': synthesizeWithEdgeNeural,
  'baidu-tts': synthesizeWithBaiduTts,
  'openai-tts': synthesizeWithOpenAiTts
}

interface CircuitConfig {
  failureThreshold: number
  cooldownMs: number
}

const CIRCUIT_CONFIGS: Record<TtsProviderId, CircuitConfig> = {
  // 境外/风控敏感源：单次失败或超时立即熔断 5 分钟，避免每次切句重复卡顿
  'google-tts': { failureThreshold: 1, cooldownMs: 5 * 60 * 1000 },
  'edge-neural': { failureThreshold: 1, cooldownMs: 5 * 60 * 1000 },
  'openai-tts': { failureThreshold: 1, cooldownMs: 3 * 60 * 1000 },
  // 国内直连高可用源：连续失败 2 次冷却 2 分钟
  'baidu-tts': { failureThreshold: 2, cooldownMs: 2 * 60 * 1000 },
  'youdao-dict': { failureThreshold: 2, cooldownMs: 2 * 60 * 1000 }
}

interface CircuitState {
  failures: number
  openUntilMs: number
}

const circuits = new Map<TtsProviderId, CircuitState>()

function isCircuitOpen(id: TtsProviderId, now = Date.now()): boolean {
  const st = circuits.get(id)
  if (!st || st.openUntilMs === 0) return false
  if (st.openUntilMs > now) return true
  // 冷却期满，复位计数进入半开探测
  st.failures = 0
  st.openUntilMs = 0
  return false
}

function recordProviderSuccess(id: TtsProviderId): void {
  circuits.delete(id)
}

function recordProviderFailure(id: TtsProviderId, now = Date.now()): void {
  const cfg = CIRCUIT_CONFIGS[id]
  const prev = circuits.get(id) ?? { failures: 0, openUntilMs: 0 }
  const nextFailures = prev.failures + 1
  const openUntilMs = nextFailures >= cfg.failureThreshold ? now + cfg.cooldownMs : 0
  circuits.set(id, { failures: nextFailures, openUntilMs })
}

export function resetTtsCircuits(): void {
  circuits.clear()
}

/**
 * 依据例句偏好引擎构造多源瀑布流顺序。
 *
 * 默认 `auto` 排序依据实测：
 * 1. google-tts：代理/海外环境下 ~1s 返回高清自然美/英 MP3，超 180 字符无缝分片；
 * 2. baidu-tts：国内无代理直连 0.6~1.6s 稳定返回美/英自然 MP3（当 Google 不通时熔断后零等待直走百度）；
 * 3. edge-neural：微软神经语音备援（若前两者均异常时兜底；用户也可显式置顶）。
 */
export function buildSentenceProviderOrder(
  preferred: PronounceSentenceProvider = 'auto'
): readonly TtsProviderId[] {
  switch (preferred) {
    case 'edge':
      return ['edge-neural', 'google-tts', 'baidu-tts']
    case 'google':
      return ['google-tts', 'baidu-tts', 'edge-neural']
    case 'baidu':
      return ['baidu-tts', 'google-tts', 'edge-neural']
    case 'ai':
      return ['openai-tts', 'google-tts', 'baidu-tts', 'edge-neural']
    case 'auto':
    default:
      return ['google-tts', 'baidu-tts', 'edge-neural']
  }
}

export function buildWordProviderOrder(
  sentencePreferred: PronounceSentenceProvider = 'auto'
): readonly TtsProviderId[] {
  return ['youdao-dict', ...buildSentenceProviderOrder(sentencePreferred)]
}

/**
 * 按顺序执行多源 TTS 瀑布流，自动跳过熔断中的上游；
 * 若某个上游是用户显式指定的首选项（allowProbeFirst = true），允许半开探测一次。
 */
export async function synthesizeViaWaterfall(
  order: readonly TtsProviderId[],
  req: TtsSynthesizeRequest,
  allowProbeFirst = false
): Promise<TtsSynthesizeResult | null> {
  for (let i = 0; i < order.length; i += 1) {
    const providerId = order[i]!
    const forceProbe = allowProbeFirst && i === 0

    if (!forceProbe && isCircuitOpen(providerId)) {
      continue
    }

    const handler = PROVIDER_HANDLERS[providerId]
    try {
      const result = await handler(req)
      if (result) {
        recordProviderSuccess(providerId)
        return result
      }
      recordProviderFailure(providerId)
    } catch {
      recordProviderFailure(providerId)
    }
  }

  return null
}
