import { useShallow } from 'zustand/react/shallow'
import { cn } from '../../lib/cn'
import {
  DEFAULT_READING_FONT_SCALE,
  DEFAULT_READING_OPTION_FONT_SCALE,
  DEFAULT_READING_STEM_FONT_SCALE,
  DEFAULT_UI_FONT_SCALE,
  FONT_SCALE_STEP,
  MAX_READING_FONT_SCALE,
  MAX_READING_OPTION_FONT_SCALE,
  MAX_READING_STEM_FONT_SCALE,
  MAX_UI_FONT_SCALE,
  MIN_READING_FONT_SCALE,
  MIN_READING_OPTION_FONT_SCALE,
  MIN_READING_STEM_FONT_SCALE,
  MIN_UI_FONT_SCALE,
  useSettingsStore
} from '../../stores/settings.store'
import { Button, CollapsibleSection, RefreshIcon, Slider } from '../ui'

const UI_PRESETS = [
  { label: '90%', value: 90 },
  { label: '100% 默认', value: 100 },
  { label: '110%', value: 110 },
  { label: '120%', value: 120 }
] as const

const READING_PRESETS = [
  { label: '小 90%', value: 90 },
  { label: '标准 100%', value: 100 },
  { label: '大 115%', value: 115 },
  { label: '特大 130%', value: 130 }
] as const

