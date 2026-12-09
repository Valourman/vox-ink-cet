import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type Ref,
  type TransitionEvent
} from 'react'
import { cn } from '../../lib/cn'
import { prefersReducedMotion } from '../../lib/view-transition'
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  BookOpenIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  CloseIcon,
  InfoIcon
} from './icons'

/**
 * 轻量级 Tailwind 工具类覆盖合并：
 * 项目未引入 tailwind-merge，当调用方通过 className 显式覆盖尺寸、内边距、
 * 背景、边框或阴影时，过滤掉默认类中的同组类，确保外部覆盖 100% 生效。
 */
const TEXT_SIZE_TOKENS = new Set([
  'text-micro',
  'text-caption',
  'text-fine',
  'text-body',
  'text-reading',
  'text-title',
  'text-heading',
  'text-display',
  'text-display-xl',
  'text-xs',
  'text-sm',
  'text-base',
  'text-lg',
  'text-xl'
])

function resolveClassConflicts(defaults: string, override?: string): string {
  if (!override) return defaults
  const overrideTokens = override.split(/\s+/).filter(Boolean)
  const hasH = overrideTokens.some((t) => /^(?:h-|min-h-)/.test(t))
  const hasW = overrideTokens.some((t) => /^(?:w-|min-w-)/.test(t))
  const hasPx = overrideTokens.some((t) => /^(?:px-|p-)/.test(t))
  const hasPy = overrideTokens.some((t) => /^(?:py-|p-)/.test(t))
  const hasP = overrideTokens.some((t) => /^p-/.test(t))
  const hasGap = overrideTokens.some((t) => /^gap-/.test(t))
  const hasTextSize = overrideTokens.some((t) => TEXT_SIZE_TOKENS.has(t))
  const hasTextColor = overrideTokens.some(
    (t) =>
      !TEXT_SIZE_TOKENS.has(t) &&
      /^text-(?:ink|accent|ok|warn|bad|current|transparent)/.test(t)
  )
  const hasHoverText = overrideTokens.some((t) => /^hover:text-/.test(t))
  const hasActiveText = overrideTokens.some((t) => /^active:text-/.test(t))
  const hasBg = overrideTokens.some((t) => /^bg-/.test(t))
  const hasHoverBg = overrideTokens.some((t) => /^hover:bg-/.test(t))
  const hasActiveBg = overrideTokens.some((t) => /^active:bg-/.test(t))
  const hasBorderColor = overrideTokens.some((t) =>
    /^border-(?:line|accent|ok|warn|bad|transparent|current)/.test(t)
  )
  const hasHoverBorder = overrideTokens.some((t) => /^hover:border-/.test(t))
  const hasActiveBorder = overrideTokens.some((t) => /^active:border-/.test(t))
  const hasShadow = overrideTokens.some((t) => /^shadow-/.test(t))
  const hasHoverShadow = overrideTokens.some((t) => /^hover:shadow-/.test(t))
  const hasActiveShadow = overrideTokens.some((t) => /^active:shadow-/.test(t))

  const filteredDefaults = defaults
    .split(/\s+/)
    .filter(Boolean)
    .filter((tok) => {
      if (hasH && /^h-/.test(tok)) return false
      if (hasW && /^w-/.test(tok)) return false
      if (hasPx && /^px-/.test(tok)) return false
      if (hasPy && /^py-/.test(tok)) return false
      if (hasP && /^p(?:x|y)?-/.test(tok)) return false
      if (hasGap && /^gap-/.test(tok)) return false
      if (hasTextSize && TEXT_SIZE_TOKENS.has(tok)) return false
      if (
        hasTextColor &&
        !TEXT_SIZE_TOKENS.has(tok) &&
        /^text-(?:ink|accent|ok|warn|bad|current|transparent)/.test(tok)
      ) {
        return false
      }
      if (hasHoverText && /^hover:text-/.test(tok)) return false
      if (hasActiveText && /^active:text-/.test(tok)) return false
      if (hasBg && /^bg-/.test(tok)) return false
      if (hasHoverBg && /^hover:bg-/.test(tok)) return false
      if (hasActiveBg && /^active:bg-/.test(tok)) return false
      if (hasBorderColor && /^border-(?:line|accent|ok|warn|bad|transparent|current)/.test(tok)) {
        return false
      }
      if (hasHoverBorder && /^hover:border-/.test(tok)) return false
      if (hasActiveBorder && /^active:border-/.test(tok)) return false
      if (hasShadow && /^shadow-/.test(tok)) return false
      if (hasHoverShadow && /^hover:shadow-/.test(tok)) return false
      if (hasActiveShadow && /^active:shadow-/.test(tok)) return false
      return true
    })
    .join(' ')

  return cn(filteredDefaults, override)
}

