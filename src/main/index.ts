import { app, BrowserWindow, dialog, nativeTheme, session, shell } from 'electron'
import { mkdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IPC_EVENTS } from '../shared/ipc-channels'
import { closeDb, getDb } from './db'
import { registerAllIpc } from './ipc'
import {
  registerAudioProtocolHandler,
  registerAudioSchemePrivileges
} from './protocol/audio.protocol'
import { stopLanUploadSession } from './services/handwriting/lan-upload.service'
import { warmupDictCache } from './services/vocab/dict.service'
import { warmupWordbooksCache } from './services/vocab/wordbook.service'
import { warmupWtDatasetCache } from './services/writing-translation/dataset.service'
import {
  isMockExamGuardActive,
  setMockExamGuard,
  waitForMockFlushAck
} from './utils/window-guard'
import {
  clearRendererTitleBarSync,
  getDefaultTitleBarOverlay,
  getDefaultWindowBackgroundColor,
  hasRendererTitleBarSync
} from './utils/titlebar-overlay'
import { resolveBundledResource } from './utils/paths'

const PROD_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: cet6-audio:; connect-src 'self' cet6-audio:; object-src 'none'; base-uri 'self'"

const DEV_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: cet6-audio:; connect-src 'self' ws://localhost:* http://localhost:* cet6-audio:; object-src 'none'; base-uri 'self'"

const RENDERER_DIR = resolve(join(__dirname, '../renderer'))
const RENDERER_INDEX_PATH = resolve(join(RENDERER_DIR, 'index.html'))

let mainWindow: BrowserWindow | null = null

function resolveWindowIcon(): string | undefined {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  return resolveBundledResource(iconFile) ?? undefined
}

function normalizePathForCompare(target: string): string {
  return process.platform === 'win32' ? target.toLowerCase() : target
}

function isAllowedNavigationUrl(targetUrl: string): boolean {
  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  try {
    const parsed = new URL(targetUrl)
    if (rendererUrl) {
      return parsed.origin === new URL(rendererUrl).origin
    }
    if (parsed.protocol !== 'file:') return false
    const targetPath = resolve(fileURLToPath(parsed))
    return normalizePathForCompare(targetPath) === normalizePathForCompare(RENDERER_INDEX_PATH)
  } catch {
    return false
  }
}

function isAppRendererRequest(requestUrl: string): boolean {
  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  try {
    const parsed = new URL(requestUrl)
    if (!app.isPackaged && rendererUrl) {
      return parsed.origin === new URL(rendererUrl).origin
    }
    if (parsed.protocol !== 'file:') return false
    const targetPath = normalizePathForCompare(resolve(fileURLToPath(parsed)))
    const dir = normalizePathForCompare(RENDERER_DIR)
    return targetPath === dir || targetPath.startsWith(dir + sep)
  } catch {
    return false
  }
}

function installDynamicCspHeader(): void {
  const cspPolicy = app.isPackaged ? PROD_CSP : DEV_CSP
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!isAppRendererRequest(details.url)) {
      callback({ responseHeaders: details.responseHeaders })
      return
    }
    const responseHeaders: Record<string, string[]> = {}
    for (const [key, value] of Object.entries(details.responseHeaders ?? {})) {
      if (key.toLowerCase() !== 'content-security-policy') {
        responseHeaders[key] = value
      }
    }
    responseHeaders['Content-Security-Policy'] = [cspPolicy]
    callback({ responseHeaders })
  })
}

function installMediaPermissionGuard(): void {
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    return (
      permission === 'media' &&
      (!details.mediaType || details.mediaType === 'audio') &&
      isAppRendererRequest(requestingOrigin)
    )
  })

  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (permission !== 'media') {
      callback(false)
      return
    }
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes : undefined
    const isAudioOnly =
      !mediaTypes ||
      mediaTypes.length === 0 ||
      (mediaTypes.includes('audio') && !mediaTypes.includes('video'))
    const requestUrl = details.requestingUrl || wc.getURL()
    callback(isAudioOnly && isAppRendererRequest(requestUrl))
  })
}

