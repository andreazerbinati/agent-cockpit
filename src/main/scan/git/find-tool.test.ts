// The folders `findTool` searches when it is given none. The file system is replaced, so that the
// result does not depend on what is installed on this machine.
import { stat } from 'node:fs/promises'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findTool } from './runner'

vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  stat: vi.fn(),
  access: vi.fn(() => Promise.resolve())
}))

const searched = (): string[] => vi.mocked(stat).mock.calls.map(([path]) => String(path))

describe('findTool without fallback folders given', () => {
  beforeEach(() => {
    vi.mocked(stat).mockReset().mockRejectedValue(new Error('ENOENT'))
  })

  it('searches the PATH and then the usual install folders, in order', async () => {
    expect(await findTool('git', { env: { PATH: '/nix/bin' } })).toBeNull()
    expect(searched()).toEqual(['/nix/bin/git', '/opt/homebrew/bin/git', '/usr/local/bin/git', '/usr/bin/git'])
  })

  it('finds a tool in them when there is no PATH', async () => {
    vi.mocked(stat).mockImplementation((path) =>
      path === '/usr/local/bin/glab'
        ? Promise.resolve({ isFile: () => true } as Awaited<ReturnType<typeof stat>>)
        : Promise.reject(new Error('ENOENT'))
    )
    expect(await findTool('glab', { env: {} })).toBe('/usr/local/bin/glab')
  })
})
