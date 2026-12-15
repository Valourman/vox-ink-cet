import { app } from 'electron'
import electronUpdater from 'electron-updater'
import type { UpdatePhase, UpdateStatus } from '../../../shared/types/domain'
import { setMockExamGuard } from '../../utils/window-guard'

/**
 * 差量自动更新（electron-updater + .blockmap）。
 *
 * 音频素材不变时，代码升级只需下载几 MB 差分块，而不是 700 MB 全量安装包。
 * 未发布到 GitHub Releases、或运行在开发态（未打包）时，这里会安全降级：
 * `checkForUpdates` 返回「不可用」而不是把窗口搞崩。
 */

const { autoUpdater } = electronUpdater

let initialized = false
let installHandlersBound = false
let statusListener: ((status: UpdateStatus) => void) | null = null
let currentPhase: UpdatePhase = 'idle'
let latestAvailableVersion: string | undefined
let checkingPromise: Promise<UpdateStatus> | null = null
let downloadingPromise: Promise<UpdateStatus> | null = null

export interface UpdateServiceOptions {
  /** 更新进度推给渲染层（下载百分比） */
  onStatus?: (status: UpdateStatus) => void
}

interface ParsedSemver {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

const SEMVER_RE =
  /^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

function parseSemver(version: string): ParsedSemver | null {
  const match = SEMVER_RE.exec(version.trim())
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : []
  }
}

/**
 * 严格 SemVer 2.0.0 版本号比较：
 * - 返回 `> 0` 表示 `a > b`；`0` 表示相等；`< 0` 表示 `a < b`；
 * - 任一版本不符合 SemVer 规范时返回 `NaN`。
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return Number.NaN

  if (pa.major !== pb.major) return pa.major - pb.major
  if (pa.minor !== pb.minor) return pa.minor - pb.minor
  if (pa.patch !== pb.patch) return pa.patch - pb.patch

  const aPre = pa.prerelease
  const bPre = pb.prerelease
  if (aPre.length === 0 && bPre.length === 0) return 0
  // 正式版本优先于同主版本号的预发布版本
  if (aPre.length === 0) return 1
  if (bPre.length === 0) return -1

  const len = Math.max(aPre.length, bPre.length)
  for (let i = 0; i < len; i++) {
    const idA = aPre[i]
    const idB = bPre[i]
    if (idA === undefined) return -1
    if (idB === undefined) return 1
    if (idA === idB) continue

    const aNum = /^\d+$/.test(idA)
    const bNum = /^\d+$/.test(idB)
    if (aNum && bNum) return Number(idA) - Number(idB)
    // SemVer 2.0 规定：纯数字标识符优先级低于非数字标识符
    if (aNum) return -1
    if (bNum) return 1
    return idA < idB ? -1 : 1
  }
  return 0
}

function currentStatus(partial: Partial<UpdateStatus>): UpdateStatus {
  return {
    phase: currentPhase,
    currentVersion: app.getVersion(),
    ...partial
  }
}

function setPhaseStatus(partial: Partial<UpdateStatus> & { phase: UpdatePhase }): UpdateStatus {
  currentPhase = partial.phase
  return currentStatus(partial)
}

function emitStatus(partial: Partial<UpdateStatus> & { phase: UpdatePhase }): UpdateStatus {
  const status = setPhaseStatus(partial)
  statusListener?.(status)
  return status
}

function bindEvents(): void {
  if (installHandlersBound) return

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('checking-for-update', () => {
    emitStatus({ phase: 'checking', message: '正在检查更新…' })
  })
  autoUpdater.on('update-available', (info) => {
    const cmp = compareSemver(info.version, app.getVersion())
    if (Number.isNaN(cmp) || cmp <= 0) {
      latestAvailableVersion = undefined
      emitStatus({ phase: 'up-to-date', message: '当前已是最新版本' })
      return
    }
    latestAvailableVersion = info.version
    emitStatus({
      phase: 'available',
      availableVersion: info.version,
      message: `发现新版本 ${info.version}`
    })
  })
  autoUpdater.on('update-not-available', () => {
    latestAvailableVersion = undefined
    emitStatus({ phase: 'up-to-date', message: '当前已是最新版本' })
  })
  autoUpdater.on('download-progress', (progress) => {
    emitStatus({
      phase: 'downloading',
      availableVersion: latestAvailableVersion,
      percent: Math.round(progress.percent * 10) / 10,
      transferred: progress.transferred,
      total: progress.total,
      message: `正在下载差量更新 ${progress.percent.toFixed(0)}%`
    })
  })
  autoUpdater.on('update-downloaded', (info) => {
    latestAvailableVersion = info.version
    emitStatus({
      phase: 'downloaded',
      availableVersion: info.version,
      message: `新版本 ${info.version} 已下载完成，重启即可安装`
    })
  })
  autoUpdater.on('error', (error) => {
    emitStatus({
      phase: 'error',
      message: `更新检查失败：${error instanceof Error ? error.message : String(error)}`
    })
  })

  // 仅在事件绑定全部成功后才标记已绑定
  installHandlersBound = true
}

export function initUpdateService(options: UpdateServiceOptions = {}): void {
  if (options.onStatus) {
    statusListener = options.onStatus
  }
  if (initialized) return
  try {
    bindEvents()
    initialized = true
  } catch (error) {
    console.warn('[updater] 初始化失败，自动更新不可用：', error)
  }
}

/** 自动检查更新（打包态 + 已配置 publish 时才有意义） */
export async function checkForUpdates(): Promise<UpdateStatus> {
  if (!app.isPackaged) {
    return setPhaseStatus({
      phase: 'unsupported',
      message: '开发态不检查更新（仅安装包内生效）'
    })
  }
  if (downloadingPromise || currentPhase === 'downloading') {
    return currentStatus({
      phase: 'downloading',
      availableVersion: latestAvailableVersion,
      message: '正在下载更新，请等待当前下载完成'
    })
  }
  if (currentPhase === 'downloaded') {
    return currentStatus({
      phase: 'downloaded',
      availableVersion: latestAvailableVersion,
      message: latestAvailableVersion
        ? `新版本 ${latestAvailableVersion} 已下载完成，重启即可安装`
        : '更新已下载完成，重启即可安装'
    })
  }
  if (checkingPromise) return checkingPromise

  checkingPromise = (async () => {
    try {
      initUpdateService()
      if (!initialized) {
        return setPhaseStatus({
          phase: 'error',
          message: '自动更新服务初始化失败，请稍后重试'
        })
      }
      currentPhase = 'checking'
      const result = await autoUpdater.checkForUpdates()
      if (!result?.updateInfo) {
        latestAvailableVersion = undefined
        return setPhaseStatus({ phase: 'up-to-date', message: '当前已是最新版本' })
      }
      const latest = result.updateInfo.version
      const current = app.getVersion()
      const cmp = compareSemver(latest, current)
      const strictlyNewer = !Number.isNaN(cmp) && cmp > 0
      const hasNew =
        typeof result.isUpdateAvailable === 'boolean'
          ? result.isUpdateAvailable && (Number.isNaN(cmp) || cmp > 0)
          : strictlyNewer
      if (hasNew) {
        latestAvailableVersion = latest
        return setPhaseStatus({
          phase: 'available',
          availableVersion: latest,
          message: `发现新版本 ${latest}`
        })
      }
      latestAvailableVersion = undefined
      return setPhaseStatus({
        phase: 'up-to-date',
        message: '当前已是最新版本'
      })
    } catch (error) {
      return setPhaseStatus({
        phase: 'error',
        message: `更新检查失败：${error instanceof Error ? error.message : String(error)}`
      })
    } finally {
      checkingPromise = null
    }
  })()

  return checkingPromise
}

