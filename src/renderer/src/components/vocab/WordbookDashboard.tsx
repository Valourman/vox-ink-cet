import { useState } from 'react'
import type {
  VocabStudyMethod,
  WordbookId,
  WordbookStudyMode,
  WordbookSummary
} from '@shared/types/domain'
import { cn } from '../../lib/cn'
import {
  ORDER_POLICY_OPTIONS,
  SRS_PRESET_OPTIONS,
  STUDY_MODE_META
} from '../../lib/study-methods'
import {
  Badge,
  BookOpenIcon,
  Button,
  ChevronRightIcon,
  Collapsible,
  CollapsibleSection,
  HeadphonesIcon,
  KeyboardIcon,
  PlusIcon,
  Segmented,
  Select,
  SlidersIcon,
  SparklesIcon,
  Surface,
  type BadgeTone,
  type SegmentedOption
} from '../ui'
import { AutoPronounceToggle, PronounceSettingsPopover } from './PronounceControls'

interface WordbookDashboardProps {
  books: WordbookSummary[]
  activeBookId: WordbookId
  activeMethod: VocabStudyMethod
  allMethods: VocabStudyMethod[]
  onSelectBook: (id: WordbookId) => void
  onChangeDailyLimit: (limit: number) => Promise<void>
  onStartSession: (bookId: WordbookId, mode: WordbookStudyMode, extraNew?: boolean) => void
  onSelectMethod: (id: string) => void
  onOpenMethodModal: () => void
  onCreateCustomBook: () => void
  onManageCustomBook: (book: WordbookSummary) => void
}

const DAILY_LIMIT_OPTIONS: SegmentedOption<string>[] = [
  { label: '15 词/天', value: '15' },
  { label: '25 词/天', value: '25' },
  { label: '40 词/天', value: '40' },
  { label: '60 词/天', value: '60' }
]

const LEVEL_BADGE: Record<WordbookSummary['level'], { label: string; tone: BadgeTone }> = {
  CET4: { label: 'CET-4 考纲', tone: 'sectionA' },
  CET6: { label: 'CET-6 考纲', tone: 'sectionB' },
  ALL: { label: '四六级通用', tone: 'brand' },
  CUSTOM: { label: '自定义词库', tone: 'warn' }
}

