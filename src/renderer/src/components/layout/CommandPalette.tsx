import { useCallback, useEffect, useId, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import type {
  AttemptMode,
  PaperSummary,
  ReadingPaperSummary,
  VocabLookupResult,
  WtSetSummary
} from '@shared/types/domain'
import { cn } from '../../lib/cn'
import { swallow } from '@shared/swallow'
import { call, IpcError } from '../../lib/ipc'
import { getEffectiveShortcutLabel } from '../../lib/shortcuts'
import type { ResolvedThemeEntry } from '../../lib/theme-presets'
import { useAnnotationStore } from '../../stores/annotation.store'
import { useSettingsStore } from '../../stores/settings.store'
import { Badge, EmptyState, Kbd, toast } from '../ui'
import {
  BookOpenIcon,
  CloseIcon,
  FileTextIcon,
  HeadphonesIcon,
  HelpCircleIcon,
  KeyboardIcon,
  LibraryIcon,
  MoonIcon,
  PenLineIcon,
  SearchIcon,
  SettingsIcon,
  SidebarToggleIcon,
  SlidersIcon,
  SparklesIcon,
  SunIcon
} from '../ui/icons'

export interface CommandPaletteTabItem {
  id: string
  label: string
  keywords: string
  shortcut: string
  group?: string
  icon?: ReactNode
}

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  dialogRef?: React.RefObject<HTMLDialogElement | null>
  tabs: readonly CommandPaletteTabItem[]
  activeTab: string
  papers: PaperSummary[] | null
  inPlayer: boolean
  activeSessionMode?: AttemptMode
  mockLocked?: boolean
  onNavigateTab: (tabId: string) => void
  onStartPaper: (paperId: number, mode: AttemptMode) => void
  onOpenReadingPaper?: (paperId: number) => void
  onOpenWtSet?: (setKey: string) => void
  onCycleThemeMode: () => void
  themeModeLabel: string
  themes: readonly ResolvedThemeEntry[]
  activeThemeId: string
  onSelectTheme: (id: string) => void
  onOpenAppearanceSettings: () => void
  onToggleSidebar: () => void
  sidebarCollapsed: boolean
  onOpenSettings: () => void
  onOpenShortcuts: () => void
  onOpenShortcutsSettings?: () => void
  onOpenDevGallery?: () => void
}

interface PaletteEntry {
  id: string
  group: 'vocab' | 'pages' | 'papers' | 'reading' | 'wt' | 'actions'
  title: string
  subtitle?: string
  badge?: string
  shortcut?: string
  icon: ReactNode
  searchText: string
  keepOpen?: boolean
  run: (shiftKey?: boolean) => void
}

const GROUP_META: Record<PaletteEntry['group'], string> = {
  vocab: '快捷查词',
  pages: '页面导航',
  papers: '听力真题',
  reading: '阅读套卷',
  wt: '写作与翻译',
  actions: '常用操作'
}

const ENGLISH_WORD_QUERY_RE = /^[a-zA-Z][a-zA-Z\s'-]{1,40}$/

let cachedSupportsTopLayerExit: boolean | undefined

function canAnimateTopLayerClose(): boolean {
  if (cachedSupportsTopLayerExit !== undefined) return cachedSupportsTopLayerExit
  if (typeof window === 'undefined' || !document.body) return false
  if (!window.CSS?.supports?.('overlay', 'auto') || !window.CSS?.supports?.('transition-behavior', 'allow-discrete')) {
    cachedSupportsTopLayerExit = false
    return false
  }
  const probe = document.createElement('div')
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;'
  document.body.appendChild(probe)
  void getComputedStyle(probe).display
  probe.style.display = 'none'
  cachedSupportsTopLayerExit = getComputedStyle(probe).display === 'block'
  probe.remove()
  return cachedSupportsTopLayerExit
}

async function closePaletteDialog(dialog: HTMLDialogElement): Promise<void> {
  if (!dialog.open) return
  if (!canAnimateTopLayerClose()) {
    if (dialog.hasAttribute('data-closing')) return
    dialog.setAttribute('data-closing', '')
    const animations = dialog.getAnimations({ subtree: true })
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise<void>((resolve) => setTimeout(resolve, 400))
      ])
    }
    if (!dialog.hasAttribute('data-closing')) return
    dialog.removeAttribute('data-closing')
  }
  if (dialog.open) dialog.close()
}

