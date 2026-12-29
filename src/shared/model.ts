// The cockpit's domain model, shared by the main process, the preload script and the renderer.
// Vocabulary follows GLOSSARY.md. Every timestamp is epoch milliseconds.
// This file is the contract between slices: change it only by agreement with its owner.

import type { AutoFetchMinutes } from './settings'

export type Millis = number

// ---------------------------------------------------------------------------
// Classes
// ---------------------------------------------------------------------------

/** `review` is the class the glossary calls "Needs a look"; `safe` is "Safe to clean". */
export type ItemClass = 'pending' | 'safe' | 'review' | 'keep'

/** The class of an item with the rule that decided it. `reason` is a stable kebab-case code. */
export interface ClassVerdict {
  class: ItemClass
  reason: string
  /** Values the reason refers to, e.g. `{ commits: 3 }` or `{ iid: 42, days: 71 }`. */
  data?: Record<string, string | number>
}

// ---------------------------------------------------------------------------
// Merge requests (read by the network refresh, saved, reused by every local read)
// ---------------------------------------------------------------------------

export type MergeRequestState = 'opened' | 'merged' | 'closed' | 'locked'

/** A merge request of GitLab or a pull request of GitHub. */
export interface MergeRequest {
  iid: number
  state: MergeRequestState
  title: string
  sourceBranch: string
  targetBranch: string
  /** Head commit of the source branch as the forge last saw it. */
  sha: string | null
  /**
   * The commit the merge put on the target branch: a long-lived branch that contains it holds the
   * work. GitLab: the squash commit, null when the merge request was not squashed. GitHub: the merge
   * commit, the squash commit or the last rebased commit of a merged pull request, null for one that
   * is not merged. Missing in data saved before the field existed: read it as null.
   */
  squashCommitSha: string | null
  draft: boolean
  hasConflicts: boolean
  mergeStatus: string | null
  mergedAt: Millis | null
  updatedAt: Millis | null
  webUrl: string
}

/** What one network refresh saved for one project. */
export interface MergeRequestData {
  readAt: Millis
  /** True when some pages could not be read. */
  partial: boolean
  mergeRequests: MergeRequest[]
}

// ---------------------------------------------------------------------------
// Issues (read by the network refresh, kept with the project; they change no class)
// ---------------------------------------------------------------------------

/** An open issue of the project's GitHub repository. */
export interface Issue {
  number: number
  title: string
  labels: string[]
  /** Logins of the assignees. */
  assignees: string[]
  /** Login of who opened it. */
  author: string | null
  createdAt: Millis | null
  updatedAt: Millis | null
  webUrl: string
}

/** The open issues one network refresh read for one project, newest update first. */
export interface IssueData {
  readAt: Millis
  /** True when some pages could not be read, or there are more pages than the refresh reads. */
  partial: boolean
  issues: Issue[]
}

// ---------------------------------------------------------------------------
// Local facts: what the local read returns, before classification
// ---------------------------------------------------------------------------

export type GitOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect'

export interface TreeState {
  /** False when `git status` failed; the counts are then 0. */
  statusOk: boolean
  /** Changed tracked files: staged, unstaged, deleted, conflicted. */
  modified: number
  untracked: number
  ops: GitOperation[]
  /** Newest mtime of the git dir's `index`, `HEAD` and `logs/HEAD`; 0 when unreadable. */
  activityAt: Millis
}

export type WorktreeOrigin = 'claude-app' | 'claude' | 'cursor' | 'tmp' | 'other'

/** A merge request whose source branch has the branch's name, with facts relative to the local tip. */
export interface BranchMergeRequest extends MergeRequest {
  /** Merged MRs only: the MR's `sha` equals the tip or has the tip as an ancestor. Null when unknown. */
  tipCovered: boolean | null
  /** Merged MRs only: commits on the tip that are not in the MR's `sha`. Null when unknown. */
  commitsAfter: number | null
  /**
   * Merged MRs that cover the tip and have a `squashCommitSha` only: the long-lived remote branches
   * that contain that commit, in the order of `ProjectFacts.longLivedBranches`. Null otherwise, and
   * when the commit is not in this repository.
   */
  squashIn: string[] | null
}

