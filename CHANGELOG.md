# 更新日志

本文件记录「声墨四六级（Vox & Ink）」按版本推进的有意义变更。
格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.5.0] - 2026-12-16

### Added

- 写作与翻译真题扩容至 **158 套**（CET-4 79 套 / CET-6 79 套）。
- **精听逐句跟读录音对比（Shadowing）**：在 `TranscriptPanel` 新增非模考/非盲听/非听写态单句「跟读」入口与 `ShadowingBar` 工作条，基于 `useShadowingRecorder` 实现 `MediaRecorder`（优先 `audio/webm;codecs=opus`）单句录音、16 段实时电平条、60 秒自动截断、「原音 ⇄ 我的跟读」A/B 交替连播、时长对比及 `.webm` 导出，录音与回放期间自动触发白噪音闪避；主进程 `src/main/index.ts` 新增 `installMediaPermissionGuard()` 最小音频权限白名单守卫。
- **考期倒推每日学习计划**：新增 `src/shared/study-plan.ts` 纯离线确定性规划引擎 `computeDailyStudyPlan()`（按距考期天数划分筑基期 / 强化期 / 冲刺期 / 常态精进 4 档策略，并对齐 `dailyGoalMinutes` 生成词汇复习与新学、薄弱专项/智能推题主课、错题均摊清零三项量化任务卡）与 `StudyPlanDrawer`，并在今日学习总控台 `TodayDashboardBar` 提供「今日计划」入口及一键跳转开练。
- **3 步纸墨首启向导**：新增 `OnboardingWizardModal`（选择 CET-4 / CET-6 备考级别并同步核心词书、设定目标考期与每日专注时长、100% 离线可用提示与 AI 接口配置引导），支持老用户免打扰自动水合，并在设置页「偏好设置」支持随时重新打开新手引导。
- **macOS / Linux 跨平台标题栏适配与三端 CI / 发布工作流**：主进程按 `process.platform` 差异化配置 `BrowserWindow` 标题栏（`win32` `hidden` + `titleBarOverlay`、`darwin` `hiddenInset` + `trafficLightPosition`、`linux` `default`），`preload` 注入 `data-platform`，`AppShell` 与 `styles/index.css` 适配 macOS 左上角交通灯与右侧控制按钮避让；`.github/workflows/ci.yml` 拆分为 `verify` + 三端（Windows / macOS / Linux）`package-smoke` 矩阵，新增 `.github/workflows/release.yml` 实现标签触发三端正式打包与 GitHub Draft Release 发布；`scripts/rebuild-local.ps1` 新增 `-PruneVersions` 与 `-KeepVersionDirs`。
- **2026-12 真题入库诊断管线**：新增 `scripts/ingest/import-2026-12.ts`，支持 `--check`（输出四六级听力/阅读各套完整度与缺失题号/字段诊断表）与 `--apply`（单套达标后自动转码归档、词级时间戳对齐、入库并导出非 WAL `resources/seed.db`）。

### Fixed & Changed

