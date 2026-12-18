import type { GraphCommit, ItemClass, ProjectGraph } from '@shared/model'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "5m ago", "3h ago", "2d ago"; the largest unit that fits. */
export function relativeDate(date: number, now: number): string {
  const diff = now - date
  if (diff < MINUTE) return 'just now'
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m ago`
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`
  if (diff < 14 * DAY) return `${Math.floor(diff / DAY)}d ago`
  if (diff < 60 * DAY) return `${Math.floor(diff / (7 * DAY))}w ago`
  if (diff < 365 * DAY) return `${Math.floor(diff / (30 * DAY))}mo ago`
  return `${Math.floor(diff / (365 * DAY))}y ago`
}

export function shortHash(hash: string): string {
  return hash.slice(0, 7)
}

/** Last path segment: the folder name of a worktree. */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter((part) => part !== '')
  return parts[parts.length - 1] ?? path
}

export type ChipKind = 'tip' | 'worktree' | 'long-lived' | 'ref'

export interface Chip {
  key: string
  text: string
  kind: ChipKind
  /** Tips only. */
  itemClass?: ItemClass
  /** Worktree tips only: the full path. */
  path?: string
}

/** `HEAD -> feat-x` is shown as `feat-x`; the checked-out branch is what matters. */
function refName(ref: string): string {
  return ref.startsWith('HEAD -> ') ? ref.slice('HEAD -> '.length) : ref
}

/** The chips of one row: tips first, then long-lived refs, then every other ref. */
export function chipsOf(
  commit: GraphCommit,
  tipsByHash: ReadonlyMap<string, ProjectGraph['tips']>,
  longLived: ReadonlySet<string>
): Chip[] {
  const chips: Chip[] = []
  const taken = new Set<string>()
  for (const tip of tipsByHash.get(commit.hash) ?? []) {
    if (tip.kind === 'detached-worktree') {
      chips.push({
        key: `wt:${tip.label}`,
        text: folderName(tip.label),
        kind: 'worktree',
        itemClass: tip.class,
        path: tip.label
      })
    } else {
      taken.add(tip.label)
      chips.push({ key: `tip:${tip.label}`, text: tip.label, kind: 'tip', itemClass: tip.class })
    }
  }
  const rest: Chip[] = []
  for (const raw of commit.refs) {
    const name = refName(raw)
    if (taken.has(name)) continue
    taken.add(name)
    if (longLived.has(name)) rest.unshift({ key: `ll:${name}`, text: name, kind: 'long-lived' })
    else rest.push({ key: `ref:${name}`, text: name, kind: 'ref' })
  }
  // Long-lived refs were put in front of the plain ones by `unshift`; keep tips ahead of both.
  return [...chips, ...rest]
}
