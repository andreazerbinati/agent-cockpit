import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { Project } from '@shared/model'
import { testSnapshot, P } from '../test/fixtures'
import { ProjectStateMark } from './ProjectStateMark'

const base = testSnapshot().projects.find((p) => p.id === P.alpha)!

function project(change: Partial<Pick<Project, 'local'>> & { fetchError?: string; mergeRequestsError?: string }): Project {
  return {
    ...base,
    local: change.local ?? { state: 'idle', error: null },
    network: {
      ...base.network,
      state: 'idle',
      fetchError: change.fetchError ?? null,
      mergeRequestsError: change.mergeRequestsError ?? null
    }
  }
}

describe('ProjectStateMark', () => {
  it('shows nothing for a healthy project', () => {
    const { container } = render(<ProjectStateMark project={project({})} />)
    expect(container.textContent).toBe('')
  })

  it('puts a failed read before the fetch and merge request problems', () => {
    render(
      <ProjectStateMark
        project={project({
          local: { state: 'failed', error: 'read broke' },
          fetchError: 'fetch broke',
          mergeRequestsError: 'mr broke'
        })}
      />
    )
    expect(screen.getByText('Read failed').title).toBe('read broke')
    expect(screen.queryByText('Fetch failed')).toBeNull()
    expect(screen.queryByText('Merge requests not read')).toBeNull()
  })

  it('puts a failed fetch before a failed merge request read', () => {
    render(<ProjectStateMark project={project({ fetchError: 'fetch broke', mergeRequestsError: 'mr broke' })} />)
    expect(screen.getByText('Fetch failed').title).toBe('fetch broke')
    expect(screen.queryByText('Merge requests not read')).toBeNull()
  })

  it('shows a failed merge request read alone', () => {
    render(<ProjectStateMark project={project({ mergeRequestsError: 'mr broke' })} />)
    expect(screen.getByText('Merge requests not read').title).toBe('mr broke')
  })
})
