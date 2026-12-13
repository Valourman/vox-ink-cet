/**
 * 词汇与例句发音播放引擎（分流双引擎：词典真人/多源自然 TTS 磁盘缓存 + Web Speech API 离线兜底）
 *
 * 1. `hybrid` 模式区分 `kind: 'word' | 'sentence'`：
 *    - 单词/短语优先有道真人录音，失败走多源自然 TTS 兜底；
 *    - 例句直接走多源自然 TTS 瀑布流（Google / 百度 / Edge Neural / 可选 AI TTS，含熔断冷却与系统代理适配）；
 *    - 解析结果经内存 LRU（上限 500）与主进程 v2 命名空间磁盘缓存复用，使用单例 `HTMLAudioElement` 播放（支持 0.7x–1.3x 变速不变调）；
 * 2. 若离线、超时或 `<audio>` 报错，无缝降级为 Web Speech API，并在 playback 状态中标明 `source: 'offline'`；
 * 3. 支持 1/2/3 遍连播（遍间 420ms）、请求序号（requestSeq）防串音中断、以及超时守卫确保白噪音闪避必归位。
 */
import { swallow } from '@shared/swallow'
import type {
  PronounceAccent,
  PronounceEngineMode,
  PronounceKind,
  PronounceSentenceProvider
} from '@shared/types/domain'
import {
  MAX_VOCAB_PRONOUNCE_RATE,
  MIN_VOCAB_PRONOUNCE_RATE,
  useSettingsStore
} from '../stores/settings.store'
import { setForegroundAudioActive } from './audio-ducking'

export interface SpeakOptions {
  /** 指定口音（不传则跟随全局 settings.vocabPronounceAccent） */
  accent?: PronounceAccent
  /** 指定音源模式（不传则跟随全局 settings.vocabPronounceEngine） */
  engine?: PronounceEngineMode
  /** 指定例句在线 TTS 偏好源（不传则跟随全局 settings.vocabSentenceProvider） */
  provider?: PronounceSentenceProvider
  /** 指定在线神经音色（不传则跟随全局对应音色设置） */
  onlineVoice?: string
  /** 语速 0.7 ~ 1.3（不传则跟随全局 settings.vocabPronounceRate） */
  rate?: number
  /** 连播次数 1 / 2 / 3（单词不传跟随全局设置，例句默认 1） */
  repeat?: 1 | 2 | 3
  /** 指定离线系统音色 URI 或名称（不传则跟随对应口音设置） */
  voiceURI?: string
  /** 自动播放短窗口去重 key（手动重播请勿传） */
  dedupeKey?: string
}

export type SpeakUSOptions = SpeakOptions

export interface PronouncePlaybackState {
  playing: boolean
  loading: boolean
  text: string | null
  accent: PronounceAccent | null
  kind: PronounceKind | null
  /** 实际播放来源：cache 本地磁盘缓存 / online 在线合成 / offline 系统离线语音 */
  source: 'cache' | 'online' | 'offline' | null
  /** 实际命中的上游标识（如 'youdao-dict' | 'google-tts' | 'baidu-tts' | 'edge-neural' | 'openai-tts' | 'webspeech'） */
  provider: string | null
}

export interface PronounceFallbackEvent {
  text: string
  accent: PronounceAccent
  kind: PronounceKind
}

export const SENTENCE_PROVIDER_OPTIONS: ReadonlyArray<{
  value: PronounceSentenceProvider
  label: string
  shortLabel: string
  hint: string
}> = [
  {
    value: 'auto',
    label: '智能优选（推荐）',
    shortLabel: '智能',
    hint: '按网络环境自动选择最稳自然语音并缓存，遇超时自动熔断切换'
  },
  {
    value: 'google',
    label: 'Google 自然语音',
    shortLabel: 'Google',
    hint: '清晰自然的美/英长句朗读，超长句自动无感分片拼接'
  },
  {
    value: 'baidu',
    label: '百度自然语音（国内直连）',
    shortLabel: '百度',
    hint: '无需代理国内直连稳定可用，支持美式与英式整句朗读'
  },
  {
    value: 'edge',
    label: '微软神经语音（Neural）',
    shortLabel: '微软',
    hint: '主播级神经网络音色（可选男女声），若当前网络不可达将自动切换备源'
  },
  {
    value: 'ai',
    label: 'AI 语音（复用 AI 配置）',
    shortLabel: 'AI',
    hint: '调用「AI 配置」中兼容 OpenAI 的 /audio/speech 接口，失败自动降级'
  }
]