export function FontSettingsSection(): React.JSX.Element {
  const {
    uiFontScale,
    readingFontScale,
    readingStemFontScale,
    readingOptionFontScale,
    setUiFontScale,
    setReadingFontScale,
    setReadingStemFontScale,
    setReadingOptionFontScale,
    resetFontScales
  } = useSettingsStore(
    useShallow((s) => ({
      uiFontScale: s.uiFontScale,
      readingFontScale: s.readingFontScale,
      readingStemFontScale: s.readingStemFontScale,
      readingOptionFontScale: s.readingOptionFontScale,
      setUiFontScale: s.setUiFontScale,
      setReadingFontScale: s.setReadingFontScale,
      setReadingStemFontScale: s.setReadingStemFontScale,
      setReadingOptionFontScale: s.setReadingOptionFontScale,
      resetFontScales: s.resetFontScales
    }))
  )

  const isCustomized =
    uiFontScale !== DEFAULT_UI_FONT_SCALE ||
    readingFontScale !== DEFAULT_READING_FONT_SCALE ||
    readingStemFontScale !== DEFAULT_READING_STEM_FONT_SCALE ||
    readingOptionFontScale !== DEFAULT_READING_OPTION_FONT_SCALE

  const effectiveReadingPx = Math.round((16.5 * uiFontScale * readingFontScale) / 1000) / 10
  const effectiveStemPx = Math.round((16 * uiFontScale * readingStemFontScale) / 1000) / 10
  const effectiveOptionPx = Math.round((15 * uiFontScale * readingOptionFontScale) / 1000) / 10

  return (
    <div className="space-y-3 rounded-card border border-line bg-surface-sunken/70 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-fine font-semibold text-ink">字体与界面大小</h3>
          <p className="text-micro text-ink-3">
            独立调节全应用界面缩放、听力/阅读正文与阅读理解题干、选项字号，即时生效
          </p>
        </div>

        {isCustomized && (
          <Button
            variant="ghost"
            size="xs"
            leftIcon={<RefreshIcon size="xs" />}
            onClick={resetFontScales}
          >
            恢复默认
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* 全局界面缩放 */}
        <div className="space-y-2 rounded-ctl border border-line bg-surface p-3">
          <Slider
            label="全局界面缩放"
            min={MIN_UI_FONT_SCALE}
            max={MAX_UI_FONT_SCALE}
            step={FONT_SCALE_STEP}
            value={uiFontScale}
            onValueChange={setUiFontScale}
            valueText={`${uiFontScale}%`}
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="全局界面缩放预设">
            {UI_PRESETS.map((preset) => {
              const selected = uiFontScale === preset.value
              return (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setUiFontScale(preset.value)}
                  className={cn(
                    'min-h-6 rounded-pill border px-2 py-0.5 text-micro font-medium transition-colors',
                    selected
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line bg-surface-sunken text-ink-2 hover:border-line-strong hover:text-ink'
                  )}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>
          <p className="text-micro leading-relaxed text-ink-3">
            等比缩放导航栏、按钮、卡片、标题与面板文字。
          </p>
        </div>

        {/* 文章与听力正文大小 */}
        <div className="space-y-2 rounded-ctl border border-line bg-surface p-3">
          <Slider
            label="文章与听力正文"
            min={MIN_READING_FONT_SCALE}
            max={MAX_READING_FONT_SCALE}
            step={FONT_SCALE_STEP}
            value={readingFontScale}
            onValueChange={setReadingFontScale}
            valueText={`${readingFontScale}%`}
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="文章与听力正文预设">
            {READING_PRESETS.map((preset) => {
              const selected = readingFontScale === preset.value
              return (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setReadingFontScale(preset.value)}
                  className={cn(
                    'min-h-6 rounded-pill border px-2 py-0.5 text-micro font-medium transition-colors',
                    selected
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line bg-surface-sunken text-ink-2 hover:border-line-strong hover:text-ink'
                  )}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>
          <p className="text-micro leading-relaxed text-ink-3">
            调整听力原文、听力选项及阅读左栏文章字号（约 {effectiveReadingPx}px）。
          </p>
        </div>
      </div>

      <CollapsibleSection
        variant="subtle"
        title="阅读题干与选项精细调节及预览"
        summary={`题干 ${readingStemFontScale}% · 选项 ${readingOptionFontScale}%`}
        summaryWhenCollapsedOnly
        defaultOpen={false}
        bodyClassName="space-y-3 px-3.5 py-3"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {/* 阅读理解题干大小 */}
          <div className="space-y-2 rounded-ctl border border-line bg-surface p-3">
          <Slider
            label="阅读理解题干"
            min={MIN_READING_STEM_FONT_SCALE}
            max={MAX_READING_STEM_FONT_SCALE}
            step={FONT_SCALE_STEP}
            value={readingStemFontScale}
            onValueChange={setReadingStemFontScale}
            valueText={`${readingStemFontScale}%`}
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="阅读理解题干预设">
            {READING_PRESETS.map((preset) => {
              const selected = readingStemFontScale === preset.value
              return (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setReadingStemFontScale(preset.value)}
                  className={cn(
                    'min-h-6 rounded-pill border px-2 py-0.5 text-micro font-medium transition-colors',
                    selected
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line bg-surface-sunken text-ink-2 hover:border-line-strong hover:text-ink'
                  )}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>
          <p className="text-micro leading-relaxed text-ink-3">
            独立调整阅读仔细阅读题干与长篇匹配陈述句字号（约 {effectiveStemPx}px）。
          </p>
        </div>

        {/* 阅读理解选项大小 */}
        <div className="space-y-2 rounded-ctl border border-line bg-surface p-3">
          <Slider
            label="阅读理解选项"
            min={MIN_READING_OPTION_FONT_SCALE}
            max={MAX_READING_OPTION_FONT_SCALE}
            step={FONT_SCALE_STEP}
            value={readingOptionFontScale}
            onValueChange={setReadingOptionFontScale}
            valueText={`${readingOptionFontScale}%`}
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="阅读理解选项预设">
            {READING_PRESETS.map((preset) => {
              const selected = readingOptionFontScale === preset.value
              return (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setReadingOptionFontScale(preset.value)}
                  className={cn(
                    'min-h-6 rounded-pill border px-2 py-0.5 text-micro font-medium transition-colors',
                    selected
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line bg-surface-sunken text-ink-2 hover:border-line-strong hover:text-ink'
                  )}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>
          <p className="text-micro leading-relaxed text-ink-3">
            独立调整阅读选择题选项、选词填空词池与匹配按钮字号（约 {effectiveOptionPx}px）。
          </p>
        </div>
        </div>

        {/* 实时排版预览 */}
        <div className="space-y-2 rounded-ctl border border-line bg-surface px-3.5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-micro uppercase tracking-wider text-ink-3">
            排版效果预览
          </span>
          <span className="tnum font-mono text-micro text-ink-3">
            界面 {uiFontScale}% · 正文 {readingFontScale}% · 题干 {readingStemFontScale}% · 选项{' '}
            {readingOptionFontScale}%
          </span>
        </div>
        <p lang="en" className="font-serif text-reading leading-[1.68] text-ink">
          Listeners are encouraged to focus on key contrasts rather than every single word.
        </p>
        <div className="space-y-1 border-t border-line/70 pt-2">
          <p lang="en" className="font-serif text-reading-stem font-medium leading-[1.65] text-ink">
            46. What does the author imply about long-term reading habits?
          </p>
          <p lang="en" className="font-serif text-reading-option leading-[1.65] text-ink-2">
            A) Sustained attention depends on clear visual hierarchy and comfortable type size.
          </p>
        </div>
        <p className="text-fine text-ink-3">
          对照中文：精听与阅读训练均支持独立调节正文、题干与选项字号，兼顾舒适阅读与快速扫读。
        </p>
        </div>
      </CollapsibleSection>
    </div>
  )
}
