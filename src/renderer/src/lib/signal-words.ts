/**
 * 听力原文逻辑/学术信号词本地正则识别与切分工具（纯前端零 API 依赖）。
 *
 * - sectionB（听力篇章 / 新闻报道）：5 类逻辑信号词
 *   转折对比 / 因果推导 / 并列递进 / 举例说明 / 总结强调
 * - sectionC（讲座讲话）：6 类学术信号词
 *   讲座框架 / 转折反驳 / 因果机制 / 定义强调 / 研究例证 / 观点态度
 */

export type SignalWordMode = 'sectionB' | 'sectionC'

export type SignalWordCategory =
  | 'contrast'
  | 'cause_effect'
  | 'enumeration'
  | 'example'
  | 'conclusion'
  | 'topic_structure'
  | 'definition_emphasis'
  | 'evidence_research'
  | 'attitude_stance'

export interface SignalCategoryMeta {
  id: SignalWordCategory
  label: string
  shortLabel: string
  /** 克制的出版物下划线与轻底纹样式，适配 Editorial 与 Studio 双表面 */
  markClassName: string
  dotClassName: string
}

export const SIGNAL_CATEGORY_META: Readonly<Record<SignalWordCategory, SignalCategoryMeta>> = {
  contrast: {
    id: 'contrast',
    label: '转折对比',
    shortLabel: '转折',
    markClassName:
      'rounded-xs bg-warn-soft/80 px-0.5 font-medium text-ink underline decoration-warn decoration-2 underline-offset-4',
    dotClassName: 'bg-warn'
  },
  cause_effect: {
    id: 'cause_effect',
    label: '因果推导',
    shortLabel: '因果',
    markClassName:
      'rounded-xs bg-accent-soft/85 px-0.5 font-medium text-ink underline decoration-accent decoration-2 underline-offset-4',
    dotClassName: 'bg-accent'
  },
  enumeration: {
    id: 'enumeration',
    label: '并列递进',
    shortLabel: '递进',
    markClassName:
      'rounded-xs bg-surface-sunken px-0.5 font-medium text-ink underline decoration-ink-2/70 decoration-dotted decoration-2 underline-offset-4',
    dotClassName: 'bg-ink-2'
  },
  example: {
    id: 'example',
    label: '举例说明',
    shortLabel: '举例',
    markClassName:
      'rounded-xs bg-ok-soft/75 px-0.5 font-medium text-ink underline decoration-ok/80 decoration-dotted decoration-2 underline-offset-4',
    dotClassName: 'bg-ok'
  },
  conclusion: {
    id: 'conclusion',
    label: '总结强调',
    shortLabel: '总结',
    markClassName:
      'rounded-xs bg-bad-soft/65 px-0.5 font-medium text-ink underline decoration-bad/80 decoration-2 underline-offset-4',
    dotClassName: 'bg-bad'
  },
  topic_structure: {
    id: 'topic_structure',
    label: '讲座框架',
    shortLabel: '框架',
    markClassName:
      'rounded-xs bg-surface-sunken px-0.5 font-medium text-ink underline decoration-ink-2/80 decoration-2 underline-offset-4',
    dotClassName: 'bg-ink-2'
  },
  definition_emphasis: {
    id: 'definition_emphasis',
    label: '定义强调',
    shortLabel: '强调',
    markClassName:
      'rounded-xs bg-bad-soft/65 px-0.5 font-medium text-ink underline decoration-bad/80 decoration-2 underline-offset-4',
    dotClassName: 'bg-bad'
  },
  evidence_research: {
    id: 'evidence_research',
    label: '研究例证',
    shortLabel: '研究',
    markClassName:
      'rounded-xs bg-ok-soft/75 px-0.5 font-medium text-ink underline decoration-ok/80 decoration-2 underline-offset-4',
    dotClassName: 'bg-ok'
  },
  attitude_stance: {
    id: 'attitude_stance',
    label: '观点态度',
    shortLabel: '态度',
    markClassName:
      'rounded-xs bg-accent-soft/75 px-0.5 font-medium text-ink underline decoration-accent/80 decoration-dashed decoration-2 underline-offset-4',
    dotClassName: 'bg-accent'
  }
}

export const SECTION_B_CATEGORIES: readonly SignalWordCategory[] = [
  'contrast',
  'cause_effect',
  'enumeration',
  'example',
  'conclusion'
] as const

export const SECTION_C_CATEGORIES: readonly SignalWordCategory[] = [
  'topic_structure',
  'contrast',
  'cause_effect',
  'definition_emphasis',
  'evidence_research',
  'attitude_stance'
] as const

interface RawPatternEntry {
  category: SignalWordCategory
  phrases: readonly string[]
}

const SECTION_B_PATTERNS: readonly RawPatternEntry[] = [
  {
    category: 'contrast',
    phrases: [
      'on the other hand',
      'on the contrary',
      'in spite of',
      'even though',
      'in contrast',
      'rather than',
      'nevertheless',
      'nonetheless',
      'conversely',
      'otherwise',
      'however',
      'although',
      'whereas',
      'despite',
      'instead',
      'though',
      'unlike',
      'while',
      'yet',
      'but'
    ]
  },
  {
    category: 'cause_effect',
    phrases: [
      'as a consequence',
      'as a result',
      'because of',
      'resulting in',
      'result from',
      'result in',
      'owing to',
      'thanks to',
      'lead to',
      'leads to',
      'led to',
      'due to',
      'so that',
      'consequently',
      'accordingly',
      'therefore',
      'because',
      'hence',
      'since',
      'thus'
    ]
  },
  {
    category: 'enumeration',
    phrases: [
      'first of all',
      'in addition',
      "what's more",
      'what is more',
      'not only',
      'furthermore',
      'additionally',
      'moreover',
      'secondly',
      'thirdly',
      'firstly',
      'besides',
      'another',
      'finally',
      'lastly'
    ]
  },
  {
    category: 'example',
    phrases: [
      'for example',
      'for instance',
      'in particular',
      'specifically',
      'including',
      'such as',
      'namely'
    ]
  },
  {
    category: 'conclusion',
    phrases: [
      'most importantly',
      'in conclusion',
      'in summary',
      'to conclude',
      'to sum up',
      'above all',
      'in short',
      'in fact',
      'especially',
      'ultimately',
      'actually',
      'overall',
      'indeed'
    ]
  }
]

