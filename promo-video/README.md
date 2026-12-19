# 声墨四六级 · Vox & Ink v0.5.0 — 60 秒 4K 极简产品宣传片工程

> **主题**：`A QUIETER WAY TO LEARN.`（更安静的学习方式）  
> **对齐版本**：[`Valourman/vox-ink-cet` v0.5.0](https://github.com/Valourman/vox-ink-cet/releases/tag/v0.5.0)  
> **技术规格**：原生 `3840 × 2160`（4K UHD · 16:9） · `24 fps` · `60.000 s`（`1,440 frames`） · `H.264 / yuv420p` · `48 kHz Stereo AAC 256 kbps`

---

## 一、交付产物清单

| 文件 / 目录 | 说明 |
|---|---|
| [`promo_vox_ink_4k.mp4`](./promo_vox_ink_4k.mp4) | **4K 母版成片**（`80.93 MB`）：原生 PNG→`yuv420p` 直出 `3840×2160 @ 24fps`（`1440` 帧 / `60.000s`），`48 kHz Stereo AAC`（峰值 `-0.9 dBFS`，`57.5–60.0s` `-91.0 dBFS` 绝对静默） |
| [`promo_vox_ink_1080p.mp4`](./promo_vox_ink_1080p.mp4) | **1080p 分发版**（`32.12 MB`）：由 4K 母版经 Lanczos 2×2 超采样至 `1920×1080 @ 24fps`（`1440` 帧 / `60.000s`，`yuv420p` + `faststart`），音轨无损复用 4K 母版 |
| [`promo_vox_ink_1080p_nobgm.mp4`](./promo_vox_ink_1080p_nobgm.mp4) | **1080p 无配乐纯人声+拟音版**（`31.63 MB`）：视频流与 `1080p` 主版逐帧 100% 字节级一致（`1440` 帧 / MD5 `aac6531db453795743e98c8703d358ef`），音轨源自 `--props=props-nobgm.json`（补齐末尾静音至 `60.053s`，S5 残差 `0.032f`） |
| [`storyboard.md`](./storyboard.md) | 60 秒五大幕完整分镜、视觉色彩/字号规范、素材来源表与中英双语旁白稿 |
| [`project/`](./project/) | 全新独立自包含的原生 4K 24fps Remotion 4.0.484 + React 19 + Zod 工程（含 `src/workbench.ts` 动效工作台同源清单） |
| [`assets/`](./assets/) | 全部原始母素材：`textures/`（16 张 v0.5.0 4K 实机截图与抠图）、`ambient/`（4 张 4K 物理材质氛围图）、`audio/`（原创配乐/旁白/10 条拟音与 `audio_manifest.json`）、`brand/`（官方矢量 Logo）、`fonts/`（10 款离线字体）、`layout.json` |
| [`qa/`](./qa/) | 逐幕 16 张原生 4K 关键静帧自检归档（`qa_01`–`qa_16`）与独立质量终检报告 `final-review.md` |

---

## 二、创意与工程技术亮点

### 1. 100% 原生 4K 防糊字架构（Q2）
- 主合成 `VoxInkPromo4K` 严格按原生 `3840 × 2160` 坐标系排版与绘制，**严禁**外层 `scale(2)` 拉伸。
- 实机展示组件 `PageCam4K` 直接载入 `deviceScaleFactor: 2` 采集的原生 `3840×2160` PNG，3D 轻微侧角与推进均走布局级 CSS `zoom`（触发浏览器按目标尺寸重新栅格化），文字与声波细节如印刷品般锋利。

### 2. Apple 产品发布会极简克制美学
- **双场色彩系统**：严格溯源主应用 `src/renderer/src/styles/index.css`——**墨 · Editorial Paper**（暖纸白 `#F8F5EE`、墨黑 `#1F1C18`、深普鲁士蓝 `#1D4F7A`）与 **声 · Studio Console**（深海暗场 `#0B111C`、琥珀流金 `#F59E0B`）。
- **克制运动语言**：全片仅采用「缓慢推进、平滑平移、形变转场（View Transition Morph 进卷关灯 / 纸页回暖 / 声波与墨迹收敛为官方矢量方章）」，零手持抖动（Q3）、零群发扫光（Q4）、零逐拍画面震动（R4）、零丑陋黑框字幕胶囊（Q11）。
- **确定性渲染**：全工程禁用 `Math.random()` 与 `Date.now()`，全部氛围微尘与呼吸声波使用固定种子 `mulberry32`。

### 3. 广播级声画同步与 S5 偏移实测补偿
- **原创配乐与静默收束**：68.57 BPM F Major / D Minor 原创 Minimal Felt Piano + Warm Analog Ambient，自带基于旁白包络的 `-4.5 dB` 侧链闪避；终极 `Fmaj9` 收束滚奏和弦落于 `52.95s (f1271)`，并于 `57.20s–60.00s` 完整保留 **2.8 秒纯净静默（RMS -120 dBFS）**。
- **S5 管线偏移实测补偿**：通过 [`project/scripts/measure-audio-offset.py`](./project/scripts/measure-audio-offset.py) 对 Remotion 4.0.484 + H.264/AAC 48kHz Stereo @ 24fps 编码链路做双尖锐物理拟音（`switch-light.mp3` NCC=`0.9997`、`paper-page-turn.mp3` NCC=`0.9993`）归一化互相关测量，测得固定 AAC encoder priming 滞后为 **`2032 samples = 42.33 ms = 1.016 frames @ 24fps`**。在 `src/timeline.ts` 统一配置 `AUDIO_OUTPUT_OFFSET_FRAMES = 1` 并结合 `audio_manifest.json` 逐文件攻击峰偏移扣除后，成片音画残差 `< 0.7 ms`。

### 4. 审美准则特例声明（遵循 `aesthetic-rules.md`）
- **S1（音乐风格）**：本片主题为 `A QUIETER WAY TO LEARN.`（Apple 发布会静谧极简风格），因此有意识采用原创 Minimal Felt Piano + Warm Ambient 替代强鼓点电子舞曲；全部拟音仍 100% 严守 S1「仅用真实物理世界声音、禁用游戏提示音」标准。
- **Q8（收尾形态）**：本片收尾以「声波×墨迹融合形变为官方矢量 Logo + 4.2s 钢琴余韵 + 2.8s 纯净静默定格」收束，强调留白与记忆沉淀，替代多卡片群飞合影。

---

## 三、真实性核对声明（v0.5.0）

全部界面截图均使用 [`scripts/capture-v050.mjs`](./scripts/capture-v050.mjs) 驱动打包版 `VoxInk.exe v0.5.0` 实机采集，**无任何虚构功能、假界面、API Key 或真实个人隐私数据**：
- **86 套** CET-4/6 真题听力（2,150 题，含 v0.5.0 逐句跟读录音对比 ShadowingBar）
- **645 篇** Section A/B/C 听力专项训练与学术讲座时间轴速记板
- **147 套** 阅读理解左文右题双栏（4,410 题）+ 4 色文本高亮批注
- **6.45 万** 离线通用词条划词瞬查 + **8,170** 考纲核心词/短语与 4 档 SRS
- **158 套** 写作与翻译真题 + 手机局域网扫码拍手写答题纸 + AI 批改诊断
- **710 分** 全真硬限时模考 + ECharts 四维能力雷达 + **v0.5.0** 考期倒推「今日备考学习计划」
- 开源项目地址：`github.com/Valourman/vox-ink-cet`（MIT License · Windows / macOS / Linux）

---

## 四、本地复现渲染与打开 Studio / 动效工作台

```powershell
# 1. 进入原生 4K Remotion 工程
Set-Location promo-video/project
npm install

# 2. 同步原始素材到 public/（若改动了 ../assets/）
powershell -ExecutionPolicy Bypass -File scripts/sync-assets.ps1

# 3. 启动 Remotion Studio 实时预览与单帧调试
npm run dev

# 4. 类型检查
npm run typecheck

# 5. 渲染 4K 主成片 / 1080p 分发版 / 1080p 无 BGM 版
npm run render:4k
npm run render:1080p
npm run render:nobgm

# 6. 抽取单帧原生 4K PNG（示例：第 1320 帧品牌定格）
npx remotion still src/index.ts VoxInkPromo4K ../qa/check_f1320.png --frame=1320 --image-format=png
```

> **兼容动效工作台（`video-shotcraft` Workbench）**：`project/src/workbench.ts` 已同源导出 `WORKBENCH` 清单（包含 5 大幕组件、可调文案属性 schema、16 条中文字幕与 13 条精确钉帧 SFX），可直接通过 `node <video-shotcraft>/workbench/scripts/open.mjs promo-video/project` 在浏览器多轨工作台中可视化微调并一键导出。
