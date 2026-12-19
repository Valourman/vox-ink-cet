# 声墨四六级 · Vox & Ink v0.5.0 — 60 秒 4K 极简产品宣传片分镜与导演方案

> **主题**：`A QUIETER WAY TO LEARN.`（更安静的学习方式）  
> **规格**：`3840 × 2160`（原生 4K UHD · 16:9） · `24 fps` · 精确 `60.000 s`（`1,440 frames`） · `H.264 / yuv420p` · `48 kHz Stereo`  
> **参考美学**：Apple 产品发布会 × Dieter Rams 工业克制 × 现代出版物（Editorial Print）

---

## 一、GitHub 项目真实性分析（v0.5.0 唯一事实源）

全部画面、UI 纹理、数字指标与文案均严格溯源至仓库 `https://github.com/Valourman/vox-ink-cet`（`v0.5.0`，`README.md`、`CHANGELOG.md` 与 `src/renderer/src/styles/index.css`），**零虚构功能、零篡改界面、零夸大数据**：

| 维度 | 真实核定口径（v0.5.0） | 溯源依据 |
|---|---|---|
| 品牌与名称 | **声墨四六级 · Vox & Ink**（`VOX & INK`） | `README.md`、`resources/icon.svg` |
| 核心定位 | CET-4 / CET-6 英语四六级全科真题精研桌面应用；纯本地离线、零弹窗零广告 | `README.md` |
| 跨平台与架构 | Windows / macOS / Linux · Electron 45 · React 19 · TypeScript 5.9 · SQLite · MIT 开源 | `README.md`、`CHANGELOG.md` v0.5.0 |
| 双场视觉哲学 | **墨 · Editorial Listening**（暖纸白 + 普鲁士蓝 + `Newsreader`） × **声 · Studio Console**（深海暗场 + 琥珀流金声波 + `JetBrains Mono`），进卷「关灯」View Transition Morph | `README.md`、`src/renderer/src/styles/index.css` |
| 真题听力精听 | **86 套** CET-4/6 真题（2,150 题，双语覆盖 97.8%，100% `.opus` 统一）；声波↔原文逐句联动、A-B 复读与卡壳句循环足迹、**v0.5.0 逐句跟读录音对比（Shadowing）**（16 段电平条、原音⇄跟读 A/B 连播）、听写盲打 | `README.md`、`CHANGELOG.md` v0.5.0 |
| 听力专项训练 | **Section A / B / C** 整篇单元（CET-6 301 篇 + CET-4 344 篇，共 **645 篇**）；讲座时间轴速记板、三粒度原音回听 | `README.md`、`CHANGELOG.md` v0.3.0 / v0.4.0 |
| 阅读理解双栏 | **147 套**完整真题（4,410 题：CET-4 76 套 + CET-6 71 套，2015–2026.06）；左文右题双栏、逐段译文、**4 色文本高亮批注**、`Alt+P` 圈点画笔 | `README.md`、`CHANGELOG.md` v0.4.2 |
| 写作与翻译精练 | **158 套**真题（2015–2026.12，CET-4/6 各 79 套，v0.5.0 扩容）；手机局域网扫码秒拍手写答题纸 + AI 逐字母转录与卷面诊断 | `README.md`、`CHANGELOG.md` v0.5.0 |
| 离线词典与考纲词书 | **6.45 万**离线通用词条 + **8,170** 考纲核心词条/短语（CET-4 3,639 + CET-6 3,031 + 短语 1,500）；6+1 训练模式、4 档 SRS、多源自然 TTS、查词足迹 | `README.md`、`CHANGELOG.md` v0.4.2 |
| 710 分全真模考与复盘 | 全真两张答题卡分段硬限时模考、ECharts 四维能力雷达图（听/读/写/译）、**v0.5.0 考期倒推每日学习计划**（今日计划抽屉 4 档阶段 + 三项量化任务卡）、环境白噪音混音器（播听力自动 30% 闪避）、`Ctrl+K` 全科命令面板 | `README.md`、`CHANGELOG.md` v0.5.0 |
| 开源项目地址 | `github.com/Valourman/vox-ink-cet` | `README.md` |

---

## 二、视觉与动效设计规范（Apple 发布会极简留白体系）

