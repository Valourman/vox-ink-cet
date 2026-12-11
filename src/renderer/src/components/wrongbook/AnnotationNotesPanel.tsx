import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AnnotationColorLabels,
  TextAnnotationColor,
  TextAnnotationItem,
  TextAnnotationTargetType
} from '@shared/types/domain'
import { call, toIpcError } from '../../lib/ipc'
import { cn } from '../../lib/cn'
import { PageErrorState, PageLoadingState } from '../layout'
import {
  Badge,
  Button,
  CheckIcon,
  CloseIcon,
  CollapsibleSection,
  CopyIcon,
  EditIcon,
  EmptyState,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  HighlighterIcon,
  IconButton,
  Input,
  RefreshIcon,
  SearchIcon,
  Segmented,
  SettingsIcon,
  Surface,
  Switch,
  Textarea,
  TrashIcon,
  toast,
  type SegmentedOption
} from '../ui'

type SubjectFilter = 'all' | 'listening' | 'reading'
type ColorFilter = 'all' | TextAnnotationColor
type ViewMode = 'paper' | 'timeline'

export interface AnnotationNotesPanelProps {
  onOpenSettings?: () => void
}

export const DEFAULT_ANNOTATION_COLOR_LABELS: AnnotationColorLabels = {
  amber: '同义替换',
  rose: '干扰陷阱',
  teal: '长难句',
  violet: '熟词僻义'
}

const COLOR_ORDER: TextAnnotationColor[] = ['amber', 'rose', 'teal', 'violet']

const COLOR_STYLE_MAP: Record<
  TextAnnotationColor,
  {
    dot: string
    badge: string
    borderLeft: string
    quoteBg: string
  }
> = {
  amber: {
    dot: 'bg-amber-500',
    badge:
      'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:border-amber-400/35 dark:bg-amber-400/15 dark:text-amber-200',
    borderLeft: 'border-l-amber-500',
    quoteBg: 'bg-amber-500/8 dark:bg-amber-400/10'
  },
  rose: {
    dot: 'bg-rose-500',
    badge:
      'border-rose-500/35 bg-rose-500/12 text-rose-800 dark:border-rose-400/35 dark:bg-rose-400/15 dark:text-rose-200',
    borderLeft: 'border-l-rose-500',
    quoteBg: 'bg-rose-500/8 dark:bg-rose-400/10'
  },
  teal: {
    dot: 'bg-teal-500',
    badge:
      'border-teal-500/35 bg-teal-500/12 text-teal-800 dark:border-teal-400/35 dark:bg-teal-400/15 dark:text-teal-200',
    borderLeft: 'border-l-teal-500',
    quoteBg: 'bg-teal-500/8 dark:bg-teal-400/10'
  },
  violet: {
    dot: 'bg-violet-500',
    badge:
      'border-violet-500/35 bg-violet-500/12 text-violet-800 dark:border-violet-400/35 dark:bg-violet-400/15 dark:text-violet-200',
    borderLeft: 'border-l-violet-500',
    quoteBg: 'bg-violet-500/8 dark:bg-violet-400/10'
  }
}

const SUBJECT_OPTIONS: SegmentedOption<SubjectFilter>[] = [
  { label: '全部科目', value: 'all' },
  { label: '听力', value: 'listening' },
  { label: '阅读', value: 'reading' }
]

const VIEW_MODE_OPTIONS: SegmentedOption<ViewMode>[] = [
  { label: '按套卷分组', value: 'paper' },
  { label: '时间流', value: 'timeline' }
]

function getAnnotationSubject(item: TextAnnotationItem): 'listening' | 'reading' {
  if (item.targetType === 'reading_paragraph') return 'reading'
  if (item.targetType === 'listening_transcript') return 'listening'
  if (item.paperRef.toLowerCase().startsWith('reading')) return 'reading'
  return 'listening'
}

function getTargetTypeLabel(targetType: TextAnnotationTargetType): string {
  switch (targetType) {
    case 'listening_transcript':
      return '听力原文'
    case 'reading_paragraph':
      return '阅读段落'
    case 'question_option':
      return '题目选项'
  }
}

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  if (sameDay) return `今天 ${hh}:${mm}`
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  if (date.getFullYear() === now.getFullYear()) return `${month}-${day} ${hh}:${mm}`
  return `${date.getFullYear()}-${month}-${day}`
}

