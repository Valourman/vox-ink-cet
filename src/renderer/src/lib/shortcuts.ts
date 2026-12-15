/**
 * 全局与各页面统一快捷键引擎、注册表、守卫及持久化清洗工具。
 * 确保原生 <dialog> (dialog[open])、历史自定义模态 ([role="dialog"][aria-modal="true"])
 * 以及快捷键录制态激活时，底层页面/播放器快捷键不穿透触发。
 */

export const MODAL_SELECTOR = 'dialog[open], [role="dialog"][aria-modal="true"]'
export const POPOVER_OPEN_SELECTOR = '[popover="auto"]:popover-open, [popover="auto"].\\:popover-open'

export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function isImeComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}

export function hasOpenModal(): boolean {
  if (typeof document === 'undefined') return false
  return Boolean(document.querySelector(MODAL_SELECTOR))
}

export function hasOpenPopover(): boolean {
  if (typeof document === 'undefined') return false
  try {
    return Boolean(document.querySelector(POPOVER_OPEN_SELECTOR))
  } catch {
    return Boolean(document.querySelector('[popover="auto"].\\:popover-open'))
  }
}

export function hasOtherOpenModal(ownDialog: HTMLDialogElement | null): boolean {
  if (typeof document === 'undefined') return false
  const openModals = document.querySelectorAll(MODAL_SELECTOR)
  for (const el of openModals) {
    if (ownDialog && el === ownDialog) continue
    return true
  }
  return false
}

// ============================================================================
// 录制态守卫（模块级布尔标记，零重渲染）
// ============================================================================

let shortcutRecordingActive = false

export function setShortcutRecording(active: boolean): void {
  shortcutRecordingActive = Boolean(active)
}

export function isShortcutRecording(): boolean {
  return shortcutRecordingActive
}

// ============================================================================
// 类型定义
// ============================================================================

export interface ShortcutKeyEventLike {
  key: string
  code?: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}

export type ShortcutScope =
  | 'global'
  | 'player'
  | 'answering'
  | 'sectionDrill'
  | 'reading'
  | 'vocab'
  | 'spelling'
  | 'dictation'
  | 'wrongbook'
  | 'annotation'

export type ShortcutGroupId =
  | 'global'
  | 'player'
  | 'answering'
  | 'sectionDrill'
  | 'reading'
  | 'vocab'
  | 'dictation'
  | 'wrongbook'
  | 'annotation'

export type ShortcutActionId =
  | 'global.commandPalette'
  | 'global.shortcutsHelp'
  | 'global.openSettings'
  | 'player.togglePlay'
  | 'player.prevSentence'
  | 'player.nextSentence'
  | 'player.markA'
  | 'player.markB'
  | 'player.clearLoop'
  | 'answering.prevQuestion'
  | 'answering.nextQuestion'
  | 'sectionDrill.skipBack3'
  | 'sectionDrill.skipForward3'
  | 'sectionDrill.toggleSentenceLoop'
  | 'sectionDrill.rateDown'
  | 'sectionDrill.rateUp'
  | 'sectionDrill.cycleTranscriptMask'
  | 'sectionDrill.toggleBookmark'
  | 'sectionDrill.toggleFlag'
  | 'sectionDrill.focusNotes'
  | 'reading.nextQuestion'
  | 'reading.prevQuestion'
  | 'vocab.flipOrNext'
  | 'vocab.pronounce'
  | 'vocab.markFamiliar'
  | 'vocab.spellingReplay'
  | 'dictation.submit'
  | 'dictation.replay'
  | 'wrongbook.next'
  | 'wrongbook.exit'
  | 'annotation.toggle'
  | 'annotation.toolCursor'
  | 'annotation.toolHighlighter'
  | 'annotation.toolLine'
  | 'annotation.toolEraser'
  | 'annotation.undo'
  | 'annotation.redo'

export interface ShortcutActionDefinition {
  id: ShortcutActionId
  group: ShortcutGroupId
  scope: ShortcutScope
  label: string
  defaultChord: string
  fallbackChords?: readonly string[]
  allowInInput?: boolean
  note?: string
}

/** 只存覆写项；空字符串 '' 表示主动禁用 */
export type CustomShortcutMap = Partial<Record<ShortcutActionId, string>>

export interface ShortcutEntry {
  keys: readonly string[]
  label: string
  note?: string
}

