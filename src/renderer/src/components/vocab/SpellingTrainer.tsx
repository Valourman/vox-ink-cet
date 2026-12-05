import { useEffect, useMemo, useRef, useState } from 'react'
import type { WordbookWordCard } from '@shared/types/domain'
import { cn } from '../../lib/cn'
import { speakWord } from '../../lib/pronounce'
import {
  getEffectiveShortcutLabel,
  hasOpenModal,
  hasOpenPopover,
  isImeComposing,
  isShortcutRecording,
  matchesShortcut
} from '../../lib/shortcuts'
import { useSettingsStore } from '../../stores/settings.store'
import { Badge, Button, InlineAlert, Kbd, SparklesIcon, Spinner } from '../ui'
import { SentencePronounceButton, USPronounceButton } from './PronounceControls'

interface SpellingTrainerProps {
  card: WordbookWordCard
  submitting: boolean
  variant?: 'spelling' | 'cloze'
  onComplete: (rating: number) => void
  onMarkFamiliar?: () => void
  onTranslateExample?: () => void
  translatingExample?: boolean
}

interface SentenceSegment {
  type: 'text' | 'blank'
  content: string
}

const IRREGULAR_FORMS: Record<string, readonly string[]> = {
  arise: ['arose', 'arisen'],
  awake: ['awoke', 'awoken'],
  be: ['am', 'is', 'are', 'was', 'were', 'been', 'being'],
  bear: ['bore', 'born', 'borne'],
  beat: ['beaten'],
  become: ['became'],
  begin: ['began', 'begun', 'beginning'],
  bend: ['bent'],
  bind: ['bound'],
  bite: ['bit', 'bitten', 'biting'],
  bleed: ['bled'],
  blow: ['blew', 'blown'],
  break: ['broke', 'broken'],
  breed: ['bred'],
  bring: ['brought'],
  build: ['built'],
  burn: ['burnt'],
  buy: ['bought'],
  catch: ['caught'],
  choose: ['chose', 'chosen', 'choosing'],
  cling: ['clung'],
  come: ['came', 'coming'],
  creep: ['crept'],
  deal: ['dealt'],
  dig: ['dug', 'digging'],
  do: ['does', 'did', 'done'],
  draw: ['drew', 'drawn'],
  dream: ['dreamt'],
  drink: ['drank', 'drunk'],
  drive: ['drove', 'driven', 'driving'],
  eat: ['ate', 'eaten'],
  fall: ['fell', 'fallen'],
  feed: ['fed'],
  feel: ['felt'],
  fight: ['fought'],
  find: ['found'],
  flee: ['fled'],
  fling: ['flung'],
  fly: ['flew', 'flown', 'flies'],
  forbid: ['forbade', 'forbidden'],
  forget: ['forgot', 'forgotten', 'forgetting'],
  forgive: ['forgave', 'forgiven', 'forgiving'],
  freeze: ['froze', 'frozen', 'freezing'],
  get: ['got', 'gotten', 'getting'],
  give: ['gave', 'given', 'giving'],
  go: ['goes', 'went', 'gone'],
  grind: ['ground'],
  grow: ['grew', 'grown'],
  hang: ['hung'],
  have: ['has', 'had', 'having'],
  hear: ['heard'],
  hide: ['hid', 'hidden', 'hiding'],
  hold: ['held'],
  keep: ['kept'],
  kneel: ['knelt'],
  know: ['knew', 'known'],
  lay: ['laid'],
  lead: ['led'],
  lean: ['leant'],
  leap: ['leapt'],
  learn: ['learnt'],
  leave: ['left', 'leaving'],
  lend: ['lent'],
  lie: ['lay', 'lain', 'lying'],
  light: ['lit'],
  lose: ['lost', 'losing'],
  make: ['made', 'making'],
  mean: ['meant'],
  meet: ['met'],
  mislead: ['misled'],
  overcome: ['overcame', 'overcoming'],
  overtake: ['overtook', 'overtaken', 'overtaking'],
  pay: ['paid'],
  prove: ['proven', 'proving'],
  rebuild: ['rebuilt'],
  ride: ['rode', 'ridden', 'riding'],
  ring: ['rang', 'rung'],
  rise: ['rose', 'risen', 'rising'],
  run: ['ran', 'running'],
  say: ['said'],
  see: ['saw', 'seen'],
  seek: ['sought'],
  sell: ['sold'],
  send: ['sent'],
  sew: ['sewn'],
  shake: ['shook', 'shaken', 'shaking'],
  shine: ['shone', 'shining'],
  shoot: ['shot'],
  show: ['shown'],
  shrink: ['shrank', 'shrunk'],
  sing: ['sang', 'sung'],
  sink: ['sank', 'sunk', 'sunken'],
  sit: ['sat', 'sitting'],
  sleep: ['slept'],
  slide: ['slid', 'sliding'],
  smell: ['smelt'],
  sow: ['sown'],
  speak: ['spoke', 'spoken'],
  speed: ['sped'],
  spell: ['spelt'],
  spend: ['spent'],
  spill: ['spilt'],
  spin: ['spun', 'spinning'],
  spit: ['spat', 'spitting'],
  spoil: ['spoilt'],
  spring: ['sprang', 'sprung'],
  stand: ['stood'],
  steal: ['stole', 'stolen'],
  stick: ['stuck'],
  sting: ['stung'],
  stink: ['stank', 'stunk'],
  stride: ['strode', 'stridden', 'striding'],
  strike: ['struck', 'stricken', 'striking'],
  string: ['strung'],
  strive: ['strove', 'striven', 'striving'],
  swear: ['swore', 'sworn'],
  sweep: ['swept'],
  swell: ['swollen'],
  swing: ['swung'],
  swim: ['swam', 'swum', 'swimming'],
  take: ['took', 'taken', 'taking'],
  teach: ['taught'],
  tear: ['tore', 'torn'],
  tell: ['told'],
  think: ['thought'],
  throw: ['threw', 'thrown'],
  tread: ['trod', 'trodden'],
  undergo: ['underwent', 'undergone', 'undergoes'],
  understand: ['understood'],
  undertake: ['undertook', 'undertaken', 'undertaking'],
  undo: ['undid', 'undone', 'undoes'],
  uphold: ['upheld'],
  wake: ['woke', 'woken', 'waking'],
  wear: ['wore', 'worn'],
  weave: ['wove', 'woven', 'weaving'],
  weep: ['wept'],
  win: ['won', 'winning'],
  wind: ['wound'],
  withdraw: ['withdrew', 'withdrawn'],
  withhold: ['withheld'],
  withstand: ['withstood'],
  wring: ['wrung'],
  write: ['wrote', 'written', 'writing'],
  // 常见不规则名词复数与形容词比较级
  child: ['children'],
  foot: ['feet'],
  tooth: ['teeth'],
  goose: ['geese'],
  man: ['men'],
  woman: ['women'],
  mouse: ['mice'],
  ox: ['oxen'],
  person: ['people'],
  criterion: ['criteria'],
  phenomenon: ['phenomena'],
  datum: ['data'],
  medium: ['media'],
  curriculum: ['curricula'],
  thesis: ['theses'],
  crisis: ['crises'],
  analysis: ['analyses'],
  basis: ['bases'],
  hypothesis: ['hypotheses'],
  oasis: ['oases'],
  diagnosis: ['diagnoses'],
  index: ['indices'],
  appendix: ['appendices'],
  focus: ['foci'],
  radius: ['radii'],
  stimulus: ['stimuli'],
  nucleus: ['nuclei'],
  fungus: ['fungi'],
  cactus: ['cacti'],
  alumnus: ['alumni'],
  formula: ['formulae'],
  bacterium: ['bacteria'],
  antenna: ['antennae'],
  good: ['better', 'best'],
  bad: ['worse', 'worst'],
  far: ['farther', 'further', 'farthest', 'furthest'],
  little: ['less', 'least']
}