export interface BranchFacts {
  name: string
  sha: string
  /** Short upstream name, e.g. `origin/feat-x`. */
  upstream: string | null
  /** The upstream was deleted on the remote. */
  upstreamGone: boolean
  /** Commits ahead of the upstream; 0 without an upstream. */
  ahead: number
  /** Committer date of the tip. */
  tipDate: Millis
  /** Path of the worktree (or main checkout) that has it checked out. */
  worktreePath: string | null
  checkedOutInMain: boolean
  /** The name is a long-lived branch name (the project default, or one the settings list by name or prefix). */
  isLongLived: boolean
  /** First long-lived remote branch that contains the tip, e.g. `origin/main`. */
  mergedInto: string | null
  /**
   * Every long-lived remote branch that contains the tip, in the order of
   * `ProjectFacts.longLivedBranches`; `mergedInto` is its first element.
   */
  longLivedIn: string[]
  /** Commits reachable from the tip and from no remote-tracking ref. */
  localOnlyCommits: number | null
  /** Time of the newest reflog entry of the branch. */
  lastReflogAt: Millis | null
  /** Every saved merge request whose source branch is this branch. Empty without merge request data. */
  mergeRequests: BranchMergeRequest[]
}

export interface WorktreeFacts {
  path: string
  /** HEAD commit; null when the worktree is missing. */
  sha: string | null
  branch: string | null
  detached: boolean
  locked: boolean
  /** The reason given to `git worktree lock`; null without one, or when it is not locked. */
  lockReason: string | null
  /** Git still records it but the folder is gone or prunable. */
  missing: boolean
  origin: WorktreeOrigin
  /**
   * Why the Claude app is taken to manage it, or null. `session`: the app's own list says that an
   * open session uses it. `name`: that list could not be read, and the folder name looks like one of
   * the app's.
   */
  appManaged: 'session' | 'name' | null
  /** Null when missing. */
  tree: TreeState | null
  /** Detached HEAD only: commits reachable from HEAD and from no remote-tracking ref. */
  localOnlyCommits: number | null
}

export interface StashFacts {
  /** `stash@{n}`; changes when stashes are added or dropped. Identity is `sha`. */
  ref: string
  sha: string
  date: Millis
  /** Branch named in "WIP on X:" / "On X:". */
  branch: string | null
  message: string
  branchExists: boolean | null
}

export interface MainCheckout {
  path: string
  branch: string | null
  sha: string | null
  tree: TreeState
}

export interface ProjectNote {
  /** Stable kebab-case code, e.g. `fetch-failed`, `merge-requests-unavailable`, `read-failed`. */
  code: string
  detail?: string
}

/** Result of the local read of one project. */
export interface ProjectFacts {
  /** Absolute path of the main repository; the project's identity. */
  path: string
  name: string
  origin: string | null
  /** Short name of the default branch, e.g. `main`. */
  defaultBranch: string | null
  /** Long-lived remote branches that exist, e.g. `['origin/main', 'origin/develop']`. */
  longLivedBranches: string[]
  mainCheckout: MainCheckout
  worktrees: WorktreeFacts[]
  branches: BranchFacts[]
  stashes: StashFacts[]
  /** The saved merge request data this read used; null when there is none. */
  mergeRequestData: { readAt: Millis; partial: boolean } | null
  notes: ProjectNote[]
  readAt: Millis
}

// ---------------------------------------------------------------------------
// Classified project: facts plus verdicts
// ---------------------------------------------------------------------------

/** Glossary "In a long-lived branch": whether the work of a branch is in one long-lived remote branch. */
export interface LongLivedMerge {
  /** The long-lived remote branch, e.g. `origin/dev`. */
  longLived: string
  /**
   * `tip`: the long-lived branch contains the tip. `merge-request`: it does not, but a merged
   * merge request that covers the tip put the work there (it contains the commit the merge put on
   * the target branch, or it is the target). `no`: neither.
   */
  state: 'tip' | 'merge-request' | 'no'
  /** `merge-request` only: the merge request, the newest when there are several. */
  iid?: number
}

