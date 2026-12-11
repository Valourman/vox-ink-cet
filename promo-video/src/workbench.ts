import type React from 'react';
import { BGM_ASSET, SFX_DURATION_FRAMES, SFX_EVENTS, calcAlignedFrom } from './audio/sfxTimeline';
import { FlashCut } from './lib/FlashCut';
import { S1_OpeningManifesto } from './scenes/S1_OpeningManifesto';
import { S2_LibrarySpotlight } from './scenes/S2_LibrarySpotlight';
import { S3_LightsOffStudio } from './scenes/S3_LightsOffStudio';
import { S4_SectionDrill } from './scenes/S4_SectionDrill';
import { S5_ReadingAndLexicon } from './scenes/S5_ReadingAndLexicon';
import { S6_WritingAndMock710 } from './scenes/S6_WritingAndMock710';
import { S7_CraftDetails } from './scenes/S7_CraftDetails';
import { S8_KeynoteFinale } from './scenes/S8_KeynoteFinale';
import { EDITORIAL } from './theme';
import {
  FLASH_CUTS,
  FPS,
  HEIGHT,
  SHOTS,
  TOTAL_FRAMES,
  WIDTH,
  type ShotId,
} from './timeline';
import { VoxInkPromo } from './VoxInkPromo';

const SCENE_COMPONENTS: Record<ShotId, React.FC<{ duration?: number }>> = {
  S1_OpeningManifesto,
  S2_LibrarySpotlight,
  S3_LightsOffStudio,
  S4_SectionDrill,
  S5_ReadingAndLexicon,
  S6_WritingAndMock710,
  S7_CraftDetails,
  S8_KeynoteFinale,
};

/** 规范化 sfx 资源路径，彻底防止双 .mp3 后缀 */
const normalizeSfxPath = (src: string): string => {
  const clean = src.replace(/^audio\/sfx\//i, '').replace(/\.mp3$/i, '');
  return `audio/sfx/${clean}.mp3`;
};

/**
 * 动效工作台接入清单（对齐 video-shotcraft/references/workbench.md §2）
 * 时间线与音频表全部同源 import 自 timeline.ts / sfxTimeline.ts
 */
export const WORKBENCH = {
  name: '声墨四六级 · Vox & Ink v0.4.2 Promo',
  fps: FPS,
  width: WIDTH,
  height: HEIGHT,
  total: TOTAL_FRAMES,
  background: EDITORIAL.canvas,
  shots: SHOTS.map((shot) => ({
    id: shot.id,
    label: shot.title,
    from: shot.from,
    duration: shot.duration,
    component: SCENE_COMPONENTS[shot.id],
    props: { duration: shot.duration },
    durationProp: 'duration',
    schema: [],
  })),
  transitions: FLASH_CUTS.map((fc, idx) => ({
    id: `flash-${idx}-${fc.from}`,
    label: `转场光晕 (${fc.tint})`,
    from: fc.from,
    duration: fc.duration,
    component: FlashCut,
    props: { duration: fc.duration, tint: fc.tint, peakOpacity: 0.32 },
    durationProp: 'duration',
    cardId: 'flash-cut',
    cardName: '瞬态转场光晕',
  })),
  captions: [],
  overlays: [],
  sfx: SFX_EVENTS.map((ev) => ({
    from: Math.max(0, calcAlignedFrom(ev.targetFrame, ev.src)),
    duration: SFX_DURATION_FRAMES[ev.src] ?? 60,
    src: normalizeSfxPath(ev.src),
    volume: ev.volume,
  })),
  bgm: [{ from: 0, duration: TOTAL_FRAMES, src: BGM_ASSET, volume: 0.65 }],
  order: ['transitions', 'captions', 'overlays'],
  original: VoxInkPromo,
};
