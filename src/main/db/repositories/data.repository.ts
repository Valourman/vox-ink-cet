import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import Database from 'better-sqlite3'
import { closeDb, getDb } from '../index'
import { listKnownMigrationFiles, MIGRATIONS_TABLE } from '../migrator'
import { ipcFail } from '../../utils/errors'

const PRE_RESTORE_BACKUP_KEEP = 5
const SENSITIVE_SETTING_KEYS = ['ai.apiKey', 'ai.visionApiKey'] as const

export interface VocabExportRow {
  word: string
  phonetic: string | null
  definition: string
  sourceContext: string | null
  srsReps: number
  srsIntervalDays: number
  srsDueAt: string | null
}

function getMainDbFilePath(): string {
  const name = getDb().name
  if (!name || name === ':memory:') {
    ipcFail('DB', '当前数据库为内存模式，不支持文件级备份或恢复')
  }
  return name
}

function normalizePathForCompare(filePath: string): string {
  let normalized: string
  if (existsSync(filePath)) {
    try {
      normalized = realpathSync(filePath)
    } catch {
      normalized = resolve(filePath)
    }
  } else {
    const abs = resolve(filePath)
    const parent = dirname(abs)
    if (existsSync(parent)) {
      try {
        normalized = join(realpathSync(parent), basename(abs))
      } catch {
        normalized = abs
      }
    } else {
      normalized = abs
    }
  }
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function isSameFilePath(a: string, b: string): boolean {
  return normalizePathForCompare(a) === normalizePathForCompare(b)
}

function prunePreRestoreBackups(backupDir: string, keepPath: string): void {
  try {
    const keepNorm = normalizePathForCompare(keepPath)
    const items = readdirSync(backupDir)
      .filter((name) => name.startsWith('pre-restore-') && name.endsWith('.db'))
      .map((name) => {
        const full = join(backupDir, name)
        return { full, mtime: statSync(full).mtimeMs }
      })
      .sort((a, b) => a.mtime - b.mtime)

    const excessCount = Math.max(0, items.length - PRE_RESTORE_BACKUP_KEEP)
    for (const item of items.slice(0, excessCount)) {
      if (normalizePathForCompare(item.full) === keepNorm) continue
      try {
        unlinkSync(item.full)
      } catch {
        // 旧快照清理失败不阻断恢复
      }
    }
  } catch {
    // 扫描备份目录失败不阻断恢复
  }
}

let dbFileOpInFlight = false

async function runExclusiveDbFileOp<T>(fn: () => Promise<T>): Promise<T> {
  if (dbFileOpInFlight) {
    ipcFail('CONFLICT', '已有数据库备份或恢复任务正在进行，请稍候重试')
  }
  dbFileOpInFlight = true
  try {
    return await fn()
  } finally {
    dbFileOpInFlight = false
  }
}

export const dataRepo = {
  async backupToFile(targetPath: string): Promise<number> {
    return runExclusiveDbFileOp(async () => {
      const db = getDb()
      const mainDbPath = getMainDbFilePath()
      if (isSameFilePath(targetPath, mainDbPath)) {
        ipcFail('VALIDATION', '备份保存路径不能覆盖当前正在使用的数据库文件')
      }

      mkdirSync(dirname(targetPath), { recursive: true })
      try {
        db.pragma('wal_checkpoint(TRUNCATE)')
      } catch {
        // 忽略只读或非 WAL 模式
      }
      await db.backup(targetPath)

      // 剥离导出副本中的敏感 API Key，并切回 DELETE 日志模式保证导出为独立单文件
      let backupConn: Database.Database | null = null
      try {
        backupConn = new Database(targetPath)
        const placeholders = SENSITIVE_SETTING_KEYS.map(() => '?').join(', ')
        backupConn
          .prepare(`DELETE FROM settings WHERE key IN (${placeholders})`)
          .run(...SENSITIVE_SETTING_KEYS)
        try {
          backupConn.pragma('wal_checkpoint(TRUNCATE)')
        } catch {
          // ignore
        }
        backupConn.pragma('journal_mode = DELETE')
      } finally {
        try {
          backupConn?.close()
        } catch {
          // ignore
        }
      }

      return statSync(targetPath).size
    })
  },

  async restoreFromFile(sourcePath: string): Promise<void> {
    return runExclusiveDbFileOp(async () => {
    if (!existsSync(sourcePath)) {
      ipcFail('NOT_FOUND', `备份文件不存在：${sourcePath}`)
    }
    let sourceStat: ReturnType<typeof statSync>
    try {
      sourceStat = statSync(sourcePath)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      ipcFail('VALIDATION', `无法读取备份文件信息：${reason}`)
    }
    if (!sourceStat.isFile()) {
      ipcFail('VALIDATION', `所选路径不是有效的数据库文件：${sourcePath}`)
    }

    const targetPath = getMainDbFilePath()
    if (isSameFilePath(sourcePath, targetPath)) {
      ipcFail('VALIDATION', '不能选择当前正在使用的数据库作为恢复源文件')
    }

    // 1. 在临时只读连接上严格校验完整性、核心表结构与迁移版本兼容性
    let probe: Database.Database | null = null
    try {
      probe = new Database(sourcePath, { readonly: true, fileMustExist: true })
      const integrity = probe.pragma('integrity_check', { simple: true }) as unknown
      if (integrity !== 'ok') {
        ipcFail('VALIDATION', `备份文件校验未通过（integrity_check: ${String(integrity)}）`)
      }
      const tables = probe
        .prepare<[], { name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`)
        .all()
        .map((r) => r.name)
      const tableSet = new Set(tables)
      if (
        !tableSet.has('papers') ||
        !tableSet.has('questions') ||
        !tableSet.has('settings') ||
        !tableSet.has(MIGRATIONS_TABLE)
      ) {
        ipcFail('VALIDATION', '所选文件不是有效的声墨四六级数据库备份（缺少核心数据表）')
      }

      const knownMigrations = listKnownMigrationFiles()
      if (knownMigrations.length > 0) {
        const knownSet = new Set(knownMigrations)
        const appliedRows = probe
          .prepare<[], { name: string }>(`SELECT name FROM ${MIGRATIONS_TABLE}`)
          .all()
        if (appliedRows.some((r) => !knownSet.has(r.name))) {
          ipcFail('VALIDATION', '备份来自更新版本的应用，请先升级声墨四六级后再恢复')
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('[')) throw error
      const reason = error instanceof Error ? error.message : String(error)
      ipcFail('VALIDATION', `无法读取或校验备份文件：${reason}`)
    } finally {
      try {
        probe?.close()
      } catch {
        // ignore
      }
    }

    // 2. 通过 SQLite 在线热备生成恢复前快照到 backups/，并滚动保留最近 5 份
    let preRestorePath: string | null = null
    if (existsSync(targetPath)) {
      const backupDir = join(dirname(targetPath), 'backups')
      mkdirSync(backupDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      preRestorePath = join(backupDir, `pre-restore-${stamp}.db`)
      await getDb().backup(preRestorePath)
      prunePreRestoreBackups(backupDir, preRestorePath)
    }

    // 3. 关闭主连接并严格清理 WAL/SHM 旁路文件（清理失败绝不静默吞错）
    closeDb()

    for (const suffix of ['-wal', '-shm']) {
      const sideFile = `${targetPath}${suffix}`
      if (existsSync(sideFile)) {
        try {
          unlinkSync(sideFile)
        } catch {
          ipcFail('DB', '无法清理数据库临时文件，请关闭其他占用程序后重试')
        }
      }
    }

    // 4. 先拷贝至同目录暂存文件再原子替换；若失败则清理暂存并从恢复前快照回滚
    const stagingPath = `${targetPath}.restoring`
    try {
      copyFileSync(sourcePath, stagingPath)
      renameSync(stagingPath, targetPath)
    } catch (error) {
      try {
        if (existsSync(stagingPath)) unlinkSync(stagingPath)
      } catch {
        // ignore staging cleanup failure
      }
      if (preRestorePath && existsSync(preRestorePath)) {
        try {
          copyFileSync(preRestorePath, targetPath)
        } catch (rollbackErr) {
          console.error('[db] 恢复失败后尝试回滚旧库失败：', rollbackErr)
        }
      }
      const reason = error instanceof Error ? error.message : String(error)
      ipcFail('DB', `替换数据库文件失败：${reason}`)
    }
    })
  },

  closeForRelaunch(): void {
    closeDb()
  },

  listAllVocabForExport(): VocabExportRow[] {
    const db = getDb()
    const rows = db
      .prepare<
        [],
        {
          word: string
          phonetic: string | null
          definition: string
          source_context: string | null
          srs_reps: number
          srs_interval_days: number
          srs_due_at: string | null
        }
      >(
        `SELECT word, phonetic, definition, source_context, srs_reps, srs_interval_days, srs_due_at
           FROM vocab
          ORDER BY id ASC`
      )
      .all()
    return rows.map((r) => ({
      word: r.word,
      phonetic: r.phonetic,
      definition: r.definition,
      sourceContext: r.source_context,
      srsReps: r.srs_reps,
      srsIntervalDays: r.srs_interval_days,
      srsDueAt: r.srs_due_at
    }))
  }
}
