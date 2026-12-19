import { Easing, interpolate } from 'remotion';

/**
 * 确定性伪随机数生成器（mulberry32）
 * 严格遵守确定性铁律：全工程禁用 Math.random() 与 Date.now()
 */
export const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Apple 发布会级极柔和缓动曲线族 */
export const EASE = {
  /** 电影级缓慢推进与优雅落定 */
  apple: Easing.bezier(0.22, 1, 0.36, 1),
  /** 对称呼吸起落（平移与光影渐融） */
  cinema: Easing.bezier(0.33, 0, 0.15, 1),
  /** 柔和缓入缓出（声波呼吸与背景切换） */
  smooth: Easing.bezier(0.45, 0, 0.55, 1),
  /** 柔和淡出 */
  exit: Easing.bezier(0.4, 0, 0.85, 1),
} as const;

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 夹紧区间进度（默认使用 Apple 优雅缓动） */
export const progress = (
  frame: number,
  start: number,
  end: number,
  easing: (t: number) => number = EASE.apple,
): number => {
  if (end <= start) return frame >= start ? 1 : 0;
  return interpolate(frame, [start, end], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing,
  });
};

/** 柔和淡入与淡出包络（0 → 1 → 0） */
export const fadeEnvelope = (
  frame: number,
  inStart: number,
  inEnd: number,
  outStart: number,
  outEnd: number,
): number => {
  const enter = progress(frame, inStart, inEnd, EASE.apple);
  const leave = 1 - progress(frame, outStart, outEnd, EASE.smooth);
  return clamp01(enter * leave);
};

/** 文字极简上浮入场样式（无弹跳、克制微移） */
export const revealStyle = (
  frame: number,
  start: number,
  duration = 20,
  distanceY = 36,
): { opacity: number; transform: string } => {
  const p = progress(frame, start, start + duration, EASE.apple);
  return {
    opacity: p,
    transform: `translate3d(0, ${(1 - p) * distanceY}px, 0)`,
  };
};