export const EDGE_NEURAL_VOICE_OPTIONS: ReadonlyArray<{
  value: string
  label: string
  accent: PronounceAccent
}> = [
  { value: 'en-US-AriaNeural', label: 'Aria（美式女声·自然）', accent: 'us' },
  { value: 'en-US-AndrewNeural', label: 'Andrew（美式男声·播音）', accent: 'us' },
  { value: 'en-US-JennyNeural', label: 'Jenny（美式女声·亲和）', accent: 'us' },
  { value: 'en-US-GuyNeural', label: 'Guy（美式男声·新闻）', accent: 'us' },
  { value: 'en-GB-SoniaNeural', label: 'Sonia（英式女声·自然）', accent: 'uk' },
  { value: 'en-GB-RyanNeural', label: 'Ryan（英式男声·清晰）', accent: 'uk' },
  { value: 'en-GB-LibbyNeural', label: 'Libby（英式女声·柔和）', accent: 'uk' }
]

export const AI_TTS_VOICE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'alloy', label: 'Alloy（均衡自然）' },
  { value: 'nova', label: 'Nova（清亮女声）' },
  { value: 'shimmer', label: 'Shimmer（柔和女声）' },
  { value: 'echo', label: 'Echo（沉稳男声）' },
  { value: 'fable', label: 'Fable（叙事英伦感）' },
  { value: 'onyx', label: 'Onyx（低沉播音）' }
]

export const SAMPLE_SENTENCE_FOR_PREVIEW =
  'Consistent daily practice makes your listening skills remarkably sharper.'

const VOICES_WAIT_TIMEOUT_MS = 220
const CANCEL_SETTLE_DELAY_MS = 32
const AUTO_DEDUPE_WINDOW_MS = 450
const REPEAT_GAP_MS = 420
const AUDIO_URL_CACHE_MAX = 500
const ONLINE_TEXT_MAX_LEN = 500
const PLAYBACK_GUARD_MIN_MS = 10000
const PLAYBACK_GUARD_MAX_MS = 35000

const IDLE_STATE: PronouncePlaybackState = {
  playing: false,
  loading: false,
  text: null,
  accent: null,
  kind: null,
  source: null,
  provider: null
}

interface CachedAudioEntry {
  audioUrl: string
  provider: string | null
}

const audioUrlCache = new Map<string, CachedAudioEntry>()
const voiceListeners = new Set<() => void>()
const stateListeners = new Set<(state: PronouncePlaybackState) => void>()
const fallbackListeners = new Set<(event: PronounceFallbackEvent) => void>()

let cachedVoices: SpeechSynthesisVoice[] = []
let voicesListenerBound = false
let speakRequestSeq = 0
let activeUtterance: SpeechSynthesisUtterance | null = null
let sharedAudio: HTMLAudioElement | null = null
let activeCancelHook: (() => void) | null = null
let safetyGuardTimer: number | null = null
let currentState: PronouncePlaybackState = IDLE_STATE

let lastAutoKey = ''
let lastAutoAt = 0

function setPlaybackState(next: PronouncePlaybackState): void {
  if (
    currentState.playing === next.playing &&
    currentState.loading === next.loading &&
    currentState.text === next.text &&
    currentState.accent === next.accent &&
    currentState.kind === next.kind &&
    currentState.source === next.source &&
    currentState.provider === next.provider
  ) {
    return
  }
  currentState = next
  for (const listener of stateListeners) {
    try {
      listener(currentState)
    } catch {
      // 忽略订阅方异常
    }
  }
}

export function getPronounceState(): PronouncePlaybackState {
  return currentState
}

export function subscribePronounceState(cb: (state: PronouncePlaybackState) => void): () => void {
  stateListeners.add(cb)
  return () => {
    stateListeners.delete(cb)
  }
}

