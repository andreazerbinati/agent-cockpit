import type { CockpitApi } from '@shared/ipc'
import type { Snapshot } from '@shared/model'

export interface SnapshotStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): Snapshot | null
}

/**
 * Holds the latest snapshot of a `CockpitApi`. It connects to the API when the first listener
 * subscribes and disconnects when the last one leaves. A snapshot pushed while the first
 * `getSnapshot()` is still pending is newer, so it wins.
 */
export function createSnapshotStore(api: CockpitApi): SnapshotStore {
  const listeners = new Set<() => void>()
  let current: Snapshot | null = null
  let disconnect: (() => void) | null = null

  function set(snapshot: Snapshot): void {
    current = snapshot
    for (const listener of listeners) listener()
  }

  function connect(): void {
    let pushed = false
    const unsubscribe = api.onSnapshot((snapshot) => {
      pushed = true
      set(snapshot)
    })
    let live = true
    api
      .getSnapshot()
      .then((snapshot) => {
        if (live && !pushed) set(snapshot)
      })
      .catch((error: unknown) => console.error('Could not read the first snapshot', error))
    disconnect = () => {
      live = false
      unsubscribe()
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) connect()
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          disconnect?.()
          disconnect = null
        }
      }
    },
    getSnapshot: () => current
  }
}