/* ============================================================================
 * Button
 * ============================================================================ */

export type ButtonVariant = 'primary' | 'subtle' | 'ghost' | 'danger' | 'outline'
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg'

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary:
    'border border-transparent bg-accent text-accent-ink shadow-sm hover:bg-accent-hover hover:shadow-md active:bg-accent-hover active:shadow-[inset_0_1px_2px_oklch(0_0_0/0.18)]',
  subtle:
    'border border-transparent bg-surface-sunken text-ink hover:border-line hover:bg-line/70 active:border-line-strong/60 active:bg-line active:shadow-[inset_0_1px_2px_oklch(0_0_0/0.10)]',
  ghost:
    'border border-transparent text-ink-2 hover:border-accent/45 hover:bg-accent-soft/75 hover:text-accent hover:shadow-sm active:border-accent/65 active:bg-accent-soft active:text-accent active:shadow-[inset_0_1px_2px_oklch(0_0_0/0.10)]',
  outline:
    'border border-line-strong/80 bg-surface text-ink shadow-sm hover:border-accent/50 hover:bg-accent-soft/75 hover:text-accent hover:shadow-sm active:border-accent/65 active:bg-accent-soft active:text-accent active:shadow-[inset_0_1px_2px_oklch(0_0_0/0.10)]',
  danger:
    'border border-transparent bg-bad-soft text-bad hover:border-bad/30 hover:bg-bad hover:text-bad-ink active:bg-bad active:shadow-[inset_0_1px_2px_oklch(0_0_0/0.15)]'
}

const BUTTON_SIZE: Record<ButtonSize, string> = {
  xs: 'h-6 px-2 text-caption gap-1',
  sm: 'h-8 px-3 text-fine gap-1.5',
  md: 'h-9 px-4 text-body gap-2',
  lg: 'h-10 px-5 text-body gap-2'
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  leftIcon?: ReactNode
  rightIcon?: ReactNode
  ref?: Ref<HTMLButtonElement>
}

export function Button({
  variant = 'subtle',
  size = 'md',
  loading = false,
  leftIcon,
  rightIcon,
  disabled,
  className,
  type = 'button',
  children,
  ref,
  ...rest
}: ButtonProps): React.JSX.Element {
  const base = cn(
    'inline-flex min-h-6 min-w-6 cursor-pointer select-none items-center justify-center rounded-ctl font-medium',
    'transition-[transform,scale,color,background-color,border-color,box-shadow] duration-[var(--dur-fast)] ease-[var(--ease-standard)]',
    'motion-safe:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 disabled:shadow-none',
    BUTTON_VARIANT[variant],
    BUTTON_SIZE[size]
  )

  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={resolveClassConflicts(base, className)}
      {...rest}
    >
      {loading ? <Spinner size="sm" /> : leftIcon}
      {children}
      {!loading && rightIcon}
    </button>
  )
}

/* ============================================================================
 * IconButton
 * ============================================================================ */

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  active?: boolean
  variant?: 'ghost' | 'subtle' | 'outline'
  size?: 'sm' | 'md'
  ref?: Ref<HTMLButtonElement>
}

const ICON_BUTTON_SIZE = {
  sm: 'h-7 w-7',
  md: 'h-9 w-9'
}