/** 订阅“混合模式在线音源失败、自动降级至系统离线语音”事件（用于轻提示） */
export function subscribePronounceFallback(
  cb: (event: PronounceFallbackEvent) => void
): () => void {
  fallbackListeners.add(cb)
  return () => {
    fallbackListeners.delete(cb)
  }
}

function notifyFallback(event: PronounceFallbackEvent): void {
  for (const listener of fallbackListeners) {
    try {
      listener(event)
    } catch {
      // ignore
    }
  }
}

function getSynth(): SpeechSynthesis | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null
  return window.speechSynthesis
}

function normalizeLang(lang: string): string {
  return lang.trim().replace(/_/g, '-').toLowerCase()
}

function normalizeText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

function clampRate(raw: number): number {
  if (!Number.isFinite(raw)) return 0.95
  const clamped = Math.max(MIN_VOCAB_PRONOUNCE_RATE, Math.min(MAX_VOCAB_PRONOUNCE_RATE, raw))
  return Math.round(clamped * 100) / 100
}

function resolveOnlineVoiceForSettings(
  provider: PronounceSentenceProvider,
  accent: PronounceAccent,
  explicitVoice?: string
): string | undefined {
  if (explicitVoice?.trim()) return explicitVoice.trim()
  const settings = useSettingsStore.getState()
  if (provider === 'edge') {
    return accent === 'uk' ? settings.vocabNeuralVoiceUK : settings.vocabNeuralVoiceUS
  }
  if (provider === 'ai') {
    return settings.vocabAiTtsVoice
  }
  return undefined
}

function cacheKeyOf(
  text: string,
  accent: PronounceAccent,
  kind: PronounceKind,
  provider: PronounceSentenceProvider,
  voice?: string
): string {
  if (kind === 'word') {
    return `word:${accent}:${text.toLowerCase()}`
  }
  const voiceKey = provider === 'edge' || provider === 'ai' ? (voice ?? '').toLowerCase() : ''
  return `sentence:${accent}:${provider}:${voiceKey}:${text.toLowerCase()}`
}

function getCachedAudio(key: string): CachedAudioEntry | null {
  const hit = audioUrlCache.get(key)
  if (!hit) return null
  // LRU 刷新
  audioUrlCache.delete(key)
  audioUrlCache.set(key, hit)
  return hit
}

function setCachedAudio(key: string, entry: CachedAudioEntry): void {
  if (audioUrlCache.has(key)) {
    audioUrlCache.delete(key)
  } else if (audioUrlCache.size >= AUDIO_URL_CACHE_MAX) {
    const oldestKey = audioUrlCache.keys().next().value
    if (oldestKey !== undefined) {
      audioUrlCache.delete(oldestKey)
    }
  }
  audioUrlCache.set(key, entry)
}

export function clearMemoryPronounceCache(): void {
  audioUrlCache.clear()
}

function notifyVoicesChanged(): void {
  for (const listener of voiceListeners) {
    try {
      listener()
    } catch {
      // 忽略订阅方异常
    }
  }
}

function refreshVoicesCache(): SpeechSynthesisVoice[] {
  const synth = getSynth()
  if (!synth) return []
  try {
    const list = synth.getVoices?.() ?? []
    if (list.length > 0) {
      cachedVoices = list
    }
  } catch {
    // 忽略部分受限环境异常
  }
  return cachedVoices
}

function ensureVoicesListener(): void {
  if (voicesListenerBound) return
  const synth = getSynth()
  if (!synth) return
  voicesListenerBound = true

  const onVoicesChanged = (): void => {
    refreshVoicesCache()
    notifyVoicesChanged()
  }

  try {
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', onVoicesChanged)
    } else {
      synth.onvoiceschanged = onVoicesChanged
    }
  } catch {
    // 忽略事件绑定失败
  }

  refreshVoicesCache()
}

export function subscribeVoices(cb: () => void): () => void {
  ensureVoicesListener()
  voiceListeners.add(cb)
  return () => {
    voiceListeners.delete(cb)
  }
}

/**
 * 为候选英语语音按口音（en-US / en-GB）打分，返回 -1 表示非英语语音或不符合本地要求。
 */
