import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TranscriptLine } from '@shared/types/domain'
import { playerEngine } from '../lib/player-engine'
import { findNextStart, findPrevStart, toSentenceStarts } from '../lib/sentences'
import { MIN_LOOP_MS, PLAYBACK_RATES, usePlayerStore } from '../stores/player.store'
import { pickActiveSentenceId } from '../components/transcript/pickActiveSentence'

/** 5 档倍速兜底（确保与升级后的 PLAYBACK_RATES [0.8, 0.9, 1.0, 1.2, 1.5] 始终一致） */
export const SECTION_DRILL_RATES: readonly number[] =
  PLAYBACK_RATES.length >= 5 ? PLAYBACK_RATES : [0.8, 0.9, 1.0, 1.2, 1.5]

export interface UseClipPlayerOptions {
  unitKey: string
  audioUrl: string | null
  clipStartMs: number
  clipEndMs: number
  sentences: readonly TranscriptLine[]
  canSeek: boolean
  canChangeRate: boolean
  /** 限时实战态锁定倍速（如 1.0） */
  lockedRate?: number
  /** 单句复读模式是否开启 */
  sentenceLoopEnabled: boolean
  /** 播到单元末尾时回调 */
  onClipEnd?: () => void
}

export interface UseClipPlayerResult {
  isReady: boolean
  sentenceStarts: number[]
  handleWaveformReady: () => void
  seekClamped: (ms: number, options?: { autoPlay?: boolean }) => void
  skipBySeconds: (deltaSec: number) => void
  jumpSentence: (direction: -1 | 1) => TranscriptLine | null
  playRange: (startMs: number, endMs?: number, loop?: boolean) => void
  stepRate: (direction: -1 | 1) => number | null
  applySentenceLoopForLine: (line: TranscriptLine | null) => void
  syncSentenceLoopFromCurrent: (enabled: boolean) => boolean
}

function clampMs(ms: number, minMs: number, maxMs: number): number {
  if (maxMs <= minMs) return Math.max(0, minMs)
  return Math.max(minMs, Math.min(maxMs, ms))
}

/**
 * 篇章单元时间窗播放控制器。
 *
 * ⚠️ 性能铁律：
 * 本 Hook **绝不通过 `usePlayerStore((s) => s.currentTimeMs)` 订阅播放时间**！
 * 到点自动停播与单句边界判断全部通过 `usePlayerStore.subscribe(...)` 非响应式监听，
 * 保证播放期间父级页面与大列表零重渲染。
 */
