// Snoozing a session (glossary "Snoozed session"): the menu with the choices, the actions, and the
// muted count that stands in for the snoozed sessions of a project.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Millis, SessionView } from '@shared/model'
import { canSnooze, SNOOZE_CHOICES, snoozeEnd, type SnoozeChoice } from '@shared/snooze'
import { useCockpit } from '../state/cockpit'
import { formatDayTime, snoozeText } from '../lib/format'
import { rejectionText } from '../lib/rejection'
import { Button } from './Button'
import { SnoozeIcon } from './icons'
import { POPOVER_BELOW_LEFT, useEscapeHides } from './popover'

const CHOICE_LABEL: Record<SnoozeChoice, string> = {
  tomorrow: 'Until tomorrow morning',
  'next-monday': 'Until next Monday',
  week: 'For a week',
  'until-unsnoozed': 'Until I bring it back'
}

interface Opening {
  sessionId: string
  source: HTMLElement
  /** The dates of the menu count from here. */
  at: Millis
}

function SnoozeMenu({
  title,
  opening,
  onChoose,
  onClosed
}: {
  title: string
  opening: Opening
  onChoose: (choice: SnoozeChoice) => void
  onClosed: () => void
}) {
  const popover = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    // The source is the implicit anchor, and gets the focus back when the popover is hidden.
    popover.current?.showPopover({ source: opening.source })
    first.current?.focus()
  }, [opening.source])
  useEscapeHides(popover)

  return (
    <div
      ref={popover}
      popover="auto"
      role="dialog"
      aria-label={`Snooze: ${title}`}
      onToggle={(event) => {
        if (event.newState === 'closed') onClosed()
      }}
      className={`w-80 rounded-md border border-line-strong bg-surface p-1 text-sm text-fg shadow-lg shadow-shadow/40 ${POPOVER_BELOW_LEFT}`}
    >
      {SNOOZE_CHOICES.map((choice, i) => {
        const end = snoozeEnd(choice, opening.at)
        return (
          <button
            key={choice}
            ref={i === 0 ? first : undefined}
            type="button"
            onClick={() => {
              popover.current?.hidePopover()
              onChoose(choice)
            }}
            className="flex w-full items-baseline gap-3 rounded px-2 py-1 text-left hover:bg-hover focus-visible:outline-offset-0"
          >
            <span className="flex-1">{CHOICE_LABEL[choice]}</span>
            {end !== null && <span className="text-xs text-muted">{formatDayTime(end)}</span>}
          </button>
        )
      })}
    </div>
  )
}

/**
 * The one snooze menu of a list, and what its rows need. The menu belongs to the list and not to the
 * row: a row that moves, as the sessions change their order, would close it.
 */
export function useSnooze(sessions: readonly SessionView[]): {
  /** "Snooze" or "Unsnooze" for a session; null while it is running. */
  action: (session: SessionView, className?: string) => ReactNode
  /** The menu, and why the last action failed. */
  outlet: ReactNode
} {
  const api = useCockpit()
  const [opening, setOpening] = useState<Opening | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  const target = sessions.find((s) => s.id === opening?.sessionId && s.snooze === null && canSnooze(s))
  // It started to run, was closed or was snoozed elsewhere: there is nothing left to choose.
  if (opening !== null && target === undefined) setOpening(null)

  const run = (call: Promise<void>, fallback: string): void => {
    setFailure(null)
    call.catch((error: unknown) => setFailure(rejectionText(error, fallback)))
  }

  return {
    action: (session, className) => {
      if (session.snooze !== null) {
        return (
          <Button
            className={className}
            aria-label={`Unsnooze: ${session.title}`}
            title="Show this session again now"
            onClick={() => run(api.unsnoozeSession(session.id), "Couldn't unsnooze the session.")}
          >
            Unsnooze
          </Button>
        )
      }
      if (!canSnooze(session)) return null
      return (
        <Button
          variant="ghost"
          className={className}
          aria-label={`Snooze: ${session.title}`}
          aria-haspopup="dialog"
          title="Put this session off. It comes back by itself, or when it has new activity"
          onClick={(event) => {
            setFailure(null)
            setOpening({ sessionId: session.id, source: event.currentTarget, at: Date.now() })
          }}
        >
          Snooze
        </Button>
      )
    },
    outlet: (
      <>
        {failure !== null && (
          <p role="alert" className="m-0 mt-2 text-sm text-danger">
            {failure}
          </p>
        )}
        {opening !== null &&
          target !== undefined &&
          createPortal(
            <SnoozeMenu
              title={target.title}
              opening={opening}
              onChoose={(choice) => run(api.snoozeSession(target.id, choice), "Couldn't snooze the session.")}
              onClosed={() => setOpening(null)}
            />,
            document.body
          )}
      </>
    )
  }
}

/** "1 snoozed", with the sessions and when each comes back in the tooltip. Nothing when there is none. */
export function SnoozedCount({ sessions }: { sessions: readonly SessionView[] }) {
  if (sessions.length === 0) return null
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted"
      title={sessions.map((s) => `${s.title}: ${s.snooze === null ? '' : snoozeText(s.snooze)}`).join('\n')}
    >
      <SnoozeIcon size={11} />
      {sessions.length} snoozed
    </span>
  )
}
