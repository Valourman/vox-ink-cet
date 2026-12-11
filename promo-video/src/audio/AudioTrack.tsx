import React from 'react';
import { Audio, Sequence, interpolate, staticFile } from 'remotion';
import { FPS, TOTAL_FRAMES } from '../timeline';
import { BGM_ASSET, SFX_EVENTS } from './sfxTimeline';

export interface AudioTrackProps {
  /**
   * 是否挂载 BGM（默认 true）。
   * 当 `bgm === false` 时仅输出全片 SFX（用于交付无 BGM 纯净拟音版）。
   */
  bgm?: boolean;
}

/**
 * 全片音频总轨组件（60fps, 48.0s = 2880f）：
 * - BGM：Deep Urban (124.00 BPM 商业级 Tech-House 三段精密剪辑)，五幕动态能量包络，释放强劲鼓底与低频质感
 * - SFX：始终挂载，基于 sfxTimeline.ts 声明式事件表与精确 durationInFrames 防拖音
 */
export const AudioTrack: React.FC<AudioTrackProps> = ({ bgm = true }) => {
  return (
    <>
      {bgm !== false && (
        <Sequence from={0} durationInFrames={TOTAL_FRAMES}>
          <Audio
            src={staticFile(BGM_ASSET)}
            volume={(f) =>
              interpolate(
                f,
                [0, 20, 640, 652, 2116, 2128, 2588, 2604, 2740, TOTAL_FRAMES],
                [0, 0.5, 0.54, 0.62, 0.6, 0.65, 0.65, 0.54, 0.54, 0],
                {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                },
              )
            }
          />
        </Sequence>
      )}

      {SFX_EVENTS.map((ev) => (
        <Sequence
          key={ev.id}
          from={ev.from}
          durationInFrames={ev.durationInFrames}
          name={`SFX:${ev.id}`}
        >
          <Audio src={staticFile(`audio/sfx/${ev.src}`)} volume={ev.volume} />
        </Sequence>
      ))}
    </>
  );
};