function scoreVoice(
  voice: SpeechSynthesisVoice,
  accent: PronounceAccent,
  localOnly: boolean
): number {
  if (localOnly && !voice.localService) return -1

  const lang = normalizeLang(voice.lang)
  const name = voice.name.toLowerCase()
  const isEnglish = lang === 'en' || lang.startsWith('en-')
  if (!isEnglish) return -1

  const isExactUS = lang === 'en-us' || lang.startsWith('en-us-')
  const isNamedUS = /\bunited states\b|\bus english\b|\(us\)|\bamerican\b/.test(name)
  const isExactGB = lang === 'en-gb' || lang.startsWith('en-gb-')
  const isNamedGB =
    /\bunited kingdom\b|\buk english\b|\(uk\)|\bbritish\b|\bgreat britain\b/.test(name)

  let score = 0
  if (accent === 'us') {
    if (isExactUS) score += 1000
    else if (isNamedUS) score += 850
    else score += 100

    if (isExactUS || isNamedUS) {
      if (name.includes('natural')) score += 360
      if (
        /\b(aria|jenny|guy|emma|andrew|brian|ava|steffan|michelle|christopher|eric|roger|ana|davis)\b/.test(
          name
        )
      ) {
        score += 280
      }
      if (name.includes('google us english')) score += 260
      if (/\b(samantha|alex|allison|nicky|aaron)\b/.test(name)) score += 230
      if (/\b(zira|david|mark)\b/.test(name)) score += 210
    }
  } else {
    if (isExactGB) score += 1000
    else if (isNamedGB) score += 850
    else score += 100

    if (isExactGB || isNamedGB) {
      if (name.includes('natural')) score += 360
      if (
        /\b(sonia|ryan|libby|maisie|abbi|alfie|bella|elliot|ethan|hollie|noah|oliver|olivia|thomas)\b/.test(
          name
        )
      ) {
        score += 280
      }
      if (name.includes('google uk english')) score += 260
      if (/\b(daniel|kate|serena|hazel|george|susan)\b/.test(name)) score += 210
    }
  }

  if (voice.localService) score += 50
  if (voice.default) score += 10

  return score
}

/**
 * 列出系统可用的英语语音；若传入口音且存在对应地区语音，则优先返回该地区语音。
 */
export function listEnglishVoices(accent?: PronounceAccent): SpeechSynthesisVoice[] {
  ensureVoicesListener()
  const voices = refreshVoicesCache()
  const english = voices.filter((v) => {
    const lang = normalizeLang(v.lang)
    return lang === 'en' || lang.startsWith('en-')
  })

  if (!accent) {
    return [...english].sort((a, b) => a.name.localeCompare(b.name, 'en'))
  }

  const dialectMatched = english.filter((v) => {
    const lang = normalizeLang(v.lang)
    const name = v.name.toLowerCase()
    if (accent === 'us') {
      return (
        lang === 'en-us' ||
        lang.startsWith('en-us-') ||
        /\bunited states\b|\bus english\b|\(us\)|\bamerican\b/.test(name)
      )
    }
    return (
      lang === 'en-gb' ||
      lang.startsWith('en-gb-') ||
      /\bunited kingdom\b|\buk english\b|\(uk\)|\bbritish\b|\bgreat britain\b/.test(name)
    )
  })

  const pool = dialectMatched.length > 0 ? dialectMatched : english
  return [...pool].sort((a, b) => scoreVoice(b, accent, false) - scoreVoice(a, accent, false))
}

function pickBestVoice(
  voices: readonly SpeechSynthesisVoice[],
  accent: PronounceAccent,
  preferredVoiceURI?: string,
  localOnly = false
): SpeechSynthesisVoice | null {
  const preferred = preferredVoiceURI?.trim()
  if (preferred) {
    const matched = voices.find((v) => v.voiceURI === preferred || v.name === preferred)
    if (matched && (!localOnly || matched.localService)) {
      return matched
    }
  }

  let best: SpeechSynthesisVoice | null = null
  let bestScore = -1
  for (const voice of voices) {
    const s = scoreVoice(voice, accent, localOnly)
    if (s > bestScore) {
      bestScore = s
      best = voice
    }
  }
  return best
}

function clearSafetyGuard(): void {
  if (safetyGuardTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(safetyGuardTimer)
    safetyGuardTimer = null
  }
}

