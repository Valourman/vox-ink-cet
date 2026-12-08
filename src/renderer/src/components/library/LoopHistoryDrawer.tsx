import type { ListeningLoopHistoryItem } from '@shared/types/domain'
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  PlayIcon,
  RepeatIcon,
  Spinner,
  Surface,
  TrashIcon
} from '../ui'

export interface LoopHistoryDrawerProps {
  open: boolean
  onClose: () => void
  items: ListeningLoopHistoryItem[]
  loading?: boolean
  deletingId?: number | null
  onDelete: (id: number) => Promise<void> | void
  onReplay: (item: ListeningLoopHistoryItem) => void
}

function formatMs(ms: number): string {
  const safeSec = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(safeSec / 60)
  const s = safeSec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatSectionLabel(section: string): string {
  const trimmed = section.trim()
  if (!trimmed) return 'Section'
  if (/^section\b/i.test(trimmed)) return trimmed
  return `Section ${trimmed}`
}

function formatUpdatedAt(iso: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${min}`
}

export function LoopHistoryDrawer({
  open,
  onClose,
  items,
  loading = false,
  deletingId = null,
  onDelete,
  onReplay
}: LoopHistoryDrawerProps): React.JSX.Element {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="最近卡壳句"
      description="记录单句或 A-B 循环精听 ≥ 2 轮的句段，点击「一键回练」可直接定位到对应区间。"
      size="lg"
      className="ml-auto mr-0 my-0 h-dvh max-h-dvh max-w-xl rounded-none rounded-l-lg border-y-0 border-r-0"
      bodyClassName="max-h-[calc(100dvh-7rem)] py-4"
    >
      {loading && items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink-3">
          <Spinner size="md" />
          <span className="text-fine">正在加载循环精听足迹…</span>
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="暂无循环精听足迹"
          hint="在听力播放器中开启单句循环或 A-B 循环（同一句段循环 ≥ 2 轮）后，系统会自动将卡壳句记录到这里。"
        />
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const isDeleting = deletingId === item.id
            return (
              <Surface
                key={item.id}
                elevation="flat"
                padding="sm"
                className="space-y-2.5 border border-line bg-surface-sunken/50 transition-colors hover:border-line-strong"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <Badge
                      tone={item.level === 'CET4' ? 'neutral' : 'brand'}
                      className="shrink-0 px-1.5 py-0 font-mono text-micro"
                    >
                      {item.level === 'CET4' ? 'CET-4' : 'CET-6'}
                    </Badge>
                    <span className="truncate text-fine font-semibold text-ink">
                      {item.paperTitle}
                    </span>
                    <span className="shrink-0 font-mono text-micro text-ink-3">
                      · {formatSectionLabel(item.section)}
                    </span>
                    <span className="tnum shrink-0 font-mono text-micro text-ink-3">
                      · {formatMs(item.startMs)}–{formatMs(item.endMs)}
                    </span>
                  </div>

                  <Badge
                    tone="brand"
                    className="tnum inline-flex shrink-0 items-center gap-1 px-1.5 py-0 font-mono text-micro"
                  >
                    <RepeatIcon size="xs" />
                    循环 {item.loopCount} 次
                  </Badge>
                </div>

                <div className="space-y-1">
                  <p className="text-body leading-relaxed text-ink">{item.excerptEn}</p>
                  {item.excerptZh && (
                    <p className="text-fine leading-relaxed text-ink-2">{item.excerptZh}</p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-2">
                  <span className="tnum font-mono text-micro text-ink-3">
                    {formatUpdatedAt(item.updatedAt)}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      leftIcon={<TrashIcon size="xs" />}
                      disabled={isDeleting}
                      onClick={() => void onDelete(item.id)}
                      className="text-ink-3 hover:text-bad"
                    >
                      {isDeleting ? '删除中…' : '删除'}
                    </Button>
                    <Button
                      variant="primary"
                      size="xs"
                      leftIcon={<PlayIcon size="xs" />}
                      onClick={() => onReplay(item)}
                    >
                      一键回练
                    </Button>
                  </div>
                </div>
              </Surface>
            )
          })}
        </div>
      )}
    </Dialog>
  )
}
