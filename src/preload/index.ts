import { contextBridge, ipcRenderer } from 'electron'
import { IPC, IPC_EVENTS } from '../shared/ipc-channels'
import type { IpcInvokeChannel, IpcInvokeMap } from '../shared/ipc-contract'
import type {
  AiAnalyzeTranscriptInput,
  AiConfigInput,
  AiPreviewOptionsInput,
  AiStreamChunk,
  AiStreamDone,
  AiTestConnectionInput,
  AnnotationColorLabels,
  AttemptMode,
  CustomWordbookCreateInput,
  CustomWordbookEntryInput,
  CustomWordbookImportFromPersonalInput,
  CustomWordbookListEntriesQuery,
  CustomWordbookUpdateInput,
  MasteredLevel,
  MockDraftPayload,
  MockGradeProgress,
  MockSetSelfScoreInput,
  MockStartInput,
  MockSubmitInput,
  PronouncePrefetchInput,
  PronounceResolveInput,
  ReadingAiExplainInput,
  ReadingPaperFilter,
  ReadingScope,
  ReadingSubmitInput,
  RecordListeningLoopInput,
  StatsRange,
  SubmitAnswer,
  TextAnnotationCreateInput,
  TextAnnotationListQuery,
  TextAnnotationTranslateInput,
  TextAnnotationUpdateInput,
  TitleBarOverlaySyncInput,
  UpdateStatus,
  VocabAddInput,
  VocabLookupAiInput,
  VocabLookupInput,
  VocabQuery,
  VocabReviewInput,
  VocabTranslateExampleInput,
  WordbookId,
  WordbookReviewInput,
  WordbookStartSessionInput,
  WordLookupHistoryQuery,
  WrongBookQuery,
  DictationSubmitInput,
  DrillFilter,
  DrillSubmitPayload,
  ExamLevel,
  WtAiCoachInput,
  WtLanImagePayload,
  WtOcrImageInput,
  WtSaveSubmissionInput,
  WtTaskType
} from '../shared/types/domain'
import type {
  ReadingWrongBookFilter,
  ReadingWrongBookUpdate,
  WtReviewFilter,
  WtReviewUpdate
} from '../shared/types/wrongbook'
import type {
  SectionDrillStartInput,
  SectionDrillSubmitInput,
  SectionListUnitsFilter
} from '../shared/types/section-drill'

function typedInvoke<K extends IpcInvokeChannel>(
  channel: K,
  ...args: IpcInvokeMap[K]['input'] extends void ? [] : [input: IpcInvokeMap[K]['input']]
): Promise<IpcInvokeMap[K]['output']> {
  return args.length === 0
    ? ipcRenderer.invoke(channel)
    : ipcRenderer.invoke(channel, args[0])
}

/**
 * 渲染进程可见的唯一外部能力面（全部由 IpcInvokeMap 派生编译期契约）。
 */