function armSafetyGuard(text: string, requestSeq: number): void {
  clearSafetyGuard()
  if (typeof window === 'undefined') return
  const timeoutMs = Math.min(
    PLAYBACK_GUARD_MAX_MS,
    Math.max(PLAYBACK_GUARD_MIN_MS, text.length * 220)
  )
  safetyGuardTimer = window.setTimeout(() => {
    safetyGuardTimer = null
    if (requestSeq !== speakRequestSeq) return
    stopPronunciation()
  }, timeoutMs)
}

function getSharedAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null
  if (!sharedAudio) {
    sharedAudio = new Audio()
    sharedAudio.preload = 'auto'
  }
  return sharedAudio
}

function stopAudioElement(): void {
  if (!sharedAudio) return
  sharedAudio.onended = null
  sharedAudio.onerror = null
  try {
    sharedAudio.pause()
    sharedAudio.currentTime = 0
  } catch {
    // 忽略音频元素状态异常
  }
}

function waitVoicesReady(synth: SpeechSynthesis): Promise<void> {
  if (refreshVoicesCache().length > 0) return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const hasEventTarget = typeof synth.addEventListener === 'function'

    const finish = (): void => {
      if (settled) return
      settled = true
      window.clearTimeout(waitTimer)
      if (hasEventTarget) {
        try {
          synth.removeEventListener('voiceschanged', onVoicesReady)
        } catch {
          // ignore
        }
      }
      resolve()
    }

    const onVoicesReady = (): void => {
      if (refreshVoicesCache().length > 0) finish()
    }

    const waitTimer = window.setTimeout(finish, VOICES_WAIT_TIMEOUT_MS)
    if (hasEventTarget) {
      try {
        synth.addEventListener('voiceschanged', onVoicesReady)
      } catch {
        // ignore
      }
    }
  })
}

function waitMs(ms: number, requestSeq: number): Promise<boolean> {
  if (requestSeq !== speakRequestSeq) return Promise.resolve(false)
  return new Promise((resolve) => {
    const prevCancel = activeCancelHook
    const timer = window.setTimeout(() => {
      if (activeCancelHook === cancel) activeCancelHook = null
      resolve(requestSeq === speakRequestSeq)
    }, ms)
    const cancel = (): void => {
      window.clearTimeout(timer)
      if (activeCancelHook === cancel) activeCancelHook = null
      resolve(false)
    }
    prevCancel?.()
    activeCancelHook = cancel
  })
}

function playAudioUrlOnce(
  audioUrl: string,
  rate: number,
  requestSeq: number
): Promise<'ok' | 'error' | 'aborted'> {
  if (requestSeq !== speakRequestSeq) return Promise.resolve('aborted')
  const audio = getSharedAudio()
  if (!audio) return Promise.resolve('error')

  return new Promise((resolve) => {
    let settled = false
    const finish = (status: 'ok' | 'error' | 'aborted'): void => {
      if (settled) return
      settled = true
      audio.onended = null
      audio.onerror = null
      if (activeCancelHook === cancel) activeCancelHook = null
      resolve(status)
    }

    const cancel = (): void => {
      stopAudioElement()
      finish('aborted')
    }
    activeCancelHook?.()
    activeCancelHook = cancel

    stopAudioElement()
    audio.src = audioUrl
    audio.playbackRate = rate
    const pitchedAudio = audio as HTMLAudioElement & {
      preservesPitch?: boolean
      webkitPreservesPitch?: boolean
    }
    if ('preservesPitch' in pitchedAudio) {
      pitchedAudio.preservesPitch = true
    }
    if ('webkitPreservesPitch' in pitchedAudio) {
      pitchedAudio.webkitPreservesPitch = true
    }

    audio.onended = () => {
      finish(requestSeq === speakRequestSeq ? 'ok' : 'aborted')
    }
    audio.onerror = () => {
      finish(requestSeq === speakRequestSeq ? 'error' : 'aborted')
    }

    try {
      const playPromise = audio.play()
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          finish(requestSeq === speakRequestSeq ? 'error' : 'aborted')
        })
      }
    } catch {
      finish(requestSeq === speakRequestSeq ? 'error' : 'aborted')
    }
  })
}

