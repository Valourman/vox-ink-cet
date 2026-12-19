import React from 'react';
import { AbsoluteFill, Audio, Sequence, staticFile } from 'remotion';
import { z } from 'zod';
import { SubtitleOverlay } from './lib/SubtitleOverlay';
import { Act1Opening } from './scenes/Act1Opening';
import { Act2StudioAudio } from './scenes/Act2StudioAudio';
import { Act3EditorialPaper } from './scenes/Act3EditorialPaper';
import { Act4WorkflowSuite } from './scenes/Act4WorkflowSuite';
import { Act5FinaleFusion } from './scenes/Act5FinaleFusion';
import { EDITORIAL } from './theme';
import {
  AUDIO_MIX,
  AUDIO_OUTPUT_OFFSET_FRAMES,
  SFX_CUES,
  SHOT_BY_ID,
  SUBTITLES,
  TOTAL_FRAMES,
  computeSfxFrom,
} from './timeline';

export const VoxInkPromoSchema = z.object({
  /** 是否包含原创 Minimal Piano + Ambient 配乐（false 导出纯旁白+拟音版） */
  bgm: z.boolean().default(true),
  /** 是否显示极简中文旁白字幕 */
  subtitles: z.boolean().default(true),
  /** 仅用于 S5 音频偏移校准或调试 */
  audioEnabled: z.boolean().default(true),
});

export type VoxInkPromoProps = z.infer<typeof VoxInkPromoSchema>;

export const VoxInkPromo4K: React.FC<VoxInkPromoProps> = ({
  bgm = true,
  subtitles = true,
  audioEnabled = true,
}) => {
  const s1 = SHOT_BY_ID.Act1_Opening;
  const s2 = SHOT_BY_ID.Act2_StudioAudio;
  const s3 = SHOT_BY_ID.Act3_EditorialPaper;
  const s4 = SHOT_BY_ID.Act4_WorkflowSuite;
  const s5 = SHOT_BY_ID.Act5_FinaleFusion;

  return (
    <AbsoluteFill style={{ backgroundColor: EDITORIAL.canvas }}>
      {/* ==================== 视觉 5 大幕（原生 3840×2160 @ 24fps） ==================== */}
      <Sequence from={s1.from} durationInFrames={s1.duration} name={s1.label}>
        <Act1Opening duration={s1.duration} />
      </Sequence>

      <Sequence from={s2.from} durationInFrames={s2.duration} name={s2.label}>
        <Act2StudioAudio duration={s2.duration} />
      </Sequence>

      <Sequence from={s3.from} durationInFrames={s3.duration} name={s3.label}>
        <Act3EditorialPaper duration={s3.duration} />
      </Sequence>

      <Sequence from={s4.from} durationInFrames={s4.duration} name={s4.label}>
        <Act4WorkflowSuite duration={s4.duration} />
      </Sequence>

      <Sequence from={s5.from} durationInFrames={s5.duration} name={s5.label}>
        <Act5FinaleFusion duration={s5.duration} />
      </Sequence>

      {/* ==================== 极简电影中文字幕层（无黑框胶囊） ==================== */}
      {subtitles && <SubtitleOverlay cues={SUBTITLES} />}

      {/* ==================== 多轨音频合成（48kHz Stereo · S5 统一偏移扣除） ==================== */}
      {audioEnabled && (
        <>
          {/* 1. 原创 Minimal Felt Piano + Warm Ambient（57.2s–60.0s 绝对静默 -120 dBFS，S5 补偿 1f） */}
          {bgm && (
            <Sequence from={0} durationInFrames={TOTAL_FRAMES} name="BGM · Minimal Piano & Ambient">
              <Audio
                src={staticFile('audio/bgm_minimal_piano.mp3')}
                startFrom={AUDIO_OUTPUT_OFFSET_FRAMES}
                volume={AUDIO_MIX.bgmVolume}
              />
            </Sequence>
          )}

          {/* 2. 专业中文旁白（广播级精修主轨，S5 补偿 1f 对齐屏幕字幕误差 < 1ms） */}
          <Sequence from={0} durationInFrames={TOTAL_FRAMES} name="VO · Chinese Narration">
            <Audio
              src={staticFile('audio/vo_full.mp3')}
              startFrom={AUDIO_OUTPUT_OFFSET_FRAMES}
              volume={AUDIO_MIX.voVolume}
            />
          </Sequence>

          {/* 3. 真实物理拟音（S2 逐拍钉帧、S4 严格等长截断、S5 偏移扣除） */}
          {SFX_CUES.map((cue) => {
            const from = computeSfxFrom(cue);
            const dur = Math.min(cue.durationFrames, TOTAL_FRAMES - from);
            if (dur <= 0) return null;
            return (
              <Sequence key={cue.id} from={from} durationInFrames={dur} name={`SFX · ${cue.note}`}>
                <Audio src={staticFile(cue.src)} volume={cue.volume} />
              </Sequence>
            );
          })}
        </>
      )}
    </AbsoluteFill>
  );
};