export interface ShortcutGroup {
  id: ShortcutGroupId
  title: string
  items: readonly ShortcutEntry[]
}

// ============================================================================
// 注册表常量
// ============================================================================

export const SHORTCUT_GROUP_METAS: readonly { id: ShortcutGroupId; title: string }[] = [
  { id: 'global', title: '全局导航' },
  { id: 'player', title: '精听播放器' },
  { id: 'answering', title: '答题与专项' },
  { id: 'sectionDrill', title: '听力专项精听' },
  { id: 'reading', title: '阅读双栏作答' },
  { id: 'vocab', title: '词汇背诵与拼写' },
  { id: 'dictation', title: '逐句听写' },
  { id: 'wrongbook', title: '错题复习' },
  { id: 'annotation', title: '做题圈点笔' }
] as const

export const SHORTCUT_ACTIONS: readonly ShortcutActionDefinition[] = [
  // global
  {
    id: 'global.commandPalette',
    group: 'global',
    scope: 'global',
    defaultChord: 'Mod+K',
    label: '打开 / 关闭全局命令面板'
  },
  {
    id: 'global.shortcutsHelp',
    group: 'global',
    scope: 'global',
    defaultChord: '?',
    label: '打开 / 关闭快捷键帮助'
  },
  {
    id: 'global.openSettings',
    group: 'global',
    scope: 'global',
    defaultChord: 'Mod+,',
    label: '打开偏好与模型设置'
  },
  // player
  {
    id: 'player.togglePlay',
    group: 'player',
    scope: 'player',
    defaultChord: 'Space',
    label: '播放 / 暂停音频',
    note: '模考中禁用'
  },
  {
    id: 'player.prevSentence',
    group: 'player',
    scope: 'player',
    defaultChord: 'ArrowLeft',
    label: '跳至上一句',
    note: '浏览态可用'
  },
  {
    id: 'player.nextSentence',
    group: 'player',
    scope: 'player',
    defaultChord: 'ArrowRight',
    label: '跳至下一句',
    note: '浏览态可用'
  },
  {
    id: 'player.markA',
    group: 'player',
    scope: 'player',
    defaultChord: '[',
    label: '标记 A 复读点',
    note: '练习态可用'
  },
  {
    id: 'player.markB',
    group: 'player',
    scope: 'player',
    defaultChord: ']',
    label: '标记 B 复读点',
    note: '练习态可用'
  },
  {
    id: 'player.clearLoop',
    group: 'player',
    scope: 'player',
    defaultChord: 'Escape',
    label: '清除 A-B 复读区间',
    note: '无弹窗打开时'
  },
  // answering
  {
    id: 'answering.prevQuestion',
    group: 'answering',
    scope: 'answering',
    defaultChord: 'J',
    fallbackChords: ['ArrowLeft'],
    label: '切换至上一题'
  },
  {
    id: 'answering.nextQuestion',
    group: 'answering',
    scope: 'answering',
    defaultChord: 'K',
    fallbackChords: ['ArrowRight'],
    label: '切换至下一题'
  },
  // sectionDrill
  {
    id: 'sectionDrill.skipBack3',
    group: 'sectionDrill',
    scope: 'sectionDrill',
    defaultChord: ',',
    label: '音频后退 3 秒',
    note: '渐进精听态可用'
  },
  {
    id: 'sectionDrill.skipForward3',
    group: 'sectionDrill',
    scope: 'sectionDrill',
    defaultChord: '.',
    label: '音频前进 3 秒',
    note: '渐进精听态可用'
  },
  {
    id: 'sectionDrill.toggleSentenceLoop',
    group: 'sectionDrill',
    scope: 'sectionDrill',
    defaultChord: 'R',
    label: '开启 / 关闭当前句单句复读',
    note: '渐进精听态可用'
  },
  {
    id: 'sectionDrill.rateDown',
    group: 'sectionDrill',
    scope: 'sectionDrill',
    defaultChord: '-',
    label: '降低一档播放倍速',
    note: '0.8×–1.5× 步进'
  },
  {
    id: 'sectionDrill.rateUp',
    group: 'sectionDrill',
    scope: 'sectionDrill',
    defaultChord: '=',
    label: '提高一档播放倍速',
    note: '0.8×–1.5× 步进'
  },
  {
    id: 'sectionDrill.cycleTranscriptMask',
    group: 'sectionDrill',
    scope: 'sectionDrill',
    defaultChord: 'T',
    label: '循环切换字幕遮罩（全盲 / 英文 / 双语）',
    note: '限时实战锁定期间禁用'
  },
  {
    id: 'sectionDrill.toggleBookmark',
    group: 'sectionDrill',
    scope: 'sectionDrill',
    defaultChord: 'M',
    label: '标记 / 取消当前句难点书签'
  },
  {
    id: 'sectionDrill.toggleFlag',
    group: 'sectionDrill',
    scope: 'sectionDrill',
    defaultChord: 'F',
    label: '标旗 / 取消标记当前题目'
  },
  {
    id: 'sectionDrill.focusNotes',
    group: 'sectionDrill',
    scope: 'sectionDrill',
    defaultChord: 'N',
    label: '聚焦 Section C 讲座速记框',
    note: '仅 Section C 可用'
  },
  // reading
  {
    id: 'reading.nextQuestion',
    group: 'reading',
    scope: 'reading',
    defaultChord: 'J',
    fallbackChords: ['ArrowDown'],
    label: '切换至下一题卡',
    note: '左文右题作答区'
  },
  {
    id: 'reading.prevQuestion',
    group: 'reading',
    scope: 'reading',
    defaultChord: 'K',
    fallbackChords: ['ArrowUp'],
    label: '切换至上一题卡'
  },
  // vocab
  {
    id: 'vocab.flipOrNext',
    group: 'vocab',
    scope: 'vocab',
    defaultChord: 'Space',
    fallbackChords: ['Enter'],
    label: '翻面查看释义 / 揭示后进入下一题'
  },
  {
    id: 'vocab.pronounce',
    group: 'vocab',
    scope: 'vocab',
    defaultChord: 'R',
    label: '重播单词美式发音'
  },
  {
    id: 'vocab.markFamiliar',
    group: 'vocab',
    scope: 'vocab',
    defaultChord: 'F',
    label: '词书背诵直接标熟跳过'
  },
  {
    id: 'vocab.spellingReplay',
    group: 'vocab',
    scope: 'spelling',
    defaultChord: 'Alt+R',
    allowInInput: true,
    label: '拼写训练重播美音',
    note: '拼写输入框聚焦时可用'
  },
  // dictation
  {
    id: 'dictation.submit',
    group: 'dictation',
    scope: 'dictation',
    defaultChord: 'Enter',
    allowInInput: true,
    label: '提交判分并跳至下一句',
    note: '听写输入框聚焦时'
  },
  {
    id: 'dictation.replay',
    group: 'dictation',
    scope: 'dictation',
    defaultChord: 'Shift+Enter',
    allowInInput: true,
    label: '重听当前句子',
    note: '听写输入框聚焦时'
  },
  // wrongbook
  {
    id: 'wrongbook.next',
    group: 'wrongbook',
    scope: 'wrongbook',
    defaultChord: 'K',
    fallbackChords: ['Enter', 'ArrowRight'],
    label: '错题复习下一题',
    note: '揭示答案后可用'
  },
  {
    id: 'wrongbook.exit',
    group: 'wrongbook',
    scope: 'wrongbook',
    defaultChord: 'Escape',
    label: '退出错题复习'
  },
  // annotation
  {
    id: 'annotation.toggle',
    group: 'annotation',
    scope: 'global',
    defaultChord: 'Alt+P',
    label: '开启 / 收起圈点工具条',
    note: '全页面及模考均可用'
  },
  {
    id: 'annotation.toolCursor',
    group: 'annotation',
    scope: 'annotation',
    defaultChord: 'V',
    label: '切换指针做题 / 画笔'
  },
  {
    id: 'annotation.toolHighlighter',
    group: 'annotation',
    scope: 'annotation',
    defaultChord: 'H',
    label: '切换荧光笔'
  },
  {
    id: 'annotation.toolLine',
    group: 'annotation',
    scope: 'annotation',
    defaultChord: 'L',
    label: '切换直线工具'
  },
  {
    id: 'annotation.toolEraser',
    group: 'annotation',
    scope: 'annotation',
    defaultChord: 'E',
    label: '切换整笔橡皮擦'
  },
  {
    id: 'annotation.undo',
    group: 'annotation',
    scope: 'annotation',
    defaultChord: 'Mod+Z',
    label: '撤销上一笔圈点'
  },
  {
    id: 'annotation.redo',
    group: 'annotation',
    scope: 'annotation',
    defaultChord: 'Mod+Shift+Z',
    fallbackChords: ['Mod+Y'],
    label: '重做上一笔圈点'
  }
] as const

