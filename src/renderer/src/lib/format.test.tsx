import { describe, expect, it } from 'vitest'
import { formatAgo, formatDuration, humanizeCode, plural, relativeTo, tildify } from './format'

describe('formatAgo', () => {
  const now = 1_000_000_000_000
  it.each([
    [0, 'just now'],
    [4_000, 'just now'],
    [40_000, '40 s ago'],
    [5 * 60_000, '5 min ago'],
    [2 * 3_600_000, '2 h ago'],
    [3 * 86_400_000, '3 d ago']
  ])('reads %i ms as %s', (elapsed, text) => {
    expect(formatAgo(now - elapsed, now)).toBe(text)
  })

  it('treats a time in the future as just now', () => {
    expect(formatAgo(now + 60_000, now)).toBe('just now')
  })
})

describe('formatDuration', () => {
  it.each([
    [-5_000, '0 s'],
    [40_000, '40 s'],
    [12 * 60_000, '12 min'],
    [2 * 3_600_000, '2 h'],
    [2 * 3_600_000 + 5 * 60_000, '2 h 5 min'],
    [3 * 86_400_000, '3 d']
  ])('reads %i ms as %s', (ms, text) => {
    expect(formatDuration(ms)).toBe(text)
  })
})

describe('paths', () => {
  it('shows the home directory as ~', () => {
    expect(tildify('/Users/alex/dev/api')).toBe('~/dev/api')
    expect(tildify('/home/sam')).toBe('~')
    expect(tildify('/private/tmp/x')).toBe('/private/tmp/x')
  })

  it('shortens a path inside the project', () => {
    expect(relativeTo('/Users/alex/dev/api/.wt/x', '/Users/alex/dev/api')).toBe('.wt/x')
    expect(relativeTo('/Users/alex/dev/api', '/Users/alex/dev/api')).toBe('.')
    expect(relativeTo('/Users/alex/dev/api-wt/x', '/Users/alex/dev/api')).toBe('~/dev/api-wt/x')
  })
})

describe('text helpers', () => {
  it('pluralizes', () => {
    expect(plural(1, 'session')).toBe('1 session')
    expect(plural(3, 'session')).toBe('3 sessions')
    expect(plural(2, 'stash', 'stashes')).toBe('2 stashes')
  })

  it('turns a code into words', () => {
    expect(humanizeCode('merge-requests-unavailable')).toBe('Merge requests unavailable')
  })
})
