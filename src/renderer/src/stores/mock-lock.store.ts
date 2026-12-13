import { create } from 'zustand'

export interface MockLockState {
  sessionUnsubmitted: boolean
  arenaActive: boolean
  readingLocked: boolean
  sectionTimedLocked: boolean
  setSessionUnsubmitted: (v: boolean) => void
  setArenaActive: (v: boolean) => void
  setReadingLocked: (v: boolean) => void
  setSectionTimedLocked: (v: boolean) => void
  resetAll: () => void
}

export const selectMockLocked = (s: MockLockState): boolean =>
  s.sessionUnsubmitted || s.arenaActive || s.readingLocked || s.sectionTimedLocked

export const useMockLockStore = create<MockLockState>()((set) => ({
  sessionUnsubmitted: false,
  arenaActive: false,
  readingLocked: false,
  sectionTimedLocked: false,
  setSessionUnsubmitted: (sessionUnsubmitted) => set({ sessionUnsubmitted }),
  setArenaActive: (arenaActive) => set({ arenaActive }),
  setReadingLocked: (readingLocked) => set({ readingLocked }),
  setSectionTimedLocked: (sectionTimedLocked) => set({ sectionTimedLocked }),
  resetAll: () =>
    set({
      sessionUnsubmitted: false,
      arenaActive: false,
      readingLocked: false,
      sectionTimedLocked: false
    })
}))
