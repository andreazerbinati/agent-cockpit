import type { DiscussAction } from './discussion'
import type { ProjectGraph, Snapshot } from './model'
import type { BranchRules, OpenApplications, ScanOptions, SettingsView } from './settings'
import type { SkillsRead } from './skills'

/** Where a path can be opened. */
export type OpenTarget = 'editor' | 'terminal' | 'finder'

/**
 * API exposed by the preload script as `window.cockpit`.
 * The cockpit is read-only: nothing here changes a working tree, branch, stash or session. The only
 * file it writes on request is its own `settings.json`.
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
  /** Commits of the unmerged branches of one project, for the lane graph. */
  getGraph(projectId: string): Promise<ProjectGraph>
  /**
   * Reads the skill folders of Claude Code, Cursor and Codex: the developer's own, the built-in ones,
   * and those of the projects of the snapshot. Each call reads the disk again; nothing is cached.
   */
  getSkills(): Promise<SkillsRead>
  /** Opens an open session in the Claude desktop app. */
  openSession(sessionId: string): Promise<void>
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
   */
  discussCommit(projectId: string, hash: string, action: DiscussAction): Promise<void>
  /**
   * Opens the Markdown file of a digest of the snapshot in the editor, or shows it in the Finder.
   * `path` is the digest's `path`.
   */
  openDigest(path: string, target: DigestTarget): Promise<void>
  /** Opens the artifact of a digest of the snapshot in the browser. `path` is the digest's `path`. */
  openDigestArtifact(path: string): Promise<void>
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
  openSession: 'cockpit:open-session',
  openPath: 'cockpit:open-path',
  openMergeRequest: 'cockpit:open-merge-request',
  openIssue: 'cockpit:open-issue',
  discussCommit: 'cockpit:discuss-commit',
  openDigest: 'cockpit:open-digest',
  openDigestArtifact: 'cockpit:open-digest-artifact',
  getSettings: 'cockpit:get-settings',
  addScanFolders: 'cockpit:add-scan-folders',
  removeScanFolder: 'cockpit:remove-scan-folder',
  setScanOptions: 'cockpit:set-scan-options',
  chooseKnowledgeFolder: 'cockpit:choose-knowledge-folder',
  showSettingsFile: 'cockpit:show-settings-file',
  setBranchRules: 'cockpit:set-branch-rules',
  setApplications: 'cockpit:set-applications',
} as const
