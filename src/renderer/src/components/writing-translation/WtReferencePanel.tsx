import { useEffect, useRef, useState } from 'react'
import type { WtSetDetail, WtTaskType } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import { useSettingsStore } from '../../stores/settings.store'
import LookupableText from '../vocab/LookupableText'
import { Badge, Button, CheckIcon, CopyIcon, EyeIcon, Surface, toast } from '../ui'

interface WtReferencePanelProps {
  setDetail: WtSetDetail
  taskType: WtTaskType
}

export default function WtReferencePanel({
  setDetail,
  taskType
}: WtReferencePanelProps): React.JSX.Element {
  const [revealed, setRevealed] = useState(false)
  const [showCn, setShowCn] = useState(true)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const clickWordLookup = useSettingsStore((s) => s.clickWordLookup)
  const setClickWordLookup = useSettingsStore((s) => s.setClickWordLookup)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
    }
  }, [])

  const handleCopyRef = (text: string): void => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true)
        toast.success('已复制到剪贴板')
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current)
        }
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null
          setCopied(false)
        }, 1600)
      })
      .catch(swallow('clipboard.writeText'))
  }

  if (!revealed) {
    return (
      <Surface
        elevation="raised"
        padding="lg"
        className="flex flex-col items-center justify-center py-14 text-center"
      >
        <Badge tone="neutral" className="mb-3">
          防剧透保护
        </Badge>
        <p className="text-body font-medium text-ink">先自主作答或使用「AI 审题提纲」思考</p>
        <p className="mt-1.5 max-w-sm text-fine leading-relaxed text-ink-3">
          {taskType === 'writing'
            ? '完成后可展开查看官方高分范文、逐段结构拆解与功能句架。'
            : '完成后可展开查看权威参考译文、时态与衔接攻略及逐句主干降级精析。'}
        </p>
        <Button
          variant="primary"
          size="sm"
          leftIcon={<EyeIcon size="sm" />}
          className="mt-5"
          onClick={() => setRevealed(true)}
        >
          展开{taskType === 'writing' ? '高分范文与精析' : '参考译文与逐句拆解'}
        </Button>
      </Surface>
    )
  }

  if (taskType === 'writing') {
    const { writing } = setDetail
    const essayParagraphs = writing.essay.split(/\n+/).filter((p) => p.trim().length > 0)
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">高分范文</Badge>
            <Button size="xs" variant="ghost" onClick={() => setShowCn((v) => !v)}>
              {showCn ? '隐藏中文译文' : '显示中文译文'}
            </Button>
            <Button
              size="xs"
              variant={clickWordLookup ? 'primary' : 'subtle'}
              aria-pressed={clickWordLookup}
              onClick={() => setClickWordLookup(!clickWordLookup)}
              title="点击或划选范文英文单词即可查词并加入生词本"
            >
              点词查词
            </Button>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="ghost"
              leftIcon={copied ? <CheckIcon size="xs" /> : <CopyIcon size="xs" />}
              onClick={() => handleCopyRef(writing.essay)}
            >
              {copied ? '已复制' : '复制范文'}
            </Button>
            <Button size="xs" variant="subtle" onClick={() => setRevealed(false)}>
              收起
            </Button>
          </div>
        </div>

        <Surface elevation="raised" padding="sm" className="space-y-3 p-4">
          <div className="space-y-2.5 font-serif text-reading leading-relaxed text-ink">
            {essayParagraphs.map((para, idx) => (
              <p key={idx}>
                <LookupableText text={para} clickLookup={clickWordLookup} />
              </p>
            ))}
          </div>
          {clickWordLookup && (
            <p className="text-caption text-ink-3">提示：点击任意英文单词或划选 2–4 词短语即可查词与收藏。</p>
          )}
          {showCn && writing.essayCn && (
            <div className="border-t border-line pt-3">
              <p className="mb-1.5 text-caption font-medium text-ink-3">参考中文译文</p>
              <div className="selectable whitespace-pre-line text-fine leading-relaxed text-ink-2">
                {writing.essayCn}
              </div>
            </div>
          )}
        </Surface>

        {writing.breakdowns.length > 0 && (
          <Surface elevation="raised" padding="sm" className="space-y-2.5 p-4">
            <h3 className="text-body font-semibold text-ink">逐段行文结构拆解</h3>
            <div className="divide-y divide-line">
              {writing.breakdowns.map((item, idx) => (
                <div
                  key={idx}
                  className="selectable py-2.5 text-fine leading-relaxed text-ink-2 first:pt-0.5 last:pb-0.5"
                >
                  {item}
                </div>
              ))}
            </div>
          </Surface>
        )}

        {writing.paragraphGuides.length > 0 && (
          <Surface elevation="raised" padding="sm" className="space-y-2.5 p-4">
            <h3 className="text-body font-semibold text-ink">亮点表达与功能句架</h3>
            <div className="space-y-2">
              {writing.paragraphGuides.map((guide, idx) => (
                <div
                  key={idx}
                  className="selectable rounded-ctl border border-accent/25 bg-accent-soft/45 px-3 py-2.5 text-fine leading-relaxed text-ink-2"
                >
                  {guide}
                </div>
              ))}
            </div>
          </Surface>
        )}
      </div>
    )
  }

  const { translation } = setDetail
  const transParagraphs = translation.transEn.split(/\n+/).filter((p) => p.trim().length > 0)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="brand">权威参考译文</Badge>
          <span className="text-fine text-ink-3">{translation.category}</span>
          <Button
            size="xs"
            variant={clickWordLookup ? 'primary' : 'subtle'}
            aria-pressed={clickWordLookup}
            onClick={() => setClickWordLookup(!clickWordLookup)}
            title="点击或划选参考译文中的英文单词即可查词并加入生词本"
          >
            点词查词
          </Button>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant="ghost"
            leftIcon={copied ? <CheckIcon size="xs" /> : <CopyIcon size="xs" />}
            onClick={() => handleCopyRef(translation.transEn)}
          >
            {copied ? '已复制' : '复制译文'}
          </Button>
          <Button size="xs" variant="subtle" onClick={() => setRevealed(false)}>
            收起
          </Button>
        </div>
      </div>

      <Surface elevation="raised" padding="sm" className="space-y-2 p-4">
        <div className="space-y-2 font-serif text-reading leading-relaxed text-ink">
          {transParagraphs.map((para, idx) => (
            <p key={idx}>
              <LookupableText text={para} clickLookup={clickWordLookup} />
            </p>
          ))}
        </div>
        {clickWordLookup && (
          <p className="text-caption text-ink-3">提示：点击任意英文单词或划选 2–4 词短语即可查词与收藏。</p>
        )}
      </Surface>

      {(translation.overview.mainIdea ||
        translation.overview.tense ||
        translation.overview.glossary ||
        translation.cohesion) && (
        <Surface elevation="raised" padding="sm" className="space-y-3 p-4">
          <h3 className="text-body font-semibold text-ink">
            全篇破题攻略（主旨 · 时态 · 译法 · 衔接）
          </h3>
          <div className="space-y-2 text-fine leading-relaxed text-ink-2">
            {translation.overview.mainIdea && (
              <div className="selectable rounded-ctl bg-surface-sunken p-2.5">
                <span className="font-semibold text-ink">【主旨基调】</span>
                {translation.overview.mainIdea}
              </div>
            )}
            {translation.overview.tense && (
              <div className="selectable rounded-ctl bg-surface-sunken p-2.5">
                <span className="font-semibold text-ink">【时态策略】</span>
                {translation.overview.tense}
              </div>
            )}
            {translation.overview.glossary && (
              <div className="selectable whitespace-pre-line rounded-ctl bg-surface-sunken p-2.5">
                <span className="font-semibold text-ink">【核心译法】</span>
                {translation.overview.glossary}
              </div>
            )}
            {translation.cohesion && (
              <div className="selectable rounded-ctl border border-accent/25 bg-accent-soft/45 p-2.5">
                <span className="font-semibold text-ink">【句间衔接】</span>
                {translation.cohesion}
              </div>
            )}
          </div>
        </Surface>
      )}

      {translation.units.length > 0 && (
        <Surface elevation="raised" padding="sm" className="space-y-3 p-4">
          <div className="flex items-center justify-between border-b border-line pb-2">
            <h3 className="text-body font-semibold text-ink">逐句拆解精讲</h3>
            <span className="tnum font-mono text-caption text-ink-3">
              共 {translation.units.length} 句
            </span>
          </div>
          <div className="divide-y divide-line">
            {translation.units.map((unit) => (
              <div key={unit.seq} className="space-y-2 py-3 first:pt-1 last:pb-1">
                <div className="flex items-start gap-2">
                  <Badge tone="sectionA" className="tnum mt-0.5 shrink-0">
                    第 {unit.seq} 句
                  </Badge>
                  <p className="selectable text-body font-medium leading-relaxed text-ink">
                    {unit.sentenceCn}
                  </p>
                </div>
                <div className="space-y-1.5 pl-1 text-fine leading-relaxed text-ink-2">
                  {unit.skeleton && (
                    <p className="selectable whitespace-pre-line">
                      <span className="font-semibold text-ink">• 定主干：</span>
                      {unit.skeleton}
                    </p>
                  )}
                  {unit.subordination && (
                    <p className="selectable whitespace-pre-line">
                      <span className="font-semibold text-ink">• 做降级：</span>
                      {unit.subordination}
                    </p>
                  )}
                  {unit.grammar && (
                    <p className="selectable whitespace-pre-line">
                      <span className="font-semibold text-ink">• 语法点：</span>
                      {unit.grammar}
                    </p>
                  )}
                  {unit.translationEn && (
                    <div className="mt-1 rounded-ctl border border-accent/25 bg-accent-soft/50 px-3 py-2 font-mono text-fine text-accent">
                      <LookupableText text={unit.translationEn} clickLookup={clickWordLookup} />
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Surface>
      )}
    </div>
  )
}
