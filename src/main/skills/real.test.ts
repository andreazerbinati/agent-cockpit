// Runs the skill reader over the real home folder. Skipped unless COCKPIT_REAL=1.
// Reads files only. Prints counts and warning codes only, never names, paths or descriptions.
import { describe, expect, it } from 'vitest'
import { createSkillReader } from './index'

describe.skipIf(process.env['COCKPIT_REAL'] !== '1')('the skill reader over the real home', () => {
  it('reads the skills of every agent', async () => {
    const started = Date.now()
    const { skills, warnings } = await createSkillReader().read([])
    const counts: Record<string, number> = {}
    for (const skill of skills) {
      const key = `${skill.agent}/${skill.scope}/${skill.invocation}`
      counts[key] = (counts[key] ?? 0) + 1
    }
    const codes: Record<string, number> = {}
    for (const warning of warnings) codes[warning.code] = (codes[warning.code] ?? 0) + 1
    console.info({
      ms: Date.now() - started,
      skills: skills.length,
      counts,
      installed: skills.filter((s) => s.installedFrom !== null).length,
      used: skills.filter((s) => s.usage !== null).length,
      withoutDescription: skills.filter((s) => s.description === null).length,
      longestDescription: Math.max(0, ...skills.map((s) => s.description?.length ?? 0)),
      warnings: codes
    })
    expect(new Set(skills.map((s) => s.id)).size).toBe(skills.length)
  })
})
