import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/plugins/regions'
import type { PeaksPayload, TranscriptLine } from '@shared/types/domain'
import { observeThemeScope, resolveCssToken } from '../../lib/css-color'
import { playerEngine } from '../../lib/player-engine'
import { MIN_LOOP_MS, usePlayerStore } from '../../stores/player.store'
import { pickActiveSentenceId } from '../transcript/pickActiveSentence'
import { Skeleton } from '../ui'
import { cn } from '../../lib/cn'

const LOOP_REGION_ID = 'ab-loop'
const ACTIVE_SENTENCE_REGION_ID = 'active-sentence'
/** 状态回写节流：10Hz 足够进度条和歌词高亮，再高就是白烧 CPU */
const TICK_INTERVAL_MS = 100
const WAVEFORM_HEIGHT = 76
const BAR_WIDTH = 3
const BAR_GAP = 2
const BAR_RADIUS = 1.5

export interface WaveformMarker {
  id: string
  timeMs: number
  label: string
  kind: 'question' | 'bookmark'
}

export interface WaveformClipWindow {
  startMs: number
  endMs: number
}

interface WaveformPalette {
  waveColor: string
  progressColor: string
  cursorColor: string
  loopRegionColor: string
  activeSentenceColor: string
  activeSentenceLineColor: string
}

function readWaveformPalette(scopeEl: Element): WaveformPalette {
  const waveColor = resolveCssToken('--color-wave-unplayed', scopeEl)
  const progressColor = resolveCssToken('--color-wave-played', scopeEl)
  const cursorColor = resolveCssToken('--color-wave-active', scopeEl)
  const loopRegionColor = resolveCssToken('--color-wave-active', scopeEl, 0.16)
  const activeSentenceColor = resolveCssToken('--color-wave-active', scopeEl, 0.14)
  const activeSentenceLineColor = resolveCssToken('--color-wave-active', scopeEl)
  return {
    waveColor,
    progressColor,
    cursorColor,
    loopRegionColor,
    activeSentenceColor,
    activeSentenceLineColor
  }
}

function styleActiveSentenceRegion(
  region: { element?: HTMLElement | null },
  lineColor: string
): void {
  const el = region.element
  if (!el) return
  el.style.borderTop = `2px solid ${lineColor}`
  el.style.pointerEvents = 'none'
}

/**
 * 从库里读出来的 peaks 可能是三种形态，全部在这里收敛成「一串 0–1 的桶值」：
 * 1. number[]                      —— 扁平数组（当前 DB 里的约定）
 * 2. { rms, max, peaks }           —— 中间产物 JSON 原样落库
 * 3. 其它/损坏                     —— 返回 null，让 wavesurfer 自己解码
 */
function pickPeakSeries(raw: unknown): number[] | null {
  if (!raw) return null

  if (Array.isArray(raw)) {
    const series = raw.filter((v): v is number => typeof v === 'number')
    return series.length > 0 ? series : null
  }

  if (typeof raw === 'object') {
    const holder = raw as Record<string, unknown>
    for (const key of ['rms', 'peaks', 'max']) {
      const series = holder[key]
      if (Array.isArray(series) && series.length > 0) {
        const numbers = series.filter((v): v is number => typeof v === 'number')
        if (numbers.length > 0) return numbers
      }
    }
  }

  return null
}

/** 按 clipWindow 比例截取整卷峰值子数组，保证 3 分钟单元撑满 100% 宽度 */
function slicePeaksForWindow(
  peaks: readonly number[] | null,
  totalDurationMs: number,
  clipWindow: WaveformClipWindow
): number[] {
  const clipSpan = clipWindow.endMs - clipWindow.startMs
  if (!peaks || peaks.length === 0 || totalDurationMs <= 0 || clipSpan <= 0) {
    // 兜底柔和包络（绝不白屏）
    const fallback: number[] = []
    for (let i = 0; i < 160; i += 1) {
      const v = 0.25 + 0.35 * Math.abs(Math.sin(i * 0.27 + clipWindow.startMs * 0.0001))
      fallback.push(v)
    }
    return fallback
  }

  const startRatio = Math.max(0, Math.min(1, clipWindow.startMs / totalDurationMs))
  const endRatio = Math.max(startRatio, Math.min(1, clipWindow.endMs / totalDurationMs))
  const startIdx = Math.floor(startRatio * peaks.length)
  const endIdx = Math.max(startIdx + 1, Math.min(peaks.length, Math.ceil(endRatio * peaks.length)))
  const sliced = peaks.slice(startIdx, endIdx)
  return sliced.length > 0 ? sliced : [0.2]
}

