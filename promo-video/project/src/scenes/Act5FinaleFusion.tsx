import React from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { BrandMark4K } from '../lib/BrandMark4K';
import { EASE, clamp01, fadeEnvelope, lerp, progress, revealStyle } from '../lib/motion';
import { EDITORIAL, FONTS, STUDIO, TYPE_4K } from '../theme';

export const ACT5_DEFAULTS = {
  duration: 336,
  poeticLine: 'VOX  ×  INK',
  brandEn: 'VOX & INK',
  brandCn: '声墨四六级',
  tagline: 'A QUIETER WAY TO LEARN.',
  repoUrl: 'github.com/Valourman/vox-ink-cet',
  metaLine: 'v0.5.0   ·   Windows   ·   macOS   ·   Linux   ·   MIT Open Source',
  fusionSrc: 'ambient/04_vox_ink_fusion.png',
  paperSrc: 'ambient/01_warm_paper_light.png',
};

export type Act5Props = Partial<typeof ACT5_DEFAULTS>;

export const Act5FinaleFusion: React.FC<Act5Props> = (incoming) => {
  const props = { ...ACT5_DEFAULTS, ...incoming };
  const frame = useCurrentFrame();

  // 5A（0–90f，46.0s–49.75s，覆盖 seg5_c1「听清每一句，写好每一笔」f29–f80）：声波与墨迹融合微距 + 矢量 Logo 形变汇聚
  const fusionEnter = progress(frame, 0, 20, EASE.smooth);
  const fusionScale = lerp(1.0, 1.058, progress(frame, 0, 120, EASE.cinema));
  const poeticOpacity = fadeEnvelope(frame, 14, 32, 68, 86);

  // 官方矢量方章 Logo 形变进度（f24 开始从舒展声墨汇聚，f88 完全收敛成章）
  const markMorph = progress(frame, 24, 88, EASE.cinema);
  const markAppear = progress(frame, 20, 40, EASE.apple);

  // 5B（78–108f，49.25s–50.5s，衔接 seg5_c2「声墨四六级，更安静的学习方式」f92–f162）：深墨夜色极柔滑淡融至纯净暖纸白
  const lightBloom = progress(frame, 78, 108, EASE.cinema);

  // Logo 从居中融合位平稳上移至终极 Apple 品牌定格黄金轴位
  const markY = lerp(20, -400, lightBloom);
  const markSize = lerp(360, 288, lightBloom);

  // 5B 品牌字标错峰落定（url 与元信息于 f150–f168 精准呼应 f167 / 52.95s 钢琴 Fmaj9 终极和弦；随后 7.0s 纯净定格呼吸与静默！）
  const enRev = revealStyle(frame, 98, 24, 34);
  const cnRev = revealStyle(frame, 110, 22, 26);
  const ruleW = lerp(0, 152, progress(frame, 122, 144, EASE.apple));
  const tagRev = revealStyle(frame, 128, 22, 22);
  const urlRev = revealStyle(frame, 146, 22, 20);
  const metaRev = revealStyle(frame, 156, 20, 14);

  // 融合期的极微弱声波呼吸，落定后完全静息（amp → 0）
  const waveBreathAmp = lerp(0.08, 0, progress(frame, 88, 126, EASE.smooth));

  return (
    <AbsoluteFill style={{ backgroundColor: STUDIO.canvas, overflow: 'hidden' }}>
      {/* 5A 底层：声波与墨迹微距交汇氛围图 */}
      <AbsoluteFill style={{ opacity: clamp01(fusionEnter * (1 - lightBloom)) }}>
        <Img
          src={staticFile(props.fusionSrc)}
          style={{
            width: 3840,
            height: 2160,
            objectFit: 'cover',
            transform: `scale(${fusionScale})`,
            transformOrigin: '50% 50%',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'radial-gradient(ellipse 76% 68% at 50% 50%, rgba(11, 17, 28, 0.08) 0%, rgba(11, 17, 28, 0.46) 100%)',
          }}
        />
      </AbsoluteFill>

      {/* 5B/5C 底层：极致纯净暖纸白（首尾呼应，极淡 7% 手工棉纸质感） */}
      {lightBloom > 0.002 && (
        <AbsoluteFill style={{ backgroundColor: EDITORIAL.canvas, opacity: lightBloom }}>
          <Img
            src={staticFile(props.paperSrc)}
            style={{
              width: 3840,
              height: 2160,
              objectFit: 'cover',
              opacity: 0.09,
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background:
                'radial-gradient(circle at 50% 44%, rgba(253, 251, 247, 0.72) 0%, rgba(248, 245, 238, 0.15) 68%, rgba(223, 217, 204, 0.26) 100%)',
            }}
          />
        </AbsoluteFill>
      )}

      {/* 5A 顶部极简概念标（落于顶部干净深邃墨蓝留白 y 4%–24%，与底部中文旁白字幕互补零重复） */}
      {poeticOpacity > 0.005 && (
        <AbsoluteFill
          style={{
            alignItems: 'center',
            paddingTop: 220,
            opacity: poeticOpacity,
          }}
        >
          <div
            style={{
              fontFamily: FONTS.display,
              fontSize: 108,
              fontWeight: 400,
              letterSpacing: '0.28em',
              color: STUDIO.ink,
              textShadow: '0 8px 42px rgba(4, 8, 16, 0.72)',
            }}
          >
            {props.poeticLine}
          </div>
        </AbsoluteFill>
      )}

      {/* 官方高精矢量 Logo（声墨形变汇聚 → 暖纸终极定格） */}
      <AbsoluteFill
        style={{
          justifyContent: 'center',
          alignItems: 'center',
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            opacity: markAppear,
            transform: `translate3d(0, ${markY}px, 0)`,
          }}
        >
          <BrandMark4K
            size={Math.round(markSize)}
            morph={markMorph}
            waveBreathPhase={frame * 0.16}
            waveBreathAmp={waveBreathAmp}
            idPrefix="finale-mark"
          />
        </div>
      </AbsoluteFill>

      {/* 5B/5C 品牌字标、Slogan 与 GitHub 开源地址终极定格 */}
      {lightBloom > 0.15 && (
        <AbsoluteFill
          style={{
            justifyContent: 'center',
            alignItems: 'center',
            paddingTop: 400,
            pointerEvents: 'none',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
            }}
          >
            {/* VOX & INK 英文主标 */}
            <div
              style={{
                fontFamily: FONTS.display,
                fontSize: 184,
                fontWeight: 400,
                lineHeight: 1.0,
                letterSpacing: '0.09em',
                color: EDITORIAL.ink,
                ...enRev,
              }}
            >
              {props.brandEn}
            </div>

            {/* 声墨四六级 中文副标 */}
            <div
              style={{
                marginTop: 26,
                fontFamily: FONTS.serifCN,
                fontSize: 78,
                fontWeight: 500,
                letterSpacing: '0.28em',
                color: EDITORIAL.accent,
                ...cnRev,
              }}
            >
              {props.brandCn}
            </div>

            {/* 极简暖灰分割线 */}
            <div
              style={{
                marginTop: 52,
                marginBottom: 48,
                width: ruleW,
                height: 2,
                backgroundColor: EDITORIAL.lineStrong,
              }}
            />

            {/* A QUIETER WAY TO LEARN. */}
            <div
              style={{
                fontFamily: FONTS.sans,
                fontSize: 64,
                fontWeight: 500,
                letterSpacing: '0.26em',
                color: EDITORIAL.ink2,
                ...tagRev,
              }}
            >
              {props.tagline}
            </div>

            {/* GitHub 开源项目地址（Q11 严格醒目：76px @ 4K） */}
            <div
              style={{
                marginTop: 56,
                fontFamily: FONTS.mono,
                fontSize: TYPE_4K.url,
                fontWeight: 500,
                letterSpacing: '0.03em',
                color: EDITORIAL.ink,
                ...urlRev,
              }}
            >
              {props.repoUrl}
            </div>

            {/* 版本与跨平台极简元信息（Q11 细字提亮提号至 56px 保障小窗清晰） */}
            <div
              style={{
                marginTop: 34,
                fontFamily: FONTS.sans,
                fontSize: TYPE_4K.meta,
                fontWeight: 500,
                letterSpacing: '0.09em',
                color: '#59534A',
                ...metaRev,
              }}
            >
              {props.metaLine}
            </div>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
