import { SHOT_BY_ID, beatF } from '../timeline';

/**
 * SFX 资源名类型（对应 public/audio/sfx/<name>）
 * 全部为真实物理声学建模 Foley/拟音，严守 S1 准则（无 8-bit / 游戏合成音色）。
 */
export type SfxAssetName =
  | 'paper-page-turn.mp3'
  | 'paper-slide.mp3'
  | 'switch-light.mp3'
  | 'marker-pen-line.mp3'
  | 'pen-write-paper.mp3'
  | 'camera-lens-shutter.mp3'
  | 'typewriter-hit-soft.mp3'
  | 'impact-deep-whoosh.mp3'
  | 'swoosh-slow.mp3'
  | 'air-woosh-quick.mp3'
  | 'shimmer-sparkle-sweep.mp3';

export interface SfxEvent {
  /** 唯一标识，便于调试与审计 */
  id: string;
  /** 补偿音源峰值滞后与 Remotion AAC priming 延迟后的 Sequence 起始帧（60fps） */
  from: number;
  /** 期望音频攻击峰落在画面上的目标帧（60fps 审计源） */
  targetFrame: number;
  /** Sequence 持续帧数（60fps，显式指定防止长样本拖音） */
  durationInFrames: number;
  /** public/audio/sfx/ 下的文件名 */
  src: SfxAssetName;
  /** 乘法音量增益（BGM 铺底 0.36，SFX 常规 0.22–0.48） */
  volume: number;
  /** 对应的镜头动作说明 */
  note: string;
}

/** BGM 文件名（位于 public/audio/，Mixkit Deep Urban 124.00 BPM 三段精密剪辑 = 48.0s @ 60fps） */
export const BGM_ASSET = 'audio/bgm-vox-ink-v3.mp3';

/**
 * Remotion 输出 AAC 编码 priming 延迟补偿（60fps 下固定补偿 3f ≈ 50ms）
 */
export const AUDIO_PRIMING_COMPENSATION_F = 3;

/**
 * 经 ffmpeg 解码后 5ms 滑动 RMS 包络实测得到的各 Mixkit SFX 攻击峰偏移（60fps 帧数）
 * 来源：promo-video/public/audio/audio-metrics.json
 */
export const SFX_PEAK_OFFSET_FRAMES: Record<SfxAssetName, number> = {
  'paper-page-turn.mp3': 8.54,
  'paper-slide.mp3': 21.38,
  'switch-light.mp3': 3.73,
  'marker-pen-line.mp3': 1.21,
  'pen-write-paper.mp3': 6.54,
  'camera-lens-shutter.mp3': 1.28,
  'typewriter-hit-soft.mp3': 8.43,
  'impact-deep-whoosh.mp3': 37.61,
  'swoosh-slow.mp3': 126.68,
  'air-woosh-quick.mp3': 13.44,
  'shimmer-sparkle-sweep.mp3': 54.64,
};

/**
 * 各 SFX 素材的 Sequence 截断帧数（60fps，显式控制防长样本越界拖音）
 */
export const SFX_DURATION_FRAMES: Record<SfxAssetName, number> = {
  'paper-page-turn.mp3': 30, // 0.4516s
  'paper-slide.mp3': 68, // 1.0943s
  'switch-light.mp3': 12, // 0.1667s
  'marker-pen-line.mp3': 77, // 1.2401s
  'pen-write-paper.mp3': 91, // 1.4673s
  'camera-lens-shutter.mp3': 88, // 1.4188s
  'typewriter-hit-soft.mp3': 35, // 0.5340s
  'impact-deep-whoosh.mp3': 190, // 截取前 3.16s 主冲击+自然尾韵
  'swoosh-slow.mp3': 180, // 截取至峰值后自然消散
  'air-woosh-quick.mp3': 93, // 1.5108s
  'shimmer-sparkle-sweep.mp3': 168, // 2.8s 柔和余韵收尾
};

/**
 * 计算补偿后的 Sequence `from` 帧数（60fps）：
 * `from = max(0, round(targetFrame - peakOffsetFrames - AAC_PRIMING_COMPENSATION))`
 */
export const calcAlignedFrom = (targetFrame: number, src: SfxAssetName): number =>
  Math.max(0, Math.round(targetFrame - SFX_PEAK_OFFSET_FRAMES[src] - AUDIO_PRIMING_COMPENSATION_F));

