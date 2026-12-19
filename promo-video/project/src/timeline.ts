import type { SubtitleCue } from './lib/SubtitleOverlay';
import type { SurfaceTone } from './theme';

export const WIDTH = 3840;
export const HEIGHT = 2160;
export const FPS = 24;
export const DURATION_SECONDS = 60;
export const TOTAL_FRAMES = FPS * DURATION_SECONDS; // 1440 frames @ 24fps

/** 秒换算为精确 24fps 帧号 */
export const secToFrame = (sec: number): number => Math.round(sec * FPS);

/**
 * 音轨输出偏移补偿（aesthetic-rules S5）：
 * 实测管线：Remotion 4.0.484 + H.264/AAC 48kHz Stereo MP4 @ 24fps
 * 交叉相关实测（switch-light.mp3 NCC=0.9997, paper-page-turn.mp3 NCC=0.9993）：
 * 固定滞后 2032 samples = 42.33 ms = 1.016 frames @ 24fps（AAC encoder priming），补偿 1 帧后残差 < 0.7ms。
 */
export const AUDIO_OUTPUT_OFFSET_FRAMES = 1;

/** 音频混音推荐增益（严格对齐 audio_manifest.json mix_preview_check，合轨峰值 -0.85 dBFS 零削波） */
export const AUDIO_MIX = {
  bgmVolume: 0.72,
  voVolume: 1.0,
} as const;

export type ActId =
  | 'Act1_Opening'
  | 'Act2_StudioAudio'
  | 'Act3_EditorialPaper'
  | 'Act4_WorkflowSuite'
  | 'Act5_FinaleFusion';

export interface ShotDef {
  id: ActId;
  shortId: 'Act1' | 'Act2' | 'Act3' | 'Act4' | 'Act5';
  label: string;
  from: number;
  to: number;
  duration: number;
  tone: SurfaceTone;
  /** 静帧自检关键帧（每幕 3 帧，共 15 帧，绝对帧号） */
  qaFrames: readonly [number, number, number];
}

/**
 * 全片 5 大幕唯一时间轴事实源（0–1440f，精确 60.000s @ 24fps）
 */
export const SHOTS: readonly ShotDef[] = [
  {
    id: 'Act1_Opening',
    shortId: 'Act1',
    label: 'Act 1 · 暖纸光影序幕与首页初见',
    from: 0,
    to: 192,
    duration: 192, // 8.0s
    tone: 'editorial',
    qaFrames: [48, 96, 156],
  },
  {
    id: 'Act2_StudioAudio',
    shortId: 'Act2',
    label: 'Act 2 · 进卷关灯与 Studio 精听暗场',
    from: 192,
    to: 480,
    duration: 288, // 12.0s
    tone: 'studio',
    qaFrames: [242, 344, 444],
  },
  {
    id: 'Act3_EditorialPaper',
    shortId: 'Act3',
    label: 'Act 3 · 纸墨世界、双栏阅读与批注',
    from: 480,
    to: 768,
    duration: 288, // 12.0s
    tone: 'editorial',
    qaFrames: [512, 628, 704],
  },
  {
    id: 'Act4_WorkflowSuite',
    shortId: 'Act4',
    label: 'Act 4 · 写译、词书、710 模考与诊断计划',
    from: 768,
    to: 1104,
    duration: 336, // 14.0s
    tone: 'editorial',
    qaFrames: [824, 886, 942], // 4A/4B/4C，另在自检脚本追加 4D(f1040)
  },
  {
    id: 'Act5_FinaleFusion',
    shortId: 'Act5',
    label: 'Act 5 · 声墨归一、品牌定格与静默呼吸',
    from: 1104,
    to: 1440,
    duration: 336, // 14.0s
    tone: 'editorial',
    qaFrames: [1162, 1236, 1344],
  },
] as const;

export const SHOT_BY_ID: Record<ActId, ShotDef> = SHOTS.reduce(
  (acc, s) => {
    acc[s.id] = s;
    return acc;
  },
  {} as Record<ActId, ShotDef>,
);

/**
 * 16 条精确分句中文字幕（100% 源自 promo-video/assets/audio/audio_manifest.json 实测 24fps 时间戳）
 */
