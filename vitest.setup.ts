import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

afterEach(() => {
  cleanup()
})

// jsdom has no Popover API, but it does hide every `popover` element: just enough of the API for one
// to be shown, hidden and to say so.
function toggle(popover: HTMLElement, newState: 'open' | 'closed'): void {
  const oldState = popover.dataset.popoverState ?? 'closed'
  if (oldState === newState) return
  popover.dataset.popoverState = newState
  popover.style.display = newState === 'open' ? 'block' : ''
  popover.dispatchEvent(Object.assign(new Event('toggle'), { oldState, newState }))
}

HTMLElement.prototype.showPopover ??= function (this: HTMLElement) {
  toggle(this, 'open')
}
HTMLElement.prototype.hidePopover ??= function (this: HTMLElement) {
  toggle(this, 'closed')
}
