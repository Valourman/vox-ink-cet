import './fonts.css';
import React, { useEffect } from 'react';
import { AbsoluteFill, Sequence } from 'remotion';
import { z } from 'zod';
import { AudioTrack } from './audio/AudioTrack';
import { FlashCut } from './lib/FlashCut';
import { ensureFontsLoaded } from './lib/loadFonts';
import { S1_OpeningManifesto } from './scenes/S1_OpeningManifesto';
import { S2_LibrarySpotlight } from './scenes/S2_LibrarySpotlight';
import { S3_LightsOffStudio } from './scenes/S3_LightsOffStudio';
import { S4_SectionDrill } from './scenes/S4_SectionDrill';
import { S5_ReadingAndLexicon } from './scenes/S5_ReadingAndLexicon';
import { S6_WritingAndMock710 } from './scenes/S6_WritingAndMock710';
import { S7_CraftDetails } from './scenes/S7_CraftDetails';
import { S8_KeynoteFinale } from './scenes/S8_KeynoteFinale';
import { EDITORIAL } from './theme';
import { FLASH_CUTS, SHOTS, type ShotId } from './timeline';

export const VoxInkPromoSchema = z.object({
  bgm: z.boolean().default(true),
});

export type VoxInkPromoProps = z.infer<typeof VoxInkPromoSchema>;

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

/**
 * 「声墨四六级 · Vox & Ink v0.4.2」48 秒全片总装主合成（2880f @ 60fps，100 BPM）
 */
export const VoxInkPromo: React.FC<VoxInkPromoProps> = ({ bgm = true }) => {
  useEffect(() => {
    void ensureFontsLoaded();
  }, []);

  return (
    <AbsoluteFill style={{ backgroundColor: EDITORIAL.canvas }}>
      {/* 1. 5 幕 8 镜主画面序列（时间线唯一事实源 SHOTS） */}
      {SHOTS.map((shot) => {
        const SceneComponent = SCENE_COMPONENTS[shot.id];
        return (
          <Sequence
            key={shot.id}
            from={shot.from}
            durationInFrames={shot.duration}
            name={shot.id}
          >
            <SceneComponent duration={shot.duration} />
          </Sequence>
        );
      })}

      {/* 2. 克制的跨场瞬态光晕（避开进卷关灯原生切入） */}
      {FLASH_CUTS.map((fc) => (
        <Sequence
          key={`flash-${fc.from}`}
          from={fc.from}
          durationInFrames={fc.duration}
          name={`FlashCut:${fc.from}`}
        >
          <FlashCut duration={fc.duration} tint={fc.tint} peakOpacity={0.32} />
        </Sequence>
      ))}

      {/* 3. 全局极克制边缘暗角（<= 0.08，不损伤亮场纸墨对比度） */}
      <AbsoluteFill
        style={{
          pointerEvents: 'none',
          background:
            'radial-gradient(ellipse at 50% 50%, rgba(15,13,10,0) 68%, rgba(15,13,10,0.08) 100%)',
        }}
      />

      {/* 4. 音频总轨：支持有 BGM 主版本与无 BGM 纯净拟音版本 */}
      <AudioTrack bgm={bgm !== false} />
    </AbsoluteFill>
  );
};