export const SHORTCUT_ACTION_MAP: Readonly<Record<ShortcutActionId, ShortcutActionDefinition>> =
  SHORTCUT_ACTIONS.reduce(
    (acc, def) => {
      acc[def.id] = def
      return acc
    },
    {} as Record<ShortcutActionId, ShortcutActionDefinition>
  )

export const FIXED_SHORTCUT_ENTRIES: readonly {
  group: ShortcutGroupId
  keys: readonly string[]
  label: string
  note?: string
}[] = [
  {
    group: 'global',
    keys: ['Ctrl', '1–9'],
    label: '切换主导航页面',
    note: '1 听力真题 · 2 听力专项 · 3 阅读理解 · 4 写作翻译 · 5 全真模考 · 6 词汇中心 · 7 错题本 · 8 学习统计 · 9 学习资源（模考进行中屏蔽）'
  },
  {
    group: 'global',
    keys: ['Esc'],
    label: '关闭当前弹窗或面板'
  },
  {
    group: 'answering',
    keys: ['A', 'B', 'C', 'D'],
    label: '直接选择对应选项'
  },
  {
    group: 'sectionDrill',
    keys: ['Shift', 'A–D'],
    label: '划除 / 还原对应干扰项（不触发选答）'
  },
  {
    group: 'reading',
    keys: ['A', 'B', 'C', 'D'],
    label: '为当前高亮题直接选答',
    note: 'Section C 仔细阅读'
  },
  {
    group: 'vocab',
    keys: ['1', '2', '3', '4'],
    label: '词书四选一快捷作答'
  },
  {
    group: 'vocab',
    keys: ['0–5'],
    label: '生词本 SM-2 记忆熟练度评分'
  },
  {
    group: 'annotation',
    keys: ['Shift', '拖拽'],
    label: '画笔 / 荧光笔临时绘制直线'
  },
  {
    group: 'annotation',
    keys: ['Esc'],
    label: '退出绘制回到指针做题',
    note: '无弹窗且工具条展开时'
  }
] as const

