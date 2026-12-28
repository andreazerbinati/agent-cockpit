// Keeping a branch as reference (glossary "Kept as reference"): the popover that writes the note, used by
// the lane graph and by the branch table, and the note and the actions of the Branch cell of the table.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Branch } from '@shared/model'
import { canKeepAsReference, MAX_REFERENCE_NOTE } from '@shared/references'
import { useCockpit } from '../../state/cockpit'
import { rejectionText } from '../../lib/rejection'
import { Button, LinkButton } from '../../components/Button'

export function hasReferenceActions(branch: Branch): boolean {
  return branch.reference?.held === true || canKeepAsReference(branch)
}

/** What one opening of the popover starts from: a snapshot that arrives later does not change it. */
interface Opening {
  branch: string
  source: HTMLElement
  /** The commit the developer saw: the main process refuses a branch that moved since. */
  tip: string
  note: string
  /** A new mark, not another note for one that holds. */
  isNew: boolean
}

/** A note the main process refused to save. */
interface Refusal {
  branch: string
  /** The text typed: the next opening for the branch starts from it. */
  note: string
  reason: string
  /** As in the `Opening` it comes from. */
  isNew: boolean
  /** The popover was closed before the answer came, so the developer has not seen the reason. */
  late: boolean
}

function NotePopover({
  projectId,
  opening,
  anchored,
  onClosed,
  onSaved,
  onRefused
}: {
  projectId: string
  opening: Opening
  /** The action that opened it is still on the page. */
  anchored: boolean
  onClosed: () => void
  onSaved: () => void
  onRefused: (refusal: Refusal) => void
}) {
  const { branch } = opening
  const api = useCockpit()
  const fieldId = useId()
  const popover = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const [note, setNote] = useState(opening.note)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  useLayoutEffect(() => {
    // The source is the implicit anchor, and gets the focus back when the popover is hidden.
    popover.current?.showPopover({ source: opening.source })
    field.current?.focus()
  }, [opening.source])

  useEffect(() => {
    // Before the listener of the view, which would take the same Escape to mean "back to the overview".
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (event.isComposing) {
        // It only cancels the composition, which is the default action.
        event.stopPropagation()
        return
      }
      event.preventDefault()
      popover.current?.hidePopover()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const submit = async (): Promise<void> => {
    if (busy) return
    // A button that gets disabled loses the focus, and only a popover that has it gives it back.
    field.current?.focus()
    setBusy(true)
    setFailure(null)
    try {
      await api.keepAsReference(projectId, branch, opening.tip, note)
      onSaved()
      popover.current?.hidePopover()
    } catch (error) {
      const reason = rejectionText(error, "Couldn't keep the branch.")
      onRefused({ branch, note, reason, isNew: opening.isNew, late: popover.current === null })
      setFailure(reason)
      setBusy(false)
    }
  }

  return (
    <div
      ref={popover}
      popover="auto"
      role="dialog"
      aria-label={opening.isNew ? `Keep as reference: ${branch}` : `Edit note: ${branch}`}
      onToggle={(event) => {
        if (event.newState === 'closed') onClosed()
      }}
      // Below the action that opened it, above it when there is no room below; in the middle of the
      // window once that action is gone.
      className={`w-80 rounded-md border border-line-strong bg-surface p-3 text-sm text-fg shadow-lg shadow-shadow/40 ${
        anchored
          ? 'inset-auto my-1 [position-anchor:auto] [position-area:bottom_span-right] [position-try-fallbacks:flip-block]'
          : // A branch just kept leaves its place a moment before the call ends: not worth a jump.
            `inset-0 m-auto h-fit ${busy ? 'opacity-0' : ''}`
      }`}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <p className="m-0 mb-1.5 break-all font-mono text-xs text-muted">{branch}</p>
        <label htmlFor={fieldId} className="block font-medium">
          Why keep it? <span className="font-normal text-muted">optional</span>
        </label>
        <textarea
          ref={field}
          id={fieldId}
          rows={4}
          maxLength={MAX_REFERENCE_NOTE}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !event.metaKey) return
            event.preventDefault()
            void submit()
          }}
          className="mt-1 block w-full resize-y rounded-md border border-line-strong bg-bg px-2 py-1 text-sm text-fg focus-visible:outline-offset-0"
        />
        {failure !== null && (
          <p role="alert" className="m-0 mt-1.5 text-danger">
            {failure}
          </p>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => popover.current?.hidePopover()}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {opening.isNew ? 'Keep' : 'Save'}
          </Button>
        </div>
      </form>
    </div>
  )
}