const SECTION_C_PATTERNS: readonly RawPatternEntry[] = [
  {
    category: 'topic_structure',
    phrases: [
      "today we're going to",
      'today we are going to',
      "today i'd like to",
      'today i would like to',
      'now let us turn to',
      "let's turn to",
      "let's look at",
      'moving on to',
      'to begin with',
      'first of all',
      'in conclusion',
      'in summary',
      'to sum up',
      'to conclude',
      'firstly',
      'secondly',
      'thirdly',
      'finally',
      'overall'
    ]
  },
  {
    category: 'contrast',
    phrases: [
      'on the other hand',
      'on the contrary',
      'contrary to',
      'in spite of',
      'in contrast',
      'even though',
      'rather than',
      'nevertheless',
      'nonetheless',
      'surprisingly',
      'ironically',
      'conversely',
      'however',
      'although',
      'whereas',
      'despite',
      'instead',
      'unlike',
      'yet'
    ]
  },
  {
    category: 'cause_effect',
    phrases: [
      'as a consequence',
      'as a result',
      'contribute to',
      'contributes to',
      'contributed to',
      'because of',
      'result from',
      'result in',
      'results in',
      'owing to',
      'lead to',
      'leads to',
      'led to',
      'due to',
      'consequently',
      'accordingly',
      'therefore',
      'because',
      'hence',
      'thus'
    ]
  },
  {
    category: 'definition_emphasis',
    phrases: [
      'that is to say',
      'in other words',
      'referred to as',
      'defined as',
      'known as',
      'most importantly',
      'above all',
      'in fact',
      'fundamentally',
      'significantly',
      'essentially',
      'importantly',
      'crucially',
      'actually',
      'notably',
      'indeed'
    ]
  },
  {
    category: 'evidence_research',
    phrases: [
      'experiments demonstrate',
      'researchers found',
      'evidence suggests',
      'research shows',
      'studies show',
      'data indicate',
      'data suggests',
      'according to',
      'for instance',
      'for example',
      'in particular',
      'specifically',
      'such as',
      'namely'
    ]
  },
  {
    category: 'attitude_stance',
    phrases: [
      'proponents claim',
      'critics argue',
      'unfortunately',
      'fortunately',
      'remarkably',
      'emphasize',
      'recommend',
      'arguably',
      'likely to',
      'tend to',
      'suggest',
      'warn'
    ]
  }
]

interface CompiledMatcher {
  regex: RegExp
  categoryByPhrase: Map<string, SignalWordCategory>
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function compileMatcher(entries: readonly RawPatternEntry[]): CompiledMatcher {
  const categoryByPhrase = new Map<string, SignalWordCategory>()
  const uniquePhrases: string[] = []

  for (const entry of entries) {
    for (const raw of entry.phrases) {
      const lower = raw.toLowerCase()
      if (!categoryByPhrase.has(lower)) {
        categoryByPhrase.set(lower, entry.category)
        uniquePhrases.push(lower)
      }
    }
  }

  // 按短语长度降序排列，避免短词抢占长短语（如 in / in fact / in conclusion）
  uniquePhrases.sort((a, b) => b.length - a.length)

  const pattern = uniquePhrases
    .map((phrase) => escapeRegex(phrase).replace(/\s+/g, '\\s+'))
    .join('|')

  return {
    regex: new RegExp(`\\b(?:${pattern})\\b`, 'gi'),
    categoryByPhrase
  }
}

const MATCHERS: Readonly<Record<SignalWordMode, CompiledMatcher>> = {
  sectionB: compileMatcher(SECTION_B_PATTERNS),
  sectionC: compileMatcher(SECTION_C_PATTERNS)
}

export interface SignalWordSegment {
  text: string
  category: SignalWordCategory | null
}

/** 按指定专项模式将英文句子切分为普通文本与信号词片段 */
export function splitTextBySignalWords(
  text: string,
  mode: SignalWordMode
): SignalWordSegment[] {
  if (!text) return []
  const matcher = MATCHERS[mode]
  const regex = new RegExp(matcher.regex.source, matcher.regex.flags)
  const segments: SignalWordSegment[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(text)) !== null) {
    const start = match.index
    const matchedText = match[0]
    if (start > lastIndex) {
      segments.push({ text: text.slice(lastIndex, start), category: null })
    }
    const normalized = matchedText.toLowerCase().replace(/\s+/g, ' ')
    const category = matcher.categoryByPhrase.get(normalized) ?? null
    segments.push({ text: matchedText, category })
    lastIndex = start + matchedText.length
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), category: null })
  }

  return segments
}

/** 获取指定模式对应的信号词分类清单 */
export function getSignalCategoriesForMode(mode: SignalWordMode): readonly SignalWordCategory[] {
  return mode === 'sectionC' ? SECTION_C_CATEGORIES : SECTION_B_CATEGORIES
}
