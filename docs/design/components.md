# 基础 UI 组件与图标规范

> 最后更新：2026-12-08（对应 `v0.4.1`）｜对应源码：`src/renderer/src/components/ui/`（统一经 `index.tsx` 导出）
> 硬性规范：**零裸色值**、**零任意值魔法数字**、**零 emoji**、所有交互控件最小热区 `≥ 24×24px`、全键盘可达。

---

## 1. 核心基础导出组件

| 导出符号 | 关键 Props | 设计与兼容要点 |
|---|---|---|
| `Button` | `variant?: 'primary' \| 'subtle' \| 'ghost' \| 'danger' \| 'outline'`<br>`size?: 'xs' \| 'sm' \| 'md' \| 'lg'`<br>`loading?: boolean`, `leftIcon?`, `rightIcon?` | 内置轻量类名冲突消解，主按钮使用 `bg-accent text-accent-ink`。 |
| `IconButton` | `label: string`（必传）, `active?: boolean`, `variant?`, `size?: 'sm' \| 'md'` | 强制 `title`、`aria-label`、`aria-pressed`；`sm` (`28×28px`) / `md` (`36×36px`) 满足 `≥ 24×24px`。 |
| `Surface` / `Card` | `Surface`: `elevation?: 'flat' \| 'raised' \| 'sunken'`, `padding?: 'none' \| 'sm' \| 'md' \| 'lg'`, `as?`<br>`Card`: 保留 `flush?: boolean` 与 `<section>` | `Card` 为 `Surface` 兼容薄包装；严禁嵌套使用（禁止卡中卡）。 |
| `Badge` | `tone?: 'neutral' \| 'brand' \| 'ok' \| 'warn' \| 'bad' \| 'sectionA' \| 'sectionB' \| 'sectionC'` | 出版物 1px 细线编号徽章。 |
| `SectionLabel` | `children`, `aside?`, `index?`, `ruled?: boolean` | 支持编号前缀 `index`（如 `01`）与可选底部分隔线 `ruled`。 |
| `EmptyState` | `title`, `hint?`, `action?`, `icon?`, `compact?: boolean` | 默认内置线性 SVG 图标，`compact` 适配窄侧栏。 |
| `Spinner` | `className?`, `size?: 'sm' \| 'md' \| 'lg'`, `label?` | 保留 `role="status"` 与 `aria-label`，reduced-motion 下减速至 4s 避免骤停。 |
| `Kbd` | `children`, `className?` | 消费 `--font-mono`（`JetBrains Mono`），浅凹键帽边框。 |
| `Segmented` / `SegmentedOption<T>` | `<T extends string \| number>`、`options`, `value`, `onChange`, `disabled?`, `fullWidth?`, `size?` | 同步支持 `components/wrongbook/Segmented.tsx` 重导出。 |
| `InlineAlert` | `tone?: 'bad' \| 'warn' \| 'ok' \| 'info'`, `action?`, `onDismiss?` | 自动附带语义 SVG 图标（WCAG 1.4.1），关闭按钮使用 `CloseIcon`（28×28px 热区）。 |
| `Collapsible` | `open`, `children`, `className?` | 零 JS 高度测量 CSS Grid `0fr → 1fr` 折叠面板。 |
| `CollapsibleSection` | `title`, `variant?: 'header' \| 'card' \| 'subtle'`, `open?`, `defaultOpen?`, `aside?`, `summary?` | 统一带左置旋转箭头与右侧兄弟操作区的无障碍折叠分区。 |
| `MarkdownView` | `content`, `className?` | AI 解析、范文拆解与批注翻译统一 Markdown 安全渲染组件。 |

---

## 2. 原生 Web Platform 原语与反馈组件

| 组件 | 底层机制 | 无障碍与交互特性 |
|---|---|---|
| `Input` / `Textarea` / `Select` | 原生 `<input>` / `<textarea>` / `<select>` | `useId()` 自动关联 `<label>`、`aria-invalid` 与 `aria-describedby`；`border-line-strong` 满足 ≥ 3:1 非文本对比度。 |
| `Switch` | `<button type="button" role="switch">` | 完整支持 `Space`/`Enter` 切换与 `aria-checked`，轨道 `24×44px`。 |
| `Slider` | 原生 `<input type="range" className="ui-slider">` | 实时同步 `--slider-progress`，附带 `aria-valuetext`，最小可点击高度 `24px`。 |
| `Tabs` | `role="tablist"` / `role="tab"` / `role="tabpanel"` | 方向键 `ArrowLeft`/`ArrowRight`/`Home`/`End` roving tabindex 切换；选中指示使用 `border-block-end` 伪元素，零抖动。 |
| `Dialog` | 原生 `<dialog>` + `showModal()` + `@starting-style` | 不重复写 `role="dialog"` / `aria-modal`；`overscroll-behavior: contain` 阻断背景滚动穿透；关闭归还焦点。 |
| `Popover` | `popover="auto"` + CSS Anchor Positioning | 触发器同时绑定 `popoverTarget` 与唯一 `anchorName`；支持 `position-try-fallbacks`。 |
| `Tooltip` | `popover="hint"`（降级 `'auto'`）+ `role="tooltip"` | 满足 WCAG 1.4.13：支持 `Esc` 取消、指针移入 tooltip 不消失、绝不抢占焦点。 |
| `ToastProvider` / `toast` | `popover="manual"` + `aria-live="polite"` | 独立通知容器 `role="region"`，悬停或聚焦 toast 内关闭按钮时暂停自动倒计时。 |
| `Skeleton` | CSS `transform: scaleY` + `opacity` | 支持 `variant="waveform"` 声波律动骨架屏；`reduced-motion` 下保持静态呈现。 |
| `ProgressRing` | 隐藏语义 `<progress>` + 矢量 `<svg>` | `aria-valuetext` 单源播报（中心数字 `aria-hidden="true"` 防双读）。 |
| `Divider` | `<hr>` / `role="separator"` | 支持横/纵方向、可选中间文本标签与细线强度切换。 |

---

## 3. 统一本地 SVG 图标（`src/renderer/src/components/ui/icons.tsx`）

- **统一规格**：`viewBox="0 0 24 24"`；线性图标统一 `strokeWidth={1.75}`、`strokeLinecap="round"`、`strokeLinejoin="round"`；实心媒体键（`PlayIcon` / `PauseIcon` / `SkipPrevIcon` / `SkipNextIcon`）使用 `fill="currentColor"`。
- **4 档尺寸**：`xs` (`12px`)、`sm` (`16px`，默认)、`md` (`20px`)、`lg` (`24px`)，亦支持传数值像素。
- **导出总数**：**78 个规范图标函数 + 5 个别名 = 83 个导出符号**，完整覆盖声场混音、文件夹管理、做题圈点画笔、多源 TTS 发音、批注笔记与 9 大主导航需求。
