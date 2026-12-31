import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Button } from './Button'
import { WarningIcon } from './icons'

/** The line above the items of a deletion that are not Safe to clean. */
export function UnsafeWarning({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 flex items-baseline gap-1.5 font-medium text-danger">
      <WarningIcon size={12} className="shrink-0 translate-y-0.5" />
      {children}
    </p>
  )
}

/** The dialog that confirms a deletion, or an update: `children` say what would change. It cannot be closed while it runs. */
export function ConfirmDialog({
  title,
  status,
  confirmLabel,
  variant = 'danger',
  busyText = 'Deleting…',
  ready,
  busy,
  failure,
  onConfirm,
  onClose,
  children
}: {
  title: string
  /** What the dialog waits for; empty when it waits for nothing. */
  status: string
  confirmLabel: string
  variant?: 'danger' | 'primary'
  /** Shown while the operation runs. */
  busyText?: string
  /** What would be lost is known, and there is something to do. */
  ready: boolean
  /** The operation is running. */
  busy: boolean
  failure: string | null
  onConfirm: () => void
  onClose: () => void
  children: ReactNode
}) {
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    // Not a button: Return must neither confirm nor cancel by accident.
    heading.current?.focus()
    // Closing gives the focus back to the button that opened it.
    return () => element?.close()
  }, [])

  useEffect(() => {
    // Before the listener of the view, which would take the same Escape to mean "back to the overview".
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (!busy) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [busy, onClose])

  const confirm = (): void => {
    // A button that gets disabled loses the focus.
    heading.current?.focus()
    onConfirm()
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => event.preventDefault()}
      className="m-auto max-h-[80vh] w-[32rem] max-w-[90vw] flex-col rounded-md border border-line-strong bg-surface p-0 text-sm text-fg shadow-lg shadow-shadow/40 backdrop:bg-shadow/50 open:flex"
    >
      <h2 ref={heading} id={titleId} tabIndex={-1} className="m-0 px-5 pt-4 text-lg font-semibold outline-none">
        {title}
      </h2>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-3">{children}</div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
        <p aria-live="polite" className="m-0 mr-auto text-muted">
          {busy ? busyText : status}
        </p>
        {failure !== null && (
          <p role="alert" className="m-0 mr-auto text-danger">
            {failure}
          </p>
        )}
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant={variant} disabled={busy || !ready} onClick={confirm}>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  )
}