async function playWebSpeechOnce(
  text: string,
  accent: PronounceAccent,
  rate: number,
  preferredVoiceURI: string | undefined,
  requestSeq: number,
  localFallbackOnly = false
): Promise<boolean> {
  if (requestSeq !== speakRequestSeq) return false
  const synth = getSynth()
  if (!synth) return false

  ensureVoicesListener()
  await waitVoicesReady(synth)
  if (requestSeq !== speakRequestSeq) return false

  const hadActiveSpeech = Boolean(synth.speaking || synth.pending)
  try {
    if (hadActiveSpeech) {
      synth.cancel()
    }
  } catch {
    // 忽略 cancel 异常
  }

  if (hadActiveSpeech) {
    const ok = await waitMs(CANCEL_SETTLE_DELAY_MS, requestSeq)
    if (!ok) return false
  }

  const voices = refreshVoicesCache()
  const voice = pickBestVoice(voices, accent, preferredVoiceURI, localFallbackOnly)
  const targetLang = accent === 'uk' ? 'en-GB' : 'en-US'

  return new Promise<boolean>((resolve) => {
    if (requestSeq !== speakRequestSeq) {
      resolve(false)
      return
    }

    let settled = false
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = targetLang
    utterance.rate = rate
    utterance.pitch = 1
    utterance.volume = 1
    if (voice) {
      utterance.voice = voice
      const vLang = normalizeLang(voice.lang)
      const prefix = accent === 'uk' ? 'en-gb' : 'en-us'
      utterance.lang = vLang.startsWith(prefix) ? voice.lang : targetLang
    }

    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      if (activeUtterance === utterance) activeUtterance = null
      if (activeCancelHook === cancel) activeCancelHook = null
      resolve(ok)
    }

    const cancel = (): void => {
      try {
        if (synth.speaking || synth.pending) {
          synth.cancel()
        }
      } catch {
        // ignore
      }
      finish(false)
    }
    activeCancelHook?.()
    activeCancelHook = cancel

    activeUtterance = utterance

    utterance.onend = () => {
      finish(requestSeq === speakRequestSeq)
    }

    utterance.onerror = (ev) => {
      const errCode = (ev as SpeechSynthesisErrorEvent | undefined)?.error
      if (requestSeq !== speakRequestSeq || errCode === 'canceled' || errCode === 'interrupted') {
        finish(false)
        return
      }
      if (!localFallbackOnly && voice && !voice.localService) {
        void playWebSpeechOnce(text, accent, rate, undefined, requestSeq, true).then(finish)
        return
      }
      finish(false)
    }

    try {
      if (synth.paused) {
        synth.resume()
      }
      synth.speak(utterance)
    } catch {
      finish(false)
    }
  })
}

interface ResolvedOnlineAudio {
  audioUrl: string
  source: 'cache' | 'online'
  provider: string | null
}

async function resolveOnlineAudio(
  text: string,
  accent: PronounceAccent,
  kind: PronounceKind,
  provider: PronounceSentenceProvider,
  voice?: string
): Promise<ResolvedOnlineAudio | null> {
  if (text.length > ONLINE_TEXT_MAX_LEN) return null
  const key = cacheKeyOf(text, accent, kind, provider, voice)
  const cached = getCachedAudio(key)
  if (cached) {
    return { audioUrl: cached.audioUrl, source: 'cache', provider: cached.provider }
  }

  const resolver = typeof window !== 'undefined' ? window.api?.vocab?.resolvePronunciation : undefined
  if (!resolver) return null

  try {
    const res = await resolver({ text, accent, kind, provider, voice })
    if (res?.audioUrl) {
      const resolvedProvider = res.provider ?? null
      setCachedAudio(key, { audioUrl: res.audioUrl, provider: resolvedProvider })
      return {
        audioUrl: res.audioUrl,
        source: res.cached || res.source === 'cache' ? 'cache' : 'online',
        provider: resolvedProvider
      }
    }
  } catch {
    // 主进程解析异常静默回退
  }
  return null
}

