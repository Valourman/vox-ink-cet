import React from 'react';
import { AbsoluteFill, Easing, interpolate } from 'remotion';
import { EditorialCard } from '../lib/EditorialCard';
import { MicroEyebrow } from '../lib/MicroEyebrow';
import { PageCam, type CamKey } from '../lib/PageCam';
import { STUDIO } from '../theme';
import { useFrame30 } from '../timeline';

/**
 * S4: Act 2 Section A/B/C 听力专项精听工作台（B29–B37，1044–1332f @ 60fps = 144f @ 30fps，4.8s）
 * - 0–36f (1.2s): 短促暗场排版过渡字卡 ("Section A / B / C" · Focused Listening)
 * - 30–38f (8f): 平滑交叉淡化切入 v0.4.2 专项工作台，避免纯黑闪帧
 * - 30–116f: Q6 侧向水平掠过/推进（CSS zoom 保持文字锐利可读），串联长对话/信号词/速记板
 * - 116–144f (0.93s >= 0.6s): 末尾完全静止呼吸
 */
export const S4_SectionDrill: React.FC<{ duration?: number }> = () => {
  const frame = useFrame30();
  const easeStandard = Easing.bezier(0.22, 0.61, 0.36, 1);

  // 短促暗场字卡（0–38f）与实机画面（30–144f）做 8f 交叉淡化，杜绝纯黑闪帧
  const cardOpacity = interpolate(frame, [28, 38], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeStandard,
  });

  const stageOpacity = interpolate(frame, [30, 38], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeStandard,
  });

  // 克制水平掠过/推进（全程含 rotY/rotX，PageCam 走 CSS zoom 抗模糊路径）
  const camKeys: CamKey[] = [
    { frame: 30, cx: 560, cy: 560, zoom: 1.28, rotY: 5.5, rotX: 1.8, persp: 1500 },
    { frame: 76, cx: 920, cy: 520, zoom: 1.2, rotY: 2.5, rotX: 1.0, persp: 1500 },
    { frame: 116, cx: 960, cy: 540, zoom: 1.02, rotY: 0, rotX: 0, persp: 1500 },
    { frame: 144, cx: 960, cy: 540, zoom: 1.02, rotY: 0, rotX: 0, persp: 1500 },
  ];

  // 右下角 MicroEyebrow 在掠过后段稳稳浮现
  const eyebrowOpacity = interpolate(frame, [62, 80], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeStandard,
  });

  return (
    <AbsoluteFill style={{ backgroundColor: STUDIO.canvas }}>
      {/* 后段：v0.4.2 听力专项精听工作台 */}
      {frame >= 30 ? (
        <AbsoluteFill style={{ opacity: stageOpacity }}>
          <PageCam
            src="textures/section-drill-studio.png"
            pageW={1920}
            pageH={1080}
            keys={camKeys}
            backgroundColor={STUDIO.canvas}
          />

          {/* 左下留白区：克制 MicroEyebrow 点出信号词与速记板 */}
          <div
            style={{
              position: 'absolute',
              left: 64,
              bottom: 64,
              padding: '28px 42px 24px 28px',
              background:
                'radial-gradient(ellipse 95% 95% at 30% 60%, rgba(11, 17, 28, 0.92) 48%, rgba(11, 17, 28, 0) 100%)',
              opacity: eyebrowOpacity,
              pointerEvents: 'none',
            }}
          >
            <MicroEyebrow
              kicker="SECTION A / B / C · DRILL"
              title="信号词追踪 · 实时速记板"
              mode="studio"
              align="left"
              accentColor={STUDIO.accent}
              delay={64}
            />
          </div>
        </AbsoluteFill>
      ) : null}

      {/* 前段：1.2s 短促暗场排版过渡字卡 */}
      {frame <= 38 ? (
        <AbsoluteFill style={{ opacity: cardOpacity }}>
          <EditorialCard
            mode="studio"
            eyebrow="FOCUSED LISTENING"
            title="分题型专项精听工作台"
            italicAccent="Section A / B / C · Focused Listening"
            delay={0}
          />
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};
