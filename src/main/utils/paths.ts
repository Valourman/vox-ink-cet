import { appendFileSync, existsSync, realpathSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'

/**
 * 打包冒烟日志（`CET6_SMOKE=1` 才输出，未设该变量时完全不产生副作用）。
 *
 * 记录每次解析的最终命中路径：既证明素材确实来自预期根目录（app.asar / userData），
 * 也能看出同一进程内「放文件 / 删文件」后解析结果是否跟着变（无缓存）。
 * 同时写 stdout 与 `CET6_SMOKE_LOG` 指定的文件：Windows 打包态的 GUI 进程
 * 不保证有可用的 stdout，文件是兜底证据。
 */
function smokeLog(line: string): void {
  if (process.env.CET6_SMOKE !== '1') return
  const text = `[smoke] ${line}\n`
  try {
    process.stdout.write(text)
  } catch {
    // stdout 不可用（无控制台）时忽略，文件仍会写
  }
  const logFile = process.env.CET6_SMOKE_LOG?.trim()
  if (!logFile) return
  try {
    appendFileSync(logFile, text)
  } catch {
    // 日志写失败不影响解析
  }
}

/**
 * 素材根目录解析 —— 只允许主进程使用（会访问 electron）。
 *
 * 目录结构分级别存放：`assets/raw/cet4/**`、`assets/raw/cet6/**`，
 * 数据库 `audio_assets.file_path` 只存级别内的相对路径（如 `2026-06/set1.m4a`），
 * 因此解析时必须带上试卷级别，否则 CET-4/CET-6 同月同套会互相串音。
 */
export interface ElectronAppLike {
  isPackaged: boolean
  getAppPath(): string
  getPath(name: 'userData' | 'exe'): string
}

function loadElectronApp(): ElectronAppLike | null {
  try {
    const mod = require('electron') as { app?: unknown } | undefined
    const app = mod?.app as ElectronAppLike | undefined
    return app ?? null
  } catch {
    return null
  }
}

/** 'CET4' / 'cet4' / 'CET-4' → 'cet4'；无法识别返回 null */
export function toLevelDir(level?: string | null): string | null {
  const value = (level ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (value === 'CET4' || value === 'CET6') return value.toLowerCase()
  return null
}

/**
 * 根目录缓存：level（无级别记作空串）→ 候选根列表。
 *
 * 只缓存根目录列表本身：`existsSync` 结果与 `resolveAssetFile` 的返回值都不进缓存，
 * 磁盘变动（用户丢文件进来、改了 assets/raw 下的文件名）仍能被下一次解析看到。
 * 缓存成立的前提是「根集合在进程内不变」——主进程启动时就建好 userData/assets，
 * 打开素材目录后主动 invalidate。
 */
const assetRootsCache = new Map<string, string[]>()
let ambientRootsCache: string[] | null = null
let allowedRealRootsCache: { allowed: string[]; real: string[] } | null = null

/** 上次因未命中而重扫的时间戳，用于 1s 节流 */
let lastRescanAt = 0
const RESCAN_INTERVAL_MS = 1000

/** 冒烟日志里每个级别的根目录只打一次，避免刷屏 */
const rootsLoggedFor = new Set<string>()

/** 清空根目录缓存；下一个请求会按当前 cwd / userData / env 重算 */
export function invalidateAssetRoots(): void {
  assetRootsCache.clear()
  ambientRootsCache = null
  allowedRealRootsCache = null
}

/** 清空白噪音根目录缓存 */
export function invalidateAmbientRoots(): void {
  ambientRootsCache = null
  allowedRealRootsCache = null
}

function computeAssetRoots(lv: string | null, app: ElectronAppLike | null): string[] {
  const roots: string[] = []
  const push = (p: string): void => {
    if (!roots.includes(p)) roots.push(p)
  }

  if (app) {
    const userAssets = join(app.getPath('userData'), 'assets')
    if (lv) push(join(userAssets, lv))
    push(userAssets)
    if (typeof process !== 'undefined' && process.resourcesPath) {
      push(join(process.resourcesPath, 'assets'))
    }
    try {
      const exeDir = dirname(app.getPath('exe'))
      push(join(exeDir, 'resources', 'assets'))
      push(join(exeDir, 'assets'))
    } catch {
      // ignore
    }
    const appPath = app.getAppPath()
    if (lv) push(join(appPath, 'assets', 'raw', lv))
    else push(join(appPath, 'assets', 'raw', 'cet6'))
  }

  // 开发态回退：源码树里的 assets/raw，以及可选的 CET6_DEV_ASSETS。
  // 打包态一律不进这个分支——否则安装包会命中开发机目录，冒烟测试假绿灯。
  if (!app || !app.isPackaged) {
    const cwd = process.cwd()
    const fallbackLevel = lv ?? 'cet6'
    push(join(cwd, 'assets', 'raw', fallbackLevel))
    push(resolve(cwd, '../../..', 'assets', 'raw', fallbackLevel))

    const devAssets = process.env.CET6_DEV_ASSETS?.trim()
    if (devAssets) push(resolve(devAssets))
  }

  return roots
}

/**
 * 候选素材根目录（按优先级，未过滤存在性）。
 *
 * 级别是硬边界：指定级别时**只**给出该级别的目录，绝不把另一级别的根目录
 * 混进候选（否则同名相对路径会跨级别串音）；只有级别未知时才退回 cet6 兜底。
 *
 * 1. `<userData>/assets/<level>` 然后 `<userData>/assets`（用户自定义，可覆盖内置素材）
 * 2. `process.resourcesPath/assets`（旧版散装 extraResources）
 * 3. `<exeDir>/resources/assets`、`<exeDir>/assets`
 * 4. `<appPath>/assets/raw/<level>`（app.asar 内随包素材）
 * 5. 仅开发态：cwd 及其上溯三级的 `assets/raw/<level>`，最后是 `CET6_DEV_ASSETS`
 *
 * 传了 `app` 视为测试/诊断注入，绕过缓存；生产调用一律走缓存。
 */
export function getAssetRoots(level?: string | null, app?: ElectronAppLike | null): string[] {
  const lv = toLevelDir(level)

  if (app !== undefined) return computeAssetRoots(lv, app)

  const cacheKey = lv ?? ''
  const cached = assetRootsCache.get(cacheKey)
  if (cached) return [...cached]

  const roots = computeAssetRoots(lv, loadElectronApp())
  assetRootsCache.set(cacheKey, [...roots])
  return roots
}

/** 用户可写的素材目录（自定义导入/挂载），任何打包形态下都可写 */
export function getUserAssetsRoot(): string {
  const app = loadElectronApp()
  return app
    ? join(app.getPath('userData'), 'assets')
    : join(process.cwd(), 'assets', 'raw', 'cet6')
}

/** 校验相对路径：禁止空字节 `\0`、盘符前缀与 `..` 路径穿越段 */
function sanitizeRelativePath(input: string): string | null {
  if (!input || input.includes('\0')) return null
  const rel = input.replace(/^[\\/]+/, '')
  if (!rel) return null
  if (/^[a-zA-Z]:/.test(rel)) return null
  if (rel.split(/[\\/]+/).some((segment) => segment === '..')) return null
  return rel
}

/**
 * 把 `audio_assets.file_path` 这类相对路径解析成真实可读的绝对路径。
 *
 * 只允许级别目录内的相对路径：剥离前导斜杠后若含 `\0`、盘符或 `..` 段一律拒绝，
 * 避免 `../` 逃逸出素材根目录。返回第一个真实存在的文件；
 * asar 内的路径能被 existsSync 命中，因为 Electron 给 fs 打了补丁。
 *
 * 未命中时按 1s 节流重扫一次根目录（用户可能在应用运行期间新建了目录/挂了盘），
 * 1s 内的连续 miss 直接返回 null，避免播放失败时把磁盘打满。
 */
export function resolveAssetFile(
  relativePath: string,
  level?: string | null,
  roots?: string[]
): string | null {
  const rel = sanitizeRelativePath(relativePath)
  if (!rel) return null

  const scan = (candidates: string[]): string | null => {
    for (const root of candidates) {
      const candidate = join(root, rel)
      if (existsSync(candidate)) return candidate
    }
    // 编码格式迁移兜底：库里的 file_path 仍带着原始扩展名（如 .m4a/.mp3），
    // 而磁盘上的素材已统一转码为 .opus。同一相对路径换个扩展名再探一次，
    // 避免「转码后老库老索引全部失效」而要做一次数据迁移。
    const ext = extname(rel)
    if (ext && ext.toLowerCase() !== '.opus') {
      const stem = rel.slice(0, rel.length - ext.length)
      for (const root of candidates) {
        const candidate = join(root, `${stem}.opus`)
        if (existsSync(candidate)) return candidate
      }
    }
    return null
  }

  const explicitRoots = roots !== undefined
  const candidates = roots ?? getAssetRoots(level)
  const lv = toLevelDir(level) ?? '-'

  if (!rootsLoggedFor.has(lv)) {
    rootsLoggedFor.add(lv)
    smokeLog(`roots level=${lv} ${candidates.join(' | ')}`)
  }

  const hit = scan(candidates)
  if (hit) {
    smokeLog(`resolved=${hit} level=${lv} rel=${rel}`)
    return hit
  }
  // 显式传入 roots 时结果与缓存无关，重扫没有意义
  if (explicitRoots) {
    smokeLog(`resolved=null level=${lv} rel=${rel}`)
    return null
  }

  const now = Date.now()
  if (now - lastRescanAt < RESCAN_INTERVAL_MS) {
    smokeLog(`resolved=null level=${lv} rel=${rel} throttled`)
    return null
  }
  lastRescanAt = now
  invalidateAssetRoots()
  console.info('[assets] rescan reason=miss')
  const retried = scan(getAssetRoots(level))
  smokeLog(`resolved=${retried ?? 'null'} level=${lv} rel=${rel} afterRescan`)
  return retried
}

/** 用户可写的白噪音扩展目录，打包态与开发态均可写 */
export function getUserAmbientDir(app?: ElectronAppLike | null): string {
  const resolvedApp = app !== undefined ? app : loadElectronApp()
  return resolvedApp
    ? join(resolvedApp.getPath('userData'), 'assets', 'ambient')
    : join(process.cwd(), 'assets', 'ambient')
}

function computeAmbientRoots(app: ElectronAppLike | null): string[] {
  const roots: string[] = []
  const push = (p: string): void => {
    if (!roots.includes(p)) roots.push(p)
  }

  if (app) {
    push(join(app.getPath('userData'), 'assets', 'ambient'))
    if (typeof process !== 'undefined' && process.resourcesPath) {
      push(join(process.resourcesPath, 'assets', 'ambient'))
    }
    try {
      const exeDir = dirname(app.getPath('exe'))
      push(join(exeDir, 'resources', 'assets', 'ambient'))
      push(join(exeDir, 'assets', 'ambient'))
    } catch {
      // ignore
    }
    push(join(app.getAppPath(), 'assets', 'ambient'))
  }

  // 开发态回退：仅非打包态探测源码目录，打包态绝不回退到开发机工作区
  if (!app || !app.isPackaged) {
    const cwd = process.cwd()
    push(join(cwd, 'assets', 'ambient'))
    push(resolve(cwd, '../../..', 'assets', 'ambient'))
  }

  return roots
}

/** 白噪音音频候选根目录（用户扩展目录优先，内置目录随包兜底） */
export function getAmbientRoots(app?: ElectronAppLike | null): string[] {
  if (app !== undefined) return computeAmbientRoots(app)

  if (ambientRootsCache) return [...ambientRootsCache]
  const roots = computeAmbientRoots(loadElectronApp())
  ambientRootsCache = [...roots]
  return roots
}

/** 在线单词发音缓存目录，打包态与开发态均可写 */
export function getPronunciationCacheDir(app?: ElectronAppLike | null): string {
  const resolvedApp = app !== undefined ? app : loadElectronApp()
  return resolvedApp
    ? join(resolvedApp.getPath('userData'), 'assets', 'pronounce-cache')
    : join(process.cwd(), 'data', 'pronounce-cache')
}

/** 音频协议放行名单：两个级别的所有候选根目录 + 白噪音根目录 + 发音缓存目录 */
export function getAllowedAssetsRoots(): string[] {
  const roots = new Set<string>([
    ...getAssetRoots('CET4'),
    ...getAssetRoots('CET6'),
    ...getAmbientRoots(),
    getPronunciationCacheDir()
  ])
  return Array.from(roots).filter((p) => existsSync(p))
}

/** 音频协议放行名单（含 realpath 解析结果缓存），避免 Range 206 分片高频触发同步 FS 遍历 */
export function getAllowedAssetsRealRoots(forceRefresh = false): {
  allowed: string[]
  real: string[]
} {
  if (!forceRefresh && allowedRealRootsCache) {
    return allowedRealRootsCache
  }
  const allowed = getAllowedAssetsRoots().map((r) => resolve(r))
  const real = allowed.map((root) => {
    try {
      return realpathSync(root)
    } catch {
      // 根目录本身不可解析时退回原值，宁可少放行也不放宽比较
      return root
    }
  })
  allowedRealRootsCache = { allowed, real }
  return allowedRealRootsCache
}

/**
 * 统一解析随包分发的内置资源文件路径（`resources/<filename>`）。
 * 打包态只读 `process.resourcesPath/resources/<filename>`，避免误读开发机目录；
 * 开发态依次探测 `app.getAppPath()/resources`、`cwd/resources` 与源码上溯目录。
 */
export function resolveBundledResource(filename: string): string | null {
  const safeName = sanitizeRelativePath(filename)
  if (!safeName) return null

  const electronApp = loadElectronApp()
  const candidates: string[] = []

  if (electronApp?.isPackaged) {
    if (typeof process !== 'undefined' && process.resourcesPath) {
      candidates.push(join(process.resourcesPath, 'resources', safeName))
    }
  } else {
    try {
      if (electronApp?.getAppPath) {
        candidates.push(join(electronApp.getAppPath(), 'resources', safeName))
      }
    } catch {
      // 非 Electron 环境跳过
    }
    candidates.push(join(process.cwd(), 'resources', safeName))
    if (typeof process !== 'undefined' && process.resourcesPath) {
      candidates.push(join(process.resourcesPath, 'resources', safeName))
    }
    candidates.push(
      resolve(__dirname, '../../../resources', safeName),
      resolve(__dirname, '../../../../resources', safeName),
      resolve(__dirname, '../../resources', safeName)
    )
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

/**
 * 统一解析 SQL 迁移目录（打包态走 `process.resourcesPath/migrations`）。
 * 纯 Node 环境若找不到则会抛出明确错误。
 */
export function resolveMigrationsDir(): string {
  const electronApp = loadElectronApp()
  if (!electronApp) {
    throw new Error(
      'runMigrations: 当前环境没有 electron，无法自动探测迁移目录，请显式传入 migrationsDir'
    )
  }

  const candidates: string[] = []
  if (electronApp.isPackaged && typeof process !== 'undefined' && process.resourcesPath) {
    candidates.push(join(process.resourcesPath, 'migrations'))
  }
  try {
    candidates.push(join(electronApp.getAppPath(), 'src/main/db/migrations'))
  } catch {
    // ignore
  }
  candidates.push(join(process.cwd(), 'src/main/db/migrations'))
  candidates.push(join(__dirname, '../db/migrations'))
  candidates.push(join(__dirname, 'migrations'))

  for (const dir of candidates) {
    if (existsSync(dir)) return dir
  }

  throw new Error(`runMigrations: 未找到迁移目录，已尝试：\n${candidates.join('\n')}`)
}