function buildMarkdownHandout(
  items: TextAnnotationItem[],
  colorLabels: AnnotationColorLabels,
  viewMode: ViewMode
): string {
  const nowStr = new Date().toLocaleString('zh-CN', { hour12: false })
  const lines: string[] = [
    '# CET-6 文本高亮与批注复习讲义',
    '',
    `> 导出时间：${nowStr} · 共 ${items.length} 条批注`,
    ''
  ]

  const formatEntry = (item: TextAnnotationItem, idx: number): void => {
    const colorName = colorLabels[item.color] || item.color
    const subjectLabel = getAnnotationSubject(item) === 'reading' ? '阅读' : '听力'
    const sourceLabel = getTargetTypeLabel(item.targetType)
    lines.push(
      `### ${idx + 1}. [${colorName}] ${subjectLabel} · ${sourceLabel}`
    )
    if (viewMode === 'timeline') {
      lines.push(`- **套卷**：${item.paperTitle || item.paperRef}`)
    }
    lines.push(`> ${item.quoteText}`)
    if (item.note?.trim()) {
      lines.push(`- **批注**：${item.note.trim()}`)
    }
    if (item.translation?.trim()) {
      lines.push(`- **译文**：${item.translation.trim()}`)
    }
    lines.push('')
  }

  if (viewMode === 'paper') {
    const groups = new Map<string, { title: string; items: TextAnnotationItem[] }>()
    for (const item of items) {
      const existing = groups.get(item.paperRef)
      if (existing) {
        existing.items.push(item)
      } else {
        groups.set(item.paperRef, {
          title: item.paperTitle || item.paperRef,
          items: [item]
        })
      }
    }
    for (const [, group] of groups) {
      lines.push(`## ${group.title} (${group.items.length})`, '')
      group.items.forEach((item, idx) => formatEntry(item, idx))
    }
  } else {
    items.forEach((item, idx) => formatEntry(item, idx))
  }

  return lines.join('\n').trimEnd() + '\n'
}

