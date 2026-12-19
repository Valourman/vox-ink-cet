import React from 'react';
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { EASE, lerp } from './motion';

export type CamKey4K = {
  /** 相对当前 Sequence 的 24fps 帧号 */
  frame: number;
  /** 页面坐标中心 X（默认 3840 坐标系，如中心 1920） */
  cx: number;
  /** 页面坐标中心 Y（默认 2160 坐标系，如中心 1080） */
  cy: number;
  /** 缩放倍率（1.0 = 原生铺满视口） */
  zoom: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  persp?: number;
};

const resolveSrc = (src: string): string => {
  if (/^(https?:|data:|blob:|\/)/.test(src)) {
    return src;
  }
  return staticFile(src.replace(/^\.\//, ''));
};

/**
 * 原生 4K（3840×2160）超清摄像机组件：
 * - 支持在全屏（3840×2160）或精致画框（任意 viewportW × viewportH）内展示真实 4K UI 纹理。
 * - 3D 透视或高倍率放大时启用布局级 CSS `zoom`（防糊字核心机制 Q2），杜绝 GPU 拉伸像素块。
 */
export const PageCam4K: React.FC<{
  src: string;
  pageW?: number;
  pageH?: number;
  viewportW?: number;
  viewportH?: number;
  keys: readonly CamKey4K[];
  children?: React.ReactNode;
  blur?: number;
  saturate?: number;
  brightness?: number;
  backgroundColor?: string;
  ease?: (t: number) => number;
  frame?: number;
}> = ({
  src,
  pageW = 3840,
  pageH = 2160,
  viewportW = 3840,
  viewportH = 2160,
  keys,
  children,
  blur = 0,
  saturate = 1,
  brightness = 1,
  backgroundColor = 'transparent',
  ease = EASE.cinema,
  frame: frameProp,
}) => {
  const ownFrame = useCurrentFrame();
  const frame = frameProp ?? ownFrame;

  let a = keys[0];
  let b = keys[keys.length - 1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (frame >= keys[i].frame && frame <= keys[i + 1].frame) {
      a = keys[i];
      b = keys[i + 1];
      break;
    }
  }
  if (frame < keys[0].frame) {
    a = keys[0];
    b = keys[0];
  } else if (frame > keys[keys.length - 1].frame) {
    a = keys[keys.length - 1];
    b = keys[keys.length - 1];
  }

  const t =
    a.frame === b.frame
      ? 1
      : interpolate(frame, [a.frame, b.frame], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: ease,
        });

  const cx = lerp(a.cx, b.cx, t);
  const cy = lerp(a.cy, b.cy, t);
  const zoom = lerp(a.zoom, b.zoom, t);

  const halfW = viewportW / 2;
  const halfH = viewportH / 2;
  // 视口与源纹理基准适配比例（当在小于 3840 的精致画框内展示 4K 截图时天然超采样）
  const baseScale = viewportW / pageW;
  const effectiveScale = zoom * baseScale;

  const filters: string[] = [];
  if (blur > 0.01) filters.push(`blur(${blur.toFixed(2)}px)`);
  if (Math.abs(saturate - 1) > 0.005) filters.push(`saturate(${saturate.toFixed(3)})`);
  if (Math.abs(brightness - 1) > 0.005) filters.push(`brightness(${brightness.toFixed(3)})`);
  const filterStr = filters.length ? filters.join(' ') : undefined;

  const resolvedSrc = resolveSrc(src);
  const has3D = keys.some(
    (k) =>
      k.rotX !== undefined ||
      k.rotY !== undefined ||
      k.rotZ !== undefined ||
      k.persp !== undefined,
  );

  if (!has3D) {
    return (
      <AbsoluteFill style={{ overflow: 'hidden', backgroundColor }}>
        <div
          style={{
            position: 'absolute',
            width: pageW,
            height: pageH,
            transform: `translate3d(${halfW - cx * effectiveScale}px, ${halfH - cy * effectiveScale}px, 0) scale(${effectiveScale})`,
            transformOrigin: '0 0',
            filter: filterStr,
          }}
        >
          <Img
            src={resolvedSrc}
            style={{
              position: 'absolute',
              width: pageW,
              height: pageH,
              display: 'block',
            }}
          />
          {children}
        </div>
      </AbsoluteFill>
    );
  }

  const rotX = lerp(a.rotX ?? 0, b.rotX ?? 0, t);
  const rotY = lerp(a.rotY ?? 0, b.rotY ?? 0, t);
  const rotZ = lerp(a.rotZ ?? 0, b.rotZ ?? 0, t);
  const persp = lerp(a.persp ?? 2800, b.persp ?? 2800, t);

  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor }}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          perspective: `${persp * Math.max(0.6, effectiveScale)}px`,
          perspectiveOrigin: `${halfW}px ${halfH}px`,
        }}
      >
        <div
          style={{
            position: 'absolute',
            width: pageW,
            height: pageH,
            zoom: effectiveScale,
            transform: `translate3d(${halfW / effectiveScale - cx}px, ${halfH / effectiveScale - cy}px, 0) rotateY(${rotY}deg) rotateX(${rotX}deg) rotateZ(${rotZ}deg)`,
            transformOrigin: `${cx}px ${cy}px`,
            transformStyle: 'preserve-3d',
            filter: filterStr,
          }}
        >
          <Img
            src={resolvedSrc}
            style={{
              position: 'absolute',
              width: pageW,
              height: pageH,
              display: 'block',
            }}
          />
          {children}
        </div>
      </div>
    </AbsoluteFill>
  );
};
