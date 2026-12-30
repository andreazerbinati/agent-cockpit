import type { Millis } from './model'

/** The agentic tools whose skill folders the cockpit reads. */
export type SkillAgent = 'claude' | 'cursor' | 'codex'

export const SKILL_AGENTS: readonly SkillAgent[] = ['claude', 'cursor', 'codex']

export const AGENT_LABEL: Record<SkillAgent, string> = {
  claude: 'Claude Code',
  cursor: 'Cursor',
  codex: 'Codex'
}

/**
 * Glossary "Skill scope": where the agent finds the skill.
 * - `personal`: the developer's own folder of the agent (`~/.claude/skills`, `~/.cursor/skills`,
 *   `~/.codex/skills`, and for Codex `~/.agents/skills`).
 * - `project`: a folder of a project of the perimeter (`.claude/skills`, `.cursor/skills`, and for
 *   Codex `.agents/skills`).
 * - `account`: synced from the developer's Claude account (`~/.claude/skills/synced`).
 * - `plugin`: part of a Claude Code plugin on disk (`~/.claude/plugins/synced`).
 * - `built-in`: shipped and managed by the agent (`~/.cursor/skills-cursor`, `~/.codex/skills/.system`).
 */
export type SkillScope = 'personal' | 'project' | 'account' | 'plugin' | 'built-in'

export const SKILL_SCOPES: readonly SkillScope[] = ['personal', 'project', 'account', 'plugin', 'built-in']

/**
 * Glossary "Skill invocation": who can start the skill.
 * - `auto`: the agent may start it by itself when its description fits the task; the developer can too.
 * - `manual`: only the developer, by naming it.
 * - `agent-only`: only the agent; the developer cannot name it (Claude Code's `user-invocable: false`).
 */
export type SkillInvocation = 'auto' | 'manual' | 'agent-only'

/** Glossary "Skill use": what Claude Code has recorded about the times a skill was started. */
export interface SkillUsage {
  /** Uses in all, whoever started the skill. */
  count: number
  lastUsedAt: Millis
}

/** Glossary "Skill": one skill folder as one agent finds it. */
export interface Skill {
  /** `<agent>:<path>`; unique in a read. */
  id: string
  agent: SkillAgent
  scope: SkillScope
  /** `name` of the front matter of `SKILL.md`; the folder name when absent. */
  name: string
  /** `description` of the front matter with whitespace collapsed; null when absent. */
  description: string | null
  invocation: SkillInvocation
  /** Absolute path of the skill folder where the agent finds it; it may be a symbolic link. */
  path: string
  /** True when `path` itself is a symbolic link. */
  isLink: boolean
  /** Real path of the skill folder: the same for the skills that are one folder on disk. */
  folder: string
  /** Name of the project (scope `project`); null otherwise. */
  project: string | null
  /** Id of that project; null otherwise. */
  projectId: string | null
  /** Name of the plugin (scope `plugin`); null otherwise. */
  plugin: string | null
  /**
   * The repository the skills lock file (`~/.agents/.skill-lock.json`) says the folder was installed
   * from, e.g. `mattpocock/skills`; null when the folder is not in the lock file.
   */
  installedFrom: string | null
  /** When `SKILL.md` was last modified. */
  updatedAt: Millis
  /** Null when no use is recorded; always null for Cursor and Codex, whose uses are not read. */
  usage: SkillUsage | null
}

/** Stable codes; `path` is the folder or link the warning is about. Never file text. */
export interface SkillWarning {
  /**
   * - `broken-link`: a symbolic link in a skills folder whose target is gone.
   * - `no-skill-file`: a folder in a personal or project skills folder with no `SKILL.md`.
   * - `unreadable-file`: `SKILL.md` could not be read.
   * - `no-description`: `SKILL.md` has no `description` in its front matter.
   */
  code: 'broken-link' | 'no-skill-file' | 'unreadable-file' | 'no-description'
  agent: SkillAgent
  path: string
}

export interface SkillsRead {
  /** By agent (the order of `SKILL_AGENTS`), then scope (the order of `SKILL_SCOPES`), then name. */
  skills: Skill[]
  readAt: Millis
  warnings: SkillWarning[]
}
