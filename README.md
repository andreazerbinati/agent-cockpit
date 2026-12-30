# Agent Cockpit

Agent Cockpit is a macOS app that shows every git repository under the folders you choose that has open Claude Code sessions, on the computer or in the cloud, extra worktrees or unmerged branches, with the class of each branch and worktree. It changes a repository in three ways only, all on request: it fetches, it deletes the local branches you select, and it deletes the extra worktrees you select. Its skill inspector lists the skills of Claude Code, Cursor and Codex found on the computer, with what each does and whether the agent starts it by itself, deletes the personal ones you select, and updates the installed ones. It is built with Electron, React and TypeScript.

## Install

1. Download the `.dmg` from the [latest release](https://github.com/andreazerbinati/agent-cockpit/releases/latest). The same file is for Apple silicon and Intel.
2. Open it and drag Agent Cockpit to Applications.
3. Open the app. macOS blocks it the first time, because it is not signed with an Apple Developer ID: go to System Settings, Privacy & Security, and choose "Open Anyway". It is needed again after each update.

To run it from the source instead, see [Run from the source](#run-from-the-source).

## Requirements and current limits

### Requirements

- macOS 13 or later.
- `git`.
- The Claude desktop app, optional. Without it the cockpit shows only the sessions that have a running process on the computer, and "Open in Claude" and "Discuss in Claude" do not work.
- `gh`, optional. It is used only by "Fetch & merge requests" and the automatic fetch, to read the pull requests and the open issues of the repositories on github.com, and must be authenticated for github.com.
- `glab`, optional. It is used only by "Fetch & merge requests" and the automatic fetch, to read the merge requests of the repositories whose remote host has `gitlab` in its name, and must be authenticated for that host.
- Node 24, only to run from the source.

`git`, `glab` and `gh` are looked for in the folders of the `PATH`, in their order, then in `/opt/homebrew/bin`, `/usr/local/bin` and `/usr/bin`. An entry of the `PATH` that is not an absolute path, or that lies inside a `node_modules` folder, is ignored. An app opened from the Finder or the Dock may not get the `PATH` of your shell: a tool installed elsewhere may then not be found. The launcher (see [Run from the source](#run-from-the-source)) starts from a login shell, so a folder added to the `PATH` in `~/.zprofile` counts.

### Current limits

Merge requests and merged branches:

- **Only github.com and GitLab are read.** GitLab is recognised by `gitlab` in the name of the host. Merge requests are not read from GitHub Enterprise, from a GitLab on a host with another name, or from Bitbucket, Azure DevOps, Gitea and any other service. There is no setting to say which service a host runs.
- **A squash merge is recognised only through its merge request.** The squash puts a new commit on the target branch, so git alone does not see the branch as merged. Where the merge request is not read, the branch stays unmerged and never becomes Safe to clean. The same holds for a rebase merge, when it rewrites the commits.
- **Only the 1,000 merge requests updated last** are read for each project.
- **Only the `origin` remote is read, and pull requests from a fork are left out.** If you contribute through a fork, your branches are shown without their pull requests.
- **Issues are read only from github.com**, for the repositories you can push to.

Sessions:

- **Only Claude Code sessions are shown.** For Cursor and Codex the cockpit reads the skills, not the sessions.
- **A session started in a terminal is shown only while its process runs**, and its "Open in Claude" button does not work.
- **The formats it reads are not documented by Anthropic.** An update of the Claude app or of Claude Code can make sessions missing or wrong, not always with a warning: see [The Claude app's session records](#the-claude-apps-session-records) and [The cloud sessions](#the-cloud-sessions).
- **Claude Code's data is read only from `~/.claude`**, also when Claude Code is set to use another folder.

Repositories:

- **Some repositories are not found:** bare ones, submodules, and those reached only through a symbolic link to a folder.
- **The long-lived branches and the thresholds are the same for every project.**
- **Without the Claude app's list of worktrees, the cockpit goes by the name of the folder:** a worktree in `.claude/worktrees` whose name has the form `quick-owl-0a1b2c` is then Keep as long as its folder exists, whoever created it. See [The Claude app's session records](#the-claude-apps-session-records).
- **A locked worktree cannot be deleted from the cockpit.** Unlock it first with `git worktree unlock`.
- **Stashes are only shown.** They cannot be removed from the cockpit.

The app:

- **It is not signed with an Apple Developer ID and does not update itself:** a new version is downloaded by hand and allowed again in the system settings.
- **It sends no notifications**, for example when a session starts waiting for you.
- **It does not create digests.** It shows those already in the knowledge folder, written by another tool.

## Run from the source

In the folder of the repository:

```sh
npm start
```

This is the only command needed, also after a fresh clone: the first launch installs the npm packages and downloads Electron from github.com, then builds and opens the app on real data. The next launches only build and open it.

After an update of the repository, run `npm ci` to install the packages it now asks for. Prefer it to `npm install`, which can rewrite `package-lock.json`.

For development:

```sh
npm run dev        # development mode (electron-vite)
npm run dev:web    # the interface in a browser on port 5199, with invented data; needs npm ci first
```

To open the app with a double click, without a Terminal window, generate the launcher once:

```sh
bash scripts/make-launcher.sh   # creates "Agent Cockpit.app" in the repository root
```

You can drag the launcher to the Dock or to `/Applications`. At each launch it builds the app and starts it; the output of the last launch is in `~/Library/Logs/Agent Cockpit.log`. It holds the absolute path of the repository, so run the script again if you move the repository. The app is not signed: the first time, right-click it and choose Open.

`npm start` and `npm run dev` start Electron from a copy of `Electron.app` named Agent Cockpit, kept in `node_modules/.cache`, so the Dock and the menu bar show the app's name and icon. The copy is rebuilt when Electron or `build/icon.icns` changes.

## Release

```sh
npm run dist       # creates dist/Agent-Cockpit-<version>.dmg
```

To publish a version, set it in `package.json` and `package-lock.json` with `npm version <version>`, which also commits and creates the tag, then push the commit and the tag. The [release workflow](.github/workflows/release.yml) runs the checks, builds the `.dmg` and attaches it to a draft release on GitHub, to be reviewed and published by hand.

## Settings

"Settings" in the top bar chooses what the cockpit scans, which branches are long-lived, how often it fetches by itself and which applications it opens:

- **Scanned folders.** Every git repository inside one of them is a project. "Add folder…" opens the system folder dialog. With no folder chosen, `~/dev` is scanned when it exists; otherwise the overview asks you to choose one.
- **Depth.** How many levels below each folder are read: 5 by default, from 1 to 8. A repository is not searched for other repositories inside it.
- **Skipped names.** Folders with these names are never entered, at any depth: `archive` and `node_modules` by default. Folders whose name starts with a dot are always skipped.
- **Long-lived branches.** The branch names and prefixes that make a branch long-lived, in every project: by default the names `main`, `master`, `dev`, `develop`, `development`, `lab`, `staging`, `stage`, `production`, `prod` and `release`, and the prefix `release/`. The default branch of a project is always long-lived. There are no wildcards.
- **Thresholds.** "Needs a look after", 60 days by default: a pushed branch, not merged and with no open merge request, Needs a look when its last commit is older; so does a clean worktree that was not used for longer, when its branch is Keep. "Left alone for", 3 days by default: a worktree used within this time is Keep instead of Safe to clean; so is a new branch, never pushed and without commits of its own.
- **Automatic fetch.** Does by itself what "Fetch & merge requests" does, for every project with a remote: off by default, or every 15 minutes, 30 minutes, hour or 4 hours. The time is counted from the last fetch of every project, so pressing the button starts it again, and a fetch starts right away when the last one is older. It runs only while the app is open. It waits while the computer has no connection, and after a sleep it fetches once.
- **Knowledge folder.** Where the digests are read from: `~/dev/knowledge` by default.
- **Applications.** The names of the applications that "Open in the editor" and "Open in the terminal" start.

Each change is applied at once and saved in `settings.json` in the app's data folder, `~/Library/Application Support/agent-cockpit/settings.json`. The page shows the path and opens it in the Finder. The app creates the file at the first change.

The file can also be edited by hand. It is read again at each read of the projects: at "Refresh", and every five minutes.

| Key | Meaning | Default |
| --- | --- | --- |
| `scan.folders` | List of the scanned folders, as absolute paths; `~` stands for the home folder | `["~/dev"]` when that folder exists |
| `scan.maxDepth` | Levels below each folder, from 1 to 8 | `5` |
| `scan.exclude` | List of the folder names that are never entered | `["archive", "node_modules"]` |
| `branches.longLivedNames` | List of the long-lived branch names; it replaces the default list, and can be empty | the names above |
| `branches.longLivedPrefixes` | List of the prefixes of long-lived branch names; it replaces the default list, and can be empty | `["release/"]` |
| `branches.staleDays` | The days of "Needs a look after", from 0 to 3650 | `60` |
| `branches.recentDays` | The days of "Left alone for", from 0 to 3650 | `3` |
| `autoFetchMinutes` | The minutes between two automatic fetches: `15`, `30`, `60` or `240`; `0` turns them off | `0` |
| `knowledgeFolder` | Absolute path of the knowledge folder | `~/dev/knowledge` |
| `editorApp` | The application that "Open in the editor" starts | `Visual Studio Code` |
| `terminalApp` | The application that "Open in the terminal" starts | `iTerm` |

A value the app cannot use is ignored, and the settings page says which kind.

## Branches kept as reference

A spike branch is never merged but can be worth keeping. "Keep as reference" gives an unmerged branch the class Keep, with an optional note on why it is kept. It is on the branch of the commit selected in the lane graph, and on each branch of the branch table. The branch leaves the lane graph, where "Show in the graph" brings it back to look at, no longer counts among the unmerged ones and does not make its project active; the filter of the overview finds it by its note. A branch with an open merge request cannot be kept as reference.

The mark holds for the commit the branch was on. When the branch moves it is classed as if it had no mark, and its note is offered again the next time it is kept. "Stop keeping", in the branch table with the Keep filter on and on a kept branch shown in the graph, removes the mark and the note.

The marks are in `references.json`, next to `settings.json` and readable by the owner only. Nothing is written to the repository. Another tool that classes branches can read the file to follow the same marks, and must not write it:

```json
{
  "version": 1,
  "references": [
    { "project": "/Users/me/dev/app", "branch": "spike/lanes", "tip": "<full commit hash>", "note": "Canvas or SVG" }
  ]
}
```

`project` is the absolute path of the main checkout. An entry counts only while `tip` is the commit the branch is on, and the branch is unmerged and has no open merge request: it stays in the file when that changes. Entries of branches and projects that no longer exist stay in the file.

## Snoozed sessions

"Snooze", on a session that waits for you or is idle, puts it off until tomorrow morning or next Monday (at 8:00, in local time), for a week, or until you bring it back. It is in the session table of a project and in "Sessions outside projects". A running session cannot be snoozed.

A snoozed session leaves the "waiting for you" count and the chips of its project, and does not make its project active. The summary line and the row of the project count it as "1 snoozed", and the session table lists it in the "snoozed" group at the bottom, with when it comes back and "Unsnooze".

A snooze ends by itself when its time comes, or when the session shows activity newer than the moment it was snoozed. Opening the session in the Claude app without writing to it is not activity.

The snoozes are in `snoozes.json`, next to `settings.json` and readable by the owner only. It holds no title, and nothing is written to the Claude app's session records:

```json
{
  "version": 1,
  "snoozes": [{ "session": "local_<uuid>", "at": 1798464600000, "until": 1798527600000 }]
}
```

`at` and `until` are in milliseconds since 1970; `until` is `null` for a session snoozed until you bring it back. An entry is removed when its snooze ends or its session is no longer open. When the session records are missing or some could not be read, the entry of a session that was not found stays; so does that of a cloud session while the list of cloud sessions is missing, cut or not readable.

## Deleting branches

"Select", next to the title of the branch table, adds a checkbox to each branch and shows the Safe to clean ones, which the class filter hides by default. "Select all safe to clean" picks those on the page; the others are picked one by one. "Cancel" or Esc leaves the selection and puts the filter back.

"Delete…" always asks for a confirmation first. The dialog names every branch with its class and reason, sets apart those that are not Safe to clean yet, and says how many commits would be lost: those that no other branch, tag, stash or worktree has, unless their work was already merged.

Only local branches are deleted, with `git branch -D`, never the ones on the remote. A branch stays, and the table says why, when:

- it is long-lived: these have no checkbox;
- it has moved since the dialog opened;
- git refuses, as for a branch that is checked out in the main checkout or in a worktree, also one whose folder is gone. The worktree is deleted from its own page (see [Deleting worktrees](#deleting-worktrees)); the cockpit never switches branch.

The others are deleted all the same. The cockpit then lists the hash of each deleted branch, until the list is dismissed or the project is closed: `git branch <name> <hash>` brings the branch back while git still has its commits.

## Deleting worktrees

"Worktrees" in the top bar lists the extra worktrees of every project, never a main checkout. The filters are the project, the class and "Dirty only", which keeps those with modified or untracked files. In the overview, the numbers of the Worktrees column open the page on the worktrees they count.

"Select" adds a checkbox to each worktree, also of different projects, and "Select all safe to clean" picks the Safe to clean ones on the page. A worktree has no usable checkbox, and its row says why, when it is locked or when a session is running in it. The worktrees made by the Claude app or by Claude Code can be selected like any other.

"Delete…" always asks for a confirmation first. The cockpit reads the selected worktrees again, and the dialog names each one with its project, sets apart those that are not Safe to clean, with class and reason, and says for each:

- how many modified and untracked files would be lost, and any operation in progress, such as a rebase;
- the ignored files by name, such as `.env`, and the ignored folders, such as `node_modules`: git deletes both without a warning;
- the commits of a detached HEAD that nothing else holds;
- the open sessions that still point to it.

Files that git does not track, and changes that were not committed, cannot be brought back.

"Also delete its local branch", off by default, deletes the branch of each worktree too, once the worktree is gone. The dialog then counts the commits that would be lost with the branches. A long-lived branch is never deleted.

The worktrees are deleted one by one with `git worktree remove`, with `--force` only for one whose modified or untracked files the dialog showed. A worktree stays, and the page says why, when:

- it has changed since the dialog read it;
- a session has started to run in it, or the open sessions could not be read;
- it has been locked;
- another checkout is inside it and is not deleted with it;
- git refuses, as for a worktree with submodules.

The others are deleted all the same, and one that stays is still selected if it can be tried again. The cockpit then lists the commit of each deleted worktree that was on a detached HEAD, and the hash of each deleted branch, until the list is dismissed or the page is closed. `git worktree add <folder> <branch or hash>` brings back the committed files.

## Checks

```sh
npm test           # Vitest suite
npm run typecheck  # node and web sides, no emit
npm run lint       # ESLint
```

## What it reads and what it never does

It reads:

- local git repositories;
- the Claude desktop app's session records, and the pid files in `~/.claude/sessions/`;
- for each open session, the end of its transcript in `~/.claude/projects/`, to find the folder and the branch it last worked in: only those two values are kept, never the conversation;
- for each session with a running process, the meta files of its subagents in `~/.claude/projects/` and the creation and last-write times of their transcripts, which are never opened;
- the Claude desktop app's list of the worktrees it created (see [The Claude app's session records](#the-claude-apps-session-records));
- the list of cloud sessions in the cache of the Claude desktop app (see [The cloud sessions](#the-cloud-sessions));
- the front matter of the Markdown files in the knowledge folder (the digests); the rest of each file is never read;
- when "Check for updates" is pressed in the skill inspector, the skills lock file and the repositories it names (see [Skill inspector](#skill-inspector));
- when the skill inspector is opened or refreshed, the skill folders of the three agents, and the skill uses in `~/.claude.json` (see below).

It runs `git fetch --prune`, reads merge requests through `glab`, and reads pull requests and open issues through `gh`, only when "Fetch & merge requests" is pressed or the automatic fetch, off by default, is due.

The host of the `origin` remote of a project decides which of the two reads it: `glab` when the name of the host contains `gitlab`, `gh` when the host is exactly `github.com`. On any other host, such as that of a GitHub Enterprise, neither merge requests nor pull requests are read. Pull requests are read for every repository on github.com that `gh` can read, with or without the right to push to it. A pull request from a fork, or from a fork that was deleted, is left out: its branch name belongs to another repository. So the branch it comes from is shown without a pull request, and its class is that of a branch that has none; this also holds for every branch of a clone of your own fork.

The issues it reads are those of the repositories on github.com that the account `gh` is signed in to can push to. For each of them it asks GitHub for the repository, to learn that, and then for its open issues; apart from the listing of pull requests, it sends nothing else.

It deletes local branches with `git branch -D`, only when "Delete" is confirmed in the dialog that names them.

It deletes personal skills, and updates installed ones, only when "Delete" or "Update" is confirmed in the dialog that names them (see [Skill inspector](#skill-inspector)).

It deletes extra worktrees, with every file in them, with `git worktree remove`, only when the deletion is confirmed in the dialog that names them.

It changes nothing else: no main checkout, no worktree that stays, no stash, remote branch or session, and no skill of a project, a plugin, the Claude account or an agent. The only files it writes on request are its own: `settings.json`, when a setting is changed on the settings page, `references.json`, when a branch is kept as reference or no longer kept, and `snoozes.json`, when a session is snoozed or brought back; it also removes from `snoozes.json` the snoozes that have ended.

From a commit selected in the lane graph, "Discuss in Claude" asks the Claude desktop app for a new Claude Code session about the branch of that commit, in the checkout of the branch and with a prompt ready to send. The cockpit only opens the link; what the session then does is outside it.

Opening a cloud session opens its page on `https://claude.ai/code` in the browser. The id is checked against the sessions shown before it is opened.

Opening an issue opens its `https://github.com` link in the browser. The link comes from what `gh` returned and is checked against the issues shown before it is opened.

Opening the artifact of a digest opens a `https://claude.ai` link in the browser. The link comes from the digest's front matter and is checked again before it is opened.

## The Claude app's session records

Open sessions come from two places, and their last branch from a third:

- the desktop app's store, `~/Library/Application Support/Claude/claude-code-sessions/<account>/<organization>/`: one `local_<id>.json` record per session, and a `deleted_<id>` file for a deleted one;
- the pid files of Claude Code, `~/.claude/sessions/<pid>.json`;
- the transcripts of Claude Code, `~/.claude/projects/<folder>/<cliSessionId>.jsonl`.

| Fields | Used for |
| --- | --- |
| Record: `sessionId` | Identifying the session, opening it in the Claude app and joining it to its pid file |
| Record: `cliSessionId` | Finding its transcript, and joining it to its pid file when that one does not name the record |
| Record: `title` | The name shown, and matched by the filter |
| Record: `branch` | The last branch, when the transcript is missing or does not say |
| Record: `cwd`, `worktreePath` | The project and the checkout it belongs to |
| Record: `isArchived` | Leaving out archived sessions |
| Record: `postTurnSummary.status_category` | Waiting: blocked or ready for review |
| Record: `lastActivityAt`, `prs` | Last activity, which also ends a snooze, and merge request links |
| Pid file: `pid`, `status` | Whether the process runs, and whether it is running or waiting |
| Pid file: `sessionId`, `hostSessionId` | Joining it to its record |
| Pid file: `cwd`, `name`, `updatedAt`, `startedAt` | A session that has a running process and no record |
| Transcript: `cwd`, `gitBranch`, `isSidechain` | The last branch and its folder, from the last entry that is not of a subagent |

The transcript names the branch of the folder the session works in, even while its shell is in another worktree. So, for a worktree other than the checkout of the session, the last branch shown is the one git has there now; for a worktree that was removed, it is the one in the transcript, which may be that of the session's checkout. At most the last 4 MB of a transcript are read; when they do not say, or the transcript is missing, the branch comes from the record, and is a dash when the record has none.

The app also keeps a list of the worktrees it created, `~/Library/Application Support/Claude/git-worktrees.json`. For each entry of `worktrees` the cockpit uses only two fields: `path`, and `leasedBy`, the id of the session that uses the worktree. A worktree used by an open session is Keep; one that no session uses, or whose session was archived, is classed like any other. When the sessions could not all be read, a worktree with a session in the list counts as used. When the file is missing or its format is not known, with no warning, the cockpit goes by the name of the folder. The cockpit never writes this file.

These formats are internal to the Claude app and to Claude Code. Anthropic does not document them, and any update can change them.

When the store is missing, the top bar says so, and only sessions with a running process are shown. A record without `sessionId` or `cwd`, a pid file without `sessionId`, and a pid file without `cwd` whose session has no record are skipped, and so is a file that is not valid JSON: the top bar says how many were skipped and why. In both cases an empty list of sessions says that it may be incomplete. Any other change gives no warning: when another field changes, what depends on it is missing or wrong; when the names of the files or the folder levels change, the sessions are missing.

Checked on 2026-12-22 with the Claude app 19.39161.7 and Claude Code 2.1.341: the reader read 182 records and 3 pid files with no warning.

Transcripts checked on 2026-12-28 with the Claude app 20.3155.2 and Claude Code 2.1.358: the reader found the last folder and branch of all 54 open sessions.

## The cloud sessions

Anthropic documents no way for another program to list the Claude Code sessions that run in the cloud. The Claude desktop app keeps the list it last got from claude.ai in a cache on disk, and the cockpit reads it from there: it uses no network, no credentials of the app, and never opens the database, only its files.

The cache is the value `react-query-cache` of the IndexedDB database of claude.ai, in `~/Library/Application Support/Claude/IndexedDB/https_claude.ai_0.indexeddb.leveldb/`. It also holds data of other parts of the app. The whole value has to be decoded to reach the list, but only the query `sessions_api_list_sessions` is used, and of each session only these fields:

| Fields | Used for |
| --- | --- |
| `id` | Identifying the session and opening it on claude.ai |
| `title` | The name shown, and matched by the filter |
| `session_context`: the first git repository of `sources`, the first branch of `outcomes` | The project it belongs to, and the branch shown |
| `worker_status` | Running, or waiting for an answer |
| `post_turn_summary.status_category`, else `status_bucket` | Waiting: blocked or ready for review |
| `connection_status`, `updated_at` | Whether its machine is connected, and the last activity |
| `session_status`, `lifecycle_status` | Leaving out archived sessions |
| `environment_kind` | Leaving out the sessions of this computer that Remote Control shows on the web |

A cloud session belongs to the project cloned from its repository; one whose repository is not cloned in a scanned folder is listed in "Sessions outside projects".

The list is as fresh as the app's: it gets a new one only while it is open. The top bar says from when it is, and says so when there is no list, when it holds only the first part of a longer one, and when its format is not known, which any update of the app can cause. In that last case the sessions of the last good read stay on screen until the cockpit is closed.

Checked on 2026-12-27 with Electron 45.8.1.

## Skill inspector

"Skills" in the top bar lists every skill folder that holds a `SKILL.md`, one row per agent that finds it:

| Agent | Personal | Project | Other |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/skills` | `.claude/skills` | `~/.claude/skills/synced` (Claude account), `~/.claude/plugins/synced` (plugins) |
| Cursor | `~/.cursor/skills` | `.cursor/skills` | `~/.cursor/skills-cursor` (built-in) |
| Codex | `~/.codex/skills`, `~/.agents/skills` | `.agents/skills` | `~/.codex/skills/.system` (built-in) |

Project folders are read in the main checkout of each project of the perimeter. A personal skill that is a folder of `~/.agents/skills`, or a link to one, shows the repository that `~/.agents/.skill-lock.json` says it was installed from.

Whether the agent may start a skill by itself comes from `disable-model-invocation` and `user-invocable` in the front matter for Claude Code, from `disable-model-invocation` for Cursor, and from `policy.allow_implicit_invocation` in `agents/openai.yaml` for Codex.

"Last used" comes from the uses Claude Code records in `~/.claude.json`: for each skill name, how many and when the last one was. Nothing else of that file is kept or shown. The column shows a bracket: Last 7 days, Last 30 days, 1–3 months ago (up to 90 days), Over 3 months ago, or Never when no use is recorded; the tooltip has the exact date and the number of uses. Two skills with the same name share the record. The uses of Cursor and Codex are not read.

"Check for updates" compares the installed skills with the repositories they came from, and only when it is pressed. It runs `skills check --global --json` of the [`skills`](https://github.com/vercel-labs/skills) package, which reads GitHub without a token and clones the other repositories with your own git credentials; it installs nothing and leaves the lock file as it is. Each installed skill then shows one of:

- Update available: the repository has another version. "Changed locally" is added when the files are not those the hash in the lock file was computed from, so that an update would overwrite your changes; it is also there when this cannot be told;
- Up to date;
- No longer in its repository: it cannot be updated;
- Not checked: the tooltip has the reason, when there is one.

For a repository outside GitHub the lock file holds a hash that versions of the package compute in different ways, so a skill installed by an earlier one would always look outdated. The cockpit clones such a repository once more and compares the files: when they are the same, the skill is up to date. A skill whose `SKILL.md` changes after the check loses its state until the next one.

"Select" turns on a checkbox on the personal skills. "Update…" acts on the selected skills that the last check found behind, and the button before it selects them all. The dialog lists apart the skills with local changes: a copy of each goes to the Trash before the update overwrites it. A skill that changed after the check is left as it is, with the reason on its row. The update runs `skills update <names> --global --yes --json`, which installs the latest version, not one you can choose, and writes the new hash in the lock file; the skills of some public GitHub repositories are downloaded from skills.sh. It keeps the links of each agent, except those in the folders that an agent no longer needs because it reads `~/.agents/skills` by itself, such as `~/.pi/agent/skills`: these are removed.

"Delete…" acts on every selected skill. Only personal skills can be deleted: those of a project belong to its repository, and the others are managed by the Claude account, a plugin or the agent. Skills that are the same folder on disk are deleted together, so that no agent is left with a broken link. What a deletion does depends on the skill:

- a folder of your own goes to the Trash, and the links to it are removed;
- a link to a folder outside the personal skill folders is removed, and the folder stays;
- an installed skill is removed from `~/.agents/skills`, from `~/.agents/.skill-lock.json` and from every agent it was linked for, also those the inspector does not list, by the [`skills`](https://github.com/vercel-labs/skills) package, called with its telemetry off. The package deletes for good, so a copy goes to the Trash first. It also deletes by name: when an agent has another folder or link with the name of the skill, the skill is not deleted and the reason names that path.

Not shown: the skills built into Claude Code itself, which are not files; the commands of a plugin; whether a plugin or an account skill is enabled, which is not recorded in these folders.

## Layout

- `src/shared`: the domain model and the IPC contract.
- `src/main/scan/git`: discovery, local read, commit graph.
- `src/main/scan/classify`: class rules, pure.
- `src/main/scan/network`: merge requests through `glab` and pull requests of github.com repositories through `gh`, saved per project, and open issues through `gh`.
- `src/main/sessions`: session reader, and the Claude app's list of its worktrees; `src/main/sessions/cloud`: the cloud sessions, from the cache of the Claude app.
- `src/main/digests`: digest reader.
- `src/main/skills`: skill reader, check for updates, update of installed skills, and deletion of personal skills.
- `src/main/cockpit`: builds the snapshot.
- `src/main/references.ts`, `src/main/snoozes.ts`: read and write `references.json` and `snoozes.json`, through `src/main/list-file.ts`.
- `src/main/settings.ts`: reads and writes `settings.json`; `src/main/settings-actions.ts`: what the settings page can ask for.
- `src/main/ipc.ts`, `src/main/open.ts`.
- `src/renderer`: views and the lane graph.

## Terms

The terms used in the code and in the interface are in [`GLOSSARY.md`](GLOSSARY.md).

## License

Copyright (C) 2026 Andrea Zerbinati.

Agent Cockpit is free software: you can redistribute it and modify it under the terms of the GNU General Public License, version 3, as published by the Free Software Foundation. It is distributed without any warranty. The full text is in [`LICENSE`](LICENSE).
