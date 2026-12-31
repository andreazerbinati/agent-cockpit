import type { BranchAtTip, BranchDeletion, LostCommits } from './deletion'
import type { DiscussAction } from './discussion'
import type { ProjectGraph, Snapshot } from './model'
import type { AutoFetchMinutes, BranchRules, OpenApplications, ScanOptions, SettingsView } from './settings'
import type { SkillDeletion, SkillFolder } from './skill-deletion'
import type { SkillToUpdate, SkillUpdateOutcome, SkillUpdatesRead } from './skill-updates'
import type { SkillsRead } from './skills'
import type { SnoozeChoice } from './snooze'
import type { WorktreeDeletion, WorktreeInspection, WorktreeRef, WorktreeTarget } from './worktree-deletion'

/** Where a path can be opened. */
export type OpenTarget = 'editor' | 'terminal' | 'finder'

/**
 * API exposed by the preload script as `window.cockpit`.
 * The cockpit changes a repository in three ways only: `refreshNetwork` updates its remote-tracking
 * branches, `deleteBranches` deletes local branches, and `deleteWorktrees` deletes extra worktrees with
 * the files in them and, when asked, their local branches. Nothing here changes a main checkout, a
 * worktree that stays, a stash or a session. Outside the repositories, `updateSkills` and
 * `deleteSkills` change personal skills. The only files it writes on request are its own
 * `settings.json`, `references.json` and `snoozes.json`.
 */
export interface CockpitApi {
  /** The current snapshot; at launch it may be the copy saved at the previous run. */
  getSnapshot(): Promise<Snapshot>
  /** Called with the whole snapshot each time it changes. Returns the unsubscribe function. */
  onSnapshot(listener: (snapshot: Snapshot) => void): () => void
  /** Re-reads local state without the network: one project, or the whole perimeter. */
  refreshLocal(projectId?: string): Promise<void>
  /** `git fetch --prune` and a read of merge requests and open issues: one project, or every project with a remote. */
  refreshNetwork(projectId?: string): Promise<void>
  /**
   * Commits of the unmerged branches of one project, for the lane graph. The branches kept as
   * reference are left out unless `withKept` is true.
   */
  getGraph(projectId: string, withKept?: boolean): Promise<ProjectGraph>
  /**
   * Reads the skill folders of Claude Code, Cursor and Codex: the developer's own, the built-in ones,
   * and those of the projects of the snapshot. Each call reads the disk again; nothing is cached.
   */
  getSkills(): Promise<SkillsRead>
  /**
   * Compares the installed skills with the repositories they came from, over the network. Changes
   * nothing. Rejects when nothing could be compared; a single repository that does not answer makes its
   * skills `unknown`.
   */
  checkSkillUpdates(): Promise<SkillUpdatesRead>
  /**
   * Installs the latest version of installed skills, for every agent that has them. When the files are
   * not those that were installed, a copy goes to the Trash first; without `overwrite` the skill is
   * left as it is. A skill that is not updated has the reason in its `refusal`; the others are updated
   * all the same. Resolves in the order of `skills`; rejects when the package gave no result, and then
   * some may have been updated.
   */
  updateSkills(skills: SkillToUpdate[]): Promise<SkillUpdateOutcome[]>
  /**
   * Deletes personal skills one by one. The developer has confirmed each folder with the skills it is.
   * The folder goes to the Trash with the links to it; an installed one also leaves the skills lock
   * file and every agent it was linked for. When the folder is outside the personal skills folders,
   * only the links go. A skill stays, with the reason in its `refusal`, when it is no longer what was
   * shown and when it cannot be removed; the others are deleted all the same. Resolves in the order of
   * `skills`.
   */
  deleteSkills(skills: SkillFolder[]): Promise<SkillDeletion[]>
  /** Opens an open session in the Claude desktop app. */
  openSession(sessionId: string): Promise<void>
  /**
   * Puts an open session off (glossary "Snoozed session"), counting from now; replaces the snooze it
   * has. Rejects for a session that is not open and for one that is running.
   */
  snoozeSession(sessionId: string, choice: SnoozeChoice): Promise<void>
  /** Ends the snooze of a session; does nothing when it has none. */
  unsnoozeSession(sessionId: string): Promise<void>
  /** Opens a checkout of a known project in the editor, the terminal or the Finder. */
  openPath(path: string, target: OpenTarget): Promise<void>
  /** Opens a merge request in the browser. */
  openMergeRequest(url: string): Promise<void>
  /** Opens an open issue of a project of the snapshot in the browser. */
  openIssue(url: string): Promise<void>
  /**
   * Starts a discussion about the branch of one commit of the graph: `open` asks the Claude desktop
   * app for a new Claude Code session in the checkout of the branch, with the prompt in the composer
   * and nothing sent; `copy` puts the same prompt on the clipboard. See `shared/discussion.ts`.
   * `withKept` is that of the graph the commit was selected in: the branch depends on it.
   */
  discussCommit(projectId: string, hash: string, action: DiscussAction, withKept?: boolean): Promise<void>
  /**
   * Opens the Markdown file of a digest of the snapshot in the editor, or shows it in the Finder.
   * `path` is the digest's `path`.
   */
  openDigest(path: string, target: DigestTarget): Promise<void>
  /** Opens the artifact of a digest of the snapshot in the browser. `path` is the digest's `path`. */
  openDigestArtifact(path: string): Promise<void>
  /**
   * Keeps a branch as reference (glossary "Kept as reference"), or replaces the note of one already
   * kept. `tip` is the commit the developer saw the branch on: the call rejects when the branch has
   * moved since, and when it cannot be kept. `note` may be empty; it is saved without the white space
   * around it, and rejected over `MAX_REFERENCE_NOTE`. Resolves when the snapshot has the new class,
   * or when the project could not be read again: the class then changes at the next read that succeeds.
   */
  keepAsReference(projectId: string, branch: string, tip: string, note: string): Promise<void>
  /** Removes the mark of a branch together with its note. Resolves as `keepAsReference` does. */
  stopKeeping(projectId: string, branch: string): Promise<void>
  /**
   * For each of `branches`, in their order, the commits that would be lost if all of them were deleted.
   * A branch whose work is in a long-lived branch or in a merged merge request loses none.
   */
  countLostCommits(projectId: string, branches: BranchAtTip[]): Promise<LostCommits[]>
  /**
   * Deletes local branches one by one, merged or not, never the ones on the remote. The developer has
   * confirmed each of them on its `tip`. A branch stays, with the reason in its `refusal`, when it has
   * moved since, when it is long-lived, and when git refuses, as for one that is checked out; the
   * others are deleted all the same. Resolves, in the order of `branches`, when the project has been
   * read again.
   */
  deleteBranches(projectId: string, branches: BranchAtTip[]): Promise<BranchDeletion[]>
  /**
   * Reads the worktrees and their projects again and says, in the order of `worktrees`, whether each
   * can be deleted and what would be lost if all those that can were.
   */
  inspectWorktrees(worktrees: WorktreeRef[]): Promise<WorktreeInspection[]>
  /**
   * Deletes extra worktrees one by one, also of different projects, with every file in them. The
   * developer has confirmed each of them on its `state`. A worktree stays, with the reason in its
   * `refusal`, when it has changed since, when it is locked, when a session is running in it, when
   * another checkout is inside it, and when git refuses; the others are deleted all the same. A target
   * with a `branch` has it deleted after the worktree, by the rules of `deleteBranches`. Resolves, in
   * the order of `targets`, when the projects have been read again.
   */
  deleteWorktrees(targets: WorktreeTarget[]): Promise<WorktreeDeletion[]>
  /** The settings in effect, read from `settings.json` now. */
  getSettings(): Promise<SettingsView>
  /**
   * Opens the system folder dialog and adds the chosen folders to the scanned ones. The window never
   * names a folder to add: only the dialog does. Resolves with the settings after the change; they
   * are unchanged when the dialog is cancelled.
   */
  addScanFolders(): Promise<SettingsView>
  /** Stops scanning a folder. `path` must be one of the scanned folders, exactly as `getSettings` gives it. */
  removeScanFolder(path: string): Promise<SettingsView>
  /** Changes the depth and the skipped folder names; rejects values the rules of `shared/settings.ts` refuse. */
  setScanOptions(options: ScanOptions): Promise<SettingsView>
  /** Opens the system folder dialog to choose the knowledge folder. Unchanged when the dialog is cancelled. */
  chooseKnowledgeFolder(): Promise<SettingsView>
  /**
   * Changes which branches are long-lived and the thresholds of the class rules, and reads the
   * projects again; rejects values the rules of `shared/settings.ts` refuse.
   */
  setBranchRules(rules: BranchRules): Promise<SettingsView>
  /**
   * Chooses how often every project with a remote is fetched without being asked, as
   * `refreshNetwork()` does; 0 turns it off. Rejects a value that is not one of `AUTO_FETCH_MINUTES`.
   */
  setAutoFetchMinutes(minutes: AutoFetchMinutes): Promise<SettingsView>
  /** Changes the names of the editor and terminal applications; rejects anything that is not a name, such as a path. */
  setApplications(applications: OpenApplications): Promise<SettingsView>
  /** Shows `settings.json` in the Finder, or its folder while the file does not exist. */
  showSettingsFile(): Promise<void>
}