### 2.1 画布与清晰度架构
- **原生 4K 坐标系**：`3840 × 2160`，`24 fps`，总时长 `1,440 frames`（`60.000 s`）。
- **防糊字架构（Q2 硬性准则）**：全工程严格按原生 `3840 × 2160` 坐标系编写布局与字号，**严禁**在 `1920 × 1080` 容器外层使用 `transform: scale(2)` 放大；`PageCam4K` 展示 `3840 × 2160` 实机截图时，3D 倾斜推拉统一走布局级 CSS `zoom`（重新按目标设备尺寸栅格化），确保放大聚焦时的 UI 文字依然锋利无像素块。

### 2.2 双场色彩系统（严格对齐 `src/renderer/src/styles/index.css`）
| 作用域 | Token | Hex 值 | 语义用途 |
|---|---|---|---|
| **墨 · Editorial** | `canvas` | `#F8F5EE` | 暖纸白主画布（`oklch(0.975 0.008 85)`） |
| **墨 · Editorial** | `surface` | `#FDFBF7` | 极纯净高光纸面 |
| **墨 · Editorial** | `line` | `#DFD9CC` | 细线边框与出版物分栏线 |
| **墨 · Editorial** | `ink` / `ink2` | `#1F1C18` / `#4A463F` | 主标题墨黑与次级正文灰 |
| **墨 · Editorial** | `accent` | `#1D4F7A` | 深普鲁士蓝品牌强调色 |
| **声 · Studio** | `canvas` | `#0B111C` | 深海夜色录音棚暗场（`oklch(0.135 0.008 250)`） |
| **声 · Studio** | `surface` | `#151D2B` | 暗场控件与玻璃质感表面 |
| **声 · Studio** | `ink` / `ink2` | `#F3EFE6` / `#9AA8BF` | 暖象牙白文字与冷灰副文 |
| **声 · Studio** | `accent` / `light` | `#F59E0B` / `#FBBF24` | 琥珀流金声波与聚焦微光 |

### 2.3 排版层级与 Q11 有效字高保障（原生 4K 像素）
| 层级 | 字体栈 | 4K 基准字号 | 折合 1080p | 占帧高比 | 说明 |
|---|---|---|---|---|---|
| 英文展示大标 | `Instrument Serif` | `144 – 192 px` | `72 – 96 px` | `6.7% – 8.9%` | 极简留白开场与品牌定格 |
| 中文主标 / 篇章标 | `Noto Serif SC` | `116 – 148 px` | `58 – 74 px` | `5.4% – 6.9%` | 远超 Q11 叙事字幕 ≥5.2% 基准 |
| 数据与功能指标 | `Plus Jakarta Sans` + `Noto Sans SC` | `68 – 96 px` | `34 – 48 px` | `3.1% – 4.4%` | 清晰醒目、绝无中间态模糊小字 |
| 电影旁白中文字幕 | `Noto Sans SC` (400/500) | `72 px` | `36 px` | `3.33%` | **无丑陋黑框胶囊**；暗场配暖白字 + 柔和底部渐隐暗幕，亮场配墨黑字 + 暖纸柔雾衬底 |
| 眉标 / 项目 URL | `JetBrains Mono` | `68 – 76 px` | `34 – 38 px` | `3.1% – 3.5%` | 满足 Q11 辅助文字与收尾 URL ≥3% 标准 |

### 2.4 运动语言与克制红线
- **唯一允许的三种核心运动**：
  1. **缓慢推进（Slow Dolly-in）**：`scale 1.00 → 1.055` 或 `PageCam4K zoom 1.00 → 1.36`，统一丝滑缓动 `cubic-bezier(0.22, 1, 0.36, 1)`。
  2. **平滑平移（Editorial Glide）**：水平 / 垂直大跨度优雅推镜，带轻微景深层差。
  3. **形变转场（View Transition Morph）**：暖纸与深海暗场间柔和光幕过渡、声波收敛入实机播放条、声波与墨迹丝滑形变融合为官方矢量 Logo。
- **严禁手法**：零闪白硬切、零群发扫光（Q4）、零手持抖动（Q3）、零逐拍画面震动（R4）、零廉价 3D 翻滚、零 `Math.random()` / `Date.now()`（全部使用固定种子 `mulberry32`）。
- **审美准则特例声明（遵循 `aesthetic-rules.md` 第 8 行）**：
  - **S1 配乐片种调整**：本片定位 Apple 极简静谧美学（`A QUIETER WAY TO LEARN.`），故有意识采用原创 Minimal Felt Piano + Warm Ambient 替代强鼓点电子舞曲；音效仍 100% 严格遵循 S1「禁用游戏提示音、只用真实物理世界拟音」。
  - **Q8 收尾形态调整**：本片结尾强调静默余韵与克制聚焦，故采用「声波×墨迹融合形变为官方 Logo + 4.7s 品牌呼吸定格 + 2.8s 纯净静默」，替代高能量卡片群飞合影。

