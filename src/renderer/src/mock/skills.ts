import type { Millis } from '@shared/model'
import type { Skill, SkillsRead, SkillUsage } from '@shared/skills'
import { HOME, ROOT } from './factories'

const DAY = 24 * 3_600_000

/** A skill with sensible defaults: a personal Claude Code skill the agent may start by itself. */
export function makeSkill(overrides: Partial<Skill> & { name: string }): Skill {
  const agent = overrides.agent ?? 'claude'
  const folder = { claude: '.claude/skills', cursor: '.cursor/skills', codex: '.agents/skills' }[agent]
  const path = overrides.path ?? `${HOME}/${folder}/${overrides.name}`
  return {
    id: `${agent}:${path}`,
    agent,
    scope: 'personal',
    description: `Does the work of ${overrides.name}.`,
    invocation: 'auto',
    path,
    isLink: false,
    folder: path,
    project: null,
    projectId: null,
    plugin: null,
    installedFrom: null,
    updatedAt: 0,
    usage: null,
    ...overrides
  }
}

/** Invented skills: every agent, scope and invocation, a long description, one with none, two warnings. */
export function createMockSkills(now: Millis): SkillsRead {
  const ago = (days: number): Millis => now - days * DAY
  const used = (count: number, lastDaysAgo: number): SkillUsage => ({ count, lastUsedAt: ago(lastDaysAgo) })
  const store = `${HOME}/.agents/skills`
  const plugin = `${HOME}/.claude/plugins/synced/acct/field-notes/skills`
  const skills: Skill[] = [
    makeSkill({
      name: 'release-notes',
      description:
        'Writes the release notes of a version from the merged merge requests, grouped by area and with the breaking changes first. Use when the developer says "release notes", "changelog", "what changed since the last tag", or asks to prepare a release.',
      updatedAt: ago(2),
      usage: used(14, 1)
    }),
    makeSkill({ name: 'tidy-branches', description: 'Reports the branches whose work is merged and removes them after a confirmation.', invocation: 'manual', updatedAt: ago(9), usage: used(5, 6) }),
    makeSkill({ name: 'draft-only', description: null, updatedAt: ago(1) }),
    makeSkill({ name: 'test-first', description: 'Red, green, refactor. Use when building a feature or fixing a bug test-first.', installedFrom: 'harbor-labs/skills', isLink: true, folder: `${store}/test-first`, updatedAt: ago(31), usage: used(20, 22) }),
    makeSkill({ name: 'grill', description: 'Asks hard questions about a plan until it holds.', invocation: 'manual', installedFrom: 'harbor-labs/skills', isLink: true, folder: `${store}/grill`, updatedAt: ago(31) }),
    makeSkill({ name: 'house-style', description: 'Rules loaded when writing documentation; not something to ask for.', invocation: 'agent-only', updatedAt: ago(70), usage: used(2, 48) }),
    makeSkill({ name: 'api-review', scope: 'project', project: 'tern-api', projectId: `${ROOT}/tern-api`, path: `${ROOT}/tern-api/.claude/skills/api-review`, description: 'Reviews a change of the public API against the versioning rules of the project.', updatedAt: ago(12) }),
    makeSkill({ name: 'pdf', scope: 'account', path: `${HOME}/.claude/skills/synced/acct/pdf`, description: 'Reads, merges, splits and fills PDF files.', updatedAt: ago(26), usage: used(1, 120) }),
    makeSkill({ name: 'spreadsheets', scope: 'account', path: `${HOME}/.claude/skills/synced/acct/spreadsheets`, description: 'Opens, edits and creates spreadsheet files.', updatedAt: ago(26) }),
    makeSkill({ name: 'field-report', scope: 'plugin', plugin: 'field-notes', path: `${plugin}/field-report`, description: 'Turns the notes of an investigation into a report.', updatedAt: ago(45), usage: used(4, 3) }),
    makeSkill({ name: 'handoff', scope: 'plugin', plugin: 'field-notes', path: `${plugin}/handoff`, description: 'Writes what the next session needs to continue.', invocation: 'manual', updatedAt: ago(45) }),

    makeSkill({ agent: 'cursor', name: 'add-icon', description: 'Adds an icon to the design system from an SVG file.', invocation: 'manual', updatedAt: ago(180) }),
    makeSkill({ agent: 'cursor', name: 'qa-pass', scope: 'project', project: 'tern-web', projectId: `${ROOT}/tern-web`, path: `${ROOT}/tern-web/.cursor/skills/qa-pass`, description: 'Walks the checklist of a front-end change before review.', updatedAt: ago(200) }),
    makeSkill({ agent: 'cursor', name: 'create-rule', scope: 'built-in', path: `${HOME}/.cursor/skills-cursor/create-rule`, description: 'Creates a rule file for the project.', updatedAt: ago(68) }),
    makeSkill({ agent: 'cursor', name: 'canvas', scope: 'built-in', path: `${HOME}/.cursor/skills-cursor/canvas`, description: 'Draws a diagram on a canvas.', invocation: 'manual', updatedAt: ago(68) }),

    makeSkill({ agent: 'codex', name: 'test-first', path: `${store}/test-first`, description: 'Red, green, refactor. Use when building a feature or fixing a bug test-first.', installedFrom: 'harbor-labs/skills', updatedAt: ago(31) }),
    makeSkill({ agent: 'codex', name: 'grill', path: `${store}/grill`, description: 'Asks hard questions about a plan until it holds.', installedFrom: 'harbor-labs/skills', updatedAt: ago(31) }),
    makeSkill({ agent: 'codex', name: 'image-maker', scope: 'built-in', path: `${HOME}/.codex/skills/.system/image-maker`, description: 'Generates or edits raster images.', updatedAt: ago(220) })
  ]
  return {
    skills,
    readAt: now,
    warnings: [
      { code: 'no-description', agent: 'claude', path: `${HOME}/.claude/skills/draft-only/SKILL.md` },
      { code: 'broken-link', agent: 'claude', path: `${HOME}/.claude/skills/old-flow` }
    ]
  }
}
