import { useCallback, useEffect, useRef, useState } from 'react'
import type { PaperOptionScanResult, SectionCode } from '@shared/types/domain'
import { call } from '../../lib/ipc'

export interface UseOptionPreScanOptions {
  paperId: number
  ready: boolean
  allowOptionAid: boolean
}

export interface UseOptionPreScanResult {
  optionScan: PaperOptionScanResult | null
  scanLoading: boolean
  scanError: string | null
  vocabModalOpen: boolean
  setVocabModalOpen: React.Dispatch<React.SetStateAction<boolean>>
  aiPreviewSection: SectionCode | null
  setAiPreviewSection: React.Dispatch<React.SetStateAction<SectionCode | null>>
  loadOptionScan: () => Promise<void>
  resetOptionPreScan: () => void
}

export function useOptionPreScan({
  paperId,
  ready,
  allowOptionAid
}: UseOptionPreScanOptions): UseOptionPreScanResult {
  /** 选项扫描与听前辅助弹窗状态 */
  const [optionScan, setOptionScan] = useState<PaperOptionScanResult | null>(null)
  const [scanLoading, setScanLoading] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [vocabModalOpen, setVocabModalOpen] = useState(false)
  const [aiPreviewSection, setAiPreviewSection] = useState<SectionCode | null>(null)

  const mountedRef = useRef(true)
  const paperIdRef = useRef(paperId)
  paperIdRef.current = paperId

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadOptionScan = useCallback(async () => {
    if (!allowOptionAid) return
    setScanLoading(true)
    setScanError(null)
    try {
      const res = await call(() => window.api.vocab.scanOptions(paperId))
      if (mountedRef.current && paperIdRef.current === paperId) {
        setOptionScan(res)
      }
    } catch (error) {
      if (mountedRef.current && paperIdRef.current === paperId) {
        setScanError(error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (mountedRef.current && paperIdRef.current === paperId) {
        setScanLoading(false)
      }
    }
  }, [paperId, allowOptionAid])

  useEffect(() => {
    if (ready && allowOptionAid) {
      void loadOptionScan()
    }
  }, [ready, allowOptionAid, loadOptionScan])

  const resetOptionPreScan = useCallback(() => {
    setOptionScan(null)
    setScanError(null)
    setVocabModalOpen(false)
    setAiPreviewSection(null)
  }, [])

  return {
    optionScan,
    scanLoading,
    scanError,
    vocabModalOpen,
    setVocabModalOpen,
    aiPreviewSection,
    setAiPreviewSection,
    loadOptionScan,
    resetOptionPreScan
  }
}