---

## 三、五大幕帧级分镜表（60.000 s = 1,440 frames @ 24fps）

> 全部旁白分句帧与 SFX 峰值偏移已按实测 `promo-video/assets/audio/audio_manifest.json` 精准锁定（68.57 BPM · F Major / D Minor · 终极 `Fmaj9` 收束和弦落于 `52.95s / f1271` · `57.20s–60.00s` RMS `-120.0 dBFS` 绝对静默）。

| 幕次与时间窗 | 帧区间（24fps） | 镜头与画面设计 | 视觉标题（中英双语，与旁白互补零重影） | 中文旁白与音效设计（24fps 实测对齐） | 运镜 / 转场 / 停留预算 |
|---|---|---|---|---|---|
| **Act 1 · 纸墨序幕**<br>`0.0s – 8.0s` | `f0 – f192`<br>(`192f`) | **1A (`f0–f114`, 4.75s)**：AI 暖纸清晨自然光静物 `01_warm_paper_light.png` 极缓推进，纸面光影微尘呼吸；极细普鲁士蓝基准线展开，衬线大字轻柔落定并静止呼吸 >2s。<br>**1B (`f104–f192`, 3.67s)**：画面柔滑推入真实 4K **Editorial 暖纸首页真题库** `library-editorial.png`（纯净精装画框 + 今日学习总控台聚焦），奠定「零弹窗、纯本地离线」气质。 | 眉标：`VOX & INK · v0.5.0`<br>主标：`A QUIETER WAY TO LEARN.`<br>副标：`声墨四六级 · 全科真题桌面精研`<br>1B 标：`86 套历年听力 · 纯本地离线 · 零弹窗` | **VO seg1**（`f25–f139` / `1.05s–5.79s`）：<br>「备考四六级，不必充满噪音。把专注，还给纸墨与声音。」<br>**Music**：极简毡音钢琴稀疏单音（Fmaj7 / Cmaj9）。<br>**SFX**：`paper-slide.mp3`（target `f116` 首页推入）。 | 1A 缓慢推进 `1.00→1.058`，落定呼吸 `52f (2.17s)`；1B 平滑叠融推入正视画框。 |
| **Act 2 · 精听暗场**<br>`8.0s – 20.0s` | `f192 – f480`<br>(`288f`) | **2A (`f192–f286`, 3.92s)**：**招牌「进卷关灯」形变转场**——深海墨蓝暗幕如观影关灯般柔滑蔓延，切入 `02_dark_studio_amber.png` 录音棚微光静物，左侧保留胡桃木栅与琥珀光斑呼吸，右侧纯净墨海暗部浮现程序化琥珀流金声波。<br>**2B (`f274–f416`, 5.92s)**：琥珀声波柔滑收敛对齐至真实 4K **`player-studio.png`**（Studio 精听播放器 + 双语原文联动 + v0.5.0 逐句跟读 ShadowingBar），轻微优雅侧角缓慢回正推进聚焦声波与高亮句。<br>**2C (`f404–f480`, 3.17s)**：平滑水平移镜展示 **`section-drill-studio.png`**（Section A/B/C 听力专项工作台与讲座时间轴速记板）。 | 2A：`STUDIO CONSOLE`<br>中文：`声 · 录音棚暗场 / 沉浸精听空间`<br>2B：`声波与原文 逐句联动`<br>指标：`86 套` · `A–B 循环` · `逐句跟读`<br>2C：`SECTION A / B / C`<br>副注：`645 篇听力专项与学术讲座速记板` | **VO seg2**（`f221–f445` / `9.20s–18.55s`）：<br>「进入精听暗场，光线自然沉静。八十六套历年真题，声波与双语原文逐句联动，支持单句循环与跟读对比。」<br>**Music**：8.0s 叠入深邃低通 Ambient Sub-Pad。<br>**SFX**：`switch-light.mp3`（target `f193` 关灯开关）、`amber-wave-pulse.mp3`（target `f214` 琥珀声波）、`air-woosh-quick.mp3`（target `f416` 水平推镜）。 | 2A 径向暗场 Morph `22f`；2B `PageCam4K` 侧角 `4.5°→0°` 回正推近；2C 正视平滑水平推镜。 |
| **Act 3 · 纸墨阅读**<br>`20.0s – 32.0s` | `f480 – f768`<br>(`288f`) | **3A (`f480–f542`, 2.58s)**：**纸页回暖转场**——暖白光影如翻开书页般向右展开，呈现 `03_editorial_ink_desk.png`（棉纸与左下普鲁士蓝水墨静物），右上方大面积干净棉纸留白呈现出版物大字。<br>**3B (`f532–f670`, 5.75s)**：真实 4K **`reading-split.png`**（147 套左文右题双栏阅读 + 真实离线划词查词浮卡）平滑推入，左侧出版物大留白排版，右侧先全景后缓慢推进（`zoom 1.00→1.46`）聚焦离线查词浮卡细节。<br>**3C (`f658–f768`, 4.58s)**：柔和叠化至 **`reading-annotated.png`**（4 色文本高亮批注 / 圈点状态），缓慢水平微推扫过高亮重点与解析，展现纸墨沉浸研读体验。 | 3A：`EDITORIAL PAPER`<br>中文：`墨 · 出版级纸墨阅读`<br>3B：`双栏精读 离线瞬查`<br>指标：`147 套` · `64,500 离线词条`<br>3C：`ANNOTATIONS & TRANSLATION`<br>副注：`4 色跨模块批注 · 逐段双语译文` | **VO seg3**（`f504–f725` / `21.00s–30.23s`）：<br>「回到纸墨之间。一百四十七套真题双栏精读，六万四千词条离线瞬查，四色批注沉淀每一次思考。」<br>**Music**：20.0s 钢琴高音区清澈回归 + 柔和弦乐气垫。<br>**SFX**：`paper-page-turn.mp3`（target `f482` 翻页回暖）、`air-woosh-quick.mp3`（target `f604` 查词聚焦）、`marker-pen-line.mp3`（target `f672` 荧光笔轻划）。 | 3A 书页式柔和擦除 `20f`；3B `PageCam4K` 原生 4K 推近查词浮卡；3C 柔滑叠化 + 缓慢水平巡航。 |
| **Act 4 · 全科闭环**<br>`32.0s – 46.0s` | `f768 – f1104`<br>(`336f`) | 4 段严丝合缝贴合旁白分句的 Apple 发布会功能展廊：<br>**4A (`f768–f858`, 3.75s) · 写译与扫码 OCR**：暖纸空间展示 **`writing-ocr.png`**（158 套写译工作台 + 手机局域网扫码秒拍手写答题纸弹窗），随后丝滑切入 **`writing-feedback.png`**（AI 估算分 `88.5/106.5` 与逐句红笔批改诊断；`writing-studio.png` 归档于素材库）。<br>**4B (`f850–f918`, 2.83s) · 考纲词书**：平滑横向移镜至 **`vocab-wordbook.png`**（8,170 核心词条与短语 + 4 档 SRS 曲线）。<br>**4C (`f910–f972`, 2.58s) · 710 全真模考**：柔和暗场过渡进入 **`mock-exam-studio.png`**（两张答题卡硬限时考场）。<br>**4D (`f964–f1104`, 5.83s) · 统计雷达与考期计划**：柔和回暖展现 **`stats-radar.png`**（ECharts 四维雷达）与 **`study-plan-card.png`**（v0.5.0 今日计划卡片）优雅错落双画布景深，完成全科闭环定格。 | 4A：`158 套写译 / 扫码手写批改`<br>副注：`手机局域网秒拍 · AI 卷面诊断`<br>4B：`8,170 考纲核心词`<br>副注：`4 档记忆曲线 · 多源自然发音`<br>4C：`MOCK EXAM · 710`<br>副注：`全真整卷硬限时考场 · 15s 断点续考`<br>4D：`四维能力诊断 × v0.5.0 考期倒推计划` | **VO seg4**（`f787–f1073` / `32.80s–44.73s`）：<br>「从一百五十八套写译与手写批改，到八千余条考纲词书记忆；从七百一十分全真模考，到四维能力诊断与考期计划，构成完整的四六级学习闭环。」<br>**Music**：大提琴长音与柔和弦乐渐进堆叠，42–45s 达克制情感峰值。<br>**SFX**：`pen-write-paper.mp3`（target `f794`）、`camera-lens-shutter.mp3`（target `f816`）、`paper-slide.mp3`（target `f856`）、`switch-light.mp3`（target `f912`）、`air-woosh-quick.mp3`（target `f966`）。 | 全程正视为主（Q6 可读性优先），子镜边界毫秒级严贴旁白分句，4D 闭环留足 5.8s 从容呼吸。 |
| **Act 5 · 声墨归一**<br>`46.0s – 60.0s` | `f1104 – f1440`<br>(`336f`) | **5A (`f1104–f1194`, 3.75s) · 声波与墨迹融合**：画面暗化为深邃诗意微距空间 **`04_vox_ink_fusion.png`**（普鲁士蓝墨迹与琥珀金色声波光丝优雅交汇），叠合矢量形变动画——左翼宣纸墨线与右翼 5 根琥珀声波条缓缓聚拢、形变落入官方矢量圆角方章 Logo。<br>**5B (`f1182–f1373`, 7.96s) · 品牌定格呼吸**：背景如晨光散开般极柔滑过渡至极致洁净的 **暖纸白 `#F8F5EE`**；中央依次落定：官方矢量方章 Logo、`VOX & INK`、`声墨四六级`、`A QUIETER WAY TO LEARN.`、细分割线与 `github.com/Valourman/vox-ink-cet`、`v0.5.0 · Windows · macOS · Linux · MIT Open Source`；URL 落点精准呼应 `f1271 (52.95s)` 终极 `Fmaj9` 滚奏和弦。<br>**5C (`f1373–f1440`, 2.80s) · 纯净静默**：音乐于 `57.20s` 完全衰减至 `-120 dBFS`，画面保持克制温润的品牌静定直至 `60.00s`。 | 5A 概念标：<br>`VOX  ×  INK`<br>5B 终极定格：<br>官方 Logo<br>`VOX & INK`<br>`声墨四六级`<br>`A QUIETER WAY TO LEARN.`<br>`github.com/Valourman/vox-ink-cet`<br>`v0.5.0 · Windows · macOS · Linux · MIT Open Source` | **VO seg5**（`f1133–f1266` / `47.20s–52.75s`）：<br>「听清每一句，写好每一笔。声墨四六级，更安静的学习方式。」<br>**Music**：46.0s 弦乐退潮，单架毡音钢琴于 `52.95s (f1271)` 弹下悠长 `Fmaj9` 收束和弦，57.15s 前自然衰减完毕；**57.20s–60.00s 绝对静默**。<br>**SFX**：`shimmer-sparkle-sweep.mp3`（target `f1188` 声墨汇聚成章）。 | 5A 矢量路径形变汇聚；5B 深墨→暖纸白柔滑光融 `30f`；5B–5C 总计 7.0s 品牌静止呼吸与静默收束（远超 R1）。 |

