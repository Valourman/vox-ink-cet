import React from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { EASE, fadeEnvelope, lerp, progress, revealStyle } from '../lib/motion';
import { PageCam4K } from '../lib/PageCam4K';
import { UIFrame4K } from '../lib/UIFrame4K';
import { DARK_INK, EDITORIAL, FONTS, SAFE_4K, STUDIO, TYPE_4K } from '../theme';

export const ACT4_DEFAULTS = {
  duration: 336,
  // 4A 写译与手写批改
  wtEyebrow: 'WRITING & TRANSLATION',
  wtTitleLine1: '158 套写译',
  wtTitleLine2: '扫码手写批改',
  wtSub1: '手机局域网秒拍答题纸',
  wtSub2: 'AI 逐字母转录与卷面诊断',
  // 4B 考纲词书
  vocabEyebrow: 'WORDBOOK & SRS',
  vocabTitle: '8,170 考纲核心词  ·  4 档记忆曲线  ·  多源自然发音',
  // 4C 710 全真模考
  mockEyebrow: 'MOCK EXAM  ·  710',
  mockTitle: '全真整卷硬限时考场  ·  15s 断点续考',
  // 4D 四维诊断与考期计划
  planEyebrow: 'DIAGNOSTICS & DAILY PLAN',
  planTitle: '四维能力诊断  ×  v0.5.0 考期倒推计划',
  writingOcrSrc: 'textures/writing-ocr.png',
  writingFeedbackSrc: 'textures/writing-feedback.png',
  vocabSrc: 'textures/vocab-wordbook.png',
  mockSrc: 'textures/mock-exam-studio.png',
  statsSrc: 'textures/stats-radar.png',
  studyPlanCardSrc: 'textures/study-plan-card.png',
};

export type Act4Props = Partial<typeof ACT4_DEFAULTS>;

