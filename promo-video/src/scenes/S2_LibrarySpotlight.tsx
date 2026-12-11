import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile } from 'remotion';
import { DeviceFrame } from '../lib/DeviceFrame';
import { MicroEyebrow } from '../lib/MicroEyebrow';
import { PageCam, type CamKey } from '../lib/PageCam';
import { EDITORIAL } from '../theme';
import { useFrame30 } from '../timeline';

/**
 * Hero 卡在 library-editorial.png (1920x1080 逻辑坐标系) 中的精确位置（来自 layout.json）
 */
const HERO_CARD = {
  x: 417,
  y: 392,
  w: 314,
  h: 221,
  cx: 574,
  cy: 502.5,
} as const;

/**
 * S2: Act 2 86 套真题库 Editorial 聚光推进（B10–B18，360–648f @ 60fps = 144f @ 30fps，4.8s）
 * - DeviceFrame 无干扰悬浮呈现真实 v0.4.2 Editorial 86 套真题库
 * - 2.5D PageCam CSS zoom 锐利推进并锁定单张真题 Hero 卡（极柔和投影悬浮 + 轮廓光束）
 * - 左上留白区 MicroEyebrow 点出「86 套历年真题 · 2,150 题逐句双语」
 * - 末尾平滑归位蓄势，迎接 B18 进卷关灯
 */
