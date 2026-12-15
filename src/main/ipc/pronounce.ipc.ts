import { z } from 'zod'
import { IPC } from '../../shared/ipc-channels'
import { pronounceService } from '../services/media/pronounce.service'
import { typedValidatedHandle, typedValidatedHandleAsync } from './helpers'

const accentSchema = z.enum(['us', 'uk'])
const kindSchema = z.enum(['word', 'sentence'])
const providerSchema = z.enum(['auto', 'google', 'edge', 'baidu', 'ai'])

const resolveSchema = z.object({
  text: z.string().max(500),
  accent: accentSchema,
  kind: kindSchema.optional(),
  provider: providerSchema.optional(),
  voice: z.string().max(120).optional()
})

const prefetchSchema = z.object({
  texts: z.array(z.string().max(500)).max(50),
  accent: accentSchema,
  kind: kindSchema.optional(),
  provider: providerSchema.optional(),
  voice: z.string().max(120).optional()
})

export function registerPronounceIpc(): void {
  typedValidatedHandleAsync(
    IPC.VOCAB_PRONOUNCE_RESOLVE,
    resolveSchema,
    '解析发音参数不合法',
    (input) =>
      pronounceService.resolvePronunciation(input.text, input.accent, {
        kind: input.kind,
        provider: input.provider,
        voice: input.voice
      }),
    'UNKNOWN'
  )

  typedValidatedHandle(
    IPC.VOCAB_PRONOUNCE_PREFETCH,
    prefetchSchema,
    '预取发音参数不合法',
    (input) => {
      void pronounceService.prefetchPronunciations(input.texts, input.accent, {
        kind: input.kind,
        provider: input.provider,
        voice: input.voice
      })
    },
    'UNKNOWN'
  )

  typedValidatedHandleAsync(
    IPC.VOCAB_PRONOUNCE_CACHE_STATS,
    z.void(),
    '获取发音缓存统计参数不合法',
    () => pronounceService.getPronounceCacheStats(),
    'UNKNOWN'
  )

  typedValidatedHandleAsync(
    IPC.VOCAB_PRONOUNCE_CLEAR_CACHE,
    z.void(),
    '清理发音缓存参数不合法',
    () => pronounceService.clearPronounceCache(),
    'UNKNOWN'
  )
}
