import type { ChatMessage } from '../../llm/openai.provider'
import { derivePromptVersion } from './version'

const ANNOTATION_TRANSLATE_SYSTEM_PROMPT = `你是一位严谨的大学英语四六级（CET-4 / CET-6）双语翻译与精读助手。
请将用户划选的英文句子或片段翻译为简体中文（结合提供的上下文语境给出精准的直译与自然流畅的语境意译）。
严格要求：
1. 只输出精炼的简体中文译文；若直译与语境意译存在明显差异（如习语、熟词僻义、倒装/省略或指代），可用一行简短补充说明（如“直译：…；语境意译：…”或“注：…”），不要输出任何前言、问候、Markdown 标题或多余解释。
2. 保持原句逻辑关系、时态语态与指代准确，不漏译、不擅自扩写。`

export const ANNOTATION_TRANSLATE_PROMPT_VERSION = derivePromptVersion(
  'annotation-translate',
  ANNOTATION_TRANSLATE_SYSTEM_PROMPT
)

export function buildAnnotationTranslateMessages(
  text: string,
  context?: string | null
): ChatMessage[] {
  const cleanText = text.trim()
  const cleanContext = context?.trim()
  const lines = [`【待翻译英文片段】\n${cleanText}`]
  if (cleanContext && cleanContext !== cleanText) {
    lines.push(`【所在上下文语境】\n${cleanContext}`)
  }
  return [
    { role: 'system', content: ANNOTATION_TRANSLATE_SYSTEM_PROMPT },
    { role: 'user', content: lines.join('\n\n') }
  ]
}
