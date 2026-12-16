# CLAUDE.md

声墨四六级（Vox & Ink）—— CET-4/6 英语四六级全科真题精研桌面应用（`executableName: VoxInk`，包名保持 `cet6-listening-trainer` 以兼容本地 `%APPDATA%\cet6-listening-trainer` 用户数据路径）。
本文件写给在此仓库里改代码的 AI/人，只收录「动手前必须知道的事」。深度设计见 [`docs/`](./docs/00-README.md)。

## 技术栈与环境基线

| 层 | 选型 |
|---|---|
| 环境基线 | **Node.js >= 22.0.0**（见 `package.json` `engines.node`） |
| 运行时 | Electron 45.2.3 + electron-vite 6（main / preload / renderer 三段构建） |
| 前端 | React 19 + TypeScript 5.9 + Tailwind CSS v4 + Zustand 5（无 react-router：页面由 Tab 状态驱动） |
| 数据 | better-sqlite3 13（N-API 预编译）+ Drizzle ORM 0.45 + Zod 4.6 |
| 媒体 | wavesurfer.js 8（波形）、ECharts 6（统计） |
| 质量与测试 | ESLint 10 Flat Config（`eslint ^10.16.0`）、Vitest 5（30 个测试文件，node 环境，无 DOM） |

## 常用命令

```bash
npm run dev           # 开发（electron-vite，主/渲染热更新）
npm run test          # vitest run（30 个测试文件），提交前必跑
npm run typecheck     # tsc 检查 node + web 两份 tsconfig，提交前必跑
npm run lint          # ESLint 10 Flat Config（含 4 条分层红线守卫），提交前必跑（要求 0 errors, 0 warnings）
npm run build         # typecheck + electron-vite build（产物在 out/）
npm run dist:win      # check-assets + build + electron-builder 打 Windows 包
npm run dist:mac      # check-assets + build + electron-builder 打 macOS dmg 包
npm run rebuild:local # 校验素材 → build → 打包 win-unpacked → 更新桌面快捷方式 → 滚动清理旧产物
npm run db:generate   # 改完 schema.ts 后生成迁移 SQL
npm run format        # prettier 格式化 src 与 scripts
```

门禁是 **`npm run lint`（0 errors 且 0 warnings）+ `npm run typecheck` + `npm run test`**（CI 见 `.github/workflows/ci.yml`，含 `verify` 与 Windows / macOS / Linux 三端 `package-smoke` 矩阵；标签发布流水线见 `.github/workflows/release.yml`）。
`eslint.config.mjs` 把《分层边界》、`src/main/ipc/*.ipc.ts` 禁止直调 `ipcMain.handle`（须走 `typedValidatedHandle` / `typedValidatedHandleAsync`）及 `src/main/**/*.ts` type-aware 规则（`no-floating-promises` / `no-misused-promises`）落成机器规则，违规会直接 error。

## 分层边界（违反会打包失败或架构失控）

```
renderer ──► shared ◄── main ──► (better-sqlite3 / node:fs / electron)
```

| 禁令（ESLint 10 守卫） | 原因 |
|---|---|
| `src/shared/**` 不得 `import electron` / `node:*` | shared 被渲染进程引用，引入即构建失败 |
| `src/renderer/**` 不得 `import better-sqlite3` / `node:fs` / `@main` | 渲染进程无 Node 能力，DB 必须单进程 |
| `src/main/services/**` 不得直接写 SQL / import `better-sqlite3` | 必须经 `db/repositories/*`，否则索引与迁移策略失控 |
| `src/main/db/repositories/**` 不得 `import electron` / `utils/paths` / `shared/audio-url` | 仓储层保持纯数据职责，音频 URL 在 IPC/Service 边界统一装配（AD-002/003） |

路径别名：`@main/*` `@renderer/*` `@shared/*`，禁止跨别名（渲染进程不许用 `@main`）。
改别名需同步 4 处：`electron.vite.config.ts`、`tsconfig.node.json`、`tsconfig.web.json`、`vitest.config.mts`。

## 目录速查