---

## 四、镜头素材清单与来源标注

### 4.1 真实 4K 实机界面截图（`capture-engineer` 采集自 v0.5.0，100% 真实无篡改）
| 文件路径（`public/textures/`） | 分辨率 | 对应幕次 | 展示真实产品能力 |
|---|---|---|---|
| `library-editorial.png` + `library-hero-card.png` | `3840×2160` + cutout | Act 1B | Editorial 暖纸真题库 + 今日学习总控台 |
| `player-studio.png` | `3840×2160` | Act 2B | Studio 暗场精听播放器 + 声波原文联动 + v0.5.0 逐句跟读 ShadowingBar |
| `section-drill-studio.png` | `3840×2160` | Act 2C | Section A/B/C 听力专项工作台与时间轴速记板 |
| `reading-split.png` | `3840×2160` | Act 3B | 147 套阅读双栏 + 真实离线划词查词浮卡 |
| `reading-annotated.png` | `3840×2160` | Act 3C | 4 色文本高亮批注 / 圈点画笔状态 |
| `writing-studio.png` / `writing-ocr.png` / `writing-feedback.png` / `writing-qr-card.png` | `3840×2160` + cutout | Act 4A | 158 套写译工作台 + 局域网扫码手写 OCR + AI 批改诊断 |
| `vocab-wordbook.png` | `3840×2160` | Act 4B | 8,170 考纲词书与 SRS 词汇中心 |
| `mock-exam-studio.png` | `3840×2160` | Act 4C | 710 分全真模考暗场考场界面 |
| `stats-radar.png` + `radar-cutout.png` | `3840×2160` + cutout | Act 4D | ECharts 四维能力雷达图与活跃趋势 |
| `study-plan.png` | `3840×2160` | Act 4D | v0.5.0 考期倒推「今日计划」抽屉与三项量化任务卡 |