- 完成全仓日常体检与专项训练新功能加固：修复首题提问句复听窗误命中导语行、单元标头正则误判及模考限时锁漏洞；补齐主进程模考备份/重启/更新守卫与全场景关窗保护；消除生词表 `N+1` 无索引全表扫描与音频协议高频重复 `realpathSync`；修复独立复听播放器竞态与白噪音闪避、清理死代码并统一共享工具函数。
- **领域类型 9 域拆分**：将 `src/shared/types/domain.ts` 无损拆分为 `common`、`paper-attempt`、`vocab-wordbook`、`reading`、`mock-exam`、`stats`、`ai-settings`、`writing-translation`、`system` 共 9 个子模块，`domain.ts` 保留纯 `export *` 桶导出，保持外部引用 100% 向下兼容。
- **100% `typedValidatedHandle` 单轨 IPC 与 ESLint 守卫**：全仓 16 个剩余使用裸 `ipcMain.handle` 的 IPC 模块（含 `ai`、`mock-exam`、`vocab`、`writing-translation`、`wrongbook` 等）全面迁移至 `typedValidatedHandle` / `typedValidatedHandleAsync`（`helpers.ts` 增补 `voidInputSchema`），`eslint.config.mjs` 新增规则禁止在 `src/main/ipc/*.ipc.ts` 直接调用 `ipcMain.handle`。
- **主进程 Type-Aware Lint 与 `@types/node` 对齐**：`package.json` 将 `@types/node` 对齐至 `^22.15.0`（匹配 Node.js 22 运行基线）；`eslint.config.mjs` 为 `src/main/**/*.ts` 开启 `projectService` 与 `no-floating-promises` / `no-misused-promises` 守卫并修复 `agent-runtime.ts` 浮空 Promise。
- **导航状态机与三大核心组件 Hook 拆分**：新建 `src/renderer/src/stores/navigation.store.ts`（`useNavigationStore` 判别联合 `view` 状态机 + 宽屏状态 + 深链 `intent` + `useMockLockStore` 原子同步），`App.tsx` 由 901 行精简至 666 行；`PlayerPage.tsx` 抽离 `usePaperAttemptLifecycle` / `useOptionPreScan` / `usePlayerAiExplain`；`VocabPage.tsx` 抽离 `usePersonalReviewSession`；`MockExamArena.tsx` 抽离 `MockStageClock` 与 `useMockDraftAutosave`。
- **全库 86 套音频 100% `.opus` 统一**：升级 `scripts/audio/reencode-opus.ps1` 支持真实 PCM 解码时长二次校验（`OK_DECODED_MATCH`），将 `assets/raw/cet4/2023-06` 最后 2 套 `.m4a` 转码为 `.opus` 并同步更新 `resources/seed.db` 的 `duration_ms` 与 `peaks`。

## [0.4.2] - 2026-12-08

### Added

- **全科真题资产扩容与全量双语解析**：升级全科真题数据清洗与集成管线；86 套 CET-4/6 听力真题补齐 9,483 句逐句中文译文（双语覆盖率达 97.8%，解析 100% 覆盖）并重建纯净种子库 `resources/seed.db`；阅读真题库由 132 套扩容至 **147 套**（4,410 题：CET-4 76 套 / CET-6 71 套，覆盖 2015–2026.06，294 篇仔细阅读全量三档难度分级）并补全逐段中文译文（99.97%）、题干/选项双语（100%）与结构化解析；写作与翻译真题由 140 套扩容至 **152 套**（补齐 2015 年四六级 12 套真题）并清洗存量 62 套页尾脏文本；考纲词书核心词条扩容至 **8,170 条**（`cet4_core` 3,229 → 3,639、`cet6_core` 2,817 → 3,031）并补强真题考频与双语例句。
- **官方图文使用说明书**：新增 [`docs/用户使用说明书.md`](./docs/用户使用说明书.md)（12 章完整操作指南、全科学习闭环图与 FAQ）及 18 张实机 WebP 界面截图（`docs/media/manual/`）。

### Changed

- **全仓架构与工程文档对齐 `v0.4.1`**：同步更新 `README.md`、`CLAUDE.md`、`docs/00-README.md`、`docs/01`–`07`、`docs/12`、`docs/adr/0001`–`0002` 与 `docs/design/` 视觉规范；精炼历史版本更新日志表述并补齐 GitHub 版本对比链接。

## [0.4.1] - 2026-12-08

### Changed

- **Windows 安装目录名优化**：在 `electron-builder.yml` 中配置 `executableName: VoxInk`，将 NSIS 安装向导默认目标目录由 `cet6-listening-trainer` 调整为 `VoxInk`（保留桌面快捷方式名「声墨四六级」及原有 `%APPDATA%\cet6-listening-trainer` 本地用户数据路径，升级无损）。

