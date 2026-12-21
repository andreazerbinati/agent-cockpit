/**
 * The small part of YAML that skill files use: the top-level scalars of a front matter, and one
 * nested key of Codex's `agents/openai.yaml`. Not a YAML parser: nested maps and lists are skipped.
 */

const KEY = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/
const BLOCK_SCALAR = /^[>|][+-]?\d*$/
const DOUBLE_QUOTED = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/
const SINGLE_QUOTED = /^'((?:[^']|'')*)'\s*(?:#.*)?$/

function isIndented(line: string): boolean {
  return /^[ \t]+\S/.test(line)
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function unescapeDouble(text: string): string {
  return text.replace(/\\(.)/g, (_match, char: string) => (char === 'n' || char === 't' ? ' ' : char))
}

/**
 * The top-level scalars of the front matter at the start of a Markdown file, with whitespace
 * collapsed to single spaces. Null when the file has no front matter.
 */
export function readFrontMatter(text: string): Map<string, string> | null {
  const lines = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r?\n/)
  if (lines[0]?.trimEnd() !== '---') return null
  const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line))
  if (end === -1) return null

  const result = new Map<string, string>()
  let index = 1
  /** The lines under a key: indented or blank, up to the next top-level line. */
  const takeContinuation = (): string[] => {
    const taken: string[] = []
    while (index < end) {
      const line = lines[index] ?? ''
      if (line.trim() !== '' && !isIndented(line)) break
      taken.push(line.trim())
      index++
    }
    return taken
  }

  while (index < end) {
    const match = KEY.exec(lines[index] ?? '')
    index++
    if (!match) continue
    const key = match[1] as string
    const first = (match[2] ?? '').trim()
    const rest = takeContinuation()

    if (BLOCK_SCALAR.test(first)) {
      result.set(key, collapse(rest.join(' ')))
      continue
    }
    if (first === '') {
      // `key:` followed by a nested map or a list is not a scalar.
      const next = rest.find((line) => line !== '') ?? ''
      if (next === '' || next.startsWith('- ') || KEY.test(next)) continue
    }
    const whole = collapse([first, ...rest].join(' '))
    const double = DOUBLE_QUOTED.exec(whole)
    const single = double ? null : SINGLE_QUOTED.exec(whole)
    if (double) result.set(key, unescapeDouble(double[1] ?? ''))
    else if (single) result.set(key, (single[1] ?? '').replace(/''/g, "'"))
    else result.set(key, whole.replace(/\s+#.*$/, ''))
  }
  return result
}

/** True for a YAML `true` in any letter case; anything else, absent included, is false. */
export function isTrue(value: string | undefined): boolean {
  return value !== undefined && /^true$/i.test(value)
}

/** True for a YAML `false` in any letter case; anything else, absent included, is false. */
export function isFalse(value: string | undefined): boolean {
  return value !== undefined && /^false$/i.test(value)
}

/**
 * `policy.allow_implicit_invocation` of a Codex `agents/openai.yaml`. It defaults to true: only an
 * explicit `false` stops Codex from starting the skill by itself.
 */
export function allowsImplicitInvocation(yaml: string): boolean {
  let inPolicy = false
  for (const line of yaml.split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    if (!isIndented(line)) {
      inPolicy = /^policy:\s*(?:#.*)?$/.test(line)
      continue
    }
    if (!inPolicy) continue
    const match = /^\s+allow_implicit_invocation:\s*["']?([A-Za-z]+)["']?\s*(?:#.*)?$/.exec(line)
    if (match) return !/^false$/i.test(match[1] ?? '')
  }
  return true
}
