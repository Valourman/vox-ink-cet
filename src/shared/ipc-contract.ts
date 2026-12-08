import { IPC } from './ipc-channels'
import type {
  AiAnalyzeTranscriptInput,
  AiCacheStats,
  AiConfigInput,
  AiExplainQuestionInput,
  AiExplainResult,
  AiPreviewOptionsInput,
  AiPublicConfig,
  AiTestConnectionInput,
  AmbientListResult,
  AnnotationColorLabels,
  AppHealth,
  AttemptMode,
  AttemptResult,
  CustomWordbookCreateInput,
  CustomWordbookEntryInput,
  CustomWordbookEntryItem,
  CustomWordbookExportResult,
  CustomWordbookImportFromPersonalInput,
  CustomWordbookImportParseResult,
  CustomWordbookImportResult,
  CustomWordbookListEntriesQuery,
  CustomWordbookListEntriesResult,
  CustomWordbookPickFileResult,
  CustomWordbookUpdateInput,
  DataBackupImportResult,
  DataExportResult,
  DictationResultItem,
  DictationStats,
  DictationSubmitInput,
  DrillComposeResult,
  DrillFilter,
  DrillHistoryItem,
  DrillSubmitPayload,
  DrillSubmitResult,
  ExamLevel,
  ListeningLoopHistoryItem,
  MasteredLevel,
  MockDraftPayload,
  MockExamPayload,
  MockLobbyOverview,
  MockScoreReportData,
  MockSetSelfScoreInput,
  MockStartInput,
  MockSubmitInput,
  PaperDetail,
  PaperOptionScanResult,
  PaperSummary,
  PronounceCacheStats,
  PronouncePrefetchInput,
  PronounceResolveInput,
  PronounceResolveResult,
  ReadingAiExplainInput,
  ReadingAiExplainResult,
  ReadingAttemptResult,
  ReadingPaperDetail,
  ReadingPaperFilter,
  ReadingPaperSummary,
  ReadingScope,
  ReadingSubmitInput,
  RecordListeningLoopInput,
  StatsOverview,
  StatsRange,
  SubmitAnswer,
  TextAnnotationCreateInput,
  TextAnnotationItem,
  TextAnnotationListQuery,
  TextAnnotationTranslateInput,
  TextAnnotationTranslateResult,
  TextAnnotationUpdateInput,
  TitleBarOverlaySyncInput,
  TopicStat,
  UpdateStatus,
  VocabAddInput,
  VocabBatchAddResult,
  VocabItem,
  VocabLookupAiInput,
  VocabLookupInput,
  VocabLookupResult,
  VocabQuery,
  VocabReviewInput,
  VocabTranslateExampleInput,
  VocabTranslateExampleResult,
  WordbookId,
  WordbookReviewInput,
  WordbookReviewResult,
  WordbookSessionResult,
  WordbookStartSessionInput,
  WordbookSummary,
  WordLookupHistoryItem,
  WordLookupHistoryQuery,
  WrongBookQuery,
  WtAiCoachInput,
  WtAiCoachResult,
  WtDatasetMeta,
  WtLanUploadSession,
  WtOcrImageInput,
  WtOcrImageResult,
  WtSaveSubmissionInput,
  WtSetDetail,
  WtSetSummary,
  WtSubmissionRecord,
  WtTaskType
} from './types/domain'
import type {
  ListeningWrongBookItem,
  ReadingWrongBookFilter,
  ReadingWrongBookItem,
  ReadingWrongBookUpdate,
  WrongBookSummary,
  WtReviewFilter,
  WtReviewItem,
  WtReviewUpdate
} from './types/wrongbook'
import type {
  ListeningUnitSummary,
  SectionDrillStartInput,
  SectionDrillStartPayload,
  SectionDrillSubmitInput,
  SectionDrillSubmitResult,
  SectionListUnitsFilter,
  SectionOverviewStats
} from './types/section-drill'

/**
 * Main ↔ Preload 端到端强类型 IPC 契约映射表。
 * 覆盖 `IPC` 中的全部 invoke 通道，彻底消除两边手工双写导致的参数/返回值漂移。
 */
