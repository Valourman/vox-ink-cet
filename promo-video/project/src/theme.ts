/**
 * 「声墨四六级 · Vox & Ink v0.5.0」原生 4K（3840×2160）极简视觉设计系统
 * 严格对齐主应用 src/renderer/src/styles/index.css 双场语义色板与字体栈
 */

export const EDITORIAL = {
  canvas: '#F8F5EE',
  surface: '#FDFBF7',
  sunken: '#EFEAE0',
  line: '#DFD9CC',
  lineStrong: '#C5BCAE',
  ink: '#1F1C18',
  ink2: '#4A463F',
  inkMuted: '#787166',
  accent: '#1D4F7A',
  accentLight: '#2E6B9E',
  accentSoft: '#E8F0F8',
} as const;

export const STUDIO = {
  canvas: '#0B111C',
  surface: '#151D2B',
  sunken: '#070C14',
  line: '#263144',
  lineStrong: '#3B4B66',
  ink: '#F3EFE6',
  ink2: '#A9B6CC',
  inkMuted: '#6E7E97',
  accent: '#F59E0B',
  accentLight: '#FBBF24',
  accentGlow: '#FFE59E',
  accentSoft: 'rgba(245, 158, 11, 0.16)',
} as const;

export const DARK_INK = {
  canvas: '#12100E',
  surface: '#1C1915',
  line: '#332E28',
  ink: '#F2EDE4',
  ink2: '#ABA396',
  accent: '#6BA6E8',
} as const;

export const FONTS = {
  display: "'Instrument Serif', 'Newsreader', 'Noto Serif SC', Georgia, serif",
  serifCN: "'Noto Serif SC', 'Songti SC', Georgia, serif",
  serif: "'Newsreader', 'Noto Serif SC', Georgia, serif",
  sans: "'Plus Jakarta Sans', 'Noto Sans SC', 'Microsoft YaHei UI', 'PingFang SC', system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, Consolas, monospace",
} as const;

/**
 * 原生 4K（3840×2160）排版字号阶梯（严格满足 aesthetic-rules Q11）
 * 2160px 帧高基准：5.2% = 112px，3.0% = 65px
 */
export const TYPE_4K = {
  /** 英文电影展示大标（168–188px） */
  heroDisplay: 172,
  /** 中文篇章主标（124–148px，≥5.7% 帧高） */
  headlineCN: 132,
  /** 功能区中文主标题（116px，5.37% 帧高） */
  sectionTitle: 116,
  /** 关键数据/指标副标（76px，3.52% 帧高） */
  metric: 78,
  /** 底部极简电影中文字幕（72px，3.33% 帧高，单行舒展无压迫） */
  subtitle: 72,
  /** 眉标 / 功能细注 / 收尾 URL（68–76px，≥3.15% 帧高） */
  eyebrow: 66,
  url: 76,
  /** 极克制底部元信息签（提升至 56px 保障 480px 小窗清晰可读） */
  meta: 56,
} as const;

export const SAFE_4K = {
  padX: 220,
  padY: 160,
  subtitleBottom: 116,
} as const;

export type SurfaceTone = 'editorial' | 'studio';
