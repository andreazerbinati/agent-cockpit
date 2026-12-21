import type { Digest, SessionView } from '@shared/model'
import { useCockpit, fireAndForget } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import { formatAgo, formatDateTime, plural, shortSha } from '../../lib/format'
import { Button, IconButton, LinkButton } from '../../components/Button'
import { Section } from '../../components/Section'
import { CodeIcon, ExternalIcon, FolderIcon } from '../../components/icons'
import { TABLE, TD, TH } from '../../components/table'

/** The controls of one digest: its artifact in the browser, its Markdown file in the editor or the Finder. */
export function DigestActions({ digest, compact = false }: { digest: Digest; compact?: boolean }) {
  const api = useCockpit()
  return (
    <span className="inline-flex items-center gap-1">
      {digest.artifactUrl !== null && (
        <Button
          icon={<ExternalIcon />}
          className={compact ? 'h-6 px-2 text-xs' : undefined}
          aria-label={`Open the artifact of ${digest.title}`}
          title="Open the artifact of this digest in the browser"
          onClick={() => fireAndForget(api.openDigestArtifact(digest.path))}
        >
          Artifact
        </Button>
      )}
      <span className="inline-flex items-center">
        <IconButton
          label={`Open the digest ${digest.title} in the editor`}
          onClick={() => fireAndForget(api.openDigest(digest.path, 'editor'))}
        >
          <CodeIcon />
        </IconButton>
        <IconButton
          label={`Show the digest ${digest.title} in the Finder`}
          onClick={() => fireAndForget(api.openDigest(digest.path, 'finder'))}
        >
          <FolderIcon />
        </IconButton>
      </span>
    </span>
  )
}

function AgeCell({ digest }: { digest: Digest }) {
  const { age, commit } = digest
  if (age === null) {
    return (
      <span
        className="text-faint"
        title={commit === null ? 'No commit recorded in the digest' : 'The commit of the digest was not found in the project'}
      >
        –
      </span>
    )
  }
  const title = `Written against ${shortSha(commit)}, counted on ${age.ref}`
  if (age.commitsSince === 0) {
    return (
      <span className="text-fg" title={title}>
        Up to date
      </span>
    )
  }
  return (
    <div title={title}>
      <div className="text-fg">{plural(age.commitsSince, 'commit')} since</div>
      <div className="font-mono text-xs text-muted">on {age.ref}</div>
    </div>
  )
}

function SessionsCell({ digest, sessions }: { digest: Digest; sessions: readonly SessionView[] }) {
  const api = useCockpit()
  if (digest.sessionIds.length === 0) return <span className="text-faint">–</span>
  const open = digest.sessionIds.flatMap((id) => sessions.find((s) => s.id === id) ?? [])
  return (
    <div>
      <div className="text-muted">{plural(digest.sessionIds.length, 'session')}</div>
      {open.map((s) => (
        <div key={s.id}>
          <LinkButton
            className="max-w-[260px]"
            aria-label={`Open in Claude: ${s.title}`}
            title="Open this session in the Claude desktop app"
            onClick={() => fireAndForget(api.openSession(s.id))}
          >
            <span className="truncate">{s.title}</span>
          </LinkButton>
        </div>
      ))}
    </div>
  )
}

/** The digests about one project, with how far the project has moved since each was written. `sessions` are all the open sessions of the snapshot. */
export function DigestsSection({ digests, sessions }: { digests: Digest[]; sessions: SessionView[] }) {
  const now = useNow()
  return (
    <Section title="Digests" count={digests.length}>
      {digests.length === 0 ? (
        <p className="m-0 text-muted">No digest about this project.</p>
      ) : (
        <table className={TABLE}>
          <thead>
            <tr>
              <th className={TH}>Digest</th>
              <th className={TH}>Branch</th>
              <th className={TH}>Updated</th>
              <th className={TH}>Age</th>
              <th className={TH}>Sessions</th>
              <th className={TH}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {digests.map((d) => (
              <tr key={d.path}>
                <td className={`${TD} max-w-[420px]`}>
                  <div className="text-fg">{d.title}</div>
                  {d.summary && <div className="text-xs text-muted">{d.summary}</div>}
                </td>
                <td className={TD}>
                  {d.branch === null ? (
                    <span className="text-faint">–</span>
                  ) : (
                    <span className="font-mono text-xs text-fg">{d.branch}</span>
                  )}
                </td>
                <td className={`${TD} whitespace-nowrap text-muted`} title={formatDateTime(d.updatedAt)}>
                  {formatAgo(d.updatedAt, now)}
                </td>
                <td className={TD}>
                  <AgeCell digest={d} />
                </td>
                <td className={TD}>
                  <SessionsCell digest={d} sessions={sessions} />
                </td>
                <td className={`${TD} whitespace-nowrap text-right`}>
                  <DigestActions digest={d} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  )
}
