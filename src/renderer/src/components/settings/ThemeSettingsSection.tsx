import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { cn } from '../../lib/cn'
import { resolveActiveTheme, setThemePreview } from '../../lib/theme'
import {
  deriveThemeTokens,
  evaluateRecipeReadability,
  normalizeRecipe,
  type ThemeBase,
  type ThemeContrast,
  type ThemeMode,
  type ThemeRecipe,
  type ThemeTint
} from '../../lib/theme-engine'
import {
  ACCENT_SWATCHES,
  THEME_CONTRASTS,
  THEME_PRESETS,
  THEME_TINTS,
  findThemeById,
  getAllThemes,
  type CustomThemeItem,
  type ResolvedThemeEntry
} from '../../lib/theme-presets'
import { prefersReducedMotion, runCircularThemeTransition } from '../../lib/view-transition'
import {
  MAX_CUSTOM_THEMES,
  MAX_THEME_NAME_LENGTH,
  useSettingsStore
} from '../../stores/settings.store'
import {
  Badge,
  Button,
  CheckIcon,
  CollapsibleSection,
  CopyIcon,
  IconButton,
  InlineAlert,
  Input,
  MonitorIcon,
  MoonIcon,
  PenLineIcon,
  PlusIcon,
  SectionLabel,
  Segmented,
  SunIcon,
  TrashIcon
} from '../ui'

export interface ThemeSettingsSectionProps {
  isModalOpen: boolean
}

interface ThemeDraft {
  mode: 'create' | 'edit'
  editingId?: string
  name: string
  recipe: ThemeRecipe
}

const MODE_OPTIONS: readonly { label: string; value: ThemeMode }[] = [
  { label: '浅色', value: 'light' },
  { label: '深色', value: 'dark' },
  { label: '跟随系统', value: 'system' }
]

const BASE_OPTIONS: readonly { label: string; value: ThemeBase }[] = [
  { label: '浅色基调', value: 'light' },
  { label: '深色基调', value: 'dark' }
]

const CONTRAST_OPTIONS: readonly { label: string; value: ThemeContrast }[] = THEME_CONTRASTS.map(
  (c) => ({
    label: c.label,
    value: c.id
  })
)

const HUE_RAINBOW_GRADIENT =
  'linear-gradient(to right, oklch(0.66 0.16 0), oklch(0.66 0.16 60), oklch(0.66 0.16 120), oklch(0.66 0.16 180), oklch(0.66 0.16 240), oklch(0.66 0.16 300), oklch(0.66 0.16 360))'

function buildNextCustomThemeName(
  existingNames: readonly string[],
  basePrefix = '我的主题'
): string {
  const taken = new Set(existingNames.map((n) => n.trim()))
  if (basePrefix !== '我的主题') {
    const candidate = `${basePrefix}·自定义`.slice(0, MAX_THEME_NAME_LENGTH)
    if (!taken.has(candidate)) return candidate
  }
  for (let i = 1; i <= 99; i++) {
    const suffix = basePrefix === '我的主题' ? ` ${i}` : `·${i}`
    const maxBaseLen = Math.max(1, MAX_THEME_NAME_LENGTH - suffix.length)
    const candidate = `${basePrefix.slice(0, maxBaseLen)}${suffix}`
    if (!taken.has(candidate)) return candidate
  }
  return '自定义主题'
}

