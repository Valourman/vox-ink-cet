import React, { useMemo } from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { EASE, clamp01, fadeEnvelope, lerp, mulberry32, progress, revealStyle } from '../lib/motion';
import { PageCam4K } from '../lib/PageCam4K';
import { UIFrame4K } from '../lib/UIFrame4K';
import { EDITORIAL, FONTS, SAFE_4K, STUDIO, TYPE_4K } from '../theme';

export const ACT2_DEFAULTS = {
  duration: 288,
  introEyebrow: 'STUDIO CONSOLE',
  introTitleLine1: '声 · 录音棚暗场',
  introTitleLine2: '沉浸精听空间',
  playerEyebrow: 'STUDIO LISTENING',
  playerTitleLine1: '声波与原文',
  playerTitleLine2: '逐句联动',
  playerBullet1Num: '86 套',
  playerBullet1Text: '历年四六级听力真题',
  playerBullet2Num: 'A–B 循环',
  playerBullet2Text: '卡壳句足迹与复听',
  playerBullet3Num: '逐句跟读',
  playerBullet3Text: '实时电平与原音对比',
  drillEyebrow: 'SECTION A / B / C',
  drillTitle: '645 篇听力专项与学术讲座速记板',
  ambientSrc: 'ambient/02_dark_studio_amber.png',
  playerSrc: 'textures/player-studio.png',
  drillSrc: 'textures/section-drill-studio.png',
  /** 精准聚焦左栏琥珀波形 + 当前双语高亮句 + v0.5.0 ShadowingBar 跟读工作条（严格位于左安全边界内零黑边） */
  playerFocusCx: 1418,
  playerFocusCy: 980,
};

export type Act2Props = Partial<typeof ACT2_DEFAULTS>;

