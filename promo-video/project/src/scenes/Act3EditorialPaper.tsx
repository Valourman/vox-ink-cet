import React from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { EASE, fadeEnvelope, lerp, progress, revealStyle } from '../lib/motion';
import { PageCam4K } from '../lib/PageCam4K';
import { UIFrame4K } from '../lib/UIFrame4K';
import { EDITORIAL, FONTS, SAFE_4K, STUDIO, TYPE_4K } from '../theme';

export const ACT3_DEFAULTS = {
  duration: 288,
  introEyebrow: 'EDITORIAL PAPER',
  introTitle: '墨 · 出版级纸墨阅读',
  readingEyebrow: 'READING & LEXICON',
  readingTitleLine1: '双栏精读',
  readingTitleLine2: '离线瞬查',
  metric1Num: '147 套',
  metric1Text: '完整阅读理解真题 · 4,410 题',
  metric2Num: '64,500',
  metric2Text: '离线通用词条 · 划词即查',
  annotEyebrow: 'ANNOTATIONS & TRANSLATION',
  annotTitle: '4 色跨模块批注  ·  逐段双语译文',
  ambientSrc: 'ambient/03_editorial_ink_desk.png',
  readingSplitSrc: 'textures/reading-split.png',
  readingAnnotSrc: 'textures/reading-annotated.png',
  /** 精准锁定 conventionally 离线划词查词浮卡，同时干净避开左侧导航栏零半截残字 */
  dictFocusCx: 1840,
  dictFocusCy: 1220,
};

export type Act3Props = Partial<typeof ACT3_DEFAULTS>;

