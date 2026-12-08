# 动效语言与全应用动画审计清单

> 最后更新：2026-12-08（对应 `v0.4.1`）｜对应源码：`src/renderer/src/styles/index.css`、`src/renderer/src/App.tsx`、`src/renderer/src/hooks/useThemeTransition.ts`、`src/renderer/src/components/ui/` 及各业务页面。  
> 核心原则：**动效服务于空间理解、即时状态反馈与专注仪式感；作答、计时与连续输入期间周边界面保持绝对静止。**

---

## 1. 动效时长与缓动 Token

| Token | 数值 | 语义与使用边界 |
|---|---|---|
| `--dur-instant` | `80ms` | 按钮/选项按压微缩、极短退场（`vt-main-out`） |
| `--dur-fast` | `150ms` | 常规交互反馈（`Button`/`IconButton`、`Switch`、`Popover`/`Tooltip`、`Toast` 退场、纸卡微抬、筛选重排） |
| `--dur-base` | `240ms` | 原生 `<dialog>` 进退场、`.rise` 入场、`ProgressRing` 环形进度、侧栏折叠过渡 |
| `--dur-slow` | `380ms` | 明暗主题切换圆形扩散 View Transition |
| `--dur-cinematic` | `520ms` | 招牌时刻 #1「进卷关灯 / 出卷开灯」、招牌时刻 #3「成绩单总分 count-up」 |
| `--ease-standard` | `cubic-bezier(0.22, 0.61, 0.36, 1)` | 标准自然减速入场与交互过渡 |
| `--ease-snappy` | `cubic-bezier(0.23, 1, 0.32, 1)` | 高响应强 ease-out（用于分段滑动底托、卡片入场、折叠展开、方向性 Tab 切换） |
| `--ease-emphasized` | `cubic-bezier(0.16, 1, 0.3, 1)` | 主题扩散、共享标题 morph、基准线展开 |
| `--ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` | 弹层退场、Toast 消失、旧视图淡出 |

---

## 2. 全应用动效清单（含用途说明与降级策略）

### 2.1 宏观转场与招牌时刻（View Transitions & rAF）

| 动效名称 / 位置 | 触发条件 | 动效属性 | 时长 / 缓动 | 用途说明（服务于学习） | `prefers-reduced-motion: reduce` 降级 |
|---|---|---|---|---|---|
| 常规方向性 Tab 切换<br>(`App.tsx:navigateTab`, `view-transition.ts`, `index.css`) | 点击侧栏导航或 `Ctrl+1..9` | `opacity` + 沿侧栏顺序的上下方向位移 `±10px`（`data-vt-dir="forward" \| "backward"`，锁定顶栏与侧栏） | `100ms` 出 / `190ms` 入 (`--ease-snappy`) | 建立清晰的空间上下层级感知，同时保持导航锚点 0 闪烁 | 取消位移，保留 `80ms` / `150ms` 纯淡切 |
| 子模式深入/返回转场<br>(`TopicDrillPage` / `ReadingLibraryPage` / `WrongBookPage` / `VocabPage` / `WritingTranslationPage` / `DrillPage` / `SectionDrillSessionPage`) | 进入或退出刷题、阅读工作台、专项精听、错题复习、记忆卡复习、写作工作台 | `push`：旧视图微缩退场 + 新视图轻升入场；`pop`：反向平滑返回 | `130ms` 出 / `220–230ms` 入 (`--ease-emphasized` / `--ease-snappy`) | 消除列表页 ↔ 沉浸练习工作区之间的硬切跳变 | 跳过缩放与位移，仅极短淡切 |
| **#1 进卷关灯 / 出卷开灯**<br>(`App.tsx` / `PlayerPage.tsx`, `index.css`) | 从真题库进入播放器、交卷揭晓成绩单、回原卷精听复盘或退出返回 | 共享 `vt-paper-title` morph + `root` 透明度切换 + `.studio-lightoff-rule` `scaleX(0->1)` | `520ms` (`--dur-cinematic` / `--ease-emphasized`) | 用视觉「关灯 / 开灯」区隔「翻阅检索 / 成绩单」与「沉浸精听」心智状态 | 跳过 morph 与 `scaleX`，改为 `150ms` 纯淡入淡出 |
| 筛选网格重排<br>(`PaperLibraryPage.tsx`, `index.css`) | 切换级别/年份/状态筛选 | `paper-catalog` 视图淡切 | `150ms` (`--dur-fast`) | 让筛选后套卷数量变化平滑可感知，不刺眼 | 缩短为纯淡入切换 |
| **#3 成绩单总分 Count-up**<br>(`ResultPage.tsx`) | 交卷进入成绩单页 | `rAF` 直接写 `scoreRef.current.textContent`（0 React 重渲染） | `520ms` (`easeOutExpo`) | 仪式感呈现估算成绩，强调最终得分焦点 | 跳过数字滚动，直接显示最终分 |
| 明暗主题 & Studio 暗场扩散<br>(`useThemeTransition.ts`, `PlayerPage.tsx`, `view-transition.ts`) | 点击顶栏主题切换、命令面板或播放器「Studio 暗场/跟随主题」 | `clip-path: circle(0 -> maxRadius)` 于 `::view-transition-new(root)` | `340–380ms` (`--dur-slow` / `--ease-emphasized`) | 以点击位置为圆心平顺切换纸张/暗墨/暗场氛围，避免整屏突兀闪烁 | 跳过圆形扩散，直接瞬切 |

