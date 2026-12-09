import { useState, type CSSProperties } from 'react'
import type { ExamLevel, SectionCode } from '@shared/types/domain'
import type {
  MicroSkillStat,
  SectionOverviewItem,
  SectionRecommendation
} from '@shared/types/section-drill'
import { cn } from '../../lib/cn'
import {
  Badge,
  Button,
  ChevronRightIcon,
  Collapsible,
  PlayIcon,
  SectionLabel,
  SparklesIcon,
  Surface
} from '../ui'

const SECTION_INDEX: Record<SectionCode, string> = {
  A: '01',
  B: '02',
  C: '03'
}

const SECTION_TONE: Record<SectionCode, 'sectionA' | 'sectionB' | 'sectionC'> = {
  A: 'sectionA',
  B: 'sectionB',
  C: 'sectionC'
}

const SECTION_META: Record<
  ExamLevel,
  Record<SectionCode, { enTitle: string; spec: string; traits: readonly string[] }>
> = {
  CET6: {
    A: {
      enTitle: 'Long Conversations',
      spec: '8 题 · 2 篇 · 7.1 分/题',
      traits: ['话轮转折', '隐含态度']
    },
    B: {
      enTitle: 'Listening Passages',
      spec: '7 题 · 2 篇 · 7.1 分/题',
      traits: ['段落主旨', '细节定位']
    },
    C: {
      enTitle: 'Recordings & Lectures',
      spec: '10 题 · 3 篇 · 14.2 分/题',
      traits: ['学术信号词', '大纲速记']
    }
  },
  CET4: {
    A: {
      enTitle: 'News Reports',
      spec: '7 题 · 3 篇 · 7.1 分/题',
      traits: ['导语抓主旨', '数字细节']
    },
    B: {
      enTitle: 'Long Conversations',
      spec: '8 题 · 2 篇 · 7.1 分/题',
      traits: ['话轮转折', '态度推断']
    },
    C: {
      enTitle: 'Listening Passages',
      spec: '10 题 · 3 篇 · 14.2 分/题',
      traits: ['逻辑信号词', '同义替换']
    }
  }
}

function RecentTrendSpark({
  points
}: {
  points: readonly { date: string; accuracy: number; total: number }[]
}): React.JSX.Element {
  if (points.length === 0) {
    return (
      <span className="font-mono text-micro text-ink-4">近 5 次暂无记录</span>
    )
  }

  const latest = points[points.length - 1]
  const prev = points.length >= 2 ? points[points.length - 2] : null
  const delta = prev ? latest.accuracy - prev.accuracy : 0
  const arrow = delta > 0.02 ? '↑' : delta < -0.02 ? '↓' : '→'
  const arrowClass =
    delta > 0.02 ? 'text-ok' : delta < -0.02 ? 'text-bad' : 'text-ink-3'

  return (
    <div className="flex items-center gap-2" title="最近 5 次作答正确率趋势">
      <div className="flex h-4 items-end gap-0.5" aria-hidden="true">
        {points.slice(-5).map((pt, idx) => {
          const h = Math.max(3, Math.round(pt.accuracy * 16))
          const isLast = idx === Math.min(points.length, 5) - 1
          return (
            <span
              key={`${pt.date}-${idx}`}
              className={cn(
                'w-1.5 rounded-t-xs transition-colors',
                isLast ? 'bg-accent' : 'bg-line-strong'
              )}
              style={{ height: `${h}px` }}
            />
          )
        })}
      </div>
      <span className={cn('tnum font-mono text-micro font-medium', arrowClass)}>
        近 {points.length} 次 {Math.round(latest.accuracy * 100)}% {arrow}
      </span>
    </div>
  )
}

export interface SectionEntryCardsProps {
  level: ExamLevel
  sections: readonly SectionOverviewItem[]
  weakestSection: SectionCode
  selectedSection: SectionCode
  startingSection: SectionCode | null
  disabled?: boolean
  onSelectSection: (section: SectionCode) => void
  onQuickStart: (section: SectionCode) => void
}

/**
 * 三张 Section 概览卡（Editorial 纸面单层卡片，严禁卡中卡）。
 */
