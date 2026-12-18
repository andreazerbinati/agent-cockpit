import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import type { CockpitApi } from '@shared/ipc'
import type { Snapshot } from '@shared/model'
import { createSnapshotStore, type SnapshotStore } from './snapshotStore'

interface CockpitContextValue {
  api: CockpitApi
  store: SnapshotStore
}

const CockpitContext = createContext<CockpitContextValue | null>(null)

export function CockpitProvider({ api, children }: { api: CockpitApi; children: ReactNode }) {
  const value = useMemo(() => ({ api, store: createSnapshotStore(api) }), [api])
  return <CockpitContext.Provider value={value}>{children}</CockpitContext.Provider>
}

function useCockpitContext(): CockpitContextValue {
  const value = useContext(CockpitContext)
  if (!value) throw new Error('CockpitProvider is missing')
  return value
}

/** The API behind the provider (`window.cockpit` in the app, the mock in a browser). */
export function useCockpit(): CockpitApi {
  return useCockpitContext().api
}

/** The latest snapshot; null until the first one arrives. Re-renders on every pushed snapshot. */
export function useSnapshot(): Snapshot | null {
  const { store } = useCockpitContext()
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}

/** Runs an API call whose result nobody waits for; a failure goes to the console. */
export function fireAndForget(call: Promise<unknown>): void {
  call.catch((error: unknown) => console.error(error))
}
