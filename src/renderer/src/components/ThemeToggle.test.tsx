import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

/** A fresh copy of the component: the theme hook reads the storage once, when its module loads. */
async function loadToggle() {
  vi.resetModules()
  return (await import('./ThemeToggle')).ThemeToggle
}

beforeEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.theme
})

describe('ThemeToggle', () => {
  it('is an unchecked switch in the dark theme, offering the light one', async () => {
    const ThemeToggle = await loadToggle()
    render(<ThemeToggle />)
    const toggle = screen.getByRole('switch', { name: 'Light theme' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(toggle.getAttribute('title')).toBe('Switch to the light theme')
  })

  it('is checked in the light theme, offering the dark one', async () => {
    localStorage.setItem('agent-cockpit.theme', 'light')
    const ThemeToggle = await loadToggle()
    render(<ThemeToggle />)
    const toggle = screen.getByRole('switch', { name: 'Light theme' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(toggle.getAttribute('title')).toBe('Switch to the dark theme')
  })

  it('flips the switch, the stored value and the root attribute on each click', async () => {
    const ThemeToggle = await loadToggle()
    render(<ThemeToggle />)
    const toggle = screen.getByRole('switch', { name: 'Light theme' })

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(localStorage.getItem('agent-cockpit.theme')).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(toggle.getAttribute('title')).toBe('Switch to the dark theme')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(localStorage.getItem('agent-cockpit.theme')).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(toggle.getAttribute('title')).toBe('Switch to the light theme')
  })
})