export default function WordbookDashboard({
  books,
  activeBookId,
  activeMethod,
  allMethods,
  onSelectBook,
  onChangeDailyLimit,
  onStartSession,
  onSelectMethod,
  onOpenMethodModal,
  onCreateCustomBook,
  onManageCustomBook
}: WordbookDashboardProps): React.JSX.Element {
  const [updatingLimit, setUpdatingLimit] = useState(false)
  const [controlsOpen, setControlsOpen] = useState(false)

  const activeBook = books.find((b) => b.id === activeBookId) ?? books[0]
  const currentLimit = String(activeBook?.dailyNewLimit ?? 25)
  const builtinBooks = books.filter((b) => !b.isCustom)
  const customBooks = books.filter((b) => Boolean(b.isCustom))

  const modeMeta = STUDY_MODE_META[activeMethod.mode]
  const orderLabel =
    ORDER_POLICY_OPTIONS.find((o) => o.value === activeMethod.orderPolicy)?.label ?? '考频优先'
  const srsLabel =
    SRS_PRESET_OPTIONS.find((o) => o.value === activeMethod.srsPreset)?.label ?? '标准 SM-2'

  const handleLimitChange = async (val: string): Promise<void> => {
    setUpdatingLimit(true)
    try {
      await onChangeDailyLimit(Number(val))
    } finally {
      setUpdatingLimit(false)
    }
  }

  const renderBookCard = (book: WordbookSummary): React.JSX.Element => {
    const isSelected = book.id === activeBook?.id
    const doneCount = book.masteredCount + book.familiarCount
    const learnedPct =
      book.totalWords > 0 ? Math.round((book.learnedCount / book.totalWords) * 100) : 0
    const masteredPct =
      book.totalWords > 0 ? Math.round((doneCount / book.totalWords) * 100) : 0
    const lv = LEVEL_BADGE[book.level] ?? LEVEL_BADGE.CUSTOM
    const hasQuota = book.dueTodayCount > 0 || book.remainingNewToday > 0
    const isEmptyCustom = Boolean(book.isCustom && book.totalWords === 0)
    const allLearned = book.totalWords > 0 && !hasQuota && book.learnedCount >= book.totalWords

    return (
      <Surface
        key={book.id}
        elevation="raised"
        padding="md"
        className={cn(
          'flex flex-col justify-between transition-[border-color,box-shadow] duration-150',
          isSelected ? 'border-accent ring-1 ring-accent/30' : 'hover:border-line-strong'
        )}
      >
        <div className="space-y-3">
          {/* 顶部徽章与词库管理入口（置于选择按钮外部避免嵌套交互元素） */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={lv.tone}>{lv.label}</Badge>
              {isSelected && <Badge tone="ok">当前词书</Badge>}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {book.isCustom && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => onManageCustomBook(book)}
                  className="whitespace-nowrap"
                >
                  管理词条
                </Button>
              )}
              <span className="tnum font-mono text-caption text-ink-3">{book.totalWords} 词</span>
            </div>
          </div>

          <div
            role="button"
            tabIndex={0}
            aria-pressed={isSelected}
            aria-label={`选择词书：${book.title}`}
            className="cursor-pointer space-y-3 rounded-ctl focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            onClick={() => onSelectBook(book.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelectBook(book.id)
              }
            }}
          >
            <div>
              <h3 className="text-title font-semibold text-ink">{book.title}</h3>
              <p className="mt-1 line-clamp-2 text-fine leading-relaxed text-ink-3">
                {book.subtitle || (book.isCustom ? '个人自定义词库' : '')}
              </p>
            </div>

            {/* 进度条 */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-caption text-ink-3">
                <span>
                  已学 <strong className="tnum font-mono text-ink">{book.learnedCount}</strong> /{' '}
                  {book.totalWords} ({learnedPct}%)
                </span>
                <span>
                  已熟 <strong className="tnum font-mono text-ok">{doneCount}</strong> ({masteredPct}%)
                </span>
              </div>
              <div className="relative h-2 w-full overflow-hidden rounded-pill bg-surface-sunken">
                <div
                  role="progressbar"
                  aria-label={`${book.title} 已学进度`}
                  aria-valuemin={0}
                  aria-valuemax={Math.max(1, book.totalWords)}
                  aria-valuenow={book.learnedCount}
                  aria-valuetext={`已学 ${book.learnedCount} / ${book.totalWords} 词 (${learnedPct}%)`}
                  className="absolute inset-y-0 left-0 rounded-pill bg-accent/35 transition-[width] duration-200"
                  style={{ width: `${learnedPct}%` }}
                />
                <div
                  role="progressbar"
                  aria-label={`${book.title} 已熟进度`}
                  aria-valuemin={0}
                  aria-valuemax={Math.max(1, book.totalWords)}
                  aria-valuenow={doneCount}
                  aria-valuetext={`已熟 ${doneCount} / ${book.totalWords} 词 (${masteredPct}%)`}
                  className="absolute inset-y-0 left-0 rounded-pill bg-ok transition-[width] duration-200"
                  style={{ width: `${masteredPct}%` }}
                />
              </div>
            </div>

            {/* 今日任务指标 */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div className="rounded-ctl border border-line bg-surface-sunken/60 px-3 py-2">
                <span className="block text-micro text-ink-3">今日待复习</span>
                <span className="tnum font-mono text-heading font-semibold text-ink">
                  {book.dueTodayCount}
                </span>
              </div>
              <div className="rounded-ctl border border-line bg-surface-sunken/60 px-3 py-2">
                <span className="block text-micro text-ink-3">今日剩余新词</span>
                <span className="tnum font-mono text-heading font-semibold text-accent">
                  {book.remainingNewToday}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* 开刷按钮区 */}
        <div className="mt-4 space-y-2 border-t border-line pt-3">
          {isEmptyCustom ? (
            <>
              <Button
                size="sm"
                variant="outline"
                leftIcon={<PlusIcon size="sm" />}
                onClick={() => onManageCustomBook(book)}
                className="w-full whitespace-nowrap"
              >
                去导入词条
              </Button>
              <p className="text-center text-micro text-ink-3">
                该自定义词库尚无词条，导入单词或从生词本同步后即可开始背诵
              </p>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant={isSelected ? 'primary' : 'outline'}
                leftIcon={<BookOpenIcon size="sm" />}
                disabled={allLearned}
                onClick={() => onStartSession(book.id, activeMethod.mode, !hasQuota)}
                className="w-full whitespace-nowrap"
              >
                {activeMethod.name} · {modeMeta.shortLabel}
                {hasQuota ? ` (${book.dueTodayCount + book.remainingNewToday} 词)` : ' · 加练'}
              </Button>
              <div className="grid grid-cols-3 gap-1.5">
                <Button
                  size="sm"
                  variant="subtle"
                  leftIcon={<SparklesIcon size="xs" />}
                  disabled={allLearned}
                  onClick={() => onStartSession(book.id, 'flashcard', !hasQuota)}
                  className="whitespace-nowrap px-2 text-caption"
                >
                  极速翻卡
                </Button>
                <Button
                  size="sm"
                  variant="subtle"
                  leftIcon={<HeadphonesIcon size="xs" />}
                  disabled={allLearned}
                  onClick={() => onStartSession(book.id, 'listen_choice', !hasQuota)}
                  className="whitespace-nowrap px-2 text-caption"
                >
                  听音辨义
                </Button>
                <Button
                  size="sm"
                  variant="subtle"
                  leftIcon={<KeyboardIcon size="xs" />}
                  disabled={allLearned}
                  onClick={() => onStartSession(book.id, 'spelling', !hasQuota)}
                  className="whitespace-nowrap px-2 text-caption"
                >
                  听音拼写
                </Button>
              </div>
              {!hasQuota && book.learnedCount < book.totalWords && (
                <p className="text-center text-micro text-ink-3">
                  今日计划已清零，点击任意模式可加练 {book.dailyNewLimit} 个新词
                </p>
              )}
            </>
          )}
        </div>
      </Surface>
    )
  }

  return (
    <div className="space-y-6">
      {/* 顶部控制区：学习方法栏 + 发音与配额栏（默认收起，保留单行摘要） */}
      <Surface elevation="raised" padding="none">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <button
                type="button"
                aria-expanded={controlsOpen}
                onClick={() => setControlsOpen((v) => !v)}
                className="group flex min-h-8 min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-2 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <ChevronRightIcon
                  size="sm"
                  className={cn(
                    'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
                    controlsOpen && 'rotate-90'
                  )}
                />
                <span className="text-body font-semibold text-ink group-hover:text-accent">
                  学习方法：{activeMethod.name}
                </span>
                <Badge tone={activeMethod.isPreset ? 'brand' : 'warn'}>
                  {activeMethod.isPreset ? '预置' : '自定义'}
                </Badge>
                <Badge tone="neutral">{modeMeta.label}</Badge>
                <Badge tone="neutral" className="tnum">
                  每日 {currentLimit} 词
                </Badge>
              </button>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  size="xs"
                  variant="ghost"
                  aria-expanded={controlsOpen}
                  onClick={() => setControlsOpen((v) => !v)}
                >
                  {controlsOpen ? '收起配置' : '切换方法 / 发音'}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  leftIcon={<PlusIcon size="xs" />}
                  onClick={onCreateCustomBook}
                  className="whitespace-nowrap"
                >
                  + 新建词库
                </Button>
              </div>
            </div>

            <Collapsible open={controlsOpen}>
              <div className="space-y-4 border-t border-line px-4 py-4">
                {/* 学习方法栏 */}
                <div className="flex flex-col gap-3 border-b border-line pb-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="neutral">{orderLabel}</Badge>
                      <Badge tone="neutral">{srsLabel}</Badge>
                      <Badge tone="neutral" className="tnum">
                        {activeMethod.sessionSize} 词/轮
                      </Badge>
                    </div>
                    <p className="text-fine text-ink-3">{activeMethod.description}</p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Select
                      size="sm"
                      aria-label="快速切换学习方法"
                      value={activeMethod.id}
                      onChange={(e) => onSelectMethod(e.target.value)}
                      options={allMethods.map((m) => ({
                        label: m.isPreset ? m.name : `${m.name}（自定义）`,
                        value: m.id
                      }))}
                      containerClassName="min-w-44"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      leftIcon={<SlidersIcon size="xs" />}
                      onClick={onOpenMethodModal}
                      className="whitespace-nowrap"
                    >
                      自定义方法
                    </Button>
                  </div>
                </div>

                {/* 发音与配额栏 */}
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <PronounceSettingsPopover />
                    <AutoPronounceToggle />
                    <span className="text-caption text-ink-3">
                      支持真人离线缓存音库与系统语音自由切换
                    </span>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                    <span className="whitespace-nowrap text-caption font-medium text-ink-2">
                      每日新词目标
                    </span>
                    <Segmented
                      aria-label="每日新词目标"
                      options={DAILY_LIMIT_OPTIONS}
                      value={
                        DAILY_LIMIT_OPTIONS.some((o) => o.value === currentLimit)
                          ? currentLimit
                          : '25'
                      }
                      onChange={(v) => {
                        if (!updatingLimit) void handleLimitChange(v)
                      }}
                    />
                  </div>
                </div>
              </div>
            </Collapsible>
          </Surface>

      {/* 分区一：考纲与高频词书 */}
      <CollapsibleSection
        variant="header"
        index="01"
        title="考纲与高频词书"
        defaultOpen
        aside={
          <span className="text-caption text-ink-3">
            内置 {builtinBooks.length} 本 · 按近 10 年听读真题考频排序
          </span>
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {builtinBooks.map(renderBookCard)}
        </div>
      </CollapsibleSection>

      {/* 分区二：我的自定义词库 */}
      <CollapsibleSection
        variant="header"
        index="02"
        title="我的自定义词库"
        defaultOpen={customBooks.length > 0}
        aside={
          <div className="flex items-center gap-2">
            <span className="text-caption text-ink-3">
              {customBooks.length > 0 ? `共 ${customBooks.length} 本` : '自由建库导入'}
            </span>
            <Button
              size="xs"
              variant="ghost"
              leftIcon={<PlusIcon size="xs" />}
              onClick={onCreateCustomBook}
            >
              新建词库
            </Button>
          </div>
        }
      >
        {customBooks.length === 0 ? (
          <div className="flex flex-col items-center justify-between gap-4 rounded-card border border-dashed border-line-strong bg-surface-sunken/35 px-6 py-8 text-center sm:flex-row sm:text-left">
            <div className="space-y-1">
              <h3 className="text-body font-semibold text-ink">还没有创建自定义词库</h3>
              <p className="max-w-xl text-fine text-ink-3">
                支持粘贴英文单词列表（自动匹配词典补全音标与释义）、导入 TXT/CSV/TSV/JSON 文件，或一键把「我的生词本」导入为独立词书进行全模式训练。
              </p>
            </div>
            <Button
              size="sm"
              variant="primary"
              leftIcon={<PlusIcon size="xs" />}
              onClick={onCreateCustomBook}
              className="shrink-0 whitespace-nowrap"
            >
              新建 / 批量导入词库
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {customBooks.map(renderBookCard)}
          </div>
        )}
      </CollapsibleSection>
    </div>
  )
}