```
src/main/           主进程（index.ts 含跨平台标题栏适配与 installMediaPermissionGuard 音频最小权限守卫）
  ipc/              19 个领域 *.ipc.ts + helpers.ts（100% typedValidatedHandle(Async)，ESLint 禁止裸 ipcMain.handle）+ index.ts（registerAllIpc）
  db/               schema.ts（唯一 30 表源）→ migrations/*.sql（18 份）→ seed-sync.ts → repositories/*（18 个单例 + common.ts，随 getDb() 自动感知连接重绑）
  services/         scoring / llm（openai.provider + ai.service）/ agent（prompts + OCR/各科分析）/ media（audio-resolver + ambient + pronounce + tts-providers）/ drill / reading / writing-translation / mock / handwriting（局域网上传）/ data（备份导出）/ updater（差量更新）/ srs / vocab
  protocol/         audio.protocol.ts：cet6-audio:// 自定义协议（realpathSync + 扩展名白名单 + Range 206），不用 file://
  utils/            paths.ts（资源路径统一入口）、numbers.ts（clampFinite/clampInt）、hash.ts、errors.ts（10 个错误码）、secure-storage.ts、titlebar-overlay.ts、window-guard.ts
src/preload/        index.ts（基于 IpcInvokeMap 的 typedInvoke 暴露 18 个命名空间 + 写入 data-platform），index.d.ts 自动派生 PreloadApi，无需手改
src/renderer/src/   navigation/tabs.tsx / pages（14 个页面）/ components（17 个子目录，含 onboarding/OnboardingWizardModal、transcript/ShadowingBar、library/StudyPlanDrawer、mock-exam/MockStageClock）/ stores（8 个 Zustand store，含 navigation.store.ts 判别联合状态机）/ hooks（含 useShadowingRecorder、player/*、vocab/usePersonalReviewSession、mock/useMockDraftAutosave）/ lib / styles / assets/fonts（本地 OFL .woff2）
src/shared/         ipc-channels.ts（123 通道）、ipc-contract.ts（IpcInvokeMap）、types/（domain.ts 桶导出 + 9 个子域模块 + section-drill + wrongbook）、study-plan.ts（考期倒推每日规划）、date.ts、key-sanitizer.ts、grading-meta-strip.ts、listening-difficulty.ts、reading-difficulty.ts、replay-windows.ts、option-preview-heuristics.ts、explanation-parser.ts、topics.ts、audio-url.ts、shuffle.ts、swallow.ts、text.ts
scripts/            顶层构建/导出脚本（build-dict / build-wordbooks / check-assets / export-seed-db / fetch-syllabus / fix-wordbook-examples / rebuild-local.ps1）、audio/*、ingest/*（含 lazynote-client、4 个 integrate-lazynote-* 与 import-2026-12.ts）、dev/*，不参与打包
tests/              30 个 *.test.ts（203 个用例），node 环境
docs/design/        前端视觉规范（tokens.md / components.md / motion.md）
```

## 编码约定

- **命名**：组件 `PascalCase.tsx`；其他文件 `kebab-case.ts` + 后缀（`.repository` / `.service` / `.ipc`）；目录 kebab-case；常量 SCREAMING_SNAKE；store 用 `useXxxStore`。
- **时间与日期**：时长一律 `integer` 毫秒，字段名带 `Ms`（`startMs` / `audioStartMs`），禁止秒级 float。**数据库底层时间戳仍严格存 ISO 8601 UTC 字符串；凡涉及按日汇总统计、连续打卡 `streakDays`、词书每日新词配额、备份文件名日期及前端总控台匹配，统一转换到本机本地自然日**——TS 侧走 `src/shared/date.ts`（`formatLocalDate` / `isoToLocalDate` / `addLocalDays` / `diffCalendarDays`），SQLite 统一使用 `date(col, 'localtime')`。
- **数值边界**：凡写入 SQLite `NOT NULL` 列的外部/计算数值，经 `src/main/utils/numbers.ts`（`clampFinite` / `clampInt`）拦截 `NaN` / `±Infinity`。
- **布尔**：SQLite 存 `integer` 0/1，TS 层转 `boolean`。
- **DB 列映射**：Drizzle schema 里显式写 camelCase 属性名映射 snake_case 列名，业务层不出现 snake_case。
- **IPC 通道与错误**：`domain:action`（如 `attempt:submit`）。主进程抛错经 `ipcFail` 编码成 `[CODE] message`，渲染侧用 `lib/ipc.ts` 的 `toIpcError` 解包。
- **设置键白名单**：新增可由渲染层直接写入的设置键时，必须同步加入 `src/main/ipc/settings.ipc.ts` 的 `DIRECT_WRITABLE_KEYS`；AI 密钥禁止直写 `settings:set`，必须走 `settings:set-ai-config`。
- **模考防作弊红线**：全真模考/限时锁定态下，UI 与快捷键必须严格屏蔽 `Ctrl+K` 快查词、切页切卷、二刷解析/纯通读切换、文本高亮批注工具栏、离线选项预读小灯泡及设置页备份恢复/重启/更新。