// ============================================================================
// 按键规范化、事件解析与校验
// ============================================================================

const MODIFIER_ONLY_KEYS = new Set([
  'control',
  'ctrl',
  'shift',
  'alt',
  'meta',
  'os',
  'super',
  'hyper',
  'altgraph',
  'capslock',
  'numlock',
  'scrolllock',
  'fn',
  'dead',
  'process',
  'unidentified'
])

const SHIFT_PRODUCED_PUNCTUATION = new Set([
  '!',
  '@',
  '#',
  '$',
  '%',
  '^',
  '&',
  '*',
  '(',
  ')',
  '_',
  '+',
  '{',
  '}',
  '|',
  ':',
  '"',
  '<',
  '>',
  '~'
])

const CODE_TO_KEY_MAP: Readonly<Record<string, string>> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  Semicolon: ';',
  Quote: "'",
  Backslash: '\\'
}

const NAMED_KEY_ALIASES: Readonly<Record<string, string>> = {
  ' ': 'Space',
  space: 'Space',
  spacebar: 'Space',
  esc: 'Escape',
  escape: 'Escape',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  arrowleft: 'ArrowLeft',
  left: 'ArrowLeft',
  arrowright: 'ArrowRight',
  right: 'ArrowRight',
  arrowup: 'ArrowUp',
  up: 'ArrowUp',
  arrowdown: 'ArrowDown',
  down: 'ArrowDown',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pgup: 'PageUp',
  pagedown: 'PageDown',
  pgdn: 'PageDown'
}

const MODIFIER_ALIASES: Readonly<Record<string, 'Mod' | 'Alt' | 'Shift'>> = {
  mod: 'Mod',
  ctrl: 'Mod',
  control: 'Mod',
  cmd: 'Mod',
  command: 'Mod',
  meta: 'Mod',
  win: 'Mod',
  super: 'Mod',
  cmdorctrl: 'Mod',
  alt: 'Alt',
  option: 'Alt',
  opt: 'Alt',
  shift: 'Shift'
}

