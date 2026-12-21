import { useMemo, useState } from 'react'
import {
  DISCUSSION_REJECTION_TEXT,
  resolveDiscussion,
  type DiscussAction,
  type DiscussionFolderKind
} from '@shared/discussion'
import type { Project, ProjectGraph } from '@shared/model'
import { useCockpit } from '../../state/cockpit'
import { tildify } from '../../lib/format'
import { Button } from '../../components/Button'
import { ExternalIcon } from '../../components/icons'

const FOLDER_KIND_TEXT: Record<DiscussionFolderKind, string> = {
  worktree: 'the worktree of the branch',
  'main-checkout': 'the main checkout',
  'branch-not-checked-out': 'the main checkout; the branch is not checked out anywhere',
  'detached-worktree': 'the worktree'
}

/** One line of text, as tall as the buttons of the state with actions. */
const LINE = 'm-0 mb-2 flex min-h-7 items-center text-sm'

type Feedback = { hash: string; kind: 'copied' } | { hash: string; kind: 'failed'; message: string }

/**
 * The actions on the commit selected in the lane graph: start a discussion about its branch in a
 * new Claude Code session, or copy the prompt of that discussion. It says which branch and which
 * folder the session is about before anything is opened; the main process works them out again.
 * It sits above the graph, and every state is at least as tall as a button, so that selecting a
 * commit does not move the graph.
 */
export function CommitDiscussion({
  project,
  graph,
  hash
}: {
  project: Project
  graph: ProjectGraph
  hash: string | null
}) {
  const api = useCockpit()
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const resolution = useMemo(
    () => (hash === null ? null : resolveDiscussion(project, graph, hash)),
    [project, graph, hash]
  )

  if (hash === null || resolution === null) {
    return <p className={`${LINE} text-muted`}>Select a commit to discuss its branch in Claude</p>
  }

  const shortHash = hash.slice(0, 7)
  if (!resolution.ok) {
    return (
      <p className={`${LINE} text-muted`}>
        <span>
          <code className="text-fg">{shortHash}</code> {DISCUSSION_REJECTION_TEXT[resolution.rejection]}
        </span>
      </p>
    )
  }

  const { target } = resolution
  const run = (action: DiscussAction): void => {
    api.discussCommit(project.id, hash, action).then(
      () => setFeedback(action === 'copy' ? { hash, kind: 'copied' } : null),
      (error: unknown) =>
        setFeedback({ hash, kind: 'failed', message: error instanceof Error ? error.message : String(error) })
    )
  }
  // Feedback is about one commit: it is not shown for another selection.
  const shown = feedback?.hash === hash ? feedback : null

  return (
    <div role="group" aria-label="Discuss the selected commit" className="mb-2 text-sm">
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-2">
        <p className="m-0 min-w-0 text-muted">
          <code className="text-fg">{shortHash}</code>{' '}
          {target.branch === null ? (
            'on a detached HEAD'
          ) : (
            <>
              on <code className="text-fg">{target.branch}</code>
            </>
          )}
          . A session starts in{' '}
          <span className="font-mono text-xs text-fg" title={target.folder}>
            {tildify(target.folder)}
          </span>{' '}
          ({FOLDER_KIND_TEXT[target.folderKind]}).
        </p>
        <div className="ml-auto flex items-center gap-2">
          {shown?.kind === 'copied' && (
            <span role="status" className="text-muted">
              Prompt copied
            </span>
          )}
          <Button
            variant="primary"
            icon={<ExternalIcon />}
            title="Opens a new Claude Code session in this folder with the prompt ready to send. The Claude app asks you to confirm the folder."
            onClick={() => run('open')}
          >
            Discuss in Claude
          </Button>
          <Button
            title="Copies the same prompt, to paste into a session that is already open"
            onClick={() => run('copy')}
          >
            Copy prompt
          </Button>
        </div>
      </div>
      {shown?.kind === 'failed' && (
        <p role="alert" className="m-0 mt-1 text-danger">
          Could not start the discussion: {shown.message}
        </p>
      )}
    </div>
  )
}
