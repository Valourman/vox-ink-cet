import { useEffect, useMemo, useRef, useState } from 'react'
import type { WtVocabGuide } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import { call } from '../../lib/ipc'
import { cn } from '../../lib/cn'
import {
  ArrowRightIcon,
  Badge,
  Button,
  CollapsibleSection,
  EmptyState,
  Input,
  SearchIcon,
  Segmented,
  toast,
  type SegmentedOption
} from '../ui'

interface WtVocabGuidePanelProps {
  vocabGuide: WtVocabGuide
  compact?: boolean
  onInsertText?: (text: string) => void
}

type GuideSection = 'replacements' | 'connectors' | 'themes'
type GuideLevelFilter = 'all' | 'CET4' | 'CET6'

const SECTION_OPTIONS: SegmentedOption<GuideSection>[] = [
  { label: '高分替换词', value: 'replacements' },
  { label: '逻辑句架与模板', value: 'connectors' },
  { label: '翻译热词', value: 'themes' }
]

const LEVEL_OPTIONS: SegmentedOption<GuideLevelFilter>[] = [
  { label: '全部级别', value: 'all' },
  { label: 'CET-4', value: 'CET4' },
  { label: 'CET-6', value: 'CET6' }
]

function matchesLevel(itemLevel: 'CET4' | 'CET6' | 'all' | undefined, filter: GuideLevelFilter): boolean {
  if (filter === 'all') return true
  if (!itemLevel || itemLevel === 'all') return true
  return itemLevel === filter
}

