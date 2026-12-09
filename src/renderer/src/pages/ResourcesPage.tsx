import { useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties } from 'react'
import { cn } from '../lib/cn'
import { isImeComposing } from '../lib/shortcuts'
import { PageHeader } from '../components/layout'
import {
  Badge,
  Button,
  CheckIcon,
  CollapsibleSection,
  CopyIcon,
  ExternalLinkIcon,
  Input,
  PlatformBilibiliIcon,
  PlatformDouyinIcon,
  PlatformPodcastIcon,
  PlatformToolIcon,
  PlatformXiaohongshuIcon,
  PlatformYoutubeIcon,
  SearchIcon,
  Segmented,
  toast,
  type IconProps,
  type SegmentedOption
} from '../components/ui'

type ResourcePlatform =
  | 'bilibili'
  | 'douyin'
  | 'xiaohongshu'
  | 'youtube'
  | 'podcast'
  | 'tool'

type ResourceCategory = 'all' | 'social' | 'listening' | 'official'

interface LearningResource {
  id: string
  title: string
  platform: ResourcePlatform
  platformLabel: string
  category: Exclude<ResourceCategory, 'all'>
  description: string
  tags: string[]
  url: string
}

const QUICK_KEYWORDS = [
  '四六级听力技巧',
  '六级听力真题精讲',
  '英语连读弱读',
  '六级听力同义替换',
  '四级新闻听力'
] as const

const CATEGORY_TABS: SegmentedOption<ResourceCategory>[] = [
  { value: 'all', label: '全部资源' },
  { value: 'social', label: '视频与社区（B站/抖音/小红书）' },
  { value: 'listening', label: '权威泛听' },
  { value: 'official', label: '官方与工具' }
]

const PLATFORM_ICON: Record<ResourcePlatform, ComponentType<IconProps>> = {
  bilibili: PlatformBilibiliIcon,
  douyin: PlatformDouyinIcon,
  xiaohongshu: PlatformXiaohongshuIcon,
  youtube: PlatformYoutubeIcon,
  podcast: PlatformPodcastIcon,
  tool: PlatformToolIcon
}

const PLATFORM_TONE: Record<ResourcePlatform, string> = {
  bilibili: 'border-accent/30 bg-accent-soft text-accent',
  douyin: 'border-line-strong bg-surface-sunken text-ink',
  xiaohongshu: 'border-bad/30 bg-bad-soft text-bad',
  youtube: 'border-bad/30 bg-bad-soft text-bad',
  podcast: 'border-ok/30 bg-ok-soft text-ok',
  tool: 'border-accent/30 bg-accent-soft text-accent'
}

