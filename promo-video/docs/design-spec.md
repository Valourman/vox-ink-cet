# 「声墨四六级 · Vox & Ink v0.4.2」宣传片设计规范（Design Spec）

> **定位**：Apple Keynote × 现代出版物（Linear / Craft 级克制高级感）
> **成片规格**：1920×1080 @ **60fps**，**2880 frames = 48.0s**（画面时间轴基于 100.00 BPM 拍表；BGM 对齐 124.00 BPM 关键 Drop 节点）
> **BGM**：`audio/bgm-vox-ink-v3.mp3`（Mixkit 商业级 Tech-House *Deep Urban* 三段精密剪辑 + 11 个真实录音室 Foley/电影级拟音）

---

## 1. 双场色彩 Tokens（`src/theme.ts`）

严格对齐主应用 `src/renderer/src/styles/index.css`：

| 场域 | 适用场景 | Canvas | Surface | Line | Ink | Accent |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Editorial（暖纸）** | Act 1 序幕、Act 2 真题库、Act 3 阅读与词典、Act 4 写译前半、Act 5 定格 | `#F8F5EE` | `#FDFBF7` | `#DFD9CC` | `#1F1C18` | `#1D4F7A`（群青） |
| **Studio（深海暗场）** | Act 2 进卷关灯播放器、Section A/B/C 专项、Act 4 710 模考与雷达 | `#0B111C` | `#151D2B` | `#263144` | `#F3EFE6` | `#F59E0B`（琥珀） |
| **Dark Ink（深墨）** | Act 5 效率工艺快切（Ctrl+K / Alt+P / 混音器） | `#13110E` | `#1D1A16` | `#36312A` | `#EFEBE2` | `#6BA6E8` |

---

## 2. 字体栈与离线加载（`src/fonts.css` & `src/lib/loadFonts.ts`）

全工程 100% 离线 `FontFace` + `staticFile` + `delayRender` 门控加载，零远程请求、零闪烁：

- **中文出版主标**：`FONTS.serifCN` — `'Noto Serif SC'`（`fonts/NotoSerifSC-VF.ttf`，weight `200 900`）
- **英文展示斜体**：`FONTS.display` — `'Instrument Serif'`（regular + italic `.woff2`）
- **正文/引文衬线**：`FONTS.serif` — `'Newsreader'`（400/italic/600 `.woff2`）
- **无衬线 UI/说明**：`FONTS.sans` — `'Plus Jakarta Sans'`（`.woff2`）+ `'Noto Sans SC'`（`fonts/NotoSansSC-VF.ttf`，weight `100 900`）
- **等宽数字/键位**：`FONTS.mono` — `'JetBrains Mono'`（`.woff2`）

---

## 3. 5 幕 8 镜唯一时间轴（`src/timeline.ts`）

基准：`FPS = 60`，`BASE_FPS = 30`，`FPS_SCALE = 2`，`BPM = 100`，`FRAMES_PER_BEAT = 36`，`TOTAL_FRAMES = 2880`。

| 幕次 | Shot ID | 拍号 | 帧区间（@60fps） | 时长 | 场域 | 归属 | 核心叙事 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Act 1 | `S1_OpeningManifesto` | B0–B10 | 0–360 | 6.0s | `editorial` | `scenes-act12` | 极简纸墨序幕：「把四六级备考，还给纸墨与声音。」+ 纯本地离线 · 零广告 · MIT 全开源 |
| Act 2 | `S2_LibrarySpotlight` | B10–B18 | 360–648 | 4.8s | `editorial` | `scenes-act12` | 86 套真题库 Editorial 聚光推进 |
| Act 2 | `S3_LightsOffStudio` | B18–B29 | 648–1044 | 6.6s | `studio` | `scenes-act12` | **Slam #1 (B18/f648)**：「进卷关灯」暖纸切 Studio 暗场精听播放器 |
| Act 2 | `S4_SectionDrill` | B29–B37 | 1044–1332 | 4.8s | `studio` | `scenes-act12` | v0.4.2 Section A/B/C 听力专项精听工作台 |
| Act 3 | `S5_ReadingAndLexicon` | B37–B53 | 1332–1908 | 9.6s | `editorial` | `scenes-act35` | 切回暖纸：147 套阅读双栏 + 4 色批注 + 6.45 万离线词典 / 8,170 考纲词 |
| Act 4 | `S6_WritingAndMock710` | B53–B67 | 1908–2412 | 8.4s | `studio` | `scenes-act35` | 152 套写译手写扫码 AI 诊断 → **Slam #2 (B59/f2124)** 切入 710 数字滚动与四维雷达 |
| Act 5 | `S7_CraftDetails` | B67–B72 | 2412–2592 | 3.0s | `darkInk` | `scenes-act35` | Ctrl+K 全科瞬搜 / Alt+P 画笔 / 环境白噪音混音器 3 拍工艺快切 |
| Act 5 | `S8_KeynoteFinale` | B72–B80 | 2592–2880 | 4.8s | `editorial` | `scenes-act35` | **Slam #3 (B72/f2592)**：Keynote 品牌定格（末尾 ≥2.5s 纯净静止呼吸） |

---

## 4. 高质感基础组件 API（`src/lib/`）

- **`PageCam.tsx`**：2.5D 摄像机，3D 模式保留 CSS `zoom` 布局级放大（Q2 抗模糊链路，禁止 GPU `transform: scale` 放大糊字）。
- **`EditorialCard.tsx`**：独立大留白出版级字卡（思源宋体主标 `70px` + `Instrument Serif` 斜体 `42px` + 1px 细线 + 确定性 SVG 纸张颗粒）。
- **`DeviceFrame.tsx`**：极简无干扰悬浮窗口框（超柔和多层物理投影 + 1px 玻璃高光边，无假浏览器红绿灯）。
- **`MicroEyebrow.tsx`**：实机留白区极简 1px 细线眉标（主文字 `56px` / kicker `32px`，绝不压盖 UI 核心区）。
- **`DigitRoll.tsx` / `FlashCut.tsx` / `helpers/motion.ts` / `helpers/rand.ts`**：全工程严格确定性，禁止 `Math.random()` / `Date.now()`。

---

## 5. 高级感禁令清单（对应审美准则 Q1–Q11 / R1–R4 / S1–S5）

1. **彻底取消底部黑框字幕胶囊**：已删除 `Caption.tsx`，改用独立大留白字卡（`EditorialCard`）与实机留白区极简眉标（`MicroEyebrow`）。
2. **禁止假 REC 胶囊与多余 UI 遮挡**：S3 进卷关灯严禁叠加假录制角标或遮挡真实界面。
3. **禁止 3D 糊字链路（Q2）**：3D 透视放大必须通过 `PageCam` 的 CSS `zoom` 路径实现，纹理源 ≥ 2x（3840×2160）。
4. **禁止不可读的中间态小字（Q11）**：所有“要读”的主标/眉标文字有效像素高度 ≥ 56px，辅助文字/URL/kicker ≥ 32px。
5. **禁止群发泛光与廉价抖动（Q3 / Q4 / R4）**：无手持相机噪声抖动；全片全画面级冲击 ≤ 3 处（B18 / B59 / B72，间隔 ≥ 16 拍）；光效必须裁入圆角内。
6. **禁止随机与非确定性**：严禁 `Math.random()` 与 `Date.now()`，全部使用 `helpers/rand.ts` 的 `mulberry32`。
7. **禁止泄露敏感信息（Q1）**：严禁设置页 / API Key / 真实隐私入镜。
8. **禁止游戏提示音色（S1）**：全部采用物理声学拟音与现代电子×原声配乐。
