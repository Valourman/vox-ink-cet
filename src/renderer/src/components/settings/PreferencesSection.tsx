import type {
  PronounceAccent,
  PronounceEngineMode,
  PronounceSentenceProvider
} from '@shared/types/domain'
import { useShallow } from 'zustand/react/shallow'
import {
  SAMPLE_SENTENCE_FOR_PREVIEW,
  SENTENCE_PROVIDER_OPTIONS,
  speakSentence,
  speakWord
} from '../../lib/pronounce'
import {
  MAX_VOCAB_PRONOUNCE_RATE,
  MIN_VOCAB_PRONOUNCE_RATE,
  useSettingsStore
} from '../../stores/settings.store'
import {
  Badge,
  Button,
  Divider,
  InlineAlert,
  Input,
  LockIcon,
  RefreshIcon,
  SectionLabel,
  Segmented,
  Select,
  Slider,
  Switch,
  TrashIcon,
  VolumeIcon
} from '../ui'
import {
  buildAiTtsVoiceSelectOptions,
  buildEdgeNeuralVoiceSelectOptions,
  buildSentenceProviderSelectOptions,
  buildVoiceSelectOptions,
  formatPronounceCacheBytes,
  useEnglishVoices,
  usePronounceCacheManager
} from '../vocab/PronounceControls'

interface PreferencesSectionProps {
  lockPreferences: boolean
}

