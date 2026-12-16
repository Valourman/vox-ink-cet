import { useCallback, useEffect, useRef, useState } from 'react'
import { setForegroundAudioActive } from '../lib/audio-ducking'

export const SHADOWING_MAX_DURATION_MS = 60_000
export const SHADOWING_LEVEL_BAR_COUNT = 16

const PREFERRED_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm'] as const
const EMPTY_LEVELS: number[] = Array.from({ length: SHADOWING_LEVEL_BAR_COUNT }, () => 0)

export type ShadowingRecorderStatus = 'idle' | 'requesting' | 'recording' | 'recorded'

export interface UseShadowingRecorderOptions {
  /** 当前绑定句子的唯一标识，切句时自动停止音轨并释放旧录音 */
  sentenceKey: string | number | null
  /** 禁用态（如模考锁定/盲听遮罩/面板关闭），为 true 时立即停止录音与回放并清理资源 */
  disabled?: boolean
}

export interface UseShadowingRecorderResult {
  status: ShadowingRecorderStatus
  isRecording: boolean
  isPlaying: boolean
  recordingMs: number
  levels: number[]
  audioUrl: string | null
  audioBlob: Blob | null
  error: string | null
  startRecording: () => Promise<void>
  stopRecording: () => void
  playRecording: () => Promise<boolean>
  stopPlayback: () => void
  resetRecording: () => void
  clearError: () => void
}

function pickSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined
  }
  return PREFERRED_MIME_TYPES.find((mime) => MediaRecorder.isTypeSupported(mime))
}

function mapMediaErrorMessage(err: unknown): string {
  const name = err instanceof Error ? err.name : ''
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return '麦克风权限被拒绝，请在系统或应用设置中允许访问麦克风。'
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return '未检测到可用的麦克风设备，请检查音频输入设备连接。'
    case 'NotReadableError':
    case 'TrackStartError':
      return '麦克风正被其他应用占用或无法读取，请关闭占用程序后重试。'
    case 'OverconstrainedError':
      return '当前麦克风不支持所需的音频采集参数。'
    case 'AbortError':
      return '麦克风访问被中断，请重试。'
    default:
      return err instanceof Error && err.message
        ? `录音失败：${err.message}`
        : '录音启动失败，请检查麦克风设备与权限设置。'
  }
}