const SPELLING_VARIANT_PAIRS: readonly (readonly [string, string])[] = [
  ['tyre', 'tire'],
  ['gaol', 'jail'],
  ['grey', 'gray'],
  ['defence', 'defense'],
  ['offence', 'offense'],
  ['licence', 'license'],
  ['practise', 'practice'],
  ['plough', 'plow'],
  ['mould', 'mold'],
  ['cheque', 'check'],
  ['programme', 'program'],
  ['catalogue', 'catalog'],
  ['dialogue', 'dialog'],
  ['jewellery', 'jewelry'],
  ['aluminium', 'aluminum'],
  ['aeroplane', 'airplane'],
  ['pyjamas', 'pajamas'],
  ['fulfil', 'fulfill'],
  ['enrol', 'enroll'],
  ['skilful', 'skillful'],
  ['ageing', 'aging'],
  ['judgement', 'judgment'],
  ['centre', 'center'],
  ['theatre', 'theater'],
  ['fibre', 'fiber'],
  ['metre', 'meter'],
  ['litre', 'liter'],
  ['calibre', 'caliber'],
  ['hotdog', 'hot dog'],
  ['influenza', 'flu']
]

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function getSpellingVariants(word: string): string[] {
  const lower = word.toLowerCase()
  const out = new Set<string>([lower])
  for (const [a, b] of SPELLING_VARIANT_PAIRS) {
    if (lower === a) out.add(b)
    else if (lower === b) out.add(a)
  }
  if (lower.endsWith('our') && lower.length > 4) out.add(`${lower.slice(0, -3)}or`)
  else if (lower.endsWith('or') && lower.length > 4) out.add(`${lower.slice(0, -2)}our`)
  if (lower.endsWith('ise') && lower.length > 4) out.add(`${lower.slice(0, -3)}ize`)
  else if (lower.endsWith('ize') && lower.length > 4) out.add(`${lower.slice(0, -3)}ise`)
  if (lower.endsWith('yse') && lower.length > 4) out.add(`${lower.slice(0, -3)}yze`)
  else if (lower.endsWith('yze') && lower.length > 4) out.add(`${lower.slice(0, -3)}yse`)
  if (lower.endsWith('ogue') && lower.length > 5) out.add(lower.slice(0, -2))
  if (lower.includes('-')) {
    out.add(lower.replace(/-/g, ' '))
    out.add(lower.replace(/-/g, ''))
  }
  return Array.from(out)
}

