import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type {
  PronounceAccent,
  PronounceCacheStats,
  PronounceEngineMode,
  PronounceSentenceProvider
} from '@shared/types/domain'
import { useShallow } from 'zustand/react/shallow'
import { cn } from '../../lib/cn'
import { call } from '../../lib/ipc'
import {
  AI_TTS_VOICE_OPTIONS,
  EDGE_NEURAL_VOICE_OPTIONS,
  SAMPLE_SENTENCE_FOR_PREVIEW,
  SENTENCE_PROVIDER_OPTIONS,
  clearMemoryPronounceCache,
  getPronounceState,
  listEnglishVoices,
  speakSentence,
  speakWord,
  subscribePronounceFallback,
  subscribePronounceState,
  subscribeVoices
} from '../../lib/pronounce'
import {
  MAX_VOCAB_PRONOUNCE_RATE,
  MIN_VOCAB_PRONOUNCE_RATE,
  useSettingsStore
} from '../../stores/settings.store'
import {
  Button,
  IconButton,
  Popover,
  Segmented,
  Select,
  SlidersIcon,
  Slider,
  Spinner,
  TrashIcon,
  VolumeIcon,
  toast,
  type SelectOption
} from '../ui'

const FALLBACK_TOAST_COOLDOWN_MS = 60_000
let fallbackToastBound = false
let lastFallbackToastAt = 0

function ensureFallbackToastListener(): void {
  if (fallbackToastBound) return
  fallbackToastBound = true
  subscribePronounceFallback((event) => {
    if (event.kind !== 'sentence') return
    const now = Date.now()
    if (now - lastFallbackToastAt < FALLBACK_TOAST_COOLDOWN_MS) return
    lastFallbackToastAt = now
    toast.info('在线例句语音暂不可用，已自动切换系统离线语音朗读')
  })
}

export function formatPronounceCacheBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function useEnglishVoices(accent: PronounceAccent): SpeechSynthesisVoice[] {
  const [version, setVersion] = useState(0)

  useEffect(() => {
    return subscribeVoices(() => setVersion((v) => v + 1))
  }, [])

  // version 用于在 voiceschanged 触发后重新拉取系统音色列表
  void version
  return listEnglishVoices(accent)
}

export function buildVoiceSelectOptions(voices: readonly SpeechSynthesisVoice[]): SelectOption[] {
  return [
    { label: '系统自动优选', value: '' },
    ...voices.map((voice) => ({
      label: `${voice.name}${voice.localService ? '（本地）' : '（在线）'}`,
      value: voice.voiceURI
    }))
  ]
}

export function buildSentenceProviderSelectOptions(): SelectOption[] {
  return SENTENCE_PROVIDER_OPTIONS.map((item) => ({
    label: item.label,
    value: item.value
  }))
}

export function buildEdgeNeuralVoiceSelectOptions(accent: PronounceAccent): SelectOption[] {
  return EDGE_NEURAL_VOICE_OPTIONS.filter((v) => v.accent === accent).map((v) => ({
    label: v.label,
    value: v.value
  }))
}

export function buildAiTtsVoiceSelectOptions(): SelectOption[] {
  return AI_TTS_VOICE_OPTIONS.map((v) => ({
    label: v.label,
    value: v.value
  }))
}