export const Act3EditorialPaper: React.FC<Act3Props> = (incoming) => {
  const props = { ...ACT3_DEFAULTS, ...incoming };
  const frame = useCurrentFrame();

  // 3A（0–60f，覆盖 seg3_c1「回到纸墨之间」）：书页柔和向右展开回暖转场
  const revealWipe = progress(frame, 0, 20, EASE.cinema);
  const introOpacity = fadeEnvelope(frame, 4, 20, 46, 62);
  const ambientScale = lerp(1.0, 1.055, progress(frame, 0, 64, EASE.cinema));

  // 3B（52–190f，覆盖 seg3_c2 147套双栏精读 + seg3_c3 离线瞬查）：
  const splitOpacity = fadeEnvelope(frame, 52, 70, 174, 190);
  const splitY = lerp(42, 0, progress(frame, 52, 76, EASE.apple));
  const splitFrameScale = lerp(0.994, 1.012, progress(frame, 52, 114, EASE.cinema));

  // 3C（178–288f，覆盖 seg3_c4 四色批注沉淀思考）：4 色批注宽画幅外层轻缓推进（内部 zoom=1.0 四边完整零裁切）
  const annotOpacity = fadeEnvelope(frame, 178, 196, props.duration - 12, props.duration);
  const annotScale = lerp(0.99, 1.016, progress(frame, 178, 288, EASE.cinema));

  return (
    <AbsoluteFill style={{ backgroundColor: STUDIO.canvas, overflow: 'hidden' }}>
      {/* 书页回暖擦除层：从左至右柔和展开 Editorial 暖纸白 */}
      <AbsoluteFill
        style={{
          backgroundColor: EDITORIAL.canvas,
          clipPath: `inset(0 ${((1 - revealWipe) * 100).toFixed(2)}% 0 0)`,
        }}
      >
        {/* 3A：棉纸与普鲁士蓝水墨氛围过场 */}
        {introOpacity > 0.005 && (
          <AbsoluteFill style={{ opacity: introOpacity }}>
            <Img
              src={staticFile(props.ambientSrc)}
              style={{
                width: 3840,
                height: 2160,
                objectFit: 'cover',
                transform: `scale(${ambientScale})`,
                transformOrigin: '55% 45%',
              }}
            />
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background:
                  'radial-gradient(ellipse 64% 58% at 60% 42%, rgba(248, 245, 238, 0.14) 0%, rgba(248, 245, 238, 0.02) 72%, rgba(248, 245, 238, 0) 100%)',
              }}
            />
            {/* 精准落于中右上暖棉纸留白区（x 36%–86%, y 12%–74%），与左下钢笔普鲁士蓝水墨对角呼应 */}
            <AbsoluteFill
              style={{
                justifyContent: 'center',
                alignItems: 'center',
                paddingLeft: 860,
                paddingRight: 260,
                paddingBottom: 240,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 32,
                  textAlign: 'center',
                }}
              >
                <div
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 58,
                    fontWeight: 600,
                    letterSpacing: '0.26em',
                    color: EDITORIAL.accent,
                    ...revealStyle(frame, 8, 16, 20),
                  }}
                >
                  {props.introEyebrow}
                </div>
                <div
                  style={{
                    fontFamily: FONTS.serifCN,
                    fontSize: 140,
                    fontWeight: 500,
                    letterSpacing: '0.14em',
                    color: EDITORIAL.ink,
                    textShadow: '0 4px 30px rgba(248, 245, 238, 0.85)',
                    ...revealStyle(frame, 14, 18, 28),
                  }}
                >
                  {props.introTitle}
                </div>
              </div>
            </AbsoluteFill>
          </AbsoluteFill>
        )}

        {/* 3B：左文右画双栏精读与离线查词推进 */}
        {splitOpacity > 0.005 && (
          <AbsoluteFill
            style={{
              opacity: splitOpacity,
              transform: `translate3d(0, ${splitY}px, 0)`,
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingLeft: SAFE_4K.padX,
              paddingRight: 180,
              paddingBottom: 140,
            }}
          >
            {/* 左侧出版物留白栏 */}
            <div style={{ width: 920, display: 'flex', flexDirection: 'column', gap: 58 }}>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 26,
                  ...revealStyle(frame, 54, 20, 24),
                }}
              >
                <div
                  style={{
                    width: 76,
                    height: 4,
                    backgroundColor: EDITORIAL.accent,
                    borderRadius: 2,
                  }}
                />
                <div
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 50,
                    fontWeight: 600,
                    letterSpacing: '0.2em',
                    color: EDITORIAL.accent,
                  }}
                >
                  {props.readingEyebrow}
                </div>
                <div
                  style={{
                    fontFamily: FONTS.serifCN,
                    fontSize: TYPE_4K.sectionTitle,
                    fontWeight: 500,
                    lineHeight: 1.24,
                    letterSpacing: '0.06em',
                    color: EDITORIAL.ink,
                  }}
                >
                  {props.readingTitleLine1}
                  <br />
                  {props.readingTitleLine2}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 44 }}>
                {[
                  { num: props.metric1Num, text: props.metric1Text, start: 68 },
                  { num: props.metric2Num, text: props.metric2Text, start: 86 },
                ].map((m, idx) => (
                  <div
                    key={idx}
                    style={{
                      borderTop: `2px solid ${EDITORIAL.line}`,
                      paddingTop: 30,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 12,
                      ...revealStyle(frame, m.start, 20, 22),
                    }}
                  >
                    <div
                      style={{
                        fontFamily: FONTS.display,
                        fontSize: 96,
                        lineHeight: 1.05,
                        color: EDITORIAL.accent,
                        letterSpacing: '0.02em',
                      }}
                    >
                      {m.num}
                    </div>
                    <div
                      style={{
                        fontFamily: FONTS.sans,
                        fontSize: 52,
                        fontWeight: 400,
                        color: EDITORIAL.ink2,
                      }}
                    >
                      {m.text}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* 右侧原生 4K 双栏阅读 + 查词浮卡推进（前段 zoom=1.0 完整展全景，后段丝滑推近避开左侧栏聚焦查词卡） */}
            <div style={{ transform: `scale(${splitFrameScale.toFixed(4)})` }}>
              <UIFrame4K width={2440} height={1372} tone="editorial" radius={28}>
                <PageCam4K
                  src={props.readingSplitSrc}
                  viewportW={2440}
                  viewportH={1372}
                  frame={frame}
                  backgroundColor={EDITORIAL.canvas}
                  keys={[
                    { frame: 52, cx: 1920, cy: 1080, zoom: 1.0 },
                    { frame: 114, cx: 1920, cy: 1080, zoom: 1.0 },
                    {
                      frame: 148,
                      cx: props.dictFocusCx,
                      cy: props.dictFocusCy,
                      zoom: 1.48,
                    },
                    {
                      frame: 190,
                      cx: props.dictFocusCx,
                      cy: props.dictFocusCy,
                      zoom: 1.52,
                    },
                  ]}
                />
              </UIFrame4K>
            </div>
          </AbsoluteFill>
        )}

        {/* 3C：4 色跨模块文本高亮批注宽画幅平滑巡航 */}
        {annotOpacity > 0.005 && (
          <AbsoluteFill
            style={{
              opacity: annotOpacity,
              transform: `scale(${annotScale})`,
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
                alignItems: 'center',
                marginBottom: 42,
                ...revealStyle(frame, 180, 20, 20),
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
                {/* 严格匹配实机 4 色批注（琥珀 / 蔷薇 / 青碧 / 紫罗兰） */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  {['#D97706', '#D84B78', '#159A82', '#7C5CBF'].map((hex, i) => (
                    <div
                      key={i}
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: '50%',
                        backgroundColor: hex,
                        opacity: 0.88,
                      }}
                    />
                  ))}
                </div>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 50,
                    fontWeight: 600,
                    letterSpacing: '0.18em',
                    color: EDITORIAL.accent,
                  }}
                >
                  {props.annotEyebrow}
                </span>
              </div>
              <span
                style={{
                  fontFamily: FONTS.sans,
                  fontSize: 58,
                  fontWeight: 500,
                  color: EDITORIAL.ink,
                }}
              >
                {props.annotTitle}
              </span>
            </div>

            <UIFrame4K width={2960} height={1665} tone="editorial" radius={28}>
              <PageCam4K
                src={props.readingAnnotSrc}
                viewportW={2960}
                viewportH={1665}
                frame={frame}
                backgroundColor={EDITORIAL.canvas}
                keys={[
                  { frame: 178, cx: 1920, cy: 1080, zoom: 1.0 },
                  { frame: 288, cx: 1920, cy: 1080, zoom: 1.0 },
                ]}
              />
            </UIFrame4K>
          </AbsoluteFill>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
