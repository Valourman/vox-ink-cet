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
import { EDITORIAL, FONTS, STUDIO } from '../theme';
import { useFrame30 } from '../timeline';

const AI_DIAG_LINES = [
  '忠实转录手写原文 · 保留拼写与涂改痕迹',
  '识别易混字母（a/u · r/v · cl/d）风险',
  '逐句红笔批改 · 给出四六级高分升格句式',
] as const;

const RADAR_DIMS = [
  { label: '听力', score: '76%' },
  { label: '阅读', score: '78%' },
  { label: '写作', score: '77%' },
  { label: '翻译', score: '75%' },
] as const;

/**
 * S6_WritingAndMock710 (B53–B67, 504f @ 60fps / 252f @ 30fps, 8.4s)
 * Act 4：上半段 Editorial 152 套写译手写扫码 AI 诊断；
 * 下半段（B59 Slam #2）Studio 深海暗场 710 机械数字滚轮 + 模考工作台 & 四维雷达
 */
export const S6_WritingAndMock710: React.FC<{ duration?: number }> = () => {
  const f = useFrame30();
  const easeOut = Easing.bezier(0.22, 0.61, 0.36, 1);
  const easeEmph = Easing.bezier(0.16, 1, 0.3, 1);
  const easeOvershoot = Easing.bezier(0.34, 1.35, 0.44, 1);

  // =========================================================================
  // 上半段（0–108f @30fps）：Editorial 写译 OCR + 扫码秒拍 + AI 批改诊断
  // =========================================================================
  const topOpacity = interpolate(f, [0, 10, 100, 108], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // 背景 writing-ocr.png 稳健微推
  const ocrScale = interpolate(f, [0, 108], [1.0, 1.035], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // writing-qr-card.png 在 f46–f60（对齐 f54 快门声）轻盈弹落聚焦
  const qrOpacity = interpolate(f, [44, 54], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const qrY = interpolate(f, [44, 60], [28, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOvershoot,
  });
  const qrScale = interpolate(f, [44, 60], [0.94, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOvershoot,
  });

  // 1px 极简扫描线在快门后掠过（裁入圆角内）
  const scanLineY = interpolate(f, [56, 76], [0, 100], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const scanLineOpacity = interpolate(f, [56, 62, 72, 78], [0, 0.85, 0.85, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // =========================================================================
  // 下半段（108–252f @30fps，B59 Slam #2）：Studio 深海暗场 710 + 分屏雷达
  // =========================================================================
  const studioBgOpacity = interpolate(f, [104, 114], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // 710 机械数字滚轮（f108–f158）：逐位滚动锁定后 8f 微缩放确认脉冲
  const rulerLineScale = interpolate(f, [112, 134], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const lockPulse = interpolate(f, [142, 146, 152], [1, 1.035, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  // 710 主字标在 f156–f172 平滑淡出，为分屏模考与雷达让位
  const hero710Opacity = interpolate(f, [108, 116, 156, 168], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const hero710Scale = interpolate(f, [156, 168], [1, 0.94], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });

  // 模考分屏 + 四维能力雷达（f162–f216，f216–f252 真静止 >=0.6s）
  const splitOpacity = interpolate(f, [162, 174], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const mockX = interpolate(f, [162, 184], [-42, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeEmph,
  });
  const radarX = interpolate(f, [168, 190], [42, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeEmph,
  });
  const shimmerX = interpolate(f, [178, 204], [-35, 135], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeOut,
  });
  const shimmerOpacity = interpolate(f, [178, 186, 198, 206], [0, 0.22, 0.22, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const showTop = f < 112;
  const showStudio = f >= 104;
  const showHero710 = f >= 108 && f < 170;
  const showSplit = f >= 160;

  return (
    <AbsoluteFill style={{ backgroundColor: EDITORIAL.canvas, overflow: 'hidden' }}>
      {/* 上半段：Editorial 暖纸 152 套写译 + 扫码手写 */}
      {showTop ? (
        <AbsoluteFill
          style={{
            backgroundColor: EDITORIAL.canvas,
            opacity: topOpacity,
          }}
        >
          {/* 左侧主实机窗：writing-ocr.png */}
          <div
            style={{
              position: 'absolute',
              left: 88,
              top: 192,
              width: 1088,
              height: 612,
            }}
          >
            <DeviceFrame width="100%" height="100%" borderRadius={18} mode="editorial">
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  transform: `scale(${ocrScale})`,
                  transformOrigin: '50% 48%',
                }}
              >
                <Img
                  src={staticFile('textures/writing-ocr.png')}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    display: 'block',
                  }}
                />
              </div>
            </DeviceFrame>
          </div>

          {/* 前景右上方：手机局域网扫码秒拍局部高精卡 writing-qr-card.png */}
          <div
            style={{
              position: 'absolute',
              right: 88,
              top: 192,
              width: 636,
              height: 427,
              opacity: qrOpacity,
              transform: `translateY(${qrY}px) scale(${qrScale})`,
            }}
          >
            <DeviceFrame width="100%" height="100%" borderRadius={16} mode="editorial">
              <Img
                src={staticFile('textures/writing-qr-card.png')}
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  display: 'block',
                }}
              />
              {/* 1px 极简扫描细线（严格裁入圆角内） */}
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: `${scanLineY}%`,
                  height: 2,
                  opacity: scanLineOpacity,
                  background: `linear-gradient(90deg, transparent 0%, ${EDITORIAL.accent} 50%, transparent 100%)`,
                  pointerEvents: 'none',
                }}
              />
            </DeviceFrame>
          </div>

          {/* 右下留白区：AI 卷面诊断逐条流式落定（ai-stream-response 语义块） */}
          <div
            style={{
              position: 'absolute',
              right: 88,
              top: 646,
              width: 636,
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
            }}
          >
            {AI_DIAG_LINES.map((line, idx) => {
              const cue = 58 + idx * 12;
              const lineOpacity = interpolate(f, [cue, cue + 10], [0, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
                easing: easeOut,
              });
              const lineY = interpolate(f, [cue, cue + 12], [14, 0], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
                easing: easeOut,
              });
              return (
                <div
                  key={line}
                  style={{
                    opacity: lineOpacity,
                    transform: `translateY(${lineY}px)`,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    padding: '12px 18px',
                    borderRadius: 10,
                    backgroundColor: EDITORIAL.surface,
                    border: `1px solid ${EDITORIAL.line}`,
                  }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      backgroundColor: EDITORIAL.accent,
                      flexShrink: 0,
                    }}
                  />
                  <span
                    style={{
                      fontFamily: FONTS.sans,
                      fontSize: 32,
                      fontWeight: 500,
                      color: EDITORIAL.ink,
                      lineHeight: 1.25,
                    }}
                  >
                    {line}
                  </span>
                </div>
              );
            })}
          </div>

          {/* 顶部留白眉标 */}
          <div style={{ position: 'absolute', left: 88, top: 32 }}>
            <MicroEyebrow
              kicker="152 WRITING & TRANSLATION"
              title="152 套写译 · 手机扫码手写 AI 诊断"
              mode="editorial"
              delay={4}
            />
          </div>
        </AbsoluteFill>
      ) : null}

      {/* 下半段：Studio 深海暗场（Slam #2 B59/f2124） */}
      {showStudio ? (
        <AbsoluteFill
          style={{
            backgroundColor: STUDIO.canvas,
            opacity: studioBgOpacity,
          }}
        >
          {/* 极克制暗场中心光晕 */}
          <AbsoluteFill
            style={{
              background:
                'radial-gradient(ellipse 64% 56% at 50% 48%, rgba(245, 158, 11, 0.08) 0%, rgba(11, 17, 28, 0) 70%)',
              pointerEvents: 'none',
            }}
          />

          {/* 710 超大机械数字滚轮 + 极简琥珀细线标尺 */}
          {showHero710 ? (
            <AbsoluteFill
              style={{
                justifyContent: 'center',
                alignItems: 'center',
                opacity: hero710Opacity,
                transform: `scale(${hero710Scale * lockPulse})`,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 24,
                }}
              >
                <div
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 32,
                    letterSpacing: '0.18em',
                    color: STUDIO.ink2,
                    textTransform: 'uppercase',
                  }}
                >
                  FULL MOCK EXAMINATION · CET-4 / CET-6
                </div>

                <div style={{ display: 'flex', alignItems: 'baseline', gap: 18 }}>
                  <DigitRoll
                    value="710"
                    delay={110}
                    durationPerDigit={18}
                    stagger={5}
                    fontSize={204}
                    fontFamily={FONTS.mono}
                    fontWeight={700}
                    color={STUDIO.accent}
                  />
                  <span
                    style={{
                      fontFamily: FONTS.serifCN,
                      fontSize: 56,
                      fontWeight: 600,
                      color: STUDIO.ink,
                    }}
                  >
                    分
                  </span>
                </div>

                {/* 极简 1px 琥珀标尺刻度线（无廉价彩带） */}
                <div
                  style={{
                    width: 520,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 14,
                    transform: `scaleX(${rulerLineScale})`,
                  }}
                >
                  <div
                    style={{
                      width: '100%',
                      height: 1,
                      background: `linear-gradient(90deg, transparent 0%, ${STUDIO.accent} 50%, transparent 100%)`,
                    }}
                  />
                  <div
                    style={{
                      width: '100%',
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontFamily: FONTS.mono,
                      fontSize: 32,
                      color: STUDIO.inkMuted,
                    }}
                  >
                    <span>0</span>
                    <span>425 PASS</span>
                    <span style={{ color: STUDIO.accentLight }}>710 MAX</span>
                  </div>
                </div>
              </div>
            </AbsoluteFill>
          ) : null}

          {/* 分屏展开：左全真模考 + 右四维能力雷达 */}
          {showSplit ? (
            <AbsoluteFill
              style={{
                opacity: splitOpacity,
                padding: '196px 88px 64px',
              }}
            >
              {/* 顶部留白眉标 */}
              <div style={{ position: 'absolute', left: 88, top: 32 }}>
                <MicroEyebrow
                  kicker="710 FULL MOCK & RADAR"
                  title="全真考场模考 · 四维能力雷达"
                  mode="studio"
                  delay={164}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  gap: 40,
                  width: '100%',
                  height: '100%',
                  alignItems: 'center',
                }}
              >
                {/* 左侧：全真模考工作台（严格 16:9 完整比例，绝不左右裁切） */}
                <div
                  style={{
                    width: 1080,
                    height: 608,
                    flexShrink: 0,
                    transform: `translateX(${mockX}px)`,
                  }}
                >
                  <DeviceFrame
                    width="100%"
                    height="100%"
                    borderRadius={18}
                    mode="studio"
                  >
                    <Img
                      src={staticFile('textures/mock-exam-studio.png')}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'contain',
                        display: 'block',
                      }}
                    />
                  </DeviceFrame>
                </div>

                {/* 右侧：四维能力雷达卡片 + 指标行 */}
                <div
                  style={{
                    flex: 1,
                    height: 608,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 20,
                    transform: `translateX(${radarX}px)`,
                  }}
                >
                  <DeviceFrame
                    width="100%"
                    height="72%"
                    borderRadius={18}
                    mode="studio"
                  >
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        backgroundColor: '#F8F5EE',
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        padding: 20,
                      }}
                    >
                      <Img
                        src={staticFile('textures/radar-cutout.png')}
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'contain',
                          display: 'block',
                        }}
                      />
                    </div>
                    {/* 扫光高光（严格裁入 DeviceFrame 圆角内） */}
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        opacity: shimmerOpacity,
                        background: `linear-gradient(110deg, transparent ${shimmerX - 18}%, rgba(245, 158, 11, 0.35) ${shimmerX}%, transparent ${shimmerX + 18}%)`,
                        pointerEvents: 'none',
                      }}
                    />
                  </DeviceFrame>

                  {/* 底部四维能力数值条 */}
                  <div
                    style={{
                      flex: 1,
                      display: 'grid',
                      gridTemplateColumns: 'repeat(4, 1fr)',
                      gap: 16,
                      padding: '18px 24px',
                      borderRadius: 16,
                      backgroundColor: STUDIO.surface,
                      border: `1px solid ${STUDIO.line}`,
                      alignItems: 'center',
                    }}
                  >
                    {RADAR_DIMS.map((dim) => (
                      <div
                        key={dim.label}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span
                          style={{
                            fontFamily: FONTS.sans,
                            fontSize: 32,
                            color: STUDIO.ink2,
                          }}
                        >
                          {dim.label}
                        </span>
                        <span
                          style={{
                            fontFamily: FONTS.mono,
                            fontSize: 36,
                            fontWeight: 600,
                            color: STUDIO.accentLight,
                          }}
                        >
                          {dim.score}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </AbsoluteFill>
          ) : null}
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};
