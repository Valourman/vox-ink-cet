import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { EDITORIAL, FONTS, SAFE_4K, STUDIO, TYPE_4K, type SurfaceTone } from '../theme';
import { fadeEnvelope, progress, EASE } from './motion';

export interface SubtitleCue {
  id: string;
  /** 24fps 起始帧（绝对帧号） */
  from: number;
  /** 24fps 结束帧（绝对帧号） */
  to: number;
  /** 极简中文旁白字幕 */
  text: string;
  /** 所在画面的明暗氛围，用于智能适配字色与柔和衬底（严禁丑陋黑框胶囊） */
  tone: SurfaceTone;
}

/**
 * 电影级极简中文字幕层：
 * - 遵循 Q11 标准（72px @ 4K = 3.33% 帧高），手机小窗同样清晰可读。
 * - 严禁黑框胶囊与厚重描边：暗场用暖象牙白 + 极淡底部渐隐暗幕；亮场用深墨黑 + 柔雾暖纸底晕。
 */
export const SubtitleOverlay: React.FC<{
  cues: readonly SubtitleCue[];
  fontSize?: number;
}> = ({ cues, fontSize = TYPE_4K.subtitle }) => {
  const frame = useCurrentFrame();
  const active = cues.find((c) => frame >= c.from && frame <= c.to);
  if (!active) return null;

  const fadeFrames = Math.min(8, Math.floor((active.to - active.from) / 4));
  const opacity = fadeEnvelope(
    frame,
    active.from,
    active.from + fadeFrames,
    active.to - fadeFrames,
    active.to,
  );
  if (opacity <= 0.005) return null;

  const riseP = progress(frame, active.from, active.from + Math.max(8, fadeFrames + 2), EASE.apple);
  const translateY = (1 - riseP) * 14;
  const isStudio = active.tone === 'studio';

  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {/* 极克制底部空气感渐隐衬幕，保障压在实机界面底部时的阅读对比度 */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: 340,
          opacity: opacity * 0.92,
          background: isStudio
            ? 'linear-gradient(to top, rgba(7, 12, 20, 0.84) 0%, rgba(7, 12, 20, 0.42) 52%, rgba(7, 12, 20, 0) 100%)'
            : 'linear-gradient(to top, rgba(248, 245, 238, 0.90) 0%, rgba(248, 245, 238, 0.56) 54%, rgba(248, 245, 238, 0) 100%)',
        }}
      />

      <div
        style={{
          position: 'absolute',
          left: SAFE_4K.padX,
          right: SAFE_4K.padX,
          bottom: SAFE_4K.subtitleBottom,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          opacity,
          transform: `translate3d(0, ${translateY}px, 0)`,
        }}
      >
        <div
          style={{
            fontFamily: FONTS.sans,
            fontSize,
            fontWeight: 500,
            lineHeight: 1.4,
            letterSpacing: '0.045em',
            textAlign: 'center',
            color: isStudio ? STUDIO.ink : EDITORIAL.ink,
            textShadow: isStudio
              ? '0 4px 28px rgba(4, 8, 16, 0.85), 0 1px 4px rgba(0, 0, 0, 0.65)'
              : '0 2px 24px rgba(248, 245, 238, 0.98), 0 0 12px rgba(248, 245, 238, 0.92)',
          }}
        >
          {active.text}
        </div>
      </div>
    </AbsoluteFill>
  );
};