/**
 * The one popover of a section. It belongs to the section and not to the action that opens it, because
 * the action goes away when the class of its branch changes: neither the text typed nor a refusal may
 * go with it. `hasAction` says whether the action of a branch is on the page.
 */
export function useNotePopover(
  projectId: string,
  hasAction: (branch: string) => boolean
): {
  /** `tip` is the commit the page shows the branch on. */
  open: (branch: Branch, tip: string, source: HTMLElement) => void
  /** Why a note was not saved, when the popover was closed before the answer came. */
  refusal: ReactNode
  popover: ReactNode
} {
  const [opening, setOpening] = useState<Opening | null>(null)
  const [refused, setRefused] = useState<Refusal | null>(null)

  return {
    open: (branch, tip, source) => {
      if (opening !== null) return
      const isNew = branch.reference?.held !== true
      // The text refused is worth offering while it was not saved. A new mark refused here, on a branch
      // that is kept now, was given in the other section.
      const unsaved = refused?.branch === branch.name && refused.isNew === isNew ? refused.note : null
      setOpening({
        branch: branch.name,
        source,
        tip,
        note: unsaved ?? branch.reference?.note ?? '',
        isNew
      })
      setRefused(null)
    },
    refusal: refused?.late === true && (
      <p role="alert" className="m-0 mb-2 text-sm text-danger">
        <span className="font-mono text-xs">{refused.branch}</span>{' '}
        {refused.isNew ? 'was not kept as reference' : 'did not get the new note'}: {refused.reason}
      </p>
    ),
    // Outside the table: a row that moves in it, as the classes change, would close its popover.
    popover:
      opening !== null &&
      createPortal(
        <NotePopover
          projectId={projectId}
          opening={opening}
          anchored={hasAction(opening.branch)}
          onClosed={() => setOpening(null)}
          onSaved={() => setRefused(null)}
          onRefused={setRefused}
        />,
        document.body
      )
  }
}

export function ReferenceControls({
  projectId,
  branch,
  onOpen
}: {
  projectId: string
  branch: Branch
  /** Opens the popover of the table for this branch, anchored to `source`. */
  onOpen: (branch: Branch, tip: string, source: HTMLElement) => void
}) {
  const api = useCockpit()
  const [failure, setFailure] = useState<string | null>(null)
  const held = branch.reference?.held === true
  if (!hasReferenceActions(branch)) return null

  const stop = (): void => {
    setFailure(null)
    api
      .stopKeeping(projectId, branch.name)
      .catch((error: unknown) => setFailure(rejectionText(error, "Couldn't stop keeping the branch.")))
  }

  return (
    <div className="mt-0.5">
      {held && branch.reference?.note && (
        // The cell does not wrap: the note does, in a width of its own.
        <p className="m-0 mb-0.5 w-max max-w-[320px] whitespace-pre-wrap break-words text-muted">
          {branch.reference.note}
        </p>
      )}
      <div className="flex gap-x-3 text-xs">
        {/* One button for both: it stays when the branch is kept, to get the focus back. */}
        <LinkButton
          aria-label={`${held ? 'Edit note' : 'Keep as reference'}: ${branch.name}`}
          onClick={(event) => {
            setFailure(null)
            onOpen(branch, branch.sha, event.currentTarget)
          }}
        >
          {held ? 'Edit note' : 'Keep as reference'}
        </LinkButton>
        {held && (
          <LinkButton aria-label={`Stop keeping: ${branch.name}`} onClick={stop}>
            Stop keeping
          </LinkButton>
        )}
      </div>
      {held && failure !== null && (
        <p role="alert" className="m-0 w-max max-w-[320px] whitespace-normal text-danger">
          {failure}
        </p>
      )}
    </div>
  )
}