export const SUBTITLES: readonly SubtitleCue[] = [
  // Act 1 · seg1 (1.050s–5.793s | f25–f139)
  { id: 'seg1_c1', from: 25, to: 81, text: '备考四六级，不必充满噪音。', tone: 'editorial' },
  { id: 'seg1_c2', from: 85, to: 139, text: '把专注，还给纸墨与声音。', tone: 'editorial' },

  // Act 2 · seg2 (9.200s–18.547s | f221–f445)
  { id: 'seg2_c1', from: 221, to: 282, text: '进入精听暗场，光线自然沉静。', tone: 'studio' },
  { id: 'seg2_c2', from: 294, to: 390, text: '八十六套历年真题，声波与双语原文逐句联动', tone: 'studio' },
  { id: 'seg2_c3', from: 392, to: 445, text: '支持单句循环与跟读对比。', tone: 'studio' },

  // Act 3 · seg3 (21.000s–30.229s | f504–f725)
  { id: 'seg3_c1', from: 504, to: 534, text: '回到纸墨之间。', tone: 'editorial' },
  { id: 'seg3_c2', from: 546, to: 604, text: '一百四十七套真题双栏精读', tone: 'editorial' },
  { id: 'seg3_c3', from: 606, to: 662, text: '六万四千词条离线瞬查', tone: 'editorial' },
  { id: 'seg3_c4', from: 667, to: 725, text: '四色批注沉淀每一次思考。', tone: 'editorial' },

  // Act 4 · seg4 (32.800s–44.727s | f787–f1073)
  { id: 'seg4_c1', from: 787, to: 853, text: '从一百五十八套写译与手写批改', tone: 'editorial' },
  { id: 'seg4_c2', from: 855, to: 908, text: '到八千余条考纲词书记忆', tone: 'editorial' },
  { id: 'seg4_c3', from: 913, to: 962, text: '从七百一十分全真模考', tone: 'studio' },
  { id: 'seg4_c4', from: 963, to: 1020, text: '到四维能力诊断与考期计划', tone: 'editorial' },
  { id: 'seg4_c5', from: 1022, to: 1073, text: '构成完整的四六级学习闭环。', tone: 'editorial' },

  // Act 5 · seg5 (47.200s–52.745s | f1133–f1266)
  { id: 'seg5_c1', from: 1133, to: 1184, text: '听清每一句，写好每一笔。', tone: 'studio' },
  { id: 'seg5_c2', from: 1196, to: 1266, text: '声墨四六级，更安静的学习方式。', tone: 'editorial' },
];

export interface SfxCue {
  id: string;
  /** 期望听觉峰值落点的绝对帧号（24fps） */
  targetFrame: number;
  /** 音源自身攻击峰滞后帧数（24fps，严格取自 audio_manifest.json 实测值） */
  attackOffsetFrames: number;
  /** 音频持续截断帧数（避免拖尾跨越动作边界，严格遵守 S4） */
  durationFrames: number;
  src: string;
  volume: number;
  note: string;
}

/**
 * 声明式真实物理拟音表（S2 逐拍钉帧、S4 严格等长截断、S5 统一偏移扣除）
 * 所有 attackOffsetFrames 均取自 promo-video/assets/audio/audio_manifest.json 实测数据。
 */
