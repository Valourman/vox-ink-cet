import React from 'react';
import { getThemePalette, type ThemeMode } from '../theme';

export interface DeviceFrameProps {
  children: React.ReactNode;
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
  mode?: ThemeMode;
  style?: React.CSSProperties;
}

/**
 * 极简无干扰悬浮窗口框：
 * 超柔和多层物理投影 + 1px 玻璃高光边，无多余装饰与假窗口控件。
 */
export const DeviceFrame: React.FC<DeviceFrameProps> = ({
  children,
  width = '100%',
  height = '100%',
  borderRadius = 18,
  mode = 'editorial',
  style,
}) => {
  const palette = getThemePalette(mode);
  const isDark = mode !== 'editorial';

  const boxShadow = isDark
    ? [
        '0 2px 6px rgba(0, 0, 0, 0.35)',
        '0 18px 42px rgba(0, 0, 0, 0.45)',
        '0 48px 110px rgba(0, 0, 0, 0.58)',
        'inset 0 1px 0 rgba(255, 255, 255, 0.08)',
      ].join(', ')
    : [
        '0 2px 6px rgba(31, 28, 24, 0.04)',
        '0 16px 38px rgba(31, 28, 24, 0.08)',
        '0 42px 96px rgba(31, 28, 24, 0.11)',
        'inset 0 1px 0 rgba(255, 255, 255, 0.72)',
      ].join(', ');

  const borderColor = isDark
    ? 'rgba(255, 255, 255, 0.11)'
    : 'rgba(31, 28, 24, 0.09)';

  return (
    <div
      style={{
        position: 'relative',
        width,
        height,
        borderRadius,
        overflow: 'hidden',
        backgroundColor: palette.surface,
        border: `1px solid ${borderColor}`,
        boxShadow,
        ...style,
      }}
    >
      {children}
      {/* 1px 顶边玻璃微高光层（严格裁入圆角内） */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius,
          pointerEvents: 'none',
          boxShadow: isDark
            ? 'inset 0 0 0 1px rgba(255, 255, 255, 0.05)'
            : 'inset 0 0 0 1px rgba(255, 255, 255, 0.45)',
        }}
      />
    </div>
  );
};