## 新增一条 IPC 的固定链路

1. `src/shared/ipc-channels.ts` 加 `IPC`（或 `IPC_EVENTS`）通道常量
2. `src/shared/types/`（如需要）定义请求/响应领域类型，并在 `src/shared/ipc-contract.ts` 的 `IpcInvokeMap` 登记通道入参与返回类型
3. `src/main/ipc/xxx.ipc.ts` 使用 `helpers.ts` 的 `typedValidatedHandle` / `typedValidatedHandleAsync` + Zod schema 实现 handler，并在 `ipc/index.ts` 的 `registerAllIpc()` 注册
4. `src/preload/index.ts` 通过 `typedInvoke` 暴露方法（`index.d.ts` 已从它自动派生 `PreloadApi`，无需手改）
5. 渲染进程用 `lib/ipc.ts` 的 `call()` 调用

## 数据库改动

1. 改 `src/main/db/schema.ts`
2. `npm run db:generate` → 生成 `src/main/db/migrations/000N_*.sql`（与可用快照一起提交；若手写迁移如 `0015`–`0017` 则遵循确定性命名排序）
3. 运行时由 `db/migrator.ts` 按 ASCII 字典序扫描 `migrations/*.sql` 执行（不读 drizzle journal，记录至 `__migrations` 元表），每个文件一个事务，执行前做 `wal_checkpoint(TRUNCATE)` 并自动备份 db 到 `backups/`（保留 5 份）
4. 已发布迁移不得手改，只能追加新迁移

## 打包

### 1. 打包清单与产物命名
- `files` 收 `out/**/*`、`package.json`、**听力音频**（`assets/raw/{cet4,cet6}/**/*.{m4a,mp3,opus}`）与**内置白噪音**（`assets/ambient/**/*.{opus,mp3,m4a}`），直接打进 `app.asar`；`extraResources` 保留 `src/main/db/migrations` → `migrations` 与 `resources/{**/*.json, seed.db, icon.ico, icon.png}` → `resources`。新增静态资源要同时改 `electron-builder.yml` 与 `utils/paths.ts`。
- **跨平台原生依赖与 ASCII 产物命名**：`electron-builder.yml` 顶层 `files` 使用 `!node_modules/better-sqlite3/prebuilds/!(${platform}*-${arch}.node)` 统一过滤非当前平台/架构的 prebuild（`asarUnpack` 仅 `**/node_modules/better-sqlite3/prebuilds/*.node`）；`executableName: VoxInk`（Windows 安装默认目录为 `VoxInk`，同时保留 `%APPDATA%\cet6-listening-trainer` 数据路径兼容）；三端产物名统一为 ASCII（Windows：`vox-ink-${version}-${arch}-setup.${ext}`；macOS / Linux：`vox-ink-${version}-${arch}.${ext}`），确保 GitHub Releases `.blockmap` 差量更新兼容。
- `npmRebuild: false` 是有意为之：better-sqlite3 13 是 N-API 包，自带各平台 `prebuilds/*.node`，打开会要求本机装 Visual Studio。

### 2. 音频与种子库规则
- `npm run dist:win` / `npm run dist:mac` 会先跑 `scripts/check-assets.mjs`：校验 `assets/raw/{cet4,cet6}` 音频完整、`assets/ambient` 含 `.opus`，并**强制校验 `resources/seed.db` 存在、合法、无非空 `-wal` 残留且文件头 journal version 非 WAL（`!== 2`）**。打包态 `seed.db` 位于只读安装目录，WAL 模式会导致 `better-sqlite3` 启动崩溃；更新 `seed.db` 后请用 `node scripts/export-seed-db.mjs` 或执行 `PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE; VACUUM;` 并删除 `-wal`/`-shm`。
- **素材按级别分目录**：`assets/raw/cet4`、`assets/raw/cet6`，DB 的 `audio_assets.file_path` 只存级别内相对路径（`2026-06/set1.m4a`）。**取音频路径必须走 `resolveAssetFile(file_path, level)`**，否则 CET-4/CET-6 同月同套会串音。
- **音频已 100% 统一降码率**：全库 86 套主力音频已转码为 Opus 24kbps 单声道（`scripts/audio/reencode-opus.ps1`，含容器时长与真实 PCM 解码时长 `OK_DECODED_MATCH` 双重校验，误差 >100ms 自动回滚）。DB 里的 `file_path` 保留原始扩展名，`resolveAssetFile()` 内置 `.opus` 扩展名兜底，老库/种子库无需数据迁移。
- **打包态只允许四类素材根**：`<userData>/assets`、`process.resourcesPath/assets`、`<exeDir>/{resources/,}assets`、`<appPath>/assets/raw/<level>`（即 app.asar 内）。开发目录（cwd 及其上溯三级）**只在非打包态**参与，且外部目录必须通过 `CET6_DEV_ASSETS` 显式开启。

