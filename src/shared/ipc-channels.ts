/**
 * IPC 通道常量 —— 主进程与渲染进程唯一共享的通道名来源。
 * 新增通道必须先在此登记，禁止在两端写裸字符串。
 *
 * 命名：`<领域>:<动作>`，领域名与 Repository 名保持一致。
 * 完整契约见 docs/03-接口契约.md
 */

/** 请求-响应型通道（ipcRenderer.invoke / ipcMain.handle） */
export const IPC = {
  /** 环境自检：确认主进程 / 数据库 / 素材目录状态 */
  APP_HEALTH: 'app:health',
  APP_OPEN_ASSETS_FOLDER: 'app:open-assets-folder',

  // ---- 试卷与题目 ----
  PAPER_LIST: 'paper:list',
  PAPER_DETAIL: 'paper:detail',
  PAPER_LIST_LOOP_HISTORY: 'paper:list-loop-history',
  PAPER_RECORD_LOOP: 'paper:record-loop',
  PAPER_DELETE_LOOP: 'paper:delete-loop',

  // ---- 作答与评分 ----
  ATTEMPT_START: 'attempt:start',
  ATTEMPT_SUBMIT: 'attempt:submit',
  ATTEMPT_RESULT: 'attempt:result',
  ATTEMPT_ABANDON: 'attempt:abandon',

  // ---- 错题本 ----
  WRONGBOOK_LIST: 'wrongbook:list',
  WRONGBOOK_UPDATE: 'wrongbook:update',
  WRONGBOOK_ADD_BATCH: 'wrongbook:add-batch',
  WRONGBOOK_SUMMARY: 'wrongbook:summary',
  WRONGBOOK_LIST_READING: 'wrongbook:list-reading',
  WRONGBOOK_UPDATE_READING: 'wrongbook:update-reading',
  WRONGBOOK_ADD_READING_BATCH: 'wrongbook:add-reading-batch',
  WRONGBOOK_LIST_WT: 'wrongbook:list-wt',
  WRONGBOOK_UPDATE_WT: 'wrongbook:update-wt',
  WRONGBOOK_RECORD_REVIEW: 'wrongbook:record-review',

  // ---- 生词本与词书 ----
  VOCAB_ADD: 'vocab:add',
  VOCAB_ADD_BATCH: 'vocab:add-batch',
  VOCAB_LIST: 'vocab:list',
  VOCAB_LOOKUP: 'vocab:lookup',
  VOCAB_LOOKUP_AI: 'vocab:lookup-ai',
  VOCAB_TRANSLATE_EXAMPLE: 'vocab:translate-example',
  VOCAB_SCAN_OPTIONS: 'vocab:scan-options',
  VOCAB_REVIEW: 'vocab:review',
  VOCAB_DELETE: 'vocab:delete',
  VOCAB_LIST_BOOKS: 'vocab:list-books',
  VOCAB_START_SESSION: 'vocab:start-session',
  VOCAB_SUBMIT_BOOK_REVIEW: 'vocab:submit-book-review',
  VOCAB_MARK_FAMILIAR: 'vocab:mark-familiar',
  VOCAB_BOOK_CREATE: 'vocab:book-create',
  VOCAB_BOOK_UPDATE: 'vocab:book-update',
  VOCAB_BOOK_DELETE: 'vocab:book-delete',
  VOCAB_BOOK_LIST_ENTRIES: 'vocab:book-list-entries',
  VOCAB_BOOK_UPSERT_ENTRY: 'vocab:book-upsert-entry',
  VOCAB_BOOK_DELETE_ENTRY: 'vocab:book-delete-entry',
  VOCAB_BOOK_PARSE_IMPORT: 'vocab:book-parse-import',
  VOCAB_BOOK_PICK_IMPORT_FILE: 'vocab:book-pick-import-file',
  VOCAB_BOOK_IMPORT_ENTRIES: 'vocab:book-import-entries',
  VOCAB_BOOK_IMPORT_FROM_PERSONAL: 'vocab:book-import-from-personal',
  VOCAB_BOOK_RESET_PROGRESS: 'vocab:book-reset-progress',
  VOCAB_BOOK_EXPORT: 'vocab:book-export',
  VOCAB_PRONOUNCE_RESOLVE: 'vocab:pronounce-resolve',
  VOCAB_PRONOUNCE_PREFETCH: 'vocab:pronounce-prefetch',
  VOCAB_PRONOUNCE_CACHE_STATS: 'vocab:pronounce-cache-stats',
  VOCAB_PRONOUNCE_CLEAR_CACHE: 'vocab:pronounce-clear-cache',
  VOCAB_LOOKUP_HISTORY: 'vocab:lookup-history',
  VOCAB_CLEAR_LOOKUP_HISTORY: 'vocab:clear-lookup-history',

  // ---- 统计 ----
  STATS_OVERVIEW: 'stats:overview',

  // ---- AI ----
  AI_EXPLAIN_QUESTION: 'ai:explain-question',
  AI_ANALYZE_TRANSCRIPT: 'ai:analyze-transcript',
  AI_PREVIEW_OPTIONS: 'ai:preview-options',
  AI_ABORT: 'ai:abort',
  AI_TEST_CONNECTION: 'ai:test-connection',
  AI_CACHE_STATS: 'ai:cache-stats',
  AI_CACHE_CLEAR: 'ai:cache-clear',

  // ---- 逐句听写 ----
  DICTATION_SUBMIT: 'dictation:submit',
  DICTATION_STATS: 'dictation:stats',

  // ---- 自适应组卷与 Section 专项 ----
  DRILL_COMPOSE: 'drill:compose',
  DRILL_SUBMIT: 'drill:submit',
  DRILL_HISTORY: 'drill:history',
  DRILL_TOPICS: 'drill:topics',
  DRILL_SECTION_OVERVIEW: 'drill:section-overview',
  DRILL_LIST_UNITS: 'drill:list-units',
  DRILL_START_UNITS: 'drill:start-units',
  DRILL_SUBMIT_UNITS: 'drill:submit-units',

  // ---- 设置 ----
  SETTINGS_GET: 'settings:get',
  SETTINGS_SET: 'settings:set',
  SETTINGS_GET_PUBLIC_AI_CONFIG: 'settings:get-public-ai-config',
  SETTINGS_SET_AI_CONFIG: 'settings:set-ai-config',

  // ---- 写作与翻译 ----
  WT_LIST_SETS: 'wt:list-sets',
  WT_GET_SET: 'wt:get-set',
  WT_GET_VOCAB_GUIDE: 'wt:get-vocab-guide',
  WT_SAVE_SUBMISSION: 'wt:save-submission',
  WT_LIST_SUBMISSIONS: 'wt:list-submissions',
  WT_DELETE_SUBMISSION: 'wt:delete-submission',
  WT_AI_COACH: 'wt:ai-coach',
  WT_OCR_IMAGE: 'wt:ocr-image',
  WT_START_LAN_UPLOAD: 'wt:start-lan-upload',
  WT_STOP_LAN_UPLOAD: 'wt:stop-lan-upload',

  // ---- 四六级阅读理解 ----
  READING_LIST_PAPERS: 'reading:list-papers',
  READING_GET_PAPER: 'reading:get-paper',
  READING_SUBMIT: 'reading:submit',
  READING_RESULT: 'reading:result',
  READING_AI_EXPLAIN: 'reading:ai-explain',

  // ---- 710 分全真整卷模考 ----
  MOCK_LIST_PAPERS: 'mock:list-papers',
  MOCK_START: 'mock:start',
  MOCK_SAVE_CHECKPOINT: 'mock:save-checkpoint',
  MOCK_SUBMIT: 'mock:submit',
  MOCK_GET_RESULT: 'mock:get-result',
  MOCK_GRADE_SUBJECTIVE: 'mock:grade-subjective',
  MOCK_SET_SELF_SCORE: 'mock:set-self-score',
  MOCK_ABANDON: 'mock:abandon',
  MOCK_SET_CLOSE_GUARD: 'mock:set-close-guard',
  MOCK_FLUSH_ACK: 'mock:flush-ack',

  // ---- 数据备份、恢复与导出 ----
  DATA_EXPORT_BACKUP: 'data:export-backup',
  DATA_IMPORT_BACKUP: 'data:import-backup',
  DATA_EXPORT_VOCAB_CSV: 'data:export-vocab-csv',
  DATA_EXPORT_WRONGBOOK_MD: 'data:export-wrongbook-md',
  DATA_RELAUNCH: 'data:relaunch',

  // ---- 自动更新（差量） ----
  UPDATE_CHECK: 'update:check',
  UPDATE_DOWNLOAD: 'update:download',
  UPDATE_INSTALL: 'update:install',

  // ---- 白噪音与环境声场 ----
  AMBIENT_LIST: 'ambient:list',
  AMBIENT_OPEN_FOLDER: 'ambient:open-folder',

  // ---- 窗口外观与标题栏覆盖层 ----
  WINDOW_SET_TITLEBAR_OVERLAY: 'window:set-titlebar-overlay',

  // ---- 文本高亮批注与划句翻译 ----
  ANNOTATION_LIST: 'annotation:list',
  ANNOTATION_CREATE: 'annotation:create',
  ANNOTATION_UPDATE: 'annotation:update',
  ANNOTATION_DELETE: 'annotation:delete',
  ANNOTATION_TRANSLATE: 'annotation:translate',
  ANNOTATION_COLOR_LABELS_GET: 'annotation:color-labels-get',
  ANNOTATION_COLOR_LABELS_SET: 'annotation:color-labels-set'
} as const

/**
 * 单向推送型通道（webContents.send / ipcRenderer.on）。
 * 仅用于流式场景，invoke 无法流式返回。
 */
export const IPC_EVENTS = {
  AI_CHUNK: 'ai:chunk',
  AI_DONE: 'ai:done',
  WT_LAN_IMAGE_RECEIVED: 'wt:lan-image-received',
  MOCK_FLUSH_BEFORE_CLOSE: 'mock:flush-before-close',
  MOCK_GRADE_PROGRESS: 'mock:grade-progress',
  UPDATE_STATUS: 'update:status'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]
export type IpcEventChannel = (typeof IPC_EVENTS)[keyof typeof IPC_EVENTS]