function expandSingleWordForms(word: string): string[] {
  const forms = new Set<string>()
  const bases = getSpellingVariants(word)

  for (const base of bases) {
    forms.add(base)
    const irregular = IRREGULAR_FORMS[base]
    if (irregular) {
      for (const f of irregular) forms.add(f)
    }

    if (base.includes(' ')) continue

    // 常规后缀
    forms.add(`${base}s`)
    forms.add(`${base}es`)
    forms.add(`${base}ed`)
    forms.add(`${base}ing`)
    forms.add(`${base}er`)
    forms.add(`${base}est`)
    forms.add(`${base}ly`)

    // 去尾 e（如 hire -> hiring/hired, cope -> coping, bite -> biting, pave -> paving）
    if (base.endsWith('e') && base.length >= 3 && !base.endsWith('ee')) {
      const stem = base.slice(0, -1)
      forms.add(`${base}d`)
      forms.add(`${base}r`)
      forms.add(`${base}st`)
      forms.add(`${stem}ing`)
      forms.add(`${stem}ed`)
      forms.add(`${stem}er`)
      forms.add(`${stem}est`)
      forms.add(`${stem}able`)
    }

    // 尾 ie -> ying（die -> dying, lie -> lying）
    if (base.endsWith('ie') && base.length >= 3) {
      forms.add(`${base.slice(0, -2)}ying`)
    }

    // 辅音 + y -> ies / ied / ier / iest / ily（defy -> defies/defied）
    if (/[bcdfghjklmnpqrstvwxz]y$/.test(base) && base.length >= 3) {
      const stem = base.slice(0, -1)
      forms.add(`${stem}ies`)
      forms.add(`${stem}ied`)
      forms.add(`${stem}ier`)
      forms.add(`${stem}iest`)
      forms.add(`${stem}ily`)
    }

    // -f / -fe -> -ves（leaf -> leaves, life -> lives）
    if (base.endsWith('fe') && base.length >= 4) {
      forms.add(`${base.slice(0, -2)}ves`)
    } else if (base.endsWith('f') && base.length >= 3) {
      forms.add(`${base.slice(0, -1)}ves`)
    }

    // 尾 c -> cked / cking（panic -> panicked）
    if (base.endsWith('c') && base.length >= 4) {
      forms.add(`${base}ked`)
      forms.add(`${base}king`)
    }

    // 双写尾辅音（stop -> stopped/stopping, commit -> committed, occur -> occurred）
    if (/[aeiou][bcdfghlmnprstvz]$/.test(base) && base.length >= 3) {
      const last = base[base.length - 1]!
      forms.add(`${base}${last}ed`)
      forms.add(`${base}${last}ing`)
      forms.add(`${base}${last}er`)
      forms.add(`${base}${last}est`)
    }
  }

  return Array.from(forms).sort((a, b) => b.length - a.length)
}