export const S2_LibrarySpotlight: React.FC<{ duration?: number }> = () => {
  const frame = useFrame30();
  const easeStandard = Easing.bezier(0.22, 0.61, 0.36, 1);
  const easeRise = Easing.bezier(0.2, 1.18, 0.3, 1);

  // 2.5D 摄像机路径（全程含 rotY/rotX，PageCam 自动走 CSS zoom 抗模糊路径）
  const camKeys: CamKey[] = [
    { frame: 0, cx: 960, cy: 540, zoom: 0.86, rotY: 0, rotX: 0, persp: 1500 },
    { frame: 24, cx: 960, cy: 540, zoom: 0.88, rotY: 0, rotX: 0, persp: 1500 },
    { frame: 54, cx: 525, cy: 486, zoom: 2.08, rotY: 9, rotX: 3.5, persp: 1400 },
    { frame: 108, cx: 525, cy: 486, zoom: 2.08, rotY: 9, rotX: 3.5, persp: 1400 },
    { frame: 136, cx: 960, cy: 540, zoom: 1.0, rotY: 0, rotX: 0, persp: 1500 },
    { frame: 144, cx: 960, cy: 540, zoom: 1.0, rotY: 0, rotX: 0, persp: 1500 },
  ];

  // Hero 卡抬起 → 悬浮呼吸 → 归位（38–126f）
  const riseProgress = interpolate(frame, [38, 56], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeRise,
  });
  const reseatProgress = interpolate(frame, [106, 126], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeStandard,
  });
  const lift = Math.max(0, riseProgress * (1 - reseatProgress));

  // 悬停期极微悬浮呼吸（仅在抬起后生效，归位前归零）
  const hoverBob =
    lift > 0.05
      ? Math.sin(((frame - 56) / 40) * Math.PI * 2) * 2.5 * lift
      : 0;

  // 聚光压暗层：推进锁定时轻度压暗周边页面，突出 Hero 卡
  const dimOpacity =
    interpolate(frame, [36, 56], [0, 0.24], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: easeStandard,
    }) *
    (1 -
      interpolate(frame, [106, 126], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: easeStandard,
      }));

  // 主角卡单次克制轮廓扫描光束（60–88f，仅给主角一次）
  const beamProgress = interpolate(frame, [60, 88], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.35, 0, 0.2, 1),
  });
  const beamOpacity =
    interpolate(frame, [60, 65], [0, 1], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }) *
    interpolate(frame, [82, 88], [1, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    });

  // 左上角 MicroEyebrow 淡出（归位前退场，保持 B18 前画面干净）
  const eyebrowFadeOut = interpolate(frame, [108, 124], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeStandard,
  });

  const cardShadow = [
    `0 ${4 + 10 * lift}px ${12 + 22 * lift}px rgba(31, 28, 24, ${0.06 + 0.08 * lift})`,
    `0 ${12 + 32 * lift}px ${28 + 56 * lift}px rgba(29, 79, 122, ${0.05 + 0.14 * lift})`,
  ].join(', ');

  return (
    <AbsoluteFill style={{ backgroundColor: EDITORIAL.canvas }}>
      <PageCam
        src="textures/library-editorial.png"
        pageW={1920}
        pageH={1080}
        keys={camKeys}
        backgroundColor={EDITORIAL.canvas}
      >
        {/* 整页外框：无干扰 DeviceFrame 悬浮投影与 1px 玻璃高光边 */}
        <DeviceFrame
          width={1920}
          height={1080}
          borderRadius={18}
          mode="editorial"
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: 'transparent',
            pointerEvents: 'none',
          }}
        >
          <div style={{ width: '100%', height: '100%' }} />
        </DeviceFrame>

        {/* 聚光灯压暗层（在 Hero 卡之下） */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `radial-gradient(circle 340px at ${HERO_CARD.cx}px ${HERO_CARD.cy}px, rgba(248,245,238,0) 38%, rgba(24,20,15,${dimOpacity}) 100%)`,
            pointerEvents: 'none',
          }}
        />

        {/* Hero 卡原位凹槽补丁与群青细线呼吸描边 */}
        {lift > 0.01 ? (
          <div
            style={{
              position: 'absolute',
              left: HERO_CARD.x,
              top: HERO_CARD.y,
              width: HERO_CARD.w,
              height: HERO_CARD.h,
              borderRadius: 12,
              backgroundColor: EDITORIAL.sunken,
              border: `1px solid rgba(29, 79, 122, ${0.38 * lift})`,
              boxShadow: 'inset 0 2px 10px rgba(31, 28, 24, 0.08)',
              pointerEvents: 'none',
            }}
          />
        ) : null}

        {/* 悬浮主角 Hero 卡（2x 原生纹理 + 极柔和物理投影） */}
        <div
          style={{
            position: 'absolute',
            left: HERO_CARD.x,
            top: HERO_CARD.y,
            width: HERO_CARD.w,
            height: HERO_CARD.h,
            borderRadius: 12,
            transform: `translate3d(0, ${-8 * lift + hoverBob}px, ${72 * lift}px) scale(${1 + 0.04 * lift})`,
            boxShadow: cardShadow,
            overflow: 'hidden',
            pointerEvents: 'none',
          }}
        >
          <Img
            src={staticFile('textures/library-hero-card.png')}
            style={{
              width: HERO_CARD.w,
              height: HERO_CARD.h,
              display: 'block',
            }}
          />

          {/* 单次克制轮廓扫描光束（严格裁入圆角内） */}
          {beamOpacity > 0.005 ? (
            <svg
              width={HERO_CARD.w}
              height={HERO_CARD.h}
              viewBox={`0 0 ${HERO_CARD.w} ${HERO_CARD.h}`}
              style={{
                position: 'absolute',
                inset: 0,
                opacity: beamOpacity,
                pointerEvents: 'none',
              }}
            >
              <rect
                x={1.5}
                y={1.5}
                width={HERO_CARD.w - 3}
                height={HERO_CARD.h - 3}
                rx={11}
                ry={11}
                fill="none"
                stroke={EDITORIAL.accent}
                strokeWidth={2.5}
                pathLength={1}
                strokeDasharray="0.18 0.82"
                strokeDashoffset={1 - beamProgress}
              />
            </svg>
          ) : null}
        </div>
      </PageCam>

      {/* 左上留白区：MicroEyebrow 点出真题规模（羽化暖纸垫底，绝无黑框胶囊） */}
      <div
        style={{
          position: 'absolute',
          left: 72,
          top: 64,
          padding: '24px 36px 28px 24px',
          background:
            'radial-gradient(ellipse 95% 95% at 32% 45%, rgba(248, 245, 238, 0.94) 45%, rgba(248, 245, 238, 0) 100%)',
          opacity: eyebrowFadeOut,
          pointerEvents: 'none',
        }}
      >
        <MicroEyebrow
          kicker="ARCHIVE · 2016–2026"
          title="86 套历年真题 · 2,150 题逐句双语"
          mode="editorial"
          align="left"
          delay={34}
        />
      </div>
    </AbsoluteFill>
  );
};
