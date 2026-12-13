import { swallow } from '@shared/swallow'

export interface AmbientEngineTrackInput {
  id: string
  name: string
  audioUrl: string
  enabled: boolean
  /** 0 ~ 100 */
  volume: number
}

export interface AmbientEngineStateInput {
  playing: boolean
  /** 0 ~ 100 */
  masterVolume: number
  /** 避让倍率：1（正常）/ 0.3（压低）/ 0（暂停避让） */
  duckScale: number
  tracks: readonly AmbientEngineTrackInput[]
  onTrackError?: (trackId: string, trackName: string, message: string) => void
}

interface ActiveTrackNode {
  id: string
  audioUrl: string
  source: AudioBufferSourceNode
  gain: GainNode
  stopTimer: ReturnType<typeof setTimeout> | null
}

interface CachedBufferEntry {
  audioUrl: string
  buffer: AudioBuffer
}

const GAIN_TIME_CONSTANT_SEC = 0.06
const STOP_RELEASE_DELAY_MS = 220

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0
  return Math.max(0, Math.min(1, val))
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null
  const win = window as unknown as {
    AudioContext?: typeof AudioContext
    webkitAudioContext?: typeof AudioContext
  }
  return win.AudioContext ?? win.webkitAudioContext ?? null
}

class AmbientAudioEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private duckGain: GainNode | null = null
  private activeNodes = new Map<string, ActiveTrackNode>()
  private bufferCache = new Map<string, CachedBufferEntry>()
  private inFlightDecodes = new Map<string, Promise<AudioBuffer | null>>()
  private latestState: AmbientEngineStateInput | null = null
  private masterStopTimer: ReturnType<typeof setTimeout> | null = null
  private syncSeq = 0

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx
    const Ctor = getAudioContextCtor()
    if (!Ctor) return null

    const ctx = new Ctor()
    const masterGain = ctx.createGain()
    const duckGain = ctx.createGain()

    masterGain.gain.value = 0
    duckGain.gain.value = 1

    duckGain.connect(masterGain)
    masterGain.connect(ctx.destination)

    this.ctx = ctx
    this.masterGain = masterGain
    this.duckGain = duckGain
    return ctx
  }

  private clearMasterStopTimer(): void {
    if (this.masterStopTimer !== null) {
      clearTimeout(this.masterStopTimer)
      this.masterStopTimer = null
    }
  }

  private setGainSmooth(gainNode: GainNode, target: number): void {
    if (!this.ctx) return
    const now = this.ctx.currentTime
    gainNode.gain.cancelScheduledValues(now)
    gainNode.gain.setTargetAtTime(clamp01(target), now, GAIN_TIME_CONSTANT_SEC)
  }

  private stopTrackNodeNow(node: ActiveTrackNode): void {
    if (node.stopTimer !== null) {
      clearTimeout(node.stopTimer)
      node.stopTimer = null
    }
    try {
      node.source.stop()
    } catch {
      // 节点可能尚未 start 或已经结束
    }
    try {
      node.source.disconnect()
      node.gain.disconnect()
    } catch {
      // ignore
    }
  }

  private fadeOutAndRemoveTrack(id: string): void {
    const node = this.activeNodes.get(id)
    if (!node) return
    this.activeNodes.delete(id)
    this.setGainSmooth(node.gain, 0)
    node.stopTimer = setTimeout(() => {
      node.stopTimer = null
      this.stopTrackNodeNow(node)
    }, STOP_RELEASE_DELAY_MS)
  }

  private stopAllNodesImmediately(): void {
    for (const node of this.activeNodes.values()) {
      this.stopTrackNodeNow(node)
    }
    this.activeNodes.clear()
  }

  private async loadTrackBuffer(
    ctx: AudioContext,
    track: AmbientEngineTrackInput
  ): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(track.id)
    if (cached && cached.audioUrl === track.audioUrl) {
      return cached.buffer
    }

    const requestKey = `${track.id}\0${track.audioUrl}`
    const existing = this.inFlightDecodes.get(requestKey)
    if (existing) return existing

    const promise = (async (): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(track.audioUrl)
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        const arrayBuf = await res.arrayBuffer()
        const decoded = await ctx.decodeAudioData(arrayBuf)
        this.bufferCache.set(track.id, {
          audioUrl: track.audioUrl,
          buffer: decoded
        })
        return decoded
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.latestState?.onTrackError?.(track.id, track.name, message)
        return null
      } finally {
        this.inFlightDecodes.delete(requestKey)
      }
    })()

    this.inFlightDecodes.set(requestKey, promise)
    return promise
  }

  private startTrackNode(
    ctx: AudioContext,
    track: AmbientEngineTrackInput,
    buffer: AudioBuffer
  ): void {
    if (!this.duckGain) return
    const existing = this.activeNodes.get(track.id)
    if (existing) {
      if (existing.audioUrl === track.audioUrl) {
        this.setGainSmooth(existing.gain, clamp01(track.volume / 100))
        return
      }
      this.stopTrackNodeNow(existing)
      this.activeNodes.delete(track.id)
    }

    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true

    const gain = ctx.createGain()
    gain.gain.value = 0

    source.connect(gain)
    gain.connect(this.duckGain)
    source.start(0)

    const activeNode: ActiveTrackNode = {
      id: track.id,
      audioUrl: track.audioUrl,
      source,
      gain,
      stopTimer: null
    }
    this.activeNodes.set(track.id, activeNode)
    this.setGainSmooth(gain, clamp01(track.volume / 100))
  }

  syncState(state: AmbientEngineStateInput): void {
    this.latestState = state
    const seq = ++this.syncSeq

    const enabledTracks = state.tracks.filter((t) => t.enabled && Boolean(t.audioUrl))
    const targetDuck = clamp01(state.duckScale)
    const shouldPlay = state.playing && targetDuck > 0 && enabledTracks.length > 0

    if (!shouldPlay) {
      if (!this.ctx || !this.masterGain) return
      this.setGainSmooth(this.masterGain, 0)
      if (this.duckGain) {
        this.setGainSmooth(this.duckGain, targetDuck)
      }
      if (this.masterStopTimer === null && this.activeNodes.size > 0) {
        this.masterStopTimer = setTimeout(() => {
          this.masterStopTimer = null
          const cur = this.latestState
          const stillSilent =
            !cur ||
            !cur.playing ||
            clamp01(cur.duckScale) === 0 ||
            !cur.tracks.some((t) => t.enabled && Boolean(t.audioUrl))
          if (stillSilent) {
            this.stopAllNodesImmediately()
          }
        }, STOP_RELEASE_DELAY_MS)
      }
      return
    }

    const ctx = this.ensureContext()
    if (!ctx || !this.masterGain || !this.duckGain) return

    this.clearMasterStopTimer()

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // 受浏览器自动播放策略限制时静默忽略，待用户下次交互再拉起
      })
    }

    this.setGainSmooth(this.masterGain, clamp01(state.masterVolume / 100))
    this.setGainSmooth(this.duckGain, targetDuck)

    const enabledById = new Map(enabledTracks.map((t) => [t.id, t]))

    // 淡出并移除已关闭、已删除或 URL 已变更的音轨
    for (const [id, node] of Array.from(this.activeNodes.entries())) {
      const nextTrack = enabledById.get(id)
      if (!nextTrack || nextTrack.audioUrl !== node.audioUrl) {
        this.fadeOutAndRemoveTrack(id)
      }
    }

    // 启动或调节当前启用的音轨
    for (const track of enabledTracks) {
      const existing = this.activeNodes.get(track.id)
      if (existing && existing.audioUrl === track.audioUrl) {
        this.setGainSmooth(existing.gain, clamp01(track.volume / 100))
        continue
      }

      void this.loadTrackBuffer(ctx, track).then((buffer) => {
        if (!buffer) return
        // 若解码期间状态已变更（关闭了总开关、避让为 0、该轨被禁用或 URL 更换），仅保留缓存不拉起播放
        if (this.syncSeq !== seq) {
          const latest = this.latestState
          if (!latest || !latest.playing || clamp01(latest.duckScale) === 0) return
          const matched = latest.tracks.find((item) => item.id === track.id)
          if (!matched || !matched.enabled || matched.audioUrl !== track.audioUrl) return
          this.startTrackNode(ctx, matched, buffer)
          return
        }
        this.startTrackNode(ctx, track, buffer)
      })
    }
  }

  /** 彻底停止并释放音频上下文（供卸载清理或测试使用） */
  dispose(): void {
    this.clearMasterStopTimer()
    this.stopAllNodesImmediately()
    this.bufferCache.clear()
    this.inFlightDecodes.clear()
    this.latestState = null
    if (this.ctx) {
      void this.ctx.close().catch(swallow('ambientEngine.closeAudioContext'))
      this.ctx = null
      this.masterGain = null
      this.duckGain = null
    }
  }
}

export const ambientEngine = new AmbientAudioEngine()