/** 下载差量更新（下载完成后由 quitAndInstall 安装） */
export async function downloadUpdate(): Promise<UpdateStatus> {
  if (!app.isPackaged) {
    return setPhaseStatus({ phase: 'unsupported', message: '开发态不支持下载更新' })
  }
  if (downloadingPromise) return downloadingPromise
  if (currentPhase === 'downloaded') {
    return currentStatus({
      phase: 'downloaded',
      availableVersion: latestAvailableVersion,
      message: latestAvailableVersion
        ? `新版本 ${latestAvailableVersion} 已下载完成，重启即可安装`
        : '更新已下载完成'
    })
  }
  if (currentPhase !== 'available') {
    return currentStatus({
      phase: currentPhase,
      availableVersion: latestAvailableVersion,
      message: '请先检查更新并确认存在可用新版本后再下载'
    })
  }

  downloadingPromise = (async () => {
    try {
      initUpdateService()
      if (!initialized) {
        return setPhaseStatus({
          phase: 'error',
          message: '自动更新服务初始化失败，无法下载更新'
        })
      }
      currentPhase = 'downloading'
      await autoUpdater.downloadUpdate()
      return setPhaseStatus({
        phase: 'downloaded',
        availableVersion: latestAvailableVersion,
        message: latestAvailableVersion
          ? `新版本 ${latestAvailableVersion} 已下载完成，重启即可安装`
          : '更新已下载完成'
      })
    } catch (error) {
      return setPhaseStatus({
        phase: 'error',
        message: `下载更新失败：${error instanceof Error ? error.message : String(error)}`
      })
    } finally {
      downloadingPromise = null
    }
  })()

  return downloadingPromise
}

/** 退出并安装已下载的更新 */
export function installUpdate(): void {
  if (!app.isPackaged) return
  if (currentPhase !== 'downloaded') {
    console.warn(`[updater] 当前状态为 ${currentPhase}，尚未完成更新下载，忽略安装请求`)
    return
  }
  // 退出安装前主动解除模考关窗守卫，防止窗口被拦截卡死；
  // quitAndInstall 触发 will-quit 时会由主进程统一关闭数据库连接与 LAN 服务。
  setMockExamGuard(false)
  setImmediate(() => autoUpdater.quitAndInstall(false, true))
}
