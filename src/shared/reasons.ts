import type { ClassVerdict, ItemClass } from './model'

/** Display names of the classes, as in GLOSSARY.md. */
export const CLASS_LABEL: Record<ItemClass, string> = {
  pending: 'Pending',
  safe: 'Safe to clean',
  review: 'Needs a look',
  keep: 'Keep'
}

/**
 * Every `verdict.reason` the classifier produces. Lives here, next to the sentence
 * templates, because the renderer imports this file and must not import from `main`.
 * The classifier re-exports it from `src/main/scan/classify`.
 *
 * Wrapper codes (`checked-out-in-main`, `worktree-stays`, `recently-used`) decorate another
 * verdict: `data.wrapped` holds the code they decorate. `clean-branch` and `clean-idle-branch`
 * copy a branch verdict: `data.branchReason` holds the branch's code.
 */
export const REASON_CODES = [
  // branches
  'unpushed-on-long-lived',
  'long-lived',
  'mr-open',
  'mr-merged-tip-in-long-lived',
  'merged-into-long-lived',
  'new-branch',
  'no-own-commits',
  'mr-merged',
  'mr-merged-with-later-commits',
  'mr-merged-tip-differs',
  'kept-as-reference',
  'upstream-gone',
  'never-pushed',
  'no-upstream-on-remote',
  'unpushed',
  'stale',
  'pushed-no-mr',
  'in-sync',
  // branch adjustments
  'main-checkout-no-commits',
  'checked-out-in-main',
  'worktree-stays',
  // worktrees
  'worktree-missing',
  'claude-app-managed',
  'locked',
  'status-failed',
  'uncommitted-work',
  'clean-branch',
  'clean-idle-branch',
  'detached-on-remote',
  'detached-local-commits',
  'recently-used',
  // stashes
  'stash'
] as const

export type ReasonCode = (typeof REASON_CODES)[number]

type Data = Record<string, string | number>

function num(data: Data, key: string): number {
  const value = data[key]
  return typeof value === 'number' ? value : 0
}

function str(data: Data, key: string): string {
  const value = data[key]
  return value === undefined ? '' : String(value)
}

function has(data: Data, key: string): boolean {
  return data[key] !== undefined
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

/** "MR !7 closed without merging; " when the branch has a closed MR, else nothing. */
function closedNote(data: Data): string {
  return has(data, 'closedIid') ? `MR !${num(data, 'closedIid')} closed without merging; ` : ''
}

function isReasonCode(code: string): code is ReasonCode {
  return (REASON_CODES as readonly string[]).includes(code)
}

const TEMPLATES: Record<ReasonCode, (data: Data) => string> = {
  'unpushed-on-long-lived': (d) => `${plural(num(d, 'commits'), 'commit')} not pushed on a long-lived branch`,
  'long-lived': () => 'long-lived branch',
  'mr-open': (d) =>
    `MR !${num(d, 'iid')} is open` +
    (num(d, 'commits') > 0 ? `, ${plural(num(d, 'commits'), 'commit')} not pushed` : ''),
  'mr-merged-tip-in-long-lived': (d) => `MR !${num(d, 'iid')} merged; tip is in ${str(d, 'target')}`,
  'merged-into-long-lived': (d) => `merged into ${str(d, 'target')}`,
  'new-branch': () => 'new branch without commits yet',
  'no-own-commits': (d) => `no commits of its own (tip is already in ${str(d, 'target')})`,
  'mr-merged': (d) =>
    `MR !${num(d, 'iid')} merged into ${str(d, 'target')}` + (has(d, 'date') ? ` on ${str(d, 'date')}` : ''),
  'mr-merged-with-later-commits': (d) =>
    `MR !${num(d, 'iid')} merged, but the local branch has ${plural(num(d, 'commits'), 'commit')} made after it`,
  'mr-merged-tip-differs': (d) =>
    `MR !${num(d, 'iid')} merged, but the local tip differs from what was merged`,
  'kept-as-reference': () => 'kept as reference',
  'upstream-gone': (d) =>
    `${closedNote(d)}remote branch deleted; ${has(d, 'noMr') ? 'no MR found; ' : ''}` +
    `${plural(num(d, 'commits'), 'commit')} only local`,
  'never-pushed': (d) => `${closedNote(d)}never pushed: ${plural(num(d, 'commits'), 'commit')} only local`,
  'no-upstream-on-remote': (d) => `${closedNote(d)}no upstream, but all its commits are on a remote branch`,
  unpushed: (d) => `${closedNote(d)}${plural(num(d, 'commits'), 'commit')} not pushed`,
  stale: (d) =>
    `${closedNote(d)}pushed, ${has(d, 'noMr') ? 'no MR, ' : ''}untouched for ${plural(num(d, 'days'), 'day')}`,
  'pushed-no-mr': () => 'pushed, no MR opened yet',
  'in-sync': (d) => `${closedNote(d)}pushed and in sync`,
  'main-checkout-no-commits': () => 'current branch of the main checkout, no commits yet',
  'checked-out-in-main': (d) =>
    `${describeCode(str(d, 'wrapped'), d)}; still checked out in the main checkout, switch branch to delete it`,
  'worktree-stays': (d) => `${describeCode(str(d, 'wrapped'), d)}; checked out in a worktree that stays`,
  'worktree-missing': () => 'folder no longer exists; only the git record is left',
  'claude-app-managed': (d) =>
    ({ session: 'used by an open session of the Claude app', name: 'managed by the Claude app, going by its folder name' })[
      str(d, 'by')
    ] ?? 'managed by the Claude app',
  locked: (d) => (has(d, 'lockReason') ? `locked: ${str(d, 'lockReason')}` : 'locked'),
  'status-failed': () => 'git status failed here; inspect by hand',
  'uncommitted-work': (d) => {
    const parts: string[] = []
    if (num(d, 'modified') > 0) parts.push(`${num(d, 'modified')} modified`)
    if (num(d, 'untracked') > 0) parts.push(`${num(d, 'untracked')} untracked`)
    if (has(d, 'ops')) parts.push(`${str(d, 'ops')} in progress`)
    return `uncommitted work: ${parts.join(', ')}`
  },
  'clean-branch': (d) => `clean; branch: ${describeCode(str(d, 'branchReason'), d)}`,
  'clean-idle-branch': (d) =>
    `clean, idle for ${plural(num(d, 'idleDays'), 'day')}; branch: ${describeCode(str(d, 'branchReason'), d)}`,
  'detached-on-remote': () => 'clean, detached at a commit that is on the remote',
  'detached-local-commits': (d) => `detached HEAD with ${plural(num(d, 'commits'), 'commit')} only local`,
  'recently-used': (d) =>
    `${describeCode(str(d, 'wrapped'), d)}; used in the last ${plural(num(d, 'recentDays'), 'day')}, left alone`,
  stash: () => 'stash, worth a look before it is dropped'
}

function describeCode(code: string, data: Data): string {
  return isReasonCode(code) ? TEMPLATES[code](data) : code
}

/**
 * English sentence for a verdict, filled from `verdict.data`. A code with no template (for
 * instance one saved by a newer version) shows as the bare code. No final period.
 */
export function describeReason(verdict: ClassVerdict): string {
  const text = describeCode(verdict.reason, verdict.data ?? {})
  return text.charAt(0).toUpperCase() + text.slice(1)
}
