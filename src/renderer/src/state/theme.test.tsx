import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, screen } from '@testing-library/react'
import { applyTheme, readTheme } from './theme'

/** A fresh copy of the module: `useTheme` keeps the current theme in memory, read from storage on load. */
async function loadUseTheme() {
  vi.resetModules()
  return (await import('./theme')).useTheme
}

const KEY = 'agent-cockpit.theme'

beforeEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.theme
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('readTheme', () => {
  it('is dark with nothing stored', () => {
    expect(readTheme()).toBe('dark')
  })

  it('is dark with an invalid stored value', () => {
    localStorage.setItem(KEY, 'solarized')
    expect(readTheme()).toBe('dark')
  })

  it('is dark when reading the storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(readTheme()).toBe('dark')
  })

  it('is light when light is stored', () => {
    localStorage.setItem(KEY, 'light')
    expect(readTheme()).toBe('light')
  })
})

describe('applyTheme', () => {
  it('sets data-theme on the root element', () => {
    applyTheme('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    applyTheme('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})

describe('useTheme', () => {
  it('starts from the stored theme', async () => {
    localStorage.setItem(KEY, 'light')
    const useTheme = await loadUseTheme()
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('light')
  })

  it('setTheme stores the value and applies it', async () => {
    const useTheme = await loadUseTheme()
    const { result } = renderHook(() => useTheme())
    act(() => result.current.setTheme('light'))
    expect(result.current.theme).toBe('light')
    expect(localStorage.getItem(KEY)).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('still switches, both ways, when the storage cannot be written', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    const useTheme = await loadUseTheme()
    const { result } = renderHook(() => useTheme())
    act(() => result.current.setTheme('light'))
    expect(result.current.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    act(() => result.current.setTheme('dark'))
    expect(result.current.theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('keeps two users of the hook in agreement', async () => {
    const useTheme = await loadUseTheme()
    function Reader({ id }: { id: string }) {
      return <p data-testid={id}>{useTheme().theme}</p>
    }
    const { result } = renderHook(() => useTheme())
    render(
      <>
        <Reader id="a" />
        <Reader id="b" />
      </>
    )
    act(() => result.current.setTheme('light'))
    expect(screen.getByTestId('a').textContent).toBe('light')
    expect(screen.getByTestId('b').textContent).toBe('light')
    act(() => result.current.setTheme('dark'))
    expect(screen.getByTestId('a').textContent).toBe('dark')
    expect(screen.getByTestId('b').textContent).toBe('dark')
  })
})