## [0.4.0] - 2026-12-08

按 [`docs/12-体验升级改进计划.md`](./docs/12-体验升级改进计划.md) 完成的 Phase 1–4 体验升级（查词足迹、精听/通读双模式、4 色文本高亮批注、三粒度回听与循环足迹、错题严格清零闭环及离线选项预读），并新增阅读三档难度分级与词书例句/双语生词本/多源自然发音增强。

### Added

- **阅读理解三档难度分级与分篇精练**：为 264 篇仔细阅读补齐三档难度分级标识，支持在阅读库与工作台按难度筛选并分篇精练。
- **词书例句全量双语与多源自然发音**：实现真题与考纲词书含例句词条 100% 双语译文覆盖、生词本语境双语与按需 AI 译文补全，以及单词/例句分流的多源自然 TTS 朗读与本地音频缓存（支持美/英双口音、语速连播与离线降级）。
- **查词足迹沉淀与高频词识别（Phase 1）**：新增 `0015_word_lookup_log.sql`（`word_lookup_log` 表）、`vocab:lookup-history` / `vocab:clear-lookup-history` IPC 通道；支持「已查 N 次」与「高频卡壳词」识别，并在词汇中心新增「查词足迹」Tab（排序、筛选、遮住释义自测、单条/批量加入生词本）。
- **听力/阅读「二刷解析」与「专注精听/纯通读」模式（Phase 1）**：在非模考态新增 `analysis`（直显答案与定位解析，不写做题/错题记录）和 `readonly`（隐藏题目栏宽屏精听/通读）；阅读双栏支持 `40/60`、`50/50`、`60/40` 分屏比例记忆。
- **4 色文本高亮批注与统一笔记中心（Phase 2）**：新增 `0016_text_annotations.sql`（`text_annotations` 表）与 `annotation:*` 全套 IPC 通道；支持在听力原文与阅读段落/选项上划词标记 4 色高亮、编辑批注及 AI 划句译文，并在错题本新增「批注笔记」Tab（筛选、分组、遮罩自测、导出 Markdown 讲义与自定义 4 色标签名）。
- **听力三粒度回听与循环足迹沉淀（Phase 3）**：新增 `0017_listening_loop_history.sql`（`listening_loop_history` 表）、`src/shared/replay-windows.ts` 与 `GranularReplayMenu`，支持「核心定位句 / 答案上下文 / 题目提问句」三粒度原音回听；单句/A-B 循环 `>= 2` 轮自动上报循环足迹并支持从「最近卡壳句」抽屉一键回练。
- **听力相对难度分级与同套音频去重（Phase 3）**：新增 `src/shared/listening-difficulty.ts` 与进程内难度缓存，按同级别分位数映射 `1..5` 档难度条，并在真题库支持难度筛选/排序与同套重复音频去重徽章（「音频同第 X 套」）。
- **错题本严格清零闭环（Phase 4）**：新增 `wrongbook.strictClearMode` 设置开关，开启后拒绝手动标为已掌握，必须通过复习/重练答对自动流转 `mastered = 2`，再次答错自动打回 `0`。
- **离线选项预读小灯泡（Phase 4）**：新增 `src/shared/option-preview-heuristics.ts` 与 `OptionPreviewBulb`，在非模考态零延迟识别极端词、态度词、限定词与跨题复现主题词并支持联动 AI 深度预读；模考/限时锁定态彻底隐藏。

### Changed

- **模考防作弊隔离强化**：`ReadingWorkspace`、`PlayerPage`、`LookupableText`、`QuestionCard` 与 `QuestionList` 在全真模考或禁用锁定态下严格屏蔽二刷解析/纯通读切换、文本高亮批注工具栏及离线选项预读小灯泡。
- **接口与数据文档同步**：同步更新 `docs/02-数据模型.md`、`docs/03-接口契约.md`（补充 `0015`–`0017` 表结构、`annotation:*` / `vocab:lookup-history` / `paper:*loop*` 通道及 `wrongbook:update*` 的 `source` 字段），并归档 [`docs/12-体验升级改进计划.md`](./docs/12-体验升级改进计划.md)；全仓单元测试扩充至 30 个测试文件，工程质量门禁升级至 ESLint 10。