export function SectionEntryCards({
  level,
  sections,
  weakestSection,
  selectedSection,
  startingSection,
  disabled = false,
  onSelectSection,
  onQuickStart
}: SectionEntryCardsProps): React.JSX.Element {
  return (
    <div className="grid grid-cols-1 gap-3.5 @[740px]:grid-cols-2 @[1040px]:grid-cols-3">
      {sections.map((item, idx) => {
        const meta = SECTION_META[level][item.section]
        const selected = selectedSection === item.section
        const isWeak =
          (item.accuracy !== null && item.accuracy < 0.7) ||
          item.pendingWrongCount >= 8 ||
          (item.section === weakestSection && item.weightedLoss !== null && item.weightedLoss > 0)
        const accuracyPct = item.accuracy !== null ? Math.round(item.accuracy * 100) : null
        const practicedPct =
          item.totalUnits > 0 ? Math.round((item.practicedUnits / item.totalUnits) * 100) : 0
        const isStartingThis = startingSection === item.section

        return (
          <article
            key={item.section}
            role="button"
            tabIndex={0}
            aria-pressed={selected}
            style={{ '--stagger-i': idx } as CSSProperties}
            onClick={() => onSelectSection(item.section)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelectSection(item.section)
              }
            }}
            className={cn(
              'rise-stagger group flex cursor-pointer flex-col justify-between rounded-card border p-4 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
              'motion-safe:transition-[transform,border-color,box-shadow]',
              selected
                ? 'border-accent bg-accent-soft/60 ring-1 ring-accent/35 shadow-card'
                : 'border-line bg-surface shadow-card motion-safe:hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-md'
            )}
          >
            <div>
              {/* 顶眉：刊号 + 状态标 */}
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <Badge tone={SECTION_TONE[item.section]} className="font-mono text-micro">
                  {SECTION_INDEX[item.section]} · SECTION {item.section}
                </Badge>

                <div className="flex items-center gap-1.5">
                  {isWeak && (
                    <Badge tone="warn" className="text-micro">
                      薄弱优先
                    </Badge>
                  )}
                  {item.section === 'C' && (
                    <Badge tone="neutral" className="font-mono text-micro">
                      占 57% 分值
                    </Badge>
                  )}
                  {selected && (
                    <Badge tone="brand" className="text-micro">
                      已选
                    </Badge>
                  )}
                </div>
              </div>

              {/* 题型标题与官方分值规格 */}
              <div className="mt-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h2
                    className={cn(
                      'text-heading font-semibold leading-snug',
                      selected ? 'text-accent' : 'text-ink'
                    )}
                  >
                    {item.shortTitle}
                  </h2>
                  <span lang="en" className="truncate font-display text-fine italic text-ink-3">
                    {meta.enTitle}
                  </span>
                </div>
                <p className="tnum mt-1 font-mono text-caption text-ink-3">{meta.spec}</p>
              </div>

              {/* 估分与正确率区块（细线分隔，非嵌套卡） */}
              <div className="mt-3.5 border-t border-line pt-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <span className="text-micro text-ink-3">权重估分</span>
                    <div className="tnum mt-0.5 flex items-baseline gap-1 font-mono">
                      <span className="text-title font-semibold text-ink">
                        {item.estimatedScore !== null ? item.estimatedScore.toFixed(1) : '--'}
                      </span>
                      <span className="text-caption text-ink-3">
                        / {item.maxWeightedScore.toFixed(1)}
                      </span>
                    </div>
                  </div>

                  <div className="text-right">
                    <span className="text-micro text-ink-3">历史正确率</span>
                    <div
                      className={cn(
                        'tnum mt-0.5 font-mono text-title font-semibold',
                        accuracyPct === null
                          ? 'text-ink-3'
                          : accuracyPct >= 80
                            ? 'text-ok'
                            : accuracyPct < 65
                              ? 'text-bad'
                              : 'text-ink'
                      )}
                    >
                      {accuracyPct !== null ? `${accuracyPct}%` : '未练'}
                    </div>
                  </div>
                </div>

                {/* 进度微条：篇章覆盖度 */}
                <div className="mt-2.5 flex items-center justify-between gap-2 text-caption text-ink-3">
                  <span className="tnum font-mono">
                    题库 {item.totalUnits} 篇 · 已练 {item.practicedUnits} 篇 ({practicedPct}%)
                  </span>
                  <span
                    className={cn(
                      'tnum font-mono',
                      item.pendingWrongCount > 0 ? 'font-medium text-warn' : 'text-ink-3'
                    )}
                  >
                    错题 {item.pendingWrongCount}
                  </span>
                </div>

                <div className="mt-2 flex items-center justify-between gap-2">
                  <RecentTrendSpark points={item.recentTrend} />
                  {item.weightedLoss !== null && item.weightedLoss > 0 && (
                    <span className="tnum font-mono text-micro text-ink-3">
                      失分约 {item.weightedLoss.toFixed(1)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* 底部特性标签与零门槛「快练 1 篇」 */}
            <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-line pt-3">
              <div className="flex flex-wrap items-center gap-1">
                {meta.traits.map((trait) => (
                  <span
                    key={trait}
                    className="rounded-xs border border-line bg-surface-sunken px-1.5 py-0.5 text-micro text-ink-3"
                  >
                    {trait}
                  </span>
                ))}
              </div>

              <Button
                variant={selected ? 'primary' : 'outline'}
                size="xs"
                loading={isStartingThis}
                disabled={disabled || item.totalUnits === 0}
                leftIcon={<PlayIcon size={10} />}
                onClick={(e) => {
                  e.stopPropagation()
                  onQuickStart(item.section)
                }}
                title={`跳过配置，立即开始 1 篇 ${item.title} 渐进精听`}
                className="shrink-0"
              >
                快练 1 篇
              </Button>
            </div>
          </article>
        )
      })}
    </div>
  )
}