const api = {
  app: {
    health: () => typedInvoke(IPC.APP_HEALTH),
    openAssetsFolder: () => typedInvoke(IPC.APP_OPEN_ASSETS_FOLDER)
  },

  paper: {
    list: () => typedInvoke(IPC.PAPER_LIST),
    detail: (paperId: number) => typedInvoke(IPC.PAPER_DETAIL, { paperId }),
    listLoopHistory: (limit?: number) => typedInvoke(IPC.PAPER_LIST_LOOP_HISTORY, { limit }),
    recordLoop: (input: RecordListeningLoopInput) => typedInvoke(IPC.PAPER_RECORD_LOOP, input),
    deleteLoop: (id: number) => typedInvoke(IPC.PAPER_DELETE_LOOP, { id })
  },

  attempt: {
    start: (input: { paperId: number; mode: AttemptMode }) =>
      typedInvoke(IPC.ATTEMPT_START, input),

    submit: (input: { attemptId: number; answers: SubmitAnswer[] }) =>
      typedInvoke(IPC.ATTEMPT_SUBMIT, input),

    result: (attemptId: number) => typedInvoke(IPC.ATTEMPT_RESULT, { attemptId }),

    abandon: (attemptId: number) => typedInvoke(IPC.ATTEMPT_ABANDON, { attemptId })
  },

  wrongbook: {
    list: (q?: WrongBookQuery) => typedInvoke(IPC.WRONGBOOK_LIST, q ?? {}),
    update: (
      questionId: number,
      patch: {
        mastered?: MasteredLevel
        note?: string | null
        tags?: string[]
        upsert?: boolean
        source?: 'manual' | 'review'
      }
    ) => typedInvoke(IPC.WRONGBOOK_UPDATE, { questionId, patch }),
    addBatch: (questionIds: number[], defaultTag?: string) =>
      typedInvoke(IPC.WRONGBOOK_ADD_BATCH, { questionIds, defaultTag }),
    summary: () => typedInvoke(IPC.WRONGBOOK_SUMMARY),
    listReading: (filter?: ReadingWrongBookFilter) =>
      typedInvoke(IPC.WRONGBOOK_LIST_READING, filter ?? {}),
    updateReading: (questionId: number, patch: ReadingWrongBookUpdate) =>
      typedInvoke(IPC.WRONGBOOK_UPDATE_READING, { questionId, patch }),
    addReadingBatch: (questionIds: number[], defaultTag?: string) =>
      typedInvoke(IPC.WRONGBOOK_ADD_READING_BATCH, { questionIds, defaultTag }),
    listWtReviews: (filter?: WtReviewFilter) => typedInvoke(IPC.WRONGBOOK_LIST_WT, filter ?? {}),
    updateWtReview: (submissionId: number, patch: WtReviewUpdate) =>
      typedInvoke(IPC.WRONGBOOK_UPDATE_WT, { submissionId, patch }),
    recordReview: (input: {
      subject: 'listening' | 'reading'
      count: number
      correctCount: number
      durationMs?: number
    }) => typedInvoke(IPC.WRONGBOOK_RECORD_REVIEW, input)
  },

  vocab: {
    add: (input: VocabAddInput) => typedInvoke(IPC.VOCAB_ADD, input),
    addBatch: (items: VocabAddInput[]) => typedInvoke(IPC.VOCAB_ADD_BATCH, { items }),
    list: (q?: VocabQuery) => typedInvoke(IPC.VOCAB_LIST, q ?? {}),
    lookup: (
      wordOrInput: string | VocabLookupInput,
      context?: Omit<VocabLookupInput, 'word'>
    ) =>
      typedInvoke(
        IPC.VOCAB_LOOKUP,
        typeof wordOrInput === 'string' ? { word: wordOrInput, ...context } : wordOrInput
      ),
    lookupAi: (input: VocabLookupAiInput) => typedInvoke(IPC.VOCAB_LOOKUP_AI, input),
    lookupHistory: (query?: WordLookupHistoryQuery) =>
      typedInvoke(IPC.VOCAB_LOOKUP_HISTORY, query),
    clearLookupHistory: (wordLower?: string) =>
      typedInvoke(IPC.VOCAB_CLEAR_LOOKUP_HISTORY, { wordLower }),
    translateExample: (input: VocabTranslateExampleInput) =>
      typedInvoke(IPC.VOCAB_TRANSLATE_EXAMPLE, input),
    scanOptions: (paperId: number) => typedInvoke(IPC.VOCAB_SCAN_OPTIONS, { paperId }),
    review: (input: VocabReviewInput) => typedInvoke(IPC.VOCAB_REVIEW, input),
    delete: (id: number) => typedInvoke(IPC.VOCAB_DELETE, { id }),
    listBooks: () => typedInvoke(IPC.VOCAB_LIST_BOOKS),
    startSession: (input: WordbookStartSessionInput) =>
      typedInvoke(IPC.VOCAB_START_SESSION, input),
    submitBookReview: (input: WordbookReviewInput) =>
      typedInvoke(IPC.VOCAB_SUBMIT_BOOK_REVIEW, input),
    markFamiliar: (bookId: WordbookId, word: string) =>
      typedInvoke(IPC.VOCAB_MARK_FAMILIAR, { bookId, word }),
    createBook: (input: CustomWordbookCreateInput) => typedInvoke(IPC.VOCAB_BOOK_CREATE, input),
    updateBook: (input: CustomWordbookUpdateInput) => typedInvoke(IPC.VOCAB_BOOK_UPDATE, input),
    deleteBook: (bookId: WordbookId) => typedInvoke(IPC.VOCAB_BOOK_DELETE, { bookId }),
    listBookEntries: (query: CustomWordbookListEntriesQuery) =>
      typedInvoke(IPC.VOCAB_BOOK_LIST_ENTRIES, query),
    upsertBookEntry: (bookId: WordbookId, entry: CustomWordbookEntryInput) =>
      typedInvoke(IPC.VOCAB_BOOK_UPSERT_ENTRY, { bookId, entry }),
    deleteBookEntry: (bookId: WordbookId, word: string) =>
      typedInvoke(IPC.VOCAB_BOOK_DELETE_ENTRY, { bookId, word }),
    parseImport: (rawText: string, format?: 'auto' | 'txt' | 'csv' | 'tsv' | 'json') =>
      typedInvoke(IPC.VOCAB_BOOK_PARSE_IMPORT, { rawText, format }),
    pickImportFile: () => typedInvoke(IPC.VOCAB_BOOK_PICK_IMPORT_FILE),
    importEntries: (
      bookId: WordbookId,
      entries: CustomWordbookEntryInput[],
      overwriteExisting?: boolean
    ) => typedInvoke(IPC.VOCAB_BOOK_IMPORT_ENTRIES, { bookId, entries, overwriteExisting }),
    importFromPersonal: (input: CustomWordbookImportFromPersonalInput) =>
      typedInvoke(IPC.VOCAB_BOOK_IMPORT_FROM_PERSONAL, input),
    resetBookProgress: (bookId: WordbookId) =>
      typedInvoke(IPC.VOCAB_BOOK_RESET_PROGRESS, { bookId }),
    exportBook: (bookId: WordbookId, format: 'json' | 'csv') =>
      typedInvoke(IPC.VOCAB_BOOK_EXPORT, { bookId, format }),
    resolvePronunciation: (input: PronounceResolveInput) =>
      typedInvoke(IPC.VOCAB_PRONOUNCE_RESOLVE, input),
    prefetchPronunciations: (input: PronouncePrefetchInput) =>
      typedInvoke(IPC.VOCAB_PRONOUNCE_PREFETCH, input),
    pronounceCacheStats: () => typedInvoke(IPC.VOCAB_PRONOUNCE_CACHE_STATS),
    clearPronounceCache: () => typedInvoke(IPC.VOCAB_PRONOUNCE_CLEAR_CACHE)
  },

  stats: {
    overview: (range: StatsRange, mode?: AttemptMode) =>
      typedInvoke(IPC.STATS_OVERVIEW, { range, mode })
  },

  dictation: {
    submit: (input: DictationSubmitInput) => typedInvoke(IPC.DICTATION_SUBMIT, input),
    stats: (paperId: number) => typedInvoke(IPC.DICTATION_STATS, { paperId })
  },

  drill: {
    compose: (filter: DrillFilter) => typedInvoke(IPC.DRILL_COMPOSE, filter),
    submit: (payload: DrillSubmitPayload) => typedInvoke(IPC.DRILL_SUBMIT, payload),
    history: (limit?: number) => typedInvoke(IPC.DRILL_HISTORY, { limit }),
    topics: (level?: ExamLevel) => typedInvoke(IPC.DRILL_TOPICS, level ? { level } : undefined),
    sectionOverview: (level?: ExamLevel) =>
      typedInvoke(IPC.DRILL_SECTION_OVERVIEW, level ? { level } : undefined),
    listUnits: (filter: SectionListUnitsFilter) => typedInvoke(IPC.DRILL_LIST_UNITS, filter),
    startUnits: (input: SectionDrillStartInput) => typedInvoke(IPC.DRILL_START_UNITS, input),
    submitUnits: (input: SectionDrillSubmitInput) => typedInvoke(IPC.DRILL_SUBMIT_UNITS, input)
  },

  settings: {
    get: (key: string) => typedInvoke(IPC.SETTINGS_GET, { key }),
    set: (key: string, value: string) => typedInvoke(IPC.SETTINGS_SET, { key, value }),
    getPublicAiConfig: () => typedInvoke(IPC.SETTINGS_GET_PUBLIC_AI_CONFIG),
    setAiConfig: (input: AiConfigInput) => typedInvoke(IPC.SETTINGS_SET_AI_CONFIG, input),
    testConnection: (input?: AiTestConnectionInput) => typedInvoke(IPC.AI_TEST_CONNECTION, input)
  },

  ai: {
    explainQuestion: (
      questionId: number,
      requestId?: string,
      forceRefresh?: boolean,
      selectedLabel?: string | null
    ) => {
      const reqId = requestId || `q_${questionId}_${Date.now()}`
      return typedInvoke(IPC.AI_EXPLAIN_QUESTION, {
        questionId,
        requestId: reqId,
        forceRefresh,
        selectedLabel
      })
    },
    analyzeTranscript: (input: AiAnalyzeTranscriptInput) => {
      const reqId = input.requestId || `t_${input.paperId}_${input.section}_${Date.now()}`
      return typedInvoke(IPC.AI_ANALYZE_TRANSCRIPT, { ...input, requestId: reqId })
    },
    previewOptions: (input: AiPreviewOptionsInput) => {
      const reqId = input.requestId || `opt_${input.paperId}_${input.section}_${Date.now()}`
      return typedInvoke(IPC.AI_PREVIEW_OPTIONS, { ...input, requestId: reqId })
    },
    abort: (requestId: string) => typedInvoke(IPC.AI_ABORT, { requestId }),
    cacheStats: () => typedInvoke(IPC.AI_CACHE_STATS),
    clearCache: () => typedInvoke(IPC.AI_CACHE_CLEAR),
    onChunk: (callback: (payload: AiStreamChunk) => void): (() => void) => {
      const handler = (_event: unknown, payload: AiStreamChunk) => callback(payload)
      ipcRenderer.on(IPC_EVENTS.AI_CHUNK, handler)
      return () => {
        ipcRenderer.removeListener(IPC_EVENTS.AI_CHUNK, handler)
      }
    },
    onDone: (callback: (payload: AiStreamDone) => void): (() => void) => {
      const handler = (_event: unknown, payload: AiStreamDone) => callback(payload)
      ipcRenderer.on(IPC_EVENTS.AI_DONE, handler)
      return () => {
        ipcRenderer.removeListener(IPC_EVENTS.AI_DONE, handler)
      }
    }
  },

  writingTranslation: {
    listSets: () => typedInvoke(IPC.WT_LIST_SETS),
    getSet: (setKey: string) => typedInvoke(IPC.WT_GET_SET, { setKey }),
    getVocabGuide: () => typedInvoke(IPC.WT_GET_VOCAB_GUIDE),
    saveSubmission: (input: WtSaveSubmissionInput) =>
      typedInvoke(IPC.WT_SAVE_SUBMISSION, input),
    listSubmissions: (setKey: string, taskType: WtTaskType) =>
      typedInvoke(IPC.WT_LIST_SUBMISSIONS, { setKey, taskType }),
    deleteSubmission: (id: number) => typedInvoke(IPC.WT_DELETE_SUBMISSION, { id }),
    aiCoach: (input: WtAiCoachInput) => {
      const reqId =
        input.requestId || `wt_${input.setKey}_${input.taskType}_${input.mode}_${Date.now()}`
      return typedInvoke(IPC.WT_AI_COACH, { ...input, requestId: reqId })
    },
    ocrImage: (input: WtOcrImageInput) => typedInvoke(IPC.WT_OCR_IMAGE, input),
    startLanUpload: () => typedInvoke(IPC.WT_START_LAN_UPLOAD),
    stopLanUpload: (sessionId?: string) =>
      typedInvoke(IPC.WT_STOP_LAN_UPLOAD, sessionId ? { sessionId } : undefined),
    onLanImageReceived: (callback: (payload: WtLanImagePayload) => void): (() => void) => {
      const handler = (_event: unknown, payload: WtLanImagePayload) => callback(payload)
      ipcRenderer.on(IPC_EVENTS.WT_LAN_IMAGE_RECEIVED, handler)
      return () => {
        ipcRenderer.removeListener(IPC_EVENTS.WT_LAN_IMAGE_RECEIVED, handler)
      }
    }
  },

  reading: {
    listPapers: (filter?: ReadingPaperFilter) => typedInvoke(IPC.READING_LIST_PAPERS, filter),
    getPaper: (paperId: number, scope?: ReadingScope) =>
      typedInvoke(IPC.READING_GET_PAPER, { paperId, scope }),
    submit: (input: ReadingSubmitInput) => typedInvoke(IPC.READING_SUBMIT, input),
    result: (attemptId: number) => typedInvoke(IPC.READING_RESULT, { attemptId }),
    aiExplain: (input: ReadingAiExplainInput) => {
      const reqId = input.requestId || `read_${input.paperId}_${input.mode}_${Date.now()}`
      return typedInvoke(IPC.READING_AI_EXPLAIN, { ...input, requestId: reqId })
    }
  },

  mock: {
    listPapers: () => typedInvoke(IPC.MOCK_LIST_PAPERS),
    start: (input: MockStartInput) => typedInvoke(IPC.MOCK_START, input),
    saveCheckpoint: (sessionId: string, draft: MockDraftPayload) =>
      typedInvoke(IPC.MOCK_SAVE_CHECKPOINT, { sessionId, draft }),
    submit: (input: MockSubmitInput) => typedInvoke(IPC.MOCK_SUBMIT, input),
    getResult: (sessionId: string) => typedInvoke(IPC.MOCK_GET_RESULT, { sessionId }),
    gradeSubjective: (sessionId: string, requestId?: string) =>
      typedInvoke(IPC.MOCK_GRADE_SUBJECTIVE, { sessionId, requestId }),
    onGradeProgress: (callback: (payload: MockGradeProgress) => void): (() => void) => {
      const handler = (_event: unknown, payload: MockGradeProgress) => callback(payload)
      ipcRenderer.on(IPC_EVENTS.MOCK_GRADE_PROGRESS, handler)
      return () => {
        ipcRenderer.removeListener(IPC_EVENTS.MOCK_GRADE_PROGRESS, handler)
      }
    },
    setSelfScore: (input: MockSetSelfScoreInput) => typedInvoke(IPC.MOCK_SET_SELF_SCORE, input),
    abandon: (sessionId: string) => typedInvoke(IPC.MOCK_ABANDON, { sessionId }),
    setCloseGuard: (active: boolean) => typedInvoke(IPC.MOCK_SET_CLOSE_GUARD, { active }),
    notifyFlushDone: () => typedInvoke(IPC.MOCK_FLUSH_ACK),
    onFlushBeforeClose: (callback: () => void): (() => void) => {
      const handler = () => callback()
      ipcRenderer.on(IPC_EVENTS.MOCK_FLUSH_BEFORE_CLOSE, handler)
      return () => {
        ipcRenderer.removeListener(IPC_EVENTS.MOCK_FLUSH_BEFORE_CLOSE, handler)
      }
    }
  },

  data: {
    exportBackup: () => typedInvoke(IPC.DATA_EXPORT_BACKUP),
    importBackup: () => typedInvoke(IPC.DATA_IMPORT_BACKUP),
    exportVocabCsv: () => typedInvoke(IPC.DATA_EXPORT_VOCAB_CSV),
    exportWrongBookMarkdown: () => typedInvoke(IPC.DATA_EXPORT_WRONGBOOK_MD),
    relaunch: () => typedInvoke(IPC.DATA_RELAUNCH)
  },

  updater: {
    check: () => typedInvoke(IPC.UPDATE_CHECK),
    download: () => typedInvoke(IPC.UPDATE_DOWNLOAD),
    install: () => typedInvoke(IPC.UPDATE_INSTALL),
    onStatus: (callback: (status: UpdateStatus) => void): (() => void) => {
      const handler = (_event: unknown, status: UpdateStatus) => callback(status)
      ipcRenderer.on(IPC_EVENTS.UPDATE_STATUS, handler)
      return () => {
        ipcRenderer.removeListener(IPC_EVENTS.UPDATE_STATUS, handler)
      }
    }
  },

  ambient: {
    list: () => typedInvoke(IPC.AMBIENT_LIST),
    openFolder: () => typedInvoke(IPC.AMBIENT_OPEN_FOLDER)
  },

  window: {
    setTitleBarOverlay: (input: TitleBarOverlaySyncInput) =>
      typedInvoke(IPC.WINDOW_SET_TITLEBAR_OVERLAY, input)
  },

  annotation: {
    list: (query?: TextAnnotationListQuery) => typedInvoke(IPC.ANNOTATION_LIST, query),
    create: (input: TextAnnotationCreateInput) => typedInvoke(IPC.ANNOTATION_CREATE, input),
    update: (input: TextAnnotationUpdateInput) => typedInvoke(IPC.ANNOTATION_UPDATE, input),
    delete: (id: number) => typedInvoke(IPC.ANNOTATION_DELETE, { id }),
    translate: (input: TextAnnotationTranslateInput) =>
      typedInvoke(IPC.ANNOTATION_TRANSLATE, input),
    getColorLabels: () => typedInvoke(IPC.ANNOTATION_COLOR_LABELS_GET),
    setColorLabels: (labels: AnnotationColorLabels) =>
      typedInvoke(IPC.ANNOTATION_COLOR_LABELS_SET, labels)
  }
}

export type PreloadApi = typeof api

contextBridge.exposeInMainWorld('api', api)

interface PreloadDocumentLike {
  documentElement?: { dataset: Record<string, string | undefined> } | null
}

interface PreloadWindowLike {
  addEventListener: (
    type: 'DOMContentLoaded',
    listener: () => void,
    options: { once: boolean }
  ) => void
}

const preloadGlobal = globalThis as unknown as {
  document?: PreloadDocumentLike
  window?: PreloadWindowLike
}

const applyPlatformDataset = (): void => {
  const docElement = preloadGlobal.document?.documentElement
  if (docElement) {
    docElement.dataset.platform = process.platform
  }
}

if (preloadGlobal.document?.documentElement) {
  applyPlatformDataset()
} else {
  preloadGlobal.window?.addEventListener('DOMContentLoaded', applyPlatformDataset, { once: true })
}