## [0.3.0] - 2026-12-05

### Added

- **听力 Section A / B / C 篇章级专项训练**：升级 `Ctrl+2` 为听力专项训练中心（Section A/B/C 概览卡、官方权重估分、微技能胜率、今日补强推荐、四六级切换与跨页深链）；新增 Studio 差异化精听工作台（Section A 话轮色带与 M/W 分栏对话流、Section B 段落折叠与考点↔原文双向定位、Section C 学术信号词与时间轴速记板）及 Editorial 复盘页（`evidenceWindow` 单题原音、8 项错因预填并零跳转落库错题本）。
- **背词体验与自定义词库**：支持自定义学习词库、自定义学习方法、双口音发音优化、AI 查词与词书四选一手动切词。
- **学习氛围与交互工具**：新增环境白噪音混音器、做题圈点画笔（`Alt+P`）、全应用自定义快捷键与同作用域冲突检测、窗口标题栏动态覆盖及全应用 UI/交互优化。

### Changed

- **精听组件与快捷键体系**：`Waveform` 支持切片视口撑满与考点/书签标记，`TranscriptPanel` 支持全盲/英文/双语三级字幕遮罩，`QuestionCard` 支持 `Shift+A–D` 排除干扰项，`PLAYBACK_RATES` 统一为 5 档（`0.8×–1.5×`）。
- **四六级隔离与错题合并**：补齐 `drill` 与 `wrongbook` 的四六级 `level` 隔离；错题本写入保留既有笔记并集合并标签，`last_selected_label` 合并专项作答记录。

### Fixed

- **题库核正与无损同步**：新增 `scripts/ingest/audit-fix-cet6-answers.ts` 修复 CET-6 287 题答案/解析偏差（含 `2019-12#1/#2` 整卷解析互换归位），`seed-sync.ts` 升级至 `v3` 无损同步。
- **快捷键穿透**：修复 `QuestionCard` 未守卫 `event.shiftKey` 导致 `Shift+A–D` 穿透选答的问题。

## [0.2.0] - 2026-11-30

按 `docs/10-综合优化方案.md` 执行的全维度优化（Phase 0 → Phase 3），以及按 `docs/11-全仓代码审查与修复计划.md` 完成的全仓安全、稳定性与交互加固（Batch 0 → Batch 3）。

### Added

- **阅读排版自由定制**：阅读做题页新增快捷「字号」调节浮层（`ReadingTypographyPopover`）与设置页同步选项，支持文章正文、阅读题干、阅读选项三项独立无级缩放（含「标准 / 舒适 / 大字 / 特大」一键预设），并同步生效于阅读错题复习。