/** What the cockpit saved about a branch the developer kept as reference (glossary "Kept as reference"). */
export interface BranchReference {
  /** Why the branch is worth keeping; empty without a note. */
  note: string
  /**
   * True while the mark holds: the tip is the one it was given on, and the branch can be kept (see
   * `canKeepAsReference`). When false the branch is classed as if it had no mark, and the note is
   * only offered again when the branch is kept again.
   */
  held: boolean
}

export interface Branch extends BranchFacts {
  verdict: ClassVerdict
  /** Glossary "Unmerged branch": not long-lived, tip in no long-lived branch, not covered by a merged MR. */
  unmerged: boolean
  /** Null when the branch was never kept as reference, or was and the developer stopped keeping it. */
  reference: BranchReference | null
  /** The merge request shown for the branch: opened, else newest merged, else closed. */
  mergeRequest: MergeRequest | null
  /** One entry per long-lived remote branch of the project, in the order of `longLivedBranches`. */
  longLivedMerges: LongLivedMerge[]
}

export interface Worktree extends WorktreeFacts {
  verdict: ClassVerdict
  /** Detached HEAD with local-only commits; branch worktrees take it from their branch. */
  unmerged: boolean
}

export interface Stash extends StashFacts {
  verdict: ClassVerdict
}

export interface ClassifiedProject extends Omit<ProjectFacts, 'worktrees' | 'branches' | 'stashes'> {
  worktrees: Worktree[]
  branches: Branch[]
  stashes: Stash[]
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

/** Glossary "Session state". */
export type SessionState = 'running' | 'waiting' | 'idle'

export type SessionStateDetail = 'busy' | 'blocked' | 'review-ready' | 'awaiting-input' | null

export interface SessionMergeRequest {
  url: string
  number: number | null
}

/**
 * Glossary "Subagent", as the session reader returns it: one that is running now. Only its meta file
 * and the times of its transcript are read, never the transcript. Never log `description`.
 */
export interface Subagent {
  /** The id Claude Code gave it; unique within its session. */
  id: string
  /** The agent type it was started as, e.g. `Explore` or `implementer`; null when the meta file has none. */
  type: string | null
  /** The few words its starter described the task with; null when the meta file has none. */
  description: string | null
  /** Id of the subagent that started it; null when the session itself did. */
  parentId: string | null
  /** 1 when the session started it, 2 when a subagent of the session did, and so on. */
  depth: number
  /** True when its starter went on working without waiting for it. */
  background: boolean
  /** The worktree it was started in; null when it works in the checkout of its session. */
  worktreePath: string | null
  /** Branch of that worktree, when the meta file names it. */
  worktreeBranch: string | null
  /** Creation time of its transcript. */
  startedAt: Millis
  /** Last write to its transcript. */
  lastActivityAt: Millis
}

/** Where a session last was, as the last entry of its transcript that says so records it. */
export interface SessionPlace {
  /** The folder its shell was in. */
  cwd: string
  /**
   * The branch Claude Code recorded: that of the folder the session works in, which is not the one
   * of `cwd` when the shell only moved to another worktree. Null for a detached HEAD.
   */
  branch: string | null
}

/** An open session as the session reader returns it. Never log `title`. */
export interface OpenSession {
  /**
   * Desktop id (`local_<uuid>`), `session_<id>` for a cloud session, or `cli_<uuid>` for a session
   * with no desktop record.
   */
  id: string
  cliSessionId: string | null
  /** `cloud` is the glossary's "Cloud session". */
  source: 'desktop' | 'cli' | 'cloud'
  title: string
  /** The folder it works in; null for a cloud session, which works in no folder of this computer. */
  cwd: string | null
  /** Worktree the session entered, when the store says so. */
  worktreePath: string | null
  /** Cloud sessions only: the repository it works on, e.g. `github.com/owner/name`. */
  repository: string | null
  /** Branch of `worktreePath`, when the store says so; for a cloud session, the one it works on. */
  branch: string | null
  /** Null when the session has no transcript, or one that does not say. */
  lastPlace: SessionPlace | null
  state: SessionState
  stateDetail: SessionStateDetail
  /** A process is running for the session; for a cloud session, its machine is connected. */
  live: boolean
  lastActivityAt: Millis
  mergeRequests: SessionMergeRequest[]
  /**
   * The subagents running in the session's process, each after the one that started it, else oldest
   * first. Empty without a running process.
   */
  subagents: Subagent[]
}

/** How the last read of the list of cloud sessions went. */
export interface CloudRead {
  /**
   * `absent`: the Claude app holds no list, so whether there are cloud sessions is not known.
   * `unreadable`: it holds one the cockpit cannot read; the sessions are those of the last good read.
   */
  state: 'read' | 'absent' | 'unreadable'
  /** When the Claude app got the list from claude.ai; null when no list was read. */
  readAt: Millis | null
  /** True when the app holds only the first part of a longer list. */
  partial: boolean
}

export interface SessionsRead {
  sessions: OpenSession[]
  readAt: Millis
  /** False when the desktop app's store was not found. */
  storeFound: boolean
  /** Stable codes for format problems, e.g. `unknown-record-shape`. Never conversation text. */
  warnings: string[]
  cloud: CloudRead
}

/** Glossary "Last branch": the branch and the folder of its project a session last worked in. */
export interface SessionWork {
  /** Null when it is not known, or the folder had no branch checked out. */
  branch: string | null
  /** The main checkout, or a worktree, also one that was removed. */
  path: string
  /** The folder is a worktree that no longer exists. */
  missing: boolean
  /** The branch checked out in the folder now; null when there is none, or the folder is missing. */
  branchNow: string | null
}

/** Glossary "Snoozed session": when the developer put a session off, and until when. */
export interface Snooze {
  at: Millis
  /** Null when only the developer, or activity of the session, ends it. */
  until: Millis | null
}

/** A session joined to its project: by its working directory, or by its repository for a cloud session. */
export interface SessionView extends OpenSession {
  projectId: string | null
  /** Path of the worktree or main checkout that contains `cwd`; null for a cloud session. */
  checkoutPath: string | null
  /** Null when the session is in no project, and for a cloud session. */
  work: SessionWork | null
  /** Set only while the snooze holds; null for a session that was never snoozed or is back. */
  snooze: Snooze | null
}

// ---------------------------------------------------------------------------
// Digests
// ---------------------------------------------------------------------------

/**
 * Glossary "Digest", as the digest reader returns it: the front matter of one Markdown file of the
 * knowledge folder. The body of the file is never read into the model.
 */
export interface DigestFacts {
  /** Absolute path of the Markdown file; the digest's identity. */
  path: string
  /** `title` of the front matter; the file name without `.md` when absent. */
  title: string
  /** `summary` of the front matter: one sentence. */
  summary: string | null
  /** `project` of the front matter: absolute path of the project's main repository. */
  projectPath: string | null
  /** `branch` of the front matter: the branch the digest is about. */
  branch: string | null
  /** `commit` of the front matter, 7 to 40 lowercase hex digits: the commit the digest was written against. */
  commit: string | null
  /** `sessions` of the front matter: desktop session ids (`local_<uuid>`) the digest was distilled from. */
  sessionIds: string[]
  /** `artifact` of the front matter, kept only when it is an `https://claude.ai/` URL. */
  artifactUrl: string | null
  /** `updated` of the front matter (`YYYY-MM-DD`, local midnight); the file's mtime when absent or invalid. */
  updatedAt: Millis
}

export interface DigestsRead {
  /** Newest `updatedAt` first. */
  digests: DigestFacts[]
  readAt: Millis
  /** False when the knowledge folder does not exist. */
  folderFound: boolean
  /** Stable codes for format problems, e.g. `no-front-matter`, `unreadable-file`. Never file text. */
  warnings: string[]
}

/** How far the project has moved since the commit a digest was written against. */
export interface DigestAge {
  /**
   * The ref the commits were counted on: the digest's `branch` when the project has that local
   * branch, else the project's default long-lived remote branch (e.g. `origin/main`), else its
   * first long-lived remote branch, else `HEAD`.
   */
  ref: string
  /** Commits reachable from `ref` and not from the digest's `commit`. 0 means nothing changed since. */
  commitsSince: number
}

/** A digest joined to the project of the snapshot it is about. */
export interface Digest extends DigestFacts {
  /**
   * Id of the project one of whose checkouts contains `projectPath` (the longest checkout path
   * wins, as for sessions), so the path of a worktree gives its project; null when there is none.
   */
  projectId: string | null
  /** Null without a project, without a `commit`, or when the commit is not in the repository. */
  age: DigestAge | null
}

// ---------------------------------------------------------------------------
// Snapshot: what the renderer shows
// ---------------------------------------------------------------------------

export interface Project extends ClassifiedProject {
  /** Same as `path`. */
  id: string
  /** Glossary "Active project". */
  active: boolean
  /** Ids of the open sessions of the project, cloud sessions included. */
  sessionIds: string[]
  /** The open issues the last network refresh read; null when none read them, or the project has none to show. */
  issues: IssueData | null
  local: { state: 'idle' | 'reading' | 'failed'; error: string | null }
  network: {
    state: 'idle' | 'refreshing'
    /** Last successful `git fetch --prune` asked through the cockpit. */
    fetchedAt: Millis | null
    fetchError: string | null
    mergeRequestsError: string | null
    issuesError: string | null
  }
}

/** One folder of the perimeter: every git repository inside it is a project. */
export interface PerimeterFolder {
  /** Absolute path. */
  path: string
  /** Whether the folder existed at the last read of the perimeter; null before the first read that had it. */
  found: boolean | null
  /** Projects of the snapshot whose path is inside the folder. */
  projectCount: number
}

export interface Snapshot {
  projects: Project[]
  sessions: SessionView[]
  generatedAt: Millis
  /** A local read of the whole perimeter is running. */
  reading: boolean
  /** True when the snapshot comes from the copy saved at the previous run. */
  fromDisk: boolean
  perimeter: {
    /** The scanned folders, in the order of the settings. Empty when there is nothing to scan. */
    folders: PerimeterFolder[]
    /** Levels below each folder that are read. */
    maxDepth: number
    /** False when the settings file names no folders and the default ones are used. */
    fromSettings: boolean
  }
  autoFetch: {
    /** Minutes between two automatic fetches; 0 when they are off. */
    minutes: AutoFetchMinutes
    /** When the next one is due; in the past while it waits to start. Null when none will run. */
    nextAt: Millis | null
  }
  tools: { git: string | null; glab: string | null; gh: string | null }
  sessionsRead: { readAt: Millis | null; storeFound: boolean; warnings: string[]; cloud: CloudRead }
  /** Every digest of the knowledge folder, newest `updatedAt` first. Not saved between runs. */
  digests: Digest[]
  digestsRead: {
    /** Null before the first read. */
    readAt: Millis | null
    /** Absolute path of the knowledge folder. */
    root: string
    folderFound: boolean
    warnings: string[]
  }
}

// ---------------------------------------------------------------------------
// Lane graph of one project
// ---------------------------------------------------------------------------

export interface GraphCommit {
  hash: string
  /** Parent hashes; a parent may be outside the set when it is a boundary's ancestor. */
  parents: string[]
  /** Ref names decorating the commit, e.g. `feat-x`, `origin/main`, `HEAD`. */
  refs: string[]
  authorName: string
  authorDate: Millis
  committerDate: Millis
  subject: string
  /** A fork point on a long-lived branch, drawn but not part of the unmerged work. */
  boundary: boolean
  /**
   * Boundary commits only: the long-lived remote branches that contain the commit,
   * in the order of `ProjectGraph.longLived`. Absent on other commits.
   */
  longLivedIn?: string[]
}

export interface GraphTip {
  /** Branch name, or the worktree path for a detached HEAD. */
  label: string
  kind: 'branch' | 'detached-worktree'
  sha: string
  class: ItemClass
}

export interface ProjectGraph {
  projectId: string
  /** Topological order, children before parents, boundary commits included. */
  commits: GraphCommit[]
  tips: GraphTip[]
  /** Long-lived remote branches the set is bounded by, with their tips. */
  longLived: { name: string; sha: string }[]
  /** True when the commit list was cut at the limit. */
  truncated: boolean
  readAt: Millis
}