export interface IpcInvokeMap {
  // ---- App ----
  [IPC.APP_HEALTH]: { input: void; output: AppHealth }
  [IPC.APP_OPEN_ASSETS_FOLDER]: { input: void; output: { path: string } }

  // ---- Paper ----
  [IPC.PAPER_LIST]: { input: void; output: PaperSummary[] }
  [IPC.PAPER_DETAIL]: { input: { paperId: number }; output: PaperDetail }
  [IPC.PAPER_LIST_LOOP_HISTORY]: {
    input: { limit?: number } | undefined
    output: ListeningLoopHistoryItem[]
  }
  [IPC.PAPER_RECORD_LOOP]: {
    input: RecordListeningLoopInput
    output: ListeningLoopHistoryItem
  }
  [IPC.PAPER_DELETE_LOOP]: { input: { id: number }; output: void }

  // ---- Attempt ----
  [IPC.ATTEMPT_START]: {
    input: { paperId: number; mode: AttemptMode }
    output: { attemptId: number; totalCount: number }
  }
  [IPC.ATTEMPT_SUBMIT]: {
    input: { attemptId: number; answers: SubmitAnswer[] }
    output: AttemptResult
  }
  [IPC.ATTEMPT_RESULT]: { input: { attemptId: number }; output: AttemptResult }
  [IPC.ATTEMPT_ABANDON]: { input: { attemptId: number }; output: void }

  // ---- WrongBook ----
  [IPC.WRONGBOOK_LIST]: { input: WrongBookQuery | undefined; output: ListeningWrongBookItem[] }
  [IPC.WRONGBOOK_UPDATE]: {
    input: {
      questionId: number
      patch: {
        mastered?: MasteredLevel
        note?: string | null
        tags?: string[]
        upsert?: boolean
        source?: 'manual' | 'review'
      }
    }
    output: void
  }
  [IPC.WRONGBOOK_ADD_BATCH]: {
    input: { questionIds: number[]; defaultTag?: string }
    output: { added: number; total: number }
  }
  [IPC.WRONGBOOK_SUMMARY]: { input: void; output: WrongBookSummary }
  [IPC.WRONGBOOK_LIST_READING]: {
    input: ReadingWrongBookFilter | undefined
    output: ReadingWrongBookItem[]
  }
  [IPC.WRONGBOOK_UPDATE_READING]: {
    input: { questionId: number; patch: ReadingWrongBookUpdate }
    output: void
  }
  [IPC.WRONGBOOK_ADD_READING_BATCH]: {
    input: { questionIds: number[]; defaultTag?: string }
    output: { added: number; total: number }
  }
  [IPC.WRONGBOOK_LIST_WT]: { input: WtReviewFilter | undefined; output: WtReviewItem[] }
  [IPC.WRONGBOOK_UPDATE_WT]: {
    input: { submissionId: number; patch: WtReviewUpdate }
    output: void
  }
  [IPC.WRONGBOOK_RECORD_REVIEW]: {
    input: {
      subject: 'listening' | 'reading'
      count: number
      correctCount: number
      durationMs?: number
    }
    output: void
  }