- **工程化**：`.github/workflows/ci.yml`（lint → typecheck → test → build → 打包冒烟，显式 `--publish=never`）、`eslint.config.mjs`（ESLint 9 Flat Config，把分层边界落成机器规则）、`npm run rebuild:local` 一键重建并更新桌面快捷方式；`scripts/check-assets.mjs` 新增 `resources/seed.db` 合法性与非 WAL 模式强制校验。
- **共享基础工具**：新增 `src/shared/date.ts`（本机本地自然日格式化与无夏令时偏移日差计算）、`src/shared/grading-meta-strip.ts`（写译批改机器评分元数据块剥离与前后端统一分值提取）、`src/main/utils/numbers.ts`（`clampFinite` / `clampInt` 防 `NaN` / `Infinity` 穿透 SQLite 约束）。
- **主进程纵深安全**：新增单实例锁 `app.requestSingleInstanceLock()` 防双开损库、`will-navigate` / `will-redirect` / `will-attach-webview` 导航拦截、按 `app.isPackaged` 动态注入响应头 CSP、音频协议严格扩展名白名单，以及局域网手写上传并发世代回收与超时/单并发限流防护。
- **数据安全**：设置页新增「数据与备份」分组——一键备份数据库（自动脱敏剥离 API Key）、从备份恢复（完整性校验 + 恢复前自动滚动快照 + 失败自动回滚 + 弹窗顶部持久重启提示）、生词本导出 Anki 兼容 CSV（内置公式注入中和）、错题本导出 Markdown 复习讲义。
- **差量更新**：接入 `electron-updater` + NSIS `differentialPackage`，音频不变时代码升级只下载数 MB 差分块；设置页可检查/下载/安装更新。
- **AI 能力**：写译批改新增「末尾 Fenced JSON 元数据块」协议（zod 严格校验 + 倒序匹配 + 正则兜底），并在落库与前端展示前自动剥离元数据块；模考主观题批改新增阶段进度（写作批改中 → 翻译批改中 → 合分完成）与真实可生效的取消按钮。
- **AI 缓存治理**：`ai_analyses` 增加容量上限（冷启动保留最新 2000 条）、缓存条数与体积统计、一键清空入口。
- **本地模型**：`localhost` / `127.0.0.1` / `::1` 等本地端点允许留空 API Key（Ollama / LM Studio 直接用），且不再发送空的 Authorization 头。
- **学习闭环**：生词本复习与错题快速复习补写 `activity_log` 打卡；统计页补阅读错题、写译复盘的消化率；阅读成绩条与模考成绩单直通错题本/写译工作台。
- **数据库**：迁移 `0011_perf_indexes.sql` 补齐 6 类高频索引（`audio_assets.paper_id`、`attempts(status,started_at)`、`reading_attempts.started_at`、`writing_translation_submissions.updated_at`、`reading_attempt_answers.question_id`、`transcripts.question_id`、`vocab.source_question_id`）；补齐 `meta/0010_snapshot.json` 迁移快照。

### Changed