### 3. 本地构建与防坑
- **验证打包前必须确认 `<userData>/assets` 不是软链**：根目录探测会跟随软链，它若指向开发机目录，打包态会读到外部素材、把「素材没打进去」测成通过。Windows 用 `fsutil reparsepoint query "<userData>\assets"`（或 PowerShell `(Get-Item "<userData>\assets").LinkType`）确认无 reparse point，有就先删掉再测。
- 打 portable/unpacked 包前需先 `npm run build` 生成 `out/`（`dist:win` / `rebuild:local` 已内置）。
- 若环境拦截 electron-builder 清空输出目录，用 `npx electron-builder --win --config.directories.output=release/<新目录>` 换目录输出。
- **每次修改后必须重建程序并更新桌面快捷方式**：直接跑 `npm run rebuild:local`（内部串 check-assets → build → `electron-builder --win --dir` → 更新桌面 `声墨四六级.lnk`；传入 `-PruneVersions -KeepVersionDirs 2` 可按语义化版本滚动保留最近 N 个正式发版目录）。

## 已知坑

- **API Key 与备份脱敏**：写入前过 `shared/key-sanitizer.ts`（循环去空白/引号/前缀与控制字符），落库走 `utils/secure-storage.ts`（safeStorage，不可用时退化 base64），明文不落盘；`dataRepo.backupToFile()` 导出备份会自动剥离 `ai.apiKey` 与 `ai.visionApiKey`。
- **写译评分元数据**：后端解析分值后、落库 `ai_feedback` 前以及前端流式展示/历史回显/复制前，统一调用 `src/shared/grading-meta-strip.ts` 剥离文末机器评分元数据块，避免内部 JSON 裸露给考生。
- **资源路径**：不要自己拼 `__dirname` 或 `process.resourcesPath`，统一走 `utils/paths.ts`。
- **性能**：`TranscriptPanel` 刻意不订阅 `currentTimeMs`，只订阅「当前句 id」，避免每秒重渲染；改播放相关组件时别破坏这个订阅粒度。
- **测试库**：repository 测试用独立临时 db 文件，不要碰 `data/` 下的真实库。

## 评审与合并规则

**风险分档**（决定几个人看、要不要贴实测）

| 档 | 范围 | 门禁 |
|---|---|---|
| T0 | 文档、注释、脚本工具、测试、格式化，不动运行时行为 | 自审 + `npm run typecheck` 绿 |
| T1 | 单点行为变更：一个页面 / service / repository，对外契约不变 | 1 名 reviewer approve + typecheck/test 绿 |
| T2 | 跨层或不可逆：`schema.ts` 与迁移、IPC 契约、`utils/paths.ts`、`protocol/`、`electron-builder.yml`、依赖升级、打包脚本 | 2 名 reviewer（或 owner + 1 名）+ 贴实测命令与输出 |

判不准就往高一档报。

**评论标记**（写在行首，便于筛选）

| 标记 | 含义 | 处理 |
|---|---|---|
| `[阻塞]` | 不改不能合 | 必须解决，或作者给出反证 |
| `[建议]` | 可选改进 | 作者决定，可不改但需回一句 |
| `[提问]` | 需作者澄清 | 必须回复 |
| `[赞]` | 明确认可 | 无需回复 |

不写「这里可能有点问题」这类模糊评论——要么 `[阻塞]`，要么 `[建议]`，选一个。

**main 禁止直推**：所有改动走 PR，开启分支保护，至少 1 个 approve + CI（typecheck/test）绿才可合并；合并用 squash，标题按 Conventional Commits。

## 提交规范

Conventional Commits：`<type>(<scope>): <subject>`
- type：`feat | fix | refactor | docs | test | chore | perf`
- scope：`main | renderer | db | player | scoring | ai | ingest | reading | wt | mock | vocab | wrongbook | ui`

禁止提交 `node_modules/`、`out/`、`release/`、`data/`、`assets/raw/`（已在 `.gitignore` 拦截）。
