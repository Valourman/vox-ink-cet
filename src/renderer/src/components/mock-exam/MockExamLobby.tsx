import { useState } from 'react'
import type {
  MockExamMode,
  MockIncompleteSessionInfo,
  MockLobbyOverview,
  MockOfficialPaperCard
} from '@shared/types/domain'
import { cn } from '../../lib/cn'
import { PageHeader } from '../layout'
import {
  AlertTriangleIcon,
  Badge,
  Button,
  ChevronRightIcon,
  Collapsible,
  Dialog,
  EmptyState,
  Input,
  SearchIcon,
  Segmented,
  SparklesIcon,
  Surface,
  type SegmentedOption
} from '../ui'

interface MockExamLobbyProps {
  overview: MockLobbyOverview
  busyAction?: string | null
  onStartOfficial: (paper: MockOfficialPaperCard, mode: MockExamMode) => void
  onStartComposed: (level: 'CET4' | 'CET6', mode: MockExamMode) => void
  onResumeSession: (session: MockIncompleteSessionInfo) => void
  onAbandonSession: (sessionId: string) => void
  onViewReport: (sessionId: string) => void
}

const LEVEL_OPTIONS: SegmentedOption<'CET4' | 'CET6'>[] = [
  { label: 'CET-4 四级全卷（125 分钟）', value: 'CET4' },
  { label: 'CET-6 六级全卷（130 分钟）', value: 'CET6' }
]

const MODE_OPTIONS: SegmentedOption<MockExamMode>[] = [
  { label: '严格考场模式（推荐）', value: 'strict' },
  { label: '自由计时模式', value: 'free' }
]

const STAGE_LABEL: Record<string, string> = {
  writing: 'Part I 写作中',
  listening: 'Part II 听力中',
  reading_translation: '答题卡 2（阅读 + 翻译）'
}