  // ---- Vocab & Wordbooks ----
  [IPC.VOCAB_ADD]: { input: VocabAddInput; output: number }
  [IPC.VOCAB_ADD_BATCH]: { input: { items: VocabAddInput[] }; output: VocabBatchAddResult }
  [IPC.VOCAB_LIST]: { input: VocabQuery | undefined; output: VocabItem[] }
  [IPC.VOCAB_LOOKUP]: { input: VocabLookupInput; output: VocabLookupResult }
  [IPC.VOCAB_LOOKUP_AI]: { input: VocabLookupAiInput; output: VocabLookupResult }
  [IPC.VOCAB_LOOKUP_HISTORY]: {
    input: WordLookupHistoryQuery | undefined
    output: WordLookupHistoryItem[]
  }
  [IPC.VOCAB_CLEAR_LOOKUP_HISTORY]: {
    input: { wordLower?: string } | undefined
    output: number
  }
  [IPC.VOCAB_TRANSLATE_EXAMPLE]: {
    input: VocabTranslateExampleInput
    output: VocabTranslateExampleResult
  }
  [IPC.VOCAB_SCAN_OPTIONS]: { input: { paperId: number }; output: PaperOptionScanResult }
  [IPC.VOCAB_REVIEW]: { input: VocabReviewInput; output: VocabItem }
  [IPC.VOCAB_DELETE]: { input: { id: number }; output: void }
  [IPC.VOCAB_LIST_BOOKS]: { input: void; output: WordbookSummary[] }
  [IPC.VOCAB_START_SESSION]: { input: WordbookStartSessionInput; output: WordbookSessionResult }
  [IPC.VOCAB_SUBMIT_BOOK_REVIEW]: { input: WordbookReviewInput; output: WordbookReviewResult }
  [IPC.VOCAB_MARK_FAMILIAR]: {
    input: { bookId: WordbookId; word: string }
    output: WordbookReviewResult
  }
  [IPC.VOCAB_BOOK_CREATE]: {
    input: CustomWordbookCreateInput
    output: WordbookSummary
  }
  [IPC.VOCAB_BOOK_UPDATE]: {
    input: CustomWordbookUpdateInput
    output: WordbookSummary
  }
  [IPC.VOCAB_BOOK_DELETE]: {
    input: { bookId: WordbookId }
    output: void
  }
  [IPC.VOCAB_BOOK_LIST_ENTRIES]: {
    input: CustomWordbookListEntriesQuery
    output: CustomWordbookListEntriesResult
  }
  [IPC.VOCAB_BOOK_UPSERT_ENTRY]: {
    input: { bookId: WordbookId; entry: CustomWordbookEntryInput }
    output: CustomWordbookEntryItem
  }
  [IPC.VOCAB_BOOK_DELETE_ENTRY]: {
    input: { bookId: WordbookId; word: string }
    output: void
  }
  [IPC.VOCAB_BOOK_PARSE_IMPORT]: {
    input: { rawText: string; format?: 'auto' | 'txt' | 'csv' | 'tsv' | 'json' }
    output: CustomWordbookImportParseResult
  }
  [IPC.VOCAB_BOOK_PICK_IMPORT_FILE]: {
    input: void
    output: CustomWordbookPickFileResult
  }
  [IPC.VOCAB_BOOK_IMPORT_ENTRIES]: {
    input: { bookId: WordbookId; entries: CustomWordbookEntryInput[]; overwriteExisting?: boolean }
    output: CustomWordbookImportResult
  }
  [IPC.VOCAB_BOOK_IMPORT_FROM_PERSONAL]: {
    input: CustomWordbookImportFromPersonalInput
    output: CustomWordbookImportResult
  }
  [IPC.VOCAB_BOOK_RESET_PROGRESS]: {
    input: { bookId: WordbookId }
    output: { cleared: number }
  }
  [IPC.VOCAB_BOOK_EXPORT]: {
    input: { bookId: WordbookId; format: 'json' | 'csv' }
    output: CustomWordbookExportResult
  }
  [IPC.VOCAB_PRONOUNCE_RESOLVE]: {
    input: PronounceResolveInput
    output: PronounceResolveResult
  }
  [IPC.VOCAB_PRONOUNCE_PREFETCH]: {
    input: PronouncePrefetchInput
    output: void
  }
  [IPC.VOCAB_PRONOUNCE_CACHE_STATS]: {
    input: void
    output: PronounceCacheStats
  }
  [IPC.VOCAB_PRONOUNCE_CLEAR_CACHE]: {
    input: void
    output: { cleared: number }
  }

  // ---- Stats ----
  [IPC.STATS_OVERVIEW]: { input: { range: StatsRange; mode?: AttemptMode }; output: StatsOverview }