export function usePronounceCacheManager(autoLoad = true): {
  stats: PronounceCacheStats | null
  loading: boolean
  clearing: boolean
  refresh: () => Promise<void>
  clear: () => Promise<void>
} {
  const [stats, setStats] = useState<PronounceCacheStats | null>(null)
  const [loading, setLoading] = useState(false)
  const [clearing, setClearing] = useState(false)

  const refresh = useCallback(async (): Promise<void> => {
    if (!window.api?.vocab?.pronounceCacheStats) return
    setLoading(true)
    try {
      const next = await call(() => window.api.vocab.pronounceCacheStats())
      setStats(next)
    } catch {
      // 忽略缓存统计加载失败
    } finally {
      setLoading(false)
    }
  }, [])

  const clear = useCallback(async (): Promise<void> => {
    if (!window.api?.vocab?.clearPronounceCache) return
    setClearing(true)
    try {
      const res = await call(() => window.api.vocab.clearPronounceCache())
      clearMemoryPronounceCache()
      await refresh()
      toast.success(`已清理 ${res.cleared} 个发音缓存文件`)
    } catch (err) {
      toast.error(`清理发音缓存失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setClearing(false)
    }
  }, [refresh])

  useEffect(() => {
    if (autoLoad) {
      void refresh()
    }
  }, [autoLoad, refresh])

  return { stats, loading, clearing, refresh, clear }
}

interface AutoPronounceToggleProps {
  /** 切换为开启后若需要立即触发回调（例如朗读当前卡片单词） */
  onEnable?: () => void
  className?: string
}

/**
 * 一键开关「背词自动播放发音」，文案随全局口音动态切换，状态持久化于 settings.store。
 */
export function AutoPronounceToggle({
  onEnable,
  className
}: AutoPronounceToggleProps): React.JSX.Element {
  const { enabled, setEnabled, accent } = useSettingsStore(
    useShallow((s) => ({
      enabled: s.vocabAutoPronounceUS,
      setEnabled: s.setVocabAutoPronounceUS,
      accent: s.vocabPronounceAccent
    }))
  )

  const accentName = accent === 'uk' ? '英音' : '美音'

  const handleToggle = (): void => {
    const next = !enabled
    setEnabled(next)
    if (next) {
      onEnable?.()
    }
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={`背单词自动播放${accentName}`}
      title={
        enabled
          ? `${accentName}自动播报已开启：进入或切换单词时自动朗读${accentName}，点击关闭`
          : `${accentName}自动播报已关闭：点击开启切词自动朗读${accentName}`
      }
      onClick={handleToggle}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-ctl border px-2.5 text-caption font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40',
        enabled
          ? 'border-accent/40 bg-accent-soft text-accent hover:border-accent/60'
          : 'border-line bg-surface-sunken text-ink-3 hover:border-line-strong hover:text-ink',
        className
      )}
    >
      <VolumeIcon size="xs" className={cn(!enabled && 'opacity-55')} />
      <span className="whitespace-nowrap">
        {accentName}自动播：{enabled ? '开' : '关'}
      </span>
    </button>
  )
}

interface USPronounceButtonProps {
  word: string
  /** 可选指定口音；不传时跟随全局口音设置 */
  accent?: PronounceAccent
  /** 是否以紧凑图标模式渲染（用于列表卡片 / 弹窗） */
  compact?: boolean
  /** 快捷键提示文案（如 "R" 或 "Alt+R"） */
  shortcutHint?: string
  className?: string
}

/**
 * 单词发音手动重播按钮（未传 accent 时自动跟随全局口音，播放该词时带脉冲高亮态）。
 */
export function USPronounceButton({
  word,
  accent,
  compact = false,
  shortcutHint,
  className
}: USPronounceButtonProps): React.JSX.Element {
  const globalAccent = useSettingsStore((s) => s.vocabPronounceAccent)
  const playback = useSyncExternalStore(subscribePronounceState, getPronounceState)

  const targetAccent = accent ?? globalAccent
  const badgeText = targetAccent === 'uk' ? 'UK' : 'US'
  const accentLabel = targetAccent === 'uk' ? '英式发音' : '美式发音'
  const normalizedWord = word.replace(/\s+/g, ' ').trim().toLowerCase()
  const isPlaying =
    playback.playing &&
    playback.kind === 'word' &&
    Boolean(normalizedWord) &&
    playback.text?.toLowerCase() === normalizedWord &&
    playback.accent === targetAccent

  const label = shortcutHint
    ? `播放 ${word} ${accentLabel} (${shortcutHint})`
    : `播放 ${word} ${accentLabel}`

  const handlePlay = (): void => {
    speakWord(word, accent ? { accent } : {})
  }

  if (compact) {
    return (
      <IconButton
        label={label}
        size="sm"
        active={isPlaying}
        onClick={handlePlay}
        className={cn(isPlaying && 'ring-1 ring-accent/35', className)}
      >
        <VolumeIcon size="xs" className={cn(isPlaying && 'animate-pulse')} />
      </IconButton>
    )
  }

  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={isPlaying}
      title={label}
      onClick={handlePlay}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1 rounded-pill border px-2.5 text-caption font-medium transition-colors duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40',
        isPlaying
          ? 'border-accent/65 bg-accent-soft text-accent shadow-sm ring-1 ring-accent/30'
          : 'border-line bg-surface-sunken/80 text-ink-2 hover:border-accent/50 hover:bg-accent-soft hover:text-accent',
        className
      )}
    >
      <VolumeIcon size="xs" className={cn(isPlaying && 'animate-pulse')} />
      <span className="font-mono text-micro font-semibold tracking-wider uppercase">
        {badgeText}
      </span>
    </button>
  )
}

interface SentencePronounceButtonProps {
  sentence: string
  accent?: PronounceAccent
  compact?: boolean
  label?: string
  className?: string
}

/**
 * 例句朗读按钮：支持加载微态、播放脉冲高亮态与在线降级离线语音轻提示。
 */
export function SentencePronounceButton({
  sentence,
  accent,
  compact = false,
  label = '朗读例句',
  className
}: SentencePronounceButtonProps): React.JSX.Element {
  useEffect(() => {
    ensureFallbackToastListener()
  }, [])

  const { globalAccent, engine } = useSettingsStore(
    useShallow((s) => ({
      globalAccent: s.vocabPronounceAccent,
      engine: s.vocabPronounceEngine
    }))
  )
  const playback = useSyncExternalStore(subscribePronounceState, getPronounceState)

  const targetAccent = accent ?? globalAccent
  const normalizedSentence = sentence.replace(/\s+/g, ' ').trim()
  const isCurrent =
    playback.playing &&
    playback.kind === 'sentence' &&
    Boolean(normalizedSentence) &&
    playback.text === normalizedSentence &&
    playback.accent === targetAccent

  const isLoading = isCurrent && playback.loading
  const isOfflineFallback = isCurrent && !playback.loading && engine === 'hybrid' && playback.source === 'offline'

  const buttonTitle = isLoading
    ? '正在获取例句自然语音…'
    : isOfflineFallback
      ? '在线语音暂不可用，当前以系统离线语音朗读'
      : label

  const displayLabel = isLoading ? '加载中…' : isOfflineFallback ? '离线朗读' : label

  const handlePlay = (): void => {
    speakSentence(sentence, accent ? { accent } : {})
  }

  if (compact) {
    return (
      <IconButton
        label={buttonTitle}
        size="sm"
        active={isCurrent}
        onClick={handlePlay}
        className={cn(isCurrent && 'ring-1 ring-accent/35', className)}
      >
        {isLoading ? (
          <Spinner size="sm" label="正在获取例句语音" />
        ) : (
          <VolumeIcon size="xs" className={cn(isCurrent && 'animate-pulse')} />
        )}
      </IconButton>
    )
  }

  return (
    <button
      type="button"
      aria-label={buttonTitle}
      aria-pressed={isCurrent}
      aria-busy={isLoading}
      title={buttonTitle}
      onClick={handlePlay}
      className={cn(
        'inline-flex h-7 shrink-0 items-center gap-1 rounded-pill border px-2 text-caption font-medium transition-colors duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40',
        isCurrent
          ? 'border-accent/65 bg-accent-soft text-accent shadow-sm ring-1 ring-accent/30'
          : 'border-line bg-surface-sunken/80 text-ink-2 hover:border-accent/50 hover:bg-accent-soft hover:text-accent',
        className
      )}
    >
      {isLoading ? (
        <Spinner size="sm" className="h-3 w-3" label="正在获取例句语音" />
      ) : (
        <VolumeIcon size="xs" className={cn(isCurrent && 'animate-pulse')} />
      )}
      <span>{displayLabel}</span>
    </button>
  )
}

interface PronounceSettingsPopoverProps {
  className?: string
}

function PronounceSettingsBody(): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const {
    accent,
    setAccent,
    engine,
    setEngine,
    sentenceProvider,
    setSentenceProvider,
    neuralVoiceUS,
    setNeuralVoiceUS,
    neuralVoiceUK,
    setNeuralVoiceUK,
    aiTtsVoice,
    setAiTtsVoice,
    rate,
    setRate,
    repeat,
    setRepeat,
    voiceUS,
    setVoiceUS,
    voiceUK,
    setVoiceUK
  } = useSettingsStore(
    useShallow((s) => ({
      accent: s.vocabPronounceAccent,
      setAccent: s.setVocabPronounceAccent,
      engine: s.vocabPronounceEngine,
      setEngine: s.setVocabPronounceEngine,
      sentenceProvider: s.vocabSentenceProvider,
      setSentenceProvider: s.setVocabSentenceProvider,
      neuralVoiceUS: s.vocabNeuralVoiceUS,
      setNeuralVoiceUS: s.setVocabNeuralVoiceUS,
      neuralVoiceUK: s.vocabNeuralVoiceUK,
      setNeuralVoiceUK: s.setVocabNeuralVoiceUK,
      aiTtsVoice: s.vocabAiTtsVoice,
      setAiTtsVoice: s.setVocabAiTtsVoice,
      rate: s.vocabPronounceRate,
      setRate: s.setVocabPronounceRate,
      repeat: s.vocabPronounceRepeat,
      setRepeat: s.setVocabPronounceRepeat,
      voiceUS: s.vocabPronounceVoiceUS,
      setVoiceUS: s.setVocabPronounceVoiceUS,
      voiceUK: s.vocabPronounceVoiceUK,
      setVoiceUK: s.setVocabPronounceVoiceUK
    }))
  )

  const voices = useEnglishVoices(accent)
  const voiceOptions = buildVoiceSelectOptions(voices)
  const sentenceProviderOptions = buildSentenceProviderSelectOptions()
  const edgeVoiceOptions = buildEdgeNeuralVoiceSelectOptions(accent)
  const aiVoiceOptions = buildAiTtsVoiceSelectOptions()

  const currentOfflineVoice = accent === 'uk' ? voiceUK : voiceUS
  const setCurrentOfflineVoice = accent === 'uk' ? setVoiceUK : setVoiceUS
  const currentNeuralVoice = accent === 'uk' ? neuralVoiceUK : neuralVoiceUS
  const setCurrentNeuralVoice = accent === 'uk' ? setNeuralVoiceUK : setNeuralVoiceUS

  const { stats, clearing, refresh, clear } = usePronounceCacheManager(false)

  useEffect(() => {
    const popoverEl = containerRef.current?.closest('[popover]')
    if (!popoverEl) return
    const handleToggle = (ev: Event): void => {
      if ((ev as Event & { newState?: string }).newState === 'open') {
        void refresh()
      }
    }
    popoverEl.addEventListener('toggle', handleToggle)
    return () => popoverEl.removeEventListener('toggle', handleToggle)
  }, [refresh])

  return (
    <div ref={containerRef} className="space-y-3.5">
      <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
        <span className="text-fine font-semibold text-ink">发音与朗读设置</span>
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant="subtle"
            leftIcon={<VolumeIcon size="xs" />}
            onClick={() => speakWord('schedule')}
          >
            试听词
          </Button>
          <Button
            size="xs"
            variant="outline"
            leftIcon={<VolumeIcon size="xs" />}
            onClick={() => speakSentence(SAMPLE_SENTENCE_FOR_PREVIEW)}
          >
            试听例句
          </Button>
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="block text-caption font-medium text-ink-2">口音偏好</span>
        <Segmented<PronounceAccent>
          fullWidth
          size="sm"
          aria-label="口音偏好"
          value={accent}
          onChange={setAccent}
          options={[
            { label: 'US 美音', value: 'us' },
            { label: 'UK 英音', value: 'uk' }
          ]}
        />
      </div>

      <div className="space-y-1.5">
        <span className="block text-caption font-medium text-ink-2">音源模式</span>
        <Segmented<PronounceEngineMode>
          fullWidth
          size="sm"
          aria-label="音源模式"
          value={engine}
          onChange={setEngine}
          options={[
            { label: '自然在线缓存', value: 'hybrid' },
            { label: '纯离线', value: 'offline' }
          ]}
        />
      </div>

      {engine === 'hybrid' && (
        <div className="space-y-2">
          <Select
            label="例句在线语音引擎"
            size="sm"
            options={sentenceProviderOptions}
            value={sentenceProvider}
            onChange={(e) => setSentenceProvider(e.target.value as PronounceSentenceProvider)}
          />

          {sentenceProvider === 'edge' && (
            <Select
              label={`${accent === 'uk' ? '英式' : '美式'}微软神经音色`}
              size="sm"
              options={edgeVoiceOptions}
              value={currentNeuralVoice}
              onChange={(e) => setCurrentNeuralVoice(e.target.value)}
            />
          )}

          {sentenceProvider === 'ai' && (
            <Select
              label="AI 语音音色"
              size="sm"
              options={aiVoiceOptions}
              value={aiTtsVoice}
              onChange={(e) => setAiTtsVoice(e.target.value)}
            />
          )}
        </div>
      )}

      <Slider
        label="朗读语速"
        value={rate}
        valueText={`${rate.toFixed(2)}x`}
        min={MIN_VOCAB_PRONOUNCE_RATE}
        max={MAX_VOCAB_PRONOUNCE_RATE}
        step={0.05}
        onValueChange={setRate}
      />

      <div className="space-y-1.5">
        <span className="block text-caption font-medium text-ink-2">单词连播次数</span>
        <Segmented<1 | 2 | 3>
          fullWidth
          size="sm"
          aria-label="单词连播次数"
          value={repeat}
          onChange={setRepeat}
          options={[
            { label: '1 遍', value: 1 },
            { label: '2 遍', value: 2 },
            { label: '3 遍', value: 3 }
          ]}
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-end gap-2">
          <Select
            label={`${accent === 'uk' ? '英式' : '美式'}离线兜底音色`}
            size="sm"
            containerClassName="min-w-0 flex-1"
            options={voiceOptions}
            value={currentOfflineVoice}
            onChange={(e) => setCurrentOfflineVoice(e.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => speakWord('schedule', { engine: 'offline' })}
            title="使用当前所选离线系统音色试听"
          >
            试听音色
          </Button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5 text-caption text-ink-3">
        <span className="min-w-0 truncate">
          缓存：
          {stats ? `${stats.count} 条 · ${formatPronounceCacheBytes(stats.byteSize)}` : '读取中…'}
        </span>
        <Button
          size="xs"
          variant="ghost"
          leftIcon={<TrashIcon size="xs" />}
          loading={clearing}
          disabled={!stats || stats.count === 0}
          onClick={() => void clear()}
        >
          清空缓存
        </Button>
      </div>
    </div>
  )
}

/**
 * 词书与生词本工具栏快捷发音设置气泡弹窗。
 */
export function PronounceSettingsPopover({
  className
}: PronounceSettingsPopoverProps): React.JSX.Element {
  const { accent, engine, rate, repeat } = useSettingsStore(
    useShallow((s) => ({
      accent: s.vocabPronounceAccent,
      engine: s.vocabPronounceEngine,
      rate: s.vocabPronounceRate,
      repeat: s.vocabPronounceRepeat
    }))
  )

  return (
    <Popover
      placement="bottom-end"
      aria-label="发音与朗读设置"
      className="w-80 p-4"
      renderTrigger={(triggerProps, { open }) => (
        <Button
          {...triggerProps}
          size="sm"
          variant={open ? 'outline' : 'subtle'}
          leftIcon={<SlidersIcon size="xs" />}
          className={cn(open && 'border-accent/55 bg-accent-soft text-accent', className)}
        >
          <span className="whitespace-nowrap">
            {accent === 'uk' ? 'UK' : 'US'} · {engine === 'hybrid' ? '自然' : '离线'} ·{' '}
            {rate.toFixed(2)}x{repeat > 1 ? ` ×${repeat}` : ''}
          </span>
        </Button>
      )}
    >
      <PronounceSettingsBody />
    </Popover>
  )
}