function mapCodeToKey(code: string | undefined): string | null {
  if (!code) return null
  if (/^Key([A-Z])$/.test(code)) {
    return code.slice(3)
  }
  if (/^Digit([0-9])$/.test(code)) {
    return code.slice(5)
  }
  return CODE_TO_KEY_MAP[code] ?? null
}

function canonicalizeKeyName(rawKey: string): string | null {
  if (!rawKey) return null
  if (rawKey === ' ') return 'Space'
  if (rawKey === '?' || rawKey === '？') return '?'
  if (MODIFIER_ONLY_KEYS.has(rawKey.toLowerCase())) return null

  const lower = rawKey.toLowerCase()
  const named = NAMED_KEY_ALIASES[lower]
  if (named) return named

  const fMatch = /^f([1-9]|1[0-2])$/.exec(lower)
  if (fMatch) return `F${fMatch[1]}`

  if (/^[a-zA-Z]$/.test(rawKey)) {
    return rawKey.toUpperCase()
  }

  if (/^[0-9]$/.test(rawKey)) {
    return rawKey
  }

  // 允许单字符可见 ASCII 标点符号
  if (rawKey.length === 1) {
    const codePoint = rawKey.charCodeAt(0)
    if (codePoint >= 0x21 && codePoint <= 0x7e) {
      return rawKey
    }
  }

  return null
}

function buildChord(hasMod: boolean, hasAlt: boolean, hasShift: boolean, key: string): string {
  const parts: string[] = []
  if (hasMod) parts.push('Mod')
  if (hasAlt) parts.push('Alt')
  if (hasShift) parts.push('Shift')
  parts.push(key)
  return parts.join('+')
}

export function eventToShortcutChord(event: ShortcutKeyEventLike): string | null {
  if (!event || typeof event.key !== 'string') return null
  if (MODIFIER_ONLY_KEYS.has(event.key.toLowerCase())) return null

  const isMod = Boolean(event.ctrlKey || event.metaKey)
  const isAlt = Boolean(event.altKey)
  const isShift = Boolean(event.shiftKey)

  if (!isMod && !isAlt) {
    if (event.key === '?' || event.key === '？') {
      return '?'
    }
    if (SHIFT_PRODUCED_PUNCTUATION.has(event.key)) {
      return event.key
    }
    if (/^[a-zA-Z]$/.test(event.key)) {
      const upper = event.key.toUpperCase()
      return isShift ? `Shift+${upper}` : upper
    }
    const canonical = canonicalizeKeyName(event.key)
    if (!canonical) return null
    return isShift ? `Shift+${canonical}` : canonical
  }

  // 当 Mod 或 Alt 按下时，优先通过物理键位 event.code 映射字母/数字/常见标点，
  // 避免 macOS Option+P / Option+R 等组合产出 π / ® 等非 ASCII 字符。
  const fromCode = mapCodeToKey(event.code)
  const mainKey = fromCode ?? canonicalizeKeyName(event.key)
  if (!mainKey) return null

  return buildChord(isMod, isAlt, isShift, mainKey)
}

export function normalizeShortcutChord(raw: string): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed === '+') return '+'

  let tokens: string[]
  if (trimmed.endsWith('++')) {
    const prefix = trimmed.slice(0, -2)
    if (!prefix) return null
    tokens = [...prefix.split('+'), '+']
  } else {
    tokens = trimmed.split('+')
  }

  if (tokens.some((token) => token.trim() === '')) return null

  let hasMod = false
  let hasAlt = false
  let hasShift = false

  for (let i = 0; i < tokens.length - 1; i += 1) {
    const mod = MODIFIER_ALIASES[tokens[i].trim().toLowerCase()]
    if (!mod) return null
    if (mod === 'Mod') hasMod = true
    else if (mod === 'Alt') hasAlt = true
    else hasShift = true
  }

  const lastRaw = tokens[tokens.length - 1].trim()
  if (MODIFIER_ALIASES[lastRaw.toLowerCase()]) return null

  const mainKey = lastRaw.toLowerCase() === 'plus' ? '+' : canonicalizeKeyName(lastRaw)
  if (!mainKey) return null

  if (!hasMod && !hasAlt && (mainKey === '?' || SHIFT_PRODUCED_PUNCTUATION.has(mainKey))) {
    hasShift = false
  }

  return buildChord(hasMod, hasAlt, hasShift, mainKey)
}