/** Where the Markdown file of a digest can be opened. */
export type DigestTarget = 'editor' | 'finder'

/** Channel names, one per `CockpitApi` method, plus the snapshot push. */
export const CHANNELS = {
  getSnapshot: 'cockpit:get-snapshot',
  snapshot: 'cockpit:snapshot',
  refreshLocal: 'cockpit:refresh-local',
  refreshNetwork: 'cockpit:refresh-network',
  getGraph: 'cockpit:get-graph',
  getSkills: 'cockpit:get-skills',
  checkSkillUpdates: 'cockpit:check-skill-updates',
  updateSkills: 'cockpit:update-skills',
  deleteSkills: 'cockpit:delete-skills',
  openSession: 'cockpit:open-session',
  snoozeSession: 'cockpit:snooze-session',
  unsnoozeSession: 'cockpit:unsnooze-session',
  openPath: 'cockpit:open-path',
  openMergeRequest: 'cockpit:open-merge-request',
  openIssue: 'cockpit:open-issue',
  discussCommit: 'cockpit:discuss-commit',
  openDigest: 'cockpit:open-digest',
  openDigestArtifact: 'cockpit:open-digest-artifact',
  keepAsReference: 'cockpit:keep-as-reference',
  stopKeeping: 'cockpit:stop-keeping',
  countLostCommits: 'cockpit:count-lost-commits',
  deleteBranches: 'cockpit:delete-branches',
  inspectWorktrees: 'cockpit:inspect-worktrees',
  deleteWorktrees: 'cockpit:delete-worktrees',
  getSettings: 'cockpit:get-settings',
  addScanFolders: 'cockpit:add-scan-folders',
  removeScanFolder: 'cockpit:remove-scan-folder',
  setScanOptions: 'cockpit:set-scan-options',
  chooseKnowledgeFolder: 'cockpit:choose-knowledge-folder',
  showSettingsFile: 'cockpit:show-settings-file',
  setBranchRules: 'cockpit:set-branch-rules',
  setAutoFetchMinutes: 'cockpit:set-auto-fetch-minutes',
  setApplications: 'cockpit:set-applications',
} as const
