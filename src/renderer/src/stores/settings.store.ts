import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import type {
  AmbientDuckingMode,
  AttemptMode,
  PronounceAccent,
  PronounceEngineMode,
  PronounceSentenceProvider,
  VocabStudyMethod
} from '@shared/types/domain'
import {
  DEFAULT_STUDY_METHOD_ID,
  MAX_CUSTOM_STUDY_METHODS,
  PRESET_STUDY_METHODS,
  normalizeStudyMethod,
  resolveActiveStudyMethod,
  sanitizeCustomStudyMethods,
  sanitizeStudyMethodName
} from '../lib/study-methods'
import {
  normalizeRecipe,
  type ThemeBase,
  type ThemeMode,
  type ThemeRecipe
} from '../lib/theme-engine'
import {
  findThemeById,
  isBuiltinThemeId,
  type CustomThemeItem
} from '../lib/theme-presets'
import {
  SHORTCUT_ACTION_MAP,
  getEffectiveShortcut,
  isShortcutActionId,
  sanitizeCustomShortcuts,
  validateShortcutChordForAction,
  type CustomShortcutMap,
  type ShortcutActionId
} from '../lib/shortcuts'

export const DEFAULT_LIGHT_THEME_ID = 'editorial-paper'
export const DEFAULT_DARK_THEME_ID = 'editorial-ink'
export const MAX_CUSTOM_THEMES = 12
export const MAX_THEME_NAME_LENGTH = 24
export const DEFAULT_UI_FONT_SCALE = 100
export const MIN_UI_FONT_SCALE = 85
export const MAX_UI_FONT_SCALE = 125
export const DEFAULT_READING_FONT_SCALE = 100
export const MIN_READING_FONT_SCALE = 85
export const MAX_READING_FONT_SCALE = 140
export const DEFAULT_READING_STEM_FONT_SCALE = 100
export const MIN_READING_STEM_FONT_SCALE = 85
export const MAX_READING_STEM_FONT_SCALE = 150
export const DEFAULT_READING_OPTION_FONT_SCALE = 100
export const MIN_READING_OPTION_FONT_SCALE = 85
export const MAX_READING_OPTION_FONT_SCALE = 150
export const FONT_SCALE_STEP = 5
export const DEFAULT_DAILY_GOAL_MINUTES = 30
export const DEFAULT_AMBIENT_MASTER_VOLUME = 60
export const DEFAULT_AMBIENT_DUCKING_MODE: AmbientDuckingMode = 'duck'
export const DEFAULT_AMBIENT_TRACK_VOLUME = 35
export const DEFAULT_VOCAB_PRONOUNCE_ACCENT: PronounceAccent = 'us'
export const DEFAULT_VOCAB_PRONOUNCE_ENGINE: PronounceEngineMode = 'hybrid'
export const DEFAULT_VOCAB_PRONOUNCE_RATE = 0.95
export const MIN_VOCAB_PRONOUNCE_RATE = 0.7
export const MAX_VOCAB_PRONOUNCE_RATE = 1.3
export const DEFAULT_VOCAB_PRONOUNCE_REPEAT: 1 | 2 | 3 = 1
export const DEFAULT_VOCAB_SENTENCE_PROVIDER: PronounceSentenceProvider = 'auto'
export const DEFAULT_VOCAB_NEURAL_VOICE_US = 'en-US-AriaNeural'
export const DEFAULT_VOCAB_NEURAL_VOICE_UK = 'en-GB-SoniaNeural'
export const DEFAULT_VOCAB_AI_TTS_VOICE = 'alloy'

export type CustomStudyMethodInput = Omit<
  VocabStudyMethod,
  'id' | 'isPreset' | 'createdAt' | 'updatedAt'
> & { activate?: boolean }

export type CustomStudyMethodPatch = Partial<
  Omit<VocabStudyMethod, 'id' | 'isPreset' | 'createdAt' | 'updatedAt'>
>

export interface AmbientTrackPreference {
  enabled: boolean
  volume: number
}

export const DEFAULT_AMBIENT_TRACKS: Record<string, AmbientTrackPreference> = {
  '01-pink-noise': { enabled: false, volume: 40 },
  '02-light-rain': { enabled: false, volume: 50 },
  '03-study-room': { enabled: false, volume: 35 },
  '04-exam-hall': { enabled: false, volume: 35 }
}

export type TranscriptMaskLevel = 'blind' | 'en' | 'bilingual'
export type SectionDrillLevel = 'CET6' | 'CET4'
export type TargetExamLevel = 'CET4' | 'CET6'

export interface LastPracticeRecord {
  paperId: number
  mode: AttemptMode
  practicedAt: string
}

