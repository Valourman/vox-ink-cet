import type { ListeningDifficultyLevel } from './types/domain'

export const LISTENING_DIFFICULTY_LEVELS: readonly ListeningDifficultyLevel[] = [1, 2, 3, 4, 5]

export interface ListeningDifficultyDisplayInfo {
  level: ListeningDifficultyLevel
  label: string
  shortLabel: string
  description: string
  tone: 'ok' | 'warn' | 'bad'
}

export const LISTENING_DIFFICULTY_META: Record<
  ListeningDifficultyLevel,
  ListeningDifficultyDisplayInfo
> = {
  1: {
    level: 1,
    label: '偏易',
    shortLabel: '偏易',
    description: '语速平缓 · 词汇基础',
    tone: 'ok'
  },
  2: {
    level: 2,
    label: '较易',
    shortLabel: '较易',
    description: '语速适中 · 句式清晰',
    tone: 'ok'
  },
  3: {
    level: 3,
    label: '适中',
    shortLabel: '适中',
    description: '标准真题 · 难度均衡',
    tone: 'warn'
  },
  4: {
    level: 4,
    label: '较难',
    shortLabel: '较难',
    description: '语速偏快 · 词汇进阶',
    tone: 'warn'
  },
  5: {
    level: 5,
    label: '偏难',
    shortLabel: '偏难',
    description: '高语速 · 难词长句密集',
    tone: 'bad'
  }
}

export function isListeningDifficultyLevel(v: unknown): v is ListeningDifficultyLevel {
  return v === 1 || v === 2 || v === 3 || v === 4 || v === 5
}

export function getListeningDifficultyInfo(
  level: ListeningDifficultyLevel | null | undefined
): ListeningDifficultyDisplayInfo | null {
  return isListeningDifficultyLevel(level) ? LISTENING_DIFFICULTY_META[level] : null
}
