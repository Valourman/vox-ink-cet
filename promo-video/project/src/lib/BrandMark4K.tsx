import React from 'react';
import { clamp01, lerp } from './motion';

/**
 * 100% 忠实还原仓库官方 resources/icon.svg 的高精矢量圆角方章 Logo，
 * 支持 morph (0 → 1) 驱动「宣纸墨线 + 5 根琥珀流金声波」从自由舒展态丝滑收敛成章。
 */
export const BrandMark4K: React.FC<{
  size?: number;
  /** 0 = 舒展融合态，1 = 完全收敛为官方方章 Logo */
  morph?: number;
  /** 0..1 极微弱呼吸波幅（1 = 静止定格） */
  waveBreathPhase?: number;
  waveBreathAmp?: number;
  idPrefix?: string;
}> = ({
  size = 280,
  morph = 1,
  waveBreathPhase = 0,
  waveBreathAmp = 0,
  idPrefix = 'vox-mark',
}) => {
  const m = clamp01(morph);
  const spread = 1 - m;

  // 方章底座在汇聚后半段丝滑凝现
  const baseOpacity = clamp01((m - 0.18) / 0.62);
  const baseScale = lerp(0.86, 1, clamp01((m - 0.1) / 0.78));

  // 左侧宣纸书页与墨线从左微舒展汇聚入章
  const leftOffsetX = -spread * 190;
  const leftOpacity = clamp01(m * 1.45 + 0.15);

  // 右侧 5 根琥珀声波从右舒展波浪汇聚为官方精确几何
  const bars = [
    { x: 528, y: 430, w: 38, h: 164, rx: 19, sub: true, extraX: 60, phase: 0.2 },
    { x: 596, y: 330, w: 40, h: 364, rx: 20, sub: false, extraX: 110, phase: 1.1 },
    { x: 666, y: 398, w: 38, h: 228, rx: 19, sub: true, extraX: 160, phase: 2.0 },
    { x: 734, y: 358, w: 40, h: 308, rx: 20, sub: false, extraX: 210, phase: 2.9 },
    { x: 804, y: 446, w: 36, h: 132, rx: 18, sub: true, extraX: 260, phase: 3.8 },
  ];

  const uid = (name: string) => `${idPrefix}-${name}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1024 1024"
      width={size}
      height={size}
      fill="none"
      style={{ overflow: 'visible', display: 'block' }}
    >
      <defs>
        <linearGradient id={uid('bg-ink')} x1="120" y1="80" x2="904" y2="944" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1C3150" />
          <stop offset="46%" stopColor="#101C30" />
          <stop offset="100%" stopColor="#080E1A" />
        </linearGradient>

        <radialGradient id={uid('glow-amber')} cx="680" cy="430" r="440" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.24" />
          <stop offset="52%" stopColor="#D97706" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#080E1A" stopOpacity="0" />
        </radialGradient>

        <radialGradient id={uid('glow-cool')} cx="250" cy="210" r="420" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#1C3150" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={uid('rim-light')} x1="160" y1="64" x2="864" y2="960" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.22" />
        </linearGradient>

        <linearGradient id={uid('paper-left')} x1="214" y1="320" x2="492" y2="560" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFDF9" />
          <stop offset="76%" stopColor="#F7F1E5" />
          <stop offset="100%" stopColor="#E3D9C6" />
        </linearGradient>

        <linearGradient id={uid('paper-stack')} x1="190" y1="500" x2="488" y2="780" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#D6CCB8" />
          <stop offset="100%" stopColor="#B5A992" />
        </linearGradient>

        <linearGradient id={uid('paper-right-ghost')} x1="488" y1="420" x2="764" y2="520" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE68A" stopOpacity="0.11" />
          <stop offset="62%" stopColor="#93C5FD" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#0F172A" stopOpacity="0" />
        </linearGradient>

        <linearGradient id={uid('paper-right-stroke')} x1="488" y1="512" x2="758" y2="512" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBBF24" stopOpacity="0.42" />
          <stop offset="68%" stopColor="#F59E0B" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
        </linearGradient>

        <linearGradient id={uid('amber-wave')} x1="612" y1="320" x2="612" y2="704" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFE59E" />
          <stop offset="38%" stopColor="#FBBF24" />
          <stop offset="78%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>

        <linearGradient id={uid('amber-wave-sub')} x1="680" y1="360" x2="680" y2="664" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE08D" />
          <stop offset="50%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#B45309" />
        </linearGradient>

        <linearGradient id={uid('ribbon-gold')} x1="488" y1="730" x2="488" y2="836" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#B45309" />
        </linearGradient>

        <filter id={uid('base-shadow')} x="12" y="20" width="1000" height="1000" filterUnits="userSpaceOnUse">
          <feDropShadow dx="0" dy="14" stdDeviation="18" floodColor="#020617" floodOpacity="0.34" />
        </filter>

        <filter id={uid('book-shadow')} x="140" y="210" width="420" height="640" filterUnits="userSpaceOnUse">
          <feDropShadow dx="-6" dy="18" stdDeviation="16" floodColor="#030712" floodOpacity="0.44" />
        </filter>

        <filter id={uid('wave-glow')} x="480" y="280" width="410" height="470" filterUnits="userSpaceOnUse">
          <feDropShadow dx="0" dy="8" stdDeviation="14" floodColor="#F59E0B" floodOpacity="0.36" />
        </filter>
      </defs>

      {/* 1. 圆角方章底座 */}
      <g
        opacity={baseOpacity}
        transform={`translate(512 512) scale(${baseScale.toFixed(4)}) translate(-512 -512)`}
        filter={`url(#${uid('base-shadow')})`}
      >
        <rect x="64" y="64" width="896" height="896" rx="204" fill={`url(#${uid('bg-ink')})`} />
        <rect x="64" y="64" width="896" height="896" rx="204" fill={`url(#${uid('glow-cool')})`} />
        <rect x="64" y="64" width="896" height="896" rx="204" fill={`url(#${uid('glow-amber')})`} />
        <rect
          x="67"
          y="67"
          width="890"
          height="890"
          rx="201"
          stroke={`url(#${uid('rim-light')})`}
          strokeWidth="6"
        />
      </g>

      {/* 2. 右侧半透明 Studio 暗场幻影右书页 */}
      <g opacity={baseOpacity}>
        <path
          d="M 488 304 C 568 262 676 250 756 272 L 756 740 C 676 720 568 730 488 770 Z"
          fill={`url(#${uid('paper-right-ghost')})`}
        />
        <path
          d="M 488 304 C 568 262 672 251 748 270 M 488 770 C 568 730 672 720 748 738"
          stroke={`url(#${uid('paper-right-stroke')})`}
          strokeWidth="4"
          strokeLinecap="round"
        />
        <path
          d="M 474 756 L 504 756 L 504 834 L 489 817 L 474 834 Z"
          fill={`url(#${uid('ribbon-gold')})`}
        />
      </g>

      {/* 3. 左侧书卷宣纸与墨韵排版行线 */}
      <g opacity={leftOpacity} transform={`translate(${leftOffsetX.toFixed(2)} 0)`}>
        <path
          d="M 194 298 C 202 295 214 292 224 290 L 488 318 L 488 784 C 406 744 296 734 206 756 C 197 758 190 751 190 742 L 190 311 C 190 304 191 300 194 298 Z"
          fill={`url(#${uid('paper-stack')})`}
          opacity={0.92 * baseOpacity}
        />
        <g filter={`url(#${uid('book-shadow')})`} opacity={clamp01(m * 1.2 + 0.15)}>
          <path
            d="M 230 272 C 310 250 412 262 488 304 L 488 770 C 412 728 310 716 230 738 C 220 740.5 212 733 212 723 L 212 292 C 212 282 220 274.5 230 272 Z"
            fill={`url(#${uid('paper-left')})`}
          />
        </g>

        <g strokeLinecap="round">
          <path d="M 268 368 C 312 360 356 361 394 368" stroke="#1B365D" strokeWidth="24" />
          <path d="M 268 440 C 328 430 392 436 438 452" stroke="#36557C" strokeWidth="16" opacity="0.88" />
          <path d="M 268 504 C 328 494 392 500 438 516" stroke="#36557C" strokeWidth="16" opacity="0.78" />
          <path d="M 268 568 C 310 561 350 562 384 569" stroke="#54749B" strokeWidth="16" opacity="0.68" />
          <circle cx="424" cy="577" r="9" fill="#EA8C15" />
        </g>

        <line
          x1="488"
          y1="304"
          x2="488"
          y2="770"
          stroke="#1E293B"
          strokeOpacity={0.22 * baseOpacity}
          strokeWidth="4"
        />
      </g>

      {/* 4. 右侧破卷而出的 Studio 琥珀金声波脉冲 */}
      <g filter={`url(#${uid('wave-glow')})`}>
        {bars.map((bar, idx) => {
          const breath =
            waveBreathAmp > 0.001
              ? 1 + Math.sin(waveBreathPhase + bar.phase) * waveBreathAmp
              : 1;
          const stretch = lerp(1.18, 1, m) * breath;
          const curH = bar.h * stretch;
          const curY = bar.y + (bar.h - curH) / 2;
          const curX = bar.x + spread * bar.extraX;
          return (
            <rect
              key={idx}
              x={curX}
              y={curY}
              width={bar.w}
              height={curH}
              rx={bar.rx}
              fill={`url(#${uid(bar.sub ? 'amber-wave-sub' : 'amber-wave')})`}
            />
          );
        })}
      </g>
    </svg>
  );
};
