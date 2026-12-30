import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'

export interface SelectionMode {
  /** The keys of the selected rows; null outside the mode. */
  selected: ReadonlySet<string> | null
  /** For the bar of the mode, which takes the focus when it starts. */
  bar: RefObject<HTMLDivElement | null>
  /** For the button that starts the mode, which gets the focus back when it ends. */
  selectButton: RefObject<HTMLButtonElement | null>
  start(): void
  /** Leaves the mode, as Escape does. */
  stop(): void
  select(keys: Iterable<string>): void
  toggle(key: string): void
}

function isTextField(target: EventTarget | null): boolean {
  return target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type !== 'checkbox')
}

/** The selection mode of a table. `selectable` are the keys of the rows on the page that can be selected. */
export function useSelectionMode(selectable: readonly string[], onStop: () => void): SelectionMode {
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null)
  const selecting = selected !== null

  // Only what is on the page stays selected, whether the filter or a new snapshot hid the rest.
  if (selected !== null) {
    const kept = new Set(selectable.filter((key) => selected.has(key)))
    if (kept.size < selected.size) setSelected(kept)
  }

  const bar = useRef<HTMLDivElement>(null)
  const selectButton = useRef<HTMLButtonElement>(null)
  const wasSelecting = useRef(false)
  useEffect(() => {
    // Each of the two goes away with the change that brings the other.
    if (selecting) bar.current?.focus()
    else if (wasSelecting.current) selectButton.current?.focus()
    wasSelecting.current = selecting
  }, [selecting])

  const stop = (): void => {
    if (selected === null) return
    setSelected(null)
    onStop()
  }

  const onEscape = useEffectEvent((event: KeyboardEvent): void => {
    // In a text field, Escape is for the field.
    if (event.key !== 'Escape' || event.defaultPrevented || isTextField(event.target)) return
    event.preventDefault()
    stop()
  })
  useEffect(() => {
    if (!selecting) return
    // Before the listener of the view, on the window, which would go back to the overview.
    const listener = (event: KeyboardEvent): void => onEscape(event)
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [selecting])

  const select = (keys: Iterable<string>): void => {
    if (selected !== null) setSelected(new Set(keys))
  }

  return {
    selected,
    bar,
    selectButton,
    start: () => setSelected(new Set()),
    stop,
    select,
    toggle: (key) => {
      const next = new Set(selected)
      if (!next.delete(key)) next.add(key)
      select(next)
    }
  }
}
