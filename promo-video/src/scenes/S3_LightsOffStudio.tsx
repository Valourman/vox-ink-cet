import React, { useMemo } from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile } from 'remotion';
import { MicroEyebrow } from '../lib/MicroEyebrow';
import { PageCam, type CamKey } from '../lib/PageCam';
import { mulberry32 } from '../lib/helpers/rand';
import { EDITORIAL, STUDIO } from '../theme';
import { useFrame30 } from '../timeline';

/**
 * player-studio.png (1920x1080 逻辑坐标系) 中真实声波条的精确边界
 */
const WAVEFORM_AREA = {
  left: 190,
  right: 1042,
  top: 132,
  height: 64,
  initialPlayheadX: 212,
  endPlayheadX: 548,
} as const;

/**
 * S3: Act 2 核心灵魂高光「进卷关灯」（B18–B29，648–1044f @ 60fps = 198f @ 30fps，6.6s）
 * - 踩准 B18 (local frame 0) 斜向 15° 柔和光幕将暖纸切入 Studio #0B111C 深海暗场
 * - 全景无遮挡呈现真实 v0.4.2 精听播放器（绝无假 REC/LIVE 胶囊）
 * - 仅在真实声波区叠极克制精准对齐的琥珀金动态播放头与微弱光晕律动
 * - 镜头优雅慢推聚焦逐句高亮区与 A-B 复读条，右上留白处 MicroEyebrow 点题
 */