export function validateShortcutChordForAction(
  chord: string,
  actionId: ShortcutActionId
): { ok: true; normalized: string } | { ok: false; reason: string } {
  if (!isShortcutActionId(actionId)) {
    return { ok: false, reason: '未知的快捷键动作' }
  }

  const normalized = normalizeShortcutChord(chord)
  if (!normalized) {
    return { ok: false, reason: '无效的快捷键组合' }
  }

  if (normalized === 'Tab' || normalized === 'Shift+Tab') {
    return { ok: false, reason: 'Tab 与 Shift+Tab 保留用于界面焦点切换，不可绑定为快捷键' }
  }

  const def = SHORTCUT_ACTION_MAP[actionId]
  if (def.allowInInput) {
    const hasModOrAlt = normalized.startsWith('Mod+') || normalized.startsWith('Alt+')
    const isAllowedPlain =
      normalized === 'Enter' ||
      normalized === 'Shift+Enter' ||
      /^F([1-9]|1[0-2])$/.test(normalized)
    if (!hasModOrAlt && !isAllowedPlain) {
      return {
        ok: false,
        reason: '输入框聚焦时可用的快捷键需包含 Ctrl/Cmd 或 Alt 修饰键，或使用 Enter / Shift+Enter / F1–F12'
      }
    }
  }

  return { ok: true, normalized }
}

// ============================================================================
// 查询、匹配与冲突检测
// ============================================================================

export function isShortcutActionId(val: unknown): val is ShortcutActionId {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(SHORTCUT_ACTION_MAP, val)
}

export function getEffectiveShortcut(
  actionId: ShortcutActionId,
  customShortcuts: CustomShortcutMap
): string {
  const def = SHORTCUT_ACTION_MAP[actionId]
  const custom = customShortcuts?.[actionId]
  if (custom === '') return ''
  if (typeof custom === 'string') {
    const validation = validateShortcutChordForAction(custom, actionId)
    if (validation.ok) {
      return validation.normalized
    }
  }
  return def.defaultChord
}

export function isShortcutCustomized(
  actionId: ShortcutActionId,
  customShortcuts: CustomShortcutMap
): boolean {
  return getEffectiveShortcut(actionId, customShortcuts) !== SHORTCUT_ACTION_MAP[actionId].defaultChord
}

function doShortcutScopesConflict(scopeA: ShortcutScope, scopeB: ShortcutScope): boolean {
  if (scopeA === 'global' || scopeB === 'global') return true
  if (scopeA === scopeB) return true
  const listeningGroup = new Set<ShortcutScope>(['player', 'answering', 'sectionDrill'])
  if (listeningGroup.has(scopeA) && listeningGroup.has(scopeB)) return true
  return false
}

export function matchesShortcut(
  event: ShortcutKeyEventLike,
  actionId: ShortcutActionId,
  customShortcuts: CustomShortcutMap
): boolean {
  if (isShortcutRecording()) return false
  if (!isShortcutActionId(actionId)) return false

  const chord = eventToShortcutChord(event)
  if (!chord) return false

  const effective = getEffectiveShortcut(actionId, customShortcuts)
  if (!effective) return false
  if (chord === effective) return true

  const def = SHORTCUT_ACTION_MAP[actionId]
  if (isShortcutCustomized(actionId, customShortcuts) || !def.fallbackChords?.length) {
    return false
  }

  for (const rawFallback of def.fallbackChords) {
    const fallback = normalizeShortcutChord(rawFallback)
    if (!fallback || fallback !== chord) continue

    const occupiedByCustomizedConflict = SHORTCUT_ACTIONS.some((other) => {
      if (other.id === actionId) return false
      if (!doShortcutScopesConflict(def.scope, other.scope)) return false
      return (
        isShortcutCustomized(other.id, customShortcuts) &&
        getEffectiveShortcut(other.id, customShortcuts) === fallback
      )
    })

    if (!occupiedByCustomizedConflict) {
      return true
    }
  }

  return false
}

export function findShortcutConflicts(
  actionId: ShortcutActionId,
  candidateChord: string,
  customShortcuts: CustomShortcutMap
): ShortcutActionDefinition[] {
  if (!isShortcutActionId(actionId)) return []
  const normalized = normalizeShortcutChord(candidateChord)
  if (!normalized) return []

  const targetDef = SHORTCUT_ACTION_MAP[actionId]
  return SHORTCUT_ACTIONS.filter((other) => {
    if (other.id === actionId) return false
    if (!doShortcutScopesConflict(targetDef.scope, other.scope)) return false
    return getEffectiveShortcut(other.id, customShortcuts) === normalized
  })
}