function buildClozeSegments(sentence: string, target: string): {
  segments: SentenceSegment[]
  hasBlank: boolean
} {
  const cleanTarget = target.trim()
  if (!cleanTarget) {
    return { segments: [{ type: 'text', content: sentence }], hasBlank: false }
  }

  const runRegex = (re: RegExp): RegExpMatchArray[] => Array.from(sentence.matchAll(re))
  let matches: RegExpMatchArray[] = []

  // 1. 精确目标词 + 常见正则屈折
  const exactEscaped = escapeRegExp(cleanTarget)
  matches = runRegex(new RegExp(`\\b${exactEscaped}[a-z]*\\b`, 'gi'))

  // 2. 全面形态学变体（去 e、y->ies、双写、f->ves、不规则动词/名词、英美拼写、连字符/合写）
  if (matches.length === 0) {
    if (cleanTarget.includes(' ')) {
      const parts = cleanTarget.split(/\s+/).filter(Boolean)
      if (parts.length >= 2) {
        const headForms = expandSingleWordForms(parts[0]!).map(escapeRegExp)
        const tailPattern = parts.slice(1).map(escapeRegExp).join('[\\s-]+')
        matches = runRegex(new RegExp(`\\b(?:${headForms.join('|')})[\\s-]+${tailPattern}\\b`, 'gi'))
      }
    } else {
      const forms = expandSingleWordForms(cleanTarget)
      const pattern = forms.map((f) => escapeRegExp(f).replace(/\\ /g, '[\\s-]+')).join('|')
      if (pattern) {
        matches = runRegex(new RegExp(`\\b(?:${pattern})\\b`, 'gi'))
      }
    }
  }

  // 3. 长词词干兜底（覆盖派生词形如 satisfy -> satisfaction）
  if (matches.length === 0 && cleanTarget.length >= 5 && !cleanTarget.includes(' ')) {
    const stem = escapeRegExp(cleanTarget.slice(0, Math.max(4, cleanTarget.length - 2)))
    matches = runRegex(new RegExp(`\\b${stem}[a-z]*\\b`, 'gi'))
  }

  if (matches.length === 0) {
    return { segments: [{ type: 'text', content: sentence }], hasBlank: false }
  }

  const segments: SentenceSegment[] = []
  let cursor = 0
  for (const match of matches) {
    const matchIndex = match.index ?? 0
    if (matchIndex < cursor) continue
    if (matchIndex > cursor) {
      segments.push({ type: 'text', content: sentence.slice(cursor, matchIndex) })
    }
    segments.push({ type: 'blank', content: match[0] })
    cursor = matchIndex + match[0].length
  }
  if (cursor < sentence.length) {
    segments.push({ type: 'text', content: sentence.slice(cursor) })
  }

  return { segments, hasBlank: true }
}