### 2.2 弹层、通知与顶层原语

| 动效名称 / 位置 | 触发条件 | 动效属性 | 时长 / 缓动 | 用途说明 | `prefers-reduced-motion: reduce` 降级 |
|---|---|---|---|---|---|
| `<dialog>` 进退场<br>(`overlays.tsx:Dialog`, `CommandPalette.tsx`, `index.css`) | 打开/关闭设置、交卷确认、命令面板、快捷键帮助等弹窗 | 非对称时长：`240ms` 入（`translateY(8px) scale(0.975)`） / `160ms` 出；高频 `Ctrl+K` 命令面板保持 `110–130ms` 极速响应 | `240ms` / `160ms` / `110–130ms` | 明确模态层级同时保证高频键盘唤醒零拖沓 | 取消位移缩放，仅保留 `150ms` 淡入淡出 |
| Popover / Tooltip 浮现<br>(`overlays.tsx`, `WordLookupPopover.tsx`) | 悬停提示或选中单词查词 | `opacity` + `translateY(4px) scale(0.98)` + `allow-discrete` | `150ms` (`--dur-fast` / `--ease-standard`) | 轻量就地反馈，不遮挡原文上下文 | 取消位移缩放，仅保留 `80ms` 淡入 |
| Toast 通知进退场<br>(`overlays.tsx:ToastCard`, `index.css`) | 复制链接、加入生词本、保存草稿、交卷等操作反馈 | 入场 `toast-in` (`translateY(10px) scale(0.96)`)；退场 `opacity`+`translateY(8px) scale(0.96)` | `240ms` 入 (`--ease-snappy`) / `150ms` 出 | 即时确认动作成功/失败，悬停或聚焦自动暂停倒计时 | 取消位移，仅淡入与直接退场 |
| 可折叠区域展开收起<br>(`primitives.tsx:Collapsible`, `ResultPage`, `WritingTranslationPage`, `WtWorkspace`, `VocabPage`) | 展开逐题详情、写作破题总纲、历史记录、快捷查词结果 | CSS Grid `grid-template-rows: 0fr -> 1fr` + `opacity`（零 JS 高度测量，可中断） | `220ms` (`--ease-snappy`) | 消除列表内嵌详情闪现/闪失，保持阅读空间连续 | 仅保留 `80ms` 透明度过渡 |

### 2.3 组件微交互与状态指示

