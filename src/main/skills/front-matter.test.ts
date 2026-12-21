import { describe, expect, it } from 'vitest'
import { allowsImplicitInvocation, isFalse, isTrue, readFrontMatter } from './front-matter'

function fm(body: string): Map<string, string> {
  const result = readFrontMatter(`---\n${body}\n---\n\n# Title\n`)
  if (result === null) throw new Error('No front matter was read')
  return result
}

describe('readFrontMatter', () => {
  it('returns null without a front matter', () => {
    expect(readFrontMatter('# Title\n\nname: x\n')).toBeNull()
    expect(readFrontMatter('---\nname: x\nnever closed\n')).toBeNull()
    expect(readFrontMatter('')).toBeNull()
  })

  it('reads plain scalars and ignores what follows the front matter', () => {
    const result = readFrontMatter('---\nname: tdd\ndescription: Test first.\n---\nname: body\n')
    expect(result?.get('name')).toBe('tdd')
    expect(result?.get('description')).toBe('Test first.')
  })

  it('accepts a byte order mark and Windows line ends', () => {
    expect(readFrontMatter('\uFEFF---\r\nname: a\r\n---\r\n')?.get('name')).toBe('a')
  })

  it('removes the quotes of quoted scalars and their escapes', () => {
    expect(fm('description: "Says \\"hi\\": now"').get('description')).toBe('Says "hi": now')
    expect(fm("description: 'It''s here'").get('description')).toBe("It's here")
    expect(fm('name: "imagegen"').get('name')).toBe('imagegen')
  })

  it('joins a quoted scalar written on several lines', () => {
    expect(fm('description: "First part\n  second part"\nname: a').get('description')).toBe('First part second part')
  })

  it('joins folded and literal block scalars into one line', () => {
    expect(fm('description: >-\n  First line\n  second line\n\n  third\nname: a').get('description')).toBe(
      'First line second line third'
    )
    expect(fm('description: |\n  One\n  Two').get('description')).toBe('One Two')
  })

  it('joins a plain scalar that continues on indented lines', () => {
    expect(fm('description: First\n  second\nname: a').get('description')).toBe('First second')
    expect(fm('description:\n  Starts below\n  and goes on').get('description')).toBe('Starts below and goes on')
  })

  it('drops a trailing comment of a plain scalar', () => {
    expect(fm('disable-model-invocation: true # manual only').get('disable-model-invocation')).toBe('true')
  })

  it('skips nested maps and lists, and reads the key after them', () => {
    const result = fm('metadata:\n  short-description: Short\nallowed-tools:\n  - Read\nname: after')
    expect(result.has('metadata')).toBe(false)
    expect(result.has('allowed-tools')).toBe(false)
    expect(result.has('short-description')).toBe(false)
    expect(result.get('name')).toBe('after')
  })
})

describe('isTrue and isFalse', () => {
  it('read YAML booleans in any letter case and nothing else', () => {
    expect(isTrue('true')).toBe(true)
    expect(isTrue('True')).toBe(true)
    expect(isTrue('yes')).toBe(false)
    expect(isTrue(undefined)).toBe(false)
    expect(isFalse('FALSE')).toBe(true)
    expect(isFalse('')).toBe(false)
    expect(isFalse(undefined)).toBe(false)
  })
})

describe('allowsImplicitInvocation', () => {
  it('defaults to true', () => {
    expect(allowsImplicitInvocation('')).toBe(true)
    expect(allowsImplicitInvocation('interface:\n  display_name: "X"\n')).toBe(true)
    expect(allowsImplicitInvocation('policy:\n  allow_implicit_invocation: true\n')).toBe(true)
  })

  it('is false only for an explicit false under policy', () => {
    expect(allowsImplicitInvocation('interface:\n  display_name: "X"\n\npolicy:\n  allow_implicit_invocation: false\n')).toBe(false)
    expect(allowsImplicitInvocation('policy:\n  # why\n  allow_implicit_invocation: False # explicit only\n')).toBe(false)
    expect(allowsImplicitInvocation('other:\n  allow_implicit_invocation: false\n')).toBe(true)
    expect(allowsImplicitInvocation('policy:\n  x: 1\ninterface:\n  allow_implicit_invocation: false\n')).toBe(true)
  })
})
