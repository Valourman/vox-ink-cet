import type { TranscriptLine } from './types/domain'
import type { EvidenceWindow } from './types/section-drill'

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

export interface BuildEvidenceReplayWindowsParams {
  qNo: number
  evidenceWindow: EvidenceWindow | null | undefined
  transcripts: TranscriptLine[]
  bodyEndMs?: number | null
}

function isNextHeaderOrEnding(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  if (/^\s*(?:Questions?\s+\d+\b|\d+\s*[.:]$)/i.test(trimmed)) return true
  if (/^\s*(?:News\s+Report|Conversation|Passage|Recording|Talk|Lecture)\s+(?:\d+|one|two|three|four|to|too|when)\b/i.test(trimmed)) {
    return true
  }
  if (/\b(?:this|that)\s+is\s+the\s+end\s+of\s+listening\b/i.test(trimmed)) return true
  return false
}

/**
 * 基于精准派生的新版 EvidenceWindow 与单元原文，输出三粒度复听窗：
 * - answerSentence：[anchorStartMs, anchorEndMs]（核心证据句组精准起止）
 * - answerContext：[startMs, endMs]（仅当比核心定位句宽 >= 300ms 时输出）
 * - questionStem：优先在 bodyEndMs 之后匹配 Question <qNo> 标头及其紧随题干句合并
 */
export function buildEvidenceReplayWindows(
  params: BuildEvidenceReplayWindowsParams
): ReplayWindow[] {
  const { qNo, evidenceWindow, transcripts, bodyEndMs } = params
  if (!evidenceWindow) return []

  const windows: ReplayWindow[] = []

  if (isValidWindow(evidenceWindow.anchorStartMs, evidenceWindow.anchorEndMs)) {
    windows.push({
      granularity: 'answerSentence',
      label: '核心定位句',
      startMs: evidenceWindow.anchorStartMs,
      endMs: evidenceWindow.anchorEndMs
    })
  }

  const contextGainMs =
    Math.max(0, evidenceWindow.anchorStartMs - evidenceWindow.startMs) +
    Math.max(0, evidenceWindow.endMs - evidenceWindow.anchorEndMs)
  if (isValidWindow(evidenceWindow.startMs, evidenceWindow.endMs) && contextGainMs >= 300) {
    windows.push({
      granularity: 'answerContext',
      label: '答案上下文',
      startMs: evidenceWindow.startMs,
      endMs: evidenceWindow.endMs
    })
  }

  if (transcripts.length > 0 && Number.isInteger(qNo) && qNo > 0) {
    const ordered = [...transcripts].sort((a, b) => a.seq - b.seq || a.startMs - b.startMs)
    const explicitQRe = new RegExp(
      `^\\s*Questions?\\s+0*${qNo}(?!\\s*(?:to|through|and|[-–—])\\s*(?:\\d|[a-z]+\\b))(?:\\b|\\s*[.:])`,
      'i'
    )
    const bareNumQRe = new RegExp(`^\\s*0*${qNo}\\s*[.:]?$`)
    const rangeIntroRe = /\bare\s+based\s+on\b/i

    const hasBodyEnd = typeof bodyEndMs === 'number' && Number.isFinite(bodyEndMs) && bodyEndMs > 0
    const searchStartIdx = hasBodyEnd
      ? ordered.findIndex((line) => line.startMs >= bodyEndMs - 500)
      : 0

    let stemIdx = -1
    if (searchStartIdx >= 0) {
      for (let i = searchStartIdx; i < ordered.length; i++) {
        const txt = ordered[i]!.textEn
        if (!rangeIntroRe.test(txt) && explicitQRe.test(txt)) {
          stemIdx = i
          break
        }
      }
      if (stemIdx < 0 && hasBodyEnd) {
        for (let i = searchStartIdx; i < ordered.length; i++) {
          if (bareNumQRe.test(ordered[i]!.textEn.trim())) {
            stemIdx = i
            break
          }
        }
      }
    }

    if (stemIdx < 0) {
      stemIdx = ordered.findIndex(
        (line) => !rangeIntroRe.test(line.textEn) && explicitQRe.test(line.textEn)
      )
    }

    if (stemIdx >= 0) {
      const headerLine = ordered[stemIdx]!
      const stemStartMs = headerLine.startMs
      let stemEndMs = headerLine.endMs
      let lastMergedLine = headerLine
      const isPureHeader = /^\s*(?:Questions?\s+)?0*\d+\s*[.:]?$/i.test(headerLine.textEn.trim())

      for (let k = 1; k <= 2 && stemIdx + k < ordered.length; k++) {
        const nextLine = ordered[stemIdx + k]!
        if (isNextHeaderOrEnding(nextLine.textEn)) break
        const gapOk = nextLine.startMs - lastMergedLine.endMs <= 2000
        const prevEndsWithQ = lastMergedLine.textEn.trim().endsWith('?')
        if (k === 1) {
          if (!isPureHeader && (prevEndsWithQ || !gapOk)) break
        } else {
          if (prevEndsWithQ || !gapOk) break
        }
        stemEndMs = Math.max(stemEndMs, nextLine.endMs)
        lastMergedLine = nextLine
        if (nextLine.textEn.trim().endsWith('?')) break
      }

      if (isValidWindow(stemStartMs, stemEndMs)) {
        windows.push({
          granularity: 'questionStem',
          label: '题目提问句',
          startMs: stemStartMs,
          endMs: stemEndMs
        })
      }
    }
  }

  return windows
}
