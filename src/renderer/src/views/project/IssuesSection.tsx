import type { IssueData } from '@shared/model'
import { useCockpit, fireAndForget } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import { formatAgo, formatDateTime } from '../../lib/format'
import { LinkButton } from '../../components/Button'
import { Section } from '../../components/Section'
import { TABLE, TD, TH } from '../../components/table'

const NONE = (
  <span className="text-faint" aria-hidden="true">
    –
  </span>
)

/** The open issues the last network refresh read for the project, newest update first. */
export function IssuesSection({ data }: { data: IssueData }) {
  const api = useCockpit()
  const now = useNow()
  const { issues } = data
  return (
    <Section
      title="Open issues"
      count={issues.length}
      aside={
        <span title={formatDateTime(data.readAt)}>
          {`Read ${formatAgo(data.readAt, now)}${data.partial ? ' (partly)' : ''}`}
        </span>
      }
    >
      {issues.length === 0 ? (
        <p className="m-0 text-muted">{data.partial ? 'No open issue was read.' : 'No open issue.'}</p>
      ) : (
        <table className={TABLE}>
          <thead>
            <tr>
              <th className={TH}>Issue</th>
              <th className={TH}>Title</th>
              <th className={TH}>Labels</th>
              <th className={TH}>Assignees</th>
              <th className={TH}>Updated</th>
            </tr>
          </thead>
          <tbody>
            {issues.map((issue) => (
              <tr key={issue.number}>
                <td className={`${TD} whitespace-nowrap`}>
                  <LinkButton
                    title={`Open #${issue.number} in the browser`}
                    aria-label={`Open issue ${issue.number}: ${issue.title}`}
                    onClick={() => fireAndForget(api.openIssue(issue.webUrl))}
                  >
                    #{issue.number}
                  </LinkButton>
                </td>
                <td className={`${TD} text-fg`}>{issue.title}</td>
                <td className={`${TD} text-muted`}>{issue.labels.length > 0 ? issue.labels.join(', ') : NONE}</td>
                <td className={`${TD} text-muted`}>
                  {issue.assignees.length > 0 ? issue.assignees.join(', ') : NONE}
                </td>
                <td
                  className={`${TD} whitespace-nowrap text-muted`}
                  title={issue.updatedAt === null ? undefined : formatDateTime(issue.updatedAt)}
                >
                  {issue.updatedAt === null ? NONE : formatAgo(issue.updatedAt, now)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  )
}
