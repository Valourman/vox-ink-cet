import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { cn } from '../../lib/cn'
import {
  FIXED_SHORTCUT_ENTRIES,
  SHORTCUT_ACTIONS,
  SHORTCUT_ACTION_MAP,
  SHORTCUT_GROUP_METAS,
  canSwapShortcuts,
  eventToShortcutChord,
  findShortcutConflicts,
  formatShortcutLabel,
  formatShortcutParts,
  getEffectiveShortcut,
  getEffectiveShortcutLabel,
  getEffectiveShortcutParts,
  isImeComposing,
  isShortcutCustomized,
  setShortcutRecording,
  validateShortcutChordForAction,
  type ShortcutActionDefinition,
  type ShortcutActionId,
  type ShortcutGroupId
} from '../../lib/shortcuts'
import { useSettingsStore } from '../../stores/settings.store'
import {
  Badge,
  Button,
  CloseIcon,
  CollapsibleSection,
  EmptyState,
  IconButton,
  InlineAlert,
  Input,
  Kbd,
  KeyboardIcon,
  RotateCcwIcon,
  SearchIcon,
  SectionLabel,
  toast
} from '../ui'

export interface ShortcutsSettingsSectionProps {
  onRecordingChange?: (recording: boolean) => void
}

interface PendingConflict {
  actionId: ShortcutActionId
  chord: string
  conflicts: ShortcutActionDefinition[]
}

interface InlineError {
  actionId: ShortcutActionId
  message: string
}

const GROUP_TITLE_MAP: Readonly<Record<ShortcutGroupId, string>> = SHORTCUT_GROUP_METAS.reduce(
  (acc, item) => {
    acc[item.id] = item.title
    return acc
  },
  {} as Record<ShortcutGroupId, string>
)

