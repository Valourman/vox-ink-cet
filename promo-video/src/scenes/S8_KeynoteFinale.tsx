import React from 'react';
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  staticFile,
} from 'remotion';
import { EDITORIAL, FONTS, STUDIO } from '../theme';
import { useFrame30 } from '../timeline';

/**
 * S8_KeynoteFinale (B72–B80, 288f @ 60fps / 144f @ 30fps, 4.8s)
 * Act 5（Slam #3 B72/f2592）：Apple Keynote 级品牌定格，
 * 末尾 >=2.5s (>=75f @30fps / >=150f @60fps) 纯净静止呼吸。
 */
export const S8_KeynoteFinale: React.FC<{ duration?: number }> = () => {
  const f = useFrame30();
  const easeOut = Easing.bezier(0.22, 0.61, 0.36, 1);
  const easeOvershoot = Easing.bezier(0.34, 1.24, 0.44, 1);

  // 1. 暖纸光韵柔和收拢（f0–f26 @30fps）
  const glowOpacity = interpolate(f, [0, 12, 34, 54], [0.45, 0.28, 0.14, 0.1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const glowScale = interpolate(f, [0, 28], [1.35, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // 2. public/icon.svg 居中落位（轻微物理缓停过冲，f2–f22 @30fps）
  const iconOpacity = interpolate(f, [0, 10], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const iconScale = interpolate(f, [0, 22], [1.22, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOvershoot,
  });
  const iconY = interpolate(f, [0, 22], [14, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // 3. 思源宋体大字「声墨四六级」+ Instrument Serif 斜体 "Vox & Ink" + 副标（f14–f36 @30fps）
  const titleOpacity = interpolate(f, [14, 28], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const titleY = interpolate(f, [14, 30], [16, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  const sloganOpacity = interpolate(f, [24, 38], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const sloganY = interpolate(f, [24, 38], [12, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // 4. 1px 金蓝渐变水平线展开 + 版本开源信息与 GitHub 仓库（f34–f56 @30fps）
  // f60–f144 (84 逻辑帧 = 2.8s = 168 frames @60fps >= 2.5s) 保持绝对纯净静止呼吸
  const ruleScaleX = interpolate(f, [32, 48], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const metaOpacity = interpolate(f, [38, 56], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const metaY = interpolate(f, [38, 56], [10, 0], {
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
        overflow: 'hidden',
      }}
    >
      {/* 确定性纸张微颗粒 */}
      <svg
        width="100%"
        height="100%"
        style={{
          position: 'absolute',
          inset: 0,
          opacity: 0.032,
          pointerEvents: 'none',
          mixBlendMode: 'multiply',
        }}
      >
        <filter id="s8-paper-grain">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.8"
            numOctaves="3"
            seed="710"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#s8-paper-grain)" />
      </svg>

      {/* 柔和收拢的金蓝双色光韵 */}
      <div
        style={{
          position: 'absolute',
          width: 1120,
          height: 760,
          borderRadius: '50%',
          opacity: glowOpacity,
          transform: `scale(${glowScale})`,
          background: `radial-gradient(circle at 42% 45%, rgba(29, 79, 122, 0.22) 0%, rgba(245, 158, 11, 0.16) 44%, rgba(248, 245, 238, 0) 72%)`,
          pointerEvents: 'none',
        }}
      />

      {/* 居中 Keynote 品牌定格 Lockup */}
      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          maxWidth: 1520,
          padding: '0 120px',
        }}
      >
        {/* 品牌徽章 icon.svg */}
        <div
          style={{
            opacity: iconOpacity,
            transform: `translateY(${iconY}px) scale(${iconScale})`,
            width: 176,
            height: 176,
            borderRadius: 40,
            overflow: 'hidden',
            boxShadow:
              '0 8px 24px rgba(31, 28, 24, 0.08), 0 28px 64px rgba(29, 79, 122, 0.14)',
            marginBottom: 40,
          }}
        >
          <Img
            src={staticFile('icon.svg')}
            style={{ width: '100%', height: '100%', display: 'block' }}
          />
        </div>

        {/* 主标：声墨四六级 + Instrument Serif 斜体 Vox & Ink */}
        <div
          style={{
            opacity: titleOpacity,
            transform: `translateY(${titleY}px)`,
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'center',
            gap: 28,
            flexWrap: 'wrap',
          }}
        >
          <span
            style={{
              fontFamily: FONTS.serifCN,
              fontSize: 78,
              fontWeight: 700,
              letterSpacing: '0.03em',
              color: EDITORIAL.ink,
              lineHeight: 1.2,
            }}
          >
            声墨四六级
          </span>
          <span
            style={{
              fontFamily: FONTS.display,
              fontStyle: 'italic',
              fontSize: 52,
              fontWeight: 400,
              letterSpacing: '0.01em',
              color: EDITORIAL.accent,
              lineHeight: 1.2,
            }}
          >
            Vox &amp; Ink
          </span>
        </div>

        {/* 副标：听清每一句，写好每一笔 */}
        <div
          style={{
            opacity: sloganOpacity,
            transform: `translateY(${sloganY}px)`,
            fontFamily: FONTS.sans,
            fontSize: 40,
            fontWeight: 400,
            letterSpacing: '0.08em',
            color: EDITORIAL.ink2,
            marginTop: 22,
            lineHeight: 1.4,
          }}
        >
          听清每一句，写好每一笔
        </div>

        {/* 1px 金蓝渐变水平线 */}
        <div
          style={{
            width: 640,
            height: 1,
            marginTop: 42,
            marginBottom: 38,
            transform: `scaleX(${ruleScaleX})`,
            transformOrigin: '50% 50%',
            background: `linear-gradient(90deg, transparent 0%, ${EDITORIAL.accent} 28%, ${STUDIO.accent} 50%, ${EDITORIAL.accent} 72%, transparent 100%)`,
          }}
        />

        {/* 下方开源与仓库信息（有效字高 >= 36px） */}
        <div
          style={{
            opacity: metaOpacity,
            transform: `translateY(${metaY}px)`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 16,
          }}
        >
          <div
            style={{
              fontFamily: FONTS.sans,
              fontSize: 36,
              fontWeight: 500,
              letterSpacing: '0.04em',
              color: EDITORIAL.ink2,
              lineHeight: 1.35,
            }}
          >
            v0.4.2 · 纯本地离线 · 零广告 · MIT 开源
          </div>
          <div
            style={{
              fontFamily: FONTS.mono,
              fontSize: 36,
              fontWeight: 500,
              letterSpacing: '0.02em',
              color: EDITORIAL.accent,
              lineHeight: 1.35,
            }}
          >
            github.com/Valourman/vox-ink-cet
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
