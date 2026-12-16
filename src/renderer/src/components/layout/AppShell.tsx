import { Fragment, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { getEffectiveShortcutLabel, getEffectiveShortcutParts } from '../../lib/shortcuts'
import { useSettingsStore } from '../../stores/settings.store'
import { Button, IconButton, Kbd, Tooltip } from '../ui'
import {
  HelpCircleIcon,
  SearchIcon,
  SettingsIcon,
  SidebarToggleIcon
} from '../ui/icons'
import { ErrorBoundary } from './ErrorBoundary'

export type ContentWidth = 'wide' | 'default' | 'narrow' | 'read'

export interface AppShellTab<T extends string = string> {
  id: T
  label: string
  shortcut?: string
  group?: string
  icon?: ReactNode
}

const WIDTH_CLASS: Record<ContentWidth, string> = {
  wide: 'max-w-[1600px]',
  default: 'max-w-[1360px]',
  narrow: 'max-w-[960px]',
  read: 'max-w-[720px]'
}

/** 按语义宽度档位居中约束内容区宽度，供 AppShell 与全屏/长文本块复用 */
export function ContentContainer({
  width = 'default',
  className,
  children
}: {
  width?: ContentWidth
  className?: string
  children: ReactNode
}): React.JSX.Element {
  return <div className={cn('mx-auto w-full', WIDTH_CLASS[width], className)}>{children}</div>
}

/** 本地「声墨 · Vox & Ink」书卷 × 声波品牌徽标 SVG（零远程图片、零 emoji） */
function BrandMark(): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className="brand-mark flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-line-strong bg-surface-sunken text-accent transition-colors duration-150 group-hover:border-accent/50 hover:border-accent/50"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3.25 5.6C5.8 4.65 8.85 5.05 11.25 6.8v11.2c-2.4-1.7-5.45-2.1-8-1.15V5.6Z" />
        <line x1="5.75" y1="9.4" x2="8.65" y2="9.8" strokeWidth="1.55" />
        <line x1="5.75" y1="12.8" x2="8.35" y2="13.15" strokeWidth="1.55" />
        <line className="brand-wave-line" data-wave="1" x1="14.5" y1="9.2" x2="14.5" y2="14.8" />
        <line className="brand-wave-line" data-wave="2" x1="17.6" y1="5.6" x2="17.6" y2="18.4" />
        <line className="brand-wave-line" data-wave="3" x1="20.7" y1="9.8" x2="20.7" y2="14.2" />
      </svg>
    </span>
  )
}

export interface AppShellProps<T extends string = string> {
  tabs: AppShellTab<T>[]
  active: T
  onTabChange: (id: T) => void
  onOpenSettings: () => void
  onOpenCommandPalette?: () => void
  onOpenShortcuts?: () => void
  /** 全局命令面板打开态，用于顶栏搜索按钮激活反馈 */
  commandOpen?: boolean
  /** 快捷键指南弹窗打开态，用于顶栏帮助图标激活反馈 */
  shortcutsOpen?: boolean
  /** 模型与设置弹窗打开态，用于顶栏设置按钮激活反馈 */
  settingsOpen?: boolean
  sidebarCollapsed?: boolean
  onToggleSidebar?: () => void
  /** 顶栏做题圈点画笔开关插槽 */
  penSwitcher?: ReactNode
  /** 顶栏白噪音环境声场速选插槽 */
  ambientSwitcher?: ReactNode
  /** 顶栏主题速选插槽 */
  themeSwitcher?: ReactNode
  onGoHome?: () => void
  width?: ContentWidth
  /** 仅开发环境使用的附加顶栏入口，生产构建不传入 */
  devActions?: ReactNode
  children: ReactNode
}