export interface MicroSkillsAndRecommendationProps {
  microSkills: readonly MicroSkillStat[]
  recommendation: SectionRecommendation | null
  weightedLossHint: string | null
  totalEstimatedScore: number | null
  maxTotalScore: number
  startingRecommendation: boolean
  onStartRecommendation: (rec: SectionRecommendation) => void
  onSelectMicroSkill?: (subType: MicroSkillStat['subType']) => void
}

/**
 * 5 项微技能胜率 + 今日补强推荐条（单层 Surface + 细线分区，严禁卡中卡）。
 */
export function MicroSkillsAndRecommendation({
  microSkills,
  recommendation,
  weightedLossHint,
  totalEstimatedScore,
  maxTotalScore,
  startingRecommendation,
  onStartRecommendation,
  onSelectMicroSkill
}: MicroSkillsAndRecommendationProps): React.JSX.Element {
  const hasSkillSamples = microSkills.some((s) => s.total > 0)
  const [skillsOpen, setSkillsOpen] = useState(hasSkillSamples)

  return (
    <Surface elevation="raised" padding="none" className="overflow-hidden">
      {/* 顶部：今日补强推荐与加权失分诊断 */}
      {recommendation && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-accent-soft/35 px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand" className="gap-1 text-micro">
                <SparklesIcon size="xs" />
                今日补强推荐
              </Badge>
              <span className="text-body font-semibold text-ink">{recommendation.title}</span>
              <span className="tnum font-mono text-caption text-ink-3">
                约 {recommendation.estimatedMinutes} 分钟
              </span>
            </div>
            <p className="mt-1 text-fine text-ink-2">
              {recommendation.reason}
              {weightedLossHint ? ` · ${weightedLossHint}` : ''}
            </p>
          </div>

          <Button
            variant="primary"
            size="sm"
            loading={startingRecommendation}
            leftIcon={<PlayIcon size="xs" />}
            onClick={() => onStartRecommendation(recommendation)}
            className="shrink-0"
          >
            立即开练推荐
          </Button>
        </div>
      )}

      {/* 下半部：5 项微技能胜率矩阵 + 听力总估分 */}
      <div className="px-5 py-4">
        <button
          type="button"
          aria-expanded={skillsOpen}
          onClick={() => setSkillsOpen((v) => !v)}
          className="group flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <div className="flex items-center gap-2">
            <ChevronRightIcon
              size="sm"
              className={cn(
                'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
                skillsOpen && 'rotate-90'
              )}
            />
            <SectionLabel index="SKILL">五项听力微技能胜率</SectionLabel>
          </div>
          <div className="flex items-baseline gap-1.5 font-mono text-caption text-ink-3 tnum">
            <span>听力估算总分</span>
            <span className="text-body font-semibold text-ink">
              {totalEstimatedScore !== null ? totalEstimatedScore.toFixed(1) : '--'}
            </span>
            <span>/ {maxTotalScore.toFixed(1)}</span>
          </div>
        </button>

        <Collapsible open={skillsOpen}>
          <div className="mt-3 grid grid-cols-2 gap-3 @[740px]:grid-cols-5">
          {microSkills.map((skill) => {
            const pct = skill.accuracy !== null ? Math.round(skill.accuracy * 100) : null
            const toneClass =
              pct === null
                ? 'bg-line-strong'
                : pct >= 80
                  ? 'bg-ok'
                  : pct < 65
                    ? 'bg-bad'
                    : 'bg-accent'

            return (
              <button
                key={skill.subType}
                type="button"
                onClick={() => onSelectMicroSkill?.(skill.subType)}
                title={`点击按「${skill.subType}」筛选专项练习`}
                className="group flex flex-col gap-1.5 rounded-ctl border border-line bg-surface-sunken/50 px-3 py-2.5 text-left transition-colors hover:border-accent/55 hover:bg-surface"
              >
                <div className="flex items-baseline justify-between gap-1">
                  <span className="truncate text-fine font-medium text-ink group-hover:text-accent">
                    {skill.subType}
                  </span>
                  <span
                    className={cn(
                      'tnum font-mono text-fine font-semibold',
                      pct === null
                        ? 'text-ink-4'
                        : pct >= 80
                          ? 'text-ok'
                          : pct < 65
                            ? 'text-bad'
                            : 'text-ink'
                    )}
                  >
                    {pct !== null ? `${pct}%` : '--'}
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-pill bg-line">
                  <div
                    className={cn('h-full rounded-pill transition-[width] duration-200', toneClass)}
                    style={{ width: `${pct ?? 0}%` }}
                  />
                </div>
                <span className="tnum font-mono text-micro text-ink-3">
                  {skill.total > 0 ? `${skill.correct} / ${skill.total} 题` : '暂无样本'}
                </span>
              </button>
            )
          })}
          </div>
        </Collapsible>
      </div>
    </Surface>
  )
}
