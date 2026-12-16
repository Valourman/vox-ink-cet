import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react'
import type { AttemptMode, PaperSummary, StatsOverview } from '@shared/types/domain'
import type { SectionDrillStartInput } from '@shared/types/section-drill'
import { swallow } from '@shared/swallow'
import { useShallow } from 'zustand/react/shallow'
import { call } from './lib/ipc'
import { ambientEngine } from './lib/ambient-engine'
import { resolveAmbientDuckScale, setForegroundAudioActive, subscribeForegroundAudio } from './lib/audio-ducking'
import { useThemeTransition } from './hooks/useThemeTransition'
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts'
import { useAnnotationContext } from './hooks/useAnnotationContext'
import { TAB_WIDTH, TABS, isTabId, type Tab } from './navigation/tabs'
import { useAmbientStore } from './stores/ambient.store'
import { selectMockLocked, useMockLockStore } from './stores/mock-lock.store'
import { getViewTab, useNavigationStore } from './stores/navigation.store'
import { usePlayerStore } from './stores/player.store'
import { DEFAULT_AMBIENT_TRACK_VOLUME, useSettingsStore } from './stores/settings.store'
import { AnnotationOverlay, AnnotationPenButton } from './components/annotation'
import { OnboardingWizardModal } from './components/onboarding/OnboardingWizardModal'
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

