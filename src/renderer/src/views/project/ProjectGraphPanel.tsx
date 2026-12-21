import { useEffect, useState } from 'react'
import type { Millis, ProjectGraph } from '@shared/model'
import { useCockpit, useSnapshot } from '../../state/cockpit'
import { Button } from '../../components/Button'
import { Section } from '../../components/Section'
import { Spinner } from '../../components/Spinner'
import { LaneGraph, ROW_HEIGHT } from '../../graph'
import { CommitDiscussion } from './CommitDiscussion'

/** Tallest the graph grows before it scrolls inside its own box. */
const MAX_GRAPH_HEIGHT = 520

type GraphState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; graph: ProjectGraph }

/**
 * The unmerged work of one project. It asks the API for the graph and handles loading, error,
 * and empty states; the lane graph draws the commits and says when the list was truncated. Above
 * the graph are the actions on the selected commit, so that they stay in view while the graph
 * scrolls inside its box.
 * `readAt` is the project's last local read: when it changes the graph is read again.
 */
export function ProjectGraphPanel({ projectId, readAt }: { projectId: string; readAt: Millis }) {
  const api = useCockpit()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<GraphState>({ status: 'loading' })
  // The selection is kept here: the actions above the graph are about the selected commit.
  const [selectedHash, setSelectedHash] = useState<string | null>(null)
  const project = useSnapshot()?.projects.find((p) => p.id === projectId)

  useEffect(() => {
    let current = true
    api.getGraph(projectId).then(
      (graph) => {
        if (current) setState({ status: 'ready', graph })
      },
      (error: unknown) => {
        if (current) setState({ status: 'error', message: error instanceof Error ? error.message : String(error) })
      }
    )
    return () => {
      current = false
    }
  }, [api, projectId, readAt, attempt])

  return (
    <Section title="Unmerged work">
      {state.status === 'loading' && (
        <p role="status" className="m-0 flex items-center gap-2 py-3 text-muted">
          <Spinner size={14} />
          Reading the commits of the unmerged branches
        </p>
      )}
      {state.status === 'error' && (
        <div role="alert" className="flex items-center gap-3 py-2">
          <span className="text-danger">Could not read the commits: {state.message}</span>
          <Button
            onClick={() => {
              setState({ status: 'loading' })
              setAttempt((n) => n + 1)
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {state.status === 'ready' &&
        (state.graph.commits.length === 0 ? (
          <p className="m-0 py-3 text-muted">No unmerged branches</p>
        ) : (
          <>
            {project && <CommitDiscussion project={project} graph={state.graph} hash={selectedHash} />}
            <div
              className="overflow-hidden rounded border border-line"
              style={{ height: Math.min(state.graph.commits.length * ROW_HEIGHT + 48, MAX_GRAPH_HEIGHT) }}
            >
              <LaneGraph graph={state.graph} selectedHash={selectedHash} onSelectCommit={setSelectedHash} />
            </div>
          </>
        ))}
    </Section>
  )
}
