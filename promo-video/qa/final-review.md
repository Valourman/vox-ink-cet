# 声墨四六级 · Vox & Ink v0.5.0 — 60s 4K 宣传片独立终检报告

> **审查角色**：`qa-verifier`（独立只读质量与真实性审查官）  
> **审查基准**：`video-shotcraft/references/final-review.md`、`aesthetic-rules.md`、终检核心验收清单、主仓库 `README.md` 与 `CHANGELOG.md`（v0.5.0 唯一事实源）  
> **审查轮次**：Round 1（2026-12-19，检出 2 项 Blocker + 2 项建议项） → **Round 2 复验（2026-12-19，全部闭环）**  
> **最终结论**：**PASS（全部通过，准予正式交付与主仓库发布同步）**

---

## 一、自动化技术指标终检结果（Round 2 实测 · ffprobe + ffmpeg + Python PCM）

### 1.1 三版成片容器与音视频流规格

| 指标 | `promo_vox_ink_4k.mp4` | `promo_vox_ink_1080p.mp4` | `promo_vox_ink_1080p_nobgm.mp4` | 验收标准 | 判定 |
|---|---:|---:|---:|---|---|
| 文件体积 | `80.93 MB` | `32.12 MB` | `31.63 MB` | 非空完整 | ✓ |
| 分辨率 / 宽高比 | `3840×2160` (`16:9`) | `1920×1080` (`16:9`) | `1920×1080` (`16:9`) | 4K / 1080p `16:9` | ✓ |
| 帧率 (`r_frame_rate` / `avg`) | `24/1` / `24/1` | `24/1` / `24/1` | `24/1` / `24/1` | 严格 `24/1` | ✓ |
| 视频总帧数 (`nb_frames`) | `1440` | `1440` | `1440` | 严格 `1440` 帧 | ✓ |
| 视频流时长 / 容器时长 | `60.000s` / `60.053s` | `60.000s` / `60.053s` | `60.000s` / `60.053s` | `60.0s ± 0.1s` | ✓ |
| 像素格式 / FastStart | `yuv420p` / `true` | `yuv420p` / `true` | `yuv420p` / `true` | `yuv420p` + faststart | ✓ |
| 音频规格 | `AAC 48kHz Stereo 253k` | `AAC 48kHz Stereo 253k` | `AAC 48kHz Stereo 186k` | `48kHz` 立体声 | ✓ |
| 1080p vs nobgm 视频流 MD5 | — | `222fbf5803f0413f5b24c462cc6216e3` | `222fbf5803f0413f5b24c462cc6216e3` | A8 逐帧字节一致 | **✓（已闭环）** |

### 1.2 音频响度、削波、结尾静默与 VO/BGM 分离度实测

- **无削波与母带响度**：
  - `promo_vox_ink_4k.mp4`：`volumedetect` `max_volume = -0.9 dBFS`（≤ `-0.3 dBFS` ✓），`mean_volume = -20.1 dBFS`；双声道 PCM 峰值 `L = -1.26 dBFS / R = -0.85 dBFS`（`clip = 0`）；EBU R128 综合响度 **`-16.7 LUFS`**，True Peak **`-0.8 dBFS`**。
  - `promo_vox_ink_1080p_nobgm.mp4`：`volumedetect` `max_volume = -2.1 dBFS`，双声道峰值 `L = -2.27 / R = -2.09 dBFS`（`clip = 0` ✓）。
- **结尾收束与静默检验**：
  - `52.8s–57.2s`（终极 `Fmaj9` 钢琴余韵衰减段）：RMS `-22.82 dBFS` / Peak `-6.22 dBFS`（平滑收束）。
  - `57.2s–60.0s` 与 `57.5s–60.0s`：`volumedetect` 测得 **`-91.0 dBFS`**，浮点 PCM 实测 **`-120.0 dBFS` 绝对纯净静默**（✓）。
