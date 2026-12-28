import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, within } from '@testing-library/react'
import type { SessionView, Snapshot } from '@shared/model'
import { snoozeEnd } from '@shared/snooze'
import { formatDayTime } from '../../lib/format'
import { testSnapshot, P } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { ProjectDetail } from './ProjectDetail'

const TITLE = 'Wire up the search page'

/** The test snapshot with `change` applied to the waiting session of alpha. */
function withSession(change: Partial<SessionView>): Snapshot {
  const snapshot = testSnapshot()
  return { ...snapshot, sessions: snapshot.sessions.map((s) => (s.id === 'local_a1' ? { ...s, ...change } : s)) }
}

async function setup(change: Partial<SessionView> = {}, configure?: (fake: FakeApi) => void) {
  const fake = createFakeApi(withSession(change))
  configure?.(fake)
  const onBack = vi.fn()
  renderWithApi(<ProjectDetail projectId={P.alpha} onBack={onBack} />, fake)
  const section = await screen.findByRole('region', { name: 'Open sessions' })
  return { fake, onBack, section }
}

const openMenu = (): HTMLElement => {
  fireEvent.click(screen.getByRole('button', { name: `Snooze: ${TITLE}` }))
  return screen.getByRole('dialog', { name: `Snooze: ${TITLE}` })
}

describe('snoozing from the session table', () => {
  it('offers four choices, with when each ends', async () => {
    await setup()
    const choices = within(openMenu()).getAllByRole('button')
    const now = Date.now()
    expect(choices.map((b) => b.textContent)).toEqual([
      `Until tomorrow morning${formatDayTime(snoozeEnd('tomorrow', now)!)}`,
      `Until next Monday${formatDayTime(snoozeEnd('next-monday', now)!)}`,
      expect.stringMatching(/^For a week./),
      'Until I bring it back'
    ])
    expect(document.activeElement).toBe(choices[0])
  })

  it('asks for the choice and closes the menu', async () => {
    const { fake } = await setup()
    fireEvent.click(within(openMenu()).getByRole('button', { name: /^Until tomorrow/ }))
    expect(fake.api.snoozeSession).toHaveBeenCalledWith('local_a1', 'tomorrow')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('has no "Snooze" on a running session', async () => {
    await setup()
    expect(screen.queryByRole('button', { name: 'Snooze: Profile the index build' })).toBeNull()
  })

  it('closes with Escape, without going back to the overview', async () => {
    const { fake, onBack } = await setup()
    openMenu()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onBack).not.toHaveBeenCalled()
    expect(fake.api.snoozeSession).not.toHaveBeenCalled()
  })

  it('closes when the session starts to run, and does not open again by itself', async () => {
    const { fake } = await setup()
    openMenu()
    act(() => fake.push(withSession({ state: 'running', stateDetail: 'busy' })))
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => fake.push(withSession({})))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says why a session was not snoozed, until the next try', async () => {
    await setup({}, (fake) =>
      fake.api.snoozeSession.mockRejectedValueOnce(
        new Error("Error invoking remote method 'cockpit:snooze-session': Error: snoozes.json cannot be read")
      )
    )
    fireEvent.click(within(openMenu()).getByRole('button', { name: /^For a week/ }))
    expect((await screen.findByRole('alert')).textContent).toBe('snoozes.json cannot be read')
    openMenu()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('a snoozed session', () => {
  const until = new Date(2027, 0, 4, 8).getTime()

  it('is in a closed group at the bottom, with when it comes back and "Unsnooze"', async () => {
    const { fake, section } = await setup({ snooze: { at: Date.now(), until } })
    expect(within(section).queryByText(TITLE)).toBeNull()
    const group = within(section).getByRole('button', { name: '1 snoozed' })
    expect(group.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(group)
    const row = within(section).getByText(TITLE).closest('tr')!
    expect(within(row).getByText(`Until ${formatDayTime(until)}`)).toBeTruthy()
    expect(within(row).queryByText('Waiting for you')).toBeNull()
    expect(within(row).getByRole('button', { name: `Open in Claude: ${TITLE}` })).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: `Unsnooze: ${TITLE}` }))
    expect(fake.api.unsnoozeSession).toHaveBeenCalledWith('local_a1')
  })

  it('stays on its checkout and branch, as a chip that does not ask for the developer', async () => {
    await setup({ snooze: { at: Date.now(), until: null } })
    const checkouts = screen.getByRole('region', { name: 'Checkouts' })
    const chip = within(checkouts).getByText(TITLE).parentElement!
    expect(chip.title).toMatch(/^Snoozed\. Until you bring it back\. Waiting for you/)
    expect(within(chip).getByRole('img', { name: 'Snoozed' })).toBeTruthy()
  })
})