/** 三区应用骨架：T2 拖拽顶栏 + 可折叠侧边导航 + View Transitions 内容区 */
export function AppShell<T extends string = string>({
  tabs,
  active,
  onTabChange,
  onOpenSettings,
  onOpenCommandPalette,
  onOpenShortcuts,
  commandOpen = false,
  shortcutsOpen = false,
  settingsOpen = false,
  sidebarCollapsed = false,
  onToggleSidebar,
  penSwitcher,
  ambientSwitcher,
  themeSwitcher,
  onGoHome,
  width = 'default',
  devActions,
  children
}: AppShellProps<T>): React.JSX.Element {
  const activeTabMeta = tabs.find((item) => item.id === active)
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const commandPaletteParts = getEffectiveShortcutParts('global.commandPalette', customShortcuts)
  const commandPaletteLabel = getEffectiveShortcutLabel('global.commandPalette', customShortcuts, '')
  const helpLabel = getEffectiveShortcutLabel('global.shortcutsHelp', customShortcuts, '')
  const helpParts = getEffectiveShortcutParts('global.shortcutsHelp', customShortcuts)
  const helpTooltip = helpLabel ? `键盘快捷键指南 (${helpLabel})` : '键盘快捷键指南'

  return (
    <div className="flex h-full flex-col bg-canvas text-ink">
      {/* T2 自定义标题栏区域：按平台预留 Windows/macOS/Linux 窗口控制按钮安全宽度 */}
      <header
        data-app-header="true"
        className="vt-app-header app-drag-region app-titlebar-safe-start app-titlebar-safe-end relative z-[40] flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface pl-3"
      >
        {/* 左区：侧栏折叠开关 + 品牌标识 + 当前语境（整组 no-drag，消除按钮间隙误拖；中部空白仍可拖拽） */}
        <div className="app-no-drag flex min-w-0 items-center gap-2.5">
          {onToggleSidebar && (
            <Tooltip
              content={sidebarCollapsed ? '展开侧边导航' : '折叠侧边导航'}
              placement="bottom-start"
            >
              {(triggerProps) => (
                <IconButton
                  {...triggerProps}
                  label={sidebarCollapsed ? '展开侧边导航' : '折叠侧边导航'}
                  active={sidebarCollapsed}
                  variant="outline"
                  aria-pressed={undefined}
                  aria-expanded={!sidebarCollapsed}
                  size="sm"
                  onClick={onToggleSidebar}
                  className="app-no-drag min-h-8 min-w-8 shrink-0"
                >
                  <SidebarToggleIcon size="sm" collapsed={sidebarCollapsed} />
                </IconButton>
              )}
            </Tooltip>
          )}

          {onGoHome ? (
            <button
              type="button"
              onClick={onGoHome}
              title="返回首页（听力真题）"
              aria-label="声墨四六级 · 返回首页"
              className="app-no-drag group flex min-w-0 cursor-pointer items-center gap-2.5 rounded-ctl px-1 py-0.5 text-left transition-colors duration-150 hover:bg-surface-sunken/75"
            >
              <BrandMark />
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 whitespace-nowrap text-body font-semibold tracking-tight text-ink transition-colors group-hover:text-accent">
                  声墨四六级
                </span>
                <span className="hidden shrink-0 whitespace-nowrap font-mono text-micro tracking-wider text-ink-3 uppercase lg:inline">
                  Vox &amp; Ink
                </span>
                {activeTabMeta && (
                  <span className="hidden min-w-0 truncate text-caption text-ink-3 xl:inline">
                    / {activeTabMeta.label}
                  </span>
                )}
              </div>
            </button>
          ) : (
            <div className="flex min-w-0 items-center gap-2.5">
              <BrandMark />
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 whitespace-nowrap text-body font-semibold tracking-tight text-ink">
                  声墨四六级
                </span>
                <span className="hidden shrink-0 whitespace-nowrap font-mono text-micro tracking-wider text-ink-3 uppercase lg:inline">
                  Vox &amp; Ink
                </span>
                {activeTabMeta && (
                  <span className="hidden min-w-0 truncate text-caption text-ink-3 xl:inline">
                    / {activeTabMeta.label}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 右区：命令面板 + 主题切换 + 快捷键帮助 + DEV + 设置（全员 no-drag） */}
        <div className="app-no-drag flex shrink-0 items-center gap-1.5">
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label={
                commandPaletteLabel
                  ? `打开全局命令面板 (${commandPaletteLabel})`
                  : '打开全局命令面板'
              }
              aria-haspopup="dialog"
              aria-expanded={commandOpen}
              className={cn(
                'group app-no-drag flex min-h-8 cursor-pointer select-none items-center gap-2 rounded-ctl border px-2.5 text-fine font-medium',
                'transition-[transform,scale,color,background-color,border-color,box-shadow] duration-150 ease-[var(--ease-standard)]',
                'motion-safe:active:scale-[0.97]',
                commandOpen
                  ? 'border-accent/55 bg-accent-soft text-accent shadow-sm'
                  : 'border-line-strong/55 bg-surface-sunken/85 text-ink-2 shadow-sm hover:border-accent/50 hover:bg-accent-soft/75 hover:text-accent hover:shadow-sm active:border-accent/65 active:bg-accent-soft active:text-accent active:shadow-[inset_0_1px_2px_oklch(0_0_0/0.12)]'
              )}
            >
              <SearchIcon
                size="sm"
                className={cn(
                  'transition-colors duration-150',
                  commandOpen ? 'text-accent' : 'text-ink-3 group-hover:text-accent'
                )}
              />
              <span className="hidden sm:inline">搜索 / 跳转</span>
              {commandPaletteParts.length > 0 && (
                <Kbd
                  className={cn(
                    'hidden transition-colors duration-150 md:inline-flex',
                    commandOpen
                      ? 'border-accent/45 bg-surface text-accent'
                      : 'group-hover:border-accent/45 group-hover:bg-surface group-hover:text-accent'
                  )}
                >
                  {commandPaletteParts.join(' ')}
                </Kbd>
              )}
            </button>
          )}

          {penSwitcher}

          {ambientSwitcher}

          {themeSwitcher}

          {onOpenShortcuts && (
            <Tooltip content={helpTooltip} placement="bottom">
              {(triggerProps) => (
                <IconButton
                  {...triggerProps}
                  label="键盘快捷键指南"
                  active={shortcutsOpen}
                  variant="outline"
                  aria-pressed={undefined}
                  aria-haspopup="dialog"
                  aria-expanded={shortcutsOpen}
                  size="sm"
                  onClick={onOpenShortcuts}
                  className="app-no-drag min-h-8 min-w-8"
                >
                  <HelpCircleIcon size="sm" />
                </IconButton>
              )}
            </Tooltip>
          )}

          {devActions}

          <Button
            variant="outline"
            size="sm"
            leftIcon={<SettingsIcon size="sm" />}
            onClick={onOpenSettings}
            aria-label="模型与设置"
            title="模型与设置"
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            className={cn(
              'app-no-drag min-h-8',
              settingsOpen &&
                'border-accent/55 bg-accent-soft text-accent shadow-sm hover:border-accent/70 hover:bg-accent-soft hover:text-accent'
            )}
          >
            {/* 互斥断点：Tailwind v4 中 sm:inline 排在 min-[1140px]:hidden 之后会反向覆盖，故用 max-[1140px] 限定区间 */}
            <span className="hidden min-[1140px]:inline">模型与设置</span>
            <span className="hidden sm:max-[1140px]:inline">设置</span>
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* 可折叠侧边导航 */}
        <aside
          className={cn(
            'vt-app-sidebar app-sidebar-panel flex shrink-0 flex-col justify-between border-r border-line bg-surface py-3',
            sidebarCollapsed ? 'w-16 px-2' : 'w-48 px-2.5 min-[1280px]:w-56'
          )}
        >
          <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto" aria-label="主导航">
            {tabs.map((item, idx) => {
              const isSelected = active === item.id
              const prevGroup = idx > 0 ? tabs[idx - 1].group : undefined
              const isGroupStart = Boolean(item.group && item.group !== prevGroup)

              const renderNavButton = (
                triggerProps?: ButtonHTMLAttributes<HTMLButtonElement>
              ): React.JSX.Element => (
                <button
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  aria-current={isSelected ? 'page' : undefined}
                  aria-label={sidebarCollapsed ? item.label : undefined}
                  className={cn(
                    'group relative flex min-h-9 w-full cursor-pointer items-center rounded-ctl text-fine transition-[transform,scale,color,background-color] duration-150 motion-safe:active:scale-[0.985]',
                    sidebarCollapsed ? 'justify-center px-2' : 'justify-between gap-2.5 px-3',
                    isSelected
                      ? 'bg-accent-soft font-medium text-accent'
                      : 'text-ink-3 hover:bg-surface-sunken hover:text-ink'
                  )}
                  {...triggerProps}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'app-nav-indicator absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-pill bg-accent',
                      isSelected ? 'scale-y-100 opacity-100' : 'scale-y-50 opacity-0'
                    )}
                  />
                  <span className="flex min-w-0 items-center gap-2.5">
                    {item.icon && (
                      <span
                        className={cn(
                          'shrink-0 transition-colors',
                          isSelected ? 'text-accent' : 'text-ink-3 group-hover:text-ink'
                        )}
                      >
                        {item.icon}
                      </span>
                    )}
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!sidebarCollapsed && item.shortcut && (
                    <span
                      className={cn(
                        'shrink-0 font-mono text-micro',
                        isSelected ? 'text-accent/80' : 'text-ink-4'
                      )}
                    >
                      ^{item.shortcut}
                    </span>
                  )}
                </button>
              )

              const groupHeader = isGroupStart ? (
                sidebarCollapsed ? (
                  idx > 0 ? (
                    <div role="separator" className="my-1.5 border-t border-line" />
                  ) : null
                ) : (
                  <div
                    role="presentation"
                    className={cn(
                      'select-none px-3 pb-1 text-[11px] font-medium tracking-wider text-ink-4',
                      idx === 0 ? 'pt-0.5' : 'pt-3'
                    )}
                  >
                    {item.group}
                  </div>
                )
              ) : null

              if (sidebarCollapsed) {
                const tipText = item.shortcut
                  ? `${item.label} (Ctrl+${item.shortcut})`
                  : item.label
                return (
                  <Fragment key={item.id}>
                    {groupHeader}
                    <Tooltip content={tipText} placement="right">
                      {(triggerProps) => renderNavButton(triggerProps)}
                    </Tooltip>
                  </Fragment>
                )
              }

              return (
                <Fragment key={item.id}>
                  {groupHeader}
                  {renderNavButton()}
                </Fragment>
              )
            })}
          </nav>

          {/* 侧栏底部语境提示与快速帮助 */}
          <div className="mt-4 border-t border-line pt-3">
            {sidebarCollapsed ? (
              <div className="flex justify-center">
                {onOpenShortcuts && (
                  <Tooltip content={helpTooltip} placement="top">
                    {(triggerProps) => (
                      <IconButton
                        {...triggerProps}
                        label="快捷键指南"
                        size="sm"
                        onClick={onOpenShortcuts}
                      >
                        <HelpCircleIcon size="sm" />
                      </IconButton>
                    )}
                  </Tooltip>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between px-2 text-caption text-ink-3">
                <span>{commandPaletteLabel ? `${commandPaletteLabel} 快速搜卷` : '快速搜卷'}</span>
                {helpParts.length > 0 && <Kbd>{helpParts.join('+')}</Kbd>}
              </div>
            )}
          </div>
        </aside>

        {/* 独立滚动内容区（overflow-x-clip 避免破坏内层 sticky） */}
        <main className="vt-app-main min-h-0 flex-1 overflow-y-auto overflow-x-clip">
          <ContentContainer width={width} className="px-6 py-6 sm:px-8">
            <ErrorBoundary key={active} onGoHome={onGoHome}>
              {children}
            </ErrorBoundary>
          </ContentContainer>
        </main>
      </div>
    </div>
  )
}
