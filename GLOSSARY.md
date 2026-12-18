# Agent Cockpit

A read-only view of where agentic development work is in flight across the developer's local git repositories: which sessions are open, which worktrees exist, and which branches hold work that has not been merged.

## Language

### Projects

**Project**:
A local git repository inside the watched perimeter, together with all of its worktrees.
_Avoid_: workspace, codebase

**Active project**:
A project that has at least one open session, one extra worktree, or one unmerged branch.
_Avoid_: busy project, dirty project

### Sessions

**Open session**:
A Claude Code session that has not been archived.
_Avoid_: live session, active session

**Session state**:
What an open session is doing now: running, waiting for the developer, or idle.
_Avoid_: session status

### Worktrees and branches

**Extra worktree**:
A worktree of a project other than its main checkout.
_Avoid_: active worktree, secondary worktree

**Unmerged branch**:
A local branch, or a worktree on a detached HEAD, whose work is neither in a long-lived branch nor in a merged merge request.
_Avoid_: detached branch, orphan branch, stale branch

**Long-lived branch**:
A remote branch that other branches merge into and that is never itself merged away, such as the default branch.
_Avoid_: main branch, trunk

### Reading

**Local read**:
Reading the state of one project from its repository on disk, without the network.

**Network refresh**:
Fetching one project's remote and reading its merge requests, done only when the developer asks.

### Classes

**Class**:
The verdict on whether a worktree, branch or stash can be cleaned up: Pending, Safe to clean, Needs a look or Keep. The cockpit and the `tidy-up` skill give the same class to the same item when they see the same local state and the same merge request data.
_Avoid_: status, category

**Pending**:
Not to be cleaned yet: it holds work that exists nowhere else, or has an open merge request.

**Safe to clean**:
Clean, and its commits are in a long-lived branch or in a merged merge request.

**Needs a look**:
Probably finished, but something does not add up.

**Keep**:
Nothing to clean and nothing to check: a long-lived branch, a branch in sync with its remote, a branch just created, or a worktree that is locked or that the Claude app manages. A worktree the Claude app manages is Keep even when it has uncommitted changes.
_Avoid_: ignored, unclassified