export function PreferencesSection({
  lockPreferences
}: PreferencesSectionProps): React.JSX.Element {
  const {
    hideTranscript,
    setHideTranscript,
    hideStem,
    setHideStem,
    highlightOptionFocus,
    setHighlightOptionFocus,
    clickWordLookup,
    setClickWordLookup,
    examTargetDate,
    setExamTargetDate,
    dailyGoalMinutes,
    setDailyGoalMinutes,
    vocabAutoPronounceUS,
    setVocabAutoPronounceUS,
    vocabPronounceAccent,
    setVocabPronounceAccent,
    vocabPronounceEngine,
    setVocabPronounceEngine,
    vocabPronounceRate,
    setVocabPronounceRate,
    vocabPronounceRepeat,
    setVocabPronounceRepeat,
    vocabPronounceVoiceUS,
    setVocabPronounceVoiceUS,
    vocabPronounceVoiceUK,
    setVocabPronounceVoiceUK,
    vocabSentenceProvider,
    setVocabSentenceProvider,
    vocabNeuralVoiceUS,
    setVocabNeuralVoiceUS,
    vocabNeuralVoiceUK,
    setVocabNeuralVoiceUK,
    vocabAiTtsVoice,
    setVocabAiTtsVoice
  } = useSettingsStore(
    useShallow((s) => ({
      hideTranscript: s.hideTranscript,
      setHideTranscript: s.setHideTranscript,
      hideStem: s.hideStem,
      setHideStem: s.setHideStem,
      highlightOptionFocus: s.highlightOptionFocus,
      setHighlightOptionFocus: s.setHighlightOptionFocus,
      clickWordLookup: s.clickWordLookup,
      setClickWordLookup: s.setClickWordLookup,
      examTargetDate: s.examTargetDate,
      setExamTargetDate: s.setExamTargetDate,
      dailyGoalMinutes: s.dailyGoalMinutes,
      setDailyGoalMinutes: s.setDailyGoalMinutes,
      vocabAutoPronounceUS: s.vocabAutoPronounceUS,
      setVocabAutoPronounceUS: s.setVocabAutoPronounceUS,
      vocabPronounceAccent: s.vocabPronounceAccent,
      setVocabPronounceAccent: s.setVocabPronounceAccent,
      vocabPronounceEngine: s.vocabPronounceEngine,
      setVocabPronounceEngine: s.setVocabPronounceEngine,
      vocabPronounceRate: s.vocabPronounceRate,
      setVocabPronounceRate: s.setVocabPronounceRate,
      vocabPronounceRepeat: s.vocabPronounceRepeat,
      setVocabPronounceRepeat: s.setVocabPronounceRepeat,
      vocabPronounceVoiceUS: s.vocabPronounceVoiceUS,
      setVocabPronounceVoiceUS: s.setVocabPronounceVoiceUS,
      vocabPronounceVoiceUK: s.vocabPronounceVoiceUK,
      setVocabPronounceVoiceUK: s.setVocabPronounceVoiceUK,
      vocabSentenceProvider: s.vocabSentenceProvider,
      setVocabSentenceProvider: s.setVocabSentenceProvider,
      vocabNeuralVoiceUS: s.vocabNeuralVoiceUS,
      setVocabNeuralVoiceUS: s.setVocabNeuralVoiceUS,
      vocabNeuralVoiceUK: s.vocabNeuralVoiceUK,
      setVocabNeuralVoiceUK: s.setVocabNeuralVoiceUK,
      vocabAiTtsVoice: s.vocabAiTtsVoice,
      setVocabAiTtsVoice: s.setVocabAiTtsVoice
    }))
  )

  const usVoiceOptions = buildVoiceSelectOptions(useEnglishVoices('us'))
  const ukVoiceOptions = buildVoiceSelectOptions(useEnglishVoices('uk'))
  const sentenceProviderOptions = buildSentenceProviderSelectOptions()
  const usNeuralVoiceOptions = buildEdgeNeuralVoiceSelectOptions('us')
  const ukNeuralVoiceOptions = buildEdgeNeuralVoiceSelectOptions('uk')
  const aiTtsVoiceOptions = buildAiTtsVoiceSelectOptions()
  const activeSentenceProviderHint =
    SENTENCE_PROVIDER_OPTIONS.find((item) => item.value === vocabSentenceProvider)?.hint ?? ''
  const {
    stats: cacheStats,
    loading: cacheLoading,
    clearing: clearingCache,
    refresh: refreshCacheStats,
    clear: clearCache
  } = usePronounceCacheManager(true)

  return (
    <section id="settings-group-preferences" className="space-y-4">
      <SectionLabel
        index="01"
        ruled
        aside={
          lockPreferences ? (
            <Badge tone="brand" className="gap-1">
              <LockIcon size="xs" />
              模考期间锁定
            </Badge>
          ) : (
            <Badge tone="ok">实时自动生效</Badge>
          )
        }
      >
        训练偏好
      </SectionLabel>

      {lockPreferences && (
        <InlineAlert tone="info">
          全真模考模式进行中，已自动强制开启盲听与隐藏题干，模考结束前不可修改。
        </InlineAlert>
      )}

      <Switch
        label="隐藏听力原文（盲听训练）"
        description="播放与做题时不默认显示逐句原文，面板中仍可随时点开对照。"
        checked={lockPreferences ? true : hideTranscript}
        disabled={lockPreferences}
        onCheckedChange={setHideTranscript}
      />

      <Switch
        label="隐藏题目题干（考场模式）"
        description="题干在音频中念出，界面只保留 A-D 选项，还原真实考场形式。"
        checked={lockPreferences ? true : hideStem}
        disabled={lockPreferences}
        onCheckedChange={setHideStem}
      />

      <Switch
        label="选项差异焦点词高亮（自主练习）"
        description="自主练习时淡化同题 4 个选项的共有骨架，突出各自独有核心实词，培养考场扫读习惯。"
        checked={lockPreferences ? false : highlightOptionFocus}
        disabled={lockPreferences}
        onCheckedChange={setHighlightOptionFocus}
      />

      <Switch
        label="选项点击查词（自主练习与复盘）"
        description="点击选项中任意英文单词或划选短语即可弹出释义与发音，不会误触改选答案。"
        checked={lockPreferences ? false : clickWordLookup}
        disabled={lockPreferences}
        onCheckedChange={setClickWordLookup}
      />

      <Divider />

      <SectionLabel index="01-B" ruled>
        备考计划与每日目标
      </SectionLabel>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="目标四六级考期（倒计时）"
          type="date"
          value={examTargetDate}
          onChange={(e) => setExamTargetDate(e.target.value)}
          hint="设置后将在首页学习总控台实时展示距考试剩余天数"
        />

        <div className="space-y-1.5">
          <Slider
            label="每日专注时长目标"
            value={dailyGoalMinutes}
            valueText={`${dailyGoalMinutes} 分钟`}
            min={10}
            max={180}
            step={5}
            onValueChange={setDailyGoalMinutes}
          />
          <p className="text-caption text-ink-3">
            首页「今日学习总控台」将按此目标统计今日达标进度。
          </p>
        </div>
      </div>

      <Divider />

      <SectionLabel
        index="01-C"
        ruled
        aside={
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="subtle"
              leftIcon={<VolumeIcon size="xs" />}
              onClick={() => speakWord('pronunciation')}
            >
              试听单词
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
        }
      >
        词汇发音与朗读引擎
      </SectionLabel>

      <Switch
        label="背词自动播放单词发音"
        description="在考纲词书与生词本切换词卡时自动朗读当前口音发音。"
        checked={vocabAutoPronounceUS}
        onCheckedChange={setVocabAutoPronounceUS}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <span className="block text-fine font-medium text-ink">默认发音口音</span>
          <Segmented<PronounceAccent>
            fullWidth
            aria-label="默认发音口音"
            value={vocabPronounceAccent}
            onChange={setVocabPronounceAccent}
            options={[
              { label: 'US 美式发音', value: 'us' },
              { label: 'UK 英式发音', value: 'uk' }
            ]}
          />
          <p className="text-caption text-ink-3">四六级听力以美式与英式混合为主，可按备考偏好切换。</p>
        </div>

        <div className="space-y-1.5">
          <span className="block text-fine font-medium text-ink">发音音源模式</span>
          <Segmented<PronounceEngineMode>
            fullWidth
            aria-label="发音音源模式"
            value={vocabPronounceEngine}
            onChange={setVocabPronounceEngine}
            options={[
              { label: '自然在线缓存', value: 'hybrid' },
              { label: '纯离线系统语音', value: 'offline' }
            ]}
          />
          <p className="text-caption text-ink-3">
            单词走词典真人录音、例句走多源自然语音并自动落盘缓存，断网时无缝降级为离线语音。
          </p>
        </div>
      </div>

      {vocabPronounceEngine === 'hybrid' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Select
              label="例句在线语音引擎"
              size="sm"
              options={sentenceProviderOptions}
              value={vocabSentenceProvider}
              onChange={(e) =>
                setVocabSentenceProvider(e.target.value as PronounceSentenceProvider)
              }
            />
            {activeSentenceProviderHint && (
              <p className="text-caption text-ink-3">{activeSentenceProviderHint}</p>
            )}
          </div>

          {vocabSentenceProvider === 'edge' && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Select
                label="美式神经音色"
                size="sm"
                options={usNeuralVoiceOptions}
                value={vocabNeuralVoiceUS}
                onChange={(e) => setVocabNeuralVoiceUS(e.target.value)}
              />
              <Select
                label="英式神经音色"
                size="sm"
                options={ukNeuralVoiceOptions}
                value={vocabNeuralVoiceUK}
                onChange={(e) => setVocabNeuralVoiceUK(e.target.value)}
              />
            </div>
          )}

          {vocabSentenceProvider === 'ai' && (
            <div className="space-y-1.5">
              <Select
                label="AI 语音音色"
                size="sm"
                options={aiTtsVoiceOptions}
                value={vocabAiTtsVoice}
                onChange={(e) => setVocabAiTtsVoice(e.target.value)}
              />
              <p className="text-caption text-ink-3">
                复用下方「AI 服务」凭证调用 <code>/audio/speech</code>，如当前接口不支持将自动回落免费自然源。
              </p>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Slider
            label="词汇与例句朗读语速"
            value={vocabPronounceRate}
            valueText={`${vocabPronounceRate.toFixed(2)}x`}
            min={MIN_VOCAB_PRONOUNCE_RATE}
            max={MAX_VOCAB_PRONOUNCE_RATE}
            step={0.05}
            onValueChange={setVocabPronounceRate}
          />
          <p className="text-caption text-ink-3">在线真人音频与系统语音统一变速不变调。</p>
        </div>

        <div className="space-y-1.5">
          <span className="block text-fine font-medium text-ink">单词连播次数</span>
          <Segmented<1 | 2 | 3>
            fullWidth
            aria-label="单词连播次数"
            value={vocabPronounceRepeat}
            onChange={setVocabPronounceRepeat}
            options={[
              { label: '1 遍', value: 1 },
              { label: '2 遍', value: 2 },
              { label: '3 遍', value: 3 }
            ]}
          />
          <p className="text-caption text-ink-3">多遍连播每遍间隔 420ms，例句朗读始终单遍播放。</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex items-end gap-2">
          <Select
            label="美式离线音色（en-US）"
            size="sm"
            containerClassName="min-w-0 flex-1"
            options={usVoiceOptions}
            value={vocabPronounceVoiceUS}
            onChange={(e) => setVocabPronounceVoiceUS(e.target.value)}
          />
          <Button
            size="sm"
            variant="subtle"
            onClick={() => speakWord('schedule', { accent: 'us', engine: 'offline' })}
          >
            试听
          </Button>
        </div>

        <div className="flex items-end gap-2">
          <Select
            label="英式离线音色（en-GB）"
            size="sm"
            containerClassName="min-w-0 flex-1"
            options={ukVoiceOptions}
            value={vocabPronounceVoiceUK}
            onChange={(e) => setVocabPronounceVoiceUK(e.target.value)}
          />
          <Button
            size="sm"
            variant="subtle"
            onClick={() => speakWord('schedule', { accent: 'uk', engine: 'offline' })}
          >
            试听
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-ctl border border-line bg-surface-sunken/60 px-3.5 py-2.5">
        <div className="min-w-0 space-y-0.5">
          <p className="text-fine font-medium text-ink">
            本地发音缓存：
            <span className="ml-1 font-mono text-ink-2">
              {cacheStats
                ? `${cacheStats.count} 个文件 · ${formatPronounceCacheBytes(cacheStats.byteSize)}`
                : cacheLoading
                  ? '读取中…'
                  : '暂无数据'}
            </span>
          </p>
          {cacheStats?.cacheDir && (
            <p className="truncate font-mono text-micro text-ink-3" title={cacheStats.cacheDir}>
              目录：{cacheStats.cacheDir}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="xs"
            variant="ghost"
            leftIcon={<RefreshIcon size="xs" />}
            loading={cacheLoading}
            onClick={() => void refreshCacheStats()}
          >
            刷新
          </Button>
          <Button
            size="xs"
            variant="danger"
            leftIcon={<TrashIcon size="xs" />}
            loading={clearingCache}
            disabled={!cacheStats || cacheStats.count === 0}
            onClick={() => void clearCache()}
          >
            一键清理缓存
          </Button>
        </div>
      </div>
    </section>
  )
}