### 4.2 AI 物理材质电影氛围素材（`ambient-artist` 生成，零文字、零伪 UI）
| 文件路径（`public/ambient/`） | 对应幕次 | 视觉用途与构图留白 |
|---|---|---|
| `01_warm_paper_light.png` | Act 1A | 手工棉纸与清晨自然窗影，大面积柔和留白承载极简开场字标 |
| `02_dark_studio_amber.png` | Act 2A | 深海暗场哑光声学材质与琥珀微光，承载「进卷关灯」声波引入 |
| `03_editorial_ink_desk.png` | Act 3A | 暖白棉纸与普鲁士蓝水墨静物，作为纸墨世界柔和过场 |
| `04_vox_ink_fusion.png` | Act 5A | 普鲁士蓝墨迹与琥珀金声波光丝微距交汇，引出官方矢量 Logo |

### 4.3 官方品牌矢量与离线字体资产
- 官方 Logo：`public/brand/icon.svg`、`public/brand/icon.png`（源自仓库 `resources/icon.svg`）。
- 10 款全本地离线字体（`public/fonts/`）：`Instrument Serif` (normal/italic)、`Newsreader` (400/italic/600)、`Plus Jakarta Sans` (wght normal/italic)、`JetBrains Mono` (wght)、`Noto Serif SC` (VF)、`Noto Sans SC` (VF)。

