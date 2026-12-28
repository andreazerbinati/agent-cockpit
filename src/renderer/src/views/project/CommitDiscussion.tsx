import { useMemo, useState } from 'react'
import {
  DISCUSSION_REJECTION_TEXT,
  resolveDiscussion,
  tipOfCommit,
  type DiscussAction,
  type DiscussionFolderKind
} from '@shared/discussion'
import type { Branch, Project, ProjectGraph } from '@shared/model'
import { canKeepAsReference, countsAsUnmerged } from '@shared/references'
import { useCockpit } from '../../state/cockpit'
import { tildify } from '../../lib/format'
import { rejectionText } from '../../lib/rejection'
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

type Feedback = { hash: string; kind: 'copied' } | { hash: string; kind: 'failed'; what: string; message: string }

/**
 * The actions on the commit selected in the lane graph: start a discussion about its branch in a
 * new Claude Code session, copy the prompt of that discussion, or keep the branch as reference. It says which branch and which
 * folder the session is about before anything is opened; the main process works them out again.
 * It sits above the graph, and every state is at least as tall as a button, so that selecting a
 * commit does not move the graph.
 */
export function CommitDiscussion({
  project,
  graph,
  hash,
  withKept = false,
  onKeep
}: {
  project: Project
  graph: ProjectGraph
  hash: string | null
  /** The graph also has the branches kept as reference. */
  withKept?: boolean
  /** Asks for the note of a branch to keep as reference, next to `source`. */
  onKeep: (branch: Branch, tip: string, source: HTMLElement) => void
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
  // Feedback is about one commit: it is not shown for another selection.
  const shown = feedback?.hash === hash ? feedback : null
  // Not taken from the resolution: a branch no prompt can name can still be kept.
  const tip = tipOfCommit(graph, hash)
  const branch = tip?.kind === 'branch' ? project.branches.find((b) => b.name === tip.label) : undefined

  const stopKeeping = (name: string): void => {
    api.stopKeeping(project.id, name).then(
      () => setFeedback(null),
      (error: unknown) =>
        setFeedback({
          hash,
          kind: 'failed',
          what: `Could not stop keeping ${name}`,
          message: rejectionText(error, 'the mark was not removed')
        })
    )
  }
  const referenceActions = tip !== null && branch !== undefined && (
    <>
      {countsAsUnmerged(branch) && canKeepAsReference(branch) && (
        <Button
          title={`Takes ${branch.name} out of the unmerged work and gives it the class Keep, until it gets new commits`}
          onClick={(event) => onKeep(branch, tip.sha, event.currentTarget)}
        >
          Keep as reference
        </Button>
      )}
      {branch.reference?.held && (
        <Button
          title={`Makes ${branch.name} unmerged work again and deletes its note`}
          onClick={() => stopKeeping(branch.name)}
        >
          Stop keeping
        </Button>
      )}
    </>
  )
  const failure = shown?.kind === 'failed' && (
    <p role="alert" className="m-0 mt-1 text-danger">
      {shown.what}: {shown.message}
    </p>
  )

  if (!resolution.ok) {
    return (
      <div className="mb-2 text-sm">
        <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-2">
          <p className="m-0 min-w-0 text-muted">
            <code className="text-fg">{shortHash}</code> {DISCUSSION_REJECTION_TEXT[resolution.rejection]}
          </p>
          <div className="ml-auto flex items-center gap-2">{referenceActions}</div>
        </div>
        {failure}
      </div>
    )
  }

  const { target } = resolution
  const run = (action: DiscussAction): void => {
    api.discussCommit(project.id, hash, action, withKept).then(
      () => setFeedback(action === 'copy' ? { hash, kind: 'copied' } : null),
      (error: unknown) =>
        setFeedback({
          hash,
          kind: 'failed',
          what: 'Could not start the discussion',
          message: error instanceof Error ? error.message : String(error)
        })
    )
  }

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
          {referenceActions}
        </div>
      </div>
      {failure}
    </div>
  )
}