export const SFX_CUES: readonly SfxCue[] = [
  {
    id: 'sfx-paper-open',
    targetFrame: 116,
    attackOffsetFrames: 9, // paper-slide.mp3 实测 8.61f
    durationFrames: 26,
    src: 'audio/sfx/paper-slide.mp3',
    volume: 0.28,
    note: 'Act 1B 暖纸首页画框柔滑推入',
  },
  {
    id: 'sfx-lights-off',
    targetFrame: 193,
    attackOffsetFrames: 2, // switch-light.mp3 实测 1.57f
    durationFrames: 8,
    src: 'audio/sfx/switch-light.mp3',
    volume: 0.36,
    note: 'Act 2A 进卷关灯真实物理开关声',
  },
  {
    id: 'sfx-amber-wave',
    targetFrame: 214,
    attackOffsetFrames: 17, // amber-wave-pulse.mp3 实测 17.38f
    durationFrames: 62,
    src: 'audio/sfx/amber-wave-pulse.mp3',
    volume: 0.34,
    note: 'Act 2A 琥珀流金声波呼吸脉冲纹理',
  },
  {
    id: 'sfx-studio-glide',
    targetFrame: 416,
    attackOffsetFrames: 5, // air-woosh-quick.mp3 实测 5.44f
    durationFrames: 34,
    src: 'audio/sfx/air-woosh-quick.mp3',
    volume: 0.2,
    note: 'Act 2C 平滑水平移镜切至 Section A/B/C 专项工作台',
  },
  {
    id: 'sfx-paper-return',
    targetFrame: 482,
    attackOffsetFrames: 3, // paper-page-turn.mp3 实测 3.47f
    durationFrames: 14,
    src: 'audio/sfx/paper-page-turn.mp3',
    volume: 0.36,
    note: 'Act 3A 纸页轻翻回暖进入 Editorial 世界',
  },
  {
    id: 'sfx-dict-focus',
    targetFrame: 604,
    attackOffsetFrames: 5, // air-woosh-quick.mp3 实测 5.44f
    durationFrames: 30,
    src: 'audio/sfx/air-woosh-quick.mp3',
    volume: 0.2,
    note: 'Act 3B 离线划词查词卡片精准推进',
  },
  {
    id: 'sfx-marker-highlight',
    targetFrame: 672,
    attackOffsetFrames: 2, // marker-pen-line.mp3 实测 1.59f
    durationFrames: 30,
    src: 'audio/sfx/marker-pen-line.mp3',
    volume: 0.28,
    note: 'Act 3C 四色荧光批注轻划落笔',
  },
  {
    id: 'sfx-writing-pen',
    targetFrame: 794,
    attackOffsetFrames: 3, // pen-write-paper.mp3 实测 2.68f
    durationFrames: 35,
    src: 'audio/sfx/pen-write-paper.mp3',
    volume: 0.26,
    note: 'Act 4A 写译工作台纸面书写拟音',
  },
  {
    id: 'sfx-ocr-shutter',
    targetFrame: 816,
    attackOffsetFrames: 1, // camera-lens-shutter.mp3 实测 0.57f
    durationFrames: 32,
    src: 'audio/sfx/camera-lens-shutter.mp3',
    volume: 0.28,
    note: 'Act 4A 手机扫码拍手写答题纸快门瞬态',
  },
  {
    id: 'sfx-vocab-slide',
    targetFrame: 856,
    attackOffsetFrames: 9, // paper-slide.mp3 实测 8.61f
    durationFrames: 26,
    src: 'audio/sfx/paper-slide.mp3',
    volume: 0.24,
    note: 'Act 4B 平滑横移进入 8,170 考纲词书',
  },
  {
    id: 'sfx-mock-lights-off',
    targetFrame: 912,
    attackOffsetFrames: 2, // switch-light.mp3 实测 1.57f
    durationFrames: 8,
    src: 'audio/sfx/switch-light.mp3',
    volume: 0.3,
    note: 'Act 4C 切入 710 分全真模考暗场',
  },
  {
    id: 'sfx-radar-reveal',
    targetFrame: 966,
    attackOffsetFrames: 5, // air-woosh-quick.mp3 实测 5.44f
    durationFrames: 32,
    src: 'audio/sfx/air-woosh-quick.mp3',
    volume: 0.2,
    note: 'Act 4D 四维诊断与今日计划双画布展开',
  },
  {
    id: 'sfx-logo-fusion',
    targetFrame: 1188,
    attackOffsetFrames: 22, // shimmer-sparkle-sweep.mp3 实测 21.92f
    durationFrames: 72,
    src: 'audio/sfx/shimmer-sparkle-sweep.mp3',
    volume: 0.22,
    note: 'Act 5 声波与墨迹形变凝结成官方方章并盛放暖纸白',
  },
];

/** S5 统一偏移公式：from = 目标峰值帧 - 音源峰值滞后 - 输出音轨偏移（钳制 ≥ 0） */
export const computeSfxFrom = (cue: SfxCue): number =>
  Math.max(0, Math.round(cue.targetFrame - cue.attackOffsetFrames - AUDIO_OUTPUT_OFFSET_FRAMES));