export interface SettingsState {
  /** 是否隐藏听力原文（盲听模式） */
  hideTranscript: boolean
  /** 是否隐藏题干（考场真题模拟） */
  hideStem: boolean
  /** 自主练习时是否高亮同题选项差异焦点词 */
  highlightOptionFocus: boolean
  /** 自主练习与复盘时是否开启选项点击查词 */
  clickWordLookup: boolean
  /** 背单词（词书练习与生词本复习）时是否自动播放美式发音（en-US） */
  vocabAutoPronounceUS: boolean
  /** 词汇发音偏好口音（美式 / 英式） */
  vocabPronounceAccent: PronounceAccent
  /** 词汇发音引擎模式（在线缓存优先 / 纯离线系统语音） */
  vocabPronounceEngine: PronounceEngineMode
  /** 词汇朗读语速（0.7 ~ 1.3，默认 0.95） */
  vocabPronounceRate: number
  /** 词汇自动或单次朗读重复次数（1 / 2 / 3） */
  vocabPronounceRepeat: 1 | 2 | 3
  /** 美式系统语音偏好名称（为空时自动选择） */
  vocabPronounceVoiceUS: string
  /** 英式系统语音偏好名称（为空时自动选择） */
  vocabPronounceVoiceUK: string
  /** 例句在线 TTS 偏好源（auto 智能优选 / google / baidu / edge / ai） */
  vocabSentenceProvider: PronounceSentenceProvider
  /** 微软神经语音美式音色偏好 */
  vocabNeuralVoiceUS: string
  /** 微软神经语音英式音色偏好 */
  vocabNeuralVoiceUK: string
  /** AI（OpenAI 兼容）TTS 音色偏好 */
  vocabAiTtsVoice: string
  /** 当前激活的背词学习方法 ID */
  activeStudyMethodId: string
  /** 用户保存的自定义背词学习方法列表 */
  customStudyMethods: VocabStudyMethod[]
  /** 外观模式偏好（浅色 / 深色 / 跟随系统） */
  themeMode: ThemeMode
  /** 浅色模式及跟随系统浅色时使用的主题 ID */
  preferredLightThemeId: string
  /** 深色模式及跟随系统深色时使用的主题 ID */
  preferredDarkThemeId: string
  /** 用户保存的自定义主题列表（最多 12 套） */
  customThemes: CustomThemeItem[]
  /** 侧边导航是否折叠为图标栏（与模考偏好锁定相互独立） */
  sidebarCollapsed: boolean
  /** 全局界面字体缩放百分比（85 ~ 125，默认 100） */
  uiFontScale: number
  /** 阅读/做题正文区域字体缩放百分比（85 ~ 140，默认 100） */
  readingFontScale: number
  /** 阅读理解题干字体缩放百分比（85 ~ 150，默认 100） */
  readingStemFontScale: number
  /** 阅读理解选项字体缩放百分比（85 ~ 150，默认 100） */
  readingOptionFontScale: number
  /** 最近一次进卷练习记录（渲染端本地持久化，与模考偏好锁定相互独立） */
  lastPractice: LastPracticeRecord | null
  /** 四六级目标考试日期（YYYY-MM-DD，空串表示未设置） */
  examTargetDate: string
  /** 每日学习时长目标（分钟，10 ~ 240） */
  dailyGoalMinutes: number
  /** 白噪音总音量（0 ~ 100） */
  ambientMasterVolume: number
  /** 白噪音与前台听力/发音联动模式 */
  ambientDuckingMode: AmbientDuckingMode
  /** 白噪音各音轨启用状态与独立音量配置 */
  ambientTracks: Record<string, AmbientTrackPreference>
  /** 自定义快捷键覆写映射（仅存覆写项，'' 表示主动禁用） */
  customShortcuts: CustomShortcutMap
  /** 专项精听字幕三级遮罩：全盲 / 仅英文 / 双语 */
  transcriptMaskLevel: TranscriptMaskLevel
  /** 专项训练开篇是否自动启用预读倒计时 */
  sectionPreReadEnabled: boolean
  /** 听力专项中心当前选择的考试级别（CET-6 / CET-4） */
  sectionDrillLevel: SectionDrillLevel
  /** 新手引导是否已完成（或已跳过） */
  onboardingCompleted: boolean
  /** 目标备考级别（CET-4 / CET-6） */
  targetExamLevel: TargetExamLevel
  setHideTranscript: (hide: boolean) => void
  setHideStem: (hide: boolean) => void
  setHighlightOptionFocus: (enabled: boolean) => void
  setClickWordLookup: (enabled: boolean) => void
  setVocabAutoPronounceUS: (enabled: boolean) => void
  setVocabPronounceAccent: (accent: PronounceAccent) => void
  setVocabPronounceEngine: (engine: PronounceEngineMode) => void
  setVocabPronounceRate: (rate: number) => void
  setVocabPronounceRepeat: (repeat: 1 | 2 | 3) => void
  setVocabPronounceVoiceUS: (voice: string) => void
  setVocabPronounceVoiceUK: (voice: string) => void
  setVocabSentenceProvider: (provider: PronounceSentenceProvider) => void
  setVocabNeuralVoiceUS: (voice: string) => void
  setVocabNeuralVoiceUK: (voice: string) => void
  setVocabAiTtsVoice: (voice: string) => void
  selectStudyMethod: (id: string) => void
  createCustomStudyMethod: (input: CustomStudyMethodInput) => VocabStudyMethod | null
  updateCustomStudyMethod: (id: string, patch: CustomStudyMethodPatch) => VocabStudyMethod | null
  deleteCustomStudyMethod: (id: string) => void
  setThemeMode: (mode: ThemeMode) => void
  selectTheme: (themeId: string) => void
  createCustomTheme: (input: {
    name: string
    recipe: ThemeRecipe
    activate?: boolean
  }) => CustomThemeItem | null
  updateCustomTheme: (
    id: string,
    patch: { name?: string; recipe?: ThemeRecipe }
  ) => CustomThemeItem | null
  deleteCustomTheme: (id: string) => void
  setSidebarCollapsed: (collapsed: boolean) => void
  toggleSidebar: () => void
  setUiFontScale: (scale: number) => void
  setReadingFontScale: (scale: number) => void
  setReadingStemFontScale: (scale: number) => void
  setReadingOptionFontScale: (scale: number) => void
  resetReadingFontScales: () => void
  resetFontScales: () => void
  setLastPractice: (record: LastPracticeRecord | null) => void
  setExamTargetDate: (date: string) => void
  setDailyGoalMinutes: (minutes: number) => void
  setAmbientMasterVolume: (volume: number) => void
  setAmbientDuckingMode: (mode: AmbientDuckingMode) => void
  setAmbientTrackState: (trackId: string, patch: Partial<AmbientTrackPreference>) => void
  setCustomShortcut: (actionId: ShortcutActionId, chord: string) => void
  swapOrReplaceShortcut: (
    actionId: ShortcutActionId,
    chord: string,
    conflictActionId: ShortcutActionId,
    mode: 'swap' | 'replace'
  ) => void
  resetCustomShortcut: (actionId: ShortcutActionId) => void
  resetAllCustomShortcuts: () => void
  setTranscriptMaskLevel: (level: TranscriptMaskLevel) => void
  setSectionPreReadEnabled: (enabled: boolean) => void
  setSectionDrillLevel: (level: SectionDrillLevel) => void
  setOnboardingCompleted: (completed: boolean) => void
  setTargetExamLevel: (level: TargetExamLevel) => void
  resetOnboarding: () => void
}

