import React from 'react';
import { AbsoluteFill, Easing, interpolate } from 'remotion';
import { EDITORIAL, FONTS } from '../theme';
import { useFrame30 } from '../timeline';

/**
 * S1: Act 1 极简纸墨序幕（B0–B10，0–360f @ 60fps = 180f @ 30fps，6.0s）
 * - 纯净 Editorial 暖纸画布 + 确定性极微纸张颗粒
 * - 1px 普鲁士蓝细线展开
 * - 思源宋体大主标「把四六级备考，还给纸墨与声音。」+ Instrument Serif 斜体 "Vox & Ink" 字距微收渐现
 * - 下方极简微标「纯本地离线 · 零广告 · MIT 全开源」（36px）
 * - 84f 落定后静止呼吸 96f（3.2s >= 1.2s），零假弹窗、零 Glitch
 */
export const S1_OpeningManifesto: React.FC<{ duration?: number }> = () => {
  const frame = useFrame30();
  const easeOut = Easing.bezier(0.22, 0.61, 0.36, 1);

  // 顶部极简版次眉标（0–18f）
  const kickerOpacity = interpolate(frame, [2, 18], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // 1px 普鲁士蓝细线展开（10–34f）
  const lineScale = interpolate(frame, [10, 34], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // 思源宋体大主标：渐现 + 轻微上移 + 字距微收（18–52f）
  const titleOpacity = interpolate(frame, [18, 48], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const titleY = interpolate(frame, [18, 52], [16, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const titleTracking = interpolate(frame, [18, 54], [0.085, 0.02], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // Instrument Serif 斜体 "Vox & Ink" 优雅渐现 + 字距微收（38–68f）
  const brandOpacity = interpolate(frame, [38, 66], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const brandY = interpolate(frame, [38, 68], [10, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const brandTracking = interpolate(frame, [38, 68], [0.06, 0.015], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // 下方极简微标（54–84f，落定后 84–180f 完全静止呼吸 3.2s）
  const metaOpacity = interpolate(frame, [54, 82], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const metaY = interpolate(frame, [54, 84], [10, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: EDITORIAL.canvas,
        justifyContent: 'center',
        alignItems: 'center',
        padding: '0 140px',
      }}
    >
      {/* 极微暖纸中心光学温度 */}
      <AbsoluteFill
        style={{
          pointerEvents: 'none',
          background:
            'radial-gradient(ellipse 68% 62% at 50% 48%, rgba(255, 252, 245, 0.85) 0%, rgba(248, 245, 238, 0) 100%)',
        }}
      />

      {/* 确定性极微暖纸纤维颗粒（seed 42，零随机闪烁） */}
      <svg
        width="100%"
        height="100%"
        style={{
          position: 'absolute',
          inset: 0,
          opacity: 0.03,
          pointerEvents: 'none',
          mixBlendMode: 'multiply',
        }}
      >
        <filter id="s1-paper-grain">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.82"
            numOctaves="3"
            seed="42"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#s1-paper-grain)" />
      </svg>

      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          maxWidth: 1520,
          gap: 30,
        }}
      >
        {/* 顶部极简版次眉标 */}
        <div
          style={{
            opacity: kickerOpacity,
            fontFamily: FONTS.mono,
            fontSize: 32,
            fontWeight: 500,
            letterSpacing: '0.16em',
            color: EDITORIAL.inkMuted,
            textTransform: 'uppercase',
          }}
        >
          VOX &amp; INK · EDITION v0.4.2
        </div>

        {/* 1px 普鲁士蓝细线展开 */}
        <div
          style={{
            width: 180,
            height: 1,
            backgroundColor: EDITORIAL.accent,
            transform: `scaleX(${lineScale})`,
            transformOrigin: '50% 50%',
          }}
        />

        {/* 思源宋体大主标 */}
        <h1
          style={{
            margin: 0,
            opacity: titleOpacity,
            transform: `translateY(${titleY}px)`,
            fontFamily: FONTS.serifCN,
            fontSize: 72,
            fontWeight: 600,
            lineHeight: 1.3,
            letterSpacing: `${titleTracking}em`,
            color: EDITORIAL.ink,
          }}
        >
          把四六级备考，还给纸墨与声音。
        </h1>

        {/* Instrument Serif 斜体英文品牌呼应 */}
        <div
          style={{
            opacity: brandOpacity,
            transform: `translateY(${brandY}px)`,
            fontFamily: FONTS.display,
            fontStyle: 'italic',
            fontSize: 52,
            lineHeight: 1.15,
            letterSpacing: `${brandTracking}em`,
            color: EDITORIAL.accent,
          }}
        >
          Vox &amp; Ink
        </div>

        {/* 底部极简微标（有效字高 36px >= 36px） */}
        <div
          style={{
            opacity: metaOpacity,
            transform: `translateY(${metaY}px)`,
            fontFamily: FONTS.sans,
            fontSize: 36,
            fontWeight: 400,
            letterSpacing: '0.06em',
            color: EDITORIAL.ink2,
            marginTop: 6,
          }}
        >
          纯本地离线 · 零广告 · MIT 全开源
        </div>
      </div>
    </AbsoluteFill>
  );
};
