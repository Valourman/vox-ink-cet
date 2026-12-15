import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import type {
  AttemptMode,
  DrillComposeResult,
  MockExamPayload,
  MockScoreReportData,
  PaperSummary,
  StatsOverview
} from '@shared/types/domain'
import type {
  SectionDrillStartInput,
  SectionDrillStartPayload
} from '@shared/types/section-drill'
import { useShallow } from 'zustand/react/shallow'
import { call } from './lib/ipc'
import { swallow } from '@shared/swallow'
import { ambientEngine } from './lib/ambient-engine'
import { resolveAmbientDuckScale, setForegroundAudioActive, subscribeForegroundAudio } from './lib/audio-ducking'
import { hasOpenModal } from './lib/shortcuts'
import { bindVtNode, releaseVtNodes, resolveTabDirection, runViewTransition } from './lib/view-transition'
import { useThemeTransition } from './hooks/useThemeTransition'
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts'
import { useAnnotationContext } from './hooks/useAnnotationContext'
import { TAB_WIDTH, TABS, isTabId, type Tab } from './navigation/tabs'
import { useAmbientStore } from './stores/ambient.store'
import { selectMockLocked, useMockLockStore } from './stores/mock-lock.store'
import { usePlayerStore } from './stores/player.store'
import { DEFAULT_AMBIENT_TRACK_VOLUME, useSettingsStore } from './stores/settings.store'
import { AnnotationOverlay, AnnotationPenButton } from './components/annotation'
import {
  AmbientMixerPopover,
  AppShell,
  CommandPalette,
  ErrorBoundary,
  PageLoadingState,
  ShortcutsHelpDialog,
  ThemeQuickSwitcher
} from './components/layout'
import { Button, InlineAlert, ToastProvider, toast } from './components/ui'
import PaperLibraryPage, {
  type LevelFilter,
  type StartSessionOptions,
  type StatusFilter
} from './pages/PaperLibraryPage'
import type { SettingsGroup } from './components/settings/SettingsModal'
import type { SectionDrillDeepLink } from './pages/TopicDrillPage'

const PlayerPage = lazy(() => import('./pages/PlayerPage'))
const TopicDrillPage = lazy(() => import('./pages/TopicDrillPage'))
const SectionDrillSessionPage = lazy(() => import('./pages/SectionDrillSessionPage'))
const WrongBookPage = lazy(() => import('./pages/WrongBookPage'))
const VocabPage = lazy(() => import('./pages/VocabPage'))
const StatsPage = lazy(() => import('./pages/StatsPage'))
const ResourcesPage = lazy(() => import('./pages/ResourcesPage'))
const WritingTranslationPage = lazy(() => import('./pages/WritingTranslationPage'))
const ReadingLibraryPage = lazy(() => import('./pages/ReadingLibraryPage'))
const MockExamPage = lazy(() => import('./pages/MockExamPage'))
const MockExamArena = lazy(() => import('./components/mock-exam/MockExamArena'))
const SettingsModal = lazy(() => import('./components/settings/SettingsModal'))
const DesignGalleryPage = import.meta.env.DEV
  ? lazy(() => import('./pages/DesignGalleryPage'))
  : null

interface ActivePaperSession {
  paperId: number
  mode: AttemptMode
  initialLoopRange?: { startMs: number; endMs: number } | null
}

function focusMainHeading(): void {
  if (document.activeElement === document.body) {
    document
      .querySelector<HTMLElement>('h1[tabindex="-1"], main h1')
      ?.focus({ preventScroll: true })
  }
}