/** 图标按钮：保证 ≥ 24×24px 点击热区，必须提供 label 供读屏与 tooltip 使用 */
export function IconButton({
  label,
  active = false,
  variant = 'ghost',
  size = 'md',
  className,
  type = 'button',
  children,
  ref,
  ...rest
}: IconButtonProps): React.JSX.Element {
  // 悬停/按压底色叠加 accent 的 oklab 混色（bg-accent/N），保证在豆沙等低反差浅色主题与深色主题下
  // 相对 surface 仍有清晰明度差；active=true 时悬停与按压亦逐级加深，避免「选中态无反馈」
  const baseVariant = active
    ? 'border border-accent/55 bg-accent-soft text-accent shadow-sm hover:border-accent/80 hover:bg-accent/15 hover:shadow-md active:border-accent active:bg-accent/22 active:shadow-[inset_0_1px_2px_oklch(0_0_0/0.14)]'
    : variant === 'outline'
      ? 'border border-line-strong/55 bg-surface-sunken/70 text-ink-2 shadow-sm hover:border-accent/50 hover:bg-accent/12 hover:text-accent hover:shadow-md active:border-accent/70 active:bg-accent/18 active:text-accent active:shadow-[inset_0_1px_2px_oklch(0_0_0/0.12)]'
      : variant === 'subtle'
        ? 'border border-transparent bg-surface-sunken text-ink-2 hover:border-line-strong/50 hover:bg-line hover:text-ink active:border-line-strong/70 active:bg-line-strong/30 active:text-ink active:shadow-[inset_0_1px_2px_oklch(0_0_0/0.10)]'
        : 'border border-transparent text-ink-2 hover:border-accent/45 hover:bg-accent/12 hover:text-accent hover:shadow-sm active:border-accent/70 active:bg-accent/18 active:text-accent active:shadow-[inset_0_1px_2px_oklch(0_0_0/0.12)]'

  const base = cn(
    'inline-flex min-h-6 min-w-6 cursor-pointer select-none items-center justify-center rounded-ctl',
    'transition-[transform,scale,color,background-color,border-color,box-shadow] duration-[var(--dur-fast)] ease-[var(--ease-standard)]',
    'motion-safe:active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 disabled:shadow-none',
    ICON_BUTTON_SIZE[size],
    baseVariant
  )

  const resolvedTitle = 'title' in rest ? rest.title : label

  return (
    <button
      ref={ref}
      type={type}
      title={resolvedTitle}
      aria-label={label}
      aria-pressed={active}
      className={resolveClassConflicts(base, className)}
      {...rest}
    >
      {children}
    </button>
  )
}

/* ============================================================================
 * Surface & Card（严禁嵌套使用，防止卡中卡）
 * ============================================================================ */

export type SurfaceElevation = 'flat' | 'raised' | 'sunken'
export type SurfacePadding = 'none' | 'sm' | 'md' | 'lg'
export type SurfaceElement = 'section' | 'div' | 'article' | 'aside'

const SURFACE_ELEVATION: Record<SurfaceElevation, string> = {
  flat: 'border border-line bg-surface',
  raised: 'border border-line bg-surface shadow-card',
  sunken: 'border border-line bg-surface-sunken'
}

const SURFACE_PADDING: Record<SurfacePadding, string> = {
  none: '',
  sm: 'p-3.5',
  md: 'p-5',
  lg: 'p-6'
}

export interface SurfaceProps {
  elevation?: SurfaceElevation
  padding?: SurfacePadding
  as?: SurfaceElement
  className?: string
  children: ReactNode
}

/**
 * 结构表面容器：统一 1px 细线边框与语义层级。
 * 设计原则：同一视野仅一层 Surface，严禁在 Surface / Card 内再嵌套 Card。
 */
export function Surface({
  elevation = 'raised',
  padding = 'md',
  as: Tag = 'section',
  className,
  children
}: SurfaceProps): React.JSX.Element {
  const base = cn('rounded-card', SURFACE_ELEVATION[elevation], SURFACE_PADDING[padding])
  return <Tag className={resolveClassConflicts(base, className)}>{children}</Tag>
}

/** 向后兼容导出：基于 Surface 封装，保留 flush 与 <section> 语义 */
export function Card({
  className,
  children,
  flush = false
}: {
  className?: string
  children: ReactNode
  /** 去掉内边距，用于内部自己控制留白的区块（如列表、波形） */
  flush?: boolean
}): React.JSX.Element {
  return (
    <Surface elevation="raised" padding={flush ? 'none' : 'md'} as="section" className={className}>
      {children}
    </Surface>
  )
}

/* ============================================================================
 * Badge
 * ============================================================================ */

