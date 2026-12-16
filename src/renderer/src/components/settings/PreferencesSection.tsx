import { useEffect, useState } from 'react'
import type {
  AnnotationColorLabels,
  PronounceAccent,
  PronounceEngineMode,
  PronounceSentenceProvider,
  TextAnnotationColor
} from '@shared/types/domain'
import { useShallow } from 'zustand/react/shallow'
import { call, toIpcError } from '../../lib/ipc'
import { cn } from '../../lib/cn'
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
  CheckIcon,
  CollapsibleSection,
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
  VolumeIcon,
  toast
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
  onReopenOnboarding?: () => void
}

const DEFAULT_COLOR_LABELS: AnnotationColorLabels = {
  amber: '同义替换',
  rose: '干扰陷阱',
  teal: '长难句',
  violet: '熟词僻义'
}

const ANNOTATION_COLOR_META: Array<{
  color: TextAnnotationColor
  title: string
  dotClass: string
}> = [
  { color: 'amber', title: '琥珀黄', dotClass: 'bg-amber-500' },
  { color: 'rose', title: '玫瑰红', dotClass: 'bg-rose-500' },
  { color: 'teal', title: '青碧绿', dotClass: 'bg-teal-500' },
  { color: 'violet', title: '紫罗兰', dotClass: 'bg-violet-500' }
]

export function PreferencesSection({
  lockPreferences,
  onReopenOnboarding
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
    setVocabAiTtsVoice,
    resetOnboarding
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
      setVocabAiTtsVoice: s.setVocabAiTtsVoice,
      resetOnboarding: s.resetOnboarding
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

  const [colorLabels, setColorLabels] = useState<AnnotationColorLabels>(DEFAULT_COLOR_LABELS)
  const [savedColorLabels, setSavedColorLabels] =
    useState<AnnotationColorLabels>(DEFAULT_COLOR_LABELS)
  const [savingColorLabels, setSavingColorLabels] = useState(false)

  useEffect(() => {
    let active = true
    void call(() => window.api.annotation.getColorLabels())
      .then((res) => {
        if (!active) return
        setColorLabels(res)
        setSavedColorLabels(res)
      })
      .catch(() => {
        // 静默使用默认标签
      })
    return () => {
      active = false
    }
  }, [])

  const isColorLabelsDirty = ANNOTATION_COLOR_META.some(
    ({ color }) => colorLabels[color].trim() !== savedColorLabels[color].trim()
  )

  const handleSaveColorLabels = async (): Promise<void> => {
    if (savingColorLabels) return
    const nextLabels: AnnotationColorLabels = {
      amber: colorLabels.amber.trim() || DEFAULT_COLOR_LABELS.amber,
      rose: colorLabels.rose.trim() || DEFAULT_COLOR_LABELS.rose,
      teal: colorLabels.teal.trim() || DEFAULT_COLOR_LABELS.teal,
      violet: colorLabels.violet.trim() || DEFAULT_COLOR_LABELS.violet
    }
    setSavingColorLabels(true)
    try {
      const persisted = await call(() => window.api.annotation.setColorLabels(nextLabels))
      setColorLabels(persisted)
      setSavedColorLabels(persisted)
      toast.success('文本高亮标签已保存')
    } catch (e) {
      toast.error(`保存失败：${toIpcError(e).message}`)
    } finally {
      setSavingColorLabels(false)
    }
  }

  const handleResetDefaultColorLabels = async (): Promise<void> => {
    if (savingColorLabels) return
    setSavingColorLabels(true)
    try {
      const persisted = await call(() =>
        window.api.annotation.setColorLabels(DEFAULT_COLOR_LABELS)
      )
      setColorLabels(persisted)
      setSavedColorLabels(persisted)
      toast.success('已恢复默认 4 色高亮标签')
    } catch (e) {
      toast.error(`恢复失败：${toIpcError(e).message}`)
    } finally {
      setSavingColorLabels(false)
    }
  }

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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-ctl border border-line bg-surface-sunken/50 px-3.5 py-2.5">
        <div className="min-w-0 space-y-0.5">
          <p className="text-fine font-medium text-ink">备考初始化向导</p>
          <p className="text-caption text-ink-3">
            重新选择 CET-4 / CET-6 备考级别、目标考期与每日专注目标。
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={lockPreferences}
          onClick={() => {
            resetOnboarding()
            onReopenOnboarding?.()
          }}
        >
          重新打开新手引导
        </Button>
      </div>

      <Divider />

      <CollapsibleSection
        variant="card"
        index="01-C"
        title="词汇发音与朗读引擎"
        defaultOpen={false}
        summary={`${vocabPronounceAccent === 'us' ? 'US 美式' : 'UK 英式'} · ${vocabPronounceEngine === 'hybrid' ? '自然在线缓存' : '纯离线系统'}`}
        summaryWhenCollapsedOnly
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
        bodyClassName="space-y-4 px-4 py-4"
      >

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
      </CollapsibleSection>

      <CollapsibleSection
        variant="card"
        index="01-D"
        title="文本高亮标签"
        defaultOpen={false}
        summary={
          <span className="inline-flex items-center gap-1.5">
            {ANNOTATION_COLOR_META.map(({ color, dotClass }) => (
              <span key={color} className="inline-flex items-center gap-1">
                <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', dotClass)} />
                <span>{colorLabels[color] || DEFAULT_COLOR_LABELS[color]}</span>
              </span>
            ))}
          </span>
        }
        summaryWhenCollapsedOnly
        aside={
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="ghost"
              disabled={savingColorLabels}
              onClick={() => void handleResetDefaultColorLabels()}
            >
              恢复默认
            </Button>
            <Button
              size="xs"
              variant="primary"
              leftIcon={<CheckIcon size="xs" />}
              loading={savingColorLabels}
              disabled={!isColorLabelsDirty}
              onClick={() => void handleSaveColorLabels()}
            >
              保存标签
            </Button>
          </div>
        }
        bodyClassName="space-y-3 px-4 py-4"
      >
      <p className="text-caption text-ink-3">
        自定义听力原文与阅读段落中 4 色高亮笔对应的复习标签名称，修改后将在划词工具栏与错题本「批注笔记」中心同步生效。
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {ANNOTATION_COLOR_META.map(({ color, title, dotClass }) => (
          <div
            key={color}
            className="flex items-end gap-2.5 rounded-ctl border border-line bg-surface-sunken/50 p-2.5"
          >
            <span
              aria-hidden="true"
              className={cn('mb-2 h-3.5 w-3.5 shrink-0 rounded-full', dotClass)}
            />
            <Input
              size="sm"
              label={title}
              containerClassName="min-w-0 flex-1"
              maxLength={16}
              value={colorLabels[color]}
              placeholder={DEFAULT_COLOR_LABELS[color]}
              onChange={(e) =>
                setColorLabels((prev) => ({
                  ...prev,
                  [color]: e.target.value
                }))
              }
            />
          </div>
        ))}
      </div>
      </CollapsibleSection>
    </section>
  )
}
