import { useCurrentFrame, useVideoConfig } from 'remotion';
import type { FlashTint } from './lib/FlashCut';
import type { ThemeMode } from './theme';

export const FPS = 60;
export const BASE_FPS = 30;
export const FPS_SCALE = FPS / BASE_FPS; // 2
export const WIDTH = 1920;
export const HEIGHT = 1080;
export const BPM = 100;
export const FRAMES_PER_BEAT = 36; // 100.00 BPM @ 60fps = 0.6s/beat = 36 frames/beat
export const TOTAL_BEATS = 80; // 20 bars × 4 beats
export const TOTAL_FRAMES = 2880; // 48.0s = 80 beats

/** 将拍号（beat）换算为绝对帧数（@ 60fps） */
export const beatF = (beat: number): number => Math.round(beat * FRAMES_PER_BEAT);

/** 将 30fps 基准帧数换算为当前工程帧率（60fps）帧数 */
export const f30 = (framesAt30: number): number => Math.round(framesAt30 * FPS_SCALE);

/**
 * 连续浮点 30fps 逻辑帧 Hook：
 * 在 60fps 合成下每帧步进 0.5，实现真 60fps 丝滑插值同时保持 30fps 常量节奏直觉。
 */
export const useFrame30 = (): number => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (frame * BASE_FPS) / fps;
};

export type ShotId =
  | 'S1_OpeningManifesto'
  | 'S2_LibrarySpotlight'
  | 'S3_LightsOffStudio'
  | 'S4_SectionDrill'
  | 'S5_ReadingAndLexicon'
  | 'S6_WritingAndMock710'
  | 'S7_CraftDetails'
  | 'S8_KeynoteFinale';

export interface ShotSpec {
  id: ShotId;
  shortId: 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8';
  act: 1 | 2 | 3 | 4 | 5;
  title: string;
  from: number;
  to: number;
  duration: number;
  startBeat: number;
  endBeat: number;
  theme: ThemeMode;
  owner: 'scenes-act12' | 'scenes-act35';
  qaFrames: readonly [number, number];
  impactFrame?: number;
  impactLabel?: string;
}

/**
 * 全片 5 幕 8 镜唯一时间轴事实源（0–2880f，48.0s @ 60fps，100.00 BPM 严格卡拍）
 * 严格对齐 promo-video/docs/design-spec.md 与 @audio-designer BGM 能量段
 */
