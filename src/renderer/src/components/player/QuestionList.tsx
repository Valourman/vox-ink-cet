import { useState } from 'react'
import type { QuestionOptionFocus, SectionCode, SectionGroup } from '@shared/types/domain'
import { cn } from '../../lib/cn'
import { useSettingsStore } from '../../stores/settings.store'
import {
  Badge,
  BookOpenIcon,
  Button,
  ChevronRightIcon,
  Collapsible,
  SparklesIcon,
  Surface
} from '../ui'
import LookupableText from '../vocab/LookupableText'
import AiOptionPreview from '../ai/AiOptionPreview'
import OptionPreviewBulb from '../question/OptionPreviewBulb'

const SECTION_INDEX: Record<SectionCode, string> = {
  A: '01',
  B: '02',
  C: '03'
}

interface QuestionListProps {
  paperId?: number
  sections: SectionGroup[]
  allowOptionAid?: boolean
  focusByQuestion?: Record<number, QuestionOptionFocus>
  onOpenVocabScan?: () => void
  onOpenSettings?: () => void
}

/**
 * 题目只读列表。让用户对着音频看选项，并支持听前生词扫盲、差异焦点词高亮与 AI 选项速通。
 */
export default function QuestionList({
  paperId,
  sections,
  allowOptionAid = false,
  focusByQuestion,
  onOpenVocabScan,
  onOpenSettings
}: QuestionListProps): React.JSX.Element {
  const hideStem = useSettingsStore((state) => state.hideStem)
  const highlightOptionFocus = useSettingsStore((state) => state.highlightOptionFocus)
  const setHighlightOptionFocus = useSettingsStore((state) => state.setHighlightOptionFocus)
  const clickWordLookup = useSettingsStore((state) => state.clickWordLookup)
  const setClickWordLookup = useSettingsStore((state) => state.setClickWordLookup)

  const [activeAiSection, setActiveAiSection] = useState<SectionCode | null>(null)
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set())

  const nonEmptySections = sections.filter((s) => s.questions.length > 0)
  const allExpanded = collapsedSections.size === 0
  const total = sections.reduce((sum, section) => sum + section.questions.length, 0)

  if (total === 0) {
    return (
      <Surface elevation="raised" padding="md">
        <p className="text-body text-ink-2">这套试卷还没有题目数据</p>
      </Surface>
    )
  }

  return (
    <Surface elevation="raised" padding="none">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <div className="flex items-baseline gap-2">
          <h2 className="text-body font-semibold text-ink">题目预览</h2>
          <span className="font-mono text-caption text-ink-3 tnum">共 {total} 题</span>
          {nonEmptySections.length > 1 && (
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={allExpanded}
              onClick={() =>
                setCollapsedSections(
                  allExpanded ? new Set(nonEmptySections.map((s) => s.code)) : new Set()
                )
              }
            >
              {allExpanded ? '折叠全部' : '展开全部'}
            </Button>
          )}
        </div>

        {allowOptionAid && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant={highlightOptionFocus ? 'primary' : 'subtle'}
              aria-pressed={highlightOptionFocus}
              onClick={() => setHighlightOptionFocus(!highlightOptionFocus)}
              title="淡化同题共有骨架，突出各选项独有差异实词"
            >
              差异焦点词
            </Button>
            <Button
              size="xs"
              variant={clickWordLookup ? 'primary' : 'subtle'}
              aria-pressed={clickWordLookup}
              onClick={() => setClickWordLookup(!clickWordLookup)}
              title="点击选项中任意英文单词或划选短语查词"
            >
              点词查词
            </Button>
            {onOpenVocabScan && (
              <Button
                size="xs"
                variant="outline"
                leftIcon={<BookOpenIcon size="xs" />}
                onClick={onOpenVocabScan}
              >
                生词扫盲卡
              </Button>
            )}
          </div>
        )}
      </div>

      <div>
        {sections
          .filter((section) => section.questions.length > 0)
          .map((section) => {
            const sectionTone =
              section.code === 'A' ? 'sectionA' : section.code === 'B' ? 'sectionB' : 'sectionC'
            const aiOpen = allowOptionAid && activeAiSection === section.code
            const isCollapsed = collapsedSections.has(section.code)
            return (
              <div key={section.code} className="border-b border-line px-5 py-4 last:border-0">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() =>
                      setCollapsedSections((prev) => {
                        const next = new Set(prev)
                        if (next.has(section.code)) next.delete(section.code)
                        else next.add(section.code)
                        return next
                      })
                    }
                    className="group flex min-h-7 min-w-0 cursor-pointer items-center gap-2 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <ChevronRightIcon
                      size="sm"
                      className={cn(
                        'shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-accent motion-reduce:transition-none',
                        !isCollapsed && 'rotate-90'
                      )}
                    />
                    <Badge tone={sectionTone} className="font-mono">
                      {SECTION_INDEX[section.code]} · SECTION {section.code}
                    </Badge>
                    <h3 className="truncate text-body font-medium text-ink group-hover:text-accent">
                      {section.title}
                    </h3>
                  </button>
                  <div className="ml-auto flex items-center gap-2">
                    <span className="font-mono text-caption text-ink-3 tnum">
                      {section.questions[0]?.qNo}–
                      {section.questions[section.questions.length - 1]?.qNo}
                    </span>
                    {allowOptionAid && paperId && (
                      <Button
                        size="xs"
                        variant={aiOpen ? 'primary' : 'subtle'}
                        aria-expanded={aiOpen}
                        leftIcon={<SparklesIcon size="xs" />}
                        onClick={() => {
                          const nextSection = activeAiSection === section.code ? null : section.code
                          setActiveAiSection(nextSection)
                          if (nextSection) {
                            setCollapsedSections((prev) => {
                              if (!prev.has(section.code)) return prev
                              const next = new Set(prev)
                              next.delete(section.code)
                              return next
                            })
                          }
                        }}
                      >
                        {aiOpen ? '收起速通' : 'AI 选项速通'}
                      </Button>
                    )}
                  </div>
                </div>

                <Collapsible open={!isCollapsed}>
                  <div>
                    {aiOpen && paperId && (
                      <div className="mt-3">
                        <AiOptionPreview
                          paperId={paperId}
                          section={section.code}
                          onClose={() => setActiveAiSection(null)}
                          onOpenSettings={onOpenSettings}
                          onOpenVocabScan={onOpenVocabScan}
                        />
                      </div>
                    )}

                    <p className="mt-1.5 text-caption text-ink-3">
                      题干在音频中朗读，试卷不印出
                      {allowOptionAid ? ' · 点击/划选选项英文即可查词' : ''}
                    </p>

                    <ol className="mt-3 space-y-4">
                  {section.questions.map((question) => {
                    const qFocus = focusByQuestion?.[question.id]
                    const siblingOptions = allowOptionAid
                      ? section.questions
                          .filter((other) => other.id !== question.id)
                          .map((other) => other.options)
                      : undefined
                    return (
                      <li key={question.id} className="flex gap-3">
                        <span className="w-6 shrink-0 pt-1 font-mono text-caption font-semibold text-ink-3 tnum">
                          {String(question.qNo).padStart(2, '0')}
                        </span>
                        <div className="min-w-0 flex-1 max-w-[68ch]">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              {!hideStem && question.stem && (
                                <p className="mb-1.5 text-reading leading-[1.68] text-ink">
                                  <LookupableText
                                    text={question.stem}
                                    questionId={question.id}
                                    disabled={!allowOptionAid}
                                    clickLookup={clickWordLookup}
                                  />
                                </p>
                              )}
                            </div>
                            {allowOptionAid && (
                              <OptionPreviewBulb
                                compact
                                questionId={question.id}
                                options={question.options}
                                siblingQuestionsOptions={siblingOptions}
                                onRequestAiPreview={
                                  paperId ? () => setActiveAiSection(section.code) : undefined
                                }
                              />
                            )}
                          </div>
                          <ul className="space-y-1">
                            {question.options.map((option) => (
                              <li
                                key={option.label}
                                className="flex gap-2 text-reading leading-[1.68] text-ink-2"
                              >
                                <span className="shrink-0 font-mono text-fine text-ink-3">
                                  {option.label}.
                                </span>
                                <LookupableText
                                  text={option.content}
                                  questionId={question.id}
                                  disabled={!allowOptionAid}
                                  clickLookup={clickWordLookup}
                                  highlightFocus={highlightOptionFocus}
                                  focusWords={qFocus?.focusByLabel[option.label]}
                                  sharedWords={qFocus?.sharedTokens}
                                />
                              </li>
                            ))}
                          </ul>
                        </div>
                      </li>
                    )
                  })}
                    </ol>
                  </div>
                </Collapsible>
              </div>
            )
          })}
      </div>
    </Surface>
  )
}
