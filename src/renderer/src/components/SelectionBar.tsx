import type { ReactNode, Ref } from 'react'
import { Button } from './Button'

/** The bar of a selection mode: how many rows are selected, and what can be done with them. */
export function SelectionBar({
  ref,
  label,
  selected,
  safe = 0,
  onSelectSafe,
  children,
  actions,
  onDelete,
  onCancel
}: {
  ref: Ref<HTMLDivElement>
  label: string
  /** How many rows are selected. */
  selected: number
  /** How many Safe to clean rows can be selected. */
  safe?: number
  onSelectSafe?: () => void
  /** Other ways to select, after the count. */
  children?: ReactNode
  /** What else can be done with the selected rows, before "Delete…". */
  actions?: ReactNode
  onDelete: () => void
  onCancel: () => void
}) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-label={label}
      className="sticky top-0 z-10 mb-2 flex flex-wrap items-center gap-2 rounded-md border border-line-strong bg-raised px-3 py-1.5 text-sm outline-none"
    >
      <span aria-live="polite">{selected} selected</span>
      {safe > 0 && (
        <Button variant="ghost" onClick={onSelectSafe}>
          Select all safe to clean ({safe})
        </Button>
      )}
      {children}
      <div className="ml-auto flex gap-2">
        {actions}
        <Button variant="danger" disabled={selected === 0} onClick={onDelete}>
          Delete…
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
