import { SubtitleOverlay } from './lib/SubtitleOverlay';
import { ACT1_DEFAULTS, Act1Opening } from './scenes/Act1Opening';
import { ACT2_DEFAULTS, Act2StudioAudio } from './scenes/Act2StudioAudio';
import { ACT3_DEFAULTS, Act3EditorialPaper } from './scenes/Act3EditorialPaper';
import { ACT4_DEFAULTS, Act4WorkflowSuite } from './scenes/Act4WorkflowSuite';
import { ACT5_DEFAULTS, Act5FinaleFusion } from './scenes/Act5FinaleFusion';
import { EDITORIAL } from './theme';
import {
  AUDIO_MIX,
  FPS,
  HEIGHT,
  SFX_CUES,
  SHOT_BY_ID,
  SUBTITLES,
  TOTAL_FRAMES,
  WIDTH,
  computeSfxFrom,
} from './timeline';
import { VoxInkPromo4K } from './VoxInkPromo4K';

/**
 * 兼容 video-shotcraft 动效工作台（workbench/）的同源工程清单：
 * 所有时间轴、镜头默认值、旁白字幕与 SFX 全部直接从 timeline.ts 与各场景导出，绝不维护两份数据。
 */
export const WORKBENCH = {
  name: 'Vox & Ink v0.5.0 · 60s 4K Minimal Promo',
  fps: FPS,
  width: WIDTH,
  height: HEIGHT,
  total: TOTAL_FRAMES,
  background: EDITORIAL.canvas,
  shots: [
    {
      id: SHOT_BY_ID.Act1_Opening.id,
      label: SHOT_BY_ID.Act1_Opening.label,
      from: SHOT_BY_ID.Act1_Opening.from,
      duration: SHOT_BY_ID.Act1_Opening.duration,
      component: Act1Opening,
      props: { ...ACT1_DEFAULTS },
      durationProp: 'duration',
      schema: [
        { type: 'text', key: 'eyebrow', label: '眉标', default: ACT1_DEFAULTS.eyebrow },
        { type: 'text', key: 'heroEnglish', label: '英文主标', default: ACT1_DEFAULTS.heroEnglish },
        { type: 'text', key: 'heroChinese', label: '中文副标', default: ACT1_DEFAULTS.heroChinese },
        { type: 'text', key: 'libraryLabelRight', label: '首页说明', default: ACT1_DEFAULTS.libraryLabelRight },
      ],
    },
    {
      id: SHOT_BY_ID.Act2_StudioAudio.id,
      label: SHOT_BY_ID.Act2_StudioAudio.label,
      from: SHOT_BY_ID.Act2_StudioAudio.from,
      duration: SHOT_BY_ID.Act2_StudioAudio.duration,
      component: Act2StudioAudio,
      props: { ...ACT2_DEFAULTS },
      durationProp: 'duration',
      schema: [
        { type: 'text', key: 'introTitleLine1', label: '暗场开场标1', default: ACT2_DEFAULTS.introTitleLine1 },
        { type: 'text', key: 'introTitleLine2', label: '暗场开场标2', default: ACT2_DEFAULTS.introTitleLine2 },
        { type: 'text', key: 'playerTitleLine1', label: '播放器标题1', default: ACT2_DEFAULTS.playerTitleLine1 },
        { type: 'text', key: 'playerTitleLine2', label: '播放器标题2', default: ACT2_DEFAULTS.playerTitleLine2 },
        { type: 'text', key: 'drillTitle', label: '专项标语', default: ACT2_DEFAULTS.drillTitle },
      ],
    },
    {
      id: SHOT_BY_ID.Act3_EditorialPaper.id,
      label: SHOT_BY_ID.Act3_EditorialPaper.label,
      from: SHOT_BY_ID.Act3_EditorialPaper.from,
      duration: SHOT_BY_ID.Act3_EditorialPaper.duration,
      component: Act3EditorialPaper,
      props: { ...ACT3_DEFAULTS },
      durationProp: 'duration',
      schema: [
        { type: 'text', key: 'introTitle', label: '纸墨转场标', default: ACT3_DEFAULTS.introTitle },
        { type: 'text', key: 'metric1Num', label: '阅读套数', default: ACT3_DEFAULTS.metric1Num },
        { type: 'text', key: 'metric2Num', label: '词典规模', default: ACT3_DEFAULTS.metric2Num },
        { type: 'text', key: 'annotTitle', label: '批注标语', default: ACT3_DEFAULTS.annotTitle },
      ],
    },
    {
      id: SHOT_BY_ID.Act4_WorkflowSuite.id,
      label: SHOT_BY_ID.Act4_WorkflowSuite.label,
      from: SHOT_BY_ID.Act4_WorkflowSuite.from,
      duration: SHOT_BY_ID.Act4_WorkflowSuite.duration,
      component: Act4WorkflowSuite,
      props: { ...ACT4_DEFAULTS },
      durationProp: 'duration',
      schema: [
        { type: 'text', key: 'wtTitleLine1', label: '写译标1', default: ACT4_DEFAULTS.wtTitleLine1 },
        { type: 'text', key: 'vocabTitle', label: '词书标语', default: ACT4_DEFAULTS.vocabTitle },
        { type: 'text', key: 'mockTitle', label: '模考标语', default: ACT4_DEFAULTS.mockTitle },
        { type: 'text', key: 'planTitle', label: '诊断计划标语', default: ACT4_DEFAULTS.planTitle },
      ],
    },
    {
      id: SHOT_BY_ID.Act5_FinaleFusion.id,
      label: SHOT_BY_ID.Act5_FinaleFusion.label,
      from: SHOT_BY_ID.Act5_FinaleFusion.from,
      duration: SHOT_BY_ID.Act5_FinaleFusion.duration,
      component: Act5FinaleFusion,
      props: { ...ACT5_DEFAULTS },
      durationProp: 'duration',
      schema: [
        { type: 'text', key: 'poeticLine', label: '融合诗句', default: ACT5_DEFAULTS.poeticLine },
        { type: 'text', key: 'brandEn', label: '英文品牌名', default: ACT5_DEFAULTS.brandEn },
        { type: 'text', key: 'brandCn', label: '中文品牌名', default: ACT5_DEFAULTS.brandCn },
        { type: 'text', key: 'tagline', label: '英文 Slogan', default: ACT5_DEFAULTS.tagline },
        { type: 'text', key: 'repoUrl', label: 'GitHub 地址', default: ACT5_DEFAULTS.repoUrl },
      ],
    },
  ],
  transitions: [],
  captions: [
    {
      id: 'subtitles-main',
      label: '极简中文旁白字幕',
      from: 0,
      duration: TOTAL_FRAMES,
      component: SubtitleOverlay,
      props: { cues: SUBTITLES },
    },
  ],
  overlays: [],
  sfx: SFX_CUES.map((cue) => ({
    from: computeSfxFrom(cue),
    duration: cue.durationFrames,
    src: cue.src,
    volume: cue.volume,
  })),
  bgm: [
    {
      from: 0,
      duration: TOTAL_FRAMES,
      src: 'audio/bgm_minimal_piano.mp3',
      volume: AUDIO_MIX.bgmVolume,
    },
    {
      from: 0,
      duration: TOTAL_FRAMES,
      src: 'audio/vo_full.mp3',
      volume: AUDIO_MIX.voVolume,
    },
  ],
  order: ['transitions', 'captions', 'overlays'],
  original: VoxInkPromo4K,
};