const RESOURCES: LearningResource[] = [
  {
    id: 'bili-cet-drill',
    title: '四六级听力真题精讲合集',
    platform: 'bilibili',
    platformLabel: 'Bilibili',
    category: 'social',
    description: '汇聚 B 站历年 CET4/6 听力逐题精讲、考前串讲与选项预判方法，适合配合听力真题错题复盘。',
    tags: ['真题精讲', '选项预判', '长课系统学'],
    url: `https://search.bilibili.com/all?keyword=${encodeURIComponent('四六级听力真题精讲')}`
  },
  {
    id: 'bili-phonetics',
    title: '英语连读・弱读・吞音系统课',
    platform: 'bilibili',
    platformLabel: 'Bilibili',
    category: 'social',
    description: '针对「每个词都认识但听不懂」的语音盲区，系统训练辅元连读、失去爆破与意群断句。',
    tags: ['连读弱读', '语音辨音', '跟读训练'],
    url: `https://search.bilibili.com/all?keyword=${encodeURIComponent('英语听力连读弱读精讲')}`
  },
  {
    id: 'bili-paraphrase',
    title: '六级听力同义替换与视听一致专题',
    platform: 'bilibili',
    platformLabel: 'Bilibili',
    category: 'social',
    description: '总结 CET-6 短文与讲座中的常见转折信号词、同义替换套路与干扰项排除技巧。',
    tags: ['同义替换', '视听一致', '应试技巧'],
    url: `https://search.bilibili.com/all?keyword=${encodeURIComponent('CET6 听力同义替换 视听一致')}`
  },
  {
    id: 'douyin-tips',
    title: '抖音 · 四六级听力高频应试技巧',
    platform: 'douyin',
    platformLabel: '抖音',
    category: 'social',
    description: '碎片时间速刷 1~3 分钟考场答题节奏、关键词抓取与蒙题避坑技巧，支持一键复制去手机打开。',
    tags: ['短视频速学', '考场节奏', '碎片时间'],
    url: `https://www.douyin.com/search/${encodeURIComponent('四六级听力技巧')}`
  },
  {
    id: 'douyin-shadowing',
    title: '抖音 · 每日磨耳朵与精听训练',
    platform: 'douyin',
    platformLabel: '抖音',
    category: 'social',
    description: '英文新闻慢速逐句拆解、跟读纠音与高频听力词组带背，培养日常英语语感。',
    tags: ['磨耳朵', '逐句精听', '语感培养'],
    url: `https://www.douyin.com/search/${encodeURIComponent('英语听力磨耳朵 精听')}`
  },
  {
    id: 'xhs-notes',
    title: '小红书 · 四六级听力提分笔记与清单',
    platform: 'xiaohongshu',
    platformLabel: '小红书',
    category: 'social',
    description: '考生实战整理的四六级听力同义替换表、常见场景高频词卡片及备考时间规划经验帖。',
    tags: ['图文清单', '备考攻略', '错题复盘'],
    url: `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent('四六级听力提分')}`
  },
  {
    id: 'xhs-vocab',
    title: '小红书 · 六级听力高频场景词汇总',
    platform: 'xiaohongshu',
    platformLabel: '小红书',
    category: 'social',
    description: '按校园、职场、科研、环保等十大考场话题整理的场景词汇与听写记忆法笔记。',
    tags: ['场景词汇', '话题积累', '高频词'],
    url: `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent('六级听力高频词')}`
  },
  {
    id: 'yt-shadowing',
    title: 'YouTube · English Shadowing 跟读训练',
    platform: 'youtube',
    platformLabel: 'YouTube',
    category: 'listening',
    description: '母语者日常对话与新闻影子跟读频道合集，提升快速语流中的信息抓取与反应速度。',
    tags: ['影子跟读', '地道语流', '反应力'],
    url: `https://www.youtube.com/results?search_query=${encodeURIComponent('English listening shadowing practice')}`
  },
  {
    id: 'bbc-learning',
    title: 'BBC Learning English',
    platform: 'podcast',
    platformLabel: 'BBC',
    category: 'listening',
    description: '含 6 Minute English、The English We Speak 等经典栏目，提供免费音频、文本与词汇讲解。',
    tags: ['标准英音', '6分钟英语', '带文本音频'],
    url: 'https://www.bbc.co.uk/learningenglish/'
  },
  {
    id: 'voa-learning',
    title: 'VOA Learning English',
    platform: 'podcast',
    platformLabel: 'VOA',
    category: 'listening',
    description: '慢速与常速美音新闻听力，句式规范清晰，高度贴合 CET-4 Section A 新闻报道命题风格。',
    tags: ['新闻报道', '四级必听', '美音朗读'],
    url: 'https://learningenglish.voanews.com/'
  },
  {
    id: 'ted-talks',
    title: 'TED Talks 英文原声演讲',
    platform: 'podcast',
    platformLabel: 'TED',
    category: 'listening',
    description: '涵盖科技、心理、社会、环境等热门主题，配备中英双语逐句脚本，极适合备战 CET-6 讲座。',
    tags: ['讲座讲话', '双语脚本', '六级进阶'],
    url: 'https://www.ted.com/talks'
  },
  {
    id: 'npr-news',
    title: 'NPR News & Podcasts',
    platform: 'podcast',
    platformLabel: 'NPR',
    category: 'listening',
    description: '美国国家公共电台新闻与深度访谈播客，语速接近六级真题对话与报道，适合进阶泛听。',
    tags: ['深度访谈', '常速泛听', '新闻播客'],
    url: 'https://www.npr.org/'
  },
  {
    id: 'cet-official',
    title: '全国大学英语四、六级考试官网',
    platform: 'tool',
    platformLabel: 'CET 官网',
    category: 'official',
    description: '教育部教育考试院官方入口，查看最新四六级考试大纲、题型说明、报名时间与成绩查询通知。',
    tags: ['官方考纲', '报名通知', '权威信息'],
    url: 'https://cet.neea.edu.cn/'
  },
  {
    id: 'icourse163',
    title: '中国大学 MOOC · 大学英语四六级专区',
    platform: 'tool',
    platformLabel: 'MOOC',
    category: 'official',
    description: '国内高校名师开设的免费四六级听说读写慕课，章节化系统补强听力基础与解题思路。',
    tags: ['高校慕课', '系统课程', '免费学习'],
    url: `https://www.icourse163.org/search.htm?search=${encodeURIComponent('大学英语四六级')}`
  },
  {
    id: 'cambridge-dict',
    title: 'Cambridge Dictionary 剑桥词典',
    platform: 'tool',
    platformLabel: '词典工具',
    category: 'official',
    description: '权威英式/美式真人发音对比、音标标注与地道英文释义例句，配合生词本查漏补缺。',
    tags: ['英美发音', '权威释义', '生词查证'],
    url: 'https://dictionary.cambridge.org/'
  },
  {
    id: 'youglish',
    title: 'YouGlish 真实语境发音检索',
    platform: 'tool',
    platformLabel: '词典工具',
    category: 'official',
    description: '输入任意英文单词或短语，自动定位真实演讲与访谈视频片段，听清单词在连读语流中的读法。',
    tags: ['语境发音', '连读听辨', '实战例句'],
    url: 'https://youglish.com/'
  }
]

