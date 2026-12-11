import React from 'react';
import { AbsoluteFill, Easing, interpolate } from 'remotion';
import { FONTS, getThemePalette, type ThemeMode } from '../theme';
import { useFrame30 } from '../timeline';

export interface EditorialCardProps {
  /** 思源宋体出版级主标题（默认 68px，严守 Q11 ≥ 56px） */
  title: string;
  /** Instrument Serif 斜体英文呼应或副标（默认 40px，≥ 32px） */
  italicAccent?: string;
  /** 顶部极简眉标 / 章节号（默认 32px，≥ 32px） */
  eyebrow?: string;
  /** 底部辅助说明（默认 34px，≥ 32px） */
  subtitle?: string;
  /** 双场模式 */
  mode?: ThemeMode;
  /** 对齐方式 */
  align?: 'center' | 'left';
  /** 动画起始帧（30fps 逻辑帧） */
  delay?: number;
  /** 是否显示极微纸张颗粒叠加（opacity 0.03） */
  grain?: boolean;
  /** 额外容器样式 */
  style?: React.CSSProperties;
}

/**
 * 独立大留白出版级字卡：
 * 思源宋体主标 + Instrument Serif 斜体 + 1px 细线 + 极微纸张颗粒。
 * 严格遵循 Q11（主标 ≥ 56px，辅助 ≥ 32px）与 R1（落定后保持稳态呼吸）。
 */
export const EditorialCard: React.FC<EditorialCardProps> = ({
  title,
  italicAccent,
  eyebrow,
  subtitle,
  mode = 'editorial',
  align = 'center',
  delay = 0,
  grain = true,
  style,
}) => {
  const frame = useFrame30();
  const palette = getThemePalette(mode);
  const easeOut = Easing.bezier(0.22, 0.61, 0.36, 1);

  const eyebrowOpacity = interpolate(frame, [delay, delay + 14], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  const lineScale = interpolate(frame, [delay + 4, delay + 22], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  const titleOpacity = interpolate(frame, [delay + 6, delay + 24], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const titleY = interpolate(frame, [delay + 6, delay + 26], [18, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  const subOpacity = interpolate(frame, [delay + 14, delay + 32], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const subY = interpolate(frame, [delay + 14, delay + 32], [12, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  const isCenter = align === 'center';

  return (
    <AbsoluteFill
      style={{
        backgroundColor: palette.canvas,
        justifyContent: 'center',
        alignItems: isCenter ? 'center' : 'flex-start',
        padding: isCenter ? '0 160px' : '0 180px',
        ...style,
      }}
    >
      {/* 确定性极微纸张颗粒（静态 SVG fractalNoise，零随机闪烁） */}
      {grain ? (
        <svg
          width="100%"
          height="100%"
          style={{
            position: 'absolute',
            inset: 0,
            opacity: mode === 'editorial' ? 0.032 : 0.025,
            pointerEvents: 'none',
            mixBlendMode: mode === 'editorial' ? 'multiply' : 'screen',
          }}
        >
          <filter id="vox-ink-paper-grain">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.8"
              numOctaves="3"
              seed="42"
              stitchTiles="stitch"
            />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <rect width="100%" height="100%" filter="url(#vox-ink-paper-grain)" />
        </svg>
      ) : null}

      <div
        style={{
          position: 'relative',
          maxWidth: 1440,
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: isCenter ? 'center' : 'flex-start',
          textAlign: isCenter ? 'center' : 'left',
          gap: 28,
        }}
      >
        {eyebrow ? (
          <div
            style={{
              opacity: eyebrowOpacity,
              fontFamily: FONTS.mono,
              fontSize: 32,
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
              color: palette.ink2,
              fontWeight: 500,
            }}
          >
            {eyebrow}
          </div>
        ) : null}

        {/* 1px 出版级细线 */}
        <div
          style={{
            width: isCenter ? 160 : 120,
            height: 1,
            backgroundColor: palette.line,
            transform: `scaleX(${lineScale})`,
            transformOrigin: isCenter ? '50% 50%' : '0% 50%',
          }}
        />

        {/* 思源宋体主标 */}
        <div
          style={{
            opacity: titleOpacity,
            transform: `translateY(${titleY}px)`,
            fontFamily: FONTS.serifCN,
            fontSize: 70,
            fontWeight: 600,
            lineHeight: 1.32,
            letterSpacing: '0.02em',
            color: palette.ink,
            whiteSpace: 'pre-line',
          }}
        >
          {title}
        </div>

        {/* Instrument Serif 斜体英文呼应 */}
        {italicAccent ? (
          <div
            style={{
              opacity: subOpacity,
              transform: `translateY(${subY}px)`,
              fontFamily: FONTS.display,
              fontStyle: 'italic',
              fontSize: 42,
              lineHeight: 1.25,
              letterSpacing: '0.01em',
              color: palette.accent,
            }}
          >
            {italicAccent}
          </div>
        ) : null}

        {/* 底部辅助说明 */}
        {subtitle ? (
          <div
            style={{
              opacity: subOpacity,
              transform: `translateY(${subY}px)`,
              fontFamily: FONTS.sans,
              fontSize: 34,
              fontWeight: 400,
              lineHeight: 1.45,
              letterSpacing: '0.06em',
              color: palette.ink2,
              marginTop: 4,
            }}
          >
            {subtitle}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