export default function MockExamLobby({
  overview,
  busyAction = null,
  onStartOfficial,
  onStartComposed,
  onResumeSession,
  onAbandonSession,
  onViewReport
}: MockExamLobbyProps): React.JSX.Element {
  const [level, setLevel] = useState<'CET4' | 'CET6'>('CET6')
  const [mode, setMode] = useState<MockExamMode>('strict')
  const [query, setQuery] = useState('')
  const [rulesOpen, setRulesOpen] = useState(overview.recentSessions.length === 0)
  const [showAllSessions, setShowAllSessions] = useState(false)
  const [pendingAbandonSession, setPendingAbandonSession] =
    useState<MockIncompleteSessionInfo | null>(null)
  const isBusy = busyAction !== null

  const filteredPapers = overview.papers.filter((p) => {
    if (p.level !== level) return false
    const q = query.trim().toLowerCase()
    if (q && !p.title.toLowerCase().includes(q)) return false
    return true
  })

  return (
    <div>
      <PageHeader
        eyebrow="05 · FULL-PAPER MOCK EXAM"
        title="710 分全真整卷模考中心"
        description="严格还原四六级「两张答题卡分段硬限时 + 收缴答题卡 1」真实考场流程，交卷自动归集听力错题、同步阅读与写译记录并产出四维 710 分诊断报告。"
        aside={
          overview.bestTotalScore !== null
            ? `历史最高 ${overview.bestTotalScore.toFixed(1)} / 710`
            : undefined
        }
      />

      <div className="space-y-6">
        {/* 未完成断点续考横幅 */}
        {overview.incompleteSession && (
          <Surface
            elevation="raised"
            padding="md"
            className="border-warn/50 bg-warn-soft/25"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangleIcon size="md" className="mt-0.5 shrink-0 text-warn" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-body font-semibold text-ink">
                      检测到未完成的全真模考：{overview.incompleteSession.title}
                    </span>
                    <Badge tone="warn">
                      {STAGE_LABEL[overview.incompleteSession.currentStage] ?? '进行中'}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-fine text-ink-3">
                    考场已自动保存断点草稿与答案，点击「继续考场」可从当前阶段无缝恢复。
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={isBusy}
                  loading={busyAction === `abandon:${overview.incompleteSession.sessionId}`}
                  onClick={() => setPendingAbandonSession(overview.incompleteSession!)}
                >
                  放弃本次
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={isBusy}
                  loading={busyAction === `resume:${overview.incompleteSession.sessionId}`}
                  onClick={() => onResumeSession(overview.incompleteSession!)}
                >
                  继续考场
                </Button>
              </div>
            </div>
          </Surface>
        )}

        {/* 开考参数与流程说明 */}
        <Surface elevation="raised" padding="md" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              aria-label="选择模考级别"
              options={LEVEL_OPTIONS}
              value={level}
              onChange={setLevel}
            />
            <Segmented
              aria-label="选择考场模式"
              options={MODE_OPTIONS}
              value={mode}
              onChange={setMode}
            />
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={rulesOpen}
              onClick={() => setRulesOpen((v) => !v)}
              className="ml-auto"
            >
              <ChevronRightIcon
                size="xs"
                className={cn(
                  'transition-transform duration-150 motion-reduce:transition-none',
                  rulesOpen && 'rotate-90'
                )}
              />
              <span>{rulesOpen ? '收起考场流程' : '三阶段考场流程说明'}</span>
            </Button>
          </div>

          <Collapsible open={rulesOpen}>
            <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 text-caption md:grid-cols-3">
              <div className="rounded-ctl border border-line bg-surface-sunken/50 px-3 py-2.5">
                <span className="font-mono font-semibold text-accent">Stage 1 · 答题卡 1 正面</span>
                <p className="mt-1 text-fine font-medium text-ink">Part I 写作（30 分钟）</p>
                <p className="mt-0.5 text-ink-3">
                  {mode === 'strict'
                    ? '禁用查词与 AI 提纲，不可提前偷看听力；归零自动切入听力'
                    : '支持自由切换与暂停，可按个人节奏控制写作用时'}
                </p>
              </div>
              <div className="rounded-ctl border border-line bg-surface-sunken/50 px-3 py-2.5">
                <span className="font-mono font-semibold text-accent">Stage 2 · 答题卡 1 背面</span>
                <p className="mt-1 text-fine font-medium text-ink">
                  Part II 听力（{level === 'CET4' ? '25 分钟' : '30 分钟'}，播完即收卡）
                </p>
                <p className="mt-0.5 text-ink-3">
                  {mode === 'strict'
                    ? '1.0x 自动播放且禁暂停拖拽，须边听边选；播完立即停笔收缴答题卡 1（无额外涂卡时间）'
                    : '可自由控制播放进度，音频播完后手动确认收缴答题卡 1 并进入答题卡 2'}
                </p>
              </div>
              <div className="rounded-ctl border border-line bg-surface-sunken/50 px-3 py-2.5">
                <span className="font-mono font-semibold text-accent">Stage 3 · 答题卡 2</span>
                <p className="mt-1 text-fine font-medium text-ink">
                  Part III 阅读 + Part IV 翻译（70 分钟）
                </p>
                <p className="mt-0.5 text-ink-3">
                  阅读建议 40 分钟、翻译建议 30 分钟；70 分钟内可自由切换与打标，归零整卷自动收卷
                </p>
              </div>
            </div>
          </Collapsible>
        </Surface>

        {/* 智能拼卷兜底卡 */}
        <Surface
          elevation="raised"
          padding="md"
          className="border-accent/35 bg-accent-soft/25"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <SparklesIcon size="sm" className="text-accent" />
                <h2 className="text-body font-semibold text-ink">
                  抽取未做真题智能组整卷（防刷熟模式）
                </h2>
                <Badge tone="brand">{level === 'CET4' ? 'CET-4' : 'CET-6'}</Badge>
              </div>
              <p className="text-fine text-ink-3">
                优先从未练习过的听力、阅读与写译真题中各抽取 1 套，实时合成为全新 710 分全真整卷。
              </p>
            </div>

            <Button
              size="md"
              variant="primary"
              disabled={isBusy}
              loading={busyAction === `composed:${level}`}
              onClick={() => onStartComposed(level, mode)}
            >
              立即智能组卷开考
            </Button>
          </div>
        </Surface>

        {/* 官方配齐整卷列表 */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-title font-semibold text-ink">
              官方同考期原卷全科模考（{filteredPapers.length} 套）
            </h2>
            <Input
              type="search"
              size="sm"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索年份或卷号…"
              leftIcon={<SearchIcon size="sm" />}
              containerClassName="w-56"
            />
          </div>

          {filteredPapers.length === 0 ? (
            <EmptyState title="未找到匹配的整卷模考" hint="尝试切换级别或清空搜索关键词。" />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredPapers.map((card) => (
                <Surface
                  key={`${card.level}-${card.year}-${card.month}-${card.setNo}`}
                  elevation="raised"
                  padding="md"
                  className="flex flex-col justify-between gap-3 transition-colors hover:border-accent/60"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="tnum font-display text-heading leading-none text-ink">
                          {card.year}.{String(card.month).padStart(2, '0')}
                        </span>
                        <Badge tone={card.level === 'CET4' ? 'sectionA' : 'sectionB'}>
                          {card.level === 'CET4' ? 'CET-4' : 'CET-6'}
                        </Badge>
                        <Badge tone="brand">第 {card.setNo} 套</Badge>
                        {card.sharedListeningAudio && (
                          <Badge tone="warn">听力同考期共用卷</Badge>
                        )}
                      </div>
                      {card.bestTotalScore !== null && (
                        <Badge tone="ok" className="tnum">
                          最高 {card.bestTotalScore.toFixed(1)} / 710
                        </Badge>
                      )}
                    </div>
                    <p className="text-fine text-ink-3">
                      已配齐：Part I 写作 + Part II 听力 (25题) + Part III 阅读 (30题) + Part IV 翻译
                    </p>
                  </div>

                  <div className="flex items-center justify-between border-t border-line pt-3">
                    <span className="text-caption text-ink-3">
                      {card.completedCount > 0 ? `已完赛 ${card.completedCount} 次` : '尚未模考'}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      loading={
                        busyAction ===
                        `official:${card.level}-${card.year}-${card.month}-${card.setNo}`
                      }
                      onClick={() => onStartOfficial(card, mode)}
                    >
                      开始全真模考
                    </Button>
                  </div>
                </Surface>
              ))}
            </div>
          )}
        </div>

        {/* 历史模考成绩列表 */}
        {overview.recentSessions.length > 0 && (
          <Surface elevation="raised" padding="md" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-title font-semibold text-ink">
                近期 710 分模考记录（{overview.recentSessions.length} 场）
              </h2>
              {overview.recentSessions.length > 5 && (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-expanded={showAllSessions}
                  onClick={() => setShowAllSessions((v) => !v)}
                >
                  {showAllSessions
                    ? '收起早期记录'
                    : `展开全部 ${overview.recentSessions.length} 场`}
                </Button>
              )}
            </div>
            <div className="divide-y divide-line">
              {overview.recentSessions.slice(0, 5).map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-fine font-semibold text-ink">{s.title}</span>
                      <Badge tone={s.mode === 'strict' ? 'brand' : 'neutral'}>
                        {s.mode === 'strict' ? '严格模式' : '自由模式'}
                      </Badge>
                      {s.totalScore !== null ? (
                        <Badge tone={s.totalScore >= 425 ? 'ok' : 'warn'} className="tnum">
                          估算总分 {s.totalScore.toFixed(1)} / 710
                        </Badge>
                      ) : (
                        <Badge tone="neutral">客观分已出 · 待评写译</Badge>
                      )}
                    </div>
                    <p className="tnum font-mono text-caption text-ink-3">
                      听 {s.listeningScore?.toFixed(1) ?? '—'} · 读 {s.readingScore?.toFixed(1) ?? '—'} · 写{' '}
                      {s.writingScore?.toFixed(1) ?? '待评'} · 译 {s.translationScore?.toFixed(1) ?? '待评'}
                    </p>
                  </div>

                  <Button
                    size="sm"
                    variant="subtle"
                    disabled={isBusy}
                    loading={busyAction === `report:${s.id}`}
                    onClick={() => onViewReport(s.id)}
                  >
                    查看成绩单与复盘
                  </Button>
                </div>
              ))}
            </div>
            {overview.recentSessions.length > 5 && (
              <Collapsible open={showAllSessions}>
                <div className="divide-y divide-line border-t border-line">
                  {overview.recentSessions.slice(5).map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5 last:pb-1"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-fine font-semibold text-ink">{s.title}</span>
                          <Badge tone={s.mode === 'strict' ? 'brand' : 'neutral'}>
                            {s.mode === 'strict' ? '严格模式' : '自由模式'}
                          </Badge>
                          {s.totalScore !== null ? (
                            <Badge tone={s.totalScore >= 425 ? 'ok' : 'warn'} className="tnum">
                              估算总分 {s.totalScore.toFixed(1)} / 710
                            </Badge>
                          ) : (
                            <Badge tone="neutral">客观分已出 · 待评写译</Badge>
                          )}
                        </div>
                        <p className="tnum font-mono text-caption text-ink-3">
                          听 {s.listeningScore?.toFixed(1) ?? '—'} · 读{' '}
                          {s.readingScore?.toFixed(1) ?? '—'} · 写{' '}
                          {s.writingScore?.toFixed(1) ?? '待评'} · 译{' '}
                          {s.translationScore?.toFixed(1) ?? '待评'}
                        </p>
                      </div>

                      <Button
                        size="sm"
                        variant="subtle"
                        disabled={isBusy}
                        loading={busyAction === `report:${s.id}`}
                        onClick={() => onViewReport(s.id)}
                      >
                        查看成绩单与复盘
                      </Button>
                    </div>
                  ))}
                </div>
              </Collapsible>
            )}
          </Surface>
        )}
      </div>

      <Dialog
        open={pendingAbandonSession !== null}
        onClose={() => setPendingAbandonSession(null)}
        size="sm"
        title="放弃未完成的模考？"
        description="放弃后将永久清除本次断点保存的作答草稿与答题卡进度，不可恢复。"
        footer={
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setPendingAbandonSession(null)}
            >
              取消
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={isBusy}
              onClick={() => {
                const target = pendingAbandonSession
                setPendingAbandonSession(null)
                if (target) onAbandonSession(target.sessionId)
              }}
            >
              确认放弃
            </Button>
          </>
        }
      >
        {pendingAbandonSession && (
          <div className="space-y-2 text-body leading-relaxed text-ink-2">
            <p>
              即将清除套卷：<strong className="font-semibold text-ink">{pendingAbandonSession.title}</strong>
            </p>
            <p className="text-fine text-ink-3">
              当前阶段：{STAGE_LABEL[pendingAbandonSession.currentStage] ?? '进行中'}
            </p>
          </div>
        )}
      </Dialog>
    </div>
  )
}