export function ShortcutsSettingsSection({
  onRecordingChange
}: ShortcutsSettingsSectionProps): React.JSX.Element {
  const {
    customShortcuts,
    setCustomShortcut,
    swapOrReplaceShortcut,
    resetCustomShortcut,
    resetAllCustomShortcuts
  } = useSettingsStore(
    useShallow((s) => ({
      customShortcuts: s.customShortcuts,
      setCustomShortcut: s.setCustomShortcut,
      swapOrReplaceShortcut: s.swapOrReplaceShortcut,
      resetCustomShortcut: s.resetCustomShortcut,
      resetAllCustomShortcuts: s.resetAllCustomShortcuts
    }))
  )

  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null)
  const [inlineError, setInlineError] = useState<InlineError | null>(null)
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [groupOverrides, setGroupOverrides] = useState<Map<string, boolean>>(() => new Map())

  const isComposingRef = useRef(false)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const onRecordingChangeRef = useRef(onRecordingChange)
  onRecordingChangeRef.current = onRecordingChange

  const customizedCount = useMemo(
    () => SHORTCUT_ACTIONS.filter((a) => isShortcutCustomized(a.id, customShortcuts)).length,
    [customShortcuts]
  )
  const disabledCount = useMemo(
    () =>
      SHORTCUT_ACTIONS.filter((a) => getEffectiveShortcut(a.id, customShortcuts) === '').length,
    [customShortcuts]
  )

  useEffect(() => {
    const active = recordingId !== null
    setShortcutRecording(active)
    onRecordingChangeRef.current?.(active)
    return () => {
      setShortcutRecording(false)
      onRecordingChangeRef.current?.(false)
    }
  }, [recordingId])

  useEffect(() => {
    if (!recordingId) return
    const currentActionId = recordingId

    const onKeyDown = (e: KeyboardEvent): void => {
      if (isImeComposing(e)) return

      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        setRecordingId(null)
        setInlineError(null)
        setAnnouncement(`已取消设置「${SHORTCUT_ACTION_MAP[currentActionId].label}」快捷键`)
        return
      }

      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()

      const chord = eventToShortcutChord(e)
      if (!chord) return

      const validation = validateShortcutChordForAction(chord, currentActionId)
      if (!validation.ok) {
        setInlineError({ actionId: currentActionId, message: validation.reason })
        setAnnouncement(validation.reason)
        return
      }

      const currentEffective = getEffectiveShortcut(currentActionId, customShortcuts)
      if (validation.normalized === currentEffective) {
        setRecordingId(null)
        setInlineError(null)
        setAnnouncement(`「${SHORTCUT_ACTION_MAP[currentActionId].label}」快捷键保持不变`)
        return
      }

      const conflicts = findShortcutConflicts(
        currentActionId,
        validation.normalized,
        customShortcuts
      )

      if (conflicts.length > 0) {
        setRecordingId(null)
        setInlineError(null)
        setPendingConflict({
          actionId: currentActionId,
          chord: validation.normalized,
          conflicts
        })
        setAnnouncement(
          `按键 ${formatShortcutLabel(validation.normalized)} 与「${conflicts.map((c) => c.label).join('、')}」冲突，请选择处理方式`
        )
        return
      }

      setCustomShortcut(currentActionId, validation.normalized)
      setRecordingId(null)
      setInlineError(null)
      setPendingConflict(null)
      setAnnouncement(
        `已将「${SHORTCUT_ACTION_MAP[currentActionId].label}」快捷键设置为 ${formatShortcutLabel(validation.normalized)}`
      )
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [recordingId, customShortcuts, setCustomShortcut])

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const qCompact = q.replace(/\s+/g, '')
    return SHORTCUT_GROUP_METAS.map((meta) => {
      const groupMatched = q !== '' && meta.title.toLowerCase().includes(q)
      const actions = SHORTCUT_ACTIONS.filter((action) => {
        if (action.group !== meta.id) return false
        if (!q || groupMatched) return true
        const keyLabel = getEffectiveShortcutLabel(action.id, customShortcuts, '已禁用 未绑定').toLowerCase()
        const rawChord = getEffectiveShortcut(action.id, customShortcuts).toLowerCase()
        return (
          action.label.toLowerCase().includes(q) ||
          (action.note?.toLowerCase().includes(q) ?? false) ||
          keyLabel.includes(q) ||
          keyLabel.includes(qCompact) ||
          rawChord.includes(q) ||
          rawChord.includes(qCompact)
        )
      })
      return {
        ...meta,
        actions
      }
    }).filter((group) => group.actions.length > 0)
  }, [searchQuery, customShortcuts])

  const handleToggleRecord = (actionId: ShortcutActionId): void => {
    setPendingConflict(null)
    setInlineError(null)
    if (recordingId === actionId) {
      setRecordingId(null)
      setAnnouncement(`已取消设置「${SHORTCUT_ACTION_MAP[actionId].label}」快捷键`)
      return
    }
    setRecordingId(actionId)
    setAnnouncement(`请按下「${SHORTCUT_ACTION_MAP[actionId].label}」的新快捷键，按 Esc 取消`)
  }

  const handleUnbind = (action: ShortcutActionDefinition): void => {
    setRecordingId(null)
    setPendingConflict(null)
    setInlineError(null)
    setCustomShortcut(action.id, '')
    setAnnouncement(`已禁用「${action.label}」快捷键`)
  }

  const handleResetOne = (action: ShortcutActionDefinition): void => {
    setRecordingId(null)
    setPendingConflict(null)
    setInlineError(null)
    resetCustomShortcut(action.id)
    setAnnouncement(
      `已恢复「${action.label}」为默认快捷键 ${formatShortcutLabel(action.defaultChord)}`
    )
  }

  const handleResetAll = (): void => {
    setRecordingId(null)
    setPendingConflict(null)
    setInlineError(null)
    resetAllCustomShortcuts()
    setAnnouncement('已恢复全部默认快捷键')
    toast.success('已恢复全部默认快捷键')
  }

  const handleConflictSwap = (conflict: PendingConflict): void => {
    const targetConflict = conflict.conflicts[0]
    if (!targetConflict) return
    swapOrReplaceShortcut(conflict.actionId, conflict.chord, targetConflict.id, 'swap')
    setPendingConflict(null)
    setInlineError(null)
    setAnnouncement(
      `已互换「${SHORTCUT_ACTION_MAP[conflict.actionId].label}」与「${targetConflict.label}」的快捷键`
    )
  }

  const handleConflictReplace = (conflict: PendingConflict): void => {
    if (conflict.conflicts.length === 1) {
      swapOrReplaceShortcut(conflict.actionId, conflict.chord, conflict.conflicts[0].id, 'replace')
    } else {
      for (const c of conflict.conflicts) {
        setCustomShortcut(c.id, '')
      }
      setCustomShortcut(conflict.actionId, conflict.chord)
    }
    setPendingConflict(null)
    setInlineError(null)
    setAnnouncement(
      `已将「${SHORTCUT_ACTION_MAP[conflict.actionId].label}」设为 ${formatShortcutLabel(conflict.chord)}，并解绑原占用项`
    )
  }

  const handleConflictCancel = (conflict: PendingConflict): void => {
    setPendingConflict(null)
    setAnnouncement(`已取消修改「${SHORTCUT_ACTION_MAP[conflict.actionId].label}」快捷键`)
  }

  const clearSearch = (): void => {
    isComposingRef.current = false
    setSearchInput('')
    setSearchQuery('')
    setAnnouncement('已清空快捷键搜索条件')
    searchInputRef.current?.focus()
  }

  return (
    <section id="settings-group-shortcuts" className="space-y-4">
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      <SectionLabel
        index="03"
        ruled
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={customizedCount > 0 ? 'brand' : 'neutral'}>
              {customizedCount > 0
                ? disabledCount > 0
                  ? `已自定义 ${customizedCount} 项 · 含 ${disabledCount} 项禁用`
                  : `已自定义 ${customizedCount} 项`
                : '全部为默认'}
            </Badge>
            <Button
              variant="outline"
              size="xs"
              disabled={customizedCount === 0}
              leftIcon={<RotateCcwIcon size="xs" />}
              onClick={handleResetAll}
            >
              全部恢复默认
            </Button>
          </div>
        }
      >
        自定义快捷键
      </SectionLabel>

      <div className="space-y-1.5">
        <Input
          ref={searchInputRef}
          size="sm"
          aria-label="搜索快捷键"
          leftIcon={<SearchIcon size="xs" />}
          placeholder="搜索功能名称、备注、分组或按键（如 Ctrl+K、Space）…"
          value={searchInput}
          onCompositionStart={() => {
            isComposingRef.current = true
          }}
          onCompositionEnd={(e) => {
            isComposingRef.current = false
            const committed = e.currentTarget.value
            setSearchInput(committed)
            setSearchQuery(committed)
          }}
          onChange={(e) => {
            const next = e.target.value
            setSearchInput(next)
            if (!isComposingRef.current && !(e.nativeEvent as InputEvent).isComposing) {
              setSearchQuery(next)
            }
          }}
          onKeyDown={(e) => {
            if (isComposingRef.current || isImeComposing(e.nativeEvent)) return
            if (e.key === 'Escape' && searchInput) {
              e.preventDefault()
              e.stopPropagation()
              clearSearch()
            }
          }}
          rightElement={
            searchInput ? (
              <IconButton
                label="清空搜索"
                size="sm"
                className="h-6 w-6"
                onClick={clearSearch}
              >
                <CloseIcon size="xs" />
              </IconButton>
            ) : undefined
          }
        />
        <p className="text-caption text-ink-3">
          点击右侧按键框即可录制新快捷键；支持单键、功能键或组合键，点击「×」可禁用该项。
        </p>
      </div>

      {filteredGroups.length === 0 ? (
        <EmptyState
          compact
          icon={<SearchIcon size="sm" />}
          title="未找到匹配的快捷键"
          hint="试试更换关键词，如功能名、分组名或按键名称。"
          action={
            <Button size="xs" variant="outline" onClick={clearSearch}>
              清空筛选
            </Button>
          }
        />
      ) : (
        (() => {
          const hasSearch = searchQuery.trim().length > 0
          const isGroupOpen = (group: (typeof filteredGroups)[number], idx: number): boolean => {
            if (hasSearch) return true
            if (
              group.actions.some(
                (a) => a.id === recordingId || pendingConflict?.actionId === a.id
              )
            ) {
              return true
            }
            if (groupOverrides.has(group.id)) return groupOverrides.get(group.id)!
            return idx === 0
          }
          const allGroupsExpanded =
            filteredGroups.length > 0 && filteredGroups.every((g, idx) => isGroupOpen(g, idx))

          return (
            <div className="space-y-3">
              {filteredGroups.length > 1 && !hasSearch && (
                <div className="flex items-center justify-end">
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-expanded={allGroupsExpanded}
                    onClick={() => {
                      const target = !allGroupsExpanded
                      setGroupOverrides(new Map(filteredGroups.map((g) => [g.id, target])))
                    }}
                  >
                    {allGroupsExpanded ? '折叠全部分组' : '展开全部分组'}
                  </Button>
                </div>
              )}

              {filteredGroups.map((group, idx) => {
                const customInGroup = group.actions.filter((a) =>
                  isShortcutCustomized(a.id, customShortcuts)
                ).length
                return (
                  <CollapsibleSection
                    key={group.id}
                    variant="card"
                    title={group.title}
                    badge={
                      <div className="flex items-center gap-1.5">
                        <Badge tone="neutral" className="tnum">
                          {group.actions.length} 项
                        </Badge>
                        {customInGroup > 0 && (
                          <Badge tone="brand" className="tnum">
                            已改 {customInGroup}
                          </Badge>
                        )}
                      </div>
                    }
                    open={isGroupOpen(group, idx)}
                    onOpenChange={(nextOpen) =>
                      setGroupOverrides((prev) => {
                        const next = new Map(prev)
                        next.set(group.id, nextOpen)
                        return next
                      })
                    }
                    bodyClassName="px-3.5 py-3"
                  >
                    <ul className="space-y-1.5">
                {group.actions.map((action) => {
                  const isRecording = recordingId === action.id
                  const customized = isShortcutCustomized(action.id, customShortcuts)
                  const effectiveChord = getEffectiveShortcut(action.id, customShortcuts)
                  const isDisabled = effectiveChord === ''
                  const effectiveParts = getEffectiveShortcutParts(action.id, customShortcuts)
                  const currentLabel = getEffectiveShortcutLabel(
                    action.id,
                    customShortcuts,
                    '已禁用'
                  )
                  const hasError = inlineError?.actionId === action.id
                  const hasConflict = pendingConflict?.actionId === action.id
                  const canSwap =
                    hasConflict &&
                    pendingConflict.conflicts.length === 1 &&
                    canSwapShortcuts(action.id, pendingConflict.conflicts[0].id, customShortcuts)

                  return (
                    <li
                      key={action.id}
                      className="rounded-ctl border border-line bg-surface-sunken/50 px-3 py-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-fine font-medium text-ink">{action.label}</span>
                            {isDisabled ? (
                              <Badge tone="warn" className="px-1.5 py-0 text-micro leading-4">
                                已禁用
                              </Badge>
                            ) : customized ? (
                              <Badge tone="brand" className="px-1.5 py-0 text-micro leading-4">
                                已自定义
                              </Badge>
                            ) : null}
                          </div>
                          {action.note && (
                            <p className="mt-0.5 text-caption text-ink-3">{action.note}</p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleRecord(action.id)}
                            aria-pressed={isRecording}
                            aria-label={
                              isRecording
                                ? `正在录制「${action.label}」快捷键，请按下快捷键或按 Esc 取消`
                                : `设置「${action.label}」快捷键，当前：${currentLabel}`
                            }
                            className={cn(
                              'inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-ctl border px-2 py-1 text-caption transition-colors',
                              isRecording
                                ? 'animate-pulse border-accent bg-accent-soft font-medium text-accent ring-2 ring-accent/25 motion-reduce:animate-none'
                                : isDisabled
                                  ? 'border-dashed border-line bg-surface text-ink-3 hover:border-accent/55 hover:bg-accent-soft/50 hover:text-ink'
                                  : 'border-line-strong/80 bg-surface text-ink hover:border-accent/55 hover:bg-accent-soft/50'
                            )}
                          >
                            {isRecording ? (
                              <span>请按下快捷键…（Esc 取消）</span>
                            ) : effectiveParts.length > 0 ? (
                              <span className="inline-flex items-center gap-1">
                                {effectiveParts.map((part, idx) => (
                                  <Fragment key={`${part}-${idx}`}>
                                    {idx > 0 && <span className="text-micro text-ink-4">+</span>}
                                    <Kbd>{part}</Kbd>
                                  </Fragment>
                                ))}
                              </span>
                            ) : (
                              <span className="px-1 text-caption text-ink-3">已禁用</span>
                            )}
                          </button>

                          {effectiveChord !== '' && (
                            <IconButton
                              size="sm"
                              variant="ghost"
                              label={`禁用「${action.label}」快捷键`}
                              onClick={() => handleUnbind(action)}
                            >
                              <CloseIcon size="xs" />
                            </IconButton>
                          )}

                          {customized && (
                            <IconButton
                              size="sm"
                              variant="ghost"
                              label={`恢复「${action.label}」为默认快捷键`}
                              onClick={() => handleResetOne(action)}
                            >
                              <RotateCcwIcon size="xs" />
                            </IconButton>
                          )}
                        </div>
                      </div>

                      {hasError && inlineError && (
                        <InlineAlert
                          tone="warn"
                          className="mt-2 py-2"
                          onDismiss={() => setInlineError(null)}
                        >
                          {inlineError.message}
                        </InlineAlert>
                      )}

                      {hasConflict && pendingConflict && (
                        <div className="mt-2 space-y-2 rounded-ctl border border-warn/40 bg-warn-soft/35 p-2.5 text-fine">
                          <div className="flex flex-wrap items-center gap-1.5 text-ink">
                            <span>快捷键</span>
                            <span className="inline-flex items-center gap-1">
                              {formatShortcutParts(pendingConflict.chord).map((part, idx) => (
                                <Fragment key={`${part}-${idx}`}>
                                  {idx > 0 && <span className="text-micro text-ink-4">+</span>}
                                  <Kbd>{part}</Kbd>
                                </Fragment>
                              ))}
                            </span>
                            <span>已被同作用域功能占用：</span>
                            <span className="font-medium text-warn">
                              {pendingConflict.conflicts
                                .map((c) => `「${GROUP_TITLE_MAP[c.group]} · ${c.label}」`)
                                .join('、')}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {canSwap && (
                              <Button
                                size="xs"
                                variant="primary"
                                onClick={() => handleConflictSwap(pendingConflict)}
                              >
                                与对方互换
                              </Button>
                            )}
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => handleConflictReplace(pendingConflict)}
                            >
                              替换并解绑原项
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => handleConflictCancel(pendingConflict)}
                            >
                              取消
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  )
                })}
                    </ul>
                  </CollapsibleSection>
                )
              })}
            </div>
          )
        })()
      )}

      <CollapsibleSection
        variant="subtle"
        title={
          <span className="inline-flex items-center gap-1.5">
            <KeyboardIcon size="sm" className="text-ink-3" />
            <span>内置固定按键说明</span>
          </span>
        }
        aside={<Badge tone="neutral">系统保留 · 不可修改</Badge>}
        defaultOpen={false}
        bodyClassName="px-3.5 py-3"
      >
        <ul className="space-y-1.5">
          {FIXED_SHORTCUT_ENTRIES.map((entry) => (
            <li
              key={`${entry.group}-${entry.label}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-surface px-2.5 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-micro font-medium text-ink-3">
                    [{GROUP_TITLE_MAP[entry.group]}]
                  </span>
                  <span className="text-fine font-medium text-ink">{entry.label}</span>
                </div>
                {entry.note && <p className="mt-0.5 text-caption text-ink-3">{entry.note}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {entry.keys.map((keyLabel, idx) => (
                  <Fragment key={`${keyLabel}-${idx}`}>
                    {idx > 0 && <span className="text-micro text-ink-4">+</span>}
                    <Kbd>{keyLabel}</Kbd>
                  </Fragment>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </CollapsibleSection>
    </section>
  )
}