export const Act4WorkflowSuite: React.FC<Act4Props> = (incoming) => {
  const props = { ...ACT4_DEFAULTS, ...incoming };
  const frame = useCurrentFrame();

  // 4A（0–88f，精准覆盖 seg4_c1「从一百五十八套写译与手写批改」f19–f85）：
  const wtOpacity = fadeEnvelope(frame, 0, 16, 76, 90);
  const wtSlideX = lerp(0, -140, progress(frame, 74, 90, EASE.cinema));
  const wtFrameScale = lerp(0.992, 1.016, progress(frame, 0, 88, EASE.cinema));
  const wtOcrCrossfade = progress(frame, 36, 52, EASE.smooth);

  // 4B（82–148f，精准覆盖 seg4_c2「到八千余条考纲词书记忆」f87–f140）：
  const vocabOpacity = fadeEnvelope(frame, 82, 96, 136, 150);
  const vocabSlideX =
    lerp(150, 0, progress(frame, 82, 102, EASE.apple)) +
    lerp(0, -90, progress(frame, 136, 150, EASE.cinema));
  const vocabFrameScale = lerp(0.992, 1.016, progress(frame, 82, 148, EASE.cinema));

  // 4C（140–204f，精准覆盖 seg4_c3「从七百一十分全真模考」f145–f194）：
  const mockDarkOverlay = fadeEnvelope(frame, 138, 152, 192, 206);
  const mockOpacity = fadeEnvelope(frame, 142, 156, 190, 204);
  const mockScale = lerp(0.99, 1.016, progress(frame, 142, 204, EASE.cinema));

  // 4D（196–336f，5.8s 从容覆盖 seg4_c4 + seg4_c5「四维能力诊断与考期计划，构成完整闭环」）：
  const planOpacity = fadeEnvelope(frame, 196, 214, props.duration - 14, props.duration);
  const leftCardX = lerp(-64, 0, progress(frame, 198, 228, EASE.apple));
  const rightCardX = lerp(96, 0, progress(frame, 208, 238, EASE.apple));

  return (
    <AbsoluteFill style={{ backgroundColor: EDITORIAL.canvas, overflow: 'hidden' }}>
      {/* 4A：写译工作台 & 扫码手写批改 */}
      {wtOpacity > 0.005 && (
        <AbsoluteFill
          style={{
            opacity: wtOpacity,
            transform: `translate3d(${wtSlideX}px, 0, 0)`,
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingLeft: SAFE_4K.padX,
            paddingRight: 180,
            paddingBottom: 140,
          }}
        >
          <div style={{ width: 920, display: 'flex', flexDirection: 'column', gap: 52 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 26, ...revealStyle(frame, 4, 18, 24) }}>
              <div style={{ width: 76, height: 4, backgroundColor: EDITORIAL.accent, borderRadius: 2 }} />
              <div
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 48,
                  fontWeight: 600,
                  letterSpacing: '0.18em',
                  color: EDITORIAL.accent,
                }}
              >
                {props.wtEyebrow}
              </div>
              <div
                style={{
                  fontFamily: FONTS.serifCN,
                  fontSize: TYPE_4K.sectionTitle,
                  fontWeight: 500,
                  lineHeight: 1.24,
                  color: EDITORIAL.ink,
                }}
              >
                {props.wtTitleLine1}
                <br />
                {props.wtTitleLine2}
              </div>
            </div>

            <div
              style={{
                borderTop: `2px solid ${EDITORIAL.line}`,
                paddingTop: 32,
                display: 'flex',
                flexDirection: 'column',
                gap: 20,
                ...revealStyle(frame, 16, 18, 20),
              }}
            >
              <div style={{ fontFamily: FONTS.sans, fontSize: 56, fontWeight: 500, color: EDITORIAL.ink }}>
                {props.wtSub1}
              </div>
              <div style={{ fontFamily: FONTS.sans, fontSize: 52, fontWeight: 400, color: EDITORIAL.ink2 }}>
                {props.wtSub2}
              </div>
            </div>
          </div>

          <div style={{ transform: `scale(${wtFrameScale.toFixed(4)})` }}>
            <UIFrame4K width={2440} height={1372} tone="editorial" radius={28}>
              <AbsoluteFill>
                <PageCam4K
                  src={props.writingOcrSrc}
                  viewportW={2440}
                  viewportH={1372}
                  frame={frame}
                  backgroundColor={EDITORIAL.canvas}
                  keys={[
                    { frame: 0, cx: 1920, cy: 1080, zoom: 1.0 },
                    { frame: 50, cx: 1920, cy: 1080, zoom: 1.0 },
                  ]}
                />
              </AbsoluteFill>
              {wtOcrCrossfade > 0.005 && (
                <AbsoluteFill style={{ opacity: wtOcrCrossfade }}>
                  <PageCam4K
                    src={props.writingFeedbackSrc}
                    viewportW={2440}
                    viewportH={1372}
                    frame={frame}
                    backgroundColor={EDITORIAL.canvas}
                    keys={[
                      { frame: 36, cx: 2150, cy: 1080, zoom: 1.16 },
                      { frame: 88, cx: 2150, cy: 1060, zoom: 1.19 },
                    ]}
                  />
                </AbsoluteFill>
              )}
            </UIFrame4K>
          </div>
        </AbsoluteFill>
      )}

      {/* 4B：8,170 考纲词书与 SRS 复习 */}
      {vocabOpacity > 0.005 && (
        <AbsoluteFill
          style={{
            opacity: vocabOpacity,
            transform: `translate3d(${vocabSlideX}px, 0, 0)`,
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
              ...revealStyle(frame, 86, 16, 20),
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
              <div style={{ width: 44, height: 3, backgroundColor: EDITORIAL.accent, borderRadius: 2 }} />
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 50,
                  fontWeight: 600,
                  letterSpacing: '0.18em',
                  color: EDITORIAL.accent,
                }}
              >
                {props.vocabEyebrow}
              </span>
            </div>
            <span
              style={{
                fontFamily: FONTS.sans,
                fontSize: 56,
                fontWeight: 500,
                color: EDITORIAL.ink,
              }}
            >
              {props.vocabTitle}
            </span>
          </div>

          <div style={{ transform: `scale(${vocabFrameScale.toFixed(4)})` }}>
            <UIFrame4K width={2960} height={1665} tone="editorial" radius={28}>
              <PageCam4K
                src={props.vocabSrc}
                viewportW={2960}
                viewportH={1665}
                frame={frame}
                backgroundColor={EDITORIAL.canvas}
                keys={[
                  { frame: 82, cx: 1920, cy: 1080, zoom: 1.0 },
                  { frame: 148, cx: 1920, cy: 1080, zoom: 1.0 },
                ]}
              />
            </UIFrame4K>
          </div>
        </AbsoluteFill>
      )}

      {/* 4C 暗场柔滑衬底（与官方 editorial-ink 考场色温严丝合缝） */}
      {mockDarkOverlay > 0.005 && (
        <AbsoluteFill
          style={{
            backgroundColor: DARK_INK.canvas,
            opacity: mockDarkOverlay,
          }}
        />
      )}

      {/* 4C：710 分全真模考考场 */}
      {mockOpacity > 0.005 && (
        <AbsoluteFill
          style={{
            opacity: mockOpacity,
            transform: `scale(${mockScale})`,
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
              ...revealStyle(frame, 146, 16, 20),
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
              <div style={{ width: 44, height: 3, backgroundColor: STUDIO.accent, borderRadius: 2 }} />
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 52,
                  fontWeight: 600,
                  letterSpacing: '0.2em',
                  color: STUDIO.accentLight,
                }}
              >
                {props.mockEyebrow}
              </span>
            </div>
            <span
              style={{
                fontFamily: FONTS.sans,
                fontSize: 58,
                fontWeight: 500,
                color: STUDIO.ink,
              }}
            >
              {props.mockTitle}
            </span>
          </div>

          <UIFrame4K width={2960} height={1665} tone="studio" radius={28}>
            <PageCam4K
              src={props.mockSrc}
              viewportW={2960}
              viewportH={1665}
              frame={frame}
              backgroundColor={STUDIO.canvas}
              keys={[
                { frame: 142, cx: 1920, cy: 1080, zoom: 1.0 },
                { frame: 204, cx: 1920, cy: 1080, zoom: 1.0 },
              ]}
            />
          </UIFrame4K>
        </AbsoluteFill>
      )}

      {/* 4D：四维能力雷达 × v0.5.0 考期倒推计划双画布景深合奏 */}
      {planOpacity > 0.005 && (
        <AbsoluteFill
          style={{
            opacity: planOpacity,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            paddingTop: 112,
          }}
        >
          <div
            style={{
              width: 3320,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              marginBottom: 48,
              ...revealStyle(frame, 202, 20, 20),
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
              <div style={{ width: 44, height: 3, backgroundColor: EDITORIAL.accent, borderRadius: 2 }} />
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 50,
                  fontWeight: 600,
                  letterSpacing: '0.18em',
                  color: EDITORIAL.accent,
                }}
              >
                {props.planEyebrow}
              </span>
            </div>
            <span
              style={{
                fontFamily: FONTS.sans,
                fontSize: 60,
                fontWeight: 500,
                color: EDITORIAL.ink,
              }}
            >
              {props.planTitle}
            </span>
          </div>

          {/* 优雅错落双画布：左 ECharts 四科能力雷达全景 + 右 v0.5.0 纯净今日计划卡片 */}
          <div
            style={{
              width: 3360,
              height: 1520,
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 64,
            }}
          >
            <div style={{ transform: `translate3d(${leftCardX}px, 0, 0)` }}>
              <UIFrame4K width={2020} height={1380} tone="editorial" radius={28}>
                <PageCam4K
                  src={props.statsSrc}
                  viewportW={2020}
                  viewportH={1380}
                  frame={frame}
                  backgroundColor={EDITORIAL.canvas}
                  keys={[
                    { frame: 196, cx: 2140, cy: 990, zoom: 1.32 },
                    { frame: 336, cx: 2140, cy: 960, zoom: 1.37 },
                  ]}
                />
              </UIFrame4K>
            </div>

            <div
              style={{
                transform: `translate3d(${rightCardX}px, 0, 0)`,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                gap: 28,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
                <div
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    backgroundColor: STUDIO.accent,
                  }}
                />
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 54,
                    fontWeight: 600,
                    letterSpacing: '0.14em',
                    color: EDITORIAL.accent,
                  }}
                >
                  v0.5.0  ·  DAILY STUDY PLAN
                </span>
              </div>
              <UIFrame4K width={1276} height={1004} tone="editorial" radius={28}>
                <Img
                  src={staticFile(props.studyPlanCardSrc)}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    display: 'block',
                  }}
                />
              </UIFrame4K>
            </div>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
