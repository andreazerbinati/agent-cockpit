import { describe, expect, it } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { testSnapshot } from '../test/fixtures'
import { createFakeApi } from '../test/fakeApi'
import { CockpitProvider, useSnapshot } from './cockpit'

function Count() {
  const snapshot = useSnapshot()
  return <p>{snapshot ? `${snapshot.projects.length} projects, reading ${String(snapshot.reading)}` : 'loading'}</p>
}

describe('useSnapshot', () => {
  it('starts empty, then shows the first snapshot', async () => {
    const fake = createFakeApi(testSnapshot())
    render(
      <CockpitProvider api={fake.api}>
        <Count />
      </CockpitProvider>
    )
    expect(screen.getByText('loading')).toBeTruthy()
    await waitFor(() => expect(screen.getByText('6 projects, reading false')).toBeTruthy())
  })

  it('reacts to a pushed snapshot', async () => {
    const first = testSnapshot()
    const fake = createFakeApi(first)
    render(
      <CockpitProvider api={fake.api}>
        <Count />
      </CockpitProvider>
    )
    await waitFor(() => expect(screen.getByText('6 projects, reading false')).toBeTruthy())
    act(() => {
      fake.push({ ...first, projects: first.projects.slice(0, 2), reading: true })
    })
    expect(screen.getByText('2 projects, reading true')).toBeTruthy()
  })

  it('keeps a pushed snapshot that arrives before the first read answers', async () => {
    const first = testSnapshot()
    const fake = createFakeApi(first)
    render(
      <CockpitProvider api={fake.api}>
        <Count />
      </CockpitProvider>
    )
    act(() => {
      fake.push({ ...first, projects: [] })
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByText('0 projects, reading false')).toBeTruthy()
  })

  it('unsubscribes when the last consumer unmounts', async () => {
    const fake = createFakeApi(testSnapshot())
    const { unmount } = render(
      <CockpitProvider api={fake.api}>
        <Count />
      </CockpitProvider>
    )
    expect(fake.subscribers()).toBe(1)
    unmount()
    expect(fake.subscribers()).toBe(0)
  })
})
