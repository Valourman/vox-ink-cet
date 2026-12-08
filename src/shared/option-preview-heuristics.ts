export type OptionHeuristicTagKind =
  | 'extreme'
  | 'attitude_positive'
  | 'attitude_negative'
  | 'contrast_limit'
  | 'theme_recurrence'

export interface OptionHeuristicTag {
  kind: OptionHeuristicTagKind
  label: string
  matchedTokens: string[]
}

export interface OfflineOptionInput {
  label: string
  content: string
}

export interface OfflineOptionPreviewResult {
  tagsByLabel: Partial<Record<string, OptionHeuristicTag[]>>
  predictedFocus: string
  themeKeywords: string[]
}

const EXTREME_WORDS = [
  'always',
  'never',
  'only',
  'completely',
  'totally',
  'all',
  'none',
  'every',
  'everything',
  'everyone',
  'everywhere',
  'must',
  'impossible',
  'inevitable',
  'inevitably',
  'definitely',
  'certainly',
  'entirely',
  'solely',
  'exclusively',
  'forever',
  'nobody',
  'nothing',
  'neither',
  'nor'
] as const

const POSITIVE_ATTITUDE_WORDS = [
  'optimistic',
  'supportive',
  'beneficial',
  'promising',
  'enthusiastic',
  'favorable',
  'favourable',
  'positive',
  'encouraging',
  'confident',
  'appreciative',
  'hopeful',
  'approving',
  'constructive',
  'impressed',
  'excited',
  'satisfied'
] as const

const NEGATIVE_ATTITUDE_WORDS = [
  'skeptical',
  'sceptical',
  'critical',
  'disappointed',
  'disappointing',
  'harmful',
  'doubtful',
  'pessimistic',
  'negative',
  'concerned',
  'worried',
  'opposed',
  'disapproving',
  'cautious',
  'hesitant',
  'frustrated',
  'reluctant',
  'suspicious',
  'indifferent'
] as const

const CONTRAST_LIMIT_PHRASES = [
  'on the contrary',
  'compared with',
  'compared to',
  'in contrast',
  'rather than',
  'instead of',
  'as well as',
  'more than',
  'less than',
  'however',
  'despite',
  'although',
  'though',
  'unlike',
  'whereas',
  'while',
  'unless',
  'except',
  'yet'
] as const

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'they',
  'them',
  'their',
  'there',
  'these',
  'those',
  'have',
  'has',
  'had',
  'are',
  'was',
  'were',
  'been',
  'being',
  'will',
  'would',
  'could',
  'should',
  'can',
  'may',
  'might',
  'must',
  'shall',
  'not',
  'but',
  'about',
  'into',
  'over',
  'after',
  'before',
  'under',
  'between',
  'through',
  'during',
  'without',
  'within',
  'along',
  'against',
  'among',
  'around',
  'because',
  'since',
  'when',
  'where',
  'which',
  'who',
  'whom',
  'whose',
  'what',
  'how',
  'why',
  'more',
  'most',
  'less',
  'least',
  'much',
  'many',
  'some',
  'any',
  'each',
  'other',
  'another',
  'such',
  'very',
  'just',
  'also',
  'even',
  'still',
  'only',
  'than',
  'then',
  'well',
  'good',
  'bad',
  'new',
  'old',
  'high',
  'low',
  'long',
  'short',
  'make',
  'made',
  'take',
  'took',
  'taken',
  'give',
  'gave',
  'given',
  'get',
  'got',
  'keep',
  'kept',
  'find',
  'found',
  'know',
  'knew',
  'think',
  'thought',
  'want',
  'need',
  'help',
  'show',
  'seem',
  'feel',
  'become',
  'became',
  'way',
  'ways',
  'thing',
  'things',
  'people',
  'person',
  'one',
  'two',
  'first',
  'last',
  'own',
  'same',
  'different',
  'able',
  'likely',
  'too',
  'she',
  'her',
  'his',
  'him',
  'its',
  'our',
  'you',
  'your',
  'man',
  'woman',
  'men',
  'women'
])

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function matchLexicon(text: string, entries: readonly string[]): string[] {
  const matched: string[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const pattern = new RegExp(`\\b${escapeRegExp(entry)}\\b`, 'i')
    if (pattern.test(text)) {
      const normalized = entry.toLowerCase()
      if (!seen.has(normalized)) {
        seen.add(normalized)
        matched.push(normalized)
      }
    }
  }
  return matched
}

