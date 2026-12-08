# ADR 0002：音频打进 `app.asar`

- **状态**：已采纳（M6 打包起生效，至 `v0.4.1` 持续演进）
- **背景**：早期设计是「安装包不含素材，首启走导入向导指定素材目录」，理由是体积与版权。但落地后暴露三个问题：用户装完是空壳，必须先找素材才能用；导入向导要额外做目录选择、完整性校验、缺失提示三套逻辑；素材路径从「用户选的任意目录」变成不可控输入，`resolveAssetFile` 的多根探测反而更难收敛。而数据侧已经定型：素材按级别分目录（`assets/raw/cet4`、`assets/raw/cet6`），`audio_assets.file_path` 只存级别内相对路径，解析入口只有 `resolveAssetFile(file_path, level)` 一处，随包分发不会引出第二套查找逻辑。
- **决策**：`electron-builder.yml` 的 `files` 收 `assets/raw/{cet4,cet6}/**/*.{m4a,mp3,opus}` 与内置白噪音 `assets/ambient/**/*.{opus,mp3,m4a}`，直接进 `app.asar`（安装后只有一个 asar，看不到散落音频）；`extraResources` 保留 `migrations/` 与 `resources/{**/*.json, seed.db, icon.ico, icon.png}`。打包态素材根只允许四类：`<userData>/assets`、`process.resourcesPath/assets`、`<exeDir>/{resources/,}assets`、`<appPath>/assets/raw/<level>`；开发目录（cwd 及其上溯）只在非打包态参与，外部目录必须用 `CET6_DEV_ASSETS` 显式开启。`dist:win` / `dist:mac` 前置 `scripts/check-assets.mjs`，任一缺失即 `exit 1`。
- **演进与当前规模（`v0.4.1`）**：
  - **资产规模与 Opus 降码率**：已全量转为 **Opus 24kbps 单声道**（`reencode-opus.ps1`），`resolveAssetFile()` 内置 `.m4a/.mp3` → `.opus` 无迁移自动回退。当前内置音频共 **90 个文件（约 390.6 MiB）**：CET-4 43 套（41 `.opus` + 2 `.m4a`，~186.2 MiB）、CET-6 43 套（43 `.opus`，~204.0 MiB）及 4 个内置白噪音 `.opus`（~0.48 MiB）。
  - **种子库随包分发与强校验**：`resources/seed.db`（~9.71 MB，86 套听力纯题库）随 `extraResources` 分发；`scripts/check-assets.mjs` 除校验听力与白噪音存在外，还强制校验 `seed.db` 合法且非 WAL 模式。
  - **差量更新缓解体积痛点**：Windows NSIS 启用 `differentialPackage: true`（`.blockmap`），音频不变时版本升级仅下载数 MB 差分块，显著缓解全量重装带宽压力。
- **后果**：
  - 收益：开箱可播，无首启向导；路径来源单一，打包态只有四类根，冒烟测试不会误命中开发机目录；用户仍可用 `<userData>/assets` 覆盖内置素材。
  - 代价：安装包体积随素材增长（当前 Windows 安装包约 `470.15 MB`）；asar 内文件不可就地修改，替换素材只能走 `<userData>/assets`；构建打包时间受音频体积影响；`electron-builder` 对缺素材不报错，必须靠 `check-assets.mjs` 兜底。
  - 合规：素材随包分发仅用于个人学习与技术交流，版权责任与声明需在文档中明确。
  - 验证纪律：测打包结果前必须确认 `<userData>/assets` 不是软链，否则根目录探测会跟随软链读到开发机素材，把「素材没打进去」测成通过。
- **失效条件**：素材总量超过可接受上限（例如突破 1GB 或分发渠道单包限制）；版权方要求不得随包分发；需要音频独立于客户端的增量更新且 `.blockmap` 不再适用；或改为在线流式播放。任一条件成立即回退到「素材包单独下载 / `extraResources` 外置」方案。
