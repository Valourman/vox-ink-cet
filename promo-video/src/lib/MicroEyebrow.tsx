import React from 'react';
import { Easing, interpolate } from 'remotion';
import { FONTS, getThemePalette, type ThemeMode } from '../theme';
import { useFrame30 } from '../timeline';

export interface MicroEyebrowProps {
  /** 英文/编号短标（默认 32px，严守 Q11 ≥ 32px） */
  kicker?: string;
  /** 核心短句（默认 56px，严守 Q11 ≥ 56px） */
  title: string;
  mode?: ThemeMode;
  align?: 'left' | 'center' | 'right';
  accentColor?: string;
  delay?: number;
  style?: React.CSSProperties;
}

/**
 * 实机留白区极简 1px 细线眉标：
 * 绝不压盖 UI 核心区，绝不使用黑框胶囊。
 * 严格遵循 Q11：主文字 ≥ 56px、kicker ≥ 32px，无不可读的中间态小字。
 */
export const MicroEyebrow: React.FC<MicroEyebrowProps> = ({
  kicker,
  title,
  mode = 'editorial',
  align = 'left',
  accentColor,
  delay = 0,
  style,
}) => {
  const frame = useFrame30();
  const palette = getThemePalette(mode);
  const easeOut = Easing.bezier(0.22, 0.61, 0.36, 1);

  const lineScale = interpolate(frame, [delay, delay + 16], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  const opacity = interpolate(frame, [delay + 4, delay + 18], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  const translateY = interpolate(frame, [delay + 4, delay + 20], [10, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  const alignItems =
    align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start';
  const lineOrigin =
    align === 'center' ? '50% 50%' : align === 'right' ? '100% 50%' : '0% 50%';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems,
        textAlign: align,
        gap: 12,
        opacity,
        transform: `translateY(${translateY}px)`,
        pointerEvents: 'none',
        ...style,
      }}
    >
      {kicker ? (
        <div
          style={{
            fontFamily: FONTS.mono,
            fontSize: 32,
            fontWeight: 500,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
            color: accentColor ?? palette.accent,
            lineHeight: 1.15,
          }}
        >
          {kicker}
        </div>
      ) : null}

      <div
        style={{
          width: 96,
          height: 1,
          backgroundColor: accentColor ?? palette.line,
          transform: `scaleX(${lineScale})`,
          transformOrigin: lineOrigin,
        }}
      />

      <div
        style={{
          fontFamily: FONTS.serifCN,
          fontSize: 56,
          fontWeight: 600,
          letterSpacing: '0.02em',
          color: palette.ink,
          lineHeight: 1.2,
        }}
      >
        {title}
      </div>
    </div>
  );
};