export const Act2StudioAudio: React.FC<Act2Props> = (incoming) => {
  const props = { ...ACT2_DEFAULTS, ...incoming };
  const frame = useCurrentFrame();

  // 47 根克制优雅的琥珀声波条（确定性随机权重，无廉价闪烁）
  const waveBars = useMemo(() => {
    const rng = mulberry32(20260502);
    const count = 47;
    const mid = (count - 1) / 2;
    return Array.from({ length: count }, (_, idx) => {
      const dist = Math.abs(idx - mid) / mid;
      const bell = Math.cos(dist * Math.PI * 0.5) ** 1.65;
      const weight = 0.28 + 0.72 * bell * (0.55 + rng() * 0.45);
      return {
        idx,
        weight,
        phase: idx * 0.34 + rng() * 0.8,
        speed: 0.11 + rng() * 0.04,
      };
    });
  }, []);

  // 2A（0–94f，8.0s–11.9s，覆盖 seg2_c1「进入精听暗场，光线自然沉静」）：招牌「进卷关灯」View Transition Morph
  const lightsOffP = progress(frame, 0, 22, EASE.cinema);
  const introOpacity = fadeEnvelope(frame, 6, 24, 76, 94);
  const ambientScale = lerp(1.0, 1.06, progress(frame, 0, 96, EASE.cinema));
  const waveMorphOut = progress(frame, 72, 94, EASE.apple);
  const waveScaleY = lerp(1, 0.22, waveMorphOut);
  const waveTranslateY = lerp(0, 120, waveMorphOut);

  const introEyebrowRev = revealStyle(frame, 12, 18, 22);
  const introTitleRev = revealStyle(frame, 20, 22, 34);

  // 2B（82–224f，11.4s–17.3s，覆盖 seg2_c2 + seg2_c3 前段）：Studio 精听播放器（左文右画，克制大留白）
  const playerOpacity = fadeEnvelope(frame, 82, 100, 208, 224);
  const playerSlideX =
    lerp(60, 0, progress(frame, 82, 108, EASE.apple)) +
    lerp(0, -140, progress(frame, 206, 226, EASE.cinema));

  // 2C（212–288f，16.8s–20.0s）：Section A/B/C 听力专项工作台平滑水平推镜（内部 zoom=1.0 四边完整）
  const drillOpacity = fadeEnvelope(frame, 212, 230, props.duration - 12, props.duration);
  const drillSlideX = lerp(160, 0, progress(frame, 212, 238, EASE.apple));
  const drillFrameScale = lerp(0.992, 1.016, progress(frame, 212, 288, EASE.cinema));

  return (
    <AbsoluteFill style={{ backgroundColor: STUDIO.canvas, overflow: 'hidden' }}>
      {/* 极短暂承接 Act 1 的暖纸底色，使径向关灯过渡如真实 App View Transition 般丝滑 */}
      {lightsOffP < 0.995 && (
        <AbsoluteFill
          style={{
            backgroundColor: EDITORIAL.canvas,
            opacity: 1 - lightsOffP,
          }}
        />
      )}

      {/* 径向柔焦「关灯」暗幕扩张 */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 50%, ${STUDIO.canvas} ${lerp(
            18,
            120,
            lightsOffP,
          ).toFixed(1)}%, rgba(11, 17, 28, ${clamp01(lightsOffP * 1.15).toFixed(3)}) 100%)`,
          opacity: clamp01(lightsOffP * 1.4),
        }}
      />

      {/* 2A：深色录音棚材质氛围 + 呼吸琥珀声波 */}
      {introOpacity > 0.005 && (
        <AbsoluteFill style={{ opacity: introOpacity }}>
          <Img
            src={staticFile(props.ambientSrc)}
            style={{
              width: 3840,
              height: 2160,
              objectFit: 'cover',
              transform: `scale(${ambientScale})`,
              transformOrigin: '50% 50%',
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background:
                'linear-gradient(90deg, rgba(11, 17, 28, 0.04) 0%, rgba(11, 17, 28, 0.12) 48%, rgba(8, 13, 19, 0.42) 72%, rgba(8, 13, 19, 0.56) 100%)',
            }}
          />

          {/* 非对称电影构图：左侧保留胡桃木栅与琥珀光斑呼吸，右侧纯净墨海暗部承载标题与声波 */}
          <AbsoluteFill
            style={{
              justifyContent: 'center',
              alignItems: 'flex-start',
              paddingLeft: 1980,
              paddingRight: 200,
              paddingBottom: 120,
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                gap: 56,
                width: 1640,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  gap: 28,
                }}
              >
                <div
                  style={{
                    width: 84,
                    height: 4,
                    backgroundColor: STUDIO.accent,
                    borderRadius: 2,
                    ...introEyebrowRev,
                  }}
                />
                <div
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 56,
                    fontWeight: 600,
                    letterSpacing: '0.24em',
                    color: STUDIO.accentLight,
                    ...introEyebrowRev,
                  }}
                >
                  {props.introEyebrow}
                </div>
                <div
                  style={{
                    fontFamily: FONTS.serifCN,
                    fontSize: 122,
                    fontWeight: 500,
                    lineHeight: 1.24,
                    letterSpacing: '0.08em',
                    color: STUDIO.ink,
                    textShadow: '0 8px 40px rgba(4, 8, 16, 0.65)',
                    ...introTitleRev,
                  }}
                >
                  {props.introTitleLine1}
                  <br />
                  {props.introTitleLine2}
                </div>
              </div>

              {/* 程序化琥珀流金呼吸声波（与右侧暗部留白严丝合缝，后段收敛形变接入播放器） */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'flex-start',
                  gap: 18,
                  height: 250,
                  transform: `translate3d(0, ${waveTranslateY}px, 0) scaleY(${waveScaleY})`,
                  opacity: progress(frame, 14, 34, EASE.apple),
                }}
              >
                {waveBars.slice(4, 43).map((bar) => {
                  const wave = 0.56 + 0.44 * Math.sin(frame * bar.speed + bar.phase);
                  const h = Math.max(16, Math.round(bar.weight * wave * 230));
                  const isPeak = bar.weight > 0.68;
                  return (
                    <div
                      key={bar.idx}
                      style={{
                        width: 13,
                        height: h,
                        borderRadius: 999,
                        background: isPeak
                          ? 'linear-gradient(180deg, #FFE59E 0%, #FBBF24 46%, #D97706 100%)'
                          : 'linear-gradient(180deg, rgba(251, 191, 36, 0.72) 0%, rgba(245, 158, 11, 0.40) 100%)',
                        boxShadow: isPeak ? '0 0 24px rgba(245, 158, 11, 0.42)' : undefined,
                      }}
                    />
                  );
                })}
              </div>
            </div>
          </AbsoluteFill>
        </AbsoluteFill>
      )}

      {/* 2B：Studio 精听播放器（左文右画，3D 轻微侧角优雅回正推进） */}
      {playerOpacity > 0.005 && (
        <AbsoluteFill
          style={{
            opacity: playerOpacity,
            transform: `translate3d(${playerSlideX}px, 0, 0)`,
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingLeft: SAFE_4K.padX,
            paddingRight: 180,
            paddingBottom: 140,
          }}
        >
          {/* 左栏：大面积暗场留白排版 */}
          <div
            style={{
              width: 920,
              display: 'flex',
              flexDirection: 'column',
              gap: 52,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 26, ...revealStyle(frame, 88, 20, 24) }}>
              <div style={{ width: 76, height: 4, backgroundColor: STUDIO.accent, borderRadius: 2 }} />
              <div
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 50,
                  fontWeight: 600,
                  letterSpacing: '0.2em',
                  color: STUDIO.accentLight,
                }}
              >
                {props.playerEyebrow}
              </div>
              <div
                style={{
                  fontFamily: FONTS.serifCN,
                  fontSize: TYPE_4K.sectionTitle,
                  fontWeight: 500,
                  lineHeight: 1.24,
                  letterSpacing: '0.06em',
                  color: STUDIO.ink,
                }}
              >
                {props.playerTitleLine1}
                <br />
                {props.playerTitleLine2}
              </div>
            </div>

            {/* 三行极简细线指标 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 38 }}>
              {[
                { num: props.playerBullet1Num, text: props.playerBullet1Text, start: 100 },
                { num: props.playerBullet2Num, text: props.playerBullet2Text, start: 118 },
                { num: props.playerBullet3Num, text: props.playerBullet3Text, start: 136 },
              ].map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    borderTop: `2px solid ${STUDIO.line}`,
                    paddingTop: 28,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    ...revealStyle(frame, item.start, 18, 20),
                  }}
                >
                  <div
                    style={{
                      fontFamily: FONTS.sans,
                      fontSize: 66,
                      fontWeight: 600,
                      color: STUDIO.accentLight,
                      letterSpacing: '0.02em',
                    }}
                  >
                    {item.num}
                  </div>
                  <div
                    style={{
                      fontFamily: FONTS.sans,
                      fontSize: 52,
                      fontWeight: 400,
                      color: STUDIO.ink2,
                      letterSpacing: '0.03em',
                    }}
                  >
                    {item.text}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 右栏：原生 4K Studio 精听播放器实机画框 */}
          <UIFrame4K width={2440} height={1372} tone="studio" radius={28}>
            <PageCam4K
              src={props.playerSrc}
              viewportW={2440}
              viewportH={1372}
              frame={frame}
              backgroundColor={STUDIO.canvas}
              keys={[
                { frame: 82, cx: 1920, cy: 1080, zoom: 1.0, rotY: 4.5, persp: 3200 },
                { frame: 122, cx: 1920, cy: 1080, zoom: 1.03, rotY: 0, persp: 3200 },
                {
                  frame: 174,
                  cx: props.playerFocusCx,
                  cy: props.playerFocusCy,
                  zoom: 1.36,
                  rotY: 0,
                  persp: 3200,
                },
                {
                  frame: 224,
                  cx: lerp(props.playerFocusCx, 1560, 0.35),
                  cy: lerp(props.playerFocusCy, 1020, 0.35),
                  zoom: 1.24,
                  rotY: 0,
                  persp: 3200,
                },
              ]}
            />
          </UIFrame4K>
        </AbsoluteFill>
      )}

      {/* 2C：Section A/B/C 听力专项精听工作台（宽画幅正视平滑推镜） */}
      {drillOpacity > 0.005 && (
        <AbsoluteFill
          style={{
            opacity: drillOpacity,
            transform: `translate3d(${drillSlideX}px, 0, 0)`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            paddingTop: 112,
          }}
        >
          <div
            style={{
              width: 2960,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              marginBottom: 42,
              ...revealStyle(frame, 218, 18, 22),
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
              <div style={{ width: 44, height: 3, backgroundColor: STUDIO.accent, borderRadius: 2 }} />
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 52,
                  fontWeight: 600,
                  letterSpacing: '0.18em',
                  color: STUDIO.accentLight,
                }}
              >
                {props.drillEyebrow}
              </span>
            </div>
            <span
              style={{
                fontFamily: FONTS.sans,
                fontSize: 58,
                fontWeight: 500,
                color: STUDIO.ink,
                letterSpacing: '0.04em',
              }}
            >
              {props.drillTitle}
            </span>
          </div>

          <div style={{ transform: `scale(${drillFrameScale.toFixed(4)})` }}>
            <UIFrame4K width={2960} height={1665} tone="studio" radius={28}>
              <PageCam4K
                src={props.drillSrc}
                viewportW={2960}
                viewportH={1665}
                frame={frame}
                backgroundColor={STUDIO.canvas}
                keys={[
                  { frame: 212, cx: 1920, cy: 1080, zoom: 1.0 },
                  { frame: 288, cx: 1920, cy: 1080, zoom: 1.0 },
                ]}
              />
            </UIFrame4K>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
