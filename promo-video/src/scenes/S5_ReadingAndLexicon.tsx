import React from 'react';
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  staticFile,
} from 'remotion';
import { DeviceFrame } from '../lib/DeviceFrame';
import { DigitRoll } from '../lib/DigitRoll';
import { MicroEyebrow } from '../lib/MicroEyebrow';
import { PageCam } from '../lib/PageCam';
import { EDITORIAL, FONTS } from '../theme';
import { useFrame30 } from '../timeline';

const FOUR_INK_SWATCHES = [
  { label: '核心论点', color: '#EAB308' },
  { label: '因果转折', color: '#3B82F6' },
  { label: '生词难点', color: '#10B981' },
  { label: '题干定位', color: '#EF4444' },
] as const;

/**
 * S5_ReadingAndLexicon (B37–B53, 576f @ 60fps / 288f @ 30fps, 9.6s)
 * Act 3：切回 Editorial 暖纸，147 套阅读双栏 4 色批注 + 划词查词 + 6.45 万离线词典
 */
export const S5_ReadingAndLexicon: React.FC<{ duration?: number }> = () => {
  const f = useFrame30();
  const easeOut = Easing.bezier(0.22, 0.61, 0.36, 1);
  const easeInOut = Easing.bezier(0.45, 0, 0.2, 1);

  // --- Phase 1 (0–45f @30fps): 出版级独立字卡 "147" + 马克笔下划线 ---
  const cardOpacity = interpolate(f, [0, 10, 38, 46], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const cardY = interpolate(f, [0, 16, 38, 46], [16, 0, 0, -18], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  // 马克笔下划线：标题落定后 +6f 起笔，10f 一笔呵成（marker-underline-title）
  const underlineProgress = interpolate(f, [20, 30], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  // --- Phase 2 (42–204f @30fps): reading-split.png 双栏阅读 + 划词查词聚焦 ---
  const readingInOpacity = interpolate(f, [42, 52], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  // f192–f208 优雅向左滑出，衔接 vocab-wordbook.png
  const readingSlideX = interpolate(f, [192, 208], [0, -1960], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeInOut,
  });
  const readingOutOpacity = interpolate(f, [198, 210], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // 4 色批注色标浮现（对齐 f54 @30fps marker-pen-line 音效）
  const swatchOpacity = interpolate(f, [52, 64, 188, 198], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // --- Phase 3 (194–288f @30fps): vocab-wordbook.png 侧滑入场 + >=0.5s 静止呼吸 ---
  const vocabSlideX = interpolate(f, [194, 212], [1960, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeInOut,
  });
  const vocabOpacity = interpolate(f, [194, 204], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const showCard = f < 48;
  const showReading = f >= 40 && f < 212;
  const showVocab = f >= 192;

  return (
    <AbsoluteFill style={{ backgroundColor: EDITORIAL.canvas, overflow: 'hidden' }}>
      {/* 确定性纸张微颗粒（静态 SVG） */}
      <svg
        width="100%"
        height="100%"
        style={{
          position: 'absolute',
          inset: 0,
          opacity: 0.03,
          pointerEvents: 'none',
          mixBlendMode: 'multiply',
        }}
      >
        <filter id="s5-paper-grain">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.8"
            numOctaves="3"
            seed="147"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#s5-paper-grain)" />
      </svg>

      {/* Phase 1：147 出版级独立字卡 */}
      {showCard ? (
        <AbsoluteFill
          style={{
            justifyContent: 'center',
            alignItems: 'center',
            opacity: cardOpacity,
            transform: `translateY(${cardY}px)`,
            padding: '0 160px',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: 24,
            }}
          >
            <div
              style={{
                fontFamily: FONTS.mono,
                fontSize: 32,
                letterSpacing: '0.16em',
                color: EDITORIAL.ink2,
                textTransform: 'uppercase',
              }}
            >
              ACT III · READING &amp; LEXICON
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'baseline',
                gap: 20,
              }}
            >
              <DigitRoll
                value="147"
                delay={2}
                durationPerDigit={14}
                stagger={3}
                fontSize={164}
                fontFamily={FONTS.display}
                fontWeight={400}
                color={EDITORIAL.accent}
              />
              <span
                style={{
                  fontFamily: FONTS.serifCN,
                  fontSize: 48,
                  fontWeight: 600,
                  color: EDITORIAL.ink2,
                }}
              >
                套
              </span>
            </div>

            <div
              style={{
                position: 'relative',
                fontFamily: FONTS.serifCN,
                fontSize: 64,
                fontWeight: 600,
                color: EDITORIAL.ink,
                letterSpacing: '0.02em',
                lineHeight: 1.3,
              }}
            >
              <span>完整阅读双栏 · </span>
              <span style={{ position: 'relative', display: 'inline-block' }}>
                4 色高亮批注
                {/* 贴字底左低右高微上斜变宽马克笔下划线 */}
                <svg
                  viewBox="0 0 360 24"
                  style={{
                    position: 'absolute',
                    left: -4,
                    right: -4,
                    bottom: -10,
                    width: 'calc(100% + 8px)',
                    height: 20,
                    overflow: 'visible',
                    pointerEvents: 'none',
                  }}
                >
                  <defs>
                    <clipPath id="s5-marker-clip">
                      <rect
                        x="0"
                        y="0"
                        width={360 * underlineProgress}
                        height="24"
                      />
                    </clipPath>
                  </defs>
                  <path
                    d="M 4 17 Q 180 12 356 7"
                    fill="none"
                    stroke={EDITORIAL.accent}
                    strokeWidth="7"
                    strokeLinecap="round"
                    opacity="0.28"
                    clipPath="url(#s5-marker-clip)"
                  />
                  <path
                    d="M 6 16 C 110 15, 230 11, 354 8"
                    fill="none"
                    stroke={EDITORIAL.accent}
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    opacity="0.72"
                    clipPath="url(#s5-marker-clip)"
                  />
                </svg>
              </span>
            </div>

            <div
              style={{
                fontFamily: FONTS.display,
                fontStyle: 'italic',
                fontSize: 40,
                color: EDITORIAL.ink2,
                marginTop: 6,
              }}
            >
              Bilingual Split · Four-Ink Annotation · Instant Lookup
            </div>
          </div>
        </AbsoluteFill>
      ) : null}

      {/* Phase 2：真实双栏阅读实机 + 划词查词聚焦 */}
      {showReading ? (
        <AbsoluteFill
          style={{
            opacity: readingInOpacity * readingOutOpacity,
            transform: `translateX(${readingSlideX}px)`,
            justifyContent: 'flex-start',
            alignItems: 'center',
            padding: '40px 192px 176px',
          }}
        >
          <DeviceFrame
            width={1536}
            height={864}
            borderRadius={18}
            mode="editorial"
          >
            <div
              style={{
                width: 1920,
                height: 1080,
                transform: 'scale(0.8)',
                transformOrigin: '0 0',
                position: 'relative',
              }}
            >
              <PageCam
                src="textures/reading-split.png"
                pageW={1920}
                pageH={1080}
                backgroundColor={EDITORIAL.surface}
                frame={f - 42}
                keys={[
                  { frame: 0, cx: 960, cy: 540, zoom: 1.0 },
                  { frame: 36, cx: 960, cy: 540, zoom: 1.0 },
                  { frame: 84, cx: 680, cy: 460, zoom: 1.38 },
                  { frame: 150, cx: 680, cy: 460, zoom: 1.38 },
                ]}
              />
            </div>
          </DeviceFrame>

          {/* 底部留白区：左 MicroEyebrow + 右 4 色墨点图例（绝不压盖 UI 核心区） */}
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
            <MicroEyebrow
              kicker="147 READING SETS"
              title="双栏对照 · 划词离线查词"
              mode="editorial"
              delay={48}
            />

            <div
              style={{
                opacity: swatchOpacity,
                display: 'flex',
                alignItems: 'center',
                gap: 28,
                paddingBottom: 8,
              }}
            >
              {FOUR_INK_SWATCHES.map((sw) => (
                <div
                  key={sw.label}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <span
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 7,
                      backgroundColor: sw.color,
                      display: 'inline-block',
                    }}
                  />
                  <span
                    style={{
                      fontFamily: FONTS.sans,
                      fontSize: 32,
                      fontWeight: 500,
                      color: EDITORIAL.ink2,
                    }}
                  >
                    {sw.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </AbsoluteFill>
      ) : null}

      {/* Phase 3：侧滑过渡至 6.45 万离线词典与 8,170 考纲词书 */}
      {showVocab ? (
        <AbsoluteFill
          style={{
            opacity: vocabOpacity,
            transform: `translateX(${vocabSlideX}px)`,
            justifyContent: 'flex-start',
            alignItems: 'center',
            padding: '40px 192px 176px',
          }}
        >
          <DeviceFrame
            width={1536}
            height={864}
            borderRadius={18}
            mode="editorial"
          >
            <Img
              src={staticFile('textures/vocab-wordbook.png')}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                display: 'block',
              }}
            />
          </DeviceFrame>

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
            <MicroEyebrow
              kicker="64,500 OFFLINE LEXICON"
              title="6.45 万离线词典 · 8,170 考纲核心词"
              mode="editorial"
              delay={206}
            />
          </div>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};
