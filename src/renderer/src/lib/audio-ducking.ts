import type { AmbientDuckingMode } from '@shared/types/domain'

export type ForegroundAudioSource = 'player' | 'mock' | 'wrongbook' | 'speech' | 'review' | 'shadowing'

export const DUCKING_RESTORE_DELAY_MS = 250
export const DUCKING_SCALE = 0.3

const activeSources = new Set<ForegroundAudioSource>()
const listeners = new Set<(active: boolean) => void>()

let currentEffectiveActive = false
let restoreTimer: ReturnType<typeof setTimeout> | null = null

function clearRestoreTimer(): void {
  if (restoreTimer !== null) {
    clearTimeout(restoreTimer)
    restoreTimer = null
  }
}

function emit(nextActive: boolean): void {
  if (currentEffectiveActive === nextActive) return
  currentEffectiveActive = nextActive
  for (const listener of listeners) {
    listener(nextActive)
  }
}

/**
 * 上报某一类前台音频（精听播放器 / 模考听力 / 错题原音 / 单词发音）的活跃状态。
 * - 任意源激活时立即进入活跃态，并取消正在等待的恢复防抖定时器；
 * - 所有源均关闭后延迟 250ms 才恢复非活跃，防止快速切句/切词引起白噪音频繁起伏。
 */
export function setForegroundAudioActive(source: ForegroundAudioSource, active: boolean): void {
  if (active) {
    activeSources.add(source)
    clearRestoreTimer()
    emit(true)
    return
  }

  activeSources.delete(source)
  if (activeSources.size > 0) {
    return
  }

  if (!currentEffectiveActive || restoreTimer !== null) {
    return
  }

  restoreTimer = setTimeout(() => {
    restoreTimer = null
    if (activeSources.size === 0) {
      emit(false)
    }
  }, DUCKING_RESTORE_DELAY_MS)
}

export function isForegroundAudioActive(): boolean {
  return currentEffectiveActive
}

export function subscribeForegroundAudio(listener: (active: boolean) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 计算给定避让模式与前台活跃状态下白噪音的最终避让增益倍率 */
export function resolveAmbientDuckScale(
  mode: AmbientDuckingMode,
  foregroundActive: boolean
): number {
  if (!foregroundActive || mode === 'mix') return 1
  return mode === 'pause' ? 0 : DUCKING_SCALE
}

/** 仅用于单元测试重置模块单例状态 */
export function resetForegroundAudioForTest(): void {
  clearRestoreTimer()
  activeSources.clear()
  currentEffectiveActive = false
  listeners.clear()
}