export function canSwapShortcuts(
  actionA: ShortcutActionId,
  actionB: ShortcutActionId,
  customShortcuts: CustomShortcutMap
): boolean {
  if (!isShortcutActionId(actionA) || !isShortcutActionId(actionB) || actionA === actionB) {
    return false
  }
  const chordA = getEffectiveShortcut(actionA, customShortcuts)
  const chordB = getEffectiveShortcut(actionB, customShortcuts)
  if (chordA === '' && chordB === '') return false

  const aAcceptsB = chordB === '' || validateShortcutChordForAction(chordB, actionA).ok
  const bAcceptsA = chordA === '' || validateShortcutChordForAction(chordA, actionB).ok
  return aAcceptsB && bAcceptsA
}

export function sanitizeCustomShortcuts(raw: unknown): CustomShortcutMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result: CustomShortcutMap = {}

  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isShortcutActionId(key)) continue
    if (value === '') {
      result[key] = ''
      continue
    }
    if (typeof value !== 'string') continue
    const validation = validateShortcutChordForAction(value, key)
    if (!validation.ok) continue
    if (validation.normalized === SHORTCUT_ACTION_MAP[key].defaultChord) continue
    result[key] = validation.normalized
  }

  return result
}

// ============================================================================
// 展示格式化与向后兼容 SHORTCUT_GROUPS 派生
// ============================================================================

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  const platform = nav.userAgentData?.platform ?? nav.platform ?? nav.userAgent ?? ''
  return /mac|iphone|ipad|ipod/i.test(platform)
}

function formatPrimaryKeyPart(key: string): string {
  switch (key) {
    case 'ArrowLeft':
      return '←'
    case 'ArrowRight':
      return '→'
    case 'ArrowUp':
      return '↑'
    case 'ArrowDown':
      return '↓'
    case 'Escape':
      return 'Esc'
    default:
      return key
  }
}

export function formatShortcutParts(chord: string): string[] {
  if (typeof chord !== 'string' || chord.trim() === '') return []
  const normalized = normalizeShortcutChord(chord)
  if (!normalized) return []
  if (normalized === '+') return ['+']

  let tokens: string[]
  if (normalized.endsWith('++')) {
    tokens = [...normalized.slice(0, -2).split('+'), '+']
  } else {
    tokens = normalized.split('+')
  }

  const mac = isMacPlatform()
  return tokens.map((token, idx) => {
    if (idx < tokens.length - 1) {
      if (token === 'Mod') return mac ? '⌘' : 'Ctrl'
      return token
    }
    return formatPrimaryKeyPart(token)
  })
}

export function formatShortcutLabel(chord: string, emptyLabel = '未绑定'): string {
  const parts = formatShortcutParts(chord)
  if (parts.length === 0) return emptyLabel
  return parts.join('+')
}

export function getEffectiveShortcutParts(
  actionId: ShortcutActionId,
  customShortcuts: CustomShortcutMap
): string[] {
  return formatShortcutParts(getEffectiveShortcut(actionId, customShortcuts))
}

export function getEffectiveShortcutLabel(
  actionId: ShortcutActionId,
  customShortcuts: CustomShortcutMap,
  emptyLabel = '未绑定'
): string {
  return formatShortcutLabel(getEffectiveShortcut(actionId, customShortcuts), emptyLabel)
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = SHORTCUT_GROUP_METAS.map((meta) => {
  const actionItems: ShortcutEntry[] = SHORTCUT_ACTIONS.filter((a) => a.group === meta.id).map(
    (def) => ({
      keys: formatShortcutParts(def.defaultChord),
      label: def.label,
      ...(def.note ? { note: def.note } : {})
    })
  )
  const fixedItems: ShortcutEntry[] = FIXED_SHORTCUT_ENTRIES.filter((f) => f.group === meta.id).map(
    (item) => ({
      keys: item.keys,
      label: item.label,
      ...(item.note ? { note: item.note } : {})
    })
  )
  return {
    id: meta.id,
    title: meta.title,
    items: [...actionItems, ...fixedItems]
  }
})
