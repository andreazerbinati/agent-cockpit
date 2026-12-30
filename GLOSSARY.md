# Agent Cockpit

A view of where agentic development work is in flight across the developer's local git repositories: which sessions are open, which worktrees exist, and which branches hold work that has not been merged. Local branches and extra worktrees can be deleted from it; nothing else in a repository is changed, apart from the fetch of a network refresh.

## Language

### Projects

**Project**:
A local git repository inside the perimeter, together with all of its worktrees.
_Avoid_: workspace, codebase

**Perimeter**:
The scanned folders, together with the depth and the skipped names that limit how they are read. Every git repository found inside it is a project.
_Avoid_: workspace, root, scope

**Scanned folder**:
A folder the developer chose on the settings page: the cockpit looks for git repositories inside it, down to the depth. A folder that does not exist stays in the list and is shown as not found.
_Avoid_: root folder, watched folder, source

**Active project**:
A project that has at least one open session that is not snoozed, one extra worktree, or one unmerged branch that is not kept as reference.
_Avoid_: busy project, dirty project

### Sessions

**Open session**:
A Claude Code session that has not been archived.
_Avoid_: live session, active session

**Cloud session**:
An open session that runs on a machine of Anthropic instead of this computer. It belongs to the project cloned from its repository, and works in none of its checkouts.
_Avoid_: remote session (a session of this computer can be controlled remotely), web session

**Session state**:
What an open session is doing now: running, waiting for the developer, or idle.
_Avoid_: session status

**Snoozed session**:
An open session that waits for the developer or is idle, and that the developer put off: until a time, or until they bring it back. It is not counted as waiting, does not make its project active and is listed apart from the other open sessions. The snooze ends by itself when its time comes or when the session shows newer activity, and the session is then shown as if it had never been snoozed. The snooze is the cockpit's own: the Claude app does not know about it.
_Avoid_: archived session (one that is not open any more), hidden, muted, postponed

**Last branch**:
The branch an open session last worked on, with the folder it was in: the main checkout or a worktree. A cloud session has the branch only. It is history: the folder may be on another branch now, and a session that resumes there works on that one.
_Avoid_: current branch (that is the branch a checkout is on now), session branch

**Subagent**:
A separate conversation with the model that an open session, or another subagent, starts inside the session's process to do one task and report back. It has no chat of its own in the Claude desktop app: it is shown in the chat of its session. The cockpit shows only the subagents that are running now.
_Avoid_: agent (an agent is a coding tool), child session (a session that another session started is itself an open session), task

**Nested subagent**:
A subagent that another subagent started. Its level is 2 when a subagent of the session started it, 3 one further down, and so on.
_Avoid_: stacked subagent, sub-subagent

### Digests

