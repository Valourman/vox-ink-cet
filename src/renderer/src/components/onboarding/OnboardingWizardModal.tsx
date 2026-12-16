import { useEffect, useMemo, useState } from 'react'
import { diffCalendarDays, formatLocalDate } from '@shared/date'
import { swallow } from '@shared/swallow'
import { useShallow } from 'zustand/react/shallow'
import { cn } from '../../lib/cn'
import { useSettingsStore, type TargetExamLevel } from '../../stores/settings.store'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  Badge,
  BookOpenIcon,
  Button,
  CheckCircleIcon,
  CheckIcon,
  ClockIcon,
  Dialog,
  GraduationCapIcon,
  HeadphonesIcon,
  Input,
  SectionLabel,
  SettingsIcon,
  SparklesIcon,
  TargetIcon
} from '../ui'

export interface OnboardingWizardModalProps {
  open: boolean
  onSelectLevelFilter: (level: TargetExamLevel) => void
  onOpenAiSettings: () => void
}

type WizardStep = 1 | 2 | 3

interface ExamDatePreset {
  date: string
  title: string
  subtitle: string
}

const DAILY_GOAL_PRESETS = [15, 30, 45, 60] as const

const LEVEL_CARDS: ReadonlyArray<{
  level: TargetExamLevel
  badge: string
  title: string
  subtitle: string
  wordbookLabel: string
}> = [
  {
    level: 'CET4',
    badge: '四级 · CET-4',
    title: '大学英语四级备考',
    subtitle: '匹配四级真题库与「CET-4 核心词」词书，打牢听力与阅读基础。',
    wordbookLabel: '默认词书：cet4_core'
  },
  {
    level: 'CET6',
    badge: '六级 · CET-6',
    title: '大学英语六级备考',
    subtitle: '匹配六级真题库与「CET-6 核心词」词书，冲刺高分精听与精读。',
    wordbookLabel: '默认词书：cet6_core'
  }
]

const STEPS: ReadonlyArray<{ step: WizardStep; code: string; label: string }> = [
  { step: 1, code: '01', label: '备考级别' },
  { step: 2, code: '02', label: '考期与目标' },
  { step: 3, code: '03', label: '离线就绪' }
]

/**
 * 动态计算未来最近两场四六级笔试周六（每年 6 月中旬与 12 月中旬周六）。
 * 12–18 日连续 7 天必含唯一一个周六，作为考期快捷胶囊。
 */
function getUpcomingCetExamSaturdays(now: Date = new Date()): ExamDatePreset[] {
  const todayStr = formatLocalDate(now)
  const startYear = now.getFullYear()
  const presets: ExamDatePreset[] = []

  for (let year = startYear; year <= startYear + 2 && presets.length < 2; year += 1) {
    for (const month of [6, 12] as const) {
      let saturdayDate: Date | null = null
      for (let day = 12; day <= 18; day += 1) {
        const candidate = new Date(year, month - 1, day)
        if (candidate.getDay() === 6) {
          saturdayDate = candidate
          break
        }
      }
      if (!saturdayDate) continue
      const dateStr = formatLocalDate(saturdayDate)
      if (dateStr < todayStr) continue
      presets.push({
        date: dateStr,
        title: `${year} 年 ${month} 月考期`,
        subtitle: `${dateStr} · 周六`
      })
      if (presets.length >= 2) break
    }
  }

  return presets
}