  // ---- AI ----
  [IPC.AI_EXPLAIN_QUESTION]: { input: AiExplainQuestionInput; output: AiExplainResult }
  [IPC.AI_ANALYZE_TRANSCRIPT]: { input: AiAnalyzeTranscriptInput; output: AiExplainResult }
  [IPC.AI_PREVIEW_OPTIONS]: { input: AiPreviewOptionsInput; output: AiExplainResult }
  [IPC.AI_ABORT]: { input: { requestId: string }; output: void }
  [IPC.AI_TEST_CONNECTION]: {
    input: AiTestConnectionInput | undefined
    output: { ok: boolean; message: string }
  }
  [IPC.AI_CACHE_STATS]: { input: void; output: AiCacheStats }
  [IPC.AI_CACHE_CLEAR]: { input: void; output: number }

  // ---- Dictation ----
  [IPC.DICTATION_SUBMIT]: { input: DictationSubmitInput; output: DictationResultItem }
  [IPC.DICTATION_STATS]: { input: { paperId: number }; output: DictationStats }

  // ---- Drill & Section Drill ----
  [IPC.DRILL_COMPOSE]: { input: DrillFilter; output: DrillComposeResult }
  [IPC.DRILL_SUBMIT]: { input: DrillSubmitPayload; output: DrillSubmitResult }
  [IPC.DRILL_HISTORY]: { input: { limit?: number }; output: DrillHistoryItem[] }
  [IPC.DRILL_TOPICS]: { input: { level?: ExamLevel } | undefined; output: TopicStat[] }
  [IPC.DRILL_SECTION_OVERVIEW]: {
    input: { level?: ExamLevel } | undefined
    output: SectionOverviewStats
  }
  [IPC.DRILL_LIST_UNITS]: {
    input: SectionListUnitsFilter
    output: ListeningUnitSummary[]
  }
  [IPC.DRILL_START_UNITS]: {
    input: SectionDrillStartInput
    output: SectionDrillStartPayload
  }
  [IPC.DRILL_SUBMIT_UNITS]: {
    input: SectionDrillSubmitInput
    output: SectionDrillSubmitResult
  }

  // ---- Settings ----
  [IPC.SETTINGS_GET]: { input: { key: string }; output: string | null }
  [IPC.SETTINGS_SET]: { input: { key: string; value: string }; output: void }
  [IPC.SETTINGS_GET_PUBLIC_AI_CONFIG]: { input: void; output: AiPublicConfig }
  [IPC.SETTINGS_SET_AI_CONFIG]: { input: AiConfigInput; output: AiPublicConfig }

  // ---- Writing & Translation ----
  [IPC.WT_LIST_SETS]: { input: void; output: WtSetSummary[] }
  [IPC.WT_GET_SET]: { input: { setKey: string }; output: WtSetDetail }
  [IPC.WT_GET_VOCAB_GUIDE]: { input: void; output: WtDatasetMeta }
  [IPC.WT_SAVE_SUBMISSION]: { input: WtSaveSubmissionInput; output: WtSubmissionRecord }
  [IPC.WT_LIST_SUBMISSIONS]: {
    input: { setKey: string; taskType: WtTaskType }
    output: WtSubmissionRecord[]
  }
  [IPC.WT_DELETE_SUBMISSION]: { input: { id: number }; output: void }
  [IPC.WT_AI_COACH]: { input: WtAiCoachInput; output: WtAiCoachResult }
  [IPC.WT_OCR_IMAGE]: { input: WtOcrImageInput; output: WtOcrImageResult }
  [IPC.WT_START_LAN_UPLOAD]: { input: void; output: WtLanUploadSession }
  [IPC.WT_STOP_LAN_UPLOAD]: { input: { sessionId?: string } | undefined; output: void }

  // ---- Reading ----
  [IPC.READING_LIST_PAPERS]: {
    input: ReadingPaperFilter | undefined
    output: ReadingPaperSummary[]
  }
  [IPC.READING_GET_PAPER]: {
    input: { paperId: number; scope?: ReadingScope }
    output: ReadingPaperDetail
  }
  [IPC.READING_SUBMIT]: { input: ReadingSubmitInput; output: ReadingAttemptResult }
  [IPC.READING_RESULT]: { input: { attemptId: number }; output: ReadingAttemptResult }
  [IPC.READING_AI_EXPLAIN]: { input: ReadingAiExplainInput; output: ReadingAiExplainResult }