| 动效名称 / 位置 | 触发条件 | 动效属性 | 时长 / 缓动 | 用途说明 | `prefers-reduced-motion: reduce` 降级 |
|---|---|---|---|---|---|
| 按钮/图标按钮按压<br>(`primitives.tsx:Button`/`IconButton`) | 指针悬停与按下 | `color/background-color/border-color/box-shadow` + `active:scale-[0.98]` (`0.96` for IconButton) | `150ms` (`--dur-fast`) | 提供硬件级触感确认，明确点击生效 | `motion-safe:` 下才缩放，保留颜色反馈 |
| 主播放按钮交互<br>(`PlayerControls.tsx`) | 悬停/按压播放暂停键 | `hover:scale-105` / `active:scale-95` + 背景色 | `150ms` (`--dur-fast`) | 强化精听控制台核心高频触发键的触感 | `motion-safe:` 守卫缩放，仅保留颜色变化 |
| 题目选项按压与选中<br>(`QuestionCard.tsx`, `DrillPage.tsx`, `ReviewMode.tsx`) | 点击 A–D 选项 | `border-color`/`background-color` + `active:scale-[0.995]` | `150ms` (`--dur-fast`) | 确认答案已选中（不干扰相邻题项） | `motion-safe:` 守卫缩放 |
| Switch 拨片与 Slider 滑块<br>(`controls.tsx`, `index.css`) | 切换开关、拖动语速/温度滑块 | `translate-x` / `scale(1.1)` + 轨道进度渐变 | `150ms` (`--dur-fast`) / `80ms` (`--dur-instant`) | 直观反映开关与连续值调节 | Slider thumb 不放大 |
| 卡片悬停浮起<br>(`PaperLibraryPage`, `TopicDrillPage`, `WritingTranslationPage`, `ResourcesPage`) | 指针悬停在可点击套卷/主题/资源卡片 | `translateY(-2px)` + `border-color` + `box-shadow` | `150ms` (`--dur-fast`) | 提示整卡可点击交互 | `motion-safe:` 守卫位移，保留边框高亮 |
| 侧栏折叠与指示条<br>(`AppShell.tsx`, `index.css`) | 切换侧栏展开/收起、切换当前页签 | 侧栏 `width` 过渡 + 左侧指示条 `scaleY` + `opacity` | `240ms` / `150ms` | 保持视觉锚点连续，不突兀跳变 | `media (prefers-reduced-motion: no-preference)` 下才做尺寸与缩放过渡 |
| 吸顶 PageHeader<br>(`PageHeader.tsx`, `index.css`) | 页面主内容滚动 `0..48px` | Scroll-driven `border-color`/`box-shadow` + 描述 `opacity`/`translateY(-1px)` | 随滚动线性驱动 | 滚动浏览长列表时增强边界清晰度且 0 CLS | 仅在 `no-preference` 下启用 |
| 加载骨架屏与 Spinner<br>(`primitives.tsx`, `index.css`) | 列表/音频解码/AI 请求等待 | `.ui-wave-bar` `scaleY`+`opacity` 声波律动；骨架条 `motion-safe:animate-pulse`；Spinner `rotate` | `1.3s` / `0.8s` | 用声波语言传达「音频/数据准备中」 | 声波条静态展示，pulse 停止，Spinner 减速至 `4s` 防眩晕 |
| 环形/条形进度<br>(`primitives.tsx:ProgressRing`, `ResultPage`, `StatsPage`, `VocabPage`, `ReviewMode`) | 数据加载/做题进度推进/结果揭晓 | `ProgressRing` 首次挂载从 0 绘制至目标值；分项进度条与错题标签分布 `.ui-progress-fill` `scaleX(0->1)` | `440ms` / `420ms` (`--ease-emphasized`) | 平滑体现正确率与复习进度变化 | `.ui-ring-progress` 与进度条瞬切无动画 |
| Segmented / Tabs 滑动指示<br>(`primitives.tsx:Segmented`, `controls.tsx:Tabs`) | 切换分段筛选或页签 | `transform: translate3d(...)` + 尺寸平滑跟随（首帧静默定位，后续 `data-ready` 滑动） | `190ms` (`--ease-snappy`) | 让状态切换具备连贯物理实体感 | 取消滑动，瞬切高亮 |
| 卡片网格错峰入场 & 切卡<br>(`TopicDrillPage`, `StatsPage`, `ResourcesPage`, `VocabPage`, `DrillPage`, `ReviewMode`) | 首次加载卡片网格、记忆卡/复盘切题、完成打勾徽标 | `.rise-stagger`（封顶 8×26ms）、`.card-slide-in`（10px 微横移）、`.pop-in` | `180–260ms` | 形成轻快的视觉阅读韵律而不阻塞高频快捷键操作 | 取消位移与延迟，仅极短淡入 |

---

## 3. 绝对静止边界（零打扰承诺）

以下区域在用户执行核心学习任务期间**严禁出现任何装饰性或周期性动画**：
1. **听力原文逐句列表 (`TranscriptPanel`)**：仅订阅当前句 `id`（不订阅 `currentTimeMs`），切句仅做 `150ms` 背景/边框色过渡；未激活句保持完全静止。
2. **计时器数字 (`CountdownTimer`、`ElapsedTimer`、`WtCountdownTimer`)**：强制 `.tnum` 等宽数字，每秒更新隔离在叶组件内，禁止缩放、弹跳或触发父容器重渲染。
3. **作答与听写输入区 (`QuestionCard`、`DictationRow`、`WtWorkspace`)**：输入法/键盘作答期间周边按钮、卡片、标签绝对静止，零呼吸灯或浮动提示。
4. **音频播放背景**：严禁视差、粒子、波纹脉冲或光晕呼吸效果。

---

## 4. 审计与后续修正记录

- Phase 8 已清理 `PlayerControls.tsx` 的 `transition-all`，收敛为显式 `transition-[transform,background-color,border-color,box-shadow]`。（注：后续 `VocabSessionPlayer.tsx:1258` 新增有 1 处 `transition-all`，待后续 UI 迭代中一并收敛。）
- 为 `Skeleton` 补充 `motion-safe:animate-pulse`，为 `ProgressRing` 补充 `.ui-ring-progress` 的 `reduced-motion` 降级。
- 补齐 `Button` / `IconButton` 按压缩放微交互、`QuestionCard` / `DrillPage` / `ReviewMode` 选项按压反馈、`ToastCard` 退场动画。
- 补齐 `WtVocabGuidePanel` 加入生词本 toast 反馈、全站 AI/范文/词库复制成功 toast 提示、交卷成功 toast 提示。
- 新增 `::selection` 全局三主题选区高对比配色，并为顶栏/命令面板的主题切换实现圆形扩散 View Transition（支持 `reduced-motion` 自动降级）。