- **旁白清晰度与 BGM 闪避分离度（5 段实测）**：
  - Act 1 (`seg1`): VO+SFX `-16.86 dB` vs BGM `-27.55 dB`（人声领先 **`+10.69 dB`**）
  - Act 2 (`seg2`): VO+SFX `-16.71 dB` vs BGM `-28.10 dB`（人声领先 **`+11.39 dB`**）
  - Act 3 (`seg3`): VO+SFX `-17.03 dB` vs BGM `-24.80 dB`（人声领先 **`+7.76 dB`**）
  - Act 4 (`seg4`): VO+SFX `-16.87 dB` vs BGM `-23.38 dB`（人声领先 **`+6.51 dB`**）
  - Act 5 (`seg5`): VO+SFX `-17.14 dB` vs BGM `-30.80 dB`（人声领先 **`+13.66 dB`**）
  - 结论：旁白清晰温暖无破音，BGM 侧链闪避合理，绝不盖过旁白（✓）。

### 1.3 独立音画同步（S5/A9）与 SFX 可闻性（A6）实测

- **5 段中文旁白（`vo_seg1`–`vo_seg5`）**：实测相对字幕时间轴偏移统一为 **`+1.00 ms`（`+0.024 frames @ 24fps`）**，NCC `0.979–1.000`（远优于 ≤ 2 帧红线 ✓）。
- **全部物理拟音（SFX）独立残差实测**：全 13 条 NCC `0.922–1.000`，同步误差统一为 **`+0.02f ~ +0.03f`（约 `1 ms`）**，峰值 `-11.0 ~ -16.1 dBFS`，全部为真实物理材质拟音、零合成游戏提示音、零长尾越界（A5/A6/A7/A9/S1/S5 ✓）。

---

## 二、Round 1 → Round 2 缺陷闭环复验记录

| 编号 | Round 1 检出问题 | Round 2 实测复验结果 | 状态 |
|---|---|---|---|
| **Blocker #1** | `promo_vox_ink_1080p_nobgm.mp4` 丢失 3 帧（`nb_frames=1437`, `video.duration=59.875s`），与 1080p 主版视频流 MD5 不一致 | 重测 `nb_frames=1440`, `video.duration=60.000s`, `format_duration=60.053s`；与 `1080p` 视频流 MD5 同为 `222fbf5803f0413f5b24c462cc6216e3`（100% 字节级一致），尾段静默 `-91.0 / -120.0 dBFS` | **✓ 已闭环** |
| **Blocker #2** | 5 处暖纸整页在 `UIFrame4K` 内做 `zoom: 1.0 → 1.03~1.04` 导致左侧导航栏被画框裁切半字（`f0148 / f0572 / f0706 / f0798 / f0884`） | 从 Round 2 成片重新抽帧并逐张 `read_file` 肉眼复验：`f0148`、`f0572`、`f0706`、`f0798`、`f0884` 左侧栏「真题备考 / 巩固复盘 / 数据与工具 / Ctrl+K 快速搜卷」及右侧滚动条 100% 完整零裁切，推进感平滑移至外层画框 | **✓ 已闭环** |
| **优化 #1** | Q11 底部元信息（`46px`）与 Act 4D `v0.5.0 · DAILY STUDY PLAN`（`44px`）偏小 | 实测 `f1056`（`54px`）与 `crop_f1340`（`56px / #59534A`）清晰协调、小窗易读 | **✓ 已闭环** |
| **优化 #2** | B2 `storyboard.md` 第 78 行 Act 4A 文案与实际成片素材顺序微差 | 核读 `storyboard.md` L78 已准确更新为 `writing-ocr.png → writing-feedback.png`（`writing-studio.png` 归档于素材库），100% 对齐 | **✓ 已闭环** |

---

## 三、全片 24 帧视觉审片与 1:1 4K 锐度核验

- 已从 Round 2 `promo_vox_ink_4k.mp4` 重新抽取 24 张覆盖全片 5 大幕（0–8s / 8–20s / 20–32s / 32–46s / 46–60s）的关键帧，更新生成 **[`promo-video/qa/contact-sheet-v5.png`](./contact-sheet-v5.png)**。
- 已肉眼审阅全部核心单帧与 7 张 **1:1 4K 原像素局部裁切放大图**（含 `f0036` 开场字标、`f0366` Studio 声波与 v0.5.0 ShadowingBar、`f0634` `conventionally` 离线查词浮卡、`f0706` 4 色高亮批注、`f0832` AI 估算分批改、`f1056` 四维能力雷达 × 今日备考计划、`f1340` 品牌定格与 GitHub 地址），全部锋利如印刷品、零糊字、零黑框字幕条、零遮挡。