export default function ResourcesPage(): React.JSX.Element {
  const [keyword, setKeyword] = useState<string>('四六级听力技巧')
  const [category, setCategory] = useState<ResourceCategory>('all')
  const [groupOverrides, setGroupOverrides] = useState<Map<string, boolean>>(() => new Map())
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const trimmedKeyword = keyword.trim() || '四六级听力'
  const encodedKeyword = encodeURIComponent(trimmedKeyword)

  const searchLinks = useMemo(
    () => [
      {
        platform: 'bilibili' as const,
        label: '在 Bilibili 搜',
        url: `https://search.bilibili.com/all?keyword=${encodedKeyword}`
      },
      {
        platform: 'douyin' as const,
        label: '在抖音搜',
        url: `https://www.douyin.com/search/${encodedKeyword}`
      },
      {
        platform: 'xiaohongshu' as const,
        label: '在小红书搜',
        url: `https://www.xiaohongshu.com/search_result?keyword=${encodedKeyword}`
      },
      {
        platform: 'youtube' as const,
        label: '在 YouTube 搜',
        url: `https://www.youtube.com/results?search_query=${encodedKeyword}`
      }
    ],
    [encodedKeyword]
  )

  const filteredResources = useMemo(
    () =>
      category === 'all' ? RESOURCES : RESOURCES.filter((item) => item.category === category),
    [category]
  )

  const handleCopy = (e: React.MouseEvent, item: LearningResource): void => {
    e.preventDefault()
    e.stopPropagation()
    navigator.clipboard
      ?.writeText(item.url)
      .then(() => {
        setCopiedId(item.id)
        toast.success(`已复制「${item.title}」链接`)
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
        copyTimerRef.current = setTimeout(() => setCopiedId(null), 1800)
      })
      .catch(() => {
        // 忽略剪贴板权限异常
      })
  }

  return (
    <div>
      <PageHeader
        eyebrow="09 · RESOURCES"
        title="学习资源导航"
        description="聚合 Bilibili、抖音、小红书、权威英语外刊与官网工具，点击卡片将调用系统默认浏览器打开"
        aside={`${RESOURCES.length} 个精选资源`}
      />

      <div className="space-y-6">
        {/* 跨平台一键搜课 */}
        <CollapsibleSection
          variant="card"
          title="跨平台一键搜课"
          summary="Bilibili / YouTube / 小红书 / 知乎"
          summaryWhenCollapsedOnly
          aside={
            <span className="hidden text-caption text-ink-3 sm:inline">
              按 Enter 默认在 Bilibili 检索
            </span>
          }
          defaultOpen
          bodyClassName="space-y-3 px-4 py-3.5"
        >

          <div className="flex flex-wrap items-center gap-2.5">
            <Input
              type="search"
              size="md"
              aria-label="输入想找的课程或技巧关键词"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isImeComposing(e.nativeEvent)) {
                  e.preventDefault()
                  window.open(searchLinks[0].url, '_blank', 'noopener,noreferrer')
                }
              }}
              placeholder="输入想找的课程或技巧，如：六级听力同义替换"
              leftIcon={<SearchIcon size="sm" />}
              containerClassName="min-w-60 flex-1"
            />
            <div className="flex flex-wrap items-center gap-2">
              {searchLinks.map((link) => {
                const Icon = PLATFORM_ICON[link.platform]
                return (
                  <a
                    key={link.label}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      'inline-flex h-9 items-center gap-1.5 rounded-ctl border px-3 text-fine font-medium transition-colors',
                      'border-line-strong bg-surface text-ink hover:border-accent hover:bg-accent-soft hover:text-accent'
                    )}
                  >
                    <Icon size="sm" />
                    <span>{link.label}</span>
                    <ExternalLinkIcon size="xs" className="text-ink-3" />
                  </a>
                )
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-caption text-ink-3">热搜推荐：</span>
            {QUICK_KEYWORDS.map((word) => {
              const active = keyword.trim() === word
              return (
                <button
                  key={word}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setKeyword(word)}
                  className={cn(
                    'min-h-6 rounded-pill border px-2.5 py-0.5 text-caption transition-colors',
                    active
                      ? 'border-accent/40 bg-accent-soft font-medium text-accent'
                      : 'border-line bg-surface-sunken text-ink-3 hover:border-line-strong hover:text-ink'
                  )}
                >
                  {word}
                </button>
              )
            })}
          </div>
        </CollapsibleSection>

        {/* 分类筛选 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <Segmented
            aria-label="资源分类筛选"
            options={CATEGORY_TABS}
            value={category}
            onChange={setCategory}
          />
          <div className="flex items-center gap-2.5">
            {category === 'all' && (
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={(['social', 'listening', 'official'] as const).every(
                  (c) => groupOverrides.get(c) ?? true
                )}
                onClick={() => {
                  const cats = ['social', 'listening', 'official'] as const
                  const allOpen = cats.every((c) => groupOverrides.get(c) ?? true)
                  setGroupOverrides(new Map(cats.map((c) => [c, !allOpen])))
                }}
              >
                {(['social', 'listening', 'official'] as const).every(
                  (c) => groupOverrides.get(c) ?? true
                )
                  ? '折叠全部'
                  : '展开全部'}
              </Button>
            )}
            <span className="tnum font-mono text-fine text-ink-3">
              共 {filteredResources.length} 项
            </span>
          </div>
        </div>

        {/* 资源卡片网格 */}
        {(() => {
          const renderResourceCard = (item: LearningResource, idx: number): React.JSX.Element => {
            const isCopied = copiedId === item.id
            const PlatformIcon = PLATFORM_ICON[item.platform]
            return (
              <article
                key={item.id}
                style={{ '--stagger-i': idx } as CSSProperties}
                className={cn(
                  'rise-stagger group relative flex h-full flex-col justify-between rounded-card border border-line bg-surface p-5 text-left shadow-card transition-colors duration-150',
                  'motion-safe:transition-[transform,border-color,box-shadow] motion-safe:hover:-translate-y-0.5 hover:border-accent hover:shadow-md'
                )}
              >
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block flex-1 rounded-ctl focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-ctl border px-2.5 py-0.5 text-caption font-semibold',
                        PLATFORM_TONE[item.platform]
                      )}
                    >
                      <PlatformIcon size="xs" />
                      <span>{item.platformLabel}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-caption text-ink-3 transition-colors group-hover:text-accent">
                      打开链接
                      <ExternalLinkIcon size="xs" />
                    </span>
                  </div>

                  <h2 className="mt-3 text-title font-semibold leading-snug text-ink transition-colors group-hover:text-accent">
                    {item.title}
                  </h2>
                  <p className="mt-1.5 line-clamp-2 text-fine leading-relaxed text-ink-3">
                    {item.description}
                  </p>
                </a>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
                  <div className="flex flex-wrap gap-1.5">
                    {item.tags.map((tag) => (
                      <Badge key={tag} tone="neutral">
                        {tag}
                      </Badge>
                    ))}
                  </div>

                  <Button
                    size="xs"
                    variant={isCopied ? 'subtle' : 'outline'}
                    leftIcon={isCopied ? <CheckIcon size="xs" /> : <CopyIcon size="xs" />}
                    onClick={(e) => handleCopy(e, item)}
                    className={cn(
                      'shrink-0',
                      isCopied && 'border border-ok/35 bg-ok-soft text-ok'
                    )}
                  >
                    {isCopied ? '已复制' : '复制链接'}
                  </Button>
                </div>
              </article>
            )
          }

          if (category === 'all') {
            const groups = (
              [
                { key: 'social', index: '01', title: '视频与社区（B站/抖音/小红书）' },
                { key: 'listening', index: '02', title: '权威泛听' },
                { key: 'official', index: '03', title: '官方与工具' }
              ] as const
            ).map((g) => ({
              ...g,
              items: RESOURCES.filter((r) => r.category === g.key)
            }))

            return (
              <div className="space-y-6">
                {groups.map((g) => (
                  <CollapsibleSection
                    key={g.key}
                    variant="header"
                    index={g.index}
                    title={g.title}
                    badge={<Badge tone="neutral">{g.items.length} 项</Badge>}
                    open={groupOverrides.get(g.key) ?? true}
                    onOpenChange={(nextOpen) =>
                      setGroupOverrides((prev) => {
                        const next = new Map(prev)
                        next.set(g.key, nextOpen)
                        return next
                      })
                    }
                  >
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {g.items.map(renderResourceCard)}
                    </div>
                  </CollapsibleSection>
                ))}
              </div>
            )
          }

          return (
            <div key={category} className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filteredResources.map(renderResourceCard)}
            </div>
          )
        })()}
      </div>
    </div>
  )
}
