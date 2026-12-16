/** 710 分全真整卷模考与主观题批改阶段类型。 */
import type { PaperDetail } from './common'
import type { ReadingPaperDetail } from './reading'

// ---- 710 分全真整卷模考 ----

export type MockExamMode = 'strict' | 'free'

export type MockExamSourceType = 'official' | 'composed'

export type MockExamStage = 'writing' | 'listening' | 'reading_translation' | 'done'

export type MockExamStatus = 'in_progress' | 'submitted' | 'abandoned'

export interface MockDraftPayload {
  currentStage: MockExamStage
  stageElapsedMs: {
    writing: number
    listening: number
    reading_translation: number
  }
  listeningBufferRemainingSec?: number
  listeningAudioTimeSec?: number
  listeningAudioEnded?: boolean
  writingText: string
  translationText: string
  listeningAnswers: Record<number, string | null>
  readingAnswers: Record<number, string | null>
  flaggedQuestions: Record<string, boolean>
}

export interface MockOfficialPaperCard {
  level: 'CET4' | 'CET6'
  year: number
  month: number
  setNo: number
  title: string
  listeningPaperId: number
  readingPaperId: number
  wtSetKey: string
  sharedListeningAudio: boolean
  completedCount: number
  bestTotalScore: number | null
}

export interface MockIncompleteSessionInfo {
  sessionId: string
  level: 'CET4' | 'CET6'
  mode: MockExamMode
  sourceType: MockExamSourceType
  title: string
  currentStage: MockExamStage
  startedAt: string
}

export interface MockSessionSummaryItem {
  id: string
  level: 'CET4' | 'CET6'
  mode: MockExamMode
  sourceType: MockExamSourceType
  title: string
  status: MockExamStatus
  listeningScore: number | null
  readingScore: number | null
  writingScore: number | null
  translationScore: number | null
  totalScore: number | null
  startedAt: string
  finishedAt: string | null
}

export interface MockLobbyOverview {
  papers: MockOfficialPaperCard[]
  incompleteSession: MockIncompleteSessionInfo | null
  recentSessions: MockSessionSummaryItem[]
  bestTotalScore: number | null
}

export interface MockStartInput {
  level: 'CET4' | 'CET6'
  sourceType: MockExamSourceType
  year?: number
  month?: number
  setNo?: number
  mode: MockExamMode
  resumeSessionId?: string
}

export interface MockExamPayload {
  sessionId: string
  level: 'CET4' | 'CET6'
  mode: MockExamMode
  sourceType: MockExamSourceType
  title: string
  sharedListeningAudio: boolean
  wtSetKey: string
  startedAt: string
  draft: MockDraftPayload
  writing: {
    topicSummary: string
    directions: string
    openingSentence: string
  }
  translation: {
    category: string
    topicSummary: string
    sourceCn: string
  }
  listening: PaperDetail
  reading: ReadingPaperDetail
}

export interface MockSubmitInput {
  sessionId: string
  draft: MockDraftPayload
}

export interface MockScoreReportData {
  sessionId: string
  level: 'CET4' | 'CET6'
  mode: MockExamMode
  sourceType: MockExamSourceType
  title: string
  wtSetKey: string
  listeningPaperId: number
  readingPaperId: number
  startedAt: string
  finishedAt: string
  totalDurationMs: number
  listeningScore: number
  readingScore: number
  writingScore: number | null
  translationScore: number | null
  totalScore: number | null
  listeningAttemptId: number | null
  readingAttemptId: number | null
  writingSubmissionId: number | null
  translationSubmissionId: number | null
  listeningCorrect: number
  listeningTotal: number
  readingCorrect: number
  readingTotal: number
  writingContent: string
  writingWordCount: number
  writingFeedback: string | null
  writingReference: {
    directions: string
    openingSentence: string
    essay: string
    essayCn: string
  }
  translationContent: string
  translationWordCount: number
  translationFeedback: string | null
  translationReference: {
    sourceCn: string
    transEn: string
  }
}

export interface MockSetSelfScoreInput {
  sessionId: string
  writingScore?: number | null
  translationScore?: number | null
}

/** 710 模考主观题 AI 批改阶段进度 */
export interface MockGradeProgress {
  sessionId: string
  stage: 'starting' | 'writing' | 'translation' | 'scoring'
  label: string
}
