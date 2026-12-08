import { registerAppIpc } from './app.ipc'
import { registerAttemptIpc } from './attempt.ipc'
import { registerPaperIpc } from './paper.ipc'
import { registerStatsIpc } from './stats.ipc'
import { registerWrongBookIpc } from './wrongbook.ipc'
import { registerSettingsIpc } from './settings.ipc'
import { registerAiIpc } from './ai.ipc'
import { registerVocabIpc } from './vocab.ipc'
import { registerDictationIpc } from './dictation.ipc'
import { registerDrillIpc } from './drill.ipc'
import { registerWritingTranslationIpc } from './writing-translation.ipc'
import { registerReadingIpc } from './reading.ipc'
import { registerMockExamIpc } from './mock-exam.ipc'
import { registerDataIpc } from './data.ipc'
import { registerUpdateIpc } from './update.ipc'
import { registerAmbientIpc } from './ambient.ipc'
import { registerPronounceIpc } from './pronounce.ipc'
import { registerWindowIpc } from './window.ipc'
import { registerAnnotationIpc } from './annotation.ipc'

/**
 * IPC 注册总入口。
 */
export function registerAllIpc(): void {
  registerAppIpc()
  registerPaperIpc()
  registerAttemptIpc()
  registerWrongBookIpc()
  registerStatsIpc()
  registerSettingsIpc()
  registerAiIpc()
  registerVocabIpc()
  registerDictationIpc()
  registerDrillIpc()
  registerWritingTranslationIpc()
  registerReadingIpc()
  registerMockExamIpc()
  registerDataIpc()
  registerUpdateIpc()
  registerAmbientIpc()
  registerPronounceIpc()
  registerWindowIpc()
  registerAnnotationIpc()
}
