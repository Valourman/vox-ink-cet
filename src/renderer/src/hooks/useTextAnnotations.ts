import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  AnnotationColorLabels,
  TextAnnotationColor,
  TextAnnotationCreateInput,
  TextAnnotationItem,
  TextAnnotationTargetType,
  TextAnnotationTranslateInput,
  TextAnnotationTranslateResult,
  TextAnnotationUpdateInput
} from '@shared/types/domain'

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

export const ANNOTATION_COLOR_STYLES: Record<
  TextAnnotationColor,
  {
    markClass: string
    dotClass: string
    ringClass: string
    badgeClass: string
  }
> = {
  amber: {
    markClass:
      'bg-amber-200/70 text-ink border-b-2 border-amber-500/80 dark:bg-amber-500/30 dark:border-amber-400/80',
    dotClass: 'bg-amber-500',
    ringClass: 'ring-amber-500',
    badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
  },
  rose: {
    markClass:
      'bg-rose-200/70 text-ink border-b-2 border-rose-500/80 dark:bg-rose-500/30 dark:border-rose-400/80',
    dotClass: 'bg-rose-500',
    ringClass: 'ring-rose-500',
    badgeClass: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
  },
  teal: {
    markClass:
      'bg-teal-200/70 text-ink border-b-2 border-teal-500/80 dark:bg-teal-500/30 dark:border-teal-400/80',
    dotClass: 'bg-teal-500',
    ringClass: 'ring-teal-500',
    badgeClass: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300'
  },
  violet: {
    markClass:
      'bg-violet-200/70 text-ink border-b-2 border-violet-500/80 dark:bg-violet-500/30 dark:border-violet-400/80',
    dotClass: 'bg-violet-500',
    ringClass: 'ring-violet-500',
    badgeClass: 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
  }
}

export interface UseTextAnnotationsResult {
  annotations: TextAnnotationItem[]
  byTargetId: Record<string, TextAnnotationItem[]>
  colorLabels: AnnotationColorLabels
  loading: boolean
  create: (input: TextAnnotationCreateInput) => Promise<TextAnnotationItem | null>
  update: (input: TextAnnotationUpdateInput) => Promise<TextAnnotationItem | null>
  remove: (id: number) => Promise<void>
  translate: (input: TextAnnotationTranslateInput) => Promise<TextAnnotationTranslateResult>
  reload: () => Promise<void>
}

export function useTextAnnotations(
  paperRef: string | null | undefined,
  targetType: TextAnnotationTargetType,
  disabled = false
): UseTextAnnotationsResult {
  const [annotations, setAnnotations] = useState<TextAnnotationItem[]>([])
  const [colorLabels, setColorLabels] = useState<AnnotationColorLabels>(
    DEFAULT_ANNOTATION_COLOR_LABELS
  )
  const [loading, setLoading] = useState(false)

  const reload = useCallback(async () => {
    if (disabled || !paperRef || !window.api?.annotation) {
      setAnnotations([])
      return
    }
    setLoading(true)
    try {
      const [list, labels] = await Promise.all([
        window.api.annotation.list({ paperRef, targetType }),
        window.api.annotation.getColorLabels().catch(() => DEFAULT_ANNOTATION_COLOR_LABELS)
      ])
      setAnnotations(list)
      setColorLabels(labels)
    } catch {
      // 静默回退，避免影响做题主流程
    } finally {
      setLoading(false)
    }
  }, [disabled, paperRef, targetType])

  useEffect(() => {
    if (disabled || !paperRef || !window.api?.annotation) {
      setAnnotations([])
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    Promise.all([
      window.api.annotation.list({ paperRef, targetType }),
      window.api.annotation.getColorLabels().catch(() => DEFAULT_ANNOTATION_COLOR_LABELS)
    ])
      .then(([list, labels]) => {
        if (cancelled) return
        setAnnotations(list)
        setColorLabels(labels)
      })
      .catch(() => {
        if (cancelled) return
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [disabled, paperRef, targetType])

  const byTargetId = useMemo(() => {
    const grouped: Record<string, TextAnnotationItem[]> = {}
    for (const item of annotations) {
      const list = grouped[item.targetId]
      if (list) {
        list.push(item)
      } else {
        grouped[item.targetId] = [item]
      }
    }
    for (const list of Object.values(grouped)) {
      if (list.length > 1) {
        list.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset)
      }
    }
    return grouped
  }, [annotations])

  const create = useCallback(
    async (input: TextAnnotationCreateInput): Promise<TextAnnotationItem | null> => {
      if (disabled || !window.api?.annotation) return null
      const created = await window.api.annotation.create(input)
      setAnnotations((prev) => [...prev.filter((item) => item.id !== created.id), created])
      return created
    },
    [disabled]
  )

  const update = useCallback(
    async (input: TextAnnotationUpdateInput): Promise<TextAnnotationItem | null> => {
      if (disabled || !window.api?.annotation) return null
      let snapshot: TextAnnotationItem[] = []
      setAnnotations((prev) => {
        snapshot = prev
        return prev.map((item) => {
          if (item.id !== input.id) return item
          return {
            ...item,
            color: input.color ?? item.color,
            note: input.note !== undefined ? input.note : item.note,
            translation: input.translation !== undefined ? input.translation : item.translation
          }
        })
      })
      try {
        const updated = await window.api.annotation.update(input)
        setAnnotations((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
        return updated
      } catch (err) {
        setAnnotations(snapshot)
        throw err
      }
    },
    [disabled]
  )

  const remove = useCallback(
    async (id: number): Promise<void> => {
      if (disabled || !window.api?.annotation) return
      let snapshot: TextAnnotationItem[] = []
      setAnnotations((prev) => {
        snapshot = prev
        return prev.filter((item) => item.id !== id)
      })
      try {
        await window.api.annotation.delete(id)
      } catch (err) {
        setAnnotations(snapshot)
        throw err
      }
    },
    [disabled]
  )

  const translate = useCallback(
    async (input: TextAnnotationTranslateInput): Promise<TextAnnotationTranslateResult> => {
      if (disabled || !window.api?.annotation) {
        throw new Error('当前模式不支持划句翻译')
      }
      const res = await window.api.annotation.translate(input)
      if (input.annotationId) {
        setAnnotations((prev) =>
          prev.map((item) =>
            item.id === input.annotationId ? { ...item, translation: res.translation } : item
          )
        )
      }
      return res
    },
    [disabled]
  )

  return {
    annotations,
    byTargetId,
    colorLabels,
    loading,
    create,
    update,
    remove,
    translate,
    reload
  }
}