export function useShadowingRecorder({
  sentenceKey,
  disabled = false
}: UseShadowingRecorderOptions): UseShadowingRecorderResult {
  const [status, setStatus] = useState<ShadowingRecorderStatus>('idle')
  const [isPlaying, setIsPlaying] = useState(false)
  const [recordingMs, setRecordingMs] = useState(0)
  const [levels, setLevels] = useState<number[]>(EMPTY_LEVELS)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null)
  const [error, setError] = useState<string | null>(null)

  const mountedRef = useRef(true)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const rafRef = useRef<number | null>(null)
  const maxTimerRef = useRef<number | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const startTimeRef = useRef(0)
  const discardOnStopRef = useRef(false)

  const audioUrlRef = useRef<string | null>(null)
  const playbackAudioRef = useRef<HTMLAudioElement | null>(null)
  const playbackResolveRef = useRef<((completed: boolean) => void) | null>(null)

  const revokeCurrentUrl = useCallback(() => {
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
    }
  }, [])

  const stopMeterAndTimers = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (maxTimerRef.current !== null) {
      window.clearTimeout(maxTimerRef.current)
      maxTimerRef.current = null
    }
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => {})
      audioContextRef.current = null
    }
    analyserRef.current = null
  }, [])

  const stopStreamTracks = useCallback(() => {
    const stream = mediaStreamRef.current
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop()
      }
      mediaStreamRef.current = null
    }
  }, [])

  const stopPlayback = useCallback(() => {
    const audio = playbackAudioRef.current
    if (audio) {
      audio.onended = null
      audio.onerror = null
      audio.pause()
      audio.src = ''
      playbackAudioRef.current = null
    }
    if (playbackResolveRef.current) {
      const resolve = playbackResolveRef.current
      playbackResolveRef.current = null
      resolve(false)
    }
    if (mountedRef.current) {
      setIsPlaying(false)
    }
  }, [])

  const stopActiveRecorder = useCallback(
    (discard: boolean) => {
      discardOnStopRef.current = discard
      stopMeterAndTimers()
      const recorder = mediaRecorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch {
          stopStreamTracks()
        }
      } else {
        stopStreamTracks()
      }
      if (discard) {
        mediaRecorderRef.current = null
        chunksRef.current = []
      }
    },
    [stopMeterAndTimers, stopStreamTracks]
  )

  const cleanupAll = useCallback(
    (resetUiState: boolean) => {
      stopPlayback()
      stopActiveRecorder(true)
      revokeCurrentUrl()
      if (resetUiState && mountedRef.current) {
        setStatus('idle')
        setRecordingMs(0)
        setLevels(EMPTY_LEVELS)
        setAudioUrl(null)
        setAudioBlob(null)
        setError(null)
      }
    },
    [revokeCurrentUrl, stopActiveRecorder, stopPlayback]
  )

  // 前台音频闪避：录音与回放期间压低白噪音
  const isRecording = status === 'recording'
  useEffect(() => {
    const active = isRecording || isPlaying
    setForegroundAudioActive('shadowing', active)
  }, [isRecording, isPlaying])

  // 切句或进入禁用态时立即停止音轨并释放 Blob URL
  useEffect(() => {
    cleanupAll(true)
  }, [sentenceKey, disabled, cleanupAll])

  // 组件卸载时彻底释放资源并恢复闪避状态
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      cleanupAll(false)
      setForegroundAudioActive('shadowing', false)
    }
  }, [cleanupAll])

  const stopRecording = useCallback(() => {
    if (!mediaRecorderRef.current || mediaRecorderRef.current.state === 'inactive') return
    stopActiveRecorder(false)
  }, [stopActiveRecorder])

  const startRecording = useCallback(async () => {
    if (disabled) return
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('当前环境不支持麦克风录音功能。')
      return
    }
    if (typeof MediaRecorder === 'undefined') {
      setError('当前浏览器内核不支持 MediaRecorder 录音。')
      return
    }

    stopPlayback()
    stopActiveRecorder(true)
    revokeCurrentUrl()
    setAudioUrl(null)
    setAudioBlob(null)
    setRecordingMs(0)
    setLevels(EMPTY_LEVELS)
    setError(null)
    setStatus('requesting')

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true
        }
      })
    } catch (err) {
      if (mountedRef.current) {
        setStatus('idle')
        setError(mapMediaErrorMessage(err))
      }
      return
    }

    if (!mountedRef.current || disabled) {
      for (const track of stream.getTracks()) track.stop()
      return
    }

    mediaStreamRef.current = stream
    chunksRef.current = []
    discardOnStopRef.current = false

    const mimeType = pickSupportedMimeType()
    let recorder: MediaRecorder
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
    } catch (err) {
      stopStreamTracks()
      if (mountedRef.current) {
        setStatus('idle')
        setError(mapMediaErrorMessage(err))
      }
      return
    }

    mediaRecorderRef.current = recorder

    // 建立 Web Audio AnalyserNode 采集 16 段实时电平包络
    try {
      const AudioCtx = window.AudioContext
      if (AudioCtx) {
        const ctx = new AudioCtx()
        const source = ctx.createMediaStreamSource(stream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 64
        analyser.smoothingTimeConstant = 0.65
        source.connect(analyser)
        audioContextRef.current = ctx
        analyserRef.current = analyser

        const binCount = analyser.frequencyBinCount
        const dataArray = new Uint8Array(binCount)
        const binsPerBar = Math.max(1, Math.floor(binCount / SHADOWING_LEVEL_BAR_COUNT))

        const tick = (): void => {
          if (!mountedRef.current || !analyserRef.current || mediaRecorderRef.current !== recorder) {
            return
          }
          analyserRef.current.getByteFrequencyData(dataArray)
          const nextLevels: number[] = []
          for (let i = 0; i < SHADOWING_LEVEL_BAR_COUNT; i += 1) {
            const start = i * binsPerBar
            const end = Math.min(binCount, start + binsPerBar)
            let sum = 0
            for (let j = start; j < end; j += 1) {
              sum += dataArray[j] ?? 0
            }
            const avg = end > start ? sum / (end - start) : 0
            nextLevels.push(Math.min(1, avg / 180))
          }
          setLevels(nextLevels)
          setRecordingMs(Math.min(SHADOWING_MAX_DURATION_MS, Date.now() - startTimeRef.current))
          rafRef.current = requestAnimationFrame(tick)
        }
        rafRef.current = requestAnimationFrame(tick)
      }
    } catch {
      // 波形分析失败不阻断核心录音
    }

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data)
      }
    }

    recorder.onerror = () => {
      stopMeterAndTimers()
      stopStreamTracks()
      mediaRecorderRef.current = null
      chunksRef.current = []
      if (mountedRef.current) {
        setStatus('idle')
        setLevels(EMPTY_LEVELS)
        setError('录音过程中发生音频采集异常，请重试。')
      }
    }

    recorder.onstop = () => {
      stopMeterAndTimers()
      stopStreamTracks()
      if (mediaRecorderRef.current === recorder) {
        mediaRecorderRef.current = null
      }

      const shouldDiscard = discardOnStopRef.current || !mountedRef.current
      const recordedChunks = chunksRef.current
      chunksRef.current = []

      if (shouldDiscard) {
        return
      }

      const elapsed = Math.max(
        100,
        Math.min(SHADOWING_MAX_DURATION_MS, Date.now() - startTimeRef.current)
      )
      const blobType = recorder.mimeType || mimeType || 'audio/webm'
      const blob = new Blob(recordedChunks, { type: blobType })

      if (blob.size === 0) {
        setStatus('idle')
        setLevels(EMPTY_LEVELS)
        setRecordingMs(0)
        setError('未采集到有效音频，请检查麦克风后重试。')
        return
      }

      revokeCurrentUrl()
      const url = URL.createObjectURL(blob)
      audioUrlRef.current = url
      setAudioBlob(blob)
      setAudioUrl(url)
      setRecordingMs(elapsed)
      setLevels(EMPTY_LEVELS)
      setStatus('recorded')
    }

    startTimeRef.current = Date.now()
    setStatus('recording')
    recorder.start(100)

    maxTimerRef.current = window.setTimeout(() => {
      if (mediaRecorderRef.current === recorder && recorder.state === 'recording') {
        stopActiveRecorder(false)
      }
    }, SHADOWING_MAX_DURATION_MS)
  }, [
    disabled,
    revokeCurrentUrl,
    stopActiveRecorder,
    stopMeterAndTimers,
    stopPlayback,
    stopStreamTracks
  ])

  const playRecording = useCallback((): Promise<boolean> => {
    if (disabled || !audioUrlRef.current) {
      return Promise.resolve(false)
    }

    stopPlayback()
    const audio = new Audio(audioUrlRef.current)
    playbackAudioRef.current = audio
    setError(null)
    setIsPlaying(true)

    return new Promise<boolean>((resolve) => {
      playbackResolveRef.current = resolve

      const finish = (completed: boolean): void => {
        if (playbackAudioRef.current === audio) {
          playbackAudioRef.current = null
        }
        if (playbackResolveRef.current === resolve) {
          playbackResolveRef.current = null
        }
        audio.onended = null
        audio.onerror = null
        if (mountedRef.current) {
          setIsPlaying(false)
        }
        resolve(completed)
      }

      audio.onended = () => finish(true)
      audio.onerror = () => {
        if (mountedRef.current) {
          setError('跟读录音回放失败，请尝试重新录制。')
        }
        finish(false)
      }

      void audio.play().catch(() => {
        if (mountedRef.current) {
          setError('无法回放跟读录音，请检查音频输出设备。')
        }
        finish(false)
      })
    })
  }, [disabled, stopPlayback])

  const resetRecording = useCallback(() => {
    cleanupAll(true)
  }, [cleanupAll])

  const clearError = useCallback(() => {
    setError(null)
  }, [])

  return {
    status,
    isRecording,
    isPlaying,
    recordingMs,
    levels,
    audioUrl,
    audioBlob,
    error,
    startRecording,
    stopRecording,
    playRecording,
    stopPlayback,
    resetRecording,
    clearError
  }
}