export const SHOTS: readonly ShotSpec[] = [
  {
    id: 'S1_OpeningManifesto',
    shortId: 'S1',
    act: 1,
    title: 'Act 1 极简纸墨序幕 · 把四六级备考还给纸墨与声音',
    from: beatF(0),
    to: beatF(10),
    duration: beatF(10) - beatF(0), // 360f (6.0s)
    startBeat: 0,
    endBeat: 10,
    theme: 'editorial',
    owner: 'scenes-act12',
    qaFrames: [f30(35), f30(140)],
  },
  {
    id: 'S2_LibrarySpotlight',
    shortId: 'S2',
    act: 2,
    title: 'Act 2 86 套真题库 · Editorial 聚光推进',
    from: beatF(10),
    to: beatF(18),
    duration: beatF(18) - beatF(10), // 288f (4.8s)
    startBeat: 10,
    endBeat: 18,
    theme: 'editorial',
    owner: 'scenes-act12',
    qaFrames: [f30(45), f30(115)],
  },
  {
    id: 'S3_LightsOffStudio',
    shortId: 'S3',
    act: 2,
    title: 'Act 2 灵魂高光「进卷关灯」· Studio 精听播放器',
    from: beatF(18),
    to: beatF(29),
    duration: beatF(29) - beatF(18), // 396f (6.6s)
    startBeat: 18,
    endBeat: 29,
    theme: 'studio',
    owner: 'scenes-act12',
    qaFrames: [f30(25), f30(140)],
    impactFrame: beatF(18),
    impactLabel: 'Slam #1：进卷关灯 Sub-bass Drop (B18/f648)',
  },
  {
    id: 'S4_SectionDrill',
    shortId: 'S4',
    act: 2,
    title: 'Act 2 Section A/B/C 听力专项精听工作台',
    from: beatF(29),
    to: beatF(37),
    duration: beatF(37) - beatF(29), // 288f (4.8s)
    startBeat: 29,
    endBeat: 37,
    theme: 'studio',
    owner: 'scenes-act12',
    qaFrames: [f30(45), f30(115)],
  },
  {
    id: 'S5_ReadingAndLexicon',
    shortId: 'S5',
    act: 3,
    title: 'Act 3 147 套阅读双栏 4 色批注 & 6.45 万离线词典',
    from: beatF(37),
    to: beatF(53),
    duration: beatF(53) - beatF(37), // 576f (9.6s)
    startBeat: 37,
    endBeat: 53,
    theme: 'editorial',
    owner: 'scenes-act35',
    qaFrames: [f30(70), f30(220)],
  },
  {
    id: 'S6_WritingAndMock710',
    shortId: 'S6',
    act: 4,
    title: 'Act 4 152 套写译 AI 诊断 → Studio 710 分全真模考与雷达',
    from: beatF(53),
    to: beatF(67),
    duration: beatF(67) - beatF(53), // 504f (8.4s)
    startBeat: 53,
    endBeat: 67,
    theme: 'studio',
    owner: 'scenes-act35',
    qaFrames: [f30(60), f30(195)],
    impactFrame: beatF(59),
    impactLabel: 'Slam #2：切入 Studio 710 全真模考 (B59/f2124)',
  },
  {
    id: 'S7_CraftDetails',
    shortId: 'S7',
    act: 5,
    title: 'Act 5 Ctrl+K / Alt+P / 白噪音混音器 · 3 拍工艺快切',
    from: beatF(67),
    to: beatF(72),
    duration: beatF(72) - beatF(67), // 180f (3.0s)
    startBeat: 67,
    endBeat: 72,
    theme: 'darkInk',
    owner: 'scenes-act35',
    qaFrames: [f30(25), f30(70)],
  },
  {
    id: 'S8_KeynoteFinale',
    shortId: 'S8',
    act: 5,
    title: 'Act 5 Keynote 品牌定格 · 末尾 ≥2.5s 纯净静止呼吸',
    from: beatF(72),
    to: beatF(80),
    duration: beatF(80) - beatF(72), // 288f (4.8s)
    startBeat: 72,
    endBeat: 80,
    theme: 'editorial',
    owner: 'scenes-act35',
    qaFrames: [f30(45), f30(125)],
    impactFrame: beatF(72),
    impactLabel: 'Slam #3：Keynote 品牌定格落点 (B72/f2592)',
  },
] as const;

export const SHOT_BY_ID: Record<ShotId, ShotSpec> = SHOTS.reduce(
  (acc, shot) => {
    acc[shot.id] = shot;
    return acc;
  },
  {} as Record<ShotId, ShotSpec>,
);

export const getShotById = (id: ShotId): ShotSpec => SHOT_BY_ID[id];

export const getShotAtFrame = (frame: number): ShotSpec => {
  const found = SHOTS.find((s) => frame >= s.from && frame < s.to);
  return found ?? SHOTS[SHOTS.length - 1];
};

export const toLocalFrame = (id: ShotId, absFrame: number): number =>
  absFrame - SHOT_BY_ID[id].from;

export interface FlashCutSpec {
  from: number;
  duration: number;
  tint: FlashTint;
}

/**
 * 关键转场瞬态光晕（仅在必要场切换前置 cut - f30(5)；S3 进卷关灯原生暗场切入不叠加）
 */
export const FLASH_CUTS: readonly FlashCutSpec[] = [
  { from: beatF(10) - f30(5), duration: f30(10), tint: 'warm' },
  { from: beatF(37) - f30(5), duration: f30(10), tint: 'warm' },
  { from: beatF(53) - f30(5), duration: f30(10), tint: 'warm' },
  { from: beatF(67) - f30(5), duration: f30(10), tint: 'cobalt' },
  { from: beatF(72) - f30(5), duration: f30(12), tint: 'warm' },
];