- **打包减重与跨平台对齐（实测）**：安装目录 `1,082.27 MB → 739.85 MB`（-31.6%），`app.asar` `676.44 MB → 405.75 MB`。手段：`electronLanguages` 只留 `zh-CN` / `en-US`（省 47.7 MB）、`compression: maximum`、`better-sqlite3` 裁剪源码并按 `win`/`mac`/`linux` 分别保留对应 N-API 预编译二进制、渲染端依赖移入 `devDependencies`、音频全量转 Opus 24kbps 单声道（`621.43 MB → 390.16 MB`）；安装包产物统一改 ASCII 命名（`vox-ink-${version}-${arch}-setup.${ext}` / `vox-ink-${version}-${arch}.${ext}`）；`package.json` 明确 `engines.node >= 22.0.0`。
- **日期与统计口径对齐本机本地自然日**：底层数据库仍严格存 ISO 8601 UTC，按日活跃趋势、连续打卡 `streakDays`、词书每日新词配额、备份文件名及前端首页总控台统一切换为本机本地自然日（SQLite `localtime`），修复东八区凌晨 `00:00–07:59` 断签与配额跨天错位。
- **首屏拆包与渲染微调**：入口 JS 由单包 4.43 MB 拆为 244 KB + 按需 chunk（`vendor-react` / `vendor-echarts` / `vendor-wavesurfer` + 每页独立 chunk），ECharts 改 `echarts/core` 按需注册并移除未用图表组件；`DictationRow` / `LookupableText` 增加 `React.memo` 减少打字重渲染；`useEcharts` 改 callback ref。
- **冷启动**：`syncReadingFromBank` 改两级签名（`statSync` 命中即返回）、`sanitizeDirtyOptions` 写入幂等标记、`getDb()` 后异步预热 3 个大 JSON 缓存、`will-quit` 补 `PRAGMA optimize` + `closeDb()`。
- **架构还债**：AD-002 / AD-003 已清偿——仓储层不再 import `utils/paths` 与 `shared/audio-url`，音频 URL 统一由 `services/media/audio-resolver.service.ts` 装配，渲染层只消费 `audioUrl`。
- **路径收口**：新增 `resolveBundledResource()` / `resolveMigrationsDir()` 并补 `\0` / `..` 越界校验，替换 6 处手写 `__dirname` / `process.resourcesPath` 探测。
- **IPC 端到端强契约与校验**：新增 `src/shared/ipc-contract.ts` 定义全量 `IpcInvokeMap`，`src/preload/index.ts` 通过 `typedInvoke` 编译期锁死全部 invoke 入参与返回类型；`src/main/ipc/helpers.ts` 统一为编译期绑定契约且强制 Zod 校验的 `typedValidatedHandle` / `typedValidatedHandleAsync`，补全设置、模考草稿、错题本、阅读与写译通道边界校验。
- **Prompt 资产与精准解析**：抽离 `src/main/services/agent/prompts/`（`listening` / `reading` / `wt` / `ocr` / `version`），基于模板 SHA-256 前 8 位自动派生缓存版本；听力与阅读错题带具体错选选项 `selectedLabel` 时不再回退通用缓存；OCR 解析兼容标记与 Fenced JSON 双通道；支持同模型优先并提示沿用历史模型缓存。
- **全科超级搜索与学习总控台**：`Ctrl+K` 支持全科检索听力、阅读与写译套卷并直达工作台，输入英文单词实时快查词并回车加入生词本；首页新增「今日学习总控台」（四六级考期倒计时、今日专注时长目标、到期词汇/待清错题待办、薄弱项 10 题智能推题）。
- **听写精听增强与交互细节**：听写模式新增「首字母轮廓提示」与单个/整节听写错词一键收录生词本；阅读双栏支持 `J/K` 切题与 `A-D` 作答；`Dialog` 关闭后自动归还触发前焦点；`SettingsModal` 重构为真 Tab 导航（消除「取消」语义误解）。
- **代码架构瘦身**：抽离 `WrongCardMetaEditor.tsx`、`ReviewSessionShell.tsx` 消除错题本三张卡片与两套复习 ~600 行重复代码；拆分 `SettingsModal` 为 5 个子模块；`App.tsx` 抽离 `navigation/tabs.tsx`、`hooks/useThemeTransition.ts` 与 `hooks/useGlobalShortcuts.ts`。
- **质量门禁**：全仓清零全部 10 条 ESLint warnings，实现 `npm run lint` 0 errors / 0 warnings；新增 `tests/optimization-phases.test.ts` 等用例，全量测试扩充至 27 个测试文件 / 189 个用例。
- **AI 流式与并发调度**：`done` 推送由 `runIpcAiStream` 独占；分通道 36ms 合帧节流封顶 IPC 频率；信号量改为槽位直接交接杜绝微任务插队，并支持排队期 `AbortSignal` 取消；SSE 支持 `: keep-alive` 心跳保活与多行 `data:` 聚合。
- **音频码率**：全量转码为 Opus 24kbps 单声道（`scripts/audio/reencode-opus.ps1`，并发 6 路、时长误差 >100ms 回滚），`resolveAssetFile()` 增加 `.opus` 扩展名兜底，老库/种子库无需数据迁移；`scripts/audio/check-audio-coverage.mjs` 做 86/86 回归。
- **词书 ↔ 生词本互通**：`vocab:lookup` 返回个人生词本熟练度与命中的考纲词书徽章；`wordbook:start-session` 跳过个人生词本里已掌握的词。
- **文档**：归档 `docs/11-全仓代码审查与修复计划.md`；同步更新 `README.md`、`CLAUDE.md`、`docs/00-README.md`、`docs/架构债.md` 与 `CHANGELOG.md`。

### Removed

