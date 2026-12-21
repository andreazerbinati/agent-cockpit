import type { Project } from '@shared/model'
import { PROBLEM_LABEL, projectProblems } from '../state/selectors'
import { Spinner } from './Spinner'
import { WarningIcon } from './icons'

/** Shows that a project is being read, is being fetched, or has a problem (read, fetch, merge requests, issues). Nothing otherwise. */
export function ProjectStateMark({ project }: { project: Project }) {
  if (project.local.state === 'failed') {
    return (
      <span
        className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-danger"
        title={project.local.error ?? 'The local read failed'}
      >
        <WarningIcon size={12} />
        {PROBLEM_LABEL.read}
      </span>
    )
  }
  if (project.local.state === 'reading') {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted" title="Reading this project from disk">
        <Spinner />
        Reading
      </span>
    )
  }
  if (project.network.state === 'refreshing') {
    return (
      <span
        className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted"
        title="Fetching the remote and reading merge requests and issues"
      >
        <Spinner />
        Fetching
      </span>
    )
  }
  const problem = projectProblems(project).find((p) => p.kind !== 'read')
  if (problem) {
    return (
      <span
        className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-danger"
        title={problem.message}
      >
        <WarningIcon size={12} />
        {PROBLEM_LABEL[problem.kind]}
      </span>
    )
  }
  return null
}
