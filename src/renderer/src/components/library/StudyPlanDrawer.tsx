import type { DailyStudyPlan, StudyPlanTask } from '@shared/study-plan'
import type { SectionCode } from '@shared/types/domain'
import { cn } from '../../lib/cn'
import {
  AlertCircleIcon,
  Badge,
  BookOpenIcon,
  Button,
  ChevronRightIcon,
  ClockIcon,
  Dialog,
  HeadphonesIcon,
  SparklesIcon,
  Surface,
  TargetIcon,
  TrendingUpIcon
} from '../ui'

export interface StudyPlanDrawerProps {
  open: boolean
  onClose: () => void
  plan: DailyStudyPlan
  examTargetDate: string
  hasPapers?: boolean
  drilling?: boolean
  onOpenGoalSettings: () => void
  onNavigateTab: (tab: 'vocab' | 'wrongbook' | 'topic') => void
  onStartSmartDrill: () => void
  onOpenSectionDrill: (section: SectionCode) => void
}

function renderTaskIcon(taskId: StudyPlanTask['id']): React.JSX.Element {
  if (taskId === 'vocab') {
    return <BookOpenIcon size="sm" className="text-accent" />
  }
  if (taskId === 'drill') {
    return <HeadphonesIcon size="sm" className="text-accent" />
  }
  return <AlertCircleIcon size="sm" className="text-warn" />
}

export function StudyPlanDrawer({
  open,
  onClose,
  plan,
  examTargetDate,
  hasPapers = true,
  drilling = false,
  onOpenGoalSettings,
  onNavigateTab,
  onStartSmartDrill,
  onOpenSectionDrill
}: StudyPlanDrawerProps): React.JSX.Element {
  const handleTaskLaunch = (task: StudyPlanTask): void => {
    if (task.action === 'vocab') {
      onClose()
      onNavigateTab('vocab')
      return
    }
    if (task.action === 'wrongbook') {
      onClose()
      onNavigateTab('wrongbook')
      return
    }
    if (task.action === 'section-drill' && task.targetSection) {
      onClose()
      onOpenSectionDrill(task.targetSection)
      return
    }
    onClose()
    onStartSmartDrill()
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="今日备考学习计划"
      description={plan.phase.subtitle}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-caption text-ink-3">
            基于考期倒推与本地错题/词汇/正确率数据离线生成
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                onClose()
                onOpenGoalSettings()
              }}
            >
              调整考期与目标
            </Button>
            <Button size="sm" variant="primary" onClick={onClose}>
              知道了
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* 阶段策略总览 */}
        <Surface elevation="sunken" padding="md" className="space-y-3 border border-line">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={plan.phase.tone} className="font-medium">
                <TargetIcon size="xs" />
                <span>{plan.phase.label}</span>
              </Badge>
              {examTargetDate ? (
                <span className="tnum font-mono text-caption text-ink-3">
                  目标考期 {examTargetDate}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onOpenGoalSettings()
                  }}
                  className="text-caption text-accent hover:underline"
                >
                  + 设定目标考期以启用倒推冲刺
                </button>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-caption text-ink-2">
              <ClockIcon size="xs" className="text-ink-3" />
              <span>
                今日总分配{' '}
                <strong className="tnum font-mono text-ink">{plan.dailyGoalMinutes}</strong> 分钟
              </span>
            </div>
          </div>

          <p className="text-fine leading-relaxed text-ink-2">{plan.phase.strategy}</p>

          <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-3">
            <div className="rounded-ctl border border-line bg-surface px-3 py-2">
              <div className="flex items-center gap-1.5 text-caption text-ink-3">
                <TrendingUpIcon size="xs" />
                <span>每周建议套卷</span>
              </div>
              <div className="mt-1 tnum font-mono text-body font-semibold text-ink">
                {plan.weeklyPaperTarget} 套 / 周
              </div>
            </div>

            <div className="rounded-ctl border border-line bg-surface px-3 py-2">
              <div className="flex items-center gap-1.5 text-caption text-ink-3">
                <BookOpenIcon size="xs" />
                <span>到期词汇待复习</span>
              </div>
              <div
                className={cn(
                  'mt-1 tnum font-mono text-body font-semibold',
                  plan.vocabDueCount > 0 ? 'text-accent' : 'text-ink'
                )}
              >
                {plan.vocabDueCount} 词
              </div>
            </div>

            <div className="rounded-ctl border border-line bg-surface px-3 py-2">
              <div className="flex items-center gap-1.5 text-caption text-ink-3">
                <SparklesIcon size="xs" />
                <span>待清错题均摊</span>
              </div>
              <div
                className={cn(
                  'mt-1 tnum font-mono text-body font-semibold',
                  plan.dailyWrongQuota > 0 ? 'text-warn' : 'text-ink'
                )}
              >
                {plan.dailyWrongQuota > 0
                  ? `${plan.dailyWrongQuota} 题/日（共 ${plan.pendingWrongCount}）`
                  : '已清零'}
              </div>
            </div>
          </div>
        </Surface>

        {/* 今日三项量化任务卡 */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-caption font-semibold uppercase tracking-wide text-ink-3">
              今日三项量化任务
            </h3>
            <span className="tnum font-mono text-caption text-ink-3">
              合计 {plan.tasks.reduce((sum, t) => sum + t.minutes, 0)} 分钟
            </span>
          </div>

          <div className="space-y-2.5">
            {plan.tasks.map((task, idx) => {
              const isDrillAction =
                task.action === 'section-drill' || task.action === 'smart-drill'
              const actionDisabled = isDrillAction && (!hasPapers || (task.action === 'smart-drill' && drilling))

              return (
                <Surface
                  key={task.id}
                  elevation="flat"
                  padding="md"
                  className="flex flex-col justify-between gap-3 border border-line bg-surface sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-pill bg-surface-sunken font-mono text-caption font-semibold text-ink-2">
                        {idx + 1}
                      </span>
                      {renderTaskIcon(task.id)}
                      <span className="text-body font-semibold text-ink">{task.title}</span>
                      <Badge tone={task.minutes > 0 ? 'neutral' : 'neutral'} className="tnum font-mono">
                        {task.minutes} 分钟
                      </Badge>
                      <span className="text-caption font-medium text-accent">{task.quotaLabel}</span>
                    </div>
                    <p className="text-caption leading-relaxed text-ink-2">{task.detail}</p>
                  </div>

                  <div className="shrink-0">
                    <Button
                      size="sm"
                      variant={idx === 1 ? 'primary' : 'outline'}
                      disabled={actionDisabled}
                      loading={task.action === 'smart-drill' && drilling}
                      title={
                        isDrillAction && !hasPapers ? '题库为空，请先导入真题素材' : undefined
                      }
                      onClick={() => handleTaskLaunch(task)}
                    >
                      <span>{task.actionLabel}</span>
                      <ChevronRightIcon size="xs" />
                    </Button>
                  </div>
                </Surface>
              )
            })}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