const sfx = (
  id: string,
  targetFrame: number,
  src: SfxAssetName,
  volume: number,
  note: string,
  durationInFrames: number = SFX_DURATION_FRAMES[src],
): SfxEvent => ({
  id,
  from: calcAlignedFrom(targetFrame, src),
  targetFrame,
  durationInFrames,
  src,
  volume,
  note,
});

/**
 * 全片声画对齐 SFX 声明式钉帧表（60fps, 0–2880f, 100.00 BPM）
 * 严格对齐 src/timeline.ts 中 8 镜时间与 3 处重拍 Slam。
 */
export const SFX_EVENTS: readonly SfxEvent[] = [
  // --- S1: Act 1 极简纸墨序幕 (B0–B10 / f0–360) ---
  sfx(
    's1-paper-settle',
    SHOT_BY_ID.S1_OpeningManifesto.from + beatF(0.5),
    'paper-slide.mp3',
    0.58,
    'S1 序幕：Editorial 暖纸质感微展，衬托主标浮现',
  ),
  sfx(
    's1-pen-manifesto',
    SHOT_BY_ID.S1_OpeningManifesto.from + beatF(4.5),
    'pen-write-paper.mp3',
    0.55,
    'S1 序幕：「把四六级备考，还给纸墨与声音。」落墨轻响',
  ),
  sfx(
    's1-to-s2-cut',
    SHOT_BY_ID.S2_LibrarySpotlight.from - beatF(0.5),
    'air-woosh-quick.mp3',
    0.56,
    'S1→S2 转场：轻快空气掠过切入 86 套真题库',
  ),

  // --- S2: Act 2 86 套真题库聚光推进 (B10–B18 / f360–648) ---
  sfx(
    's2-library-turn',
    SHOT_BY_ID.S2_LibrarySpotlight.from,
    'paper-page-turn.mp3',
    0.66,
    'S2 题库：Editorial 暖纸真题列表翻页展开',
  ),
  sfx(
    's2-spotlight-push',
    SHOT_BY_ID.S2_LibrarySpotlight.from + beatF(4),
    'air-woosh-quick.mp3',
    0.56,
    'S2 题库：镜头缓慢聚光推近 2026.06 真题卡',
  ),
  sfx(
    's2-card-select',
    SHOT_BY_ID.S2_LibrarySpotlight.to - beatF(1),
    'paper-slide.mp3',
    0.58,
    'S2 题库：真题卷抽动准备进入精听',
  ),

  // --- S3: Act 2 灵魂高光「进卷关灯」Studio 精听 (B18–B29 / f648–1044) ---
  sfx(
    's3-lamp-switch',
    SHOT_BY_ID.S3_LightsOffStudio.from,
    'switch-light.mp3',
    0.7,
    'S3 关灯：实体台灯开关咔哒声，触发暖纸切深海暗场',
  ),
  sfx(
    's3-slam-lights-off',
    SHOT_BY_ID.S3_LightsOffStudio.impactFrame ?? SHOT_BY_ID.S3_LightsOffStudio.from,
    'impact-deep-whoosh.mp3',
    0.64,
    'S3 Slam #1：进卷关灯 Sub-bass Drop，Studio 精听播放器稳落',
  ),
  sfx(
    's3-ab-focus-tap',
    SHOT_BY_ID.S3_LightsOffStudio.from + beatF(5),
    'typewriter-hit-soft.mp3',
    0.62,
    'S3 精听：A-B 复读与差异焦点词轻触标定',
  ),
  sfx(
    's3-to-s4-cut',
    SHOT_BY_ID.S4_SectionDrill.from - beatF(0.5),
    'air-woosh-quick.mp3',
    0.58,
    'S3→S4 转场：运镜切入 Section A/B/C 专项工作台',
  ),

  // --- S4: Act 2 Section A/B/C 听力专项精听 (B29–B37 / f1044–1332) ---
  sfx(
    's4-section-push',
    SHOT_BY_ID.S4_SectionDrill.from,
    'air-woosh-quick.mp3',
    0.56,
    'S4 专项：Section A/B/C 听力专项工作台推进',
  ),
  sfx(
    's4-signal-mark',
    SHOT_BY_ID.S4_SectionDrill.from + beatF(4),
    'marker-pen-line.mp3',
    0.64,
    'S4 专项：话轮信号词与速记板重点划过',
  ),
  sfx(
    's4-to-s5-turn',
    SHOT_BY_ID.S5_ReadingAndLexicon.from - beatF(0.5),
    'paper-page-turn.mp3',
    0.68,
    'S4→S5 转场：Studio 暗场翻页切回 Editorial 暖纸阅读',
  ),

  // --- S5: Act 3 147 套阅读双栏 & 6.45 万离线词典 (B37–B53 / f1332–1908) ---
  sfx(
    's5-reading-slide',
    SHOT_BY_ID.S5_ReadingAndLexicon.from,
    'paper-slide.mp3',
    0.6,
    'S5 阅读：147 套阅读双栏暖纸排版铺开',
  ),
  sfx(
    's5-highlight-4color',
    SHOT_BY_ID.S5_ReadingAndLexicon.from + beatF(3),
    'marker-pen-line.mp3',
    0.66,
    'S5 阅读：4 色文本高亮批注划过',
  ),
  sfx(
    's5-dict-lookup',
    SHOT_BY_ID.S5_ReadingAndLexicon.from + beatF(7),
    'typewriter-hit-soft.mp3',
    0.62,
    'S5 词典：离线划词查词浮卡轻点弹出',
  ),
  sfx(
    's5-wordbook-turn',
    SHOT_BY_ID.S5_ReadingAndLexicon.from + beatF(11),
    'paper-page-turn.mp3',
    0.66,
    'S5 词书：翻至 6.45 万离线词典 / 8,170 考纲词视图',
  ),
  sfx(
    's5-to-s6-cut',
    SHOT_BY_ID.S6_WritingAndMock710.from - beatF(0.5),
    'air-woosh-quick.mp3',
    0.58,
    'S5→S6 转场：切入 152 套写译精练',
  ),

  // --- S6: Act 4 152 套写译 AI 诊断 → Studio 710 全真模考 (B53–B67 / f1908–2412) ---
  sfx(
    's6-writing-pen',
    SHOT_BY_ID.S6_WritingAndMock710.from,
    'pen-write-paper.mp3',
    0.64,
    'S6 写译：152 套写译手写纸面落笔',
  ),
  sfx(
    's6-ocr-shutter',
    SHOT_BY_ID.S6_WritingAndMock710.from + beatF(3),
    'camera-lens-shutter.mp3',
    0.74,
    'S6 扫码：手机局域网扫码传图相机快门定格',
  ),
  sfx(
    's6-slam-mock710',
    SHOT_BY_ID.S6_WritingAndMock710.impactFrame ?? SHOT_BY_ID.S6_WritingAndMock710.from + beatF(6),
    'impact-deep-whoosh.mp3',
    0.64,
    'S6 Slam #2：切入 Studio 710 分全真模考与四维雷达',
  ),
  sfx(
    's6-radar-shimmer',
    SHOT_BY_ID.S6_WritingAndMock710.from + beatF(10),
    'shimmer-sparkle-sweep.mp3',
    0.58,
    'S6 雷达：710 数字滚动落定与四维能力雷达扫光',
  ),

  // --- S7: Act 5 Ctrl+K / Alt+P / 白噪音混音器 3 拍工艺快切 (B67–B72 / f2412–2592) ---
  sfx(
    's7-craft-cmdk',
    SHOT_BY_ID.S7_CraftDetails.from,
    'air-woosh-quick.mp3',
    0.6,
    'S7 工艺 1/3：Ctrl+K 全科瞬搜快切',
  ),
  sfx(
    's7-craft-brush',
    SHOT_BY_ID.S7_CraftDetails.from + beatF(1.5),
    'marker-pen-line.mp3',
    0.64,
    'S7 工艺 2/3：Alt+P 圈点画笔快切',
  ),
  sfx(
    's7-craft-mixer',
    SHOT_BY_ID.S7_CraftDetails.from + beatF(3),
    'switch-light.mp3',
    0.68,
    'S7 工艺 3/3：环境白噪音混音器拨动切换',
  ),

  // --- S8: Act 5 Keynote 品牌定格 · 末尾 ≥2.5s 纯净静止呼吸 (B72–B80 / f2592–2880) ---
  sfx(
    's8-slam-finale',
    SHOT_BY_ID.S8_KeynoteFinale.impactFrame ?? SHOT_BY_ID.S8_KeynoteFinale.from,
    'impact-deep-whoosh.mp3',
    0.62,
    'S8 Slam #3：Keynote 品牌定格落点（声墨四六级 · Vox & Ink v0.4.2）',
  ),
  sfx(
    's8-finale-shimmer',
    SHOT_BY_ID.S8_KeynoteFinale.from + beatF(0.5),
    'shimmer-sparkle-sweep.mp3',
    0.58,
    'S8 余韵：品牌细线与图标微光扫过，随后进入 ≥2.5s 纯净静止呼吸',
  ),
];