export type BadgeTone =
  | 'neutral'
  | 'brand'
  | 'ok'
  | 'warn'
  | 'bad'
  | 'sectionA'
  | 'sectionB'
  | 'sectionC'

const BADGE_TONE: Record<BadgeTone, string> = {
  neutral: 'border border-line bg-surface-sunken text-ink-2',
  brand: 'border border-accent/30 bg-accent-soft text-accent',
  ok: 'border border-ok/30 bg-ok-soft text-ok',
  warn: 'border border-warn/30 bg-warn-soft text-warn',
  bad: 'border border-bad/30 bg-bad-soft text-bad',
  // Section A / B / C 改为出版物中性细线编号徽章风格，告别高饱和霓虹块
  sectionA: 'border border-line-strong bg-surface text-ink font-semibold',
  sectionB: 'border border-line-strong bg-surface-sunken text-ink-2 font-semibold',
  sectionC: 'border border-accent/35 bg-surface text-accent font-semibold'
}

export function Badge({
  tone = 'neutral',
  className,
  children
}: {
  tone?: BadgeTone
  className?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-pill px-2.5 py-0.5 text-caption font-medium leading-5',
        BADGE_TONE[tone],
        className
      )}
    >
      {children}
    </span>
  )
}

/* ============================================================================
 * SectionLabel
 * ============================================================================ */

/** 分区标题：小字号、加字距、可选编号前缀与底部分隔线 */
export function SectionLabel({
  children,
  aside,
  index,
  ruled = false,
  className
}: {
  children: ReactNode
  aside?: ReactNode
  index?: string
  ruled?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'mb-3 flex items-baseline justify-between gap-4',
        ruled && 'border-b border-line pb-2',
        className
      )}
    >
      <h2 className="flex items-center gap-2 text-caption font-medium tracking-wider text-ink-3 uppercase">
        {index && <span className="font-mono text-ink-3">{index}</span>}
        <span>{children}</span>
      </h2>
      {aside && <div className="text-fine text-ink-3">{aside}</div>}
    </div>
  )
}

/* ============================================================================
 * EmptyState
 * ============================================================================ */

export function EmptyState({
  title,
  hint,
  action,
  icon,
  compact = false,
  className
}: {
  title: string
  hint?: string
  action?: ReactNode
  icon?: ReactNode
  compact?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-card border border-dashed border-line-strong text-center',
        compact ? 'px-4 py-8' : 'px-6 py-14',
        className
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          'mb-3 flex items-center justify-center rounded-pill border border-line bg-surface-sunken text-ink-3',
          compact ? 'h-9 w-9' : 'h-11 w-11'
        )}
      >
        {icon ?? <BookOpenIcon size={compact ? 'sm' : 'md'} />}
      </div>
      <p className="text-body font-medium text-ink-2">{title}</p>
      {hint && <p className="mt-1.5 max-w-sm text-fine leading-relaxed text-ink-3">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

/* ============================================================================
 * Spinner
 * ============================================================================ */

const SPINNER_SIZE = {
  sm: 'h-3.5 w-3.5',
  md: 'h-4 w-4',
  lg: 'h-6 w-6'
}

export function Spinner({
  className,
  size = 'md',
  label = '加载中'
}: {
  className?: string
  size?: 'sm' | 'md' | 'lg'
  label?: string
}): React.JSX.Element {
  return (
    <span
      role="status"
      aria-label={label}
      className={cn(
        'ui-spinner inline-block rounded-pill border-2 border-line-strong border-t-accent',
        SPINNER_SIZE[size],
        className
      )}
    />
  )
}

/* ============================================================================
 * Kbd
 * ============================================================================ */

/** 键盘按键提示：等宽、小、低对比，避免和正文混在一起 */
export function Kbd({
  children,
  className
}: {
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-xs border border-line-strong bg-surface-sunken px-1.5 font-mono text-micro font-medium text-ink-2 shadow-sm',
        className
      )}
    >
      {children}
    </kbd>
  )
}

/* ============================================================================
 * Segmented（带滑动选中底托，首帧静默定位、后续平滑跟随）
 * ============================================================================ */