export default function App(): React.JSX.Element {
  const [papers, setPapers] = useState<PaperSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [yearFilter, setYearFilter] = useState<'all' | number>('all')
  const [statsOverview, setStatsOverview] = useState<StatsOverview | null>(null)
  const [incompleteMockTitle, setIncompleteMockTitle] = useState<string | null>(null)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [settingsMounted, setSettingsMounted] = useState(false)
  const [settingsInitialGroup, setSettingsInitialGroup] = useState<SettingsGroup>('preferences')
  const [isCommandOpen, setIsCommandOpen] = useState(false)
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false)

  const {
    view,
    readingWorkspaceActive,
    wtWorkspaceActive,
    mockReviewWide,
    sectionDrillRefreshToken,
    intent
  } = useNavigationStore(
    useShallow((s) => ({
      view: s.view,
      readingWorkspaceActive: s.readingWorkspaceActive,
      wtWorkspaceActive: s.wtWorkspaceActive,
      mockReviewWide: s.mockReviewWide,
      sectionDrillRefreshToken: s.sectionDrillRefreshToken,
      intent: s.intent
    }))
  )
  const nav = useNavigationStore.getState()

  const tab = getViewTab(view)
  const devGalleryOpen = view.kind === 'dev-gallery'
  useAnnotationContext(`tab:${tab}`, 0)

  const {
    sidebarCollapsed,
    toggleSidebar,
    readingFontScale,
    setReadingFontScale,
    lastPractice,
    ambientMasterVolume,
    ambientDuckingMode,
    ambientTracks,
    setAmbientTrackState,
    onboardingCompleted
  } = useSettingsStore(
    useShallow((s) => ({
      sidebarCollapsed: s.sidebarCollapsed,
      toggleSidebar: s.toggleSidebar,
      readingFontScale: s.readingFontScale,
      setReadingFontScale: s.setReadingFontScale,
      lastPractice: s.lastPractice,
      ambientMasterVolume: s.ambientMasterVolume,
      ambientDuckingMode: s.ambientDuckingMode,
      ambientTracks: s.ambientTracks,
      setAmbientTrackState: s.setAmbientTrackState,
      onboardingCompleted: s.onboardingCompleted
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
    return () => setForegroundAudioActive('player', false)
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
    reloadLibrary()
  }, [reloadLibrary])

  const openSettings = useCallback((group: SettingsGroup = 'preferences') => {
    setSettingsInitialGroup(group)
    setSettingsMounted(true)
    setIsSettingsOpen(true)
  }, [])

  const mockLocked = useMockLockStore(selectMockLocked)

  useEffect(() => {
    if (!onboardingCompleted && !mockLocked && isSettingsOpen) {
      setIsSettingsOpen(false)
    }
  }, [onboardingCompleted, mockLocked, isSettingsOpen])
  const { setReadingLocked, setSectionTimedLocked, resetAll: resetAllMockLocks } =
    useMockLockStore(
      useShallow((s) => ({
        setReadingLocked: s.setReadingLocked,
        setSectionTimedLocked: s.setSectionTimedLocked,
        resetAll: s.resetAll
      }))
    )

  const mockArenaActiveRef = useRef(false)
  mockArenaActiveRef.current = view.kind === 'mock-arena'

  useEffect(() => {
    void window.api.mock.setCloseGuard(mockLocked).catch(swallow('app.syncCloseGuard'))
    return () => {
      if (mockLocked) {
        void window.api.mock.setCloseGuard(false).catch(swallow('app.releaseCloseGuard'))
      }
    }
  }, [mockLocked])

  useEffect(() => {
    return window.api.mock.onFlushBeforeClose(() => {
      // 全真整卷模考由 MockExamArena 自己断点落盘并 ack；单科/限时场景无断点需落盘时立即放行
      if (!mockArenaActiveRef.current) {
        void window.api.mock.notifyFlushDone().catch(swallow('app.notifyFlushDone'))
      }
    })
  }, [])

  const navCallbacks = useMemo(
    () => ({
      onLeavePlayer: () => {
        loadPapers()
        loadStatsOverview()
      },
      onEnterLibrary: refreshIncompleteMock
    }),
    [loadPapers, loadStatsOverview, refreshIncompleteMock]
  )

  const handleNavigateTab = useCallback(
    (next: Tab) => nav.navigateTab(next, navCallbacks),
    [nav, navCallbacks]
  )

  const handleBackToList = useCallback(
    () => nav.backToList(navCallbacks.onLeavePlayer),
    [nav, navCallbacks.onLeavePlayer]
  )

  const handleExitSectionDrill = useCallback(
    () => nav.exitSectionDrill(loadStatsOverview),
    [nav, loadStatsOverview]
  )

  const handleStartNextSectionDrill = useCallback(
    async (input: SectionDrillStartInput): Promise<void> => {
      try {
        const nextPayload = await call(() => window.api.drill.startUnits(input))
        if (!nextPayload.units || nextPayload.units.length === 0) {
          toast.info('暂无更多符合条件的推荐篇章，已返回专项中心')
          handleExitSectionDrill()
          return
        }
        nav.replaceSectionDrillPayload(nextPayload)
      } catch (e: unknown) {
        toast.error(`开启下一篇专项失败：${e instanceof Error ? e.message : String(e)}`)
      }
    },
    [handleExitSectionDrill, nav]
  )

  const handleOpenSectionDrillDeepLink = useCallback(
    (target: SectionDrillDeepLink) => nav.openSectionDrillDeepLink(target, navCallbacks),
    [nav, navCallbacks]
  )

  useEffect(() => {
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<SectionDrillDeepLink>).detail
      if (!detail || typeof detail !== 'object') return
      handleOpenSectionDrillDeepLink(detail)
    }
    window.addEventListener('cet6:open-section-drill', handler)
    return () => window.removeEventListener('cet6:open-section-drill', handler)
  }, [handleOpenSectionDrillDeepLink])

  const handleStartPaper = useCallback(
    (paperId: number, mode: AttemptMode, options?: StartSessionOptions) =>
      nav.startPaperSession(paperId, mode, {
        ...options,
        commandDialogEl: commandDialogRef.current
      }),
    [nav]
  )

  const handleSetDevGalleryOpen = useCallback(
    (next: SetStateAction<boolean>) => {
      const current = useNavigationStore.getState().view.kind === 'dev-gallery'
      nav.setDevGalleryOpen(typeof next === 'function' ? next(current) : next)
    },
    [nav]
  )

  const openPreferencesSettings = useCallback(() => openSettings('preferences'), [openSettings])

  useGlobalShortcuts({
    devGalleryOpen,
    setDevGalleryOpen: handleSetDevGalleryOpen,
    isCommandOpen,
    setIsCommandOpen,
    isShortcutsOpen,
    setIsShortcutsOpen,
    commandDialogRef,
    mockLocked,
    onNavigateTab: handleNavigateTab,
    onOpenSettings: openPreferencesSettings
  })

  const renderMainContent = (): React.JSX.Element => {
    if (DesignGalleryPage && view.kind === 'dev-gallery') {
      return (
        <ErrorBoundary onGoHome={() => nav.setDevGalleryOpen(false)} homeLabel="返回应用">
          <Suspense fallback={<PageLoadingState title="正在加载设计系统画廊…" />}>
            <DesignGalleryPage onExit={() => nav.setDevGalleryOpen(false)} />
          </Suspense>
        </ErrorBoundary>
      )
    }

    if (view.kind === 'paper-player') {
      const { session } = view
      return (
        <ErrorBoundary
          onGoHome={() => {
            resetAllMockLocks()
            handleBackToList()
          }}
          homeLabel="返回听力真题"
        >
          <Suspense fallback={<PageLoadingState title="正在加载精听播放器…" />}>
            <PlayerPage
              key={`${session.paperId}-${session.mode}`}
              paperId={session.paperId}
              mode={session.mode}
              initialPaper={papers?.find((p) => p.id === session.paperId) ?? null}
              initialLoopRange={session.initialLoopRange ?? null}
              onConsumeInitialLoopRange={nav.consumePaperLoopRange}
              onBack={handleBackToList}
              onGoWrongBook={() => handleNavigateTab('wrongbook')}
              onOpenSettings={openPreferencesSettings}
              onSubmitted={nav.markPaperSubmitted}
            />
          </Suspense>
        </ErrorBoundary>
      )
    }

    if (view.kind === 'section-drill') {
      return (
        <ErrorBoundary
          onGoHome={() => {
            resetAllMockLocks()
            handleExitSectionDrill()
          }}
          homeLabel="返回听力专项"
        >
          <Suspense fallback={<PageLoadingState title="正在布置 Studio 专项精听暗场…" />}>
            <SectionDrillSessionPage
              key={view.payload.sessionId}
              payload={view.payload}
              onExit={handleExitSectionDrill}
              onStartNext={handleStartNextSectionDrill}
              onTimedLockedChange={setSectionTimedLocked}
            />
          </Suspense>
        </ErrorBoundary>
      )
    }

    if (view.kind === 'mock-arena') {
      return (
        <ErrorBoundary
          onGoHome={() => {
            resetAllMockLocks()
            nav.abortMockArenaToLibrary()
            refreshIncompleteMock()
          }}
          homeLabel="返回听力真题"
        >
          <Suspense fallback={<PageLoadingState title="正在布置 710 分全真考场…" />}>
            <MockExamArena
              key={view.payload.sessionId}
              payload={view.payload}
              onOpenSettings={() => openSettings('ai')}
              onExitArena={() => {
                nav.exitMockArena()
                refreshIncompleteMock()
              }}
              onSubmitted={(report) => {
                nav.submitMockArena(report)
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
        onTabChange={handleNavigateTab}
        onOpenSettings={openPreferencesSettings}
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
        onGoHome={() => handleNavigateTab('library')}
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
              onClick={() => nav.setDevGalleryOpen(true)}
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
                      handleNavigateTab('mock-exam')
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
              onStartSession={handleStartPaper}
              onNavigateTab={handleNavigateTab}
              onOpenGoalSettings={openPreferencesSettings}
              onStartSmartDrill={(res) => nav.startSmartDrill(res, navCallbacks)}
            />
          </div>
        )}
        {tab !== 'library' && (
          <Suspense fallback={<PageLoadingState title="正在加载模块…" />}>
            {tab === 'mock-exam' && (
              <MockExamPage
                initialReport={intent.pendingMockReport}
                onConsumeInitialReport={() => nav.clearIntent('pendingMockReport')}
                onEnterArena={nav.enterMockArena}
                onIncompleteStatusChange={setIncompleteMockTitle}
                onOpenSettings={() => openSettings('ai')}
                onWorkspaceActiveChange={nav.setMockReviewWide}
                onGoWrongBook={() => nav.openWrongBook(undefined, navCallbacks)}
                onGoWritingTranslation={() => handleNavigateTab('writing-translation')}
              />
            )}
            {tab === 'reading' && (
              <ReadingLibraryPage
                onOpenSettings={() => openSettings('ai')}
                onWorkspaceActiveChange={nav.setReadingWorkspaceActive}
                onMockLockedChange={setReadingLocked}
                initialPaperId={intent.readingPaperId}
                onConsumeInitialPaperId={() => nav.clearIntent('readingPaperId')}
                onGoWrongBook={() => nav.openWrongBook('reading', navCallbacks)}
              />
            )}
            {tab === 'topic' && (
              <TopicDrillPage
                onOpenSettings={openPreferencesSettings}
                initialDrill={intent.smartDrill}
                onConsumeInitialDrill={() => nav.clearIntent('smartDrill')}
                deepLink={intent.sectionDrillDeepLink}
                onConsumeDeepLink={() => nav.clearIntent('sectionDrillDeepLink')}
                onStartSectionDrill={nav.startSectionDrill}
                refreshToken={sectionDrillRefreshToken}
              />
            )}
            {tab === 'writing-translation' && (
              <WritingTranslationPage
                onOpenSettings={openPreferencesSettings}
                onWorkspaceActiveChange={nav.setWtWorkspaceActive}
                initialSetKey={intent.wtSetKey}
                onConsumeInitialSetKey={() => nav.clearIntent('wtSetKey')}
              />
            )}
            {tab === 'wrongbook' && (
              <WrongBookPage
                onGoLibrary={() => handleNavigateTab('library')}
                onNavigateTab={handleNavigateTab}
                onOpenSettings={openPreferencesSettings}
                onOpenWtSet={(setKey) => nav.openWtSet(setKey, navCallbacks)}
                onOpenSectionDrill={handleOpenSectionDrillDeepLink}
                initialSubject={intent.wrongBookSubject}
                onConsumeInitialSubject={() => nav.clearIntent('wrongBookSubject')}
              />
            )}
            {tab === 'vocab' && <VocabPage onGoLibrary={() => handleNavigateTab('library')} />}
            {tab === 'stats' && (
              <StatsPage
                onGoLibrary={() => handleNavigateTab('library')}
                onNavigateTab={handleNavigateTab}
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
            inPlayer={view.kind === 'paper-player' || view.kind === 'section-drill'}
            activeSessionMode={
              view.kind === 'paper-player' && !view.submitted ? view.session.mode : undefined
            }
            mockLocked={mockLocked}
            onNavigateTab={(nextId) => {
              if (isTabId(nextId)) handleNavigateTab(nextId)
            }}
            onStartPaper={handleStartPaper}
            onOpenReadingPaper={(paperId) => nav.openReadingPaper(paperId, navCallbacks)}
            onOpenWtSet={(setKey) => nav.openWtSet(setKey, navCallbacks)}
            onCycleThemeMode={cycleThemeMode}
            themeModeLabel={themeModeLabel}
            themes={allThemes}
            activeThemeId={activeTheme.id}
            onSelectTheme={handleSelectTheme}
            onOpenAppearanceSettings={() => openSettings('appearance')}
            onToggleSidebar={toggleSidebar}
            sidebarCollapsed={sidebarCollapsed}
            onOpenSettings={openPreferencesSettings}
            onOpenShortcuts={() => setIsShortcutsOpen(true)}
            onOpenShortcutsSettings={() => openSettings('shortcuts')}
            onOpenDevGallery={import.meta.env.DEV ? () => nav.setDevGalleryOpen(true) : undefined}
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
      <OnboardingWizardModal
        open={!onboardingCompleted && !mockLocked && !devGalleryOpen}
        onSelectLevelFilter={setLevelFilter}
        onOpenAiSettings={() => openSettings('ai')}
      />
    </ToastProvider>
  )
}