function ThemeMiniCard({
  entry,
  isActive,
  isLightPreferred,
  isDarkPreferred,
  isEditing,
  isConfirmingDelete = false,
  canCreateCustom,
  onSelect,
  onFork,
  onEdit,
  onDelete,
  onConfirmDelete,
  onCancelDelete
}: {
  entry: ResolvedThemeEntry
  isActive: boolean
  isLightPreferred: boolean
  isDarkPreferred: boolean
  isEditing: boolean
  isConfirmingDelete?: boolean
  canCreateCustom: boolean
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void
  onFork: () => void
  onEdit?: () => void
  onDelete?: () => void
  onConfirmDelete?: () => void
  onCancelDelete?: () => void
}): React.JSX.Element {
  const tokens = useMemo(() => deriveThemeTokens(entry.recipe), [entry.recipe])
  const previewVars = tokens as unknown as CSSProperties
  const cancelDeleteBtnRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!isConfirmingDelete) return
    const raf = requestAnimationFrame(() => {
      cancelDeleteBtnRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(raf)
  }, [isConfirmingDelete])

  return (
    <div
      className={cn(
        'group relative flex flex-col overflow-hidden rounded-card border transition-colors',
        'has-[>button:focus-visible]:ring-2 has-[>button:focus-visible]:ring-focus/45',
        isConfirmingDelete
          ? 'border-bad bg-bad-soft/15 ring-1 ring-bad/35'
          : isEditing
            ? 'border-warn bg-warn-soft/25 ring-1 ring-warn/40'
            : isActive
              ? 'border-accent bg-accent-soft/20 ring-1 ring-accent/35'
              : 'border-line bg-surface hover:border-line-strong'
      )}
    >
      {/* 自定义方案右上角操作按钮（避免嵌套 button，置于同级绝对定位） */}
      {entry.isCustom && (
        <div className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-ctl border border-line bg-surface/92 p-0.5 shadow-sm backdrop-blur-xs">
          {onEdit && (
            <IconButton
              label={`编辑 ${entry.name}`}
              size="sm"
              active={isEditing}
              onClick={onEdit}
              className="h-6 w-6"
            >
              <PenLineIcon size="xs" />
            </IconButton>
          )}
          {onDelete && (
            <IconButton
              label={`删除 ${entry.name}`}
              size="sm"
              onClick={onDelete}
              className="h-6 w-6 hover:bg-bad-soft hover:text-bad"
            >
              <TrashIcon size="xs" />
            </IconButton>
          )}
        </div>
      )}

      {/* 主点击区：点击预览并激活该主题 */}
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={isActive}
        className="flex w-full flex-col rounded-t-card text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
      >
        {/* 作用域微缩 UI 骨架（内联 CSS 变量，无需切整页即可真实预览） */}
        <div
          aria-hidden="true"
          style={previewVars}
          className="w-full border-b border-line p-2.5 select-none"
        >
          <div
            className="overflow-hidden rounded-ctl border"
            style={{
              backgroundColor: 'var(--color-canvas)',
              borderColor: 'var(--color-line)',
              color: 'var(--color-ink)'
            }}
          >
            {/* 窄顶栏 */}
            <div
              className="flex h-4 items-center justify-between border-b px-2"
              style={{
                backgroundColor: 'var(--color-surface)',
                borderColor: 'var(--color-line)'
              }}
            >
              <div className="flex items-center gap-1">
                <span
                  className="h-1.5 w-1.5 rounded-pill"
                  style={{ backgroundColor: 'var(--color-ink)' }}
                />
                <span
                  className="h-1 w-6 rounded-pill"
                  style={{ backgroundColor: 'var(--color-ink-3)' }}
                />
              </div>
              <span
                className="h-1.5 w-3.5 rounded-pill"
                style={{ backgroundColor: 'var(--color-accent-soft)' }}
              />
            </div>

            {/* 模拟卡片内容 + 主按钮 + 3 段波形条 */}
            <div className="flex items-end justify-between gap-2 p-2">
              <div
                className="min-w-0 flex-1 space-y-1.5 rounded-sm border p-1.5"
                style={{
                  backgroundColor: 'var(--color-surface)',
                  borderColor: 'var(--color-line)'
                }}
              >
                <div
                  className="h-1.5 w-4/5 rounded-pill"
                  style={{ backgroundColor: 'var(--color-ink)' }}
                />
                <div
                  className="h-1 w-3/5 rounded-pill"
                  style={{ backgroundColor: 'var(--color-ink-3)' }}
                />
                <div className="pt-0.5">
                  <span
                    className="inline-flex h-3 items-center rounded-xs px-1.5 text-[8px] font-semibold leading-none"
                    style={{
                      backgroundColor: 'var(--color-accent)',
                      color: 'var(--color-accent-ink)'
                    }}
                  >
                    精听
                  </span>
                </div>
              </div>

              {/* 3 段波形条 */}
              <div className="flex h-7 items-end gap-0.5 px-0.5">
                <span
                  className="h-4 w-1 rounded-pill"
                  style={{ backgroundColor: 'var(--color-wave-played)' }}
                />
                <span
                  className="h-6 w-1 rounded-pill"
                  style={{ backgroundColor: 'var(--color-wave-active)' }}
                />
                <span
                  className="h-3 w-1 rounded-pill"
                  style={{ backgroundColor: 'var(--color-wave-unplayed)' }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* 卡片名称与描述 */}
        <div className="flex flex-col gap-1 px-3 pt-2.5 pb-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-fine font-semibold text-ink">{entry.name}</span>
            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-micro text-ink-3">
              {entry.recipe.base === 'light' ? <SunIcon size="xs" /> : <MoonIcon size="xs" />}
              {entry.recipe.base === 'light' ? '浅' : '深'}
            </span>
          </div>
          <p className="line-clamp-1 text-micro text-ink-3">{entry.description}</p>
        </div>
      </button>

      {/* 底部状态徽标与「基于此微调」快捷入口 */}
      <div className="mt-auto flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
        <div className="flex flex-wrap items-center gap-1">
          {isActive && (
            <Badge tone="brand" className="gap-1 px-2 py-0 text-micro">
              <CheckIcon size="xs" />
              当前启用
            </Badge>
          )}
          {!isActive && isLightPreferred && (
            <Badge tone="neutral" className="px-2 py-0 text-micro">
              浅色首选
            </Badge>
          )}
          {!isActive && isDarkPreferred && (
            <Badge tone="neutral" className="px-2 py-0 text-micro">
              深色首选
            </Badge>
          )}
          {!isActive && !isLightPreferred && !isDarkPreferred && (
            <span className="text-micro text-ink-4">点击应用</span>
          )}
        </div>

        {!entry.isCustom && (
          <button
            type="button"
            disabled={!canCreateCustom}
            title={canCreateCustom ? `基于「${entry.name}」微调另存` : `已达 ${MAX_CUSTOM_THEMES} 套上限`}
            onClick={onFork}
            className={cn(
              'inline-flex min-h-6 items-center gap-1 rounded-sm px-1.5 py-0.5 text-micro font-medium transition-colors',
              canCreateCustom
                ? 'text-ink-2 hover:bg-surface-sunken hover:text-accent'
                : 'cursor-not-allowed text-ink-4 opacity-50'
            )}
          >
            <CopyIcon size="xs" />
            <span>基于此微调</span>
          </button>
        )}
      </div>

      {isConfirmingDelete && onConfirmDelete && onCancelDelete && (
        <div
          role="alertdialog"
          aria-label={`确认删除自定义主题 ${entry.name}`}
          className="mx-2 mb-2 flex flex-wrap items-center justify-between gap-1.5 rounded-ctl border border-bad/35 bg-bad-soft/45 px-2.5 py-1.5"
        >
          <span className="text-caption font-medium text-bad">确认删除此主题？</span>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              ref={cancelDeleteBtnRef}
              size="xs"
              variant="ghost"
              onClick={onCancelDelete}
            >
              取消
            </Button>
            <Button size="xs" variant="danger" onClick={onConfirmDelete}>
              删除
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

export function ThemeSettingsSection({
  isModalOpen
}: ThemeSettingsSectionProps): React.JSX.Element {
  const {
    themeMode,
    preferredLightThemeId,
    preferredDarkThemeId,
    customThemes,
    setThemeMode,
    selectTheme,
    createCustomTheme,
    updateCustomTheme,
    deleteCustomTheme
  } = useSettingsStore(
    useShallow((s) => ({
      themeMode: s.themeMode,
      preferredLightThemeId: s.preferredLightThemeId,
      preferredDarkThemeId: s.preferredDarkThemeId,
      customThemes: s.customThemes,
      setThemeMode: s.setThemeMode,
      selectTheme: s.selectTheme,
      createCustomTheme: s.createCustomTheme,
      updateCustomTheme: s.updateCustomTheme,
      deleteCustomTheme: s.deleteCustomTheme
    }))
  )

  const [draft, setDraft] = useState<ThemeDraft | null>(null)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [editorRevealSeq, setEditorRevealSeq] = useState(0)
  const editorRef = useRef<HTMLDivElement | null>(null)

  const activeTheme = useMemo(
    () =>
      resolveActiveTheme({
        themeMode,
        preferredLightThemeId,
        preferredDarkThemeId,
        customThemes
      }),
    [themeMode, preferredLightThemeId, preferredDarkThemeId, customThemes]
  )

  const allThemes = useMemo(() => getAllThemes(customThemes), [customThemes])
  const builtinEntries = useMemo(() => allThemes.filter((t) => !t.isCustom), [allThemes])
  const customEntries = useMemo(() => allThemes.filter((t) => t.isCustom), [allThemes])

  const lightPreferred = useMemo(
    () => findThemeById(preferredLightThemeId, customThemes),
    [preferredLightThemeId, customThemes]
  )
  const darkPreferred = useMemo(
    () => findThemeById(preferredDarkThemeId, customThemes),
    [preferredDarkThemeId, customThemes]
  )

  const canCreateCustom = customThemes.length < MAX_CUSTOM_THEMES

  // 弹窗打开且存在草稿时实时预览；关闭弹窗时清空草稿并还原激活主题
  useEffect(() => {
    if (!isModalOpen) {
      setDraft(null)
      setEditorError(null)
      setConfirmDeleteId(null)
      setThemePreview(null)
      return
    }
    if (draft) {
      setThemePreview(draft.recipe)
    } else {
      setThemePreview(null)
    }
  }, [isModalOpen, draft])

  // 打开新建/编辑自定义主题编辑器时平滑滚入视野
  useEffect(() => {
    if (editorRevealSeq === 0) return
    const raf = requestAnimationFrame(() => {
      editorRef.current?.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'nearest'
      })
    })
    return () => cancelAnimationFrame(raf)
  }, [editorRevealSeq])

  // 组件卸载兜底：确保退出时清除临时预览
  useEffect(() => {
    return () => {
      setThemePreview(null)
    }
  }, [])

  const readability = useMemo(
    () => (draft ? evaluateRecipeReadability(draft.recipe) : null),
    [draft]
  )

  const trimmedDraftName = draft?.name.trim() ?? ''
  const nameValidationError =
    draft === null
      ? null
      : trimmedDraftName.length === 0
        ? '请输入 1~24 个字符的主题名称'
        : trimmedDraftName.length > MAX_THEME_NAME_LENGTH
          ? `主题名称不能超过 ${MAX_THEME_NAME_LENGTH} 个字符`
          : null

  const openCreateDraft = (seedRecipe?: ThemeRecipe, baseLabel?: string): void => {
    if (!canCreateCustom) {
      setEditorError(`自定义主题已达 ${MAX_CUSTOM_THEMES} 套上限，请先删除不需要的方案。`)
      return
    }
    setConfirmDeleteId(null)
    setEditorError(null)
    const fallbackSeed = activeTheme.recipe ?? THEME_PRESETS[0].recipe
    const recipe = normalizeRecipe(seedRecipe ? { ...seedRecipe } : { ...fallbackSeed })
    setDraft({
      mode: 'create',
      name: buildNextCustomThemeName(
        customThemes.map((t) => t.name),
        baseLabel ?? '我的主题'
      ),
      recipe
    })
    setEditorRevealSeq((n) => n + 1)
  }

  const openEditDraft = (item: CustomThemeItem): void => {
    setConfirmDeleteId(null)
    setEditorError(null)
    setDraft({
      mode: 'edit',
      editingId: item.id,
      name: item.name,
      recipe: { ...item.recipe }
    })
    setEditorRevealSeq((n) => n + 1)
  }

  const handleDiscardDraft = (): void => {
    setDraft(null)
    setEditorError(null)
    setThemePreview(null)
  }

  const handleSaveDraft = (): void => {
    if (!draft) return
    if (nameValidationError) return

    if (draft.mode === 'create') {
      const created = createCustomTheme({
        name: trimmedDraftName,
        recipe: draft.recipe,
        activate: true
      })
      if (!created) {
        setEditorError(`创建失败：最多支持保存 ${MAX_CUSTOM_THEMES} 套自定义主题。`)
        return
      }
      setDraft(null)
      setEditorError(null)
      setThemePreview(null)
      return
    }

    if (draft.editingId) {
      updateCustomTheme(draft.editingId, {
        name: trimmedDraftName,
        recipe: draft.recipe
      })
      setDraft(null)
      setEditorError(null)
      setThemePreview(null)
    }
  }

  const handleSelectMode = (nextMode: ThemeMode): void => {
    setConfirmDeleteId(null)
    if (draft) {
      setDraft(null)
      setThemePreview(null)
    }
    runCircularThemeTransition({
      update: () => setThemeMode(nextMode)
    })
  }

  const handleSelectTheme = (themeId: string, event: MouseEvent<HTMLButtonElement>): void => {
    setConfirmDeleteId(null)
    if (draft) {
      setDraft(null)
      setThemePreview(null)
    }
    runCircularThemeTransition({
      event,
      update: () => selectTheme(themeId)
    })
  }

  const handleDeleteCustom = (id: string): void => {
    setConfirmDeleteId(null)
    if (draft?.mode === 'edit' && draft.editingId === id) {
      setDraft(null)
      setThemePreview(null)
    }
    deleteCustomTheme(id)
  }

  const updateDraftRecipe = (patch: Partial<ThemeRecipe>): void => {
    setDraft((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        recipe: {
          ...prev.recipe,
          ...patch
        }
      }
    })
  }

  return (
    <div className="space-y-4">
      <SectionLabel
        index="02"
        ruled
        aside={
          draft ? (
            <Badge tone="warn">实时预览中 · 未保存</Badge>
          ) : (
            <span className="font-mono text-caption text-ink-3">
              当前：{activeTheme.shortName}
            </span>
          )
        }
      >
        外观与主题
      </SectionLabel>

      {/* 模式与双轨首选状态条 */}
      <div className="flex flex-col gap-2.5 rounded-card border border-line bg-surface-sunken/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-fine font-medium text-ink">外观模式</span>
            {themeMode === 'system' && (
              <span className="inline-flex items-center gap-1 text-micro text-ink-3">
                <MonitorIcon size="xs" />
                随系统自动切换
              </span>
            )}
          </div>
          <Segmented
            aria-label="外观模式切换"
            size="sm"
            options={MODE_OPTIONS}
            value={themeMode}
            onChange={handleSelectMode}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-micro">
          <span className="inline-flex items-center gap-1.5 rounded-pill border border-line bg-surface px-2.5 py-1 text-ink-2">
            <SunIcon size="xs" className="text-warn" />
            <span className="text-ink-3">系统浅色首选</span>
            <strong className="font-semibold text-ink">
              {lightPreferred?.name ?? '纸墨编辑部'}
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-pill border border-line bg-surface px-2.5 py-1 text-ink-2">
            <MoonIcon size="xs" className="text-accent" />
            <span className="text-ink-3">系统深色首选</span>
            <strong className="font-semibold text-ink">
              {darkPreferred?.name ?? '夜墨编辑部'}
            </strong>
          </span>
        </div>
      </div>

      {/* 轻度自定义编辑器（创建 / 编辑草稿状态机） */}
      {draft && (
        <div
          ref={editorRef}
          aria-label="自定义主题编辑器"
          className="space-y-4 rounded-card border border-accent/35 bg-surface p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
            <div className="flex items-center gap-2">
              <span className="text-fine font-semibold text-ink">
                {draft.mode === 'create' ? '新建自定义主题' : '编辑自定义主题'}
              </span>
              <Badge tone="warn">实时预览中 · 未保存</Badge>
            </div>
            <span className="text-micro text-ink-3">调色会实时作用到全局界面，保存前不落盘</span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="方案名称"
              size="sm"
              value={draft.name}
              onChange={(e) => setDraft((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
              placeholder="例如：深夜护眼绿"
              error={nameValidationError ?? undefined}
              hint={
                nameValidationError
                  ? undefined
                  : `1~${MAX_THEME_NAME_LENGTH} 字（当前 ${trimmedDraftName.length}/${MAX_THEME_NAME_LENGTH}）`
              }
            />

            <div className="flex flex-col gap-1.5">
              <span className="text-fine font-medium text-ink">明暗基调</span>
              <Segmented
                aria-label="明暗基调"
                fullWidth
                options={BASE_OPTIONS}
                value={draft.recipe.base}
                onChange={(base) => updateDraftRecipe({ base })}
              />
            </div>
          </div>

          {/* 画布色调倾向（5 枚风格胶囊） */}
          <div className="space-y-1.5">
            <span className="block text-fine font-medium text-ink">画布色调倾向</span>
            <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="画布色调倾向">
              {THEME_TINTS.map((t) => {
                const selected = draft.recipe.tint === t.id
                const tintTokens = deriveThemeTokens({
                  ...draft.recipe,
                  tint: t.id
                })
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    title={t.description}
                    onClick={() => updateDraftRecipe({ tint: t.id as ThemeTint })}
                    className={cn(
                      'inline-flex min-h-8 items-center gap-2 rounded-pill border px-3 py-1 text-caption font-medium transition-colors',
                      selected
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-line bg-surface-sunken text-ink-2 hover:border-line-strong hover:text-ink'
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 rounded-pill border border-line-strong"
                      style={{ backgroundColor: tintTokens['--color-canvas'] }}
                    />
                    <span>{t.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 主强调色：8 枚精选色珠 + 0°~360° 彩虹色相滑块 */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-fine font-medium text-ink">主强调色</span>
              <span className="tnum font-mono text-caption text-ink-3">
                色相 {Math.round(draft.recipe.accentHue)}°
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="精选强调色珠">
              {ACCENT_SWATCHES.map((swatch) => {
                const swatchTokens = deriveThemeTokens({
                  ...draft.recipe,
                  accentHue: swatch.hue,
                  accentChroma: swatch.chroma
                })
                const isSelected =
                  Math.abs(draft.recipe.accentHue - swatch.hue) < 2 &&
                  Math.abs((draft.recipe.accentChroma ?? swatch.chroma) - swatch.chroma) < 0.015

                return (
                  <button
                    key={swatch.id}
                    type="button"
                    title={`${swatch.label} (${swatch.hue}°)`}
                    aria-label={`${swatch.label} ${swatch.hue}度`}
                    aria-pressed={isSelected}
                    onClick={() =>
                      updateDraftRecipe({
                        accentHue: swatch.hue,
                        accentChroma: swatch.chroma
                      })
                    }
                    className={cn(
                      'relative inline-flex h-7 w-7 items-center justify-center rounded-pill border transition-transform hover:scale-105',
                      isSelected
                        ? 'border-ink ring-2 ring-accent ring-offset-2 ring-offset-surface'
                        : 'border-line-strong'
                    )}
                    style={{
                      backgroundColor: swatchTokens['--color-accent'],
                      color: swatchTokens['--color-accent-ink']
                    }}
                  >
                    {isSelected && <CheckIcon size="xs" />}
                  </button>
                )
              })}
            </div>

            {/* 0°–360° 自由色相彩虹轨 Slider */}
            <div className="space-y-1">
              <div className="relative flex h-6 items-center">
                <div
                  aria-hidden="true"
                  className="pointer-events-none h-2.5 w-full rounded-pill border border-line-strong/60"
                  style={{ background: HUE_RAINBOW_GRADIENT }}
                />
                <input
                  type="range"
                  min={0}
                  max={360}
                  step={1}
                  aria-label="主强调色色相角度"
                  aria-valuetext={`${Math.round(draft.recipe.accentHue)}°`}
                  value={Math.round(draft.recipe.accentHue)}
                  onChange={(e) =>
                    updateDraftRecipe({
                      accentHue: Number(e.target.value),
                      accentChroma: undefined
                    })
                  }
                  className={cn(
                    'absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent',
                    '[&::-webkit-slider-runnable-track]:bg-transparent',
                    '[&::-webkit-slider-thumb]:h-4.5 [&::-webkit-slider-thumb]:w-4.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-pill [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-surface [&::-webkit-slider-thumb]:bg-accent [&::-webkit-slider-thumb]:shadow-sm',
                    '[&::-moz-range-track]:bg-transparent',
                    '[&::-moz-range-thumb]:h-4.5 [&::-moz-range-thumb]:w-4.5 [&::-moz-range-thumb]:rounded-pill [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-surface [&::-moz-range-thumb]:bg-accent [&::-moz-range-thumb]:shadow-sm'
                  )}
                />
              </div>
              <div className="flex justify-between font-mono text-micro text-ink-3">
                <span>0° 红</span>
                <span>120° 绿</span>
                <span>240° 蓝</span>
                <span>360°</span>
              </div>
            </div>
          </div>

          {/* 阅读对比度 + 实时可读性指标 */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex flex-col gap-1.5">
              <span className="text-fine font-medium text-ink">阅读对比度</span>
              <Segmented
                aria-label="阅读对比度"
                size="sm"
                options={CONTRAST_OPTIONS}
                value={draft.recipe.contrast}
                onChange={(contrast) => updateDraftRecipe({ contrast })}
              />
            </div>

            {readability && (
              <div className="flex flex-wrap items-center gap-1.5" aria-label="实时可读性对比度指标">
                <Badge tone="ok" className="tnum font-mono text-micro">
                  正文 {readability.inkOnSurfaceRatio.toFixed(1)}:1 · {readability.wcagLevel}
                </Badge>
                <Badge
                  tone={readability.accentInkRatio >= 4.5 ? 'ok' : 'warn'}
                  className="tnum font-mono text-micro"
                >
                  按钮 {readability.accentInkRatio.toFixed(1)}:1 ·{' '}
                  {readability.accentInkRatio >= 7 ? 'AAA' : 'AA+'}
                </Badge>
              </div>
            )}
          </div>

          {editorError && <InlineAlert tone="bad">{editorError}</InlineAlert>}

          {/* 编辑器操作栏 */}
          <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
            <Button variant="subtle" size="sm" onClick={handleDiscardDraft}>
              放弃
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={Boolean(nameValidationError)}
              onClick={handleSaveDraft}
            >
              {draft.mode === 'create' ? '保存方案' : '保存修改'}
            </Button>
          </div>
        </div>
      )}

      {/* 内置 8 套主题库 */}
      <CollapsibleSection
        variant="card"
        title="内置精选主题"
        summary={`当前：${activeTheme.shortName}`}
        summaryWhenCollapsedOnly
        aside={<span className="font-mono text-micro text-ink-3">8 套（4 浅 + 4 深）</span>}
        defaultOpen
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {builtinEntries.map((entry) => (
            <ThemeMiniCard
              key={entry.id}
              entry={entry}
              isActive={!draft && activeTheme.id === entry.id}
              isLightPreferred={preferredLightThemeId === entry.id}
              isDarkPreferred={preferredDarkThemeId === entry.id}
              isEditing={false}
              canCreateCustom={canCreateCustom}
              onSelect={(e) => handleSelectTheme(entry.id, e)}
              onFork={() => openCreateDraft(entry.recipe, entry.shortName)}
            />
          ))}
        </div>
      </CollapsibleSection>

      {/* 我的自定义主题网格 */}
      <CollapsibleSection
        variant="card"
        title="我的自定义主题"
        aside={
          <span className="tnum font-mono text-micro text-ink-3">
            {customEntries.length} / {MAX_CUSTOM_THEMES}
          </span>
        }
        defaultOpen={customEntries.length > 0}
        bodyClassName="space-y-2.5 px-4 py-3.5"
      >
        {!canCreateCustom && (
          <InlineAlert tone="info">
            已达 {MAX_CUSTOM_THEMES} 套自定义主题上限；可编辑现有方案或删除不再使用的方案后新建。
          </InlineAlert>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {customEntries.map((entry) => {
            const rawItem = customThemes.find((c) => c.id === entry.id)
            return (
              <ThemeMiniCard
                key={entry.id}
                entry={entry}
                isActive={!draft && activeTheme.id === entry.id}
                isLightPreferred={preferredLightThemeId === entry.id}
                isDarkPreferred={preferredDarkThemeId === entry.id}
                isEditing={draft?.mode === 'edit' && draft.editingId === entry.id}
                isConfirmingDelete={confirmDeleteId === entry.id}
                canCreateCustom={canCreateCustom}
                onSelect={(e) => handleSelectTheme(entry.id, e)}
                onFork={() => openCreateDraft(entry.recipe, entry.shortName)}
                onEdit={rawItem ? () => openEditDraft(rawItem) : undefined}
                onDelete={() => setConfirmDeleteId(entry.id)}
                onConfirmDelete={() => handleDeleteCustom(entry.id)}
                onCancelDelete={() => setConfirmDeleteId(null)}
              />
            )
          })}

          {/* 末尾新建卡片按钮 */}
          <button
            type="button"
            disabled={!canCreateCustom}
            onClick={() => openCreateDraft()}
            className={cn(
              'flex min-h-32 flex-col items-center justify-center gap-1.5 rounded-card border border-dashed px-4 py-5 text-center transition-colors',
              canCreateCustom
                ? 'border-line-strong bg-surface-sunken/40 text-ink-2 hover:border-accent hover:bg-accent-soft/25 hover:text-accent'
                : 'cursor-not-allowed border-line bg-surface-sunken/30 text-ink-4 opacity-55'
            )}
          >
            <PlusIcon size="md" />
            <span className="text-fine font-medium">新建自定义主题</span>
            <span className="text-micro text-ink-3">
              {canCreateCustom
                ? `还可保存 ${MAX_CUSTOM_THEMES - customThemes.length} 套`
                : `已达 ${MAX_CUSTOM_THEMES} 套上限`}
            </span>
          </button>
        </div>
      </CollapsibleSection>
    </div>
  )
}
