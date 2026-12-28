// Runs the service with the real readers over the real perimeter. Skipped unless COCKPIT_REAL=1.
// Local only: glab is null and `refreshNetwork` is never called, so nothing touches the network.
// Prints counts only, never names, paths or titles.
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Snapshot } from '@shared/model'
import {
  DEFAULT_LONG_LIVED_NAMES,
  DEFAULT_LONG_LIVED_PREFIXES,
  DEFAULT_RECENT_DAYS,
  DEFAULT_SCAN_DEPTH,
  DEFAULT_SCAN_EXCLUDE,
  DEFAULT_STALE_DAYS
} from '@shared/settings'
import { findTool } from '../scan/git'
import { createDefaultCockpit } from './compose'

describe.skipIf(process.env['COCKPIT_REAL'] !== '1')('the service over the real perimeter', () => {
  it('reads the projects and the sessions', { timeout: 300_000 }, async () => {
    const gitPath = await findTool('git')
    expect(gitPath).not.toBeNull()
    const storeDirectory = await mkdtemp(join(tmpdir(), 'cockpit-real-'))
    let emits = 0
    try {
      const cockpit = createDefaultCockpit({
        gitPath,
        glabPath: null,
        ghPath: null,
        settings: {
          load: () =>
            Promise.resolve({
              folders: [join(homedir(), 'dev')],
              foldersFromFile: false,
              maxDepth: DEFAULT_SCAN_DEPTH,
              exclude: [...DEFAULT_SCAN_EXCLUDE],
              knowledgeFolder: join(homedir(), 'dev', 'knowledge'),
              branches: {
                longLivedNames: [...DEFAULT_LONG_LIVED_NAMES],
                longLivedPrefixes: [...DEFAULT_LONG_LIVED_PREFIXES],
                staleDays: DEFAULT_STALE_DAYS,
                recentDays: DEFAULT_RECENT_DAYS
              },
              autoFetchMinutes: 0
            })
        },
        storeDirectory,
        isOnline: () => true,
        emit: () => {
          emits += 1
        }
      })
      const started = Date.now()
      await cockpit.start()
      const wallMs = Date.now() - started
      const snapshot: Snapshot = cockpit.getSnapshot()
      await cockpit.stop()

      const summary = {
        projects: snapshot.projects.length,
        activeProjects: snapshot.projects.filter((p) => p.active).length,
        sessions: snapshot.sessions.length,
        sessionsJoined: snapshot.sessions.filter((s) => s.projectId !== null).length,
        projectsWithNotes: snapshot.projects.filter((p) => p.notes.length > 0).length,
        projectsFailed: snapshot.projects.filter((p) => p.local.state === 'failed').length,
        emits,
        wallMs
      }
      console.log(`REAL ${JSON.stringify(summary)}`)
      expect(snapshot.reading).toBe(false)
      expect(snapshot.fromDisk).toBe(false)
      expect(snapshot.tools.glab).toBeNull()
    } finally {
      await rm(storeDirectory, { recursive: true, force: true })
    }
  })
})