export function OnboardingWizardModal({
  open,
  onSelectLevelFilter,
  onOpenAiSettings
}: OnboardingWizardModalProps): React.JSX.Element {
  const [step, setStep] = useState<WizardStep>(1)

  const {
    targetExamLevel,
    setTargetExamLevel,
    examTargetDate,
    setExamTargetDate,
    dailyGoalMinutes,
    setDailyGoalMinutes,
    setOnboardingCompleted
  } = useSettingsStore(
    useShallow((s) => ({
      targetExamLevel: s.targetExamLevel,
      setTargetExamLevel: s.setTargetExamLevel,
      examTargetDate: s.examTargetDate,
      setExamTargetDate: s.setExamTargetDate,
      dailyGoalMinutes: s.dailyGoalMinutes,
      setDailyGoalMinutes: s.setDailyGoalMinutes,
      setOnboardingCompleted: s.setOnboardingCompleted
    }))
  )

  useEffect(() => {
    if (open) {
      setStep(1)
    }
  }, [open])

  const todayStr = formatLocalDate()
  const examPresets = useMemo(() => getUpcomingCetExamSaturdays(), [])
  const remainingDays = useMemo(() => {
    if (!examTargetDate) return null
    return diffCalendarDays(examTargetDate, todayStr)
  }, [examTargetDate, todayStr])

  const applyExamLevel = (level: TargetExamLevel): void => {
    setTargetExamLevel(level)
    onSelectLevelFilter(level)
    const bookId = level === 'CET4' ? 'cet4_core' : 'cet6_core'
    void window.api.settings.set('vocab.activeBook', bookId).catch(swallow('onboarding.selectWordbook'))
  }

  const handleSkipOrFinish = (): void => {
    setOnboardingCompleted(true)
  }

  const handleNextFromStep1 = (): void => {
    applyExamLevel(targetExamLevel)
    setStep(2)
  }

  const handleGoAiSettings = (): void => {
    setOnboardingCompleted(true)
    onOpenAiSettings()
  }

  const footer = (
    <div className="flex w-full flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        {step > 1 && (
          <Button
            size="sm"
            variant="ghost"
            leftIcon={<ArrowLeftIcon size="xs" />}
            onClick={() => setStep((prev) => (prev === 3 ? 2 : 1))}
          >
            上一步
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={handleSkipOrFinish}>
          跳过引导
        </Button>
      </div>

      <div className="flex items-center gap-2">
        {step === 1 && (
          <Button
            size="md"
            variant="primary"
            rightIcon={<ArrowRightIcon size="xs" />}
            onClick={handleNextFromStep1}
          >
            下一步
          </Button>
        )}
        {step === 2 && (
          <Button
            size="md"
            variant="primary"
            rightIcon={<ArrowRightIcon size="xs" />}
            onClick={() => setStep(3)}
          >
            下一步
          </Button>
        )}
        {step === 3 && (
          <>
            <Button
              size="md"
              variant="outline"
              leftIcon={<SettingsIcon size="xs" />}
              onClick={handleGoAiSettings}
            >
              去配置 AI 接口
            </Button>
            <Button
              size="md"
              variant="primary"
              rightIcon={<ArrowRightIcon size="xs" />}
              onClick={handleSkipOrFinish}
            >
              开始精研
            </Button>
          </>
        )}
      </div>
    </div>
  )

  return (
    <Dialog
      open={open}
      onClose={handleSkipOrFinish}
      title="声墨四六级 · 备考档案初始化"
      description="3 步完成基础备考设定，所有配置后续均可在「设置 → 训练偏好」随时调整。"
      size="lg"
      footer={footer}
    >
      <div className="space-y-6">
        <nav aria-label="新手引导步骤" className="grid grid-cols-3 gap-2">
          {STEPS.map((item) => {
            const active = item.step === step
            const passed = item.step < step
            return (
              <div
                key={item.step}
                className={cn(
                  'flex items-center gap-2 rounded-ctl border px-3 py-2 transition-colors',
                  active
                    ? 'border-accent bg-accent-soft/60 text-ink'
                    : passed
                      ? 'border-ok/40 bg-ok-soft/40 text-ink-2'
                      : 'border-line bg-surface-sunken/50 text-ink-3'
                )}
              >
                <span
                  className={cn(
                    'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-pill font-mono text-micro font-medium tnum',
                    active
                      ? 'bg-accent text-accent-ink'
                      : passed
                        ? 'bg-ok text-ok-ink'
                        : 'bg-surface text-ink-3'
                  )}
                >
                  {passed ? <CheckIcon size="xs" /> : item.code}
                </span>
                <span className="truncate text-fine font-medium">{item.label}</span>
              </div>
            )
          })}
        </nav>

        {step === 1 && (
          <div className="space-y-4">
            <SectionLabel index="01" ruled>
              选择本次目标备考级别
            </SectionLabel>
            <p className="text-body text-ink-2">
              选择后将自动同步首页真题库筛选与词书默认级别（仍可随时切换查看全部试卷）。
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {LEVEL_CARDS.map((card) => {
                const selected = targetExamLevel === card.level
                return (
                  <button
                    key={card.level}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => applyExamLevel(card.level)}
                    className={cn(
                      'group flex flex-col justify-between rounded-card border p-4 text-left transition-all',
                      selected
                        ? 'border-accent bg-accent-soft/45 shadow-sm'
                        : 'border-line bg-surface hover:border-line-strong hover:bg-surface-sunken/40'
                    )}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Badge tone={selected ? 'brand' : 'neutral'}>{card.badge}</Badge>
                        {selected && (
                          <span className="inline-flex h-5 w-5 items-center justify-center rounded-pill bg-accent text-accent-ink">
                            <CheckIcon size="xs" />
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-title font-semibold text-ink">
                        <GraduationCapIcon size="sm" className="text-accent" />
                        <span>{card.title}</span>
                      </div>
                      <p className="text-fine leading-relaxed text-ink-2">{card.subtitle}</p>
                    </div>
                    <p className="mt-3 border-t border-line pt-2.5 font-mono text-caption text-ink-3">
                      {card.wordbookLabel}
                    </p>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div className="space-y-3">
              <SectionLabel
                index="02-A"
                ruled
                aside={
                  remainingDays !== null && (
                    <Badge tone={remainingDays >= 0 ? 'brand' : 'warn'} className="tnum">
                      {remainingDays >= 0 ? `距目标考期 ${remainingDays} 天` : '已过所选日期'}
                    </Badge>
                  )
                }
              >
                设定目标考期（可选）
              </SectionLabel>
              <div className="flex flex-wrap gap-2">
                {examPresets.map((preset) => {
                  const selected = examTargetDate === preset.date
                  return (
                    <button
                      key={preset.date}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setExamTargetDate(preset.date)}
                      className={cn(
                        'inline-flex min-h-9 items-center gap-2 rounded-pill border px-3.5 py-1.5 text-fine transition-colors',
                        selected
                          ? 'border-accent bg-accent text-accent-ink font-medium'
                          : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink'
                      )}
                    >
                      <TargetIcon size="xs" />
                      <span>{preset.title}</span>
                      <span
                        className={cn(
                          'font-mono text-caption tnum',
                          selected ? 'text-accent-ink/85' : 'text-ink-3'
                        )}
                      >
                        {preset.subtitle}
                      </span>
                    </button>
                  )
                })}
              </div>
              <Input
                label="自定义目标考期"
                type="date"
                value={examTargetDate}
                onChange={(e) => setExamTargetDate(e.target.value)}
                hint="设置后将在首页学习总控台实时展示倒计时"
              />
            </div>

            <div className="space-y-3">
              <SectionLabel index="02-B" ruled>
                每日专注学习目标
              </SectionLabel>
              <div className="flex flex-wrap gap-2">
                {DAILY_GOAL_PRESETS.map((minutes) => {
                  const selected = dailyGoalMinutes === minutes
                  return (
                    <button
                      key={minutes}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setDailyGoalMinutes(minutes)}
                      className={cn(
                        'inline-flex min-h-9 items-center gap-1.5 rounded-pill border px-4 py-1.5 text-fine font-medium transition-colors tnum',
                        selected
                          ? 'border-accent bg-accent text-accent-ink'
                          : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink'
                      )}
                    >
                      <ClockIcon size="xs" />
                      <span>{minutes} 分钟 / 天</span>
                    </button>
                  )
                })}
              </div>
              <p className="text-caption text-ink-3">
                当前设定每日专注 <span className="font-mono font-medium text-ink tnum">{dailyGoalMinutes}</span>{' '}
                分钟，可在设置中以 5 分钟步长微调（10–180 分钟）。
              </p>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <SectionLabel index="03" ruled>
              准备就绪 · 核心功能 100% 离线可用
            </SectionLabel>

            <div className="rounded-card border border-ok/35 bg-ok-soft/45 p-4">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl bg-ok text-ok-ink">
                  <CheckCircleIcon size="md" />
                </span>
                <div className="space-y-1.5">
                  <p className="text-title font-semibold text-ink">
                    真题精听 / 阅读 / 背词 / 查词 100% 离线可用
                  </p>
                  <p className="text-fine leading-relaxed text-ink-2">
                    内置全套四六级真题音频、逐句精听原文、阅读文章、核心词书与本地词典——无需联网或填写任何 API 密钥即可立即开始刷题。
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-ctl border border-line bg-surface-sunken/50 p-3.5">
                <div className="flex items-center gap-2 text-fine font-medium text-ink">
                  <HeadphonesIcon size="sm" className="text-accent" />
                  <span>本地精研引擎</span>
                </div>
                <p className="mt-1.5 text-caption leading-relaxed text-ink-3">
                  波形精听复读、AB 循环、真题整卷模考、阅读批注与错题本均在本地数据库运行。
                </p>
              </div>
              <div className="rounded-ctl border border-line bg-surface-sunken/50 p-3.5">
                <div className="flex items-center gap-2 text-fine font-medium text-ink">
                  <SparklesIcon size="sm" className="text-accent" />
                  <span>可选 AI 增强</span>
                </div>
                <p className="mt-1.5 text-caption leading-relaxed text-ink-3">
                  如需 AI 作文/翻译批改与长难句深度解析，可点击下方「去配置 AI 接口」，或日后在设置中随时开启。
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-ctl border border-line bg-surface px-3.5 py-2.5 text-caption text-ink-2">
              <BookOpenIcon size="xs" className="text-ink-3" />
              <span>当前档案：</span>
              <Badge tone="brand">{targetExamLevel === 'CET4' ? 'CET-4 四级' : 'CET-6 六级'}</Badge>
              {examTargetDate && <Badge tone="neutral">考期 {examTargetDate}</Badge>}
              <Badge tone="neutral" className="tnum">
                每日 {dailyGoalMinutes} 分钟
              </Badge>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  )
}
