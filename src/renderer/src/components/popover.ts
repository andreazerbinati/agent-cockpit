// What the popovers anchored to a button of a table have in common.
import { useEffect, type RefObject } from 'react'

/** Below the button that opened it, above it when there is no room below. */
export const POPOVER_BELOW =
  'inset-auto my-1 [position-anchor:auto] [position-area:bottom_span-right] [position-try-fallbacks:flip-block]'

/** As `POPOVER_BELOW`, for a button at the right edge: the popover grows to the left. */
export const POPOVER_BELOW_LEFT =
  'inset-auto my-1 [position-anchor:auto] [position-area:bottom_span-left] [position-try-fallbacks:flip-block]'

/** Escape hides the popover, before the listener of the view, which would take it to mean "back to the overview". */
export function useEscapeHides(popover: RefObject<HTMLElement | null>): void {
  useEffect(() => {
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
  }, [popover])
}
