import type { ReadingDifficultyLevel } from './types/domain'

export const READING_DIFFICULTY_LEVELS: readonly ReadingDifficultyLevel[] = [1, 2, 3]

export interface ReadingDifficultyDisplayInfo {
  label: string
  shortLabel: string
  description: string
  tone: 'ok' | 'warn' | 'bad'
}

export const READING_DIFFICULTY_META: Record<ReadingDifficultyLevel, ReadingDifficultyDisplayInfo> = {
  1: {
    label: '基础',
    shortLabel: '基础',
    description: '词汇平实 · 定位直接',
    tone: 'ok'
  },
  2: {
    label: '进阶',
    shortLabel: '进阶',
    description: '标准真题 · 同义替换',
    tone: 'warn'
  },
  3: {
    label: '挑战',
    shortLabel: '挑战',
    description: '长难句密集 · 推理干扰强',
    tone: 'bad'
  }
}

export function isReadingDifficultyLevel(v: unknown): v is ReadingDifficultyLevel {
  return v === 1 || v === 2 || v === 3
}

export function getReadingDifficultyInfo(
  level: ReadingDifficultyLevel | null | undefined
): ReadingDifficultyDisplayInfo | null {
  return isReadingDifficultyLevel(level) ? READING_DIFFICULTY_META[level] : null
}