  // ---- Mock Exam ----
  [IPC.MOCK_LIST_PAPERS]: { input: void; output: MockLobbyOverview }
  [IPC.MOCK_START]: { input: MockStartInput; output: MockExamPayload }
  [IPC.MOCK_SAVE_CHECKPOINT]: {
    input: { sessionId: string; draft: MockDraftPayload }
    output: void
  }
  [IPC.MOCK_SUBMIT]: { input: MockSubmitInput; output: MockScoreReportData }
  [IPC.MOCK_GET_RESULT]: { input: { sessionId: string }; output: MockScoreReportData }
  [IPC.MOCK_GRADE_SUBJECTIVE]: {
    input: { sessionId: string; requestId?: string }
    output: MockScoreReportData
  }
  [IPC.MOCK_SET_SELF_SCORE]: { input: MockSetSelfScoreInput; output: MockScoreReportData }
  [IPC.MOCK_ABANDON]: { input: { sessionId: string }; output: void }
  [IPC.MOCK_SET_CLOSE_GUARD]: { input: { active: boolean }; output: void }
  [IPC.MOCK_FLUSH_ACK]: { input: void; output: void }

  // ---- Data Backup / Export ----
  [IPC.DATA_EXPORT_BACKUP]: { input: void; output: DataExportResult }
  [IPC.DATA_IMPORT_BACKUP]: { input: void; output: DataBackupImportResult }
  [IPC.DATA_EXPORT_VOCAB_CSV]: { input: void; output: DataExportResult }
  [IPC.DATA_EXPORT_WRONGBOOK_MD]: { input: void; output: DataExportResult }
  [IPC.DATA_RELAUNCH]: { input: void; output: void }

  // ---- Auto Updater ----
  [IPC.UPDATE_CHECK]: { input: void; output: UpdateStatus }
  [IPC.UPDATE_DOWNLOAD]: { input: void; output: UpdateStatus }
  [IPC.UPDATE_INSTALL]: { input: void; output: void }

  // ---- Ambient ----
  [IPC.AMBIENT_LIST]: { input: void; output: AmbientListResult }
  [IPC.AMBIENT_OPEN_FOLDER]: { input: void; output: { path: string } }

  // ---- Window ----
  [IPC.WINDOW_SET_TITLEBAR_OVERLAY]: { input: TitleBarOverlaySyncInput; output: void }

  // ---- Text Annotations ----
  [IPC.ANNOTATION_LIST]: {
    input: TextAnnotationListQuery | undefined
    output: TextAnnotationItem[]
  }
  [IPC.ANNOTATION_CREATE]: {
    input: TextAnnotationCreateInput
    output: TextAnnotationItem
  }
  [IPC.ANNOTATION_UPDATE]: {
    input: TextAnnotationUpdateInput
    output: TextAnnotationItem
  }
  [IPC.ANNOTATION_DELETE]: { input: { id: number }; output: void }
  [IPC.ANNOTATION_TRANSLATE]: {
    input: TextAnnotationTranslateInput
    output: TextAnnotationTranslateResult
  }
  [IPC.ANNOTATION_COLOR_LABELS_GET]: { input: void; output: AnnotationColorLabels }
  [IPC.ANNOTATION_COLOR_LABELS_SET]: {
    input: AnnotationColorLabels
    output: AnnotationColorLabels
  }
}

export type IpcInvokeChannel = keyof IpcInvokeMap

/** 编译期守卫：保证 IPC 中登记的每一条通道都在 IpcInvokeMap 中有契约映射 */
type _MissingChannels = Exclude<(typeof IPC)[keyof typeof IPC], keyof IpcInvokeMap>
const _assertAllChannelsMapped: _MissingChannels extends never ? true : never = true
void _assertAllChannelsMapped
