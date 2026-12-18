import { describe, expect, it } from 'vitest'
import { CLASS_LABEL } from './reasons'

describe('shared', () => {
  it('names the four classes as the glossary does', () => {
    expect(CLASS_LABEL).toEqual({
      pending: 'Pending',
      safe: 'Safe to clean',
      review: 'Needs a look',
      keep: 'Keep',
    })
  })
})
