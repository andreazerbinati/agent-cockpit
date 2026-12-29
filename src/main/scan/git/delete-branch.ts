import type { Git, GitReader } from './runner'

/** Git's own words for a failure: the first line, without the `error: ` or `fatal: ` before it. */
export function gitReason(stderr: string): string {
  const line = stderr.split('\n').find((part) => part.trim() !== '') ?? ''
  return line.trim().replace(/^(error|fatal): /, '')
}

/**
 * Deletes the local branch `name` when it is on `tip`, merged or not. Null when it was deleted,
 * otherwise why it was not: it is gone, it has moved, or what git answered, as for a branch that is
 * checked out.
 */
export async function deleteBranchAt(
  git: Pick<Git, 'read' | 'deleteBranch'>,
  projectPath: string,
  name: string,
  tip: string
): Promise<string | null> {
  const ref = `refs/heads/${name}`
  // The pattern also matches what is under `<name>/`, so the ref is compared too.
  const refs = await git.read(projectPath, ['for-each-ref', '--format=%(objectname) %(refname)', ref])
  if (refs.code !== 0) return gitReason(refs.stderr) || 'git could not read the branch'
  const found = refs.stdout.split('\n').find((line) => line.endsWith(` ${ref}`))
  if (found === undefined) return 'the branch no longer exists'
  if (found !== `${tip} ${ref}`) return 'the branch has moved since: look at it again before deleting it'
  const deleted = await git.deleteBranch(projectPath, name)
  return deleted.code === 0 ? null : gitReason(deleted.stderr) || `git branch exited with ${deleted.code}`
}

/**
 * The commits only the branches of `deleted` have, counted from the tip of one of them: those that no
 * other branch, remote-tracking branch, tag, stash or `HEAD` of a worktree reaches. Null when git fails.
 */
export async function countLostCommits(
  git: GitReader,
  projectPath: string,
  tip: string,
  deleted: readonly string[]
): Promise<number | null> {
  const excluded = deleted.map((name) => `--exclude=refs/heads/${name}`)
  const result = await git.read(projectPath, ['rev-list', '--count', tip, '--not', ...excluded, '--all'])
  const count = result.stdout.trim()
  return result.code === 0 && /^\d+$/.test(count) ? Number(count) : null
}
