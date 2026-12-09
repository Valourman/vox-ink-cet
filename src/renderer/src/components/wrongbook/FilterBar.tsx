import { useState } from 'react'
import { QUESTION_TYPE_TITLES, WRONGBOOK_PRESET_TAGS, type QuestionType } from '@shared/types/domain'
import { cn } from '../../lib/cn'
import { Button, ChevronRightIcon, Collapsible, Select, type SelectOption } from '../ui'
import { Segmented, type SegmentedOption } from './Segmented'

const MASTERED_OPTIONS: SegmentedOption<string>[] = [
  { label: '全部', value: 'all' },
  { label: '未掌握', value: '0' },
  { label: '模糊', value: '1' },
  { label: '已掌握', value: '2' }
]

const SECTION_OPTIONS: SegmentedOption<string>[] = [
  { label: '全部', value: 'all' },
  { label: 'A', value: 'A' },
  { label: 'B', value: 'B' },
  { label: 'C', value: 'C' }
]

const TYPE_OPTIONS: SelectOption[] = [
  { label: '全部题型', value: 'all' },
  ...(Object.keys(QUESTION_TYPE_TITLES) as QuestionType[]).map((type) => ({
    label: QUESTION_TYPE_TITLES[type],
    value: type
  }))
]

export function FilterBar({
  mastered,
  section,
  year,
  questionType,
  tag,
  availableYears,
  availableTags,
  filteredCount,
  totalCount,
  refreshing,
  onMastered,
  onSection,
  onYear,
  onQuestionType,
  onTag,
  onReset
}: {
  mastered: string
  section: string
  year: string
  questionType: string
  tag: string | null
  availableYears: string[]
  availableTags: string[]
  filteredCount: number
  totalCount: number
  refreshing: boolean
  onMastered: (v: string) => void
  onSection: (v: string) => void
  onYear: (v: string) => void
  onQuestionType: (v: string) => void
  onTag: (v: string | null) => void
  onReset?: () => void
}): React.JSX.Element {
  const [tagsOpen, setTagsOpen] = useState(false)
  const yearOptions: SelectOption[] = [
    { label: '全部年份', value: 'all' },
    ...availableYears.map((y) => ({ label: `${y} 年`, value: y }))
  ]

  const hasAnyFilter =
    mastered !== 'all' ||
    section !== 'all' ||
    year !== 'all' ||
    questionType !== 'all' ||
    tag !== null

  const handleReset = (): void => {
    if (onReset) {
      onReset()
      return
    }
    onMastered('all')
    onSection('all')
    onYear('all')
    onQuestionType('all')
    onTag(null)
  }

  // 预置标签优先展示，后附列表中已出现过的自定义标签
  const allTagChips = Array.from(new Set<string>([...WRONGBOOK_PRESET_TAGS, ...availableTags]))

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
        <div className="flex items-center gap-2">
          <span className="text-caption text-ink-3">掌握度</span>
          <Segmented
            size="sm"
            aria-label="掌握度筛选"
            options={MASTERED_OPTIONS}
            value={mastered}
            onChange={onMastered}
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-caption text-ink-3">Section</span>
          <Segmented
            size="sm"
            aria-label="Section 筛选"
            options={SECTION_OPTIONS}
            value={section}
            onChange={onSection}
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-caption text-ink-3">年份</span>
          <Select
            aria-label="年份筛选"
            size="sm"
            value={year}
            options={yearOptions}
            onChange={(e) => onYear(e.target.value)}
            containerClassName="w-32"
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-caption text-ink-3">题型</span>
          <Select
            aria-label="题型筛选"
            size="sm"
            value={questionType}
            options={TYPE_OPTIONS}
            onChange={(e) => onQuestionType(e.target.value)}
            containerClassName="w-32"
          />
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button
            size="xs"
            variant={tagsOpen || tag !== null ? 'subtle' : 'ghost'}
            aria-expanded={tagsOpen}
            onClick={() => setTagsOpen((v) => !v)}
          >
            <ChevronRightIcon
              size="xs"
              className={cn(
                'transition-transform duration-150 motion-reduce:transition-none',
                tagsOpen && 'rotate-90'
              )}
            />
            <span>{tag ? `标签：${tag}` : '标签筛选'}</span>
          </Button>
          {tag && (
            <button
              type="button"
              onClick={() => onTag(null)}
              className="text-caption text-ink-3 hover:text-accent"
            >
              清除标签
            </button>
          )}
          {hasAnyFilter && (
            <button
              type="button"
              onClick={handleReset}
              className="text-caption text-accent hover:underline"
            >
              重置筛选
            </button>
          )}
          <span className="tnum font-mono text-caption text-ink-3">
            {refreshing
              ? '筛选中…'
              : filteredCount !== totalCount
                ? `命中 ${filteredCount} / ${totalCount} 条`
                : `命中 ${totalCount} 条`}
          </span>
        </div>
      </div>

      <Collapsible open={tagsOpen}>
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="mr-1 text-caption text-ink-3">标签</span>
          {allTagChips.map((t) => {
            const active = tag === t
            return (
              <button
                key={t}
                type="button"
                aria-pressed={active}
                onClick={() => onTag(active ? null : t)}
                className={cn(
                  'inline-flex min-h-6 items-center rounded-pill border px-2.5 text-caption transition-colors',
                  active
                    ? 'border-accent/35 bg-accent-soft font-medium text-accent'
                    : 'border-line bg-surface text-ink-3 hover:border-line-strong hover:text-ink-2'
                )}
              >
                {t}
              </button>
            )
          })}
        </div>
      </Collapsible>
    </div>
  )
}
