import React from 'react';
import { EDITORIAL, STUDIO, type SurfaceTone } from '../theme';

/**
 * Apple 发布会级克制实机展示画框：
 * - 不虚构伪 macOS 红绿灯窗口栏，100% 尊重应用原生界面。
 * - 亮场（Editorial）配暖纸层叠细边与柔和自然天光投影；
 *   暗场（Studio）配极细金属内高光边与深海沉静投影。
 */
export const UIFrame4K: React.FC<{
  width: number;
  height: number;
  tone?: SurfaceTone;
  radius?: number;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ width, height, tone = 'editorial', radius = 28, style, children }) => {
  const isStudio = tone === 'studio';

  return (
    <div
      style={{
        position: 'relative',
        width,
        height,
        borderRadius: radius,
        overflow: 'hidden',
        backgroundColor: isStudio ? STUDIO.canvas : EDITORIAL.surface,
        border: isStudio
          ? '2px solid rgba(255, 255, 255, 0.11)'
          : '2px solid rgba(31, 28, 24, 0.09)',
        boxShadow: isStudio
          ? '0 56px 140px -24px rgba(0, 0, 0, 0.72), 0 18px 46px -12px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.08)'
          : '0 48px 128px -28px rgba(31, 28, 24, 0.18), 0 14px 36px -10px rgba(31, 28, 24, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
        ...style,
      }}
    >
      {children}
    </div>
  );
};