### 4.4 音频与旁白资产（`audio-designer` 制作，48kHz Stereo）
- 原创配乐：`public/audio/bgm_minimal_piano.mp3`（带旁白闪避）、`bgm_minimal_piano_raw.mp3`（60.000s，57.2s–60.0s 纯净静默）。
- 专业中文旁白：`public/audio/vo_full.mp3` 及分幕 `vo_seg1.mp3` – `vo_seg5.mp3`（`zh-CN-YunyangNeural` 沉稳知性男声 + 广播级母带精修）。
- 真实物理拟音（`public/audio/sfx/`）：`paper-page-turn.mp3`、`paper-slide.mp3`、`switch-light.mp3`、`pen-write-paper.mp3`、`marker-pen-line.mp3`、`shimmer-sparkle-sweep.mp3`、`swoosh-slow.mp3`、`air-woosh-quick.mp3`、`camera-lens-shutter.mp3`、`amber-wave-pulse.mp3`。
- 精确时间轴清单：`public/audio/audio_manifest.json`（含分句 24fps 字幕起止帧与实测 SFX 峰值偏移）。

---

## 五、完整中英双语视觉文案与专业中文旁白稿

### 5.1 专业中文旁白全文（总时长 ~42s 有效人声 + 18s 呼吸与收束静默）
1. **Act 1（0–8s）**：> 备考四六级，不必充满噪音。把专注，还给纸墨与声音。
2. **Act 2（8–20s）**：> 进入精听暗场，光线自然沉静。八十六套历年真题，声波与双语原文逐句联动，支持单句循环与跟读对比。
3. **Act 3（20–32s）**：> 回到纸墨之间。一百四十七套真题双栏精读，六万四千词条离线瞬查，四色批注沉淀每一次思考。
4. **Act 4（32–46s）**：> 从一百五十八套写译与手写批改，到八千余条考纲词书记忆；从七百一十分全真模考，到四维能力诊断与考期计划，构成完整的四六级学习闭环。
5. **Act 5（46–60s）**：> 听清每一句，写好每一笔。声墨四六级，更安静的学习方式。

### 5.2 极简中英视觉主标一览（与旁白字幕互补零重复）
- **Opening**：`A QUIETER WAY TO LEARN.` / `声墨四六级 · 全科真题桌面精研`
- **Act 2 Studio**：`STUDIO CONSOLE` · `声 · 录音棚暗场 / 沉浸精听空间` / `声波与原文 逐句联动` / `SECTION A / B / C`
- **Act 3 Editorial**：`EDITORIAL PAPER` · `墨 · 出版级纸墨阅读` / `双栏精读 离线瞬查` / `4 色跨模块批注 · 逐段双语译文`
- **Act 4 Workflow**：`158 套写译 · 扫码手写批改` → `8,170 考纲核心词 · 4 档记忆曲线` → `MOCK EXAM · 710` → `四维能力诊断 × v0.5.0 考期倒推计划`
- **Finale**：`VOX × INK` → **`VOX & INK`** / `声墨四六级` / `A QUIETER WAY TO LEARN.` / `github.com/Valourman/vox-ink-cet`
