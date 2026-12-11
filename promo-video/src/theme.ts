/**
 * 「声墨四六级 · Vox & Ink v0.4.2」设计系统 Token
 * 严格对齐主应用 src/renderer/src/styles/index.css 双场语义色板与字体栈
 * Apple Keynote × 现代出版物（Linear / Craft 级克制高级感）
 */

export const EDITORIAL = {
  canvas: '#F8F5EE',
  surface: '#FDFBF7',
  sunken: '#EFEAE0',
  line: '#DFD9CC',
  ink: '#1F1C18',
  ink2: '#4A463F',
  inkMuted: '#787166',
  accent: '#1D4F7A',
  accentSoft: '#E8F0F8',
} as const;

export const DARK_INK = {
  canvas: '#13110E',
  surface: '#1D1A16',
  sunken: '#0E0C0A',
  line: '#36312A',
  ink: '#EFEBE2',
  ink2: '#A8A092',
  inkMuted: '#756E63',
  accent: '#6BA6E8',
  accentSoft: 'rgba(107, 166, 232, 0.14)',
} as const;

export const STUDIO = {
  canvas: '#0B111C',
  surface: '#151D2B',
  sunken: '#070C14',
  line: '#263144',
  ink: '#F3EFE6',
  ink2: '#9AA8BF',
  inkMuted: '#65748C',
  accent: '#F59E0B',
  accentLight: '#FBBF24',
  accentGlow: '#FFE59E',
  accentSoft: 'rgba(245, 158, 11, 0.16)',
} as const;

export const FONTS = {
  /** 英文衬线展示字（搭配思源宋体主标题） */
  display: "'Instrument Serif', 'Newsreader', 'Noto Serif SC', Georgia, serif",
  /** 中文出版级主标衬线字（思源宋体可变字体） */
  serifCN: "'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', Georgia, serif",
  /** 正文/引文衬线字 */
  serif: "'Newsreader', 'Noto Serif SC', Georgia, serif",
  /** 无衬线 UI 与辅助说明字（思源黑体 + Plus Jakarta Sans） */
  sans: "'Plus Jakarta Sans', 'Noto Sans SC', 'Microsoft YaHei UI', 'PingFang SC', system-ui, sans-serif",
  /** 等宽数字与快捷键标签 */
  mono: "'JetBrains Mono', ui-monospace, Consolas, monospace",
} as const;

export const SEMANTIC = {
  success: '#1E6F4E',
  successSoft: '#E6F4ED',
  danger: '#B33B2E',
  dangerSoft: '#FCECE9',
  amberInk: '#B45309',
} as const;

export const THEME = {
  editorial: EDITORIAL,
  darkInk: DARK_INK,
  studio: STUDIO,
  fonts: FONTS,
  semantic: SEMANTIC,
} as const;

/**
 * 动效性格 Tokens（对齐 src/renderer/src/styles/index.css --ease-* 与 Q11 可读性底线）
 */
export const MOTION_TOKENS = {
  easeStandard: [0.22, 0.61, 0.36, 1] as const,
  easeSnappy: [0.23, 1, 0.32, 1] as const,
  easeEmphasized: [0.16, 1, 0.3, 1] as const,
  easeOvershoot: [0.34, 1.4, 0.44, 1] as const,
  easeExit: [0.4, 0, 1, 1] as const,
  /** Q11：叙事字卡主标题有效字高 ≥ 56px（推荐 60px+） */
  titleSizeMain: 64,
  /** Q11：辅助文字/眉标/URL 有效字高 ≥ 32px */
  subtitleSizeAux: 34,
} as const;

export type ThemeMode = 'editorial' | 'darkInk' | 'studio';

export const getThemePalette = (mode: ThemeMode) => {
  switch (mode) {
    case 'darkInk':
      return DARK_INK;
    case 'studio':
      return STUDIO;
    case 'editorial':
    default:
      return EDITORIAL;
  }
};
