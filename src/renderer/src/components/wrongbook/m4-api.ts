import type { MasteredLevel, WrongBookItem } from '@shared/types/domain'

/** wrongbook:update 的 patch 形状，与 preload 契约一致，供卡片/复习/页面共用。 */
export interface WrongBookPatch {
  mastered?: MasteredLevel
  note?: string | null
  tags?: string[]
  source?: 'manual' | 'review'
}

/**
 * 编辑入参可以是 patch 本身，也可以是「按当前项算 patch」的函数。
 *
 * 增量编辑（加/删标签）必须用函数形式：同一 tick 内连点两个标签时，
 * 两次点击若都基于同一份旧 props.item.tags 计算，会产出两个互不知情的 patch，
 * 后写覆盖前写，第一个标签丢失。函数形式让页面从最新的乐观状态里算。
 */
export type WrongBookPatchInput = WrongBookPatch | ((current: WrongBookItem) => WrongBookPatch)