let customIdSeq = 0

function generateCustomThemeId(): string {
  customIdSeq += 1
  return `custom-${Date.now().toString(36)}-${customIdSeq}`
}

function generateCustomMethodId(): string {
  customIdSeq += 1
  return `method-${Date.now().toString(36)}-${customIdSeq}`
}

function isPronounceAccent(val: unknown): val is PronounceAccent {
  return val === 'us' || val === 'uk'
}

function isPronounceEngineMode(val: unknown): val is PronounceEngineMode {
  return val === 'hybrid' || val === 'offline'
}

function isPronounceSentenceProvider(val: unknown): val is PronounceSentenceProvider {
  return val === 'auto' || val === 'google' || val === 'edge' || val === 'baidu' || val === 'ai'
}

function clampPronounceRate(raw: unknown, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
  const clamped = Math.max(MIN_VOCAB_PRONOUNCE_RATE, Math.min(MAX_VOCAB_PRONOUNCE_RATE, raw))
  return Math.round(clamped * 100) / 100
}

function sanitizePronounceRepeat(raw: unknown, fallback: 1 | 2 | 3): 1 | 2 | 3 {
  if (raw === 1 || raw === 2 || raw === 3) return raw
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const rounded = Math.round(raw)
    if (rounded <= 1) return 1
    if (rounded >= 3) return 3
    return 2
  }
  return fallback
}

function isThemeMode(val: unknown): val is ThemeMode {
  return val === 'light' || val === 'dark' || val === 'system'
}

function sanitizeThemeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  return trimmed.slice(0, MAX_THEME_NAME_LENGTH)
}

function sanitizeRecipe(raw: unknown): ThemeRecipe | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (r.base !== 'light' && r.base !== 'dark') return null
  const normalized = normalizeRecipe({
    base: r.base,
    accentHue: typeof r.accentHue === 'number' ? r.accentHue : 0,
    accentChroma: typeof r.accentChroma === 'number' ? r.accentChroma : undefined,
    tint:
      r.tint === 'paper' ||
      r.tint === 'neutral' ||
      r.tint === 'sage' ||
      r.tint === 'cool' ||
      r.tint === 'warm'
        ? r.tint
        : 'paper',
    contrast:
      r.contrast === 'soft' || r.contrast === 'high' || r.contrast === 'standard'
        ? r.contrast
        : 'standard'
  })
  return normalized
}

function sanitizeCustomThemeItem(
  raw: unknown,
  seenIds: Set<string>
): CustomThemeItem | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Record<string, unknown>
  const id = typeof candidate.id === 'string' ? candidate.id.trim() : ''
  if (!id || isBuiltinThemeId(id) || seenIds.has(id)) return null
  const name = sanitizeThemeName(candidate.name)
  if (!name) return null
  const recipe = sanitizeRecipe(candidate.recipe)
  if (!recipe) return null
  seenIds.add(id)
  const now = new Date().toISOString()
  return {
    id,
    name,
    recipe,
    createdAt:
      typeof candidate.createdAt === 'string' && candidate.createdAt.trim()
        ? candidate.createdAt
        : now,
    updatedAt:
      typeof candidate.updatedAt === 'string' && candidate.updatedAt.trim()
        ? candidate.updatedAt
        : now
  }
}

function sanitizeCustomThemes(raw: unknown): CustomThemeItem[] {
  if (!Array.isArray(raw)) return []
  const seenIds = new Set<string>()
  const result: CustomThemeItem[] = []
  for (const item of raw) {
    if (result.length >= MAX_CUSTOM_THEMES) break
    const sanitized = sanitizeCustomThemeItem(item, seenIds)
    if (sanitized) result.push(sanitized)
  }
  return result
}

function resolvePreferredThemeId(
  candidate: unknown,
  expectedBase: ThemeBase,
  customThemes: readonly CustomThemeItem[],
  fallbackId: string
): string {
  if (typeof candidate === 'string' && candidate.trim()) {
    const found = findThemeById(candidate, customThemes)
    if (found && found.recipe.base === expectedBase) {
      return found.id
    }
  }
  return fallbackId
}

function parseLastPractice(raw: unknown): LastPracticeRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Record<string, unknown>
  const { paperId, mode, practicedAt } = candidate
  if (typeof paperId !== 'number' || !Number.isInteger(paperId) || paperId <= 0) return null
  if (mode !== 'practice' && mode !== 'mock' && mode !== 'review') return null
  if (typeof practicedAt !== 'string' || practicedAt.trim().length === 0) return null
  return { paperId, mode, practicedAt }
}

export function clampFontScale(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
  const rounded = Math.round(raw)
  if (rounded < min) return min
  if (rounded > max) return max
  return rounded
}

function clampAmbientVolume(raw: unknown, fallback: number): number {
  return clampFontScale(raw, 0, 100, fallback)
}

function isAmbientDuckingMode(val: unknown): val is AmbientDuckingMode {
  return val === 'duck' || val === 'pause' || val === 'mix'
}