export const S3_LightsOffStudio: React.FC<{ duration?: number }> = () => {
  const frame = useFrame30();
  const easeOutPoly3 = Easing.bezier(0.22, 0.78, 0.3, 1);
  const easeStandard = Easing.bezier(0.22, 0.61, 0.36, 1);

  // 1. B18 (f0) 进卷关灯：15° 斜向柔和光幕扫场（0–24f @ 30fps = 0.8s）
  const sweepDuration = 24;
  const sweepT = interpolate(frame, [0, sweepDuration], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOutPoly3,
  });
  const sweepDone = frame >= sweepDuration + 2;

  // 斜向扫场坐标：15° 斜边，超扫 +60px 避免右下角残留浅色三角
  const slantPx = 280;
  const span = 1920 + slantPx + 120;
  const edgeX = -60 + sweepT * span;
  const clipPoly = `polygon(0px 0px, ${edgeX}px 0px, ${edgeX - slantPx}px 1080px, 0px 1080px)`;

  // 切入坐实微脉冲（扫场刚完成时的物理落定感）
  const settleScale =
    frame < sweepDuration
      ? 1
      : interpolate(frame, [sweepDuration, sweepDuration + 6, sweepDuration + 16], [1, 0.994, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: easeStandard,
        });

  // 2. 2.5D 慢推聚焦左侧精听区（声波 + A-B 复读条 + 逐句高亮区），末尾锁死静止呼吸
  const camKeys: CamKey[] = [
    { frame: 0, cx: 960, cy: 540, zoom: 1.0, rotY: 0, rotX: 0, persp: 1500 },
    { frame: 44, cx: 960, cy: 540, zoom: 1.0, rotY: 0, rotX: 0, persp: 1500 },
    { frame: 132, cx: 590, cy: 420, zoom: 1.44, rotY: 3.5, rotX: 1.2, persp: 1500 },
    { frame: 198, cx: 590, cy: 420, zoom: 1.44, rotY: 3.5, rotX: 1.2, persp: 1500 },
  ];

  // 3. 确定性声波微光律动（严禁 Math.random，使用 mulberry32 生成离散语音包络）
  const envelopeSamples = useMemo(() => {
    const rng = mulberry32(20260601);
    return Array.from({ length: 120 }, () => 0.45 + 0.55 * rng());
  }, []);

  const sampleIdx = Math.max(0, Math.floor(frame * 0.5));
  const envA = envelopeSamples[sampleIdx % envelopeSamples.length];
  const envB = envelopeSamples[(sampleIdx + 1) % envelopeSamples.length];
  const envFrac = frame * 0.5 - Math.floor(frame * 0.5);
  const smoothEnv = envA + (envB - envA) * (envFrac * envFrac * (3 - 2 * envFrac));

  // 播放头位置：从真实已播边界 x=212 平稳向右推进
  const playheadX = interpolate(
    frame,
    [14, 190],
    [WAVEFORM_AREA.initialPlayheadX, WAVEFORM_AREA.endPlayheadX],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    },
  );
  const playheadOpacity = interpolate(frame, [10, 24], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const activeSpanW = Math.max(0, playheadX - WAVEFORM_AREA.initialPlayheadX);

  // 右上角 MicroEyebrow 在镜头推近后（52f 起）轻柔浮现
  const eyebrowOpacity = interpolate(frame, [50, 72], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeStandard,
  });

  // 扫场亮线透明度：开场即亮，扫完 2f 淡出
  const sweepLineOpacity = sweepDone
    ? 0
    : interpolate(frame, [0, 4, sweepDuration - 2, sweepDuration + 1], [0.2, 0.9, 0.85, 0], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      });

  return (
    <AbsoluteFill style={{ backgroundColor: STUDIO.canvas }}>
      {/* 暖纸底层：仅在扫场期间存在，扫完后卸载以保真静止与性能 */}
      {!sweepDone ? (
        <AbsoluteFill style={{ backgroundColor: EDITORIAL.canvas }}>
          <Img
            src={staticFile('textures/library-editorial.png')}
            style={{ width: 1920, height: 1080, display: 'block', opacity: 0.94 }}
          />
          <AbsoluteFill
            style={{
              backgroundColor: 'rgba(248, 245, 238, 0.14)',
            }}
          />
        </AbsoluteFill>
      ) : null}

      {/* Studio 深海暗场精听播放器（扫场阶段带 15° 斜边 clip-path） */}
      <AbsoluteFill
        style={{
          clipPath: sweepDone ? undefined : clipPoly,
          transform: `scale(${settleScale})`,
          transformOrigin: '50% 50%',
        }}
      >
        <PageCam
          src="textures/player-studio.png"
          pageW={1920}
          pageH={1080}
          keys={camKeys}
          backgroundColor={STUDIO.canvas}
        >
          {/* 声波区精准对齐的琥珀金已播微光律动（极克制 screen 叠加，不遮挡真实波形） */}
          <div
            style={{
              position: 'absolute',
              left: WAVEFORM_AREA.initialPlayheadX,
              top: WAVEFORM_AREA.top,
              width: activeSpanW,
              height: WAVEFORM_AREA.height,
              opacity: playheadOpacity * (0.14 + 0.12 * smoothEnv),
              background:
                'linear-gradient(90deg, rgba(245, 158, 11, 0.06) 0%, rgba(245, 158, 11, 0.34) 88%, rgba(251, 191, 36, 0.55) 100%)',
              mixBlendMode: 'screen',
              pointerEvents: 'none',
            }}
          />

          {/* 真实声波区 2px 琥珀金动态播放头与微弱光晕 */}
          <div
            style={{
              position: 'absolute',
              left: playheadX - 1,
              top: WAVEFORM_AREA.top - 4,
              width: 2,
              height: WAVEFORM_AREA.height + 8,
              opacity: playheadOpacity,
              backgroundColor: STUDIO.accentLight,
              boxShadow: `0 0 ${10 + 8 * smoothEnv}px rgba(245, 158, 11, 0.72), 0 0 24px rgba(245, 158, 11, 0.32)`,
              borderRadius: 1,
              pointerEvents: 'none',
            }}
          />
        </PageCam>
      </AbsoluteFill>

      {/* 15° 斜向柔光切边线（仅扫场期间渲染） */}
      {!sweepDone && sweepLineOpacity > 0.005 ? (
        <svg
          width={1920}
          height={1080}
          viewBox="0 0 1920 1080"
          style={{
            position: 'absolute',
            inset: 0,
            opacity: sweepLineOpacity,
            pointerEvents: 'none',
          }}
        >
          <defs>
            <filter id="s3-sweep-glow" x="-20%" y="-5%" width="140%" height="110%">
              <feGaussianBlur stdDeviation="8" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <line
            x1={edgeX}
            y1={0}
            x2={edgeX - slantPx}
            y2={1080}
            stroke={STUDIO.accentGlow}
            strokeWidth={3}
            filter="url(#s3-sweep-glow)"
          />
        </svg>
      ) : null}

      {/* 右上留白区极简 MicroEyebrow（羽毛级径向深海暗场柔化背板，绝无黑框胶囊） */}
      <div
        style={{
          position: 'absolute',
          right: 64,
          top: 68,
          padding: '24px 28px 28px 44px',
          background:
            'radial-gradient(ellipse 95% 95% at 70% 45%, rgba(11, 17, 28, 0.92) 48%, rgba(11, 17, 28, 0) 100%)',
          opacity: eyebrowOpacity,
          pointerEvents: 'none',
        }}
      >
        <MicroEyebrow
          kicker="LIGHTS OFF · STUDIO MODE"
          title="进卷关灯 · 录音棚暗场精听"
          mode="studio"
          align="right"
          accentColor={STUDIO.accent}
          delay={52}
        />
      </div>
    </AbsoluteFill>
  );
};
