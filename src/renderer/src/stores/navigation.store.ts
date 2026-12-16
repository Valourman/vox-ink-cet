import { create } from 'zustand'
import type {
  AttemptMode,
  DrillComposeResult,
  MockExamPayload,
  MockScoreReportData
} from '@shared/types/domain'
import type { SectionDrillStartPayload } from '@shared/types/section-drill'
import { toast } from '../components/ui'
import { hasOpenModal } from '../lib/shortcuts'
import {
  bindVtNode,
  releaseVtNodes,
  resolveTabDirection,
  runViewTransition
} from '../lib/view-transition'
import { TABS, type Tab } from '../navigation/tabs'
import type { StartSessionOptions } from '../pages/PaperLibraryPage'
import type { SectionDrillDeepLink } from '../pages/TopicDrillPage'
import { selectMockLocked, useMockLockStore } from './mock-lock.store'
import { useSettingsStore } from './settings.store'

export interface ActivePaperSession {
  paperId: number
  mode: AttemptMode
  initialLoopRange?: { startMs: number; endMs: number } | null
}

export type NonGalleryView =
  | { kind: 'shell'; tab: Tab }
  | { kind: 'paper-player'; tab: Tab; session: ActivePaperSession; submitted: boolean }
  | { kind: 'section-drill'; tab: Tab; payload: SectionDrillStartPayload }
  | { kind: 'mock-arena'; tab: Tab; payload: MockExamPayload }

export type NavigationView =
  | NonGalleryView
  | { kind: 'dev-gallery'; returnView: NonGalleryView }

export interface NavigationIntent {
  readingPaperId: number | null
  wtSetKey: string | null
  wrongBookSubject: 'listening' | 'reading' | 'wt' | undefined
  smartDrill: DrillComposeResult | null
  sectionDrillDeepLink: SectionDrillDeepLink | null
  pendingMockReport: MockScoreReportData | null
}

export interface NavigationCallbacks {
  onLeavePlayer?: () => void
  onEnterLibrary?: () => void
}

export interface StartPaperOptions extends StartSessionOptions {
  commandDialogEl?: HTMLDialogElement | null
}

const INITIAL_INTENT: NavigationIntent = {
  readingPaperId: null,
  wtSetKey: null,
  wrongBookSubject: undefined,
  smartDrill: null,
  sectionDrillDeepLink: null,
  pendingMockReport: null
}

function getInitialView(): NavigationView {
  const isDevGallery =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('dev') === 'gallery'
  const shell: NonGalleryView = { kind: 'shell', tab: 'library' }
  return isDevGallery ? { kind: 'dev-gallery', returnView: shell } : shell
}

export function getViewTab(view: NavigationView): Tab {
  return view.kind === 'dev-gallery' ? view.returnView.tab : view.tab
}

export function focusMainHeading(): void {
  if (document.activeElement === document.body) {
    document
      .querySelector<HTMLElement>('h1[tabindex="-1"], main h1')
      ?.focus({ preventScroll: true })
  }
}

function workspaceForTab(
  nextTab: Tab,
  state: Pick<NavigationState, 'readingWorkspaceActive' | 'wtWorkspaceActive' | 'mockReviewWide'>
): Pick<NavigationState, 'readingWorkspaceActive' | 'wtWorkspaceActive' | 'mockReviewWide'> {
  return {
    readingWorkspaceActive: nextTab === 'reading' ? state.readingWorkspaceActive : false,
    wtWorkspaceActive: nextTab === 'writing-translation' ? state.wtWorkspaceActive : false,
    mockReviewWide: nextTab === 'mock-exam' ? state.mockReviewWide : false
  }
}

export interface NavigationState {
  view: NavigationView
  readingWorkspaceActive: boolean
  wtWorkspaceActive: boolean
  mockReviewWide: boolean
  sectionDrillRefreshToken: number
  intent: NavigationIntent

  setReadingWorkspaceActive: (active: boolean) => void
  setWtWorkspaceActive: (active: boolean) => void
  setMockReviewWide: (wide: boolean) => void

  setIntent: <K extends keyof NavigationIntent>(key: K, value: NavigationIntent[K]) => void
  clearIntent: (key: keyof NavigationIntent) => void

  navigateTab: (next: Tab, callbacks?: NavigationCallbacks) => void
  startPaperSession: (paperId: number, mode: AttemptMode, options?: StartPaperOptions) => void
  consumePaperLoopRange: () => void
  markPaperSubmitted: () => void
  backToList: (onAfterLeave?: () => void) => void

