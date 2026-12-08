import type { TranscriptLine } from './types/domain'

export type ReplayGranularity = 'answerSentence' | 'answerContext' | 'questionStem'

export interface ReplayWindow {
  granularity: ReplayGranularity
  label: string
  startMs: number
  endMs: number
}

function isValidWindow(startMs: number, endMs: number): boolean {
  return Number.isFinite(startMs) && Number.isFinite(endMs) && startMs >= 0 && endMs > startMs
}

function isQuestionStemLine(line: TranscriptLine): boolean {
  const text = line.textEn.trim()
  if (!text) return false
  if (/^(?:question\s*\d+|q\s*\d+)\b/i.test(text)) return true
  if (line.speaker && /^(?:question|narrator)$/i.test(line.speaker.trim())) return true
  return text.endsWith('?')
}

/**
 * 根据题目时间范围 / questionId 与原文句段，推导出三粒度精听时间窗：
 * - answerSentence：核心定位句
 * - answerContext：答案上下文（前后各扩 1 句）
 * - questionStem：题目提问句
 */
export function buildQuestionReplayWindows(
  question: { audioStartMs?: number | null; audioEndMs?: number | null; id?: number },
  transcripts: TranscriptLine[]
): ReplayWindow[] {
  const ordered = [...transcripts].sort((a, b) => a.seq - b.seq || a.startMs - b.startMs)
  const qStart = question.audioStartMs
  const qEnd = question.audioEndMs
  const hasQuestionSpan =
    typeof qStart === 'number' &&
    typeof qEnd === 'number' &&
    isValidWindow(qStart, qEnd)

  let matchedIndices: number[] = []
  if (typeof question.id === 'number') {
    matchedIndices = ordered.reduce<number[]>((acc, line, idx) => {
      if (line.questionId === question.id) acc.push(idx)
      return acc
    }, [])
  }

  if (matchedIndices.length === 0 && hasQuestionSpan) {
    matchedIndices = ordered.reduce<number[]>((acc, line, idx) => {
      if (line.endMs > qStart && line.startMs < qEnd) acc.push(idx)
      return acc
    }, [])
  }

  if (matchedIndices.length === 0) {
    if (hasQuestionSpan) {
      return [
        {
          granularity: 'answerSentence',
          label: '核心定位句',
          startMs: qStart,
          endMs: qEnd
        }
      ]
    }
    return []
  }

  const lastMatchedIdx = matchedIndices[matchedIndices.length - 1]
  const stemIdx =
    matchedIndices.length > 1 && isQuestionStemLine(ordered[lastMatchedIdx])
      ? lastMatchedIdx
      : matchedIndices.length === 1 && isQuestionStemLine(ordered[lastMatchedIdx])
        ? lastMatchedIdx
        : null

  const answerIndices =
    stemIdx !== null && matchedIndices.length > 1
      ? matchedIndices.filter((idx) => idx !== stemIdx)
      : matchedIndices

  const firstAnswerIdx = answerIndices[0]
  const lastAnswerIdx = answerIndices[answerIndices.length - 1]
  const ctxStartIdx = Math.max(0, firstAnswerIdx - 1)
  const ctxEndIdx = Math.min(ordered.length - 1, lastAnswerIdx + 1)

  const windows: ReplayWindow[] = []

  const answerStartMs = ordered[firstAnswerIdx].startMs
  const answerEndMs = ordered[lastAnswerIdx].endMs
  if (isValidWindow(answerStartMs, answerEndMs)) {
    windows.push({
      granularity: 'answerSentence',
      label: '核心定位句',
      startMs: answerStartMs,
      endMs: answerEndMs
    })
  } else if (hasQuestionSpan) {
    windows.push({
      granularity: 'answerSentence',
      label: '核心定位句',
      startMs: qStart,
      endMs: qEnd
    })
  }

  const ctxStartMs = ordered[ctxStartIdx].startMs
  const ctxEndMs = ordered[ctxEndIdx].endMs
  if (isValidWindow(ctxStartMs, ctxEndMs)) {
    windows.push({
      granularity: 'answerContext',
      label: '答案上下文',
      startMs: ctxStartMs,
      endMs: ctxEndMs
    })
  }

  if (stemIdx !== null) {
    const stemLine = ordered[stemIdx]
    if (isValidWindow(stemLine.startMs, stemLine.endMs)) {
      windows.push({
        granularity: 'questionStem',
        label: '题目提问句',
        startMs: stemLine.startMs,
        endMs: stemLine.endMs
      })
    }
  }

  return windows
}
