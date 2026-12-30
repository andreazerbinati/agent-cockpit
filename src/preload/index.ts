import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS, type CockpitApi } from '@shared/ipc'
import type { Snapshot } from '@shared/model'

const api: CockpitApi = {
  getSnapshot: () => ipcRenderer.invoke(CHANNELS.getSnapshot),
  onSnapshot: (listener) => {
    const handler = (_event: unknown, snapshot: Snapshot): void => listener(snapshot)
    ipcRenderer.on(CHANNELS.snapshot, handler)
    return () => ipcRenderer.removeListener(CHANNELS.snapshot, handler)
  },
  refreshLocal: (projectId) => ipcRenderer.invoke(CHANNELS.refreshLocal, projectId),
  refreshNetwork: (projectId) => ipcRenderer.invoke(CHANNELS.refreshNetwork, projectId),
  getGraph: (projectId, withKept) => ipcRenderer.invoke(CHANNELS.getGraph, projectId, withKept),
  getSkills: () => ipcRenderer.invoke(CHANNELS.getSkills),
  checkSkillUpdates: () => ipcRenderer.invoke(CHANNELS.checkSkillUpdates),
  updateSkills: (skills) => ipcRenderer.invoke(CHANNELS.updateSkills, skills),
  deleteSkills: (skills) => ipcRenderer.invoke(CHANNELS.deleteSkills, skills),
  openSession: (sessionId) => ipcRenderer.invoke(CHANNELS.openSession, sessionId),
  snoozeSession: (sessionId, choice) => ipcRenderer.invoke(CHANNELS.snoozeSession, sessionId, choice),
  unsnoozeSession: (sessionId) => ipcRenderer.invoke(CHANNELS.unsnoozeSession, sessionId),
  openPath: (path, target) => ipcRenderer.invoke(CHANNELS.openPath, path, target),
  openMergeRequest: (url) => ipcRenderer.invoke(CHANNELS.openMergeRequest, url),
  openIssue: (url) => ipcRenderer.invoke(CHANNELS.openIssue, url),
  discussCommit: (projectId, hash, action, withKept) =>
    ipcRenderer.invoke(CHANNELS.discussCommit, projectId, hash, action, withKept),
  openDigest: (path, target) => ipcRenderer.invoke(CHANNELS.openDigest, path, target),
  openDigestArtifact: (path) => ipcRenderer.invoke(CHANNELS.openDigestArtifact, path),
  keepAsReference: (projectId, branch, tip, note) =>
    ipcRenderer.invoke(CHANNELS.keepAsReference, projectId, branch, tip, note),
  stopKeeping: (projectId, branch) => ipcRenderer.invoke(CHANNELS.stopKeeping, projectId, branch),
  countLostCommits: (projectId, branches) => ipcRenderer.invoke(CHANNELS.countLostCommits, projectId, branches),
  deleteBranches: (projectId, branches) => ipcRenderer.invoke(CHANNELS.deleteBranches, projectId, branches),
  inspectWorktrees: (worktrees) => ipcRenderer.invoke(CHANNELS.inspectWorktrees, worktrees),
  deleteWorktrees: (targets) => ipcRenderer.invoke(CHANNELS.deleteWorktrees, targets),
  getSettings: () => ipcRenderer.invoke(CHANNELS.getSettings),
  addScanFolders: () => ipcRenderer.invoke(CHANNELS.addScanFolders),
  removeScanFolder: (path) => ipcRenderer.invoke(CHANNELS.removeScanFolder, path),
  setScanOptions: (options) => ipcRenderer.invoke(CHANNELS.setScanOptions, options),
  chooseKnowledgeFolder: () => ipcRenderer.invoke(CHANNELS.chooseKnowledgeFolder),
  showSettingsFile: () => ipcRenderer.invoke(CHANNELS.showSettingsFile),
  setBranchRules: (rules) => ipcRenderer.invoke(CHANNELS.setBranchRules, rules),
  setAutoFetchMinutes: (minutes) => ipcRenderer.invoke(CHANNELS.setAutoFetchMinutes, minutes),
  setApplications: (applications) => ipcRenderer.invoke(CHANNELS.setApplications, applications)
}

contextBridge.exposeInMainWorld('cockpit', api)