/** 将切片后的峰值数组绘制到 Canvas，像素风格与 WaveSurfer 保持一致 */
function drawClippedBars(
  canvas: HTMLCanvasElement,
  peaks: readonly number[],
  color: string
): void {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (width <= 0 || height <= 0) return

  const dpr = window.devicePixelRatio || 1
  const pixelW = Math.round(width * dpr)
  const pixelH = Math.round(height * dpr)
  if (canvas.width !== pixelW || canvas.height !== pixelH) {
    canvas.width = pixelW
    canvas.height = pixelH
  }

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = color

  const step = BAR_WIDTH + BAR_GAP
  const barCount = Math.max(1, Math.floor((width + BAR_GAP) / step))
  const halfH = height / 2

  for (let i = 0; i < barCount; i += 1) {
    const startF = (i / barCount) * peaks.length
    const endF = ((i + 1) / barCount) * peaks.length
    const lo = Math.min(peaks.length - 1, Math.floor(startF))
    const hi = Math.max(lo + 1, Math.min(peaks.length, Math.ceil(endF)))
    let maxVal = 0
    for (let j = lo; j < hi; j += 1) {
      const absV = Math.abs(peaks[j] ?? 0)
      if (absV > maxVal) maxVal = absV
    }
    const clamped = Math.max(0.04, Math.min(1, maxVal))
    const barH = Math.max(3, clamped * (height - 6))
    const x = i * step
    const y = halfH - barH / 2

    ctx.beginPath()
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, BAR_WIDTH, barH, BAR_RADIUS)
    } else {
      ctx.rect(x, y, BAR_WIDTH, barH)
    }
    ctx.fill()
  }

  ctx.restore()
}

type Phase = 'loading' | 'ready' | 'error'

export interface WaveformProps {
  /** cet6-audio:// 协议地址 */
  url: string
  /** audio_assets.peaks 原文，结构不确定，交给 pickPeakSeries 判断 */
  peaks: PeaksPayload | number[] | null
  /** 已知时长（毫秒），有 peaks 缓存时可以不解码直接出图 */
  knownDurationMs: number
  /** 是否允许波形交互拖拽点击，模考中为 false */
  interact?: boolean
  /** 是否禁用置灰整个波形区域（如模考音频播完后） */
  disabled?: boolean
  /** 可选逐句时间轴：仅用于订阅当前句 id 与绘制当前句高亮区段（向后兼容 DrillPage） */
  sentences?: readonly TranscriptLine[]
  /** 是否在波形上显示当前句高亮区段（模考传 false，练习态传 true） */
  showActiveSentence?: boolean
  /** 专项单元切片视口：传入时按比例切片 peaks 撑满 100% 宽度，点击与高亮均相对换算 */
  clipWindow?: WaveformClipWindow | null
  /** 波形上的考点/书签标记旗标 */
  markers?: WaveformMarker[]
  /** 点击波形标记时的回调 */
  onMarkerClick?: (marker: WaveformMarker) => void
  onError: (message: string) => void
  onFinish?: () => void
  onReady?: () => void
}

