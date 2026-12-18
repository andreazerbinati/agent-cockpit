import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ProjectGraph } from '@shared/model'
import { LaneGraph, ROW_HEIGHT, WINDOW_THRESHOLD } from './LaneGraph'
import { sampleGraphs } from './fixtures'
import { folderName, relativeDate } from './format'

const graphOf = (name: string): ProjectGraph => {
  const found = sampleGraphs[name]
  if (!found) throw new Error(`no fixture ${name}`)
  return found
}

const h = (id: string): string => id.padEnd(40, '0')

describe('LaneGraph', () => {
  it('is a labelled region with the commits as options', () => {
    render(<LaneGraph graph={graphOf('oneBranch')} />)
    const region = screen.getByRole('region', { name: /commit graph/i })
    expect(within(region).getAllByRole('option')).toHaveLength(4)
  })

  it('shows subject, author, date, short hash and ref chips of each row', () => {
    render(<LaneGraph graph={graphOf('oneBranch')} />)
    expect(screen.getByText('Wire the login form to the session API')).toBeTruthy()
    expect(screen.getByText('Scaffold the auth module')).toBeTruthy()
    expect(screen.getByText('b3c4d5e')).toBeTruthy()
    const tip = screen.getByText('feat-login').closest('[data-chip]') as HTMLElement
    expect(tip.getAttribute('data-chip')).toBe('tip')
    expect(tip.getAttribute('title')).toBe('Pending')
    // A ref that is not a tip is a plain chip; a long-lived ref is styled as such.
    expect(screen.getByText('origin/feat-login').getAttribute('data-chip')).toBe('ref')
    expect(screen.getByText('origin/main').getAttribute('data-chip')).toBe('long-lived')
    const row = screen.getByText('Add the login form').closest('[role="option"]')
    expect(row?.textContent).toMatch(/\d+h ago/)
  })

  it('gives each class its own label in the chip title', () => {
    render(<LaneGraph graph={graphOf('overview')} />)
    const titleOf = (text: string): string | null =>
      screen.getByText(text).closest('[data-chip]')?.getAttribute('title') ?? null
    expect(titleOf('feat-shortcuts')).toBe('Pending')
    expect(titleOf('feat-bulk-edit')).toBe('Needs a look')
    expect(titleOf('fix-sidebar-collapse')).toBe('Safe to clean')
    expect(titleOf('feat-dates')).toBe('Keep')
  })

  it('shows the folder name of a detached worktree tip', () => {
    render(<LaneGraph graph={graphOf('detachedWorktree')} />)
    const chip = screen.getByText('spike-virtual-list').closest('[data-chip]') as HTMLElement
    expect(chip.getAttribute('data-chip')).toBe('worktree')
    expect(chip.getAttribute('title')).toContain('/Users/dev/.claude/worktrees/spike-virtual-list')
    expect(chip.getAttribute('title')).toContain('Needs a look')
    expect(chip.querySelector('svg')).not.toBeNull()
    expect(screen.getByRole('option', { name: /spike-virtual-list, Needs a look/ })).toBeTruthy()
  })

  it('draws one dot per row, hollow for the boundary commits', () => {
    const { container } = render(<LaneGraph graph={graphOf('oneBranch')} />)
    expect(container.querySelectorAll('[data-dot="commit"]')).toHaveLength(3)
    expect(container.querySelectorAll('[data-dot="boundary"]')).toHaveLength(1)
    expect(container.querySelectorAll('svg path').length).toBeGreaterThan(0)
  })

  it('draws a fade stub for a parent outside the set', () => {
    const { container } = render(<LaneGraph graph={graphOf('truncated')} />)
    expect(container.querySelectorAll('[data-edge="fade"]')).toHaveLength(1)
  })

  it('selects a row on click and clears it on a second click', () => {
    const onSelect = vi.fn()
    render(<LaneGraph graph={graphOf('oneBranch')} onSelectCommit={onSelect} />)
    const row = screen.getByText('Add the login form').closest('[role="option"]') as HTMLElement
    expect(row.getAttribute('aria-selected')).toBe('false')
    fireEvent.click(row)
    expect(onSelect).toHaveBeenLastCalledWith(h('b2c3d4e'))
    expect(row.getAttribute('aria-selected')).toBe('true')
    fireEvent.click(row)
    expect(onSelect).toHaveBeenLastCalledWith(null)
    expect(row.getAttribute('aria-selected')).toBe('false')
  })

  it('follows selectedHash when it is controlled', () => {
    const onSelect = vi.fn()
    const graph = graphOf('oneBranch')
    const { rerender } = render(
      <LaneGraph graph={graph} selectedHash={h('b1c2d3e')} onSelectCommit={onSelect} />
    )
    const rowOf = (text: string): HTMLElement =>
      screen.getByText(text).closest('[role="option"]') as HTMLElement
    expect(rowOf('Scaffold the auth module').getAttribute('aria-selected')).toBe('true')
    // A click only reports: the parent decides.
    fireEvent.click(rowOf('Add the login form'))
    expect(onSelect).toHaveBeenLastCalledWith(h('b2c3d4e'))
    expect(rowOf('Add the login form').getAttribute('aria-selected')).toBe('false')
    rerender(<LaneGraph graph={graph} selectedHash={null} onSelectCommit={onSelect} />)
    expect(rowOf('Scaffold the auth module').getAttribute('aria-selected')).toBe('false')
  })

  it('moves the selection with the arrow keys and clears it with Escape', () => {
    const onSelect = vi.fn()
    render(<LaneGraph graph={graphOf('oneBranch')} onSelectCommit={onSelect} />)
    const list = screen.getByRole('listbox', { name: 'Commits' })
    list.focus()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(onSelect).toHaveBeenLastCalledWith(h('b3c4d5e'))
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(onSelect).toHaveBeenLastCalledWith(h('b2c3d4e'))
    expect(list.getAttribute('aria-activedescendant')).toBe(
      screen.getByText('Add the login form').closest('[role="option"]')?.id
    )
    fireEvent.keyDown(list, { key: 'ArrowUp' })
    expect(onSelect).toHaveBeenLastCalledWith(h('b3c4d5e'))
    fireEvent.keyDown(list, { key: 'ArrowUp' })
    expect(onSelect).toHaveBeenLastCalledWith(h('b3c4d5e')) // stays on the first row
    fireEvent.keyDown(list, { key: 'End' })
    expect(onSelect).toHaveBeenLastCalledWith(h('a0f1e2d'))
    fireEvent.keyDown(list, { key: 'Escape' })
    expect(onSelect).toHaveBeenLastCalledWith(null)
    expect(screen.queryByRole('option', { selected: true })).toBeNull()
  })

  it('shows the note when the commit list was cut', () => {
    render(<LaneGraph graph={graphOf('truncated')} />)
    expect(screen.getByRole('note').textContent).toMatch(/cut at the limit/)
  })

  it('shows no note for a complete graph', () => {
    render(<LaneGraph graph={graphOf('oneBranch')} />)
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('renders an empty graph without rows', () => {
    render(<LaneGraph graph={graphOf('empty')} />)
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByRole('status').textContent).toMatch(/no unmerged commits/i)
  })

  it('renders a graph whose only commit is a tip and a boundary', () => {
    render(<LaneGraph graph={graphOf('tipIsBoundary')} />)
    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(
      screen.getByText('feat-just-created').closest('[data-chip]')?.getAttribute('data-chip')
    ).toBe('tip')
  })

  it('puts the class glyph in a tip chip and the class name in the row name', () => {
    render(<LaneGraph graph={graphOf('oneBranch')} />)
    const row = screen.getByRole('option', { name: /feat-login, Pending/ })
    const tip = within(row).getByText('feat-login').closest('[data-chip]') as HTMLElement
    expect(tip.querySelector('svg')).not.toBeNull()
    const longLived = screen.getByText('origin/main').closest('[data-chip]') as HTMLElement
    expect(longLived.querySelector('svg')).toBeNull()
  })

  it('shows every row of a small graph and only the rows in view of a large one', () => {
    const small = graphOf('overview')
    expect(small.commits.length).toBeLessThanOrEqual(WINDOW_THRESHOLD)
    const first = render(<LaneGraph graph={small} />)
    expect(screen.getAllByRole('option')).toHaveLength(small.commits.length)
    first.unmount()

    const large = graphOf('large2000')
    const { container } = render(<LaneGraph graph={large} />)
    const rows = screen.getAllByRole('option')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThan(100)
    expect(container.querySelectorAll('[data-dot]').length).toBeLessThan(100)
  })

  it('renders the rows that come into view when the container is scrolled', () => {
    const large = graphOf('large2000')
    const { container } = render(<LaneGraph graph={large} />)
    const scroller = container.querySelector('[role="listbox"]')?.parentElement as HTMLElement
    const target = large.commits[1000]
    if (!target) throw new Error('fixture too small')
    expect(screen.queryByText(target.subject)).toBeNull()
    scroller.scrollTop = 1000 * ROW_HEIGHT
    fireEvent.scroll(scroller)
    expect(screen.getAllByRole('option').length).toBeLessThan(100)
    const hashes = screen.getAllByRole('option').map((option) => option.getAttribute('data-hash'))
    expect(hashes).toContain(target.hash)
  })

  it('keeps working when a hash of the selection is not in the graph', () => {
    render(<LaneGraph graph={graphOf('oneBranch')} selectedHash="deadbeef" />)
    expect(screen.queryByRole('option', { selected: true })).toBeNull()
  })
})

describe('format helpers', () => {
  const now = Date.UTC(2026, 11, 17, 12)
  it('formats a relative date with the largest unit that fits', () => {
    expect(relativeDate(now - 5_000, now)).toBe('just now')
    expect(relativeDate(now - 5 * 60_000, now)).toBe('5m ago')
    expect(relativeDate(now - 3 * 3_600_000, now)).toBe('3h ago')
    expect(relativeDate(now - 2 * 86_400_000, now)).toBe('2d ago')
    expect(relativeDate(now - 21 * 86_400_000, now)).toBe('3w ago')
    expect(relativeDate(now - 90 * 86_400_000, now)).toBe('3mo ago')
    expect(relativeDate(now - 800 * 86_400_000, now)).toBe('2y ago')
  })

  it('takes the last path segment as the folder name', () => {
    expect(folderName('/Users/dev/.claude/worktrees/spike/')).toBe('spike')
    expect(folderName('C:\\work\\wt-a')).toBe('wt-a')
    expect(folderName('single')).toBe('single')
  })
})