/** 通用分段控件：浅凹容器 + 按钮，选中态用表面底色 + 强调色 */
export interface SegmentedOption<T extends string | number> {
  label: string
  value: T
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  disabled = false,
  fullWidth = false,
  size = 'md',
  'aria-label': ariaLabel,
  className
}: {
  options: readonly SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  fullWidth?: boolean
  size?: 'sm' | 'md'
  'aria-label'?: string
  className?: string
}): React.JSX.Element {
  const innerRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const [indicator, setIndicator] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)
  const [ready, setReady] = useState(false)

  const activeKey = String(value)

  const syncIndicator = useCallback(() => {
    const activeEl = itemRefs.current.get(activeKey)
    if (!activeEl || activeEl.offsetWidth === 0 || activeEl.offsetHeight === 0) {
      setIndicator(null)
      return
    }
    const next = {
      left: activeEl.offsetLeft,
      top: activeEl.offsetTop,
      width: activeEl.offsetWidth,
      height: activeEl.offsetHeight
    }
    setIndicator((prev) =>
      prev &&
      prev.left === next.left &&
      prev.top === next.top &&
      prev.width === next.width &&
      prev.height === next.height
        ? prev
        : next
    )
  }, [activeKey])

  useLayoutEffect(() => {
    syncIndicator()
  }, [syncIndicator, options, size, fullWidth])

  useEffect(() => {
    if (!indicator || ready) return
    const raf = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(raf)
  }, [indicator, ready])

  useEffect(() => {
    const inner = innerRef.current
    if (!inner || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      syncIndicator()
    })
    ro.observe(inner)
    const activeEl = itemRefs.current.get(activeKey)
    if (activeEl) ro.observe(activeEl)
    return () => ro.disconnect()
  }, [activeKey, syncIndicator])

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex rounded-ctl border border-line bg-surface-sunken p-0.5',
        fullWidth && 'flex w-full',
        className
      )}
    >
      <div
        ref={innerRef}
        className={cn('relative flex flex-wrap items-center gap-0.5', fullWidth && 'w-full')}
      >
        {indicator && (
          <span
            aria-hidden="true"
            data-ready={ready ? 'true' : undefined}
            className="ui-segmented-indicator"
            style={{
              width: indicator.width,
              height: indicator.height,
              transform: `translate3d(${indicator.left}px, ${indicator.top}px, 0)`
            }}
          />
        )}
        {options.map((option) => {
          const key = String(option.value)
          const active = option.value === value
          return (
            <button
              key={key}
              ref={(el) => {
                if (el) itemRefs.current.set(key, el)
                else itemRefs.current.delete(key)
              }}
              type="button"
              disabled={disabled}
              onClick={() => onChange(option.value)}
              aria-pressed={active}
              className={cn(
                'relative z-10 min-h-6 select-none rounded-sm border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50',
                size === 'sm'
                  ? 'px-2 py-0.5 text-caption leading-5'
                  : 'px-2.5 py-1 text-fine leading-5',
                fullWidth && 'flex-1 text-center',
                active
                  ? indicator
                    ? 'border-transparent font-medium text-accent'
                    : 'border-line bg-surface font-medium text-accent shadow-sm'
                  : 'border-transparent text-ink-3 hover:text-ink'
              )}
            >
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/* ============================================================================
 * Collapsible（基于 CSS Grid 0fr -> 1fr 的丝滑展开收起原语）
 * ============================================================================ */

export function Collapsible({
  open,
  unmountOnClose = false,
  className,
  innerClassName,
  children
}: {
  open: boolean
  unmountOnClose?: boolean
  className?: string
  innerClassName?: string
  children: ReactNode
}): React.JSX.Element | null {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [mounted, setMounted] = useState(open)
  const [visualOpen, setVisualOpen] = useState(open)

  useEffect(() => {
    if (!unmountOnClose) {
      setMounted(true)
      setVisualOpen(open)
      return
    }

    if (prefersReducedMotion()) {
      setMounted(open)
      setVisualOpen(open)
      return
    }

    if (open) {
      setMounted(true)
      const raf = requestAnimationFrame(() => {
        setVisualOpen(true)
      })
      return () => cancelAnimationFrame(raf)
    }

    setVisualOpen(false)
    const fallbackTimer = window.setTimeout(() => {
      setMounted(false)
    }, 260)
    return () => window.clearTimeout(fallbackTimer)
  }, [open, unmountOnClose])

  if (unmountOnClose && !mounted) return null

  const handleTransitionEnd = (e: TransitionEvent<HTMLDivElement>): void => {
    if (
      unmountOnClose &&
      !open &&
      e.target === rootRef.current &&
      e.propertyName === 'grid-template-rows'
    ) {
      setMounted(false)
    }
  }

  return (
    <div
      ref={rootRef}
      data-open={visualOpen ? 'true' : 'false'}
      aria-hidden={!visualOpen || undefined}
      inert={!visualOpen}
      onTransitionEnd={handleTransitionEnd}
      className={cn('ui-collapsible', className)}
    >
      <div className={cn('ui-collapsible-inner', innerClassName)}>{children}</div>
    </div>
  )
}

/* ============================================================================
 * CollapsibleSection（带标题栏、左置旋转箭头与右侧兄弟操作区的统一折叠分区）
 * ============================================================================ */

export interface CollapsibleSectionProps {
  title: ReactNode
  index?: string
  badge?: ReactNode
  summary?: ReactNode
  summaryWhenCollapsedOnly?: boolean
  aside?: ReactNode
  variant?: 'header' | 'card' | 'subtle'
  ruled?: boolean
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  unmountOnClose?: boolean
  showToggleLabel?: boolean
  className?: string
  headerClassName?: string
  bodyClassName?: string
  children: ReactNode
}

export function CollapsibleSection({
  title,
  index,
  badge,
  summary,
  summaryWhenCollapsedOnly = false,
  aside,
  variant = 'card',
  ruled = true,
  open: controlledOpen,
  defaultOpen = true,
  onOpenChange,
  unmountOnClose = false,
  showToggleLabel = true,
  className,
  headerClassName,
  bodyClassName,
  children
}: CollapsibleSectionProps): React.JSX.Element {
  const contentId = useId()
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const isControlled = controlledOpen !== undefined
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen

  const handleToggle = (): void => {
    const next = !isOpen
    if (!isControlled) {
      setUncontrolledOpen(next)
    }
    onOpenChange?.(next)
  }

  const showSummary = summary !== undefined && (!summaryWhenCollapsedOnly || !isOpen)

  const headerRow = (
    <div
      className={cn(
        'flex items-center justify-between gap-3 transition-colors',
        variant === 'card' &&
          cn(
            'px-4 py-3',
            isOpen ? 'border-b border-line' : 'bg-surface-sunken/30'
          ),
        variant === 'subtle' &&
          cn(
            'px-3.5 py-2.5',
            isOpen && 'border-b border-line'
          ),
        variant === 'header' && cn('pb-2', ruled && 'border-b border-line'),
        headerClassName
      )}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={contentId}
        onClick={handleToggle}
        className="group flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xs text-left transition-colors hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <span
          aria-hidden="true"
          className={cn(
            'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border transition-colors',
            isOpen
              ? 'border-line bg-surface-sunken text-ink-2 group-hover:border-accent/40 group-hover:bg-accent-soft group-hover:text-accent'
              : 'border-accent/35 bg-accent-soft/65 text-accent'
          )}
        >
          <ChevronRightIcon
            size="xs"
            className={cn(
              'transition-transform duration-150 motion-reduce:transition-none',
              isOpen && 'rotate-90'
            )}
          />
        </span>
        {index && (
          <span className="tnum shrink-0 font-mono text-caption font-semibold tracking-wider text-ink-3">
            {index}
          </span>
        )}
        <span className="min-w-0 truncate text-body font-semibold text-ink group-hover:text-accent">
          {title}
        </span>
        {badge && <span className="shrink-0">{badge}</span>}
        {showSummary && (
          <span className="min-w-0 truncate text-caption text-ink-3">{summary}</span>
        )}
        {showToggleLabel && (
          <span
            className={cn(
              'ml-auto shrink-0 rounded-pill border px-2 py-0.5 text-micro transition-colors',
              isOpen
                ? 'border-line bg-surface-sunken/60 text-ink-3 group-hover:border-line-strong group-hover:text-ink-2'
                : 'border-accent/35 bg-accent-soft/75 font-medium text-accent'
            )}
          >
            {isOpen ? '收起' : '展开'}
          </span>
        )}
      </button>

      {aside && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
    </div>
  )

  const collapsibleBody = (
    <Collapsible open={isOpen} unmountOnClose={unmountOnClose}>
      <div
        id={contentId}
        className={cn(
          variant === 'card' && 'px-4 py-3.5',
          variant === 'subtle' && 'px-3.5 py-3',
          variant === 'header' && 'pt-3.5',
          bodyClassName
        )}
      >
        {children}
      </div>
    </Collapsible>
  )

  if (variant === 'card') {
    return (
      <Surface elevation="raised" padding="none" className={className}>
        {headerRow}
        {collapsibleBody}
      </Surface>
    )
  }

  if (variant === 'subtle') {
    return (
      <div
        className={cn(
          'rounded-ctl border border-line bg-surface-sunken/50',
          className
        )}
      >
        {headerRow}
        {collapsibleBody}
      </div>
    )
  }

  return (
    <section className={className}>
      {headerRow}
      {collapsibleBody}
    </section>
  )
}

/* ============================================================================
 * InlineAlert
 * ============================================================================ */

export type AlertTone = 'bad' | 'warn' | 'ok' | 'info'

const ALERT_TONE: Record<AlertTone, string> = {
  bad: 'border border-bad/30 bg-bad-soft text-bad',
  warn: 'border border-warn/30 bg-warn-soft text-warn',
  ok: 'border border-ok/30 bg-ok-soft text-ok',
  info: 'border border-accent/30 bg-accent-soft text-accent'
}

const ALERT_ICON: Record<AlertTone, ReactNode> = {
  bad: <AlertCircleIcon size="sm" className="shrink-0" />,
  warn: <AlertTriangleIcon size="sm" className="shrink-0" />,
  ok: <CheckCircleIcon size="sm" className="shrink-0" />,
  info: <InfoIcon size="sm" className="shrink-0" />
}

/** 行内提示条：附带语义图标满足 WCAG 1.4.1，关闭热区 ≥ 24×24px */
export function InlineAlert({
  tone = 'bad',
  action,
  onDismiss,
  className,
  children
}: {
  tone?: AlertTone
  action?: ReactNode
  onDismiss?: () => void
  className?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      role={tone === 'bad' ? 'alert' : 'status'}
      className={cn(
        'flex items-center justify-between gap-3 rounded-ctl px-3.5 py-2.5 text-fine leading-relaxed',
        ALERT_TONE[tone],
        className
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {ALERT_ICON[tone]}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {(action || onDismiss) && (
        <div className="flex shrink-0 items-center gap-1.5">
          {action}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="关闭提示"
              className="inline-flex h-7 w-7 items-center justify-center rounded-sm opacity-80 transition-opacity hover:opacity-100"
            >
              <CloseIcon size="sm" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/* ============================================================================
 * Divider
 * ============================================================================ */

export function Divider({
  orientation = 'horizontal',
  label,
  tone = 'subtle',
  className
}: {
  orientation?: 'horizontal' | 'vertical'
  label?: string
  tone?: 'subtle' | 'strong'
  className?: string
}): React.JSX.Element {
  const borderClass = tone === 'strong' ? 'border-line-strong' : 'border-line'

  if (orientation === 'vertical') {
    return (
      <div
        role="separator"
        aria-orientation="vertical"
        className={cn('inline-block h-full min-h-4 w-px self-stretch border-l', borderClass, className)}
      />
    )
  }

  if (label) {
    return (
      <div role="separator" className={cn('flex items-center gap-3', className)}>
        <span className={cn('h-px flex-1 border-t', borderClass)} />
        <span className="text-caption font-medium text-ink-3">{label}</span>
        <span className={cn('h-px flex-1 border-t', borderClass)} />
      </div>
    )
  }

  return <hr className={cn('border-0 border-t', borderClass, className)} />
}

/* ============================================================================
 * Skeleton（含声波律动骨架屏变体）
 * ============================================================================ */

const WAVE_ENVELOPE = [28, 46, 72, 54, 88, 66, 40, 92, 78, 52, 64, 96, 74, 48, 84, 58, 42, 76, 60, 38, 68, 50, 34, 24]

export function Skeleton({
  variant = 'rect',
  lines = 3,
  bars = 24,
  className
}: {
  variant?: 'waveform' | 'text' | 'rect' | 'circle'
  lines?: number
  bars?: number
  className?: string
}): React.JSX.Element {
  if (variant === 'waveform') {
    const count = Math.max(8, Math.min(bars, 48))
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="正在加载音频波形"
        className={cn(
          'flex h-16 items-center justify-between gap-1 rounded-ctl border border-line bg-surface-sunken px-3 py-2',
          className
        )}
      >
        {Array.from({ length: count }, (_, idx) => {
          const heightPct = WAVE_ENVELOPE[idx % WAVE_ENVELOPE.length]
          return (
            <span
              key={idx}
              aria-hidden="true"
              className="ui-wave-bar w-1 flex-1 rounded-pill bg-line-strong"
              style={{
                height: `${heightPct}%`,
                animationDelay: `${(idx % 8) * 90}ms`
              }}
            />
          )
        })}
      </div>
    )
  }

  if (variant === 'text') {
    return (
      <div role="status" aria-busy="true" aria-label="加载中" className={cn('space-y-2', className)}>
        {Array.from({ length: lines }, (_, idx) => (
          <div
            key={idx}
            className={cn(
              'h-3.5 motion-safe:animate-pulse rounded-xs bg-surface-sunken',
              idx === lines - 1 ? 'w-3/5' : 'w-full'
            )}
          />
        ))}
      </div>
    )
  }

  if (variant === 'circle') {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="加载中"
        className={cn('h-10 w-10 motion-safe:animate-pulse rounded-pill bg-surface-sunken', className)}
      />
    )
  }

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="加载中"
      className={cn('h-12 w-full motion-safe:animate-pulse rounded-ctl bg-surface-sunken', className)}
    />
  )
}

/* ============================================================================
 * ProgressRing（语义化 <progress> + 矢量环形图）
 * ============================================================================ */

const RING_SIZE_PX = {
  sm: 36,
  md: 56,
  lg: 80
}

const RING_TONE_VAR: Record<'accent' | 'ok' | 'warn' | 'bad', string> = {
  accent: 'var(--color-accent)',
  ok: 'var(--color-ok)',
  warn: 'var(--color-warn)',
  bad: 'var(--color-bad)'
}

export function ProgressRing({
  value,
  max = 100,
  size = 'md',
  strokeWidth = 4,
  tone = 'accent',
  label = '进度',
  valueText,
  showValue = true,
  className
}: {
  value: number
  max?: number
  size?: 'sm' | 'md' | 'lg' | number
  strokeWidth?: number
  tone?: 'accent' | 'ok' | 'warn' | 'bad'
  label?: string
  valueText?: string
  showValue?: boolean
  className?: string
}): React.JSX.Element {
  const px = typeof size === 'number' ? size : RING_SIZE_PX[size]
  const safeMax = max > 0 ? max : 100
  const clamped = Math.min(safeMax, Math.max(0, value))
  const ratio = clamped / safeMax
  const pct = Math.round(ratio * 100)
  const displayValue = valueText ?? `${pct}%`

  const [painted, setPainted] = useState(() => prefersReducedMotion())
  useEffect(() => {
    if (painted) return
    const raf = requestAnimationFrame(() => setPainted(true))
    return () => cancelAnimationFrame(raf)
  }, [painted])

  const radius = (px - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - (painted ? ratio : 0))

  return (
    <div
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: px, height: px }}
    >
      <progress
        value={clamped}
        max={safeMax}
        aria-label={label}
        aria-valuetext={displayValue}
        className="visually-hidden"
      />
      <svg width={px} height={px} viewBox={`0 0 ${px} ${px}`} aria-hidden="true" className="-rotate-90">
        <circle
          cx={px / 2}
          cy={px / 2}
          r={radius}
          fill="none"
          stroke="var(--color-line)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={px / 2}
          cy={px / 2}
          r={radius}
          fill="none"
          stroke={RING_TONE_VAR[tone]}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="ui-ring-progress"
        />
      </svg>
      {showValue && (
        <span
          aria-hidden="true"
          className={cn(
            'tnum pointer-events-none absolute font-mono font-medium text-ink',
            px <= 40 ? 'text-micro' : px <= 64 ? 'text-caption' : 'text-body'
          )}
        >
          {displayValue}
        </span>
      )}
    </div>
  )
}
