import React, { useMemo } from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { EASE, clamp01, fadeEnvelope, lerp, mulberry32, progress, revealStyle } from '../lib/motion';
import { PageCam4K } from '../lib/PageCam4K';
import { UIFrame4K } from '../lib/UIFrame4K';
import { EDITORIAL, FONTS, SAFE_4K, TYPE_4K } from '../theme';

export const ACT1_DEFAULTS = {
  duration: 192,
  eyebrow: 'VOX & INK  ·  v0.5.0',
  heroEnglish: 'A QUIETER WAY TO LEARN.',
  heroChinese: '声墨四六级 · 全科真题桌面精研',
  libraryLabelLeft: 'EDITORIAL LISTENING',
  libraryLabelRight: '86 套历年听力  ·  纯本地离线  ·  零弹窗',
  ambientSrc: 'ambient/01_warm_paper_light.png',
  librarySrc: 'textures/library-editorial.png',
};

export type Act1Props = Partial<typeof ACT1_DEFAULTS>;

export const Act1Opening: React.FC<Act1Props> = (incoming) => {
  const props = { ...ACT1_DEFAULTS, ...incoming };
  const frame = useCurrentFrame();

  // 确定性清晨暖光微尘（极克制，14 颗低透明散景微尘）
  const motes = useMemo(() => {
    const rng = mulberry32(20260501);
    return Array.from({ length: 14 }, () => ({
      x: 420 + rng() * 3000,
      y: 260 + rng() * 1440,
      r: 4 + rng() * 9,
      vx: 10 + rng() * 24,
      vy: -6 - rng() * 16,
      alpha: 0.1 + rng() * 0.16,
      phase: rng() * Math.PI * 2,
    }));
  }, []);

  // 1A：0–116f 暖纸晨光静物缓慢推进
  const bgScale = lerp(1.0, 1.058, progress(frame, 0, 126, EASE.cinema));
  const bgTx = lerp(0, -34, progress(frame, 0, 126, EASE.cinema));
  const ambientOpacity = 1 - progress(frame, 100, 124, EASE.smooth) * 0.88;

  // 1A 标题入场与落定呼吸（f44–f98 静止呼吸 > 2.2s，满足 R1）
  const lineW = lerp(0, 112, progress(frame, 6, 26, EASE.apple));
  const titleFadeOut = 1 - progress(frame, 96, 114, EASE.smooth);
  const titleExitY = progress(frame, 96, 114, EASE.smooth) * -22;

  const eyebrowRev = revealStyle(frame, 8, 20, 26);
  const enRev = revealStyle(frame, 14, 24, 38);
  const cnRev = revealStyle(frame, 28, 24, 32);

  // 1B：f104–f192 真实 v0.5.0 Editorial 纸墨首页推入（外层画框轻缓推进，内部 1.0 四边完整零裁切）
  const libEnter = progress(frame, 104, 132, EASE.apple);
  const libOpacity = fadeEnvelope(frame, 104, 126, props.duration - 14, props.duration);
  const libY = lerp(52, 0, libEnter);
  const libFrameScale = lerp(0.992, 1.018, progress(frame, 104, 192, EASE.cinema));
  const libHeaderRev = revealStyle(frame, 112, 22, 22);

  // 尾段极柔和暗化预告 Act 2 关灯
  const preDim = progress(frame, props.duration - 12, props.duration, EASE.smooth) * 0.25;

  return (
    <AbsoluteFill style={{ backgroundColor: EDITORIAL.canvas, overflow: 'hidden' }}>
      {/* 层 1：暖纸自然光物理材质氛围图 */}
      <AbsoluteFill style={{ opacity: ambientOpacity }}>
        <Img
          src={staticFile(props.ambientSrc)}
          style={{
            width: 3840,
            height: 2160,
            objectFit: 'cover',
            transform: `translate3d(${bgTx}px, 0, 0) scale(${bgScale})`,
            transformOrigin: '55% 45%',
          }}
        />
        {/* 极克制光晕，充分保留手工棉纸真实纤维与清晨窗影 */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'radial-gradient(ellipse 72% 64% at 56% 48%, rgba(248, 245, 238, 0.14) 0%, rgba(248, 245, 238, 0.04) 72%, rgba(31, 28, 24, 0.05) 100%)',
          }}
        />
      </AbsoluteFill>

      {/* 层 2：清晨阳光空气微尘（仅 1A 显示） */}
      <svg
        width={3840}
        height={2160}
        viewBox="0 0 3840 2160"
        style={{
          position: 'absolute',
          inset: 0,
          opacity: clamp01(titleFadeOut),
          pointerEvents: 'none',
        }}
      >
        {motes.map((m, i) => {
          const t = frame / 24;
          const cx = m.x + m.vx * t;
          const cy = m.y + m.vy * t;
          const breath = 0.65 + 0.35 * Math.sin(t * 1.4 + m.phase);
          return (
            <circle
              key={i}
              cx={cx}
              cy={cy}
              r={m.r}
              fill="#FFFDF7"
              opacity={m.alpha * breath}
            />
          );
        })}
      </svg>

      {/* 层 3：1A 极简 Apple 发布会留白主标题 */}
      {titleFadeOut > 0.005 && (
        <AbsoluteFill
          style={{
            justifyContent: 'center',
            alignItems: 'center',
            paddingLeft: SAFE_4K.padX + 260,
            paddingRight: SAFE_4K.padX - 40,
            paddingBottom: 130,
            opacity: titleFadeOut,
            transform: `translate3d(0, ${titleExitY}px, 0)`,
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: 44,
            }}
          >
            {/* 普鲁士蓝极细标尺与眉标 */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 28,
                ...eyebrowRev,
              }}
            >
              <div
                style={{
                  width: lineW,
                  height: 3,
                  backgroundColor: EDITORIAL.accent,
                  borderRadius: 2,
                }}
              />
              <div
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 56,
                  fontWeight: 500,
                  letterSpacing: '0.24em',
                  color: EDITORIAL.accent,
                }}
              >
                {props.eyebrow}
              </div>
            </div>

            {/* 英文极简大标 */}
            <div
              style={{
                fontFamily: FONTS.display,
                fontSize: TYPE_4K.heroDisplay,
                fontWeight: 400,
                lineHeight: 1.06,
                letterSpacing: '0.03em',
                color: EDITORIAL.ink,
                textShadow: '0 4px 36px rgba(248, 245, 238, 0.72)',
                ...enRev,
              }}
            >
              {props.heroEnglish}
            </div>

            {/* 中文诗意副标 */}
            <div
              style={{
                fontFamily: FONTS.serifCN,
                fontSize: 108,
                fontWeight: 500,
                lineHeight: 1.3,
                letterSpacing: '0.12em',
                color: EDITORIAL.ink2,
                textShadow: '0 2px 24px rgba(248, 245, 238, 0.85)',
                ...cnRev,
              }}
            >
              {props.heroChinese}
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* 层 4：1B 真实 v0.5.0 暖纸真题库实机初见 */}
      {libOpacity > 0.005 && (
        <AbsoluteFill
          style={{
            opacity: libOpacity,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            paddingTop: 112,
          }}
        >
          {/* 极简出版物单行顶眉 */}
          <div
            style={{
              width: 2960,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              marginBottom: 42,
              ...libHeaderRev,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
              <div
                style={{
                  width: 44,
                  height: 3,
                  backgroundColor: EDITORIAL.accent,
                  borderRadius: 2,
                }}
              />
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 52,
                  fontWeight: 600,
                  letterSpacing: '0.18em',
                  color: EDITORIAL.accent,
                }}
              >
                {props.libraryLabelLeft}
              </span>
            </div>
            <span
              style={{
                fontFamily: FONTS.sans,
                fontSize: 56,
                fontWeight: 500,
                letterSpacing: '0.04em',
                color: EDITORIAL.ink2,
              }}
            >
              {props.libraryLabelRight}
            </span>
          </div>

          {/* 精装纸面画框承载原生 4K 真实首页（内部保持 zoom=1.0 四边完整，外层缓慢推进） */}
          <div style={{ transform: `translate3d(0, ${libY}px, 0) scale(${libFrameScale.toFixed(4)})` }}>
            <UIFrame4K width={2960} height={1665} tone="editorial" radius={28}>
              <PageCam4K
                src={props.librarySrc}
                viewportW={2960}
                viewportH={1665}
                frame={frame}
                backgroundColor={EDITORIAL.canvas}
                keys={[
                  { frame: 104, cx: 1920, cy: 1080, zoom: 1.0 },
                  { frame: 192, cx: 1920, cy: 1080, zoom: 1.0 },
                ]}
              />
            </UIFrame4K>
          </div>
        </AbsoluteFill>
      )}

      {/* 极微弱预暗场过渡，无硬切感 */}
      {preDim > 0.001 && (
        <AbsoluteFill
          style={{
            backgroundColor: '#0B111C',
            opacity: preDim,
            pointerEvents: 'none',
          }}
        />
      )}
    </AbsoluteFill>
  );
};