function isTranscriptMaskLevel(val: unknown): val is TranscriptMaskLevel {
  return val === 'blind' || val === 'en' || val === 'bilingual'
}

function isSectionDrillLevel(val: unknown): val is SectionDrillLevel {
  return val === 'CET6' || val === 'CET4'
}

function isTargetExamLevel(val: unknown): val is TargetExamLevel {
  return val === 'CET4' || val === 'CET6'
}

function cloneDefaultAmbientTracks(): Record<string, AmbientTrackPreference> {
  const result: Record<string, AmbientTrackPreference> = {}
  for (const [id, pref] of Object.entries(DEFAULT_AMBIENT_TRACKS)) {
    result[id] = { ...pref }
  }
  return result
}

function sanitizeAmbientTracks(
  raw: unknown,
  currentTracks: Record<string, AmbientTrackPreference>
): Record<string, AmbientTrackPreference> {
  const base = cloneDefaultAmbientTracks()
  for (const [id, pref] of Object.entries(currentTracks)) {
    if (!base[id]) {
      base[id] = { ...pref }
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base

  const result: Record<string, AmbientTrackPreference> = { ...base }
  for (const [rawId, value] of Object.entries(raw as Record<string, unknown>)) {
    const id = rawId.trim()
    if (!id || !value || typeof value !== 'object' || Array.isArray(value)) continue
    const candidate = value as Record<string, unknown>
    const fallback = base[id] ?? { enabled: false, volume: DEFAULT_AMBIENT_TRACK_VOLUME }
    result[id] = {
      enabled: typeof candidate.enabled === 'boolean' ? candidate.enabled : fallback.enabled,
      volume: clampAmbientVolume(candidate.volume, fallback.volume)
    }
  }
  return result
}

export function mergeSettingsState(
  persistedState: unknown,
  currentState: SettingsState
): SettingsState {
  const raw = (
    persistedState && typeof persistedState === 'object' ? persistedState : {}
  ) as Record<string, unknown>

  const themeMode: ThemeMode = isThemeMode(raw.themeMode)
    ? raw.themeMode
    : isThemeMode(raw.theme)
      ? raw.theme
      : currentState.themeMode

  const customThemes =
    raw.customThemes !== undefined
      ? sanitizeCustomThemes(raw.customThemes)
      : currentState.customThemes

  const preferredLightThemeId = resolvePreferredThemeId(
    raw.preferredLightThemeId,
    'light',
    customThemes,
    DEFAULT_LIGHT_THEME_ID
  )
  const preferredDarkThemeId = resolvePreferredThemeId(
    raw.preferredDarkThemeId,
    'dark',
    customThemes,
    DEFAULT_DARK_THEME_ID
  )

  const lastPractice =
    raw.lastPractice === null
      ? null
      : raw.lastPractice === undefined
        ? currentState.lastPractice
        : parseLastPractice(raw.lastPractice) ?? currentState.lastPractice

  const uiFontScale = clampFontScale(
    raw.uiFontScale,
    MIN_UI_FONT_SCALE,
    MAX_UI_FONT_SCALE,
    currentState.uiFontScale
  )
  const readingFontScale = clampFontScale(
    raw.readingFontScale,
    MIN_READING_FONT_SCALE,
    MAX_READING_FONT_SCALE,
    currentState.readingFontScale
  )
  const readingStemFontScale = clampFontScale(
    raw.readingStemFontScale,
    MIN_READING_STEM_FONT_SCALE,
    MAX_READING_STEM_FONT_SCALE,
    currentState.readingStemFontScale
  )
  const readingOptionFontScale = clampFontScale(
    raw.readingOptionFontScale,
    MIN_READING_OPTION_FONT_SCALE,
    MAX_READING_OPTION_FONT_SCALE,
    currentState.readingOptionFontScale
  )
  const examTargetDate =
    typeof raw.examTargetDate === 'string' && (/^\d{4}-\d{2}-\d{2}$/.test(raw.examTargetDate) || raw.examTargetDate === '')
      ? raw.examTargetDate
      : currentState.examTargetDate
  const dailyGoalMinutes =
    typeof raw.dailyGoalMinutes === 'number' && Number.isFinite(raw.dailyGoalMinutes)
      ? Math.max(10, Math.min(240, Math.round(raw.dailyGoalMinutes)))
      : currentState.dailyGoalMinutes
  const ambientMasterVolume = clampAmbientVolume(
    raw.ambientMasterVolume,
    currentState.ambientMasterVolume
  )
  const ambientDuckingMode: AmbientDuckingMode = isAmbientDuckingMode(raw.ambientDuckingMode)
    ? raw.ambientDuckingMode
    : currentState.ambientDuckingMode
  const ambientTracks =
    raw.ambientTracks !== undefined
      ? sanitizeAmbientTracks(raw.ambientTracks, currentState.ambientTracks)
      : currentState.ambientTracks
  const customShortcuts =
    raw.customShortcuts !== undefined
      ? sanitizeCustomShortcuts(raw.customShortcuts)
      : currentState.customShortcuts
  const transcriptMaskLevel: TranscriptMaskLevel = isTranscriptMaskLevel(raw.transcriptMaskLevel)
    ? raw.transcriptMaskLevel
    : currentState.transcriptMaskLevel
  const sectionPreReadEnabled =
    typeof raw.sectionPreReadEnabled === 'boolean'
      ? raw.sectionPreReadEnabled
      : currentState.sectionPreReadEnabled
  const sectionDrillLevel: SectionDrillLevel = isSectionDrillLevel(raw.sectionDrillLevel)
    ? raw.sectionDrillLevel
    : currentState.sectionDrillLevel
  const targetExamLevel: TargetExamLevel = isTargetExamLevel(raw.targetExamLevel)
    ? raw.targetExamLevel
    : currentState.targetExamLevel
  // 老用户免打扰：历史存储未记录 onboardingCompleted，但已有练习记录或考期设置时自动视为已完成
  const onboardingCompleted =
    typeof raw.onboardingCompleted === 'boolean'
      ? raw.onboardingCompleted
      : lastPractice !== null || examTargetDate.trim().length > 0
        ? true
        : currentState.onboardingCompleted
  const vocabPronounceAccent: PronounceAccent = isPronounceAccent(raw.vocabPronounceAccent)
    ? raw.vocabPronounceAccent
    : currentState.vocabPronounceAccent
  const vocabPronounceEngine: PronounceEngineMode = isPronounceEngineMode(raw.vocabPronounceEngine)
    ? raw.vocabPronounceEngine
    : currentState.vocabPronounceEngine
  const vocabPronounceRate = clampPronounceRate(
    raw.vocabPronounceRate,
    currentState.vocabPronounceRate
  )
  const vocabPronounceRepeat = sanitizePronounceRepeat(
    raw.vocabPronounceRepeat,
    currentState.vocabPronounceRepeat
  )
  const vocabPronounceVoiceUS =
    typeof raw.vocabPronounceVoiceUS === 'string'
      ? raw.vocabPronounceVoiceUS.trim()
      : currentState.vocabPronounceVoiceUS
  const vocabPronounceVoiceUK =
    typeof raw.vocabPronounceVoiceUK === 'string'
      ? raw.vocabPronounceVoiceUK.trim()
      : currentState.vocabPronounceVoiceUK
  const vocabSentenceProvider: PronounceSentenceProvider = isPronounceSentenceProvider(
    raw.vocabSentenceProvider
  )
    ? raw.vocabSentenceProvider
    : currentState.vocabSentenceProvider
  const vocabNeuralVoiceUS =
    typeof raw.vocabNeuralVoiceUS === 'string' && raw.vocabNeuralVoiceUS.trim()
      ? raw.vocabNeuralVoiceUS.trim()
      : currentState.vocabNeuralVoiceUS
  const vocabNeuralVoiceUK =
    typeof raw.vocabNeuralVoiceUK === 'string' && raw.vocabNeuralVoiceUK.trim()
      ? raw.vocabNeuralVoiceUK.trim()
      : currentState.vocabNeuralVoiceUK
  const vocabAiTtsVoice =
    typeof raw.vocabAiTtsVoice === 'string' && raw.vocabAiTtsVoice.trim()
      ? raw.vocabAiTtsVoice.trim()
      : currentState.vocabAiTtsVoice
  const customStudyMethods =
    raw.customStudyMethods !== undefined
      ? sanitizeCustomStudyMethods(raw.customStudyMethods)
      : currentState.customStudyMethods
  const activeStudyMethodId = resolveActiveStudyMethod(
    typeof raw.activeStudyMethodId === 'string'
      ? raw.activeStudyMethodId
      : currentState.activeStudyMethodId,
    customStudyMethods
  ).id

  return {
    ...currentState,
    hideTranscript:
      typeof raw.hideTranscript === 'boolean' ? raw.hideTranscript : currentState.hideTranscript,
    hideStem: typeof raw.hideStem === 'boolean' ? raw.hideStem : currentState.hideStem,
    highlightOptionFocus:
      typeof raw.highlightOptionFocus === 'boolean'
        ? raw.highlightOptionFocus
        : currentState.highlightOptionFocus,
    clickWordLookup:
      typeof raw.clickWordLookup === 'boolean' ? raw.clickWordLookup : currentState.clickWordLookup,
    vocabAutoPronounceUS:
      typeof raw.vocabAutoPronounceUS === 'boolean'
        ? raw.vocabAutoPronounceUS
        : currentState.vocabAutoPronounceUS,
    vocabPronounceAccent,
    vocabPronounceEngine,
    vocabPronounceRate,
    vocabPronounceRepeat,
    vocabPronounceVoiceUS,
    vocabPronounceVoiceUK,
    vocabSentenceProvider,
    vocabNeuralVoiceUS,
    vocabNeuralVoiceUK,
    vocabAiTtsVoice,
    activeStudyMethodId,
    customStudyMethods,
    themeMode,
    preferredLightThemeId,
    preferredDarkThemeId,
    customThemes,
    sidebarCollapsed:
      typeof raw.sidebarCollapsed === 'boolean'
        ? raw.sidebarCollapsed
        : currentState.sidebarCollapsed,
    uiFontScale,
    readingFontScale,
    readingStemFontScale,
    readingOptionFontScale,
    lastPractice,
    examTargetDate,
    dailyGoalMinutes,
    ambientMasterVolume,
    ambientDuckingMode,
    ambientTracks,
    customShortcuts,
    transcriptMaskLevel,
    sectionPreReadEnabled,
    sectionDrillLevel,
    onboardingCompleted,
    targetExamLevel
  }
}

const SETTINGS_STORAGE_KEY = 'cet6-trainer-settings'

const safeSettingsStorage: StateStorage = {
  getItem: (name) => {
    try {
      if (typeof window === 'undefined') return null
      return window.localStorage?.getItem(name) ?? null
    } catch {
      return null
    }
  },
  setItem: (name, value) => {
    try {
      if (typeof window === 'undefined') return
      window.localStorage?.setItem(name, value)
    } catch {
      // 兼容 QuotaExceededError / 受限存储环境，降级为内存态运行
    }
  },
  removeItem: (name) => {
    try {
      if (typeof window === 'undefined') return
      window.localStorage?.removeItem(name)
    } catch {
      // 忽略受限存储环境的清理异常
    }
  }
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      hideTranscript: false,
      hideStem: false,
      highlightOptionFocus: true,
      clickWordLookup: true,
      vocabAutoPronounceUS: true,
      vocabPronounceAccent: DEFAULT_VOCAB_PRONOUNCE_ACCENT,
      vocabPronounceEngine: DEFAULT_VOCAB_PRONOUNCE_ENGINE,
      vocabPronounceRate: DEFAULT_VOCAB_PRONOUNCE_RATE,
      vocabPronounceRepeat: DEFAULT_VOCAB_PRONOUNCE_REPEAT,
      vocabPronounceVoiceUS: '',
      vocabPronounceVoiceUK: '',
      vocabSentenceProvider: DEFAULT_VOCAB_SENTENCE_PROVIDER,
      vocabNeuralVoiceUS: DEFAULT_VOCAB_NEURAL_VOICE_US,
      vocabNeuralVoiceUK: DEFAULT_VOCAB_NEURAL_VOICE_UK,
      vocabAiTtsVoice: DEFAULT_VOCAB_AI_TTS_VOICE,
      activeStudyMethodId: DEFAULT_STUDY_METHOD_ID,
      customStudyMethods: [],
      themeMode: 'system',
      preferredLightThemeId: DEFAULT_LIGHT_THEME_ID,
      preferredDarkThemeId: DEFAULT_DARK_THEME_ID,
      customThemes: [],
      sidebarCollapsed: false,
      uiFontScale: DEFAULT_UI_FONT_SCALE,
      readingFontScale: DEFAULT_READING_FONT_SCALE,
      readingStemFontScale: DEFAULT_READING_STEM_FONT_SCALE,
      readingOptionFontScale: DEFAULT_READING_OPTION_FONT_SCALE,
      lastPractice: null,
      examTargetDate: '',
      dailyGoalMinutes: DEFAULT_DAILY_GOAL_MINUTES,
      ambientMasterVolume: DEFAULT_AMBIENT_MASTER_VOLUME,
      ambientDuckingMode: DEFAULT_AMBIENT_DUCKING_MODE,
      ambientTracks: cloneDefaultAmbientTracks(),
      customShortcuts: {},
      transcriptMaskLevel: 'en',
      sectionPreReadEnabled: true,
      sectionDrillLevel: 'CET6',
      onboardingCompleted: false,
      targetExamLevel: 'CET6',
      setHideTranscript: (hideTranscript) => set({ hideTranscript }),
      setHideStem: (hideStem) => set({ hideStem }),
      setHighlightOptionFocus: (highlightOptionFocus) => set({ highlightOptionFocus }),
      setClickWordLookup: (clickWordLookup) => set({ clickWordLookup }),
      setVocabAutoPronounceUS: (vocabAutoPronounceUS) => set({ vocabAutoPronounceUS }),
      setVocabPronounceAccent: (accent) => {
        if (!isPronounceAccent(accent)) return
        set({ vocabPronounceAccent: accent })
      },
      setVocabPronounceEngine: (engine) => {
        if (!isPronounceEngineMode(engine)) return
        set({ vocabPronounceEngine: engine })
      },
      setVocabPronounceRate: (rate) =>
        set((state) => ({
          vocabPronounceRate: clampPronounceRate(rate, state.vocabPronounceRate)
        })),
      setVocabPronounceRepeat: (repeat) =>
        set((state) => ({
          vocabPronounceRepeat: sanitizePronounceRepeat(repeat, state.vocabPronounceRepeat)
        })),
      setVocabPronounceVoiceUS: (voice) =>
        set({ vocabPronounceVoiceUS: typeof voice === 'string' ? voice.trim() : '' }),
      setVocabPronounceVoiceUK: (voice) =>
        set({ vocabPronounceVoiceUK: typeof voice === 'string' ? voice.trim() : '' }),
      setVocabSentenceProvider: (provider) => {
        if (!isPronounceSentenceProvider(provider)) return
        set({ vocabSentenceProvider: provider })
      },
      setVocabNeuralVoiceUS: (voice) => {
        const trimmed = typeof voice === 'string' ? voice.trim() : ''
        if (!trimmed) return
        set({ vocabNeuralVoiceUS: trimmed })
      },
      setVocabNeuralVoiceUK: (voice) => {
        const trimmed = typeof voice === 'string' ? voice.trim() : ''
        if (!trimmed) return
        set({ vocabNeuralVoiceUK: trimmed })
      },
      setVocabAiTtsVoice: (voice) => {
        const trimmed = typeof voice === 'string' ? voice.trim() : ''
        if (!trimmed) return
        set({ vocabAiTtsVoice: trimmed })
      },
      selectStudyMethod: (id) => {
        const state = get()
        const exists =
          PRESET_STUDY_METHODS.some((m) => m.id === id) ||
          state.customStudyMethods.some((m) => m.id === id)
        if (!exists) return
        set({ activeStudyMethodId: id })
      },
      createCustomStudyMethod: ({ activate = false, ...input }) => {
        const state = get()
        if (state.customStudyMethods.length >= MAX_CUSTOM_STUDY_METHODS) return null
        const cleanName = sanitizeStudyMethodName(input.name)
        if (!cleanName) return null
        const now = new Date().toISOString()
        const method = normalizeStudyMethod({
          ...input,
          id: generateCustomMethodId(),
          name: cleanName,
          isPreset: false,
          createdAt: now,
          updatedAt: now
        })
        const nextCustomStudyMethods = [...state.customStudyMethods, method]
        if (activate) {
          set({
            customStudyMethods: nextCustomStudyMethods,
            activeStudyMethodId: method.id
          })
        } else {
          set({ customStudyMethods: nextCustomStudyMethods })
        }
        return method
      },
      updateCustomStudyMethod: (id, patch) => {
        const state = get()
        const existing = state.customStudyMethods.find((m) => m.id === id)
        if (!existing) return null
        const nextName =
          patch.name !== undefined
            ? sanitizeStudyMethodName(patch.name) ?? existing.name
            : existing.name
        const updated = normalizeStudyMethod({
          ...existing,
          ...patch,
          id: existing.id,
          name: nextName,
          isPreset: false,
          createdAt: existing.createdAt,
          updatedAt: new Date().toISOString()
        })
        set({
          customStudyMethods: state.customStudyMethods.map((m) => (m.id === id ? updated : m))
        })
        return updated
      },
      deleteCustomStudyMethod: (id) => {
        const state = get()
        if (!state.customStudyMethods.some((m) => m.id === id)) return
        const nextCustomStudyMethods = state.customStudyMethods.filter((m) => m.id !== id)
        set({
          customStudyMethods: nextCustomStudyMethods,
          activeStudyMethodId:
            state.activeStudyMethodId === id ? DEFAULT_STUDY_METHOD_ID : state.activeStudyMethodId
        })
      },
      setThemeMode: (themeMode) => set({ themeMode }),
      selectTheme: (themeId) => {
        const state = get()
        const entry = findThemeById(themeId, state.customThemes)
        if (!entry) return
        if (entry.recipe.base === 'light') {
          set({
            themeMode: 'light',
            preferredLightThemeId: entry.id
          })
        } else {
          set({
            themeMode: 'dark',
            preferredDarkThemeId: entry.id
          })
        }
      },
      createCustomTheme: ({ name, recipe, activate = false }) => {
        const state = get()
        if (state.customThemes.length >= MAX_CUSTOM_THEMES) return null
        const cleanName = sanitizeThemeName(name)
        if (!cleanName) return null
        const cleanRecipe = normalizeRecipe(recipe)
        const now = new Date().toISOString()
        const item: CustomThemeItem = {
          id: generateCustomThemeId(),
          name: cleanName,
          recipe: cleanRecipe,
          createdAt: now,
          updatedAt: now
        }
        const nextCustomThemes = [...state.customThemes, item]
        if (activate) {
          set({
            customThemes: nextCustomThemes,
            themeMode: cleanRecipe.base,
            ...(cleanRecipe.base === 'light'
              ? { preferredLightThemeId: item.id }
              : { preferredDarkThemeId: item.id })
          })
        } else {
          set({ customThemes: nextCustomThemes })
        }
        return item
      },
      updateCustomTheme: (id, patch) => {
        const state = get()
        const existing = state.customThemes.find((t) => t.id === id)
        if (!existing) return null
        const nextName =
          patch.name !== undefined ? sanitizeThemeName(patch.name) ?? existing.name : existing.name
        const nextRecipe =
          patch.recipe !== undefined ? normalizeRecipe(patch.recipe) : existing.recipe
        const updated: CustomThemeItem = {
          ...existing,
          name: nextName,
          recipe: nextRecipe,
          updatedAt: new Date().toISOString()
        }
        const nextCustomThemes = state.customThemes.map((t) => (t.id === id ? updated : t))

        const wasLightPref = state.preferredLightThemeId === id
        const wasDarkPref = state.preferredDarkThemeId === id
        let preferredLightThemeId = state.preferredLightThemeId
        let preferredDarkThemeId = state.preferredDarkThemeId
        let themeMode = state.themeMode

        if (existing.recipe.base !== nextRecipe.base) {
          if (nextRecipe.base === 'dark' && wasLightPref) {
            preferredLightThemeId = DEFAULT_LIGHT_THEME_ID
            preferredDarkThemeId = id
            if (state.themeMode === 'light') themeMode = 'dark'
          } else if (nextRecipe.base === 'light' && wasDarkPref) {
            preferredDarkThemeId = DEFAULT_DARK_THEME_ID
            preferredLightThemeId = id
            if (state.themeMode === 'dark') themeMode = 'light'
          }
        }

        set({
          customThemes: nextCustomThemes,
          preferredLightThemeId,
          preferredDarkThemeId,
          themeMode
        })
        return updated
      },
      deleteCustomTheme: (id) => {
        const state = get()
        if (!state.customThemes.some((t) => t.id === id)) return
        const nextCustomThemes = state.customThemes.filter((t) => t.id !== id)
        set({
          customThemes: nextCustomThemes,
          preferredLightThemeId:
            state.preferredLightThemeId === id
              ? DEFAULT_LIGHT_THEME_ID
              : state.preferredLightThemeId,
          preferredDarkThemeId:
            state.preferredDarkThemeId === id ? DEFAULT_DARK_THEME_ID : state.preferredDarkThemeId
        })
      },
      setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setUiFontScale: (scale) =>
        set({
          uiFontScale: clampFontScale(
            scale,
            MIN_UI_FONT_SCALE,
            MAX_UI_FONT_SCALE,
            DEFAULT_UI_FONT_SCALE
          )
        }),
      setReadingFontScale: (scale) =>
        set({
          readingFontScale: clampFontScale(
            scale,
            MIN_READING_FONT_SCALE,
            MAX_READING_FONT_SCALE,
            DEFAULT_READING_FONT_SCALE
          )
        }),
      setReadingStemFontScale: (scale) =>
        set({
          readingStemFontScale: clampFontScale(
            scale,
            MIN_READING_STEM_FONT_SCALE,
            MAX_READING_STEM_FONT_SCALE,
            DEFAULT_READING_STEM_FONT_SCALE
          )
        }),
      setReadingOptionFontScale: (scale) =>
        set({
          readingOptionFontScale: clampFontScale(
            scale,
            MIN_READING_OPTION_FONT_SCALE,
            MAX_READING_OPTION_FONT_SCALE,
            DEFAULT_READING_OPTION_FONT_SCALE
          )
        }),
      resetReadingFontScales: () =>
        set({
          readingFontScale: DEFAULT_READING_FONT_SCALE,
          readingStemFontScale: DEFAULT_READING_STEM_FONT_SCALE,
          readingOptionFontScale: DEFAULT_READING_OPTION_FONT_SCALE
        }),
      resetFontScales: () =>
        set({
          uiFontScale: DEFAULT_UI_FONT_SCALE,
          readingFontScale: DEFAULT_READING_FONT_SCALE,
          readingStemFontScale: DEFAULT_READING_STEM_FONT_SCALE,
          readingOptionFontScale: DEFAULT_READING_OPTION_FONT_SCALE
        }),
      setLastPractice: (lastPractice) => set({ lastPractice }),
      setExamTargetDate: (date) =>
        set({
          examTargetDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ''
        }),
      setDailyGoalMinutes: (minutes) =>
        set({
          dailyGoalMinutes: Number.isFinite(minutes)
            ? Math.max(10, Math.min(240, Math.round(minutes)))
            : DEFAULT_DAILY_GOAL_MINUTES
        }),
      setAmbientMasterVolume: (volume) =>
        set((state) => ({
          ambientMasterVolume: clampAmbientVolume(volume, state.ambientMasterVolume)
        })),
      setAmbientDuckingMode: (mode) => {
        if (!isAmbientDuckingMode(mode)) return
        set({ ambientDuckingMode: mode })
      },
      setAmbientTrackState: (trackId, patch) => {
        const id = trackId.trim()
        if (!id) return
        set((state) => {
          const prev = state.ambientTracks[id] ?? {
            enabled: false,
            volume: DEFAULT_AMBIENT_TRACK_VOLUME
          }
          const nextEnabled = typeof patch.enabled === 'boolean' ? patch.enabled : prev.enabled
          const nextVolume =
            patch.volume !== undefined ? clampAmbientVolume(patch.volume, prev.volume) : prev.volume
          return {
            ambientTracks: {
              ...state.ambientTracks,
              [id]: {
                enabled: nextEnabled,
                volume: nextVolume
              }
            }
          }
        })
      },
      setCustomShortcut: (actionId, chord) => {
        if (!isShortcutActionId(actionId)) return
        if (chord === '') {
          set((state) => ({
            customShortcuts: {
              ...state.customShortcuts,
              [actionId]: ''
            }
          }))
          return
        }
        const validation = validateShortcutChordForAction(chord, actionId)
        if (!validation.ok) return
        const defaultChord = SHORTCUT_ACTION_MAP[actionId].defaultChord
        set((state) => {
          const next: CustomShortcutMap = { ...state.customShortcuts }
          if (validation.normalized === defaultChord) {
            delete next[actionId]
          } else {
            next[actionId] = validation.normalized
          }
          return { customShortcuts: next }
        })
      },
      swapOrReplaceShortcut: (actionId, chord, conflictActionId, mode) => {
        if (!isShortcutActionId(actionId) || !isShortcutActionId(conflictActionId)) return
        if (actionId === conflictActionId) return

        const validation = validateShortcutChordForAction(chord, actionId)
        if (!validation.ok) return
        const normalizedNewChord = validation.normalized

        set((state) => {
          const next: CustomShortcutMap = { ...state.customShortcuts }
          const assignAction = (targetId: ShortcutActionId, targetChord: string): void => {
            if (targetChord === SHORTCUT_ACTION_MAP[targetId].defaultChord) {
              delete next[targetId]
            } else {
              next[targetId] = targetChord
            }
          }

          if (mode === 'swap') {
            const prevTargetChord = getEffectiveShortcut(actionId, state.customShortcuts)
            if (prevTargetChord === '') {
              assignAction(actionId, normalizedNewChord)
              next[conflictActionId] = ''
            } else {
              const swapValidation = validateShortcutChordForAction(
                prevTargetChord,
                conflictActionId
              )
              if (!swapValidation.ok) return state
              assignAction(actionId, normalizedNewChord)
              assignAction(conflictActionId, swapValidation.normalized)
            }
          } else {
            assignAction(actionId, normalizedNewChord)
            next[conflictActionId] = ''
          }

          return { customShortcuts: next }
        })
      },
      resetCustomShortcut: (actionId) => {
        if (!isShortcutActionId(actionId)) return
        set((state) => {
          if (!(actionId in state.customShortcuts)) return state
          const next: CustomShortcutMap = { ...state.customShortcuts }
          delete next[actionId]
          return { customShortcuts: next }
        })
      },
      resetAllCustomShortcuts: () => set({ customShortcuts: {} }),
      setTranscriptMaskLevel: (level) => {
        if (!isTranscriptMaskLevel(level)) return
        set({ transcriptMaskLevel: level })
      },
      setSectionPreReadEnabled: (sectionPreReadEnabled) => set({ sectionPreReadEnabled }),
      setSectionDrillLevel: (level) => {
        if (!isSectionDrillLevel(level)) return
        set({ sectionDrillLevel: level })
      },
      setOnboardingCompleted: (onboardingCompleted) => set({ onboardingCompleted }),
      setTargetExamLevel: (targetExamLevel) => {
        if (!isTargetExamLevel(targetExamLevel)) return
        set({ targetExamLevel })
      },
      resetOnboarding: () => set({ onboardingCompleted: false })
    }),
    {
      name: SETTINGS_STORAGE_KEY,
      storage: createJSONStorage(() => safeSettingsStorage),
      merge: (persistedState, currentState) => mergeSettingsState(persistedState, currentState),
      onRehydrateStorage: () => (_state, error) => {
        if (error) {
          safeSettingsStorage.removeItem(SETTINGS_STORAGE_KEY)
        }
      }
    }
  )
)