  startSectionDrill: (payload: SectionDrillStartPayload) => void
  replaceSectionDrillPayload: (payload: SectionDrillStartPayload) => void
  exitSectionDrill: (onAfterLeave?: () => void) => void
  openSectionDrillDeepLink: (
    target: SectionDrillDeepLink,
    callbacks?: NavigationCallbacks
  ) => void

  enterMockArena: (payload: MockExamPayload) => void
  exitMockArena: () => void
  submitMockArena: (report: MockScoreReportData) => void
  abortMockArenaToLibrary: () => void

  setDevGalleryOpen: (open: boolean) => void
  openReadingPaper: (paperId: number, callbacks?: NavigationCallbacks) => void
  openWtSet: (setKey: string, callbacks?: NavigationCallbacks) => void
  openWrongBook: (
    subject: 'listening' | 'reading' | 'wt' | undefined,
    callbacks?: NavigationCallbacks
  ) => void
  startSmartDrill: (result: DrillComposeResult, callbacks?: NavigationCallbacks) => void
}

export const useNavigationStore = create<NavigationState>()((set, get) => ({
  view: getInitialView(),
  readingWorkspaceActive: false,
  wtWorkspaceActive: false,
  mockReviewWide: false,
  sectionDrillRefreshToken: 0,
  intent: INITIAL_INTENT,

  setReadingWorkspaceActive: (readingWorkspaceActive) => set({ readingWorkspaceActive }),
  setWtWorkspaceActive: (wtWorkspaceActive) => set({ wtWorkspaceActive }),
  setMockReviewWide: (mockReviewWide) => set({ mockReviewWide }),

  setIntent: (key, value) =>
    set((s) => ({
      intent: { ...s.intent, [key]: value }
    })),

  clearIntent: (key) =>
    set((s) => ({
      intent: { ...s.intent, [key]: INITIAL_INTENT[key] }
    })),

  navigateTab: (next, callbacks) => {
    const state = get()
    const currentTab = getViewTab(state.view)
    const leavingPlayer =
      state.view.kind === 'paper-player' || state.view.kind === 'section-drill'

    if (selectMockLocked(useMockLockStore.getState())) {
      toast.warn('当前处于全真模考锁定状态，请先交卷或退出考场')
      return
    }
    if (!leavingPlayer && next === currentTab) return

    const fromIdx = TABS.findIndex((t) => t.id === currentTab)
    const toIdx = TABS.findIndex((t) => t.id === next)
    const direction = leavingPlayer ? undefined : resolveTabDirection(fromIdx, toIdx)

    runViewTransition({
      kind: leavingPlayer ? 'leave-paper' : 'tab',
      direction,
      update: () => {
        set((s) => ({
          view: { kind: 'shell', tab: next },
          ...workspaceForTab(next, s)
        }))
        const locks = useMockLockStore.getState()
        if (leavingPlayer) {
          locks.setSessionUnsubmitted(false)
          locks.setSectionTimedLocked(false)
        }
        if (next !== 'reading') {
          locks.setReadingLocked(false)
        }
      },
      onFinish: focusMainHeading
    })

    if (leavingPlayer) {
      callbacks?.onLeavePlayer?.()
    }
    if (next === 'library') {
      callbacks?.onEnterLibrary?.()
    }
  },

  startPaperSession: (paperId, mode, options) => {
    useSettingsStore
      .getState()
      .setLastPractice({ paperId, mode, practicedAt: new Date().toISOString() })

    const currentTab = getViewTab(get().view)
    const session: ActivePaperSession = {
      paperId,
      mode,
      initialLoopRange: options?.initialLoopRange ?? null
    }

    const applySession = (): void => {
      set({
        view: { kind: 'paper-player', tab: currentTab, session, submitted: false }
      })
      useMockLockStore.getState().setSessionUnsubmitted(mode === 'mock')
    }

    const modalBlockingVt =
      hasOpenModal() || Boolean(options?.commandDialogEl?.getAnimations({ subtree: true }).length)

    if (modalBlockingVt) {
      applySession()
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
      update: applySession,
      onFinish: () => {
        releaseVtNodes(vtNodes, preToken)
        focusMainHeading()
      }
    })
  },

  consumePaperLoopRange: () =>
    set((s) => {
      if (s.view.kind !== 'paper-player') return s
      return {
        view: {
          ...s.view,
          session: { ...s.view.session, initialLoopRange: null }
        }
      }
    }),

  markPaperSubmitted: () => {
    set((s) => {
      if (s.view.kind !== 'paper-player') return s
      return { view: { ...s.view, submitted: true } }
    })
    useMockLockStore.getState().setSessionUnsubmitted(false)
  },

  backToList: (onAfterLeave) => {
    const state = get()
    const leavingPaperId = state.view.kind === 'paper-player' ? state.view.session.paperId : null
    const currentTab = getViewTab(state.view)
    const vtNodes: HTMLElement[] = []
    let boundToken = ''

    runViewTransition({
      kind: 'leave-paper',
      update: () => {
        set({ view: { kind: 'shell', tab: currentTab } })
        useMockLockStore.getState().setSessionUnsubmitted(false)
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

    onAfterLeave?.()
  },

  startSectionDrill: (payload) => {
    const currentTab = getViewTab(get().view)
    runViewTransition({
      kind: 'enter-paper',
      update: () => {
        set({ view: { kind: 'section-drill', tab: currentTab, payload } })
      },
      onFinish: focusMainHeading
    })
  },

  replaceSectionDrillPayload: (payload) =>
    set((s) => {
      if (s.view.kind !== 'section-drill') return s
      return { view: { ...s.view, payload } }
    }),

  exitSectionDrill: (onAfterLeave) => {
    const currentTab = getViewTab(get().view)
    runViewTransition({
      kind: 'leave-paper',
      update: () => {
        set((s) => ({
          view: { kind: 'shell', tab: currentTab },
          sectionDrillRefreshToken: s.sectionDrillRefreshToken + 1
        }))
        useMockLockStore.getState().setSectionTimedLocked(false)
      },
      onFinish: focusMainHeading
    })
    onAfterLeave?.()
  },

  openSectionDrillDeepLink: (target, callbacks) => {
    if (selectMockLocked(useMockLockStore.getState())) {
      toast.warn('当前处于全真模考锁定状态，请先交卷或退出考场')
      return
    }
    const state = get()
    set((s) => ({
      intent: { ...s.intent, sectionDrillDeepLink: { ...target } }
    }))

    if (state.view.kind === 'paper-player' || state.view.kind === 'section-drill') {
      runViewTransition({
        kind: 'leave-paper',
        update: () => {
          set({
            view: { kind: 'shell', tab: 'topic' },
            readingWorkspaceActive: false,
            wtWorkspaceActive: false,
            mockReviewWide: false
          })
          const locks = useMockLockStore.getState()
          locks.setSessionUnsubmitted(false)
          locks.setSectionTimedLocked(false)
          locks.setReadingLocked(false)
        },
        onFinish: focusMainHeading
      })
      callbacks?.onLeavePlayer?.()
      return
    }

    if (getViewTab(state.view) !== 'topic') {
      get().navigateTab('topic', callbacks)
    }
  },

  enterMockArena: (payload) => {
    const currentTab = getViewTab(get().view)
    set((s) => ({
      view: { kind: 'mock-arena', tab: currentTab, payload },
      intent: { ...s.intent, pendingMockReport: null }
    }))
    useMockLockStore.getState().setArenaActive(true)
  },

  exitMockArena: () => {
    set((s) => ({
      view: { kind: 'shell', tab: 'mock-exam' },
      ...workspaceForTab('mock-exam', s)
    }))
    useMockLockStore.getState().setArenaActive(false)
  },

  submitMockArena: (report) => {
    set((s) => ({
      view: { kind: 'shell', tab: 'mock-exam' },
      ...workspaceForTab('mock-exam', s),
      intent: { ...s.intent, pendingMockReport: report }
    }))
    useMockLockStore.getState().setArenaActive(false)
  },

  abortMockArenaToLibrary: () => {
    set((s) => ({
      view: { kind: 'shell', tab: 'library' },
      ...workspaceForTab('library', s)
    }))
    useMockLockStore.getState().setArenaActive(false)
  },

  setDevGalleryOpen: (open) =>
    set((s) => {
      if (open) {
        if (s.view.kind === 'dev-gallery') return s
        return { view: { kind: 'dev-gallery', returnView: s.view } }
      }
      if (s.view.kind !== 'dev-gallery') return s
      return { view: s.view.returnView }
    }),

  openReadingPaper: (paperId, callbacks) => {
    get().setIntent('readingPaperId', paperId)
    get().navigateTab('reading', callbacks)
  },

  openWtSet: (setKey, callbacks) => {
    get().setIntent('wtSetKey', setKey)
    get().navigateTab('writing-translation', callbacks)
  },

  openWrongBook: (subject, callbacks) => {
    get().setIntent('wrongBookSubject', subject)
    get().navigateTab('wrongbook', callbacks)
  },

  startSmartDrill: (result, callbacks) => {
    get().setIntent('smartDrill', result)
    get().navigateTab('topic', callbacks)
  }
}))