---

## 四、逐项独立检查表（按 `final-review.md` 与 `aesthetic-rules.md` 编号）

- **P1–P4 ✓** 产品定位、核心卖点、功能优先级、设计执行与 v0.5.0 事实源 100% 对齐，零虚构功能与夸大宣称。
- **F1–F3 ✓** 全科核心能力（86 套真题听力与 v0.5.0 逐句跟读、645 篇 Section A/B/C 专项讲座速记、147 套阅读双栏/4,410 题与 4 色批注、6.45 万离线划词、158 套写译扫码 OCR 与 AI 批改、8,170 考纲词书与 SRS、710 分全真模考、ECharts 四维雷达与 v0.5.0 考期倒推计划）均有清晰专属实机镜头，无重复信息。
- **V1–V4 ✓** 完美呈现 `A QUIETER WAY TO LEARN.` Apple 发布会极简克制美学（暖纸白 `#F8F5EE` / 墨黑 `#1F1C18` & `#0B111C` / 琥珀金 `#F59E0B` / 普鲁士蓝 `#1D4F7A`），缓慢推进、平滑平移与 View Transition Morph 转场丝滑克制，零教培感/廉价模板感/丑陋黑框字幕。
- **B1–B4 ✓** 五大幕时间轴、素材与分镜文档 100% 一致；开头标题静止呼吸 `1.83s`（≥1s），结尾品牌定格完全静止 `6.67s`（`f1320→f1390` 帧差 `mean=0.000, p99=0.0`，远超 R1）。
- **D1–D5 ✓** 全部 UI 均来自打包版 `VoxInk.exe v0.5.0` 实机 4K 截图；4 张 AI 物理材质氛围图经核验**零文字/零乱码/零伪影**；品牌名（`VOX & INK` / `声墨四六级`）、数据口径与开源地址（`github.com/Valourman/vox-ink-cet`）100% 精准；零 API Key 与个人隐私泄露（`f0798` 仅含不可公网路由的内网扫码演示 IP `172.31.69.137` / `198.18.0.1`）。
- **A1–A9 / R1–R4 / S1–S5 ✓** 原创 Minimal Felt Piano + Warm Analog Ambient（已在 `storyboard.md`/`README.md` 规范声明 S1 与 Q8 静谧美学特例）、VO 清晰度、13 条真实物理 SFX 同步误差 `~1ms`、`57.2–60.0s` `-120 dBFS` 静默、无 BGM 版逐帧字节级一致全部满分通过。
- **Q1–Q11 ✓** 原生 4K 坐标 + `PageCam4K` CSS `zoom` 零糊字，零非意图抖动，零群发扫光，零边缘半字裁切，全工程零 `Math.random()` / `Date.now()` 调用（`tsc --noEmit` 0 errors），480px 小窗模拟可读性良好。
- **交付完整性 ✓** `promo_vox_ink_4k.mp4`、`promo_vox_ink_1080p.mp4`、`promo_vox_ink_1080p_nobgm.mp4`、`storyboard.md`、`README.md`、`assets/`、`project/`（含 `workbench.ts`）、`qa/contact-sheet-v5.png` 与 `qa/final-review.md` 全部就位且非空。

---

## 五、最终放行结论

- **必须修复项**：0 项（Round 1 全部 2 项 Blocker 已复验闭环）
- **建议优化项**：0 项（Round 1 全部 2 项优化已一并闭环）
- **无法验证项**：0 项
- **主仓库同步复核（PASS）**：已独立核验 `docs/media/promo-preview.gif`（`960×540 @ 10fps`, `11.90s`, `119 帧`, `7.92 MB`，抽帧肉眼确认清晰无花屏）、主仓库 `README.md`（L37–L50 已对齐 v0.5.0 60s 4K 24fps 宣传片与有效链接）及 `.gitignore`（重型渲染/采集缓存均已干净隔离）。
- **最终结论**：全套成片、工程交付物与主仓库文档 100% 通过独立终检，正式结项。