export function AnnotationNotesPanel({
  onOpenSettings
}: AnnotationNotesPanelProps): React.JSX.Element {
  const [paperGroupOverrides, setPaperGroupOverrides] = useState<Map<string, boolean>>(
    () => new Map()
  )
  const [items, setItems] = useState<TextAnnotationItem[]>([])
  const [colorLabels, setColorLabels] = useState<AnnotationColorLabels>(
    DEFAULT_ANNOTATION_COLOR_LABELS
  )
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [subjectFilter, setSubjectFilter] = useState<SubjectFilter>('all')
  const [colorFilter, setColorFilter] = useState<ColorFilter>('all')
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>('paper')

  const [maskSelfTest, setMaskSelfTest] = useState(false)
  const [revealedIds, setRevealedIds] = useState<Set<number>>(() => new Set())

  const [editingId, setEditingId] = useState<number | null>(null)
  const [editColor, setEditColor] = useState<TextAnnotationColor>('amber')
  const [editNote, setEditNote] = useState('')
  const [editTranslation, setEditTranslation] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [deletingIds, setDeletingIds] = useState<Set<number>>(() => new Set())

  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadData = useCallback(async (isRefresh = false) => {
    const seq = ++loadSeqRef.current
    if (isRefresh) {
      setRefreshing(true)
    } else {
      setLoading(true)
    }
    setError(null)
    try {
      const [listRes, labelsRes] = await Promise.all([
        call(() => window.api.annotation.list()),
        call(() => window.api.annotation.getColorLabels()).catch(
          () => DEFAULT_ANNOTATION_COLOR_LABELS
        )
      ])
      if (!mountedRef.current || seq !== loadSeqRef.current) return
      setItems(listRes)
      setColorLabels(labelsRes)
    } catch (e) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return
      setError(toIpcError(e).message)
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    void loadData(false)
  }, [loadData])

  const handleToggleMask = (checked: boolean): void => {
    setMaskSelfTest(checked)
    if (!checked) {
      setRevealedIds(new Set())
    }
  }

  const toggleRevealCard = (id: number): void => {
    if (!maskSelfTest) return
    setRevealedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const startEdit = (item: TextAnnotationItem): void => {
    setEditingId(item.id)
    setEditColor(item.color)
    setEditNote(item.note ?? '')
    setEditTranslation(item.translation ?? '')
    setConfirmDeleteId(null)
  }

  const cancelEdit = (): void => {
    setEditingId(null)
  }

  const saveEdit = async (id: number): Promise<void> => {
    if (savingEdit) return
    setSavingEdit(true)
    try {
      const updated = await call(() =>
        window.api.annotation.update({
          id,
          color: editColor,
          note: editNote.trim() ? editNote.trim() : null,
          translation: editTranslation.trim() ? editTranslation.trim() : null
        })
      )
      setItems((prev) => prev.map((it) => (it.id === id ? updated : it)))
      setEditingId(null)
      toast.success('批注已更新')
    } catch (e) {
      toast.error(`保存失败：${toIpcError(e).message}`)
    } finally {
      setSavingEdit(false)
    }
  }

  const quickChangeColor = async (
    item: TextAnnotationItem,
    nextColor: TextAnnotationColor
  ): Promise<void> => {
    if (item.color === nextColor) return
    try {
      const updated = await call(() =>
        window.api.annotation.update({ id: item.id, color: nextColor })
      )
      setItems((prev) => prev.map((it) => (it.id === item.id ? updated : it)))
      toast.success(`已切换为「${colorLabels[nextColor]}」`)
    } catch (e) {
      toast.error(`切换颜色失败：${toIpcError(e).message}`)
    }
  }

  const handleDelete = async (id: number): Promise<void> => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id)
      return
    }
    setDeletingIds((prev) => new Set(prev).add(id))
    try {
      await call(() => window.api.annotation.delete(id))
      setItems((prev) => prev.filter((it) => it.id !== id))
      setConfirmDeleteId(null)
      if (editingId === id) setEditingId(null)
      toast.success('已删除批注')
    } catch (e) {
      toast.error(`删除失败：${toIpcError(e).message}`)
    } finally {
      setDeletingIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  const colorCounts = useMemo(() => {
    const counts: Record<TextAnnotationColor, number> = {
      amber: 0,
      rose: 0,
      teal: 0,
      violet: 0
    }
    for (const item of items) {
      if (subjectFilter !== 'all' && getAnnotationSubject(item) !== subjectFilter) continue
      counts[item.color] = (counts[item.color] ?? 0) + 1
    }
    return counts
  }, [items, subjectFilter])

  const filteredItems = useMemo(() => {
    const kw = search.trim().toLowerCase()
    return items
      .filter((item) => {
        if (subjectFilter !== 'all' && getAnnotationSubject(item) !== subjectFilter) {
          return false
        }
        if (colorFilter !== 'all' && item.color !== colorFilter) {
          return false
        }
        if (kw) {
          const haystack = [
            item.quoteText,
            item.note ?? '',
            item.translation ?? '',
            item.paperTitle ?? '',
            item.paperRef
          ]
            .join('\n')
            .toLowerCase()
          if (!haystack.includes(kw)) return false
        }
        return true
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
  }, [items, subjectFilter, colorFilter, search])

  const groupedByPaper = useMemo(() => {
    const groups = new Map<
      string,
      { paperRef: string; paperTitle: string; subject: 'listening' | 'reading'; items: TextAnnotationItem[] }
    >()
    for (const item of filteredItems) {
      const existing = groups.get(item.paperRef)
      if (existing) {
        existing.items.push(item)
      } else {
        groups.set(item.paperRef, {
          paperRef: item.paperRef,
          paperTitle: item.paperTitle || item.paperRef,
          subject: getAnnotationSubject(item),
          items: [item]
        })
      }
    }
    return Array.from(groups.values())
  }, [filteredItems])

  const handleCopyMarkdown = async (): Promise<void> => {
    if (filteredItems.length === 0) return
    const md = buildMarkdownHandout(filteredItems, colorLabels, viewMode)
    try {
      await navigator.clipboard.writeText(md)
      toast.success(`已复制 ${filteredItems.length} 条批注的 Markdown 讲义`)
    } catch {
      toast.error('剪贴板写入失败，请尝试下载 .md 文件')
    }
  }

  const handleDownloadMarkdown = (): void => {
    if (filteredItems.length === 0) return
    const md = buildMarkdownHandout(filteredItems, colorLabels, viewMode)
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const dateStr = new Date().toISOString().slice(0, 10)
    const a = document.createElement('a')
    a.href = url
    a.download = `cet6-annotations-${dateStr}.md`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    toast.success('已导出 Markdown 复习讲义')
  }

  if (loading) {
    return <PageLoadingState title="正在读取文本高亮与批注笔记…" />
  }

  if (error && items.length === 0) {
    return (
      <PageErrorState
        title="批注笔记加载失败"
        message={error}
        onRetry={() => void loadData(false)}
      />
    )
  }

  const renderCard = (item: TextAnnotationItem): React.JSX.Element => {
    const style = COLOR_STYLE_MAP[item.color]
    const isEditing = editingId === item.id
    const isDeleting = deletingIds.has(item.id)
    const isConfirmingDelete = confirmDeleteId === item.id
    const hasDetails = Boolean(item.note?.trim() || item.translation?.trim())
    const isMasked = maskSelfTest && !isEditing && hasDetails && !revealedIds.has(item.id)
    const subjectLabel = getAnnotationSubject(item) === 'reading' ? '阅读' : '听力'

    return (
      <Surface
        key={item.id}
        elevation="flat"
        padding="none"
        className={cn(
          'border-l-4 transition-colors',
          style.borderLeft,
          isMasked && 'cursor-pointer hover:border-accent/50'
        )}
      >
        <div
          className="space-y-3 p-4"
          onClick={isMasked ? () => toggleRevealCard(item.id) : undefined}
        >
          {/* 顶部元信息与操作 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-0.5 text-caption font-medium',
                  style.badge
                )}
              >
                <span className={cn('h-2 w-2 rounded-full', style.dot)} aria-hidden="true" />
                {colorLabels[item.color]}
              </span>

              <Badge tone="neutral">{subjectLabel}</Badge>
              <Badge tone="neutral">{getTargetTypeLabel(item.targetType)}</Badge>

              {viewMode === 'timeline' && (
                <span className="text-caption font-medium text-ink-2">
                  {item.paperTitle || item.paperRef}
                </span>
              )}
            </div>

            <div
              className="flex items-center gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="mr-1 font-mono text-micro text-ink-3">
                {formatUpdatedAt(item.updatedAt)}
              </span>

              {!isEditing && (
                <div className="flex items-center gap-1 rounded-pill border border-line bg-surface-sunken px-1.5 py-0.5">
                  {COLOR_ORDER.map((c) => (
                    <button
                      key={c}
                      type="button"
                      title={`切换为「${colorLabels[c]}」`}
                      aria-label={`切换为${colorLabels[c]}`}
                      onClick={() => void quickChangeColor(item, c)}
                      className={cn(
                        'h-3 w-3 rounded-full transition-transform hover:scale-125',
                        COLOR_STYLE_MAP[c].dot,
                        item.color === c
                          ? 'ring-2 ring-ink ring-offset-1 ring-offset-surface'
                          : 'opacity-45 hover:opacity-100'
                      )}
                    />
                  ))}
                </div>
              )}

              {maskSelfTest && !isEditing && hasDetails && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  label={isMasked ? '揭示批注与译文' : '重新遮住'}
                  title={isMasked ? '揭示批注与译文' : '重新遮住'}
                  onClick={() => toggleRevealCard(item.id)}
                >
                  {isMasked ? <EyeIcon size="xs" /> : <EyeOffIcon size="xs" />}
                </IconButton>
              )}

              {!isEditing && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  label="编辑批注"
                  title="编辑批注"
                  onClick={() => startEdit(item)}
                >
                  <EditIcon size="xs" />
                </IconButton>
              )}

              {isConfirmingDelete ? (
                <div className="flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="danger"
                    loading={isDeleting}
                    onClick={() => void handleDelete(item.id)}
                  >
                    确认删除
                  </Button>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    label="取消删除"
                    onClick={() => setConfirmDeleteId(null)}
                  >
                    <CloseIcon size="xs" />
                  </IconButton>
                </div>
              ) : (
                <IconButton
                  size="sm"
                  variant="ghost"
                  label="删除批注"
                  title="删除批注"
                  onClick={() => void handleDelete(item.id)}
                >
                  <TrashIcon size="xs" />
                </IconButton>
              )}
            </div>
          </div>

          {/* 原文高亮引用 */}
          <blockquote
            className={cn(
              'rounded-ctl px-3 py-2 font-serif text-body leading-relaxed text-ink',
              style.quoteBg
            )}
          >
            {item.quoteText}
          </blockquote>

          {/* 批注与译文：编辑态 / 遮罩态 / 正常态 */}
          {isEditing ? (
            <div
              className="space-y-3 rounded-ctl border border-line bg-surface-sunken/60 p-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-caption font-medium text-ink-2">高亮标签：</span>
                {COLOR_ORDER.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setEditColor(c)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-1 text-caption transition-colors',
                      editColor === c
                        ? COLOR_STYLE_MAP[c].badge
                        : 'border-line bg-surface text-ink-2 hover:text-ink'
                    )}
                  >
                    <span className={cn('h-2 w-2 rounded-full', COLOR_STYLE_MAP[c].dot)} />
                    {colorLabels[c]}
                  </button>
                ))}
              </div>

              <Textarea
                label="我的批注"
                rows={2}
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                placeholder="记录同义替换、长难句结构或避坑要点…"
              />

              <Textarea
                label="参考译文"
                rows={2}
                value={editTranslation}
                onChange={(e) => setEditTranslation(e.target.value)}
                placeholder="补充或修订中文译文…"
              />

              <div className="flex items-center justify-end gap-2">
                <Button size="xs" variant="ghost" onClick={cancelEdit} disabled={savingEdit}>
                  取消
                </Button>
                <Button
                  size="xs"
                  variant="primary"
                  leftIcon={<CheckIcon size="xs" />}
                  loading={savingEdit}
                  onClick={() => void saveEdit(item.id)}
                >
                  保存修改
                </Button>
              </div>
            </div>
          ) : isMasked ? (
            <div className="flex items-center justify-between rounded-ctl border border-dashed border-line-strong bg-surface-sunken/70 px-3 py-2.5 text-caption text-ink-3">
              <span className="inline-flex items-center gap-1.5">
                <EyeOffIcon size="xs" />
                已遮住批注与译文（自测中）
              </span>
              <span className="font-medium text-accent">点击卡片揭示</span>
            </div>
          ) : (
            hasDetails && (
              <div className="space-y-2 text-fine leading-relaxed">
                {item.note?.trim() && (
                  <div className="rounded-ctl bg-surface-sunken/60 px-3 py-2 text-ink">
                    <span className="mr-1.5 font-mono text-micro font-semibold uppercase tracking-wider text-accent">
                      NOTE
                    </span>
                    <span className="whitespace-pre-wrap">{item.note}</span>
                  </div>
                )}
                {item.translation?.trim() && (
                  <div className="rounded-ctl border border-line/70 px-3 py-2 text-ink-2">
                    <span className="mr-1.5 font-mono text-micro font-semibold uppercase tracking-wider text-ink-3">
                      TRANS
                    </span>
                    <span className="whitespace-pre-wrap">{item.translation}</span>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      </Surface>
    )
  }

  return (
    <div className="space-y-5">
      {/* 顶部工具栏：筛选 + 自测开关 + 导出 */}
      <Surface elevation="flat" padding="none" className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Segmented<SubjectFilter>
              aria-label="按科目筛选批注"
              options={SUBJECT_OPTIONS}
              value={subjectFilter}
              onChange={setSubjectFilter}
              size="sm"
            />

            <Segmented<ViewMode>
              aria-label="视图切换"
              options={VIEW_MODE_OPTIONS}
              value={viewMode}
              onChange={setViewMode}
              size="sm"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="rounded-ctl border border-line bg-surface-sunken/60 px-2.5 py-1">
              <Switch
                label="遮住批注与译文自测"
                checked={maskSelfTest}
                onCheckedChange={handleToggleMask}
              />
            </div>

            {onOpenSettings && (
              <Button
                size="sm"
                variant="ghost"
                leftIcon={<SettingsIcon size="xs" />}
                onClick={onOpenSettings}
                title="自定义 4 色高亮标签名称"
              >
                标签设置
              </Button>
            )}

            <IconButton
              size="sm"
              variant="ghost"
              label="刷新批注列表"
              title="刷新"
              onClick={() => void loadData(true)}
              disabled={refreshing}
            >
              <RefreshIcon size="xs" className={refreshing ? 'animate-spin' : undefined} />
            </IconButton>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* 4 色标签筛选 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setColorFilter('all')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-1 text-caption font-medium transition-colors',
                colorFilter === 'all'
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-line bg-surface-sunken text-ink-2 hover:text-ink'
              )}
            >
              全部颜色
              <span className="tnum font-mono text-micro opacity-75">
                {COLOR_ORDER.reduce((acc, c) => acc + colorCounts[c], 0)}
              </span>
            </button>

            {COLOR_ORDER.map((c) => {
              const selected = colorFilter === c
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColorFilter(selected ? 'all' : c)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-1 text-caption font-medium transition-colors',
                    selected
                      ? COLOR_STYLE_MAP[c].badge
                      : 'border-line bg-surface-sunken text-ink-2 hover:text-ink'
                  )}
                >
                  <span className={cn('h-2 w-2 rounded-full', COLOR_STYLE_MAP[c].dot)} />
                  <span>{colorLabels[c]}</span>
                  <span className="tnum font-mono text-micro opacity-75">{colorCounts[c]}</span>
                </button>
              )
            })}
          </div>

          {/* 关键词搜索 + Markdown 导出 */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-56">
              <Input
                size="sm"
                placeholder="搜索原文、批注或译文…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                leftIcon={<SearchIcon size="xs" />}
              />
            </div>

            <Button
              size="sm"
              variant="subtle"
              leftIcon={<CopyIcon size="xs" />}
              disabled={filteredItems.length === 0}
              onClick={() => void handleCopyMarkdown()}
            >
              复制 Markdown
            </Button>

            <Button
              size="sm"
              variant="outline"
              leftIcon={<FileTextIcon size="xs" />}
              disabled={filteredItems.length === 0}
              onClick={handleDownloadMarkdown}
            >
              导出 .md
            </Button>
          </div>
        </div>
      </Surface>

      {/* 空状态 / 列表渲染 */}
      {items.length === 0 ? (
        <EmptyState
          icon={<HighlighterIcon size="lg" />}
          title="还没有文本高亮与批注"
          hint="在听力精学或阅读精读中划选任意英文单词、短语或长难句，即可用 4 色标记并记录批注与译文。"
        />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          icon={<SearchIcon size="lg" />}
          title="没有匹配的批注笔记"
          hint="当前筛选条件或关键词下暂无批注，请尝试切换颜色标签或清空搜索。"
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSubjectFilter('all')
                setColorFilter('all')
                setSearch('')
              }}
            >
              重置筛选条件
            </Button>
          }
        />
      ) : viewMode === 'paper' ? (
        (() => {
          const hasSearch = search.trim().length > 0
          const isPaperOpen = (paperRef: string, idx: number): boolean => {
            if (hasSearch) return true
            if (paperGroupOverrides.has(paperRef)) return paperGroupOverrides.get(paperRef)!
            return groupedByPaper.length <= 3 || idx < 2
          }
          const allPapersExpanded =
            groupedByPaper.length > 0 &&
            groupedByPaper.every((g, idx) => isPaperOpen(g.paperRef, idx))
          return (
            <div className="space-y-6">
              {groupedByPaper.length > 1 && !hasSearch && (
                <div className="flex items-center justify-end">
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-expanded={allPapersExpanded}
                    onClick={() => {
                      const target = !allPapersExpanded
                      setPaperGroupOverrides(
                        new Map(groupedByPaper.map((g) => [g.paperRef, target]))
                      )
                    }}
                  >
                    {allPapersExpanded ? '折叠全部套卷' : '展开全部套卷'}
                  </Button>
                </div>
              )}
              {groupedByPaper.map((group, idx) => {
                const isOpen = isPaperOpen(group.paperRef, idx)
                return (
                  <CollapsibleSection
                    key={group.paperRef}
                    variant="header"
                    title={group.paperTitle}
                    badge={
                      <Badge tone="brand">{group.subject === 'reading' ? '阅读' : '听力'}</Badge>
                    }
                    aside={
                      <span className="tnum font-mono text-caption text-ink-3">
                        {group.items.length} 条批注
                      </span>
                    }
                    open={isOpen}
                    onOpenChange={(nextOpen) =>
                      setPaperGroupOverrides((prev) => {
                        const next = new Map(prev)
                        next.set(group.paperRef, nextOpen)
                        return next
                      })
                    }
                  >
                    <div className="space-y-3">{group.items.map(renderCard)}</div>
                  </CollapsibleSection>
                )
              })}
            </div>
          )
        })()
      ) : (
        <div className="space-y-3">{filteredItems.map(renderCard)}</div>
      )}
    </div>
  )
}
