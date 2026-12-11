import React from 'react';
import {
  AbsoluteFill,
  Easing,
  interpolate,
} from 'remotion';
import { DeviceFrame } from '../lib/DeviceFrame';
import { MicroEyebrow } from '../lib/MicroEyebrow';
import { PageCam } from '../lib/PageCam';
import { DARK_INK } from '../theme';
import { useFrame30 } from '../timeline';

/**
 * S7_CraftDetails (B67–B72, 180f @ 60fps / 90f @ 30fps, 3.0s)
 * Act 5：Ctrl+K 全科瞬搜 / Alt+P 圈点画笔 / 环境白噪音混音器 · 3 拍工艺快切
 */
export const S7_CraftDetails: React.FC<{ duration?: number }> = () => {
  const f = useFrame30();
  const easeOut = Easing.bezier(0.22, 0.61, 0.36, 1);

  // 三拍切分（对齐 sfxTimeline: f0, f27, f54）
  const activeBeat: 1 | 2 | 3 = f < 27 ? 1 : f < 54 ? 2 : 3;

  // 通用每拍入场微稳态（干净利落不晃眼）
  const beatLocalF = activeBeat === 1 ? f : activeBeat === 2 ? f - 27 : f - 54;
  const beatOpacity = interpolate(beatLocalF, [0, 5], [0.4, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  return (
    <AbsoluteFill style={{ backgroundColor: DARK_INK.canvas, overflow: 'hidden' }}>
      {/* 极微深墨中心光晕 */}
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(ellipse 68% 58% at 50% 45%, rgba(107, 166, 232, 0.08) 0%, rgba(19, 17, 14, 0) 72%)',
          pointerEvents: 'none',
        }}
      />

      {/* 主实机视口（1536x864 完整 16:9，底部留出 176px 纯净 DarkInk 留白） */}
      <AbsoluteFill
        style={{
          padding: '40px 192px 176px',
          justifyContent: 'flex-start',
          alignItems: 'center',
          opacity: beatOpacity,
        }}
      >
        <DeviceFrame width={1536} height={864} borderRadius={18} mode="darkInk">
          <div
            style={{
              width: 1920,
              height: 1080,
              transform: 'scale(0.8)',
              transformOrigin: '0 0',
              position: 'relative',
            }}
          >
            {activeBeat === 1 ? (
              <PageCam
                src="textures/command-palette.png"
                pageW={1920}
                pageH={1080}
                backgroundColor={DARK_INK.surface}
                frame={f}
                keys={[
                  { frame: 0, cx: 960, cy: 360, zoom: 1.04 },
                  { frame: 27, cx: 960, cy: 310, zoom: 1.14 },
                ]}
              />
            ) : null}

            {activeBeat === 2 ? (
              <PageCam
                src="textures/brush-overlay.png"
                pageW={1920}
                pageH={1080}
                backgroundColor={DARK_INK.surface}
                frame={f - 27}
                keys={[
                  { frame: 0, cx: 920, cy: 520, zoom: 1.04 },
                  { frame: 27, cx: 880, cy: 500, zoom: 1.1 },
                ]}
              />
            ) : null}

            {activeBeat === 3 ? (
              <PageCam
                src="textures/ambient-mixer.png"
                pageW={1920}
                pageH={1080}
                backgroundColor={DARK_INK.surface}
                frame={f - 54}
                keys={[
                  { frame: 0, cx: 1180, cy: 360, zoom: 1.08 },
                  { frame: 24, cx: 1220, cy: 340, zoom: 1.14 },
                  { frame: 36, cx: 1220, cy: 340, zoom: 1.14 },
                ]}
              />
            ) : null}
          </div>
        </DeviceFrame>
      </AbsoluteFill>

      {/* 底部留白区：快捷键 + 工艺说明（绝不压窗） */}
      <div
        style={{
          position: 'absolute',
          left: 192,
          right: 192,
          bottom: 24,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          pointerEvents: 'none',
        }}
      >
        {activeBeat === 1 ? (
          <MicroEyebrow
            key="beat-1"
            kicker="CTRL + K"
            title="全科真题与词库瞬搜"
            mode="darkInk"
            delay={0}
          />
        ) : activeBeat === 2 ? (
          <MicroEyebrow
            key="beat-2"
            kicker="ALT + P"
            title="全屏圈点批注画笔"
            mode="darkInk"
            delay={27}
          />
        ) : (
          <MicroEyebrow
            key="beat-3"
            kicker="AMBIENT MIXER"
            title="专注声场 · 多轨白噪音混音"
            mode="darkInk"
            delay={54}
          />
        )}

        {/* 极简三拍进度指示（1px 细线，克制高级） */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            paddingBottom: 12,
          }}
        >
          {[1, 2, 3].map((step) => (
            <div
              key={step}
              style={{
                width: step === activeBeat ? 48 : 20,
                height: 3,
                borderRadius: 2,
                backgroundColor:
                  step === activeBeat ? DARK_INK.accent : DARK_INK.line,
              }}
            />
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};