export default function Waveform({
  url,
  peaks,
  knownDurationMs,
  interact = true,
  disabled = false,
  sentences,
  showActiveSentence = false,
  clipWindow = null,
  markers,
  onMarkerClick,
  onError,
  onFinish,
  onReady
}: WaveformProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const clipViewportRef = useRef<HTMLDivElement | null>(null)
  const unplayedCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const playedCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const progressClipRef = useRef<HTMLDivElement | null>(null)
  const cursorLineRef = useRef<HTMLDivElement | null>(null)

  const wsRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<ReturnType<typeof RegionsPlugin.create> | null>(null)
  const paletteRef = useRef<WaveformPalette | null>(null)

  const onFinishRef = useRef(onFinish)
  const onReadyRef = useRef(onReady)
  const onErrorRef = useRef(onError)
  const initialPeaksRef = useRef(peaks)
  const initialKnownDurationMsRef = useRef(knownDurationMs)
  const initialInteractRef = useRef(interact)
  const clipWindowRef = useRef<WaveformClipWindow | null>(clipWindow)
  onFinishRef.current = onFinish
  onReadyRef.current = onReady
  onErrorRef.current = onError
  initialPeaksRef.current = peaks
  initialKnownDurationMsRef.current = knownDurationMs
  initialInteractRef.current = interact
  clipWindowRef.current = clipWindow

  const isClipped = Boolean(clipWindow && clipWindow.endMs > clipWindow.startMs)
  const isClippedRef = useRef(isClipped)
  isClippedRef.current = isClipped

  const [phase, setPhase] = useState<Phase>('loading')
  const [percent, setPercent] = useState(0)
  const [decodedPeaks, setDecodedPeaks] = useState<number[] | null>(null)
  const [resolvedDurationMs, setResolvedDurationMs] = useState<number>(knownDurationMs)
  const [paletteVersion, setPaletteVersion] = useState(0)

  const sortedSentences = useMemo<TranscriptLine[]>(() => {
    if (!sentences || sentences.length === 0) return []
    return sentences.slice().sort((a, b) => a.startMs - b.startMs)
  }, [sentences])

  const sentenceMap = useMemo(() => {
    const map = new Map<number, TranscriptLine>()
    for (const line of sortedSentences) {
      map.set(line.id, line)
    }
    return map
  }, [sortedSentences])

  const loopRegion = usePlayerStore((s) => s.loopRegion)
  // 性能红线：严禁订阅 currentTimeMs，仅订阅当前句 id（句切换时才重渲染）
  const activeSentenceId = usePlayerStore((s) =>
    showActiveSentence && sortedSentences.length > 0
      ? pickActiveSentenceId(s.currentTimeMs, sortedSentences)
      : null
  )

  const rawPeakSeries = useMemo(() => pickPeakSeries(peaks) ?? decodedPeaks, [peaks, decodedPeaks])

  const totalDurationMs = resolvedDurationMs > 0 ? resolvedDurationMs : knownDurationMs

  const clippedPeaks = useMemo(() => {
    if (!clipWindow || clipWindow.endMs <= clipWindow.startMs) return null
    return slicePeaksForWindow(rawPeakSeries, totalDurationMs, clipWindow)
  }, [rawPeakSeries, totalDurationMs, clipWindow])

  /** 零重渲染直接更新切片视口的进度遮罩与游标位置 */
  const syncClipProgressDom = useCallback((absMs: number): void => {
    const cw = clipWindowRef.current
    if (!cw || cw.endMs <= cw.startMs) return
    const span = cw.endMs - cw.startMs
    const ratio = Math.max(0, Math.min(1, (absMs - cw.startMs) / span))
    const pct = `${(ratio * 100).toFixed(3)}%`
    if (progressClipRef.current) {
      progressClipRef.current.style.clipPath = `inset(0 ${(100 - ratio * 100).toFixed(3)}% 0 0)`
    }
    if (cursorLineRef.current) {
      cursorLineRef.current.style.left = pct
    }
    clipViewportRef.current?.setAttribute('aria-valuenow', String(Math.round((ratio * span) / 1000)))
  }, [])

  // 切片区间变化时立即按当前播放位置对齐游标
  useEffect(() => {
    if (!isClipped) return
    syncClipProgressDom(usePlayerStore.getState().currentTimeMs)
  }, [isClipped, clipWindow?.startMs, clipWindow?.endMs, syncClipProgressDom])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let destroyed = false

    setPhase('loading')
    setPercent(0)
    setDecodedPeaks(null)
    setResolvedDurationMs(initialKnownDurationMsRef.current)

    const initialPalette = readWaveformPalette(container)
    paletteRef.current = initialPalette

    const peakSeries = pickPeakSeries(initialPeaksRef.current)
    const initialKnownDurationMs = initialKnownDurationMsRef.current
    const initialInteract = initialInteractRef.current
    const useClipViewport = isClippedRef.current
    const regions = RegionsPlugin.create()
    regionsRef.current = regions

    // 当使用切片视口且已有缓存 peaks 时，给隐藏 ws 轻量占位峰值，避免重复绘制整卷 canvas
    const wsPeaks = useClipViewport
      ? peakSeries && initialKnownDurationMs > 0
        ? [[0, 0]]
        : undefined
      : peakSeries
        ? [peakSeries]
        : undefined

    const ws = WaveSurfer.create({
      container,
      url,
      height: WAVEFORM_HEIGHT,
      waveColor: initialPalette.waveColor,
      progressColor: initialPalette.progressColor,
      cursorColor: initialPalette.cursorColor,
      cursorWidth: 2,
      // 5px 一节：800 个峰值塞进 640px 会糊成实心条码，拉开才有包络感
      barWidth: BAR_WIDTH,
      barGap: BAR_GAP,
      barRadius: BAR_RADIUS,
      // 关掉自动归一化，安静段就该看起来安静
      normalize: false,
      interact: useClipViewport ? false : initialInteract,
      // 有缓存就先把图渲出来，省掉整段解码的等待
      ...(wsPeaks ? { peaks: wsPeaks } : {}),
      ...(wsPeaks && initialKnownDurationMs > 0
        ? { duration: initialKnownDurationMs / 1000 }
        : {}),
      plugins: [regions]
    })

    wsRef.current = ws
    playerEngine.attach(ws)

    const offLoading = ws.on('loading', (value) => {
      if (destroyed) return
      setPercent(Math.round(value))
    })

    const offReady = ws.on('ready', (duration) => {
      if (destroyed) return
      setPhase('ready')
      setPercent(100)
      const durMs = duration * 1000
      if (durMs > 0) {
        setResolvedDurationMs(durMs)
        usePlayerStore.getState().setDurationMs(durMs)
      }
      if (isClippedRef.current && !pickPeakSeries(initialPeaksRef.current)) {
        try {
          const exported = ws.exportPeaks({ channels: 1, maxLength: 1600 })
          if (exported?.[0]?.length) {
            setDecodedPeaks(exported[0])
          }
        } catch {
          // MediaElement 未解码时静默使用兜底包络
        }
      }
      playerEngine.setRate(usePlayerStore.getState().rate)
      syncClipProgressDom(usePlayerStore.getState().currentTimeMs)
      onReadyRef.current?.()
    })

    const offPlay = ws.on('play', () => {
      if (destroyed) return
      usePlayerStore.getState().setPlaying(true)
    })
    const offPause = ws.on('pause', () => {
      if (destroyed) return
      usePlayerStore.getState().setPlaying(false)
    })

    const offFinish = ws.on('finish', () => {
      if (destroyed) return
      usePlayerStore.getState().setPlaying(false)
      const loop = usePlayerStore.getState().loopRegion
      if (loop) {
        ws.setTime(loop.startMs / 1000)
        void ws.play().catch((error: unknown) => {
          console.error('[player] A-B 循环重播失败：', error)
        })
        return
      }
      onFinishRef.current?.()
    })

    let lastTick = 0
    let pendingClipLoopSeek = false
    let clipLoopReentering = false

    const checkClipLoopBoundary = (ms: number): void => {
      if (!isClippedRef.current || clipLoopReentering || pendingClipLoopSeek) return
      const state = usePlayerStore.getState()
      if (!state.playing) return
      const loop = state.loopRegion
      if (!loop) return
      if (ms >= loop.endMs - 30) {
        pendingClipLoopSeek = true
        queueMicrotask(() => {
          pendingClipLoopSeek = false
          if (destroyed || wsRef.current !== ws) return
          const currentState = usePlayerStore.getState()
          if (!currentState.playing) return
          const currentLoop = currentState.loopRegion
          if (!currentLoop) return
          clipLoopReentering = true
          try {
            ws.setTime(currentLoop.startMs / 1000)
            syncClipProgressDom(currentLoop.startMs)
          } finally {
            clipLoopReentering = false
          }
        })
      }
    }

    const syncTime = (seconds: number): void => {
      if (destroyed) return
      const ms = seconds * 1000
      if (isClippedRef.current) {
        syncClipProgressDom(ms)
        checkClipLoopBoundary(ms)
      }
      const now = performance.now()
      if (now - lastTick < TICK_INTERVAL_MS) return
      lastTick = now
      usePlayerStore.getState().setCurrentTimeMs(ms)
    }
    const offTime = ws.on('timeupdate', syncTime)
    const offSeek = ws.on('seeking', (seconds) => {
      if (destroyed) return
      lastTick = 0
      const ms = seconds * 1000
      if (isClippedRef.current) {
        syncClipProgressDom(ms)
      }
      usePlayerStore.getState().setCurrentTimeMs(ms)
    })

    let pendingLoopSeek = false
    let loopReentering = false

    const offRegionOut = regions.on('region-out', (region) => {
      if (destroyed || isClippedRef.current || loopReentering || region.id !== LOOP_REGION_ID) return
      if (!regions.getRegions().includes(region)) return
      const loop = usePlayerStore.getState().loopRegion
      if (!loop) return
      if (
        Math.abs(region.start - loop.startMs / 1000) > 0.05 ||
        Math.abs(region.end - loop.endMs / 1000) > 0.05
      ) {
        return
      }
      if (pendingLoopSeek) return
      pendingLoopSeek = true
      // 在 RegionsPlugin 的 timeupdate 回调栈外再调度 setTime，防止同步重入触发无限递归
      queueMicrotask(() => {
        pendingLoopSeek = false
        if (destroyed || wsRef.current !== ws || regionsRef.current !== regions) return
        if (!regions.getRegions().includes(region)) return
        const currentLoop = usePlayerStore.getState().loopRegion
        if (!currentLoop) return
        if (
          Math.abs(region.start - currentLoop.startMs / 1000) > 0.05 ||
          Math.abs(region.end - currentLoop.endMs / 1000) > 0.05
        ) {
          return
        }
        loopReentering = true
        try {
          ws.setTime(currentLoop.startMs / 1000)
        } finally {
          loopReentering = false
        }
      })
    })

    const offRegionUpdated = regions.on('region-updated', (region) => {
      if (destroyed || isClippedRef.current || region.id !== LOOP_REGION_ID) return
      const minSec = MIN_LOOP_MS / 1000
      let startMs = Math.round(region.start * 1000)
      let endMs = Math.round(region.end * 1000)
      if (endMs - startMs < MIN_LOOP_MS) {
        const durationSec = ws.getDuration()
        let clampedStart = region.start
        let clampedEnd = clampedStart + minSec
        if (durationSec > minSec && clampedEnd > durationSec) {
          clampedEnd = durationSec
          clampedStart = Math.max(0, clampedEnd - minSec)
        }
        region.setOptions({ start: clampedStart, end: clampedEnd })
        startMs = Math.round(clampedStart * 1000)
        endMs = Math.max(startMs + MIN_LOOP_MS, Math.round(clampedEnd * 1000))
      }
      const store = usePlayerStore.getState()
      if (store.loopRegion?.startMs === startMs && store.loopRegion?.endMs === endMs) return
      store.setLoop(startMs, endMs)
    })

    const offError = ws.on('error', (error) => {
      if (destroyed) return
      setPhase('error')
      onErrorRef.current(error.message || '音频加载失败')
    })

    return () => {
      destroyed = true
      offLoading()
      offReady()
      offPlay()
      offPause()
      offFinish()
      offTime()
      offSeek()
      offRegionOut()
      offRegionUpdated()
      offError()
      playerEngine.detach(ws)
      wsRef.current = null
      regionsRef.current = null
      ws.destroy()
      usePlayerStore.getState().setPlaying(false)
    }
  }, [url, syncClipProgressDom])

  // 监听主题或 Studio 暗场变更，实时通过 ws.setOptions / canvas 重绘刷新画布，零音频中断
  useEffect(() => {
    const scopeEl = clipViewportRef.current ?? containerRef.current
    if (!scopeEl) return

    const syncThemePalette = (): void => {
      const next = readWaveformPalette(scopeEl)
      const prev = paletteRef.current
      if (
        prev &&
        prev.waveColor === next.waveColor &&
        prev.progressColor === next.progressColor &&
        prev.cursorColor === next.cursorColor &&
        prev.loopRegionColor === next.loopRegionColor &&
        prev.activeSentenceColor === next.activeSentenceColor &&
        prev.activeSentenceLineColor === next.activeSentenceLineColor
      ) {
        return
      }
      paletteRef.current = next
      setPaletteVersion((v) => v + 1)
      wsRef.current?.setOptions({
        waveColor: next.waveColor,
        progressColor: next.progressColor,
        cursorColor: next.cursorColor
      })
      regionsRef.current?.getRegions().forEach((r) => {
        if (r.id === LOOP_REGION_ID) {
          r.setOptions({ color: next.loopRegionColor })
        } else if (r.id === ACTIVE_SENTENCE_REGION_ID) {
          r.setOptions({ color: next.activeSentenceColor })
          styleActiveSentenceRegion(r, next.activeSentenceLineColor)
        }
      })
    }

    return observeThemeScope(scopeEl, syncThemePalette)
  }, [isClipped])

  // 绘制切片模式 Canvas（响应 peaks / 主题 / 容器宽度变化）
  useEffect(() => {
    if (!isClipped || !clippedPeaks) return
    const viewport = clipViewportRef.current
    const unplayedCanvas = unplayedCanvasRef.current
    const playedCanvas = playedCanvasRef.current
    if (!viewport || !unplayedCanvas || !playedCanvas) return

    const renderBoth = (): void => {
      const palette = paletteRef.current ?? readWaveformPalette(viewport)
      paletteRef.current = palette
      drawClippedBars(unplayedCanvas, clippedPeaks, palette.waveColor)
      drawClippedBars(playedCanvas, clippedPeaks, palette.progressColor)
    }

    renderBoth()

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => renderBoth())
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [isClipped, clippedPeaks, paletteVersion])

  // 动态同步 interact 状态（仅非切片模式由 WaveSurfer 原生处理）
  useEffect(() => {
    if (isClipped) return
    wsRef.current?.setOptions({ interact })
  }, [interact, isClipped])

  // A-B 区间与波形上的 region 双向同步（仅非切片模式走 WaveSurfer RegionsPlugin）
  useEffect(() => {
    if (isClipped) return
    const regions = regionsRef.current
    if (!regions || phase !== 'ready') return

    const existing = regions.getRegions().find((r) => r.id === LOOP_REGION_ID)

    if (!loopRegion) {
      existing?.remove()
      return
    }

    if (existing) {
      const start = loopRegion.startMs / 1000
      const end = loopRegion.endMs / 1000
      if (Math.abs(existing.start - start) > 0.01 || Math.abs(existing.end - end) > 0.01) {
        existing.setOptions({ start, end })
      }
      return
    }

    const regionColor =
      paletteRef.current?.loopRegionColor ??
      (containerRef.current
        ? readWaveformPalette(containerRef.current).loopRegionColor
        : resolveCssToken('--color-wave-active', null, 0.16))

    regions.addRegion(regionParams(loopRegion.startMs, loopRegion.endMs, regionColor))
  }, [loopRegion, phase, isClipped])

  // 当前句高亮区段同步（非切片模式走 RegionsPlugin）
  useEffect(() => {
    if (isClipped) return
    const regions = regionsRef.current
    if (!regions || phase !== 'ready') return

    const existing = regions.getRegions().find((r) => r.id === ACTIVE_SENTENCE_REGION_ID)
    const activeLine =
      showActiveSentence && activeSentenceId !== null
        ? sentenceMap.get(activeSentenceId) ?? null
        : null

    if (!activeLine || activeLine.endMs <= activeLine.startMs) {
      existing?.remove()
      return
    }

    const start = activeLine.startMs / 1000
    const end = activeLine.endMs / 1000
    const palette =
      paletteRef.current ??
      (containerRef.current ? readWaveformPalette(containerRef.current) : null)
    const color =
      palette?.activeSentenceColor ?? resolveCssToken('--color-wave-active', null, 0.14)
    const lineColor =
      palette?.activeSentenceLineColor ?? resolveCssToken('--color-wave-active', null)

    if (existing) {
      if (Math.abs(existing.start - start) > 0.01 || Math.abs(existing.end - end) > 0.01) {
        existing.setOptions({ start, end })
      }
      styleActiveSentenceRegion(existing, lineColor)
      return
    }

    const added = regions.addRegion({
      id: ACTIVE_SENTENCE_REGION_ID,
      start,
      end,
      color,
      drag: false,
      resize: false
    })
    styleActiveSentenceRegion(added, lineColor)
  }, [activeSentenceId, showActiveSentence, phase, sentenceMap, isClipped])

  const activeLine = activeSentenceId !== null ? sentenceMap.get(activeSentenceId) ?? null : null

  // 切片视口下的相对坐标换算工具
  const windowStartMs = isClipped && clipWindow ? clipWindow.startMs : 0
  const windowSpanMs =
    isClipped && clipWindow ? Math.max(1, clipWindow.endMs - clipWindow.startMs) : Math.max(1, totalDurationMs)

  const toWindowPct = useCallback(
    (absMs: number): number => {
      const ratio = (absMs - windowStartMs) / windowSpanMs
      return Math.max(0, Math.min(1, ratio)) * 100
    },
    [windowStartMs, windowSpanMs]
  )

  const handleClipPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!interact || disabled || !isClipped || !clipWindow) return
    if (e.button !== 0) return
    const viewport = clipViewportRef.current
    if (!viewport) return

    const seekByClientX = (clientX: number): void => {
      const rect = viewport.getBoundingClientRect()
      if (rect.width <= 0) return
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
      const absMs = Math.round(clipWindow.startMs + ratio * (clipWindow.endMs - clipWindow.startMs))
      syncClipProgressDom(absMs)
      usePlayerStore.getState().seek(absMs)
    }

    seekByClientX(e.clientX)
    const onMove = (ev: PointerEvent): void => seekByClientX(ev.clientX)
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  /** 切片视口 A-B 拖拽 / 调整边界手柄 */
  const startLoopDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    kind: 'move' | 'start' | 'end'
  ): void => {
    if (!interact || disabled || !isClipped || !clipWindow || !loopRegion) return
    e.stopPropagation()
    e.preventDefault()

    const viewport = clipViewportRef.current
    if (!viewport) return
    const rect = viewport.getBoundingClientRect()
    if (rect.width <= 0) return

    const originX = e.clientX
    const initStart = loopRegion.startMs
    const initEnd = loopRegion.endMs
    const spanMs = clipWindow.endMs - clipWindow.startMs

    const onMove = (ev: PointerEvent): void => {
      const deltaMs = Math.round(((ev.clientX - originX) / rect.width) * spanMs)
      let nextStart = initStart
      let nextEnd = initEnd

      if (kind === 'move') {
        const len = Math.min(initEnd - initStart, spanMs)
        nextStart = Math.max(
          clipWindow.startMs,
          Math.min(clipWindow.endMs - len, initStart + deltaMs)
        )
        nextEnd = Math.min(clipWindow.endMs, nextStart + len)
      } else if (kind === 'start') {
        nextStart = Math.max(clipWindow.startMs, Math.min(initEnd - MIN_LOOP_MS, initStart + deltaMs))
      } else {
        nextEnd = Math.min(clipWindow.endMs, Math.max(initStart + MIN_LOOP_MS, initEnd + deltaMs))
      }

      usePlayerStore.getState().setLoop(nextStart, nextEnd)
    }

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const visibleMarkers = useMemo(() => {
    if (!markers || markers.length === 0) return []
    const windowEndMs = windowStartMs + windowSpanMs
    return markers
      .filter((m) => m.timeMs >= windowStartMs - 500 && m.timeMs <= windowEndMs + 500)
      .map((m) => ({
        marker: m,
        leftPct: toWindowPct(m.timeMs)
      }))
  }, [markers, windowStartMs, windowSpanMs, toWindowPct])

  const clippedLoopStyle = useMemo(() => {
    if (!isClipped || !clipWindow || !loopRegion) return null
    if (loopRegion.endMs <= clipWindow.startMs || loopRegion.startMs >= clipWindow.endMs) {
      return null
    }
    const left = toWindowPct(loopRegion.startMs)
    const right = toWindowPct(loopRegion.endMs)
    if (right <= left) return null
    return { leftPct: left, widthPct: right - left }
  }, [isClipped, clipWindow, loopRegion, toWindowPct])

  const clippedActiveSentenceStyle = useMemo(() => {
    if (!isClipped || !clipWindow || !showActiveSentence || !activeLine) return null
    if (activeLine.endMs <= activeLine.startMs) return null
    if (activeLine.endMs <= clipWindow.startMs || activeLine.startMs >= clipWindow.endMs) {
      return null
    }
    const left = toWindowPct(activeLine.startMs)
    const right = toWindowPct(activeLine.endMs)
    if (right <= left) return null
    return { leftPct: left, widthPct: right - left }
  }, [isClipped, clipWindow, showActiveSentence, activeLine, toWindowPct])

  const metaStatus = !interact
    ? 'MOCK STREAM · LOCKED'
    : activeLine
      ? `SENTENCE #${activeLine.seq}`
      : isClipped
        ? 'UNIT VIEWPORT · 100%'
        : sortedSentences.length > 0
          ? 'READY · SENTENCE SYNC'
          : 'AUDIO WAVEFORM'

  return (
    <div
      className={cn(
        'relative transition-opacity duration-200',
        disabled && 'pointer-events-none opacity-40 grayscale',
        !interact && 'select-none'
      )}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-caption text-ink-3">
        <span className="flex items-center gap-1.5 tnum">
          <span
            aria-hidden="true"
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              activeLine ? 'bg-accent' : 'bg-line-strong'
            )}
          />
          {metaStatus}
        </span>

        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-1 w-2.5 rounded-xs bg-wave-played" />
            <span>已播</span>
          </span>
          {showActiveSentence && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-1 w-2.5 rounded-xs bg-wave-active" />
              <span>当前句</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-1 w-2.5 rounded-xs bg-wave-unplayed" />
            <span>未播</span>
          </span>
        </div>
      </div>

      <div className="relative rounded-ctl border border-line bg-surface-sunken px-3 py-2">
        {/* WaveSurfer 容器：切片模式下仅作为无障碍音频引擎承载，避免 27 分钟全卷画布坍缩 */}
        <div
          ref={containerRef}
          className={cn(
            isClipped
              ? 'pointer-events-none absolute h-0 w-0 overflow-hidden opacity-0'
              : 'min-h-20 w-full overflow-hidden',
            phase === 'error' && 'opacity-30',
            !interact && 'cursor-default'
          )}
        />

        {/* 专项切片视口：按 clipWindow 比例截取峰值撑满 100% 宽度 */}
        {isClipped && (
          <div
            ref={clipViewportRef}
            onPointerDown={handleClipPointerDown}
            role="slider"
            aria-label="当前篇章音频进度"
            aria-valuemin={0}
            aria-valuemax={Math.round(windowSpanMs / 1000)}
            aria-valuenow={0}
            className={cn(
              'relative w-full select-none overflow-hidden',
              phase === 'error' && 'opacity-30',
              interact ? 'cursor-pointer' : 'cursor-default'
            )}
            style={{ height: WAVEFORM_HEIGHT }}
          >
            {/* 未播底层波形 */}
            <canvas
              ref={unplayedCanvasRef}
              className="pointer-events-none absolute inset-0 h-full w-full"
            />

            {/* 已播前景波形（clipPath 零重渲染推进） */}
            <div
              ref={progressClipRef}
              className="pointer-events-none absolute inset-0"
              style={{ clipPath: 'inset(0 100% 0 0)' }}
            >
              <canvas
                ref={playedCanvasRef}
                className="h-full w-full"
              />
            </div>

            {/* 当前句高亮区段 */}
            {clippedActiveSentenceStyle && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 border-t-2 border-wave-active bg-wave-active/15"
                style={{
                  left: `${clippedActiveSentenceStyle.leftPct}%`,
                  width: `${clippedActiveSentenceStyle.widthPct}%`
                }}
              />
            )}

            {/* A-B 复读区间（支持拖拽平移与左右边界拉伸） */}
            {clippedLoopStyle && (
              <div
                onPointerDown={(e) => startLoopDrag(e, 'move')}
                title="拖动平移 A-B 复读区间，拖动边缘调整起止点"
                className={cn(
                  'absolute inset-y-0 border-x border-wave-active bg-wave-active/20',
                  interact ? 'cursor-grab active:cursor-grabbing' : 'pointer-events-none'
                )}
                style={{
                  left: `${clippedLoopStyle.leftPct}%`,
                  width: `${clippedLoopStyle.widthPct}%`
                }}
              >
                {interact && (
                  <>
                    <div
                      onPointerDown={(e) => startLoopDrag(e, 'start')}
                      className="absolute inset-y-0 -left-1.5 w-3 cursor-ew-resize"
                    />
                    <div
                      onPointerDown={(e) => startLoopDrag(e, 'end')}
                      className="absolute inset-y-0 -right-1.5 w-3 cursor-ew-resize"
                    />
                  </>
                )}
              </div>
            )}

            {/* 播放游标线 */}
            <div
              ref={cursorLineRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-wave-active"
              style={{ left: '0%' }}
            />
          </div>
        )}

        {/* 考点与书签标记覆盖层（切片模式与全卷模式统一支持） */}
        {visibleMarkers.length > 0 && phase === 'ready' && (
          <div className="pointer-events-none absolute inset-x-3 inset-y-2 z-10 overflow-hidden">
            {visibleMarkers.map(({ marker, leftPct }) => {
              const isBookmark = marker.kind === 'bookmark'
              return (
                <button
                  key={marker.id}
                  type="button"
                  title={marker.label}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (onMarkerClick) {
                      onMarkerClick(marker)
                    } else if (interact && !disabled) {
                      usePlayerStore.getState().seek(marker.timeMs)
                    }
                  }}
                  style={{ left: `${leftPct}%` }}
                  className={cn(
                    'pointer-events-auto absolute top-0 flex -translate-x-1/2 flex-col items-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus',
                    isBookmark ? 'z-20' : 'z-10'
                  )}
                >
                  <span
                    className={cn(
                      'whitespace-nowrap rounded-xs border px-1 py-0 font-mono text-[10px] leading-[1.3] font-semibold shadow-xs transition-transform hover:scale-105',
                      isBookmark
                        ? 'border-warn/50 bg-warn-soft text-warn'
                        : 'border-accent/45 bg-surface/95 text-accent'
                    )}
                  >
                    {isBookmark ? `★ ${marker.label}` : marker.label}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'h-2.5 w-px',
                      isBookmark ? 'bg-warn/80' : 'bg-accent/65'
                    )}
                  />
                </button>
              )
            })}
          </div>
        )}

        {phase === 'loading' && (
          <div className="absolute inset-0 z-20 flex flex-col justify-center gap-2 rounded-ctl bg-surface-sunken/95 px-3 py-2">
            <Skeleton variant="waveform" className="h-14 border-0 bg-transparent px-0 py-0" />
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-caption text-ink-3 tnum">
                正在解析音频波形{percent > 0 ? ` · ${percent}%` : '…'}
              </span>
              <div className="h-1 w-32 overflow-hidden rounded-pill bg-line-strong">
                <div
                  className="h-full rounded-pill bg-accent transition-[width] duration-150"
                  style={{ width: `${Math.max(percent, 6)}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function regionParams(
  startMs: number,
  endMs: number,
  color: string
): {
  id: string
  start: number
  end: number
  color: string
  drag: boolean
  resize: boolean
  minLength: number
} {
  return {
    id: LOOP_REGION_ID,
    start: startMs / 1000,
    end: endMs / 1000,
    color,
    drag: true,
    resize: true,
    minLength: 0.5
  }
}
