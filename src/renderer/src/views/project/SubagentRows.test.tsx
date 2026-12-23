import { describe, expect, it } from 'vitest'
import { makeSubagent } from '../../mock/factories'
import { subagentLevels } from './SubagentRows'

describe('subagentLevels', () => {
  it('indents a subagent one step more than its starter', () => {
    const levels = subagentLevels([
      makeSubagent({ id: 'root' }),
      makeSubagent({ id: 'child', parentId: 'root', depth: 2 }),
      makeSubagent({ id: 'grandchild', parentId: 'child', depth: 3 }),
      makeSubagent({ id: 'other' })
    ])
    expect([...levels]).toEqual([
      ['root', 0],
      ['child', 1],
      ['grandchild', 2],
      ['other', 0]
    ])
  })

  it('does not indent a subagent whose starter is not in the list', () => {
    expect(subagentLevels([makeSubagent({ id: 'orphan', parentId: 'finished', depth: 2 })]).get('orphan')).toBe(0)
  })
})