async function runPlaybackSequence(
  text: string,
  kind: PronounceKind,
  options: SpeakOptions
): Promise<void> {
  const settings = useSettingsStore.getState()
  const accent: PronounceAccent = options.accent ?? settings.vocabPronounceAccent
  const engine: PronounceEngineMode = options.engine ?? settings.vocabPronounceEngine
  const provider: PronounceSentenceProvider = options.provider ?? settings.vocabSentenceProvider
  const onlineVoice = resolveOnlineVoiceForSettings(provider, accent, options.onlineVoice)
  const rate = clampRate(options.rate ?? settings.vocabPronounceRate)
  const repeat: 1 | 2 | 3 = options.repeat ?? (kind === 'sentence' ? 1 : settings.vocabPronounceRepeat)
  const preferredVoiceURI =
    options.voiceURI ??
    (accent === 'uk' ? settings.vocabPronounceVoiceUK : settings.vocabPronounceVoiceUS)

  // 中断先前正在执行的序列
  const requestSeq = ++speakRequestSeq
  activeCancelHook?.()
  activeCancelHook = null
  activeUtterance = null
  stopAudioElement()

  const synth = getSynth()
  try {
    if (synth && (synth.speaking || synth.pending)) {
      synth.cancel()
    }
  } catch {
    // ignore
  }

  const memKey = cacheKeyOf(text, accent, kind, provider, onlineVoice)
  const willFetchOnline =
    engine === 'hybrid' && text.length <= ONLINE_TEXT_MAX_LEN && !audioUrlCache.has(memKey)

  setForegroundAudioActive('speech', true)
  setPlaybackState({
    playing: true,
    loading: willFetchOnline,
    text,
    accent,
    kind,
    source: engine === 'offline' ? 'offline' : null,
    provider: engine === 'offline' ? 'webspeech' : null
  })
  armSafetyGuard(text, requestSeq)

  let resolved: ResolvedOnlineAudio | null = null
  let audioFailed = false
  let fallbackNotified = false

  try {
    for (let i = 0; i < repeat; i += 1) {
      if (requestSeq !== speakRequestSeq) return

      armSafetyGuard(text, requestSeq)
      let playedViaAudio = false

      if (engine === 'hybrid' && !audioFailed && text.length <= ONLINE_TEXT_MAX_LEN) {
        if (!resolved) {
          resolved = await resolveOnlineAudio(text, accent, kind, provider, onlineVoice)
          if (requestSeq !== speakRequestSeq) return
        }
        if (resolved) {
          setPlaybackState({
            playing: true,
            loading: false,
            text,
            accent,
            kind,
            source: resolved.source,
            provider: resolved.provider
          })
          const status = await playAudioUrlOnce(resolved.audioUrl, rate, requestSeq)
          if (status === 'aborted' || requestSeq !== speakRequestSeq) return
          if (status === 'ok') {
            playedViaAudio = true
          } else {
            audioFailed = true
            audioUrlCache.delete(memKey)
            resolved = null
          }
        } else {
          audioFailed = true
        }
      }

      if (!playedViaAudio) {
        setPlaybackState({
          playing: true,
          loading: false,
          text,
          accent,
          kind,
          source: 'offline',
          provider: 'webspeech'
        })
        if (engine === 'hybrid' && !fallbackNotified) {
          fallbackNotified = true
          notifyFallback({ text, accent, kind })
        }
        const speechOk = await playWebSpeechOnce(
          text,
          accent,
          rate,
          preferredVoiceURI,
          requestSeq
        )
        if (!speechOk && requestSeq !== speakRequestSeq) return
      }

      if (i < repeat - 1) {
        const continued = await waitMs(REPEAT_GAP_MS, requestSeq)
        if (!continued) return
      }
    }
  } finally {
    if (requestSeq === speakRequestSeq) {
      clearSafetyGuard()
      setPlaybackState(IDLE_STATE)
      setForegroundAudioActive('speech', false)
    }
  }
}

function shouldSkipByDedupe(dedupeKey?: string): boolean {
  if (!dedupeKey) return false
  const now = Date.now()
  if (dedupeKey === lastAutoKey && now - lastAutoAt < AUTO_DEDUPE_WINDOW_MS) {
    return true
  }
  lastAutoKey = dedupeKey
  lastAutoAt = now
  return false
}