export function useClipPlayer({
  unitKey,
  audioUrl,
  clipStartMs,
  clipEndMs,
  sentences,
  canSeek,
  canChangeRate,
  lockedRate,
  sentenceLoopEnabled,
  onClipEnd
}: UseClipPlayerOptions): UseClipPlayerResult {
  const [isReady, setIsReady] = useState(false)

  const sortedSentences = useMemo<TranscriptLine[]>(() => {
    if (sentences.length === 0) return []
    return sentences.slice().sort((a, b) => a.startMs - b.startMs)
  }, [sentences])

  const sentenceStarts = useMemo(() => toSentenceStarts(sortedSentences), [sortedSentences])

  // 用 ref 持有最新边界与回调，避免 subscribe 反复拆装
  const clipStartRef = useRef(clipStartMs)
  const clipEndRef = useRef(clipEndMs)
  const canSeekRef = useRef(canSeek)
  const canChangeRateRef = useRef(canChangeRate)
  const lockedRateRef = useRef(lockedRate)
  const sentenceLoopRef = useRef(sentenceLoopEnabled)
  const sortedRef = useRef(sortedSentences)
  const onClipEndRef = useRef(onClipEnd)
  const prevAudioUrlRef = useRef<string | null>(null)
  const clipEndHandledRef = useRef(false)
  const isReadyRef = useRef(false)
  const pendingAutoPlayRef = useRef(false)

  clipStartRef.current = clipStartMs
  clipEndRef.current = clipEndMs
  canSeekRef.current = canSeek
  canChangeRateRef.current = canChangeRate
  lockedRateRef.current = lockedRate
  sentenceLoopRef.current = sentenceLoopEnabled
  sortedRef.current = sortedSentences
  onClipEndRef.current = onClipEnd

  const findSentenceAtMs = useCallback((ms: number): TranscriptLine | null => {
    const list = sortedRef.current
    if (list.length === 0) return null
    const activeId = pickActiveSentenceId(ms, list)
    if (activeId !== null) {
      const hit = list.find((l) => l.id === activeId)
      if (hit) return hit
    }
    // 插值句或位于句间静音时，找起点 <= ms 的最后一句，若还没到第一句则返回第一句
    let candidate: TranscriptLine = list[0]!
    for (const line of list) {
      if (line.startMs <= ms + 120) {
        candidate = line
      } else {
        break
      }
    }
    return candidate
  }, [])

  const applySentenceLoopForLine = useCallback((line: TranscriptLine | null): void => {
    const store = usePlayerStore.getState()
    if (!line) {
      store.clearLoop()
      return
    }
    const start = clampMs(line.startMs, clipStartRef.current, clipEndRef.current)
    const rawEnd = line.endMs > line.startMs ? line.endMs : line.startMs + 2500
    const end = clampMs(rawEnd, start, clipEndRef.current)
    if (end - start >= MIN_LOOP_MS) {
      store.setLoop(start, end)
    } else {
      store.clearLoop()
    }
  }, [])

  const syncSentenceLoopFromCurrent = useCallback(
    (enabled: boolean): boolean => {
      const store = usePlayerStore.getState()
      if (!enabled) {
        store.clearLoop()
        return true
      }
      const line = findSentenceAtMs(store.currentTimeMs)
      if (!line) return false
      applySentenceLoopForLine(line)
      return true
    },
    [findSentenceAtMs, applySentenceLoopForLine]
  )

  // 切音频 URL 时重置 ready；同卷切下一单元时免重载波形，直接暂停并定位到新单元起点
  useEffect(() => {
    clipEndHandledRef.current = false
    pendingAutoPlayRef.current = false
    const sameAudio = prevAudioUrlRef.current !== null && prevAudioUrlRef.current === audioUrl
    prevAudioUrlRef.current = audioUrl

    const store = usePlayerStore.getState()
    store.clearLoop()

    if (!audioUrl) {
      isReadyRef.current = false
      setIsReady(false)
      return
    }

    if (sameAudio && isReadyRef.current && playerEngine.ready) {
      playerEngine.pause()
      if (lockedRateRef.current !== undefined) {
        store.setRate(lockedRateRef.current)
      }
      store.seek(clipStartMs)
      return
    }

    isReadyRef.current = false
    setIsReady(false)
  }, [unitKey, audioUrl, clipStartMs])

  // 锁定倍速同步（例如进入限时实战）
  useEffect(() => {
    if (lockedRate !== undefined) {
      usePlayerStore.getState().setRate(lockedRate)
    }
  }, [lockedRate])

  // 卸载清理播放状态
  useEffect(() => {
    return () => {
      pendingAutoPlayRef.current = false
      playerEngine.pause()
      usePlayerStore.getState().clearLoop()
    }
  }, [])

  const handleWaveformReady = useCallback(() => {
    isReadyRef.current = true
    setIsReady(true)
    clipEndHandledRef.current = false
    const store = usePlayerStore.getState()
    if (lockedRateRef.current !== undefined) {
      store.setRate(lockedRateRef.current)
    }
    store.seek(clipStartRef.current)
    if (pendingAutoPlayRef.current) {
      pendingAutoPlayRef.current = false
      playerEngine.play()
    }
  }, [])

  // 非响应式订阅 currentTimeMs：实现单元到点自动停播与越界保护
  useEffect(() => {
    const unsubscribe = usePlayerStore.subscribe((state, prev) => {
      if (state.currentTimeMs === prev.currentTimeMs && state.playing === prev.playing) return

      const start = clipStartRef.current
      const end = clipEndRef.current
      if (end <= start) return

      // 当重新回到单元内部时重置到点触发锁
      if (state.currentTimeMs < end - 250) {
        clipEndHandledRef.current = false
      }

      if (!state.playing) return

      // 若有生效的 A-B / 单句循环且在单元内，优先交给循环回弹不误停播
      const loop = state.loopRegion
      if (loop && loop.endMs <= end + 150 && state.currentTimeMs >= loop.endMs - 60) {
        return
      }

      if (state.currentTimeMs >= end - 80) {
        playerEngine.pause()
        // 停在单元末尾稍前一点，避免原生 audio 继续滑出到下一篇
        if (Math.abs(state.currentTimeMs - end) > 40) {
          usePlayerStore.getState().seek(end)
        }
        if (!clipEndHandledRef.current) {
          clipEndHandledRef.current = true
          onClipEndRef.current?.()
        }
      }
    })

    return unsubscribe
  }, [])

  const seekClamped = useCallback(
    (ms: number, options?: { autoPlay?: boolean }) => {
      const target = clampMs(ms, clipStartRef.current, clipEndRef.current)
      clipEndHandledRef.current = false
      const store = usePlayerStore.getState()
      store.seek(target)
      if (sentenceLoopRef.current) {
        const line = findSentenceAtMs(target)
        if (line) applySentenceLoopForLine(line)
      }
      if (options?.autoPlay) {
        if (isReadyRef.current && playerEngine.ready) {
          pendingAutoPlayRef.current = false
          playerEngine.play()
        } else {
          pendingAutoPlayRef.current = true
        }
      } else {
        pendingAutoPlayRef.current = false
      }
    },
    [findSentenceAtMs, applySentenceLoopForLine]
  )

  const skipBySeconds = useCallback(
    (deltaSec: number) => {
      if (!canSeekRef.current) return
      const cur = usePlayerStore.getState().currentTimeMs
      const target = clampMs(cur + deltaSec * 1000, clipStartRef.current, clipEndRef.current)
      clipEndHandledRef.current = false
      usePlayerStore.getState().seek(target)
      if (sentenceLoopRef.current) {
        const line = findSentenceAtMs(target)
        if (line) applySentenceLoopForLine(line)
      }
    },
    [findSentenceAtMs, applySentenceLoopForLine]
  )

  const jumpSentence = useCallback(
    (direction: -1 | 1): TranscriptLine | null => {
      if (!canSeekRef.current || sentenceStarts.length === 0) return null
      const cur = usePlayerStore.getState().currentTimeMs
      const targetStart =
        direction === 1
          ? findNextStart(sentenceStarts, cur)
          : findPrevStart(sentenceStarts, cur)

      if (targetStart === null) return null
      const clampedStart = clampMs(targetStart, clipStartRef.current, clipEndRef.current)
      clipEndHandledRef.current = false
      usePlayerStore.getState().seek(clampedStart)

      const matched =
        sortedRef.current.find((l) => l.startMs === targetStart) ?? findSentenceAtMs(clampedStart)
      if (sentenceLoopRef.current && matched) {
        applySentenceLoopForLine(matched)
      }
      return matched
    },
    [sentenceStarts, findSentenceAtMs, applySentenceLoopForLine]
  )

  const playRange = useCallback((startMs: number, endMs?: number, loop = false) => {
    const start = clampMs(startMs, clipStartRef.current, clipEndRef.current)
    clipEndHandledRef.current = false
    const store = usePlayerStore.getState()
    if (loop && endMs !== undefined) {
      const end = clampMs(endMs, start, clipEndRef.current)
      if (end - start >= MIN_LOOP_MS) {
        store.setLoop(start, end)
      } else {
        store.clearLoop()
      }
    }
    store.seek(start)
    playerEngine.play()
  }, [])

  const stepRate = useCallback((direction: -1 | 1): number | null => {
    if (!canChangeRateRef.current) return null
    const store = usePlayerStore.getState()
    const currentRate = store.rate
    let idx = SECTION_DRILL_RATES.findIndex((r) => Math.abs(r - currentRate) < 1e-4)
    if (idx < 0) {
      idx = SECTION_DRILL_RATES.findIndex((r) => r >= currentRate)
      if (idx < 0) idx = SECTION_DRILL_RATES.length - 1
    }
    const nextIdx = Math.max(0, Math.min(SECTION_DRILL_RATES.length - 1, idx + direction))
    const nextRate = SECTION_DRILL_RATES[nextIdx]!
    if (Math.abs(nextRate - currentRate) < 1e-4) return nextRate
    store.setRate(nextRate)
    return nextRate
  }, [])

  return {
    isReady,
    sentenceStarts,
    handleWaveformReady,
    seekClamped,
    skipBySeconds,
    jumpSentence,
    playRange,
    stepRate,
    applySentenceLoopForLine,
    syncSentenceLoopFromCurrent
  }
}