**Digest**:
A Markdown file in the knowledge folder that keeps what one or more sessions found out about one topic of a project: decisions and their reasons, discoveries, dead ends and open questions. Its front matter names the project, the branch, the commit it was written against, the sessions it comes from and its artifact. One digest per topic, updated when the topic is worked on again; most sessions produce none.
_Avoid_: note (a note is a remark on a project's read), insight, knowledge file, crystal

**Knowledge folder**:
The folder that holds the digests, with one subfolder per project. It is `~/dev/knowledge` unless the settings name another one. It lies outside the projects, so a digest is never committed to a project's repository.

**Artifact**:
The page published on claude.ai from a digest, for the developer to read. The digest is the source and what an agent reads; the artifact is derived from it and published again when the digest changes.
_Avoid_: report, page

**Digest age**:
The number of commits on the digest's branch, or on the project's default branch when that branch is gone, since the commit the digest was written against.
_Avoid_: staleness, freshness

### Worktrees and branches

**Extra worktree**:
A worktree of a project other than its main checkout.
_Avoid_: active worktree, secondary worktree

**Unmerged branch**:
A local branch, or a worktree on a detached HEAD, whose work is neither in a long-lived branch nor in a merged merge request.
_Avoid_: detached branch, orphan branch, stale branch

**Long-lived branch**:
A remote branch that other branches merge into and that is never itself merged away, such as the default branch. A branch is recognised by its name: it is the project's default branch, or the settings list its name, or it starts with one of the prefixes of the settings. A local branch with such a name is long-lived too.
_Avoid_: main branch, trunk

**In a long-lived branch**:
The work of a branch is in a long-lived branch when that branch contains its tip, or when a merged merge request that covers its tip put it there: the long-lived branch contains the commit the merge put on the target branch, or is the target. The work can be in several long-lived branches at once.

**Merge request**:
A request to merge a branch into another, called a pull request on GitHub; the cockpit uses one term in its model for both.

### Issues

**Issue**:
An open issue of the GitHub repository a project is cloned from. The cockpit reads the issues of a project only when the developer can push to that repository, so a clone of someone else's repository shows none. An issue changes no class and does not make a project active.
_Avoid_: ticket, task

### Reading

**Local read**:
Reading the state of one project from its repository on disk, without the network.

**Network refresh**:
Fetching one project's remote and reading its merge requests and its issues, done when the developer asks or by the automatic fetch.

**Automatic fetch**:
A network refresh of every project with a remote that the cockpit starts by itself, each time the interval chosen in the settings has passed. Off unless the developer turns it on.

### Classes

**Class**:
The verdict on whether a worktree, branch or stash can be cleaned up: Pending, Safe to clean, Needs a look or Keep.
_Avoid_: status, category

**Pending**:
Not to be cleaned yet: it holds work that exists nowhere else, has an open merge request, or has been pushed and still waits for one.

**Safe to clean**:
Nothing would be lost by cleaning it: a branch, or a clean worktree, whose commits are in a long-lived branch or in a merged merge request; a clean worktree on a detached HEAD whose commits are all on a remote; or a worktree that is not locked and whose folder is gone.

**Needs a look**:
Probably finished, but something does not add up.

**Keep**:
Nothing to clean and nothing to check: a long-lived branch, a branch in sync with its remote, a branch just created, a branch kept as reference, or a worktree that is locked or that the Claude app manages. A worktree the Claude app manages is Keep even when it has uncommitted changes. Keep does not by itself prevent a deletion: the developer can still select the item, and the confirmation sets it apart from what is Safe to clean. What would be Safe to clean is Keep too while it is still in use: a worktree used in the last few days, a branch checked out in a worktree that stays, or a branch without commits of its own checked out in the main checkout.
_Avoid_: ignored, unclassified

**Kept as reference**:
An unmerged branch the developer chose to keep for what it explored, such as a spike, with an optional note that says why. It is Keep, does not count among the unmerged branches, does not make its project active and is drawn in the lane graph only when the developer asks to see it. The mark holds for the tip it was given on: when the branch moves, gets an open merge request or is merged, its class is the one it would have without the mark. The note of a mark that no longer holds is offered again when the branch is kept again. The mark is the cockpit's own: the repository does not know about it.
_Avoid_: pinned, archived, snoozed

**App-managed worktree**:
A worktree that an open session of the Claude app uses, going by the app's own list. One that the app created and no open session uses is not managed any more. Only when that list cannot be read does the name of the folder decide.
_Avoid_: Claude worktree (its origin, which stays the same after the session is archived)

**Dirty worktree**:
A worktree with modified or untracked files. Ignored files do not make it dirty, and are deleted with it.

**Lost commits**:
The commits that deleting branches or worktrees would leave without any branch, tag, stash or worktree that holds them. A worktree alone loses commits only on a detached HEAD. A branch whose work is in a long-lived branch or in a merged merge request loses none, also after a squash merge.
_Avoid_: local-only commits, which another local branch may hold too

**Branch rules**:
The rules that give a branch its class, in this order; the first that matches wins.
1. A long-lived branch is Pending when it has commits not pushed, and Keep otherwise.
2. A branch with an open merge request is Pending.
3. A branch whose tip is in a long-lived branch is Safe to clean. One exception: without a merged merge request and without an upstream, a branch that moved in the recent days (3 by default) has just been created, and is Keep.
4. A branch whose tip a merged merge request covers is Safe to clean.
5. A branch kept as reference is Keep.
6. A branch with a merged merge request that does not cover its tip Needs a look.
7. A branch whose upstream was deleted on the remote Needs a look.
8. A branch without an upstream is Pending when it has commits that are on no remote, and Needs a look otherwise.
9. A branch with commits not pushed is Pending.
10. A branch whose tip is older than the stale days (more than 60 whole days by default) Needs a look.
11. When the merge requests have been read and the branch has no open, merged or closed one, it is Pending.
12. Any other branch is Keep.

**Worktree rules**:
The rules that give an extra worktree its class, in this order; the first that matches wins.
1. A worktree whose folder is gone is Safe to clean, unless it is locked.
2. A worktree whose folder exists and that the Claude app manages is Keep.
3. A locked worktree is Keep, also when its folder is gone.
4. A worktree where git cannot tell the state of the files Needs a look.
5. A worktree with modified or untracked files, or with a merge, rebase, cherry-pick, revert or bisect in progress, is Pending.
6. A worktree on a branch takes the class of the branch, as the main checkout adjustment leaves it. A Keep one Needs a look when the worktree has been idle for more than the stale days.
7. A worktree on a detached HEAD, or on a branch git does not list, is Safe to clean when all its commits are on a remote, and Pending otherwise, also when they cannot be counted.

A worktree that these rules make Safe to clean is Keep when it was used in the recent days, unless its folder is gone.

**Stash rule**:
Every stash Needs a look.

**Adjustments**:
How being checked out somewhere changes the class of a Safe to clean branch, in this order.
1. In the main checkout: a branch without commits of its own (no upstream, no merged merge request, tip in a long-lived branch) is Keep; any other Needs a look, since it can be deleted only after switching to another branch.
2. In an extra worktree that is not Safe to clean: the branch is Keep. A worktree whose folder is gone does not count.

### Skills

**Agent**:
An agentic coding tool whose skills the cockpit reads: Claude Code, Cursor or Codex.
_Avoid_: vendor, tool, assistant

**Skill**:
A folder with a `SKILL.md` file that an agent can load as instructions for one kind of task, as one agent finds it. A folder that two agents find is two skills.
_Avoid_: command, prompt, plugin (a plugin can hold several skills)

**Skill scope**:
Where an agent finds a skill: Personal (the developer's own folder of the agent), Project (a folder of a project), Account (synced from the developer's Claude account), Plugin (part of a Claude Code plugin) or Built-in (shipped and managed by the agent).
_Avoid_: level, location

**Skill invocation**:
Who can start a skill: Automatic (the agent by itself when the description fits the task, and the developer by naming it), Manual (only the developer) or Agent only (only the agent).
_Avoid_: trigger, activation, auto-invoked

**Skill use**:
One time a skill was started in Claude Code, by the developer or by the agent. Claude Code records, by the name of the skill, how many there were and when the last one was; two skills with the same name share the record. The uses of Cursor and Codex are not read.
_Avoid_: invocation (it says who can start a skill), activation, run

**Last use**:
When a skill was last used, shown as a bracket: Last 7 days, Last 30 days, 1–3 months ago, Over 3 months ago, or Never when no use is recorded.
_Avoid_: frequency (how often a skill is used is not shown)

**Installed skill**:
A personal skill whose folder is in the shared store `~/.agents/skills` and in its lock file, which names the repository it came from. A personal skill that is not in the lock file was written or copied by hand.

**Skill update**:
Another version of an installed skill in the repository it came from, found by the last check for updates. An installed skill is Update available, Up to date, No longer in its repository or Not checked. Other skills have no update: nothing says where they came from.
_Avoid_: upgrade, new version (the lock file does not order versions), outdated

**Changed locally**:
Said of an installed skill whose files are not those that were installed: the developer edited them, or nothing says what was installed. An update overwrites the changes, after a copy goes to the Trash.
_Avoid_: modified, dirty (used of a working tree)

**Deleted skill**:
A personal skill the developer removed from the skill inspector. The skills that are the same folder on disk are deleted, and counted, as one. Its folder is in the Trash, unless only a link to a folder elsewhere was removed.
_Avoid_: uninstalled (it holds for an installed skill only), disabled