export default function WtVocabGuidePanel({
  vocabGuide,
  compact = false,
  onInsertText
}: WtVocabGuidePanelProps): React.JSX.Element {
  const [section, setSection] = useState<GuideSection>('replacements')
  const [levelFilter, setLevelFilter] = useState<GuideLevelFilter>('all')
  const [query, setQuery] = useState('')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [addedWords, setAddedWords] = useState<Record<string, boolean>>({})
  const [groupOverrides, setGroupOverrides] = useState<Map<string, boolean>>(() => new Map())
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
    }
  }, [])

  const normalizedQuery = query.trim().toLowerCase()

  const handleCopy = (key: string, text: string): void => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedKey(key)
        toast.success('已复制到剪贴板')
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current)
        }
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null
          setCopiedKey((curr) => (curr === key ? null : curr))
        }, 1500)
      })
      .catch(swallow('clipboard.writeText'))
  }

  const handleAddVocab = async (key: string, wordRaw: string, definition: string): Promise<void> => {
    const cleanWord = (wordRaw.split('/')[0] ?? '').trim()
    if (!cleanWord) return
    try {
      await call(() =>
        window.api.vocab.add({
          word: cleanWord,
          definition
        })
      )
      setAddedWords((prev) => ({ ...prev, [key]: true }))
      toast.success(`已将 "${cleanWord}" 加入生词本`)
    } catch (e) {
      toast.error(`加入生词本失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const filteredReplacements = useMemo(() => {
    const match = (item: {
      basic: string
      advanced: string
      collocation: string
      meaning: string
      level?: 'CET4' | 'CET6' | 'all'
    }) => {
      if (!matchesLevel(item.level, levelFilter)) return false
      if (!normalizedQuery) return true
      return (
        item.basic.toLowerCase().includes(normalizedQuery) ||
        item.advanced.toLowerCase().includes(normalizedQuery) ||
        item.collocation.toLowerCase().includes(normalizedQuery) ||
        item.meaning.toLowerCase().includes(normalizedQuery)
      )
    }
    return {
      verbs: vocabGuide.writingReplacements.verbs.filter(match),
      adjectives: vocabGuide.writingReplacements.adjectives.filter(match),
      nouns: vocabGuide.writingReplacements.nouns.filter(match)
    }
  }, [vocabGuide, normalizedQuery, levelFilter])

  const filteredConnectors = useMemo(() => {
    const levelConnectors = vocabGuide.connectors.filter((g) => matchesLevel(g.level, levelFilter))
    const levelTemplates = vocabGuide.templates.filter((t) => matchesLevel(t.level, levelFilter))
    if (!normalizedQuery) {
      return { connectors: levelConnectors, templates: levelTemplates }
    }
    return {
      connectors: levelConnectors
        .map((g) => ({
          ...g,
          items: g.items.filter(
            (it) =>
              it.en.toLowerCase().includes(normalizedQuery) ||
              it.zh.toLowerCase().includes(normalizedQuery)
          )
        }))
        .filter((g) => g.items.length > 0),
      templates: levelTemplates.filter(
        (t) =>
          t.title.toLowerCase().includes(normalizedQuery) ||
          t.en.toLowerCase().includes(normalizedQuery) ||
          t.zh.toLowerCase().includes(normalizedQuery) ||
          (t.genre && t.genre.toLowerCase().includes(normalizedQuery))
      )
    }
  }, [vocabGuide, normalizedQuery, levelFilter])

  const filteredThemes = useMemo(() => {
    const levelThemes = vocabGuide.translationThemes.filter((g) => matchesLevel(g.level, levelFilter))
    if (!normalizedQuery) return levelThemes
    return levelThemes
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (it) =>
            it.zh.toLowerCase().includes(normalizedQuery) ||
            it.en.toLowerCase().includes(normalizedQuery) ||
            it.extension.toLowerCase().includes(normalizedQuery)
        )
      }))
      .filter((g) => g.items.length > 0)
  }, [vocabGuide, normalizedQuery, levelFilter])

  const replacementSections = [
    { label: '动词高分替换', items: filteredReplacements.verbs, keyPrefix: 'v' },
    { label: '形容词高分替换', items: filteredReplacements.adjectives, keyPrefix: 'a' },
    { label: '名词高分替换', items: filteredReplacements.nouns, keyPrefix: 'n' }
  ].filter((s) => s.items.length > 0)

  const defaultOpenLimit = compact ? 1 : 2
  const activeGroupIds = useMemo(() => {
    if (section === 'replacements') {
      return replacementSections.map((g) => `rep:${g.label}`)
    }
    if (section === 'connectors') {
      const ids = filteredConnectors.connectors.map((g) => `conn:${g.group}`)
      if (filteredConnectors.templates.length > 0) ids.push('conn:__templates__')
      return ids
    }
    return filteredThemes.map((g) => `theme:${g.theme}`)
  }, [section, replacementSections, filteredConnectors, filteredThemes])

  const isGroupOpen = (groupId: string, idx: number): boolean => {
    if (normalizedQuery.length > 0) return true
    if (groupOverrides.has(groupId)) return groupOverrides.get(groupId)!
    return idx < defaultOpenLimit
  }

  const allGroupsExpanded =
    activeGroupIds.length > 0 && activeGroupIds.every((id, idx) => isGroupOpen(id, idx))

  const toggleGroupOpen = (groupId: string, idx: number): void => {
    const nextOpen = !isGroupOpen(groupId, idx)
    setGroupOverrides((prev) => {
      const next = new Map(prev)
      next.set(groupId, nextOpen)
      return next
    })
  }

  const toggleAllGroups = (): void => {
    const targetOpen = !allGroupsExpanded
    setGroupOverrides((prev) => {
      const next = new Map(prev)
      for (const id of activeGroupIds) {
        next.set(id, targetOpen)
      }
      return next
    })
  }

  return (
    <div className="space-y-4">
      <div className={cn('flex flex-wrap items-center justify-between gap-2', compact && 'gap-2')}>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            aria-label="提分词库分类"
            options={SECTION_OPTIONS}
            value={section}
            onChange={setSection}
          />
          <Segmented
            aria-label="提分词库级别筛选"
            options={LEVEL_OPTIONS}
            value={levelFilter}
            onChange={setLevelFilter}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeGroupIds.length > 1 && normalizedQuery.length === 0 && (
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={allGroupsExpanded}
              onClick={toggleAllGroups}
              className="whitespace-nowrap"
            >
              {allGroupsExpanded ? '折叠全部' : '展开全部'}
            </Button>
          )}
          <Input
            type="search"
            size="sm"
            aria-label="搜索中文释义或英文表达"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索中文释义 / 英文表达…"
            leftIcon={<SearchIcon size="sm" />}
            containerClassName={compact ? 'w-full sm:w-52' : 'w-full sm:w-64'}
          />
        </div>
      </div>

      {section === 'replacements' && (
        <div className="space-y-4">
          {replacementSections.length === 0 ? (
            <EmptyState title="未找到匹配的替换词" hint="尝试清空搜索词或切换其他分类" />
          ) : (
            replacementSections.map((group, idx) => {
              const groupId = `rep:${group.label}`
              return (
              <CollapsibleSection
                key={group.label}
                variant="card"
                title={group.label}
                badge={<Badge tone="brand">{group.items.length} 组</Badge>}
                open={isGroupOpen(groupId, idx)}
                onOpenChange={() => toggleGroupOpen(groupId, idx)}
                bodyClassName={compact ? 'px-3.5 py-2.5' : 'px-4 py-3'}
              >
                <div className="divide-y divide-line">
                  {group.items.map((item) => {
                    const rowKey = `${group.keyPrefix}:${item.basic}:${item.advanced}`
                    const isAdded = !!addedWords[rowKey]
                    const isCopied = copiedKey === rowKey
                    return (
                      <div
                        key={rowKey}
                        className="flex flex-col gap-1.5 py-2.5 first:pt-1 last:pb-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-xs bg-surface-sunken px-1.5 py-0.5 text-caption text-ink-3 line-through">
                              {item.basic}
                            </span>
                            <ArrowRightIcon size="xs" className="text-ink-4" />
                            <span className="selectable font-mono text-fine font-semibold text-accent">
                              {item.advanced}
                            </span>
                            <span className="text-fine text-ink-2">{item.meaning}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            {onInsertText && (
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => onInsertText((item.advanced.split('/')[0] ?? '').trim())}
                              >
                                插入
                              </Button>
                            )}
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => handleCopy(rowKey, item.collocation || item.advanced)}
                            >
                              {isCopied ? '已复制' : '复制'}
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={isAdded}
                              onClick={() =>
                                handleAddVocab(
                                  rowKey,
                                  item.advanced,
                                  `${item.meaning}｜搭配：${item.collocation}`
                                )
                              }
                            >
                              {isAdded ? '已存生词' : '+ 生词本'}
                            </Button>
                          </div>
                        </div>
                        {item.collocation && (
                          <p className="selectable text-fine text-ink-3">
                            搭配：<span className="font-mono text-ink-2">{item.collocation}</span>
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </CollapsibleSection>
              )
            })
          )}
        </div>
      )}

      {section === 'connectors' && (
        <div className="space-y-4">
          {filteredConnectors.connectors.length === 0 && filteredConnectors.templates.length === 0 ? (
            <EmptyState title="未找到匹配的句架表达" hint="尝试更换关键词搜索" />
          ) : (
            <>
              {filteredConnectors.connectors.map((group, idx) => {
                const groupId = `conn:${group.group}`
                return (
                <CollapsibleSection
                  key={group.group}
                  variant="card"
                  title={group.group}
                  badge={<Badge tone="neutral">{group.items.length} 条</Badge>}
                  open={isGroupOpen(groupId, idx)}
                  onOpenChange={() => toggleGroupOpen(groupId, idx)}
                  bodyClassName={compact ? 'px-3.5 py-2.5' : 'px-4 py-3'}
                >
                  <div className="space-y-2">
                    {group.items.map((item) => {
                      const key = `conn:${group.group}:${item.en}`
                      return (
                        <div
                          key={key}
                          className="flex items-start justify-between gap-2 rounded-ctl bg-surface-sunken px-3 py-2"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="selectable font-mono text-fine font-medium text-ink">
                              {item.en}
                            </p>
                            <p className="text-fine text-ink-3">{item.zh}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {onInsertText && (
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => onInsertText(item.en.replace(/\.\.\.$/, ' '))}
                              >
                                插入
                              </Button>
                            )}
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => handleCopy(key, item.en)}
                            >
                              {copiedKey === key ? '已复制' : '复制'}
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </CollapsibleSection>
                )
              })}

              {filteredConnectors.templates.length > 0 && (
                <CollapsibleSection
                  variant="card"
                  title="黄金结构框架模板"
                  badge={<Badge tone="brand">{filteredConnectors.templates.length} 套</Badge>}
                  open={isGroupOpen('conn:__templates__', filteredConnectors.connectors.length)}
                  onOpenChange={() =>
                    toggleGroupOpen('conn:__templates__', filteredConnectors.connectors.length)
                  }
                  bodyClassName={compact ? 'px-3.5 py-2.5' : 'px-4 py-3'}
                >
                  <div className="space-y-2.5">
                    {filteredConnectors.templates.map((tpl) => {
                      const key = `tpl:${tpl.title}:${tpl.en}`
                      return (
                        <div
                          key={key}
                          className="space-y-1.5 rounded-ctl border border-accent/25 bg-accent-soft/45 p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge tone="brand">{tpl.title}</Badge>
                              {tpl.level && tpl.level !== 'all' && (
                                <Badge tone={tpl.level === 'CET4' ? 'sectionA' : 'sectionB'}>
                                  {tpl.level === 'CET4' ? 'CET-4' : 'CET-6'}
                                </Badge>
                              )}
                              {tpl.genre && <Badge tone="neutral">{tpl.genre}</Badge>}
                            </div>
                            <div className="flex items-center gap-1">
                              {onInsertText && (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => onInsertText(tpl.en)}
                                >
                                  插入
                                </Button>
                              )}
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => handleCopy(key, tpl.en)}
                              >
                                {copiedKey === key ? '已复制' : '复制句架'}
                              </Button>
                            </div>
                          </div>
                          <p className="selectable whitespace-pre-line font-mono text-fine leading-relaxed text-ink">
                            {tpl.en}
                          </p>
                          <p className="text-fine text-ink-3">{tpl.zh}</p>
                        </div>
                      )
                    })}
                  </div>
                </CollapsibleSection>
              )}
            </>
          )}
        </div>
      )}

      {section === 'themes' && (
        <div className="space-y-4">
          {filteredThemes.length === 0 ? (
            <EmptyState title="未找到匹配的翻译主题词" hint="尝试更换关键词搜索" />
          ) : (
            filteredThemes.map((group, idx) => {
              const groupId = `theme:${group.theme}`
              return (
              <CollapsibleSection
                key={group.theme}
                variant="card"
                title={group.theme}
                badge={<Badge tone="neutral">{group.items.length} 词</Badge>}
                open={isGroupOpen(groupId, idx)}
                onOpenChange={() => toggleGroupOpen(groupId, idx)}
                bodyClassName={compact ? 'px-3.5 py-2.5' : 'px-4 py-3'}
              >
                <div className="divide-y divide-line">
                  {group.items.map((item) => {
                    const key = `theme:${group.theme}:${item.zh}:${item.en}`
                    const isAdded = !!addedWords[key]
                    return (
                      <div
                        key={key}
                        className="flex items-start justify-between gap-2 py-2.5 first:pt-1 last:pb-1"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className="text-fine font-semibold text-ink">{item.zh}</span>
                            <span className="selectable font-mono text-fine text-accent">
                              {item.en}
                            </span>
                          </div>
                          {item.extension && (
                            <p className="selectable text-caption text-ink-3">{item.extension}</p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {onInsertText && (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => onInsertText((item.en.split('/')[0] ?? '').trim())}
                            >
                              插入
                            </Button>
                          )}
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => handleCopy(key, item.en)}
                          >
                            {copiedKey === key ? '已复制' : '复制'}
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={isAdded}
                            onClick={() =>
                              handleAddVocab(
                                key,
                                item.en,
                                `${item.zh}${item.extension ? `｜拓展：${item.extension}` : ''}`
                              )
                            }
                          >
                            {isAdded ? '已存生词' : '+ 生词本'}
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </CollapsibleSection>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}
