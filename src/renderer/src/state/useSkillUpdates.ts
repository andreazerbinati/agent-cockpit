import { useState } from 'react'
import type { SkillUpdateOutcome, SkillUpdatesRead } from '@shared/skill-updates'
import { rejectionText } from '../lib/rejection'
import { useCockpit } from './cockpit'

export interface SkillUpdatesCheck {
  checking: boolean
  /** The last check that gave a result; it stays while a new one runs and when that fails. */
  result: SkillUpdatesRead | null
  /** Why the last check gave no result; null otherwise. */
  failure: string | null
  start: () => void
  /** Takes in what an update did, so that it needs no new check. */
  onUpdated: (outcomes: readonly SkillUpdateOutcome[]) => void
}

/** The check for updates of the installed skills: it runs only when it is started. */
export function useSkillUpdates(): SkillUpdatesCheck {
  const api = useCockpit()
  const [state, setState] = useState<Omit<SkillUpdatesCheck, 'start' | 'onUpdated'>>({ checking: false, result: null, failure: null })

  const start = (): void => {
    setState((s) => ({ ...s, checking: true, failure: null }))
    api.checkSkillUpdates().then(
      (result) => setState({ checking: false, result, failure: null }),
      (error: unknown) =>
        setState((s) => ({ ...s, checking: false, failure: rejectionText(error, 'the check gave no result') }))
    )
  }

  const onUpdated = (outcomes: readonly SkillUpdateOutcome[]): void => {
    const updated = new Set(outcomes.flatMap(({ folder, refusal }) => (refusal === null ? [folder] : [])))
    const asOf = Date.now()
    setState((s) => {
      if (s.result === null) return s
      const updates = s.result.updates.map((update) =>
        updated.has(update.folder)
          ? { ...update, state: 'current' as const, reason: null, changedLocally: false, asOf }
          : update
      )
      return { ...s, result: { ...s.result, updates } }
    })
  }

  return { ...state, start, onUpdated }
}
