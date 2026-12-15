import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  useSettingsStore,
  type SettingsState
} from '../stores/settings.store'
import {
  THEME_TOKEN_KEYS,
  deriveThemeTokens,
  type ThemeBase,
  type ThemeMode,
  type ThemeRecipe
} from './theme-engine'
import { findThemeById, THEME_PRESETS, type ResolvedThemeEntry } from './theme-presets'

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)'

let themeRevCounter = 0
let activePreviewRecipe: ThemeRecipe | null = null

export function getSystemDarkMode(): boolean {
  if (typeof window === 'undefined') return false
  return Boolean(window.matchMedia?.(DARK_MEDIA_QUERY).matches)
}

export function resolveThemeBase(
  mode: ThemeMode,
  systemIsDark: boolean = getSystemDarkMode()
): ThemeBase {
  if (mode === 'light' || mode === 'dark') return mode
  return systemIsDark ? 'dark' : 'light'
}

export type ThemeSelectionSlice = Pick<
  SettingsState,
  'themeMode' | 'preferredLightThemeId' | 'preferredDarkThemeId' | 'customThemes'
>

export function resolveActiveTheme(
  state: ThemeSelectionSlice,
  systemIsDark: boolean = getSystemDarkMode()
): ResolvedThemeEntry {
  const base = resolveThemeBase(state.themeMode, systemIsDark)
  const targetId = base === 'dark' ? state.preferredDarkThemeId : state.preferredLightThemeId
  const found = findThemeById(targetId, state.customThemes)
  if (found && found.recipe.base === base) {
    return found
  }
  const fallbackId = base === 'dark' ? DEFAULT_DARK_THEME_ID : DEFAULT_LIGHT_THEME_ID
  const fallback =
    findThemeById(fallbackId, state.customThemes) ??
    ({
      id: THEME_PRESETS[0].id,
      name: THEME_PRESETS[0].name,
      shortName: THEME_PRESETS[0].shortName,
      description: THEME_PRESETS[0].description,
      isCustom: false,
      useStaticCssTokens: Boolean(THEME_PRESETS[0].useStaticCssTokens),
      recipe: THEME_PRESETS[0].recipe
    } satisfies ResolvedThemeEntry)
  return fallback
}

export function applyThemeToDocument(
  entry: ResolvedThemeEntry,
  previewRecipe?: ThemeRecipe | null
): ThemeBase {
  const activeRecipe = previewRecipe ?? entry.recipe
  const resolvedBase: ThemeBase = activeRecipe.base

  if (typeof document !== 'undefined') {
    const root = document.documentElement
    root.dataset.theme = resolvedBase
    root.dataset.themeId = previewRecipe ? 'preview' : entry.id
    themeRevCounter += 1
    root.dataset.themeRev = String(themeRevCounter)
    root.style.colorScheme = resolvedBase

    if (entry.useStaticCssTokens && !previewRecipe) {
      for (const key of THEME_TOKEN_KEYS) {
        root.style.removeProperty(key)
      }
    } else {
      const tokens = deriveThemeTokens(activeRecipe)
      for (const key of THEME_TOKEN_KEYS) {
        root.style.setProperty(key, tokens[key])
      }
    }
  }

  return resolvedBase
}

export function applyCurrentStoreTheme(previewRecipe?: ThemeRecipe | null): ResolvedThemeEntry {
  const entry = resolveActiveTheme(useSettingsStore.getState())
  applyThemeToDocument(entry, previewRecipe === undefined ? activePreviewRecipe : previewRecipe)
  return entry
}

/**
 * 供设置页自定义编辑器驱动整页实时预览；传入 `null` 清除预览并还原为当前激活主题。
 */
export function setThemePreview(previewRecipe: ThemeRecipe | null): void {
  activePreviewRecipe = previewRecipe
  applyCurrentStoreTheme(previewRecipe)
}

/**
 * 在 React 挂载前同步初始化根节点 `data-theme`、`data-theme-id`、`data-theme-rev` 与 `color-scheme`，
 * 并持续同步 settings.store 的主题选择、自定义方案变更及系统 `prefers-color-scheme` 变化。
 */
export function initThemeSync(): () => void {
  applyCurrentStoreTheme()

  const unsubscribeStore = useSettingsStore.subscribe((state, prev) => {
    if (
      state.themeMode !== prev.themeMode ||
      state.preferredLightThemeId !== prev.preferredLightThemeId ||
      state.preferredDarkThemeId !== prev.preferredDarkThemeId ||
      state.customThemes !== prev.customThemes
    ) {
      if (!activePreviewRecipe) {
        applyCurrentStoreTheme()
      }
    }
  })

  const mql = typeof window !== 'undefined' ? window.matchMedia?.(DARK_MEDIA_QUERY) : undefined
  const onMediaChange = (): void => {
    const { themeMode } = useSettingsStore.getState()
    if (themeMode === 'system' && !activePreviewRecipe) {
      applyCurrentStoreTheme()
    }
  }
  mql?.addEventListener('change', onMediaChange)

  return () => {
    unsubscribeStore()
    mql?.removeEventListener('change', onMediaChange)
  }
}