function extractContentTokens(text: string): Set<string> {
  const tokens = new Set<string>()
  const matches = text.toLowerCase().match(/[a-z]{3,}/g)
  if (!matches) return tokens
  for (const word of matches) {
    if (!STOP_WORDS.has(word)) {
      tokens.add(word)
    }
  }
  return tokens
}

function collectQuestionTokens(options: ReadonlyArray<OfflineOptionInput>): Set<string> {
  const combined = new Set<string>()
  for (const opt of options) {
    for (const token of extractContentTokens(opt.content)) {
      combined.add(token)
    }
  }
  return combined
}

/**
 * 纯离线启发式分析单题 4 个选项及同篇章相邻题选项，零延迟输出选项特征标签与考点预判。
 */
export function analyzeQuestionOptionsOffline(
  options: ReadonlyArray<OfflineOptionInput>,
  siblingQuestionsOptions?: ReadonlyArray<ReadonlyArray<OfflineOptionInput>>
): OfflineOptionPreviewResult {
  const tagsByLabel: Partial<Record<string, OptionHeuristicTag[]>> = {}

  // 1. 计算跨题高频复现主题词（在当前题及同篇章其他题中至少出现于 2 道不同题目的实词）
  let themeKeywords: string[] = []
  if (siblingQuestionsOptions && siblingQuestionsOptions.length > 0) {
    const currentTokens = collectQuestionTokens(options)
    const docFreq = new Map<string, number>()

    for (const token of currentTokens) {
      docFreq.set(token, 1)
    }

    for (const siblingOpts of siblingQuestionsOptions) {
      const siblingTokens = collectQuestionTokens(siblingOpts)
      for (const token of siblingTokens) {
        if (currentTokens.has(token)) {
          docFreq.set(token, (docFreq.get(token) ?? 0) + 1)
        }
      }
    }

    themeKeywords = Array.from(docFreq.entries())
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
      .slice(0, 5)
      .map(([word]) => word)
  }

  let hasExtreme = false
  let hasPositive = false
  let hasNegative = false
  let hasContrast = false

  for (const option of options) {
    const tags: OptionHeuristicTag[] = []
    const text = option.content

    const extremeMatches = matchLexicon(text, EXTREME_WORDS)
    if (extremeMatches.length > 0) {
      hasExtreme = true
      tags.push({
        kind: 'extreme',
        label: '绝对/极端词',
        matchedTokens: extremeMatches
      })
    }

    const positiveMatches = matchLexicon(text, POSITIVE_ATTITUDE_WORDS)
    if (positiveMatches.length > 0) {
      hasPositive = true
      tags.push({
        kind: 'attitude_positive',
        label: '正向态度词',
        matchedTokens: positiveMatches
      })
    }

    const negativeMatches = matchLexicon(text, NEGATIVE_ATTITUDE_WORDS)
    if (negativeMatches.length > 0) {
      hasNegative = true
      tags.push({
        kind: 'attitude_negative',
        label: '负向态度词',
        matchedTokens: negativeMatches
      })
    }

    const contrastMatches = matchLexicon(text, CONTRAST_LIMIT_PHRASES)
    if (contrastMatches.length > 0) {
      hasContrast = true
      tags.push({
        kind: 'contrast_limit',
        label: '比较/转折限定词',
        matchedTokens: contrastMatches
      })
    }

    if (themeKeywords.length > 0) {
      const optionTokens = extractContentTokens(text)
      const matchedThemes = themeKeywords.filter((kw) => optionTokens.has(kw))
      if (matchedThemes.length > 0) {
        tags.push({
          kind: 'theme_recurrence',
          label: '跨题复现主题词',
          matchedTokens: matchedThemes
        })
      }
    }

    if (tags.length > 0) {
      tagsByLabel[option.label] = tags
    }
  }

  const focusParts: string[] = []
  if (themeKeywords.length > 0) {
    focusParts.push(`高频主题围绕「${themeKeywords.slice(0, 3).join(' / ')}」`)
  }
  if (hasPositive || hasNegative) {
    focusParts.push('含态度倾向词，留意说话人语气与评价')
  }
  if (hasExtreme) {
    focusParts.push('含绝对化表述，听音注意限定条件或反例')
  }
  if (hasContrast) {
    focusParts.push('含比较/转折信号，留意前后对比与让步关系')
  }

  const predictedFocus =
    focusParts.length > 0
      ? `${focusParts.join('；')}。`
      : '选项表述较均衡，建议结合差异焦点词捕捉关键细节。'

  return {
    tagsByLabel,
    predictedFocus,
    themeKeywords
  }
}