export default function App(): React.JSX.Element {
  const [papers, setPapers] = useState<PaperSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [activeSession, setActiveSession] = useState<ActivePaperSession | null>(null)
  const [sessionSubmitted, setSessionSubmitted] = useState(false)
  const [tab, setTab] = useState<Tab>('library')
  useAnnotationContext(`tab:${tab}`, 0)
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [yearFilter, setYearFilter] = useState<'all' | number>('all')
  const [statsOverview, setStatsOverview] = useState<StatsOverview | null>(null)
  const [wtWorkspaceActive, setWtWorkspaceActive] = useState(false)
  const [readingWorkspaceActive, setReadingWorkspaceActive] = useState(false)
  const [mockArenaPayload, setMockArenaPayload] = useState<MockExamPayload | null>(null)
  const [pendingMockReport, setPendingMockReport] = useState<MockScoreReportData | null>(null)
  const [mockReviewWide, setMockReviewWide] = useState(false)
  const [incompleteMockTitle, setIncompleteMockTitle] = useState<string | null>(null)
  const [wrongBookInitialSubject, setWrongBookInitialSubject] = useState<
    'listening' | 'reading' | 'wt' | undefined
  >(undefined)
  const [deepLinkReadingPaperId, setDeepLinkReadingPaperId] = useState<number | null>(null)
  const [deepLinkWtSetKey, setDeepLinkWtSetKey] = useState<string | null>(null)
  const [pendingSmartDrill, setPendingSmartDrill] = useState<DrillComposeResult | null>(null)
  const [activeSectionDrill, setActiveSectionDrill] = useState<SectionDrillStartPayload | null>(
    null
  )
  const [sectionDrillDeepLink, setSectionDrillDeepLink] = useState<SectionDrillDeepLink | null>(
    null
  )
  const [sectionDrillRefreshToken, setSectionDrillRefreshToken] = useState(0)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [settingsMounted, setSettingsMounted] = useState(false)
  const [settingsInitialGroup, setSettingsInitialGroup] = useState<SettingsGroup>('preferences')
  const [isCommandOpen, setIsCommandOpen] = useState(false)
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false)
  const [devGalleryOpen, setDevGalleryOpen] = useState(
    () =>
      import.meta.env.DEV &&
      new URLSearchParams(window.location.search).get('dev') === 'gallery'
  )

  const {
    sidebarCollapsed,
    toggleSidebar,
    readingFontScale,
    setReadingFontScale,
    lastPractice,
    setLastPractice,
    ambientMasterVolume,
    ambientDuckingMode,
    ambientTracks,
    setAmbientTrackState
  } = useSettingsStore(
    useShallow((s) => ({
      sidebarCollapsed: s.sidebarCollapsed,
      toggleSidebar: s.toggleSidebar,
      readingFontScale: s.readingFontScale,
      setReadingFontScale: s.setReadingFontScale,
      lastPractice: s.lastPractice,
      setLastPractice: s.setLastPractice,
      ambientMasterVolume: s.ambientMasterVolume,
      ambientDuckingMode: s.ambientDuckingMode,
      ambientTracks: s.ambientTracks,
      setAmbientTrackState: s.setAmbientTrackState
    }))
  )

  const playerPlaying = usePlayerStore((s) => s.playing)
  const {
    tracks: ambientTrackList,
    playing: ambientPlaying,
    foregroundActive: ambientForegroundActive,
    syncDuckingState: syncAmbientDuckingState
  } = useAmbientStore(
    useShallow((s) => ({
      tracks: s.tracks,
      playing: s.playing,
      foregroundActive: s.foregroundActive,
      syncDuckingState: s.syncDuckingState
    }))
  )

  useEffect(() => {
    setForegroundAudioActive('player', playerPlaying)
    return () => {
      setForegroundAudioActive('player', false)
    }
  }, [playerPlaying])

  useEffect(() => {
    const unsub = subscribeForegroundAudio(syncAmbientDuckingState)
    return () => {
      unsub()
      ambientEngine.dispose()
    }
  }, [syncAmbientDuckingState])

  useEffect(() => {
    ambientEngine.syncState({
      playing: ambientPlaying,
      masterVolume: ambientMasterVolume,
      duckScale: resolveAmbientDuckScale(ambientDuckingMode, ambientForegroundActive),
      tracks: ambientTrackList.map((track) => {
        const pref = ambientTracks[track.id]
        return {
          id: track.id,
          name: track.name,
          audioUrl: track.audioUrl,
          enabled: pref?.enabled ?? false,
          volume: pref?.volume ?? DEFAULT_AMBIENT_TRACK_VOLUME
        }
      }),
      onTrackError: (trackId, trackName, message) => {
        setAmbientTrackState(trackId, { enabled: false })
        toast.error(`环境音「${trackName}」加载失败（${message}），已自动关闭`)
      }
    })
  }, [
    ambientPlaying,
    ambientMasterVolume,
    ambientDuckingMode,
    ambientForegroundActive,
    ambientTrackList,
    ambientTracks,
    setAmbientTrackState
  ])

  const {
    themeMode,
    preferredLightThemeId,
    preferredDarkThemeId,
    customThemes,
    allThemes,
    activeTheme,
    themeModeLabel,
    handleSelectThemeMode,
    handleSelectTheme,
    cycleThemeMode
  } = useThemeTransition()

  const commandDialogRef = useRef<HTMLDialogElement | null>(null)
  const loadSeqRef = useRef(0)
  const statsSeqRef = useRef(0)

  const loadPapers = useCallback(() => {
    const seq = ++loadSeqRef.current
    setError(null)
    call(() => window.api.paper.list())
      .then((list) => {
        if (seq === loadSeqRef.current) setPapers(list)
      })
      .catch((e: unknown) => {
        if (seq === loadSeqRef.current) {
          setError(e instanceof Error ? e.message : String(e))
        }
      })
  }, [])

  const loadStatsOverview = useCallback(() => {
    const seq = ++statsSeqRef.current
    call(() => window.api.stats.overview('7d'))
      .then((res) => {
        if (seq === statsSeqRef.current) setStatsOverview(res)
      })
      .catch(swallow('app.loadStatsOverview'))
  }, [])

  const refreshIncompleteMock = useCallback(() => {
    call(() => window.api.mock.listPapers())
      .then((res) => setIncompleteMockTitle(res.incompleteSession?.title ?? null))
      .catch(swallow('app.refreshIncompleteMock'))
  }, [])

  const reloadLibrary = useCallback(() => {
    loadPapers()
    loadStatsOverview()
    refreshIncompleteMock()
  }, [loadPapers, loadStatsOverview, refreshIncompleteMock])

  useEffect(() => {
    loadPapers()
    loadStatsOverview()
    refreshIncompleteMock()
  }, [loadPapers, loadStatsOverview, refreshIncompleteMock])

  const openSettings = useCallback((group: SettingsGroup = 'preferences') => {
    setSettingsInitialGroup(group)
    setSettingsMounted(true)
    setIsSettingsOpen(true)
  }, [])

  const mockLocked = useMockLockStore(selectMockLocked)
  const {
    setSessionUnsubmitted,
    setArenaActive,
    setReadingLocked,
    setSectionTimedLocked,
    resetAll: resetAllMockLocks
  } = useMockLockStore(
    useShallow((s) => ({
      setSessionUnsubmitted: s.setSessionUnsubmitted,
      setArenaActive: s.setArenaActive,
      setReadingLocked: s.setReadingLocked,
      setSectionTimedLocked: s.setSectionTimedLocked,
      resetAll: s.resetAll
    }))
  )

  useEffect(() => {
    setSessionUnsubmitted(activeSession?.mode === 'mock' && !sessionSubmitted)
  }, [activeSession?.mode, sessionSubmitted, setSessionUnsubmitted])

  useEffect(() => {
    setArenaActive(mockArenaPayload !== null)
  }, [mockArenaPayload, setArenaActive])

  const mockArenaActiveRef = useRef(false)
  mockArenaActiveRef.current = mockArenaPayload !== null

  useEffect(() => {
    void window.api.mock.setCloseGuard(mockLocked).catch(swallow('app.syncCloseGuard'))
    return () => {
      if (mockLocked) {
        void window.api.mock.setCloseGuard(false).catch(swallow('app.releaseCloseGuard'))
      }
    }
  }, [mockLocked])

  useEffect(() => {
    const unsub = window.api.mock.onFlushBeforeClose(() => {
      // 全真整卷模考由 MockExamArena 自己断点落盘并 ack；单科/限时场景无断点需落盘时立即放行
      if (!mockArenaActiveRef.current) {
        void window.api.mock.notifyFlushDone().catch(swallow('app.notifyFlushDone'))
      }
    })
    return unsub
  }, [])

  const navigateTab = useCallback(
    (next: Tab) => {
      const leavingPlayer = activeSession !== null || activeSectionDrill !== null
      if (mockLocked) {
        toast.warn('当前处于全真模考锁定状态，请先交卷或退出考场')
        return
      }
      if (!leavingPlayer && next === tab) return

      const fromIdx = TABS.findIndex((t) => t.id === tab)
      const toIdx = TABS.findIndex((t) => t.id === next)
      const direction = leavingPlayer ? undefined : resolveTabDirection(fromIdx, toIdx)

      runViewTransition({
        kind: leavingPlayer ? 'leave-paper' : 'tab',
        direction,
        update: () => {
          if (leavingPlayer) {
            setActiveSession(null)
            setSessionSubmitted(false)
            setActiveSectionDrill(null)
            setSectionTimedLocked(false)
          }
          setTab(next)
          if (next !== 'writing-translation') setWtWorkspaceActive(false)
          if (next !== 'reading') {
            setReadingWorkspaceActive(false)
            setReadingLocked(false)
          }
          if (next !== 'mock-exam') setMockReviewWide(false)
        },
        onFinish: focusMainHeading
      })

      if (leavingPlayer) {
        loadPapers()
        loadStatsOverview()
      }
      if (next === 'library') {
        refreshIncompleteMock()
      }
    },
    [
      activeSession,
      activeSectionDrill,
      mockLocked,
      tab,
      loadPapers,
      loadStatsOverview,
      refreshIncompleteMock,
      setReadingLocked,
      setSectionTimedLocked
    ]
  )

  const startSectionDrill = useCallback((payload: SectionDrillStartPayload) => {
    runViewTransition({
      kind: 'enter-paper',
      update: () => {
        setActiveSectionDrill(payload)
      },
      onFinish: focusMainHeading
    })
  }, [])

  const exitSectionDrill = useCallback(() => {
    runViewTransition({
      kind: 'leave-paper',
      update: () => {
        setActiveSectionDrill(null)
        setSectionTimedLocked(false)
        setSectionDrillRefreshToken((n) => n + 1)
      },
      onFinish: focusMainHeading
    })
    loadStatsOverview()
  }, [loadStatsOverview, setSectionTimedLocked])

  const handleStartNextSectionDrill = useCallback(
    async (input: SectionDrillStartInput): Promise<void> => {
      try {
        const nextPayload = await call(() => window.api.drill.startUnits(input))
        if (!nextPayload.units || nextPayload.units.length === 0) {
          toast.info('暂无更多符合条件的推荐篇章，已返回专项中心')
          exitSectionDrill()
          return
        }
        setActiveSectionDrill(nextPayload)
      } catch (e: unknown) {
        toast.error(`开启下一篇专项失败：${e instanceof Error ? e.message : String(e)}`)
      }
    },
    [exitSectionDrill]
  )

  const openSectionDrillDeepLink = useCallback(
    (target: SectionDrillDeepLink) => {
      if (mockLocked) {
        toast.warn('当前处于全真模考锁定状态，请先交卷或退出考场')
        return
      }
      setSectionDrillDeepLink({ ...target })
      if (activeSession !== null || activeSectionDrill !== null) {
        runViewTransition({
          kind: 'leave-paper',
          update: () => {
            setActiveSession(null)
            setSessionSubmitted(false)
            setActiveSectionDrill(null)
            setSectionTimedLocked(false)
            setReadingLocked(false)
            setReadingWorkspaceActive(false)
            setWtWorkspaceActive(false)
            setMockReviewWide(false)
            setTab('topic')
          },
          onFinish: focusMainHeading
        })
        loadPapers()
        loadStatsOverview()
        return
      }
      if (tab !== 'topic') {
        navigateTab('topic')
      }
    },
    [
      mockLocked,
      activeSession,
      activeSectionDrill,
      tab,
      navigateTab,
      loadPapers,
      loadStatsOverview,
      setReadingLocked,
      setSectionTimedLocked
    ]
  )

  useEffect(() => {
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<SectionDrillDeepLink>).detail
      if (!detail || typeof detail !== 'object') return
      openSectionDrillDeepLink(detail)
    }
    window.addEventListener('cet6:open-section-drill', handler)
    return () => window.removeEventListener('cet6:open-section-drill', handler)
  }, [openSectionDrillDeepLink])

  const startPaperSession = useCallback(
    (paperId: number, mode: AttemptMode, options?: StartSessionOptions) => {
      setLastPractice({ paperId, mode, practicedAt: new Date().toISOString() })

      const modalBlockingVt =
        hasOpenModal() ||
        Boolean(commandDialogRef.current?.getAnimations({ subtree: true }).length)

      if (modalBlockingVt) {
        setSessionSubmitted(false)
        setActiveSession({
          paperId,
          mode,
          initialLoopRange: options?.initialLoopRange ?? null
        })
        queueMicrotask(focusMainHeading)
        return
      }

      const vtNodes: HTMLElement[] = []
      const preToken = String(Number(document.documentElement.dataset.vtSeq || '0') + 1)
      if (options?.vtTitleEl && options.vtTitleEl.isConnected) {
        bindVtNode(options.vtTitleEl, 'vt-paper-title', preToken, vtNodes)
      }
      if (
        options?.vtCardEl &&
        options.vtCardEl.isConnected &&
        options.vtCardEl !== options?.vtTitleEl
      ) {
        bindVtNode(options.vtCardEl, 'vt-paper-card', preToken, vtNodes)
      }

      runViewTransition({
        kind: 'enter-paper',
        update: () => {
          setSessionSubmitted(false)
          setActiveSession({
            paperId,
            mode,
            initialLoopRange: options?.initialLoopRange ?? null
          })
        },
        onFinish: () => {
          releaseVtNodes(vtNodes, preToken)
          focusMainHeading()
        }
      })
    },
    [setLastPractice]
  )

  const backToList = useCallback(() => {
    const leavingPaperId = activeSession?.paperId ?? null
    const vtNodes: HTMLElement[] = []
    let boundToken = ''

    runViewTransition({
      kind: 'leave-paper',
      update: () => {
        setSessionSubmitted(false)
        setActiveSession(null)
      },
      afterUpdate: (token) => {
        boundToken = token
        if (leavingPaperId === null) return
        const targetTitle = document.querySelector<HTMLElement>(
          `[data-paper-vt-title="${leavingPaperId}"]`
        )
        if (targetTitle && targetTitle.isConnected) {
          const rect = targetTitle.getBoundingClientRect()
          if (rect.height > 0 && rect.top >= 48 && rect.bottom <= window.innerHeight) {
            bindVtNode(targetTitle, 'vt-paper-title', token, vtNodes)
          }
        }
      },
      onFinish: () => {
        if (boundToken) releaseVtNodes(vtNodes, boundToken)
        focusMainHeading()
      }
    })

    loadPapers()
    loadStatsOverview()
  }, [activeSession?.paperId, loadPapers, loadStatsOverview])

  const openPreferencesSettings = useCallback(() => openSettings('preferences'), [openSettings])

  useGlobalShortcuts({
    devGalleryOpen,
    setDevGalleryOpen,
    isCommandOpen,
    setIsCommandOpen,
    isShortcutsOpen,
    setIsShortcutsOpen,
    commandDialogRef,
    mockLocked,
    onNavigateTab: navigateTab,
    onOpenSettings: openPreferencesSettings
  })

  const renderMainContent = (): React.JSX.Element => {
    if (DesignGalleryPage && devGalleryOpen) {
      return (
        <ErrorBoundary onGoHome={() => setDevGalleryOpen(false)} homeLabel="返回应用">
          <Suspense fallback={<PageLoadingState title="正在加载设计系统画廊…" />}>
            <DesignGalleryPage onExit={() => setDevGalleryOpen(false)} />
          </Suspense>
        </ErrorBoundary>
      )
    }

    if (activeSession !== null) {
      return (
        <ErrorBoundary
          onGoHome={() => {
            resetAllMockLocks()
            backToList()
          }}
          homeLabel="返回听力真题"
        >
          <Suspense fallback={<PageLoadingState title="正在加载精听播放器…" />}>
            <PlayerPage
              key={`${activeSession.paperId}-${activeSession.mode}`}
              paperId={activeSession.paperId}
              mode={activeSession.mode}
              initialPaper={papers?.find((p) => p.id === activeSession.paperId) ?? null}
              initialLoopRange={activeSession.initialLoopRange ?? null}
              onConsumeInitialLoopRange={() =>
                setActiveSession((prev) => (prev ? { ...prev, initialLoopRange: null } : null))
              }
              onBack={backToList}
              onGoWrongBook={() => navigateTab('wrongbook')}
              onOpenSettings={() => openSettings('preferences')}
              onSubmitted={() => setSessionSubmitted(true)}
            />
          </Suspense>
        </ErrorBoundary>
      )
    }

    if (activeSectionDrill !== null) {
      return (
        <ErrorBoundary
          onGoHome={() => {
            resetAllMockLocks()
            exitSectionDrill()
          }}
          homeLabel="返回听力专项"
        >
          <Suspense fallback={<PageLoadingState title="正在布置 Studio 专项精听暗场…" />}>
            <SectionDrillSessionPage
              key={activeSectionDrill.sessionId}
              payload={activeSectionDrill}
              onExit={exitSectionDrill}
              onStartNext={handleStartNextSectionDrill}
              onTimedLockedChange={setSectionTimedLocked}
            />
          </Suspense>
        </ErrorBoundary>
      )
    }

    if (mockArenaPayload !== null) {
      return (
        <ErrorBoundary
          onGoHome={() => {
            resetAllMockLocks()
            setMockArenaPayload(null)
            setTab('library')
            refreshIncompleteMock()
          }}
          homeLabel="返回听力真题"
        >
          <Suspense fallback={<PageLoadingState title="正在布置 710 分全真考场…" />}>
            <MockExamArena
              key={mockArenaPayload.sessionId}
              payload={mockArenaPayload}
              onOpenSettings={() => openSettings('ai')}
              onExitArena={() => {
                setMockArenaPayload(null)
                setTab('mock-exam')
                refreshIncompleteMock()
              }}
              onSubmitted={(report) => {
                setMockArenaPayload(null)
                setPendingMockReport(report)
                setTab('mock-exam')
                setIncompleteMockTitle(null)
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )
    }

    return (
      <AppShell
        tabs={TABS}
        active={tab}
        onTabChange={navigateTab}
        onOpenSettings={() => openSettings('preferences')}
        onOpenCommandPalette={() => setIsCommandOpen(true)}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        commandOpen={isCommandOpen}
        shortcutsOpen={isShortcutsOpen}
        settingsOpen={isSettingsOpen}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={toggleSidebar}
        penSwitcher={<AnnotationPenButton />}
        ambientSwitcher={<AmbientMixerPopover />}
        themeSwitcher={
          <ThemeQuickSwitcher
            themeMode={themeMode}
            activeTheme={activeTheme}
            preferredLightThemeId={preferredLightThemeId}
            preferredDarkThemeId={preferredDarkThemeId}
            customThemes={customThemes}
            readingFontScale={readingFontScale}
            onChangeReadingFontScale={setReadingFontScale}
            onSelectMode={handleSelectThemeMode}
            onSelectTheme={handleSelectTheme}
            onOpenAppearanceSettings={() => openSettings('appearance')}
          />
        }
        onGoHome={() => navigateTab('library')}
        width={
          (tab === 'reading' && readingWorkspaceActive) || (tab === 'mock-exam' && mockReviewWide)
            ? 'wide'
            : tab === 'writing-translation' && wtWorkspaceActive
              ? 'default'
              : TAB_WIDTH[tab]
        }
        devActions={
          import.meta.env.DEV && !mockLocked ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setDevGalleryOpen(true)}
              title="打开 Phase 2 设计画廊 (Ctrl+Shift+G)"
              className="min-h-8"
            >
              设计画廊
            </Button>
          ) : undefined
        }
      >
        {tab === 'library' && (
          <div className="space-y-4">
            {incompleteMockTitle && (
              <InlineAlert
                tone="warn"
                onDismiss={() => setIncompleteMockTitle(null)}
                action={
                  <Button
                    size="xs"
                    variant="primary"
                    onClick={() => {
                      setIncompleteMockTitle(null)
                      navigateTab('mock-exam')
                    }}
                  >
                    继续考场
                  </Button>
                }
              >
                检测到未完成的全真整卷模考：<strong>{incompleteMockTitle}</strong>
              </InlineAlert>
            )}
            <PaperLibraryPage
              papers={papers}
              error={error}
              levelFilter={levelFilter}
              onLevelFilterChange={setLevelFilter}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              yearFilter={yearFilter}
              onYearFilterChange={setYearFilter}
              statsOverview={statsOverview}
              lastPractice={lastPractice}
              onReload={reloadLibrary}
              onStartSession={startPaperSession}
              onNavigateTab={(t) => navigateTab(t)}
              onOpenGoalSettings={() => openSettings('preferences')}
              onStartSmartDrill={(res) => {
                setPendingSmartDrill(res)
                navigateTab('topic')
              }}
            />
          </div>
        )}
        {tab !== 'library' && (
          <Suspense fallback={<PageLoadingState title="正在加载模块…" />}>
            {tab === 'mock-exam' && (
              <MockExamPage
                initialReport={pendingMockReport}
                onConsumeInitialReport={() => setPendingMockReport(null)}
                onEnterArena={(payload) => {
                  setPendingMockReport(null)
                  setMockArenaPayload(payload)
                }}
                onIncompleteStatusChange={setIncompleteMockTitle}
                onOpenSettings={() => openSettings('ai')}
                onWorkspaceActiveChange={setMockReviewWide}
                onGoWrongBook={() => {
                  setWrongBookInitialSubject(undefined)
                  navigateTab('wrongbook')
                }}
                onGoWritingTranslation={() => navigateTab('writing-translation')}
              />
            )}
            {tab === 'reading' && (
              <ReadingLibraryPage
                onOpenSettings={() => openSettings('ai')}
                onWorkspaceActiveChange={setReadingWorkspaceActive}
                onMockLockedChange={setReadingLocked}
                initialPaperId={deepLinkReadingPaperId}
                onConsumeInitialPaperId={() => setDeepLinkReadingPaperId(null)}
                onGoWrongBook={() => {
                  setWrongBookInitialSubject('reading')
                  navigateTab('wrongbook')
                }}
              />
            )}
            {tab === 'topic' && (
              <TopicDrillPage
                onOpenSettings={() => openSettings('preferences')}
                initialDrill={pendingSmartDrill}
                onConsumeInitialDrill={() => setPendingSmartDrill(null)}
                deepLink={sectionDrillDeepLink}
                onConsumeDeepLink={() => setSectionDrillDeepLink(null)}
                onStartSectionDrill={startSectionDrill}
                refreshToken={sectionDrillRefreshToken}
              />
            )}
            {tab === 'writing-translation' && (
              <WritingTranslationPage
                onOpenSettings={() => openSettings('preferences')}
                onWorkspaceActiveChange={setWtWorkspaceActive}
                initialSetKey={deepLinkWtSetKey}
                onConsumeInitialSetKey={() => setDeepLinkWtSetKey(null)}
              />
            )}
            {tab === 'wrongbook' && (
              <WrongBookPage
                onGoLibrary={() => navigateTab('library')}
                onNavigateTab={(target) => navigateTab(target)}
                onOpenSettings={() => openSettings('preferences')}
                onOpenWtSet={(setKey) => {
                  setDeepLinkWtSetKey(setKey)
                  navigateTab('writing-translation')
                }}
                onOpenSectionDrill={openSectionDrillDeepLink}
                initialSubject={wrongBookInitialSubject}
                onConsumeInitialSubject={() => setWrongBookInitialSubject(undefined)}
              />
            )}
            {tab === 'vocab' && <VocabPage onGoLibrary={() => navigateTab('library')} />}
            {tab === 'stats' && (
              <StatsPage
                onGoLibrary={() => navigateTab('library')}
                onNavigateTab={(target) => navigateTab(target)}
              />
            )}
            {tab === 'resources' && <ResourcesPage />}
          </Suspense>
        )}
      </AppShell>
    )
  }

  return (
    <ToastProvider>
      {renderMainContent()}

      {settingsMounted && !devGalleryOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            lockPreferences={mockLocked}
            initialGroup={settingsInitialGroup}
          />
        </Suspense>
      )}

      {!devGalleryOpen && (
        <>
          <CommandPalette
            open={isCommandOpen}
            onClose={() => setIsCommandOpen(false)}
            dialogRef={commandDialogRef}
            tabs={TABS}
            activeTab={tab}
            papers={papers}
            inPlayer={activeSession !== null || activeSectionDrill !== null}
            activeSessionMode={sessionSubmitted ? undefined : activeSession?.mode}
            mockLocked={mockLocked}
            onNavigateTab={(nextId) => {
              if (isTabId(nextId)) navigateTab(nextId)
            }}
            onStartPaper={startPaperSession}
            onOpenReadingPaper={(paperId) => {
              setDeepLinkReadingPaperId(paperId)
              navigateTab('reading')
            }}
            onOpenWtSet={(setKey) => {
              setDeepLinkWtSetKey(setKey)
              navigateTab('writing-translation')
            }}
            onCycleThemeMode={cycleThemeMode}
            themeModeLabel={themeModeLabel}
            themes={allThemes}
            activeThemeId={activeTheme.id}
            onSelectTheme={(id) => handleSelectTheme(id)}
            onOpenAppearanceSettings={() => openSettings('appearance')}
            onToggleSidebar={toggleSidebar}
            sidebarCollapsed={sidebarCollapsed}
            onOpenSettings={() => openSettings('preferences')}
            onOpenShortcuts={() => setIsShortcutsOpen(true)}
            onOpenShortcutsSettings={() => openSettings('shortcuts')}
            onOpenDevGallery={import.meta.env.DEV ? () => setDevGalleryOpen(true) : undefined}
          />
          <ShortcutsHelpDialog
            open={isShortcutsOpen}
            onClose={() => setIsShortcutsOpen(false)}
            onCustomizeShortcuts={() => {
              setIsShortcutsOpen(false)
              openSettings('shortcuts')
            }}
          />
        </>
      )}

      <AnnotationOverlay />
    </ToastProvider>
  )
}