function getPaperLevelLabel(paper: PaperSummary): 'CET-4' | 'CET-6' {
  const isCet4 =
    (paper.level ?? '').toUpperCase() === 'CET4' ||
    paper.title.toUpperCase().includes('CET-4')
  return isCet4 ? 'CET-4' : 'CET-6'
}

function matchesQuery(searchText: string, query: string): boolean {
  if (!query) return true
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hay = searchText.toLowerCase()
  return tokens.every((tok) => hay.includes(tok))
}

/** 全局命令面板（Ctrl/Cmd+K）：原生 <dialog> + ARIA combobox/listbox + 纯键盘搜题进卷 */
export function CommandPalette({
  open,
  onClose,
  dialogRef: externalRef,
  tabs,
  activeTab,
  papers,
  inPlayer,
  activeSessionMode,
  mockLocked,
  onNavigateTab,
  onStartPaper,
  onOpenReadingPaper,
  onOpenWtSet,
  onCycleThemeMode,
  themeModeLabel,
  themes,
  activeThemeId,
  onSelectTheme,
  onOpenAppearanceSettings,
  onToggleSidebar,
  sidebarCollapsed,
  onOpenSettings,
  onOpenShortcuts,
  onOpenShortcutsSettings,
  onOpenDevGallery
}: CommandPaletteProps): React.JSX.Element {
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const baseId = useId()
  const listboxId = `${baseId}-listbox`
  const internalRef = useRef<HTMLDialogElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const optionRefs = useRef<Array<HTMLDivElement | null>>([])
  const programmaticClosingRef = useRef(false)
  const needsFocusRestoreRef = useRef(false)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const restorePreviousFocus = useCallback(() => {
    if (!needsFocusRestoreRef.current) return
    needsFocusRestoreRef.current = false
    const prev = previousFocusRef.current
    previousFocusRef.current = null
    requestAnimationFrame(() => {
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) {
        return
      }
      if (
        prev &&
        prev.isConnected &&
        prev !== document.body &&
        !prev.closest('dialog:not([open])') &&
        prev.offsetParent !== null
      ) {
        prev.focus({ preventScroll: true })
        return
      }
      const fallback = document.querySelector<HTMLElement>('main h1, [data-focus-fallback]')
      if (fallback && fallback.isConnected) {
        if (!fallback.hasAttribute('tabindex')) {
          fallback.setAttribute('tabindex', '-1')
        }
        fallback.focus({ preventScroll: true })
      }
    })
  }, [])

  const setDialogRef = useCallback(
    (node: HTMLDialogElement | null) => {
      internalRef.current = node
      if (externalRef) externalRef.current = node
    },
    [externalRef]
  )

  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [readingPapers, setReadingPapers] = useState<ReadingPaperSummary[] | null>(null)
  const [wtSets, setWtSets] = useState<WtSetSummary[] | null>(null)
  const [quickWord, setQuickWord] = useState<VocabLookupResult | null>(null)
  const [quickWordAiLoading, setQuickWordAiLoading] = useState(false)

  const mountedRef = useRef(true)
  const readingLoadingRef = useRef(false)
  const wtLoadingRef = useRef(false)
  const quickAiReqIdRef = useRef<string | null>(null)
  const queryRef = useRef(query)
  queryRef.current = query

  const abortQuickWordAi = useCallback(() => {
    const reqId = quickAiReqIdRef.current
    if (!reqId) return
    quickAiReqIdRef.current = null
    void window.api.ai.abort(reqId).catch(swallow('commandPalette.abortWordAi'))
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortQuickWordAi()
    }
  }, [abortQuickWordAi])

  const isMockLocked = Boolean(mockLocked) || (inPlayer && activeSessionMode === 'mock')

  // 首次打开时懒加载全科目录（阅读 + 写译），支持全局超级搜索
  useEffect(() => {
    if (!open || isMockLocked) return
    if (readingPapers === null && !readingLoadingRef.current) {
      readingLoadingRef.current = true
      call(() => window.api.reading.listPapers())
        .then((list) => {
          if (mountedRef.current) setReadingPapers(list)
        })
        .catch(swallow('commandPalette.loadReadingPapers'))
        .finally(() => {
          readingLoadingRef.current = false
        })
    }
    if (wtSets === null && !wtLoadingRef.current) {
      wtLoadingRef.current = true
      call(() => window.api.writingTranslation.listSets())
        .then((list) => {
          if (mountedRef.current) setWtSets(list)
        })
        .catch(swallow('commandPalette.loadWtSets'))
        .finally(() => {
          wtLoadingRef.current = false
        })
    }
  }, [open, isMockLocked, readingPapers, wtSets])

  // 输入纯英文词/短语时实时查词（180ms 防抖；模考锁定时彻底短路）
  useEffect(() => {
    abortQuickWordAi()
    setQuickWordAiLoading(false)
    if (!open || isMockLocked) {
      setQuickWord(null)
      return
    }
    const trimmed = query.trim()
    if (!ENGLISH_WORD_QUERY_RE.test(trimmed)) {
      setQuickWord(null)
      return
    }
    // 查询变化后先清空上一词结果，防止 180ms 防抖窗口内按 Enter 误加旧词
    setQuickWord(null)
    let cancelled = false
    const timer = window.setTimeout(() => {
      call(() => window.api.vocab.lookup(trimmed))
        .then((res) => {
          if (!cancelled) setQuickWord(res.found || res.aiAvailable ? res : null)
        })
        .catch(() => {
          if (!cancelled) setQuickWord(null)
        })
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      abortQuickWordAi()
    }
  }, [open, query, isMockLocked, abortQuickWordAi])

  const runQuickWordAiLookup = useCallback(
    async (targetWord: string): Promise<void> => {
      const q = targetWord.trim()
      if (!q) return
      abortQuickWordAi()
      const reqId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      quickAiReqIdRef.current = reqId
      setQuickWordAiLoading(true)
      try {
        const res = await call(() => window.api.vocab.lookupAi({ word: q, requestId: reqId }))
        if (!mountedRef.current || quickAiReqIdRef.current !== reqId || queryRef.current.trim() !== q) {
          return
        }
        setQuickWord(res)
      } catch (e) {
        if (!mountedRef.current || quickAiReqIdRef.current !== reqId || queryRef.current.trim() !== q) {
          return
        }
        if (e instanceof IpcError && e.code === 'ABORTED') return
        toast.error(`AI 查词失败：${e instanceof Error ? e.message : String(e)}`)
      } finally {
        if (quickAiReqIdRef.current === reqId) {
          quickAiReqIdRef.current = null
        }
        if (mountedRef.current && queryRef.current.trim() === q) {
          setQuickWordAiLoading(false)
        }
      }
    },
    [abortQuickWordAi]
  )

  // 构建可搜索条目
  const filteredEntries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim()

    const vocabEntries: PaletteEntry[] =
      !isMockLocked && quickWord
        ? quickWord.found
          ? [
              {
                id: `vocab-lookup-${quickWord.word}`,
                group: 'vocab',
                title: `${quickWord.word}${quickWord.phonetic ? ` ${quickWord.phonetic}` : ''}`,
                subtitle: quickWord.definition || '',
                badge: quickWord.personal
                  ? quickWord.personal.mastered
                    ? '生词本 · 已掌握'
                    : '已在生词本'
                  : quickWord.source === 'ai'
                    ? 'AI 词条'
                    : '点按回车加入生词本',
                shortcut: 'Enter 加入生词本',
                icon: <BookOpenIcon size="sm" />,
                searchText: quickWord.word,
                run: () => {
                  void call(() =>
                    window.api.vocab.add({
                      word: quickWord.word,
                      phonetic: quickWord.phonetic ?? null,
                      definition: quickWord.definition || ''
                    })
                  )
                    .then(() => toast.success(`已将 "${quickWord.word}" 加入生词本`))
                    .catch((e) =>
                      toast.error(`加入生词本失败：${e instanceof Error ? e.message : String(e)}`)
                    )
                }
              }
            ]
          : quickWord.aiAvailable && q
            ? [
                {
                  id: `vocab-ai-lookup-${q}`,
                  group: 'vocab',
                  title: quickWordAiLoading ? `正在使用 AI 查询 "${q}"…` : `使用 AI 查词："${q}"`,
                  subtitle: quickWordAiLoading
                    ? '正在请求大模型并自动缓存释义，请稍候'
                    : '本地词典暂未收录，按 Enter 调用 AI 查词并缓存',
                  badge: quickWordAiLoading ? '查询中' : 'AI 查词',
                  shortcut: quickWordAiLoading ? undefined : 'Enter AI 查词',
                  icon: <SparklesIcon size="sm" />,
                  searchText: q,
                  keepOpen: true,
                  run: () => {
                    if (!quickWordAiLoading) void runQuickWordAiLookup(q)
                  }
                }
              ]
            : []
        : []

    const pageEntries: PaletteEntry[] = isMockLocked
      ? []
      : tabs
          .map((t) => ({
            id: `page-${t.id}`,
            group: 'pages' as const,
            title: t.label,
            subtitle:
              !inPlayer && activeTab === t.id
                ? '当前所在页面'
                : t.group
                  ? `${t.group} · 跳转至该功能区`
                  : '跳转至该功能区',
            shortcut: `Ctrl+${t.shortcut}`,
            icon: t.icon ?? <LibraryIcon size="sm" />,
            searchText: `${t.label} ${t.group ?? ''} ${t.id} ${t.keywords} ctrl+${t.shortcut}`,
            run: () => onNavigateTab(t.id)
          }))
          .filter((item) => matchesQuery(item.searchText, q))

    const paperList = papers ?? []
    const matchedPapers = isMockLocked
      ? []
      : paperList
          .map((p) => {
            const levelLabel = getPaperLevelLabel(p)
            const mm = String(p.month).padStart(2, '0')
            const codeTitle = `${p.year}.${mm} · 第 ${p.setNo} 套`
            const levelKw = levelLabel === 'CET-4' ? 'cet4 cet-4 四级' : 'cet6 cet-6 六级'
            const searchText = `${p.year} ${p.month} ${mm} ${p.year}.${mm} ${p.year}年${p.month}月 第${p.setNo}套 ${p.setNo} ${p.title} ${levelKw} #${p.id}`
            return {
              id: `paper-${p.id}`,
              group: 'papers' as const,
              title: codeTitle,
              subtitle: p.title,
              badge: levelLabel,
              shortcut: 'Enter 练习 · Shift+Enter 模考',
              icon: <HeadphonesIcon size="sm" />,
              searchText,
              run: (shiftKey?: boolean) => onStartPaper(p.id, shiftKey ? 'mock' : 'practice')
            }
          })
          .filter((item) => matchesQuery(item.searchText, q))
          .slice(0, q ? 24 : 8)

    const readingEntries: PaletteEntry[] =
      isMockLocked || !q
        ? []
        : (readingPapers ?? [])
            .map((rp) => {
              const levelLabel = rp.level === 'CET4' ? 'CET-4' : 'CET-6'
              const mm = String(rp.month).padStart(2, '0')
              const searchText = `reading 阅读 ${rp.year} ${rp.month} ${mm} ${rp.year}.${mm} 第${rp.setNo}套 ${rp.title} ${levelLabel}`
              return {
                id: `reading-${rp.id}`,
                group: 'reading' as const,
                title: `${rp.year}.${mm} · 阅读第 ${rp.setNo} 套`,
                subtitle: rp.title,
                badge: levelLabel,
                shortcut: 'Enter 打开双栏阅读',
                icon: <FileTextIcon size="sm" />,
                searchText,
                run: () =>
                  onOpenReadingPaper ? onOpenReadingPaper(rp.id) : onNavigateTab('reading')
              }
            })
            .filter((item) => matchesQuery(item.searchText, q))
            .slice(0, 8)

    const wtEntries: PaletteEntry[] =
      isMockLocked || !q
        ? []
        : (wtSets ?? [])
            .map((ws) => {
              const levelLabel = ws.level === 'CET4' ? 'CET-4' : 'CET-6'
              const searchText = `writing translation 写作 翻译 ${ws.year} ${ws.month} ${ws.title} ${ws.writingTopicSummary} ${ws.translationCategory} ${ws.translationTopicSummary} ${levelLabel}`
              return {
                id: `wt-${ws.id}`,
                group: 'wt' as const,
                title: `${ws.title} · 写译工作台`,
                subtitle: `写作：${ws.writingTopicSummary} ｜ 翻译：${ws.translationTopicSummary}`,
                badge: levelLabel,
                shortcut: 'Enter 打开写译',
                icon: <PenLineIcon size="sm" />,
                searchText,
                run: () => (onOpenWtSet ? onOpenWtSet(ws.id) : onNavigateTab('writing-translation'))
              }
            })
            .filter((item) => matchesQuery(item.searchText, q))
            .slice(0, 8)

    const themeEntries: PaletteEntry[] = themes.map((t) => {
      const baseKw = t.recipe.base === 'light' ? '浅色 light 日间 护眼' : '深色 dark 暗色 夜间'
      const customKw = t.isCustom ? 'custom 自定义 我的主题' : 'preset 内置 预设'
      const isCurrent = t.id === activeThemeId
      return {
        id: `theme-${t.id}`,
        group: 'actions' as const,
        title: `切换主题：${t.name}`,
        subtitle: t.description,
        badge: isCurrent ? '当前启用' : t.isCustom ? '自定义' : undefined,
        icon: t.recipe.base === 'light' ? <SunIcon size="sm" /> : <MoonIcon size="sm" />,
        searchText: `theme 主题 切换 ${t.name} ${t.shortName} ${t.id} ${t.description} ${baseKw} ${customKw}`,
        run: () => onSelectTheme(t.id)
      }
    })

    const annotationToggleLabel = getEffectiveShortcutLabel('annotation.toggle', customShortcuts, '')
    const openSettingsLabel = getEffectiveShortcutLabel('global.openSettings', customShortcuts, '')
    const shortcutsHelpLabel = getEffectiveShortcutLabel('global.shortcutsHelp', customShortcuts, '')

    const actionEntries: PaletteEntry[] = [
      {
        id: 'action-annotation-pen',
        group: 'actions' as const,
        title: '开启 / 关闭做题圈点笔',
        subtitle: '在当前页面悬浮手写圈点、荧光笔标注或画直线（不挡滚动与按键）',
        shortcut: annotationToggleLabel || undefined,
        icon: <PenLineIcon size="sm" />,
        searchText: `annotation pen highlighter draw 画笔 圈点 荧光笔 批注 标注 ${annotationToggleLabel}`.trim(),
        run: () => useAnnotationStore.getState().togglePanel()
      },
      {
        id: 'action-theme',
        group: 'actions' as const,
        title: `切换外观模式（当前：${themeModeLabel}）`,
        subtitle: '在浅色 / 深色 / 跟随系统之间循环切换（沿用已选亮暗主题）',
        icon: <SunIcon size="sm" />,
        searchText: `theme 主题 模式 浅色 深色 暗色 跟随系统 paper ink light dark system ${themeModeLabel}`,
        run: () => onCycleThemeMode()
      },
      {
        id: 'action-appearance-settings',
        group: 'actions' as const,
        title: '打开外观与主题设置',
        subtitle: '浏览预设主题库、配置双轨首选或创建轻度自定义配色',
        icon: <SlidersIcon size="sm" />,
        searchText: 'appearance theme 主题 外观 自定义 配色 护眼 预设',
        run: () => onOpenAppearanceSettings()
      },
      ...themeEntries,
      ...(!inPlayer && !isMockLocked
        ? [
            {
              id: 'action-sidebar',
              group: 'actions' as const,
              title: sidebarCollapsed ? '展开左侧导航栏' : '折叠左侧导航栏',
              subtitle: '切换图标窄栏与完整文字导航',
              icon: <SidebarToggleIcon size="sm" />,
              searchText: 'sidebar 侧栏 折叠 展开 导航 窄栏',
              run: () => onToggleSidebar()
            }
          ]
        : []),
      {
        id: 'action-settings',
        group: 'actions' as const,
        title: '打开模型与偏好设置',
        subtitle: '配置 AI 模型、外观主题及精听默认选项',
        shortcut: openSettingsLabel || undefined,
        icon: <SettingsIcon size="sm" />,
        searchText: `settings 模型 设置 api key 盲听 隐藏题干 ${openSettingsLabel}`.trim(),
        run: () => onOpenSettings()
      },
      {
        id: 'action-shortcuts',
        group: 'actions' as const,
        title: '查看键盘快捷键清单',
        subtitle: '全局导航、精听播放器、答题与听写全部快捷键',
        shortcut: shortcutsHelpLabel || undefined,
        icon: <KeyboardIcon size="sm" />,
        searchText: `shortcuts 快捷键 帮助 help ${shortcutsHelpLabel}`.trim(),
        run: () => onOpenShortcuts()
      },
      {
        id: 'action-customize-shortcuts',
        group: 'actions' as const,
        title: '自定义键盘快捷键',
        subtitle: '修改全局导航、播放器、做题与圈点画笔按键绑定或恢复默认',
        icon: <KeyboardIcon size="sm" />,
        searchText: 'shortcuts keybinding custom 自定义 快捷键 改键 绑定',
        run: () => onOpenShortcutsSettings?.()
      },
      ...(onOpenDevGallery && !isMockLocked
        ? [
            {
              id: 'action-dev-gallery',
              group: 'actions' as const,
              title: '打开设计系统画廊（DEV）',
              subtitle: '查看 OKLCH Token、组件状态与三套作用域对比',
              shortcut: 'Ctrl+Shift+G',
              icon: <SparklesIcon size="sm" />,
              searchText: 'design gallery 设计画廊 token 组件 dev',
              run: () => onOpenDevGallery()
            }
          ]
        : [])
    ].filter((item) => matchesQuery(item.searchText, q))

    return [
      ...vocabEntries,
      ...pageEntries,
      ...matchedPapers,
      ...readingEntries,
      ...wtEntries,
      ...actionEntries
    ]
  }, [
    query,
    quickWord,
    quickWordAiLoading,
    runQuickWordAiLookup,
    isMockLocked,
    tabs,
    inPlayer,
    activeTab,
    papers,
    readingPapers,
    wtSets,
    themeModeLabel,
    themes,
    activeThemeId,
    sidebarCollapsed,
    onNavigateTab,
    onStartPaper,
    onOpenReadingPaper,
    onOpenWtSet,
    onCycleThemeMode,
    onSelectTheme,
    onOpenAppearanceSettings,
    onToggleSidebar,
    onOpenSettings,
    onOpenShortcuts,
    onOpenShortcutsSettings,
    onOpenDevGallery,
    customShortcuts
  ])

  // 搜索变化时归零选中索引
  useEffect(() => {
    setActiveIndex(0)
  }, [query, open])

  // 异步结果数量变化时钳制 activeIndex，防止越界
  useEffect(() => {
    setActiveIndex((prev) => {
      if (filteredEntries.length === 0) return 0
      return prev >= filteredEntries.length ? filteredEntries.length - 1 : prev
    })
  }, [filteredEntries.length])

  // 确保高亮项在列表视口内
  useEffect(() => {
    if (!open) return
    const target = optionRefs.current[activeIndex]
    target?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, open, filteredEntries.length])

  // 同步 open -> 原生 showModal / close（打开前记录焦点，关闭后归还）
  useEffect(() => {
    const dialog = internalRef.current
    if (!dialog) return

    if (open) {
      programmaticClosingRef.current = false
      dialog.removeAttribute('data-closing')
      setQuery('')
      setActiveIndex(0)
      if (!dialog.open) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null
        needsFocusRestoreRef.current = true
        dialog.showModal()
      }
      requestAnimationFrame(() => {
        inputRef.current?.focus()
      })
    } else if (dialog.open) {
      programmaticClosingRef.current = true
      void closePaletteDialog(dialog).then(() => {
        if (!dialog.open) {
          restorePreviousFocus()
        }
      })
    }
  }, [open, restorePreviousFocus])

  useEffect(() => {
    const dialog = internalRef.current
    return () => {
      if (dialog?.open) {
        programmaticClosingRef.current = true
        dialog.close()
      }
      restorePreviousFocus()
    }
  }, [restorePreviousFocus])

  // 监听原生 cancel / close 与不支持 closedby 时的背景点击
  useEffect(() => {
    const dialog = internalRef.current
    if (!dialog) return

    const handleCancel = (e: Event): void => {
      e.preventDefault()
      void closePaletteDialog(dialog)
    }

    const handleClose = (): void => {
      dialog.returnValue = ''
      const wasProgrammatic = programmaticClosingRef.current
      programmaticClosingRef.current = false
      restorePreviousFocus()
      if (!wasProgrammatic) {
        onCloseRef.current()
      }
    }

    dialog.addEventListener('cancel', handleCancel)
    dialog.addEventListener('close', handleClose)

    let cleanupBackdrop: (() => void) | undefined
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false
      const isOutside = (e: PointerEvent): boolean => {
        const r = dialog.getBoundingClientRect()
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
      }
      const onDown = (e: PointerEvent): void => {
        pressedOutside = isOutside(e)
      }
      const onUp = (e: PointerEvent): void => {
        if (pressedOutside && isOutside(e)) {
          void closePaletteDialog(dialog)
        }
        pressedOutside = false
      }
      dialog.addEventListener('pointerdown', onDown)
      dialog.addEventListener('pointerup', onUp)
      cleanupBackdrop = () => {
        dialog.removeEventListener('pointerdown', onDown)
        dialog.removeEventListener('pointerup', onUp)
      }
    }

    return () => {
      dialog.removeEventListener('cancel', handleCancel)
      dialog.removeEventListener('close', handleClose)
      cleanupBackdrop?.()
    }
  }, [restorePreviousFocus])

  const requestClose = useCallback(() => {
    const dialog = internalRef.current
    if (dialog) void closePaletteDialog(dialog)
  }, [])

  const executeEntry = useCallback(
    (entry: PaletteEntry | undefined, shiftKey = false) => {
      if (!entry) return
      if (entry.keepOpen) {
        entry.run(shiftKey)
        return
      }
      requestClose()
      // 等顶层面板开始退场再触发执行，防止操作弹出的新 Dialog 与关闭竞争
      queueMicrotask(() => {
        entry.run(shiftKey)
      })
    },
    [requestClose]
  )

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return

    const total = filteredEntries.length
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (total > 0) setActiveIndex((prev) => (prev + 1) % total)
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (total > 0) setActiveIndex((prev) => (prev - 1 + total) % total)
      return
    }
    if (e.key === 'Home') {
      e.preventDefault()
      if (total > 0) setActiveIndex(0)
      return
    }
    if (e.key === 'End') {
      e.preventDefault()
      if (total > 0) setActiveIndex(total - 1)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      executeEntry(filteredEntries[activeIndex], e.shiftKey)
    }
  }

  // 分组渲染索引映射
  const groupedSections = useMemo(() => {
    const order: PaletteEntry['group'][] = ['vocab', 'pages', 'papers', 'reading', 'wt', 'actions']
    const sections: Array<{
      group: PaletteEntry['group']
      label: string
      items: Array<{ entry: PaletteEntry; flatIndex: number }>
    }> = []

    let cursor = 0
    for (const g of order) {
      const items: Array<{ entry: PaletteEntry; flatIndex: number }> = []
      while (cursor < filteredEntries.length && filteredEntries[cursor].group === g) {
        items.push({ entry: filteredEntries[cursor], flatIndex: cursor })
        cursor++
      }
      if (items.length > 0) {
        sections.push({ group: g, label: GROUP_META[g], items })
      }
    }
    return sections
  }, [filteredEntries])

  const activeEntry = filteredEntries[activeIndex]
  const activeOptionId = activeEntry ? `${baseId}-opt-${activeIndex}` : undefined

  const closedByAttr = { closedby: 'any' } as HTMLAttributes<HTMLDialogElement>

  return (
    <dialog
      ref={setDialogRef}
      data-fast-dialog="true"
      aria-label="全局命令面板"
      className="ui-dialog m-auto mt-16 w-[calc(100%-2rem)] max-w-2xl rounded-lg border border-line-strong bg-surface p-0 text-ink shadow-lg"
      {...closedByAttr}
    >
      <div className="flex flex-col">
        {/* 搜索输入栏 */}
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <SearchIcon size="md" className="shrink-0 text-ink-3" />
          <input
            ref={inputRef}
            type="text"
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            aria-label="搜索页面、真题套卷或常用操作"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={
              isMockLocked
                ? '模考进行中（已锁定跳转），可搜索主题或设置…'
                : '搜页面 / 听力・阅读・写译套卷（如 2024 6月 CET6），或直接输英文单词快查…'
            }
            className="selectable min-w-0 flex-1 bg-transparent text-body text-ink placeholder:text-ink-4 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                inputRef.current?.focus()
              }}
              aria-label="清空搜索词"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm text-ink-3 transition-colors hover:bg-surface-sunken hover:text-ink"
            >
              <CloseIcon size="xs" />
            </button>
          )}
          <button
            type="button"
            onClick={requestClose}
            aria-label="关闭命令面板"
            className="flex min-h-7 shrink-0 items-center gap-1 rounded-sm px-1.5 text-ink-3 transition-colors hover:bg-surface-sunken hover:text-ink"
          >
            <Kbd>Esc</Kbd>
          </button>
        </div>

        {/* 读屏结果计数播报 */}
        <div aria-live="polite" aria-atomic="true" className="visually-hidden">
          {filteredEntries.length > 0
            ? `找到 ${filteredEntries.length} 个匹配项`
            : '没有匹配结果'}
        </div>

        {/* 命令结果列表 */}
        <div
          id={listboxId}
          role="listbox"
          aria-label="命令面板候选列表"
          className="ui-scroll-shadows max-h-[min(24rem,calc(100dvh-13rem))] overflow-y-auto p-2"
        >
          {filteredEntries.length === 0 ? (
            <EmptyState
              compact
              icon={<HelpCircleIcon size="sm" />}
              title="没有找到匹配的页面、真题或操作"
              hint="尝试输入年份（如 2023）、级别（CET4 / CET6）或「主题」「设置」等关键词。"
              className="my-2 border-0"
            />
          ) : (
            <div className="space-y-3 py-1">
              {groupedSections.map((section) => (
                <div key={section.group}>
                  <div
                    role="presentation"
                    className="px-3 pb-1 font-mono text-micro font-medium tracking-wider text-ink-3 uppercase"
                  >
                    {section.label}
                  </div>
                  <div className="space-y-0.5">
                    {section.items.map(({ entry, flatIndex }) => {
                      const selected = flatIndex === activeIndex
                      return (
                        <div
                          key={entry.id}
                          ref={(node) => {
                            optionRefs.current[flatIndex] = node
                          }}
                          id={`${baseId}-opt-${flatIndex}`}
                          role="option"
                          aria-selected={selected}
                          tabIndex={-1}
                          onMouseEnter={() => setActiveIndex(flatIndex)}
                          onClick={(e) => executeEntry(entry, e.shiftKey)}
                          className={cn(
                            'flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-ctl px-3 py-2 transition-colors',
                            selected ? 'bg-accent-soft text-ink' : 'text-ink-2 hover:bg-surface-sunken'
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span
                              className={cn(
                                'shrink-0',
                                selected ? 'text-accent' : 'text-ink-3'
                              )}
                            >
                              {entry.icon}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-fine font-medium text-ink">
                                  {entry.title}
                                </span>
                                {entry.badge && (
                                  <Badge tone="neutral" className="px-1.5 py-0 text-micro">
                                    {entry.badge}
                                  </Badge>
                                )}
                              </div>
                              {entry.subtitle && (
                                <p className="truncate text-caption text-ink-3">{entry.subtitle}</p>
                              )}
                            </div>
                          </div>

                          {entry.shortcut && (
                            <span className="hidden shrink-0 font-mono text-micro text-ink-3 sm:inline">
                              {entry.shortcut}
                            </span>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 底部快捷键提示栏 */}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-sunken px-4 py-2 text-caption text-ink-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> 选择
            </span>
            <span className="flex items-center gap-1">
              <Kbd>Enter</Kbd> 确认 / 练习
            </span>
            {!isMockLocked && (
              <span className="hidden items-center gap-1 sm:flex">
                <Kbd>Shift</Kbd>
                <span>+</span>
                <Kbd>Enter</Kbd> 真题模考
              </span>
            )}
          </div>
          <span>{papers ? `已索引 ${papers.length} 套真题` : '正在索引真题…'}</span>
        </footer>
      </div>
    </dialog>
  )
}
