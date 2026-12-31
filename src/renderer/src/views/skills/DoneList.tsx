import { Button } from '../../components/Button'

/** What an operation did to each skill, until it is dismissed; empty, it only waits to announce the next. */
export function DoneList({
  title,
  label,
  items,
  onDismiss
}: {
  title: string
  label: string
  items: readonly { folder: string; name: string; text: string }[]
  onDismiss: () => void
}) {
  return (
    <div aria-live="polite">
      {items.length > 0 && (
        <div className="mb-2 rounded-md border border-line-strong bg-surface px-3 py-2 text-sm">
          <div className="flex items-start gap-3">
            <p className="m-0">{title}</p>
            <Button variant="ghost" className="ml-auto" onClick={onDismiss}>
              Dismiss
            </Button>
          </div>
          <ul aria-label={label} className="m-0 mt-1 max-h-40 list-none space-y-0.5 overflow-y-auto p-0">
            {items.map(({ folder, name, text }, index) => (
              // The same skill may be here more than once before the list is dismissed.
              <li key={`${index} ${folder}`} className="flex flex-wrap gap-x-3">
                <span className="break-all text-fg">{name}</span>
                <span className="break-all text-muted">{text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