function getExampleSourceLabel(
  sourcePaper: string | undefined,
  isPersonal: boolean,
  prominent: boolean
): string {
  const sp = sourcePaper?.trim() ?? ''
  let base: string
  if (sp.includes('阅读')) {
    base = '阅读真题原句'
  } else if (sp.includes('翻译')) {
    base = '翻译真题原句'
  } else if (sp.includes('考纲')) {
    base = '考纲精选例句'
  } else if (/^\d{4}年\d{2}月/.test(sp)) {
    base = '听力真题原句'
  } else if (sp) {
    base = '词书例句语境'
  } else if (isPersonal) {
    base = '生词语境'
  } else {
    base = '例句语境'
  }
  return prominent ? `${base} · 挖空` : base
}

export default function SpellingTrainer({
  card,
  submitting,
  variant = 'spelling',
  onComplete,
  onMarkFamiliar,
  onTranslateExample,
  translatingExample = false
}: SpellingTrainerProps): React.JSX.Element {
  const customShortcuts = useSettingsStore((s) => s.customShortcuts)
  const replayLabel = getEffectiveShortcutLabel('vocab.spellingReplay', customShortcuts, '')
  const target = card.word.trim()
  const normalizedTarget = target.toLowerCase()
  const hasExample = Boolean(card.exampleEn && card.exampleEn.trim().length > 0)
  const isCloze = variant === 'cloze'
  const isClozeFallback = isCloze && !hasExample

  const spellingPlaceholder = replayLabel
    ? `在此拼写单词（${replayLabel} 重播发音 · Enter 继续）…`
    : '在此拼写单词（Enter 继续）…'

  const [typed, setTyped] = useState('')
  const [mistakeCount, setMistakeCount] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [showHint, setShowHint] = useState(false)
  const [solved, setSolved] = useState(false)

  const inputRef = useRef<HTMLInputElement | null>(null)
  const focusTimerRef = useRef<number | null>(null)
  const composingRef = useRef(false)

  useEffect(() => {
    setTyped('')
    setMistakeCount(0)
    setRevealed(false)
    setShowHint(false)
    setSolved(false)
    composingRef.current = false

    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current)
    }
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null
      if (!hasOpenModal() && !hasOpenPopover()) {
        inputRef.current?.focus()
      }
    }, 60)

    return () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current)
        focusTimerRef.current = null
      }
    }
  }, [card.word, target, variant])

  const isMatchedExact = typed.toLowerCase() === normalizedTarget
  const hasMismatch = useMemo(() => {
    const t = typed.toLowerCase()
    return t.length > 0 && !normalizedTarget.startsWith(t)
  }, [typed, normalizedTarget])

  const applyTypedValue = (val: string, prevVal: string): void => {
    const nextLower = val.toLowerCase()
    const prevLower = prevVal.toLowerCase()
    if (nextLower.length > prevLower.length && !normalizedTarget.startsWith(nextLower)) {
      setMistakeCount((c) => c + 1)
    }
    setTyped(val)
    if (nextLower === normalizedTarget) {
      setSolved(true)
    }
  }

  const handleInputChange = (val: string): void => {
    if (solved || submitting) return
    if (composingRef.current) {
      setTyped(val)
      return
    }
    applyTypedValue(val, typed)
  }

  const handleConfirmNext = (): void => {
    if (submitting) return
    if (revealed) {
      onComplete(1)
      return
    }
    if (mistakeCount === 0 && !showHint) {
      onComplete(5)
    } else if (mistakeCount <= 2) {
      onComplete(4)
    } else {
      onComplete(3)
    }
  }

  const handleReveal = (): void => {
    setRevealed(true)
    setTyped(target)
    setSolved(true)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const clozeData = useMemo(
    () => (hasExample && card.exampleEn ? buildClozeSegments(card.exampleEn, target) : null),
    [hasExample, card.exampleEn, target]
  )

  const renderClozeSentence = (prominent: boolean): React.JSX.Element | null => {
    if (!hasExample || !card.exampleEn || !clozeData) return null

    return (
      <div
        className={cn(
          'mx-auto max-w-2xl rounded-ctl border border-line bg-surface-sunken/70 text-left',
          prominent ? 'border-accent/25 px-5 py-4' : 'px-3.5 py-2.5'
        )}
      >
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="font-mono text-micro uppercase tracking-wider text-accent">
            {getExampleSourceLabel(card.sourcePaper, card.bookId === '__personal__', prominent)}
          </span>
          <div className="flex items-center gap-2">
            {card.sourcePaper && (
              <span className="text-micro text-ink-3">{card.sourcePaper}</span>
            )}
            <SentencePronounceButton sentence={card.exampleEn} />
          </div>
        </div>

        <p
          lang="en"
          className={cn(
            'font-serif leading-relaxed text-ink',
            prominent ? 'text-title font-medium' : 'text-fine text-ink-2'
          )}
        >
          {clozeData.hasBlank
            ? clozeData.segments.map((seg, i) => {
                if (seg.type === 'text') {
                  return <span key={i}>{seg.content}</span>
                }
                if (solved) {
                  return (
                    <span
                      key={i}
                      className="mx-0.5 inline-block rounded-xs bg-ok-soft px-1.5 py-0.5 font-semibold text-ok"
                    >
                      {seg.content}
                    </span>
                  )
                }
                const letterHint = typed.trim()
                  ? typed.trim()
                  : `${'_'.repeat(Math.min(10, Math.max(5, target.length)))}`
                return (
                  <span
                    key={i}
                    aria-label="挖空目标词槽位"
                    className={cn(
                      'mx-1 inline-flex min-w-20 items-center justify-center rounded-xs border-b-2 px-2 py-0.5 font-mono text-body font-semibold',
                      hasMismatch
                        ? 'border-bad bg-bad-soft/60 text-bad'
                        : 'border-accent bg-accent-soft/60 text-accent'
                    )}
                  >
                    {letterHint}
                  </span>
                )
              })
            : solved
              ? card.exampleEn
              : '（当前例句未匹配到精确词形，请结合译文与释义完成拼写）'}
        </p>

        {card.exampleZh ? (
          <p className={cn('mt-2 text-ink-3', prominent ? 'text-body' : 'text-caption')}>
            {card.exampleZh}
          </p>
        ) : onTranslateExample ? (
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-micro text-ink-4">该例句暂无中文译文</span>
            <button
              type="button"
              disabled={translatingExample}
              onClick={onTranslateExample}
              className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface px-2.5 py-0.5 text-micro font-medium text-ink-2 transition-colors hover:border-accent/50 hover:text-accent disabled:opacity-60"
            >
              {translatingExample ? (
                <>
                  <Spinner size="sm" className="h-3 w-3" />
                  <span>正在译文…</span>
                </>
              ) : (
                <>
                  <SparklesIcon size="xs" />
                  <span>补全译文</span>
                </>
              )}
            </button>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col justify-between space-y-6 text-center">
      {/* 顶部模式与发音提示区 */}
      <div className="space-y-3 pt-2">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Badge tone="brand">{isCloze ? '语境填空' : '拼写默写'}</Badge>
          {card.examFreq > 0 && (
            <Badge tone="neutral" className="tnum">
              真题高频 {card.examFreq} 次
            </Badge>
          )}
          {card.pos && card.pos !== 'other' && <Badge tone="neutral">{card.pos}</Badge>}
          {card.phonetic && (!isCloze || solved) && (
            <span className="font-mono text-body text-ink-3">{card.phonetic}</span>
          )}
          <USPronounceButton word={target} shortcutHint={replayLabel || undefined} />
        </div>

        {isCloze ? (
          <div className="space-y-3">
            {isClozeFallback ? (
              <div className="mx-auto max-w-xl space-y-3">
                <InlineAlert tone="warn" className="text-left">
                  该词条暂无真题例句，已自动回退为释义拼写模式。
                </InlineAlert>
                <p className="text-heading font-semibold text-ink">{card.definition}</p>
              </div>
            ) : (
              <>
                {renderClozeSentence(true)}
                <p className="mx-auto max-w-xl text-body text-ink-2">
                  <span className="mr-1.5 text-caption font-medium text-ink-3">词义辅助</span>
                  <span className="font-medium text-ink">{card.definition}</span>
                </p>
              </>
            )}
          </div>
        ) : (
          <>
            <p className="mx-auto max-w-xl text-heading font-semibold text-ink">{card.definition}</p>
            {renderClozeSentence(false)}
          </>
        )}
      </div>

      {/* 逐字母实时对比槽位 */}
      <div className="space-y-4">
        <div
          onClick={() => inputRef.current?.focus()}
          className="mx-auto flex max-w-2xl cursor-text flex-wrap items-center justify-center gap-1 rounded-ctl border border-line bg-canvas px-4 py-4"
        >
          {target.split('').map((ch, idx) => {
            const typedCh = typed[idx]
            const isSpace = ch === ' '
            if (isSpace) {
              return (
                <span
                  key={idx}
                  className="mx-1 inline-block h-8 w-3 border-b-2 border-dashed border-line-strong"
                />
              )
            }
            const hasTyped = typedCh !== undefined
            const isCorrectChar = hasTyped && typedCh.toLowerCase() === ch.toLowerCase()
            const isWrongChar = hasTyped && !isCorrectChar

            return (
              <span
                key={idx}
                className={cn(
                  'inline-flex h-11 min-w-8 items-center justify-center border-b-2 px-1 font-mono text-heading font-bold transition-colors',
                  isCorrectChar && 'border-ok text-ok',
                  isWrongChar && 'border-bad bg-bad-soft/60 text-bad',
                  !hasTyped && 'border-line-strong text-ink-4'
                )}
              >
                {hasTyped ? typedCh : showHint && idx === 0 ? ch : ''}
              </span>
            )
          })}
        </div>

        <div className="mx-auto max-w-md">
          <input
            ref={inputRef}
            type="text"
            value={typed}
            onCompositionStart={() => {
              composingRef.current = true
            }}
            onCompositionEnd={(e) => {
              composingRef.current = false
              if (!solved && !submitting) {
                applyTypedValue(e.currentTarget.value, '')
              }
            }}
            onChange={(e) => handleInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (
                isShortcutRecording() ||
                isImeComposing(e.nativeEvent) ||
                composingRef.current ||
                hasOpenModal() ||
                hasOpenPopover()
              ) {
                return
              }
              if (
                matchesShortcut(
                  e.nativeEvent,
                  'vocab.spellingReplay',
                  useSettingsStore.getState().customShortcuts
                )
              ) {
                e.preventDefault()
                speakWord(target)
                return
              }
              if (e.key === 'Enter' && (isMatchedExact || revealed)) {
                e.preventDefault()
                handleConfirmNext()
              }
            }}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-label={isCloze ? '语境填空拼写输入框' : '拼写输入框'}
            placeholder={spellingPlaceholder}
            className={cn(
              'w-full rounded-ctl border bg-surface px-4 py-2.5 text-center font-mono text-body text-ink outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus/25',
              hasMismatch
                ? 'border-bad focus:border-bad'
                : isMatchedExact
                  ? 'border-ok focus:border-ok'
                  : 'border-line focus:border-accent'
            )}
          />
          {hasMismatch && (
            <p className="mt-1.5 text-caption text-bad">字母拼写有误，请退格修正或点击提示</p>
          )}
          {isMatchedExact && !revealed && (
            <p className="mt-1.5 text-caption font-medium text-ok">
              拼写正确！按 <Kbd>Enter</Kbd> 进入下一个
            </p>
          )}
        </div>
      </div>

      {/* 底部控制栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => setShowHint((v) => !v)}>
            {showHint ? '隐藏首字母' : '提示首字母'}
          </Button>
          {!solved && (
            <Button size="sm" variant="ghost" onClick={handleReveal}>
              看答案
            </Button>
          )}
          {onMarkFamiliar && (
            <Button size="sm" variant="ghost" onClick={onMarkFamiliar} disabled={submitting}>
              太简单 · 标熟跳过
            </Button>
          )}
        </div>

        <Button
          size="sm"
          variant="primary"
          disabled={!isMatchedExact && !revealed}
          loading={submitting}
          onClick={handleConfirmNext}
        >
          {revealed ? '记入错词并继续' : '下一词 (Enter)'}
        </Button>
      </div>
    </div>
  )
}
