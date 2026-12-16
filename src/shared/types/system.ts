/** 数据备份恢复、自动更新、白噪音、标题栏覆盖层与文本高亮批注类型。 */

// ---- 数据备份、恢复与导出 ----

export interface DataExportResult {
  canceled: boolean
  filePath?: string
  count?: number
  sizeBytes?: number
}

export interface DataBackupImportResult {
  canceled: boolean
  restored: boolean
  filePath?: string
  requiresReenterApiKey: boolean
}

// ---- 自动更新 ----

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'unsupported'
  | 'error'

export interface UpdateStatus {
  phase: UpdatePhase
  currentVersion: string
  availableVersion?: string
  percent?: number
  transferred?: number
  total?: number
  message?: string
}

// ---- 白噪音与环境声场 ----

export type AmbientDuckingMode = 'duck' | 'pause' | 'mix'

export interface AmbientTrack {
  /** 稳定标识（基于文件名主干生成，用于状态持久化与去重覆盖） */
  id: string
  /** 界面展示名称 */
  name: string
  /** 原始文件名（含扩展名） */
  fileName: string
  /** 是否来自用户扩展目录 */
  isCustom: boolean
  /** 协议 URL（cet6-audio://local/?p=...） */
  audioUrl: string
}

export interface AmbientListResult {
  tracks: AmbientTrack[]
  userDir: string
}

// ---- 窗口外观与标题栏覆盖层 ----

export interface TitleBarOverlaySyncInput {
  /** 标题栏覆盖层不透明背景色（严格 6 位 #rrggbb，禁止透明色以免 Windows WCO 悬停高亮失效） */
  color: string
  /** 窗口控制按钮图标色（严格 6 位 #rrggbb） */
  symbolColor: string
  /** 可选同步窗口底层画布背景色（严格 6 位 #rrggbb） */
  backgroundColor?: string
  /** 可选覆盖层高度（CSS 像素，主进程夹紧至 32..64） */
  height?: number
}

// ---- 文本高亮批注与划句翻译 ----

export type TextAnnotationTargetType =
  | 'listening_transcript'
  | 'reading_paragraph'
  | 'question_option'

export type TextAnnotationColor = 'amber' | 'rose' | 'teal' | 'violet'

export type AnnotationColorLabels = Record<TextAnnotationColor, string>

export const ANNOTATION_COLOR_ORDER: readonly TextAnnotationColor[] = [
  'amber',
  'rose',
  'teal',
  'violet'
]

export const DEFAULT_ANNOTATION_COLOR_LABELS: AnnotationColorLabels = {
  amber: '同义替换',
  rose: '干扰陷阱',
  teal: '长难句',
  violet: '熟词僻义'
}

export interface TextAnnotationItem {
  id: number
  targetType: TextAnnotationTargetType
  targetId: string
  paperRef: string
  paperTitle: string | null
  startOffset: number
  endOffset: number
  quoteText: string
  color: TextAnnotationColor
  note: string | null
  translation: string | null
  createdAt: string
  updatedAt: string
}

export interface TextAnnotationListQuery {
  targetType?: TextAnnotationTargetType
  targetIds?: string[]
  paperRef?: string
  color?: TextAnnotationColor
  search?: string
}

export interface TextAnnotationCreateInput {
  targetType: TextAnnotationTargetType
  targetId: string
  paperRef: string
  paperTitle?: string | null
  startOffset: number
  endOffset: number
  quoteText: string
  color?: TextAnnotationColor
  note?: string | null
  translation?: string | null
}

export interface TextAnnotationUpdateInput {
  id: number
  color?: TextAnnotationColor
  note?: string | null
  translation?: string | null
}

export interface TextAnnotationTranslateInput {
  text: string
  context?: string | null
  annotationId?: number
}

export interface TextAnnotationTranslateResult {
  translation: string
  cached: boolean
}