/** 立即停止当前或排队中的单词/例句发音，并确保白噪音闪避状态归位 */
export function stopPronunciation(): void {
  speakRequestSeq += 1
  clearSafetyGuard()
  activeCancelHook?.()
  activeCancelHook = null
  activeUtterance = null
  lastAutoKey = ''
  lastAutoAt = 0
  stopAudioElement()
  setPlaybackState(IDLE_STATE)
  setForegroundAudioActive('speech', false)

  const synth = getSynth()
  if (!synth) return
  try {
    if (synth.speaking || synth.pending) {
      synth.cancel()
    }
  } catch {
    // 忽略语音引擎状态异常
  }
}

/** 播放英文单词或短语发音（默认跟随全局口音、音源、语速与连播设置） */
export function speakWord(rawText: string, options: SpeakOptions = {}): void {
  const text = normalizeText(rawText)
  if (!text) return
  if (shouldSkipByDedupe(options.dedupeKey)) return
  void runPlaybackSequence(text, 'word', options)
}

/** 播放英文例句（默认单遍，走多源自然 TTS 瀑布流并持久化缓存） */
export function speakSentence(sentence: string, options: SpeakOptions = {}): void {
  const text = normalizeText(sentence)
  if (!text) return
  if (shouldSkipByDedupe(options.dedupeKey)) return
  void runPlaybackSequence(text, 'sentence', { repeat: 1, ...options })
}

/** 向后兼容导出：播放单词发音（默认跟随全局设置，可传 accent 覆盖） */
export function speakUSWord(rawText: string, options: SpeakUSOptions = {}): void {
  speakWord(rawText, options)
}

/** 静默预取接下来将遇到的词条音频（仅 hybrid 模式生效，最多 6 条） */
export function prefetchWords(words: string[], accent?: PronounceAccent): void {
  const settings = useSettingsStore.getState()
  if (settings.vocabPronounceEngine !== 'hybrid') return

  const targetAccent = accent ?? settings.vocabPronounceAccent
  const prefetcher =
    typeof window !== 'undefined' ? window.api?.vocab?.prefetchPronunciations : undefined
  if (!prefetcher) return

  const pending: string[] = []
  const seen = new Set<string>()
  for (const raw of words) {
    const normalized = normalizeText(raw)
    if (!normalized || normalized.length > ONLINE_TEXT_MAX_LEN) continue
    const key = cacheKeyOf(normalized, targetAccent, 'word', settings.vocabSentenceProvider)
    if (seen.has(key) || audioUrlCache.has(key)) continue
    seen.add(key)
    pending.push(normalized)
    if (pending.length >= 6) break
  }

  if (pending.length === 0) return
  void prefetcher({ texts: pending, accent: targetAccent, kind: 'word' }).catch(
    swallow('pronounce.prefetchWords')
  )
}

/** 静默预取当前与下张卡片的英文例句音频（仅 hybrid 模式生效，最多 4 条），实现点击秒播 */
export function prefetchSentences(sentences: string[], accent?: PronounceAccent): void {
  const settings = useSettingsStore.getState()
  if (settings.vocabPronounceEngine !== 'hybrid') return

  const targetAccent = accent ?? settings.vocabPronounceAccent
  const provider = settings.vocabSentenceProvider
  const voice = resolveOnlineVoiceForSettings(provider, targetAccent)
  const prefetcher =
    typeof window !== 'undefined' ? window.api?.vocab?.prefetchPronunciations : undefined
  if (!prefetcher) return

  const pending: string[] = []
  const seen = new Set<string>()
  for (const raw of sentences) {
    const normalized = normalizeText(raw)
    if (!normalized || normalized.length > ONLINE_TEXT_MAX_LEN) continue
    const key = cacheKeyOf(normalized, targetAccent, 'sentence', provider, voice)
    if (seen.has(key) || audioUrlCache.has(key)) continue
    seen.add(key)
    pending.push(normalized)
    if (pending.length >= 4) break
  }

  if (pending.length === 0) return
  void prefetcher({
    texts: pending,
    accent: targetAccent,
    kind: 'sentence',
    provider,
    voice
  }).catch(swallow('pronounce.prefetchSentences'))
}

/** 提前预热 voices 列表（可在进入词汇页面时调用，减少首次播报延迟） */
export function warmupUSVoices(): void {
  ensureVoicesListener()
}