function createWindow(): void {
  const isDark = nativeTheme.shouldUseDarkColors
  const icon = resolveWindowIcon()
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: getDefaultWindowBackgroundColor(isDark),
    ...(process.platform === 'darwin'
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 14, y: 16 }
        }
      : process.platform === 'linux'
        ? {
            titleBarStyle: 'default' as const
          }
        : {
            titleBarStyle: 'hidden' as const,
            titleBarOverlay: getDefaultTitleBarOverlay(isDark)
          }),
    title: '声墨四六级',
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow = win

  const onThemeUpdated = (): void => {
    if (win.isDestroyed() || hasRendererTitleBarSync(win)) return
    const dark = nativeTheme.shouldUseDarkColors
    win.setBackgroundColor(getDefaultWindowBackgroundColor(dark))
    if (process.platform === 'win32') {
      win.setTitleBarOverlay(getDefaultTitleBarOverlay(dark))
    }
  }

  nativeTheme.on('updated', onThemeUpdated)
  let allowCloseOnce = false
  let closingWithFlush = false
  let confirmDialogOpen = false
  win.on('close', (event) => {
    if (allowCloseOnce || !isMockExamGuardActive()) return
    event.preventDefault()
    if (closingWithFlush || confirmDialogOpen) return

    confirmDialogOpen = true
    void dialog
      .showMessageBox(win, {
        type: 'question',
        buttons: ['保存进度并退出', '继续模考'],
        defaultId: 1,
        cancelId: 1,
        title: '全真模考进行中',
        message: '全真模考正在进行中，确定要关闭应用吗？',
        detail: '选择「保存进度并退出」将自动落盘当前作答与计时断点，下次可从模考大厅恢复。'
      })
      .then(async ({ response }) => {
        if (response !== 0) return
        closingWithFlush = true
        try {
          if (!win.isDestroyed()) {
            const ackPromise = waitForMockFlushAck(1500)
            win.webContents.send(IPC_EVENTS.MOCK_FLUSH_BEFORE_CLOSE)
            await ackPromise
          }
        } finally {
          allowCloseOnce = true
          setMockExamGuard(false)
          if (!win.isDestroyed()) win.close()
        }
      })
      .catch(() => {
        closingWithFlush = false
      })
      .finally(() => {
        confirmDialogOpen = false
      })
  })

  win.on('closed', () => {
    nativeTheme.removeListener('updated', onThemeUpdated)
    setMockExamGuard(false)
    if (mainWindow === win) mainWindow = null
  })

  win.webContents.on('render-process-gone', () => {
    setMockExamGuard(false)
    clearRendererTitleBarSync(win)
  })

  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      setMockExamGuard(false)
      clearRendererTitleBarSync(win)
    }
  })

  win.once('ready-to-show', () => {
    win.show()
    setTimeout(() => {
      void Promise.allSettled([
        warmupDictCache(),
        warmupWordbooksCache(),
        warmupWtDatasetCache()
      ])
    }, 150)
  })

  const guardNavigation = (event: Electron.Event & { url?: string }, fallbackUrl?: string): void => {
    const targetUrl = event.url ?? fallbackUrl ?? ''
    if (isAllowedNavigationUrl(targetUrl)) return
    event.preventDefault()
    try {
      const parsed = new URL(targetUrl)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(targetUrl)
      }
    } catch {
      // 非法 URL 一律拒绝外部打开
    }
  }

  win.webContents.on('will-navigate', (event, url) => guardNavigation(event, url))
  win.webContents.on('will-redirect', (event, url) => guardNavigation(event, url))
  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(url)
      }
    } catch {
      // 非法 URL 一律拒绝外部打开
    }
    return { action: 'deny' }
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (rendererUrl) {
    void win.loadURL(rendererUrl)
  } else {
    void win.loadFile(RENDERER_INDEX_PATH)
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  // 必须在 app ready 之前登记：Chromium 只在启动早期接受 scheme 权限声明
  registerAudioSchemePrivileges()

  app.on('second-instance', () => {
    const existing =
      mainWindow && !mainWindow.isDestroyed()
        ? mainWindow
        : BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
    if (!existing) return
    if (existing.isMinimized()) existing.restore()
    if (!existing.isVisible()) existing.show()
    existing.focus()
  })

  app
    .whenReady()
    .then(() => {
      installDynamicCspHeader()
      installMediaPermissionGuard()

      // 先建连接跑迁移，再注册 IPC / 建窗口：渲染进程一挂载就会调 paper:list
      try {
        getDb()
      } catch (error) {
        console.error('[main] 数据库初始化失败，应用以降级模式启动：', error)
      }

      // 先建好用户素材目录：任何一次 getAssetRoots() 之前它都已存在，
      // 这样根集合在进程内保持不变，getAssetRoots 才能安全缓存。
      try {
        mkdirSync(join(app.getPath('userData'), 'assets'), { recursive: true })
      } catch (error) {
        console.error('[main] 创建用户素材目录失败：', error)
      }

      registerAllIpc()
      registerAudioProtocolHandler()
      createWindow()

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
      })
    })
    .catch((err) => {
      console.error('[main] startup error:', err)
    })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('will-quit', () => {
    stopLanUploadSession()
    closeDb()
  })
}
