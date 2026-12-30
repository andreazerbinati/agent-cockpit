// The programs the updates of the skills start: the command line of the `skills` package, to check and
// to update, and `git clone` into a temporary folder. Only the update writes to the skills; nothing
// writes to a repository of the developer.
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, dirname } from 'node:path'
import { gitEnvironment, HARDENING_OPTIONS, TOOL_FOLDERS } from '../scan/git/runner'

const CHECK_TIMEOUT_MS = 120_000
const UPDATE_TIMEOUT_MS = 300_000
const CLONE_TIMEOUT_MS = 60_000
/** With these the package would read GitHub as the developer: a repository it cannot read is cloned instead. */
const TOKEN_VARIABLES = ['GITHUB_TOKEN', 'GH_TOKEN']
const MAX_BUFFER = 16 * 1024 * 1024

export interface SkillsOutput {
  stdout: string
  stderr: string
  timedOut: boolean
}

/**
 * No prompt, no telemetry, no token of the parent process, and the git of the cockpit first: an app
 * started from the Finder may find none.
 */
export function skillsEnvironment(base: NodeJS.ProcessEnv, gitPath: string | null): NodeJS.ProcessEnv {
  const folders = [...(gitPath === null ? [] : [dirname(gitPath)]), base['PATH'] ?? '', ...TOOL_FOLDERS]
  const inherited = Object.entries(gitEnvironment(base)).filter(([name]) => !TOKEN_VARIABLES.includes(name))
  return {
    ...Object.fromEntries(inherited),
    PATH: folders.filter((folder) => folder !== '').join(delimiter),
    // The executable is Electron, which is Node.js only when it is told to.
    ELECTRON_RUN_AS_NODE: '1',
    DO_NOT_TRACK: '1',
    DISABLE_TELEMETRY: '1'
  }
}

function runSkills(args: readonly string[], env: NodeJS.ProcessEnv, timeout: number): Promise<SkillsOutput> {
  const cli = createRequire(import.meta.url).resolve('skills/bin/cli.mjs')
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [cli, ...args],
      // Not a project folder: the package would read its configuration.
      { env, cwd: tmpdir(), timeout, maxBuffer: MAX_BUFFER, encoding: 'utf8' },
      // The exit code is 1 also when there is an update or one skill failed: only the output tells.
      (error, stdout, stderr) => resolve({ stdout, stderr: stderr || (error?.message ?? ''), timedOut: error?.killed === true })
    )
    child.stdin?.end()
  })
}

// Checking and updating are only in the command line of the package, not in its library.

/** Compares the installed skills with their repositories. It writes nothing. */
export function runCheck(env: NodeJS.ProcessEnv): Promise<SkillsOutput> {
  return runSkills(['check', '--global', '--json'], env, CHECK_TIMEOUT_MS)
}

/** Installs the latest version of these skills over the current one, whatever changes it has. */
export function runUpdate(names: readonly string[], env: NodeJS.ProcessEnv): Promise<SkillsOutput> {
  // With no name the package would update every skill, and a name with a dash would be an option.
  if (names.length === 0 || names.some((name) => !/^[^-\s]/.test(name))) {
    return Promise.reject(new Error('not the names of installed skills'))
  }
  return runSkills(['update', ...names, '--global', '--yes', '--json'], env, UPDATE_TIMEOUT_MS)
}

/** Clones the last commit into `target`; false when it cannot. */
export function cloneLatest(
  gitPath: string,
  { url, ref }: { url: string; ref: string | null },
  target: string,
  env: NodeJS.ProcessEnv
): Promise<boolean> {
  const branch = ref === null ? [] : [`--branch=${ref}`]
  const args = [...HARDENING_OPTIONS, 'clone', '--quiet', '--depth=1', '--no-tags', ...branch, '--', url, target]
  return new Promise((resolve) => {
    const child = execFile(gitPath, args, { env, timeout: CLONE_TIMEOUT_MS }, (error) => resolve(error === null))
    child.stdin?.end()
  })
}