- `react-router-dom`（全仓 0 引用）。
- `resources/seed.db-shm` / `seed.db-wal` 及临时文件 `scripts/release/opus-reencode-report.csv` 残留，并补齐 `.gitignore` 规则。
- 31 个历史 `release/` 目录（约 30 GB 本地磁盘）、过期 worktree 与备份分支，并 `git gc` 回收 `.git` 松散对象（159 MB → 12.4 MB）。

### Fixed

- **数据库冷启动、恢复与只读种子库**：修复 `getDb()` 裁剪缓存递归重入泄漏连接；修复 `restoreFromFile()` 误校验 `schema_migrations`（应为 `__migrations`）导致备份 100% 恢复失败；修复 `closeDb()` 后 14 个仓储单例仍持已关闭连接；将 `resources/seed.db` 转为非 WAL 模式避免只读安装目录启动崩溃；`migrator.ts` 改确定性 ASCII 字典序。
- **凭据安全与自动更新**：修复 `AI_TEST_CONNECTION` 更换异源 `baseUrl` 时自动携带已存加密 API Key 外发的安全隐患；修复 `updater` 用 `!==` 判断新版本导致误报降级与状态机重入问题；修复 `safeStorage` 退化为 Base64 时设置页误导性提示。
- **模考防作弊与考场状态机**：模考期间彻底屏蔽 `Ctrl+K` 快查词、切页切卷、`Ctrl+Shift+G` 与设置页数据恢复/重启/更新，并将阅读 40m 模考纳入同等锁定；阶段强切与收卷自动关闭手写上传弹窗防止已锁答题卡被回写篡改；修复关窗确认守卫重入叠弹、退出后守卫卡死及 `MockScoreReport` 卸载回写竞态；修复模考主观题 AI 批改取消信号未接入与空分覆写用户自评分问题。
- **统计、生词本与判分边界**：修复「学习统计 → 全真模考」Tab 710 分曲线恒为空态；修复生词本「已掌握」查询 `OR` 缺括号致搜索失效与大小写查重重复入库；修复自适应组卷交卷将未作答题误入错题本、阅读得分浮点舍入误差与 `NaN` 穿透 SQLite `NOT NULL` 约束。
- **LLM 与前端核心交互**：修复 `readErrorText` 二次消费响应体丢失非 JSON 错误详情；修复推理模型（`o1/o3/o4/gpt-5` 等）`max_completion_tokens` 参数；修复 `SpellingTrainer` 队列末词答错死循环、听写首字母提示含说话人前缀及引号/连字符泄题、阅读 Section B `J/K` 键盘焦点失效、写译切题型异步覆盖、`Dialog` 拦截关闭失步、并发 View Transition 泄漏、`WrongItemCard` 音频叠加、错题笔记按 `Esc` 误保存及 `SettingsModal` 切 Tab 静默丢 AI 修改与重启横幅；修复 `reencode-opus.ps1` 空格路径与断点续跑失效。
- **打包白名单修复**：将 `better-sqlite3` 跨平台 prebuild 过滤收敛至顶层 `files`（使用 `${platform}*-${arch}.node` 宏），移除 `win/mac/linux` 下的局部 `files` 覆盖，彻底避免 `electron-builder` 隐式注入 `**/*` 导致安装包体积异常膨胀与 NSIS mmap 失败。

## [0.1.0] - 2026-11-22

M0–M6 全里程碑与全科扩展：听力精听、阅读双栏、写作翻译 AI 批改、考纲词书 SRS、全科错题本、ECharts 学习统计、710 分全真模考与自定义主题系统。

[Unreleased]: https://github.com/Valourman/vox-ink-cet/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/Valourman/vox-ink-cet/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/Valourman/vox-ink-cet/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/Valourman/vox-ink-cet/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/Valourman/vox-ink-cet/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Valourman/vox-ink-cet/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Valourman/vox-ink-cet/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Valourman/vox-ink-cet/releases/tag/v0.1.0
