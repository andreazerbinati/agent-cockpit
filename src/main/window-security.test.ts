import { describe, expect, it, vi } from 'vitest'
import { blockNavigation, denyAllPermissions } from './window-security'

type Loose = (...args: unknown[]) => unknown

describe('denyAllPermissions', () => {
  it('denies every request and every check', () => {
    let request: Loose | undefined
    let check: Loose | undefined
    denyAllPermissions({
      setPermissionRequestHandler: (handler: unknown) => {
        request = handler as Loose
      },
      setPermissionCheckHandler: (handler: unknown) => {
        check = handler as Loose
      }
    } as never)
    expect(request).toBeDefined()
    expect(check).toBeDefined()
    for (const permission of ['media', 'notifications', 'clipboard-read', 'geolocation', 'openExternal']) {
      const callback = vi.fn()
      request?.({}, permission, callback, {})
      expect(callback).toHaveBeenCalledTimes(1)
      expect(callback).toHaveBeenCalledWith(false)
      expect(check?.({}, permission, 'file://', {})).toBe(false)
    }
  })
})

describe('blockNavigation', () => {
  it('cancels the navigation of the main frame and of subframes, and denies new windows', () => {
    const listeners = new Map<string, Loose>()
    let openHandler: Loose | undefined
    blockNavigation({
      on: (event: string, listener: Loose) => {
        listeners.set(event, listener)
      },
      setWindowOpenHandler: (handler: Loose) => {
        openHandler = handler
      }
    } as never)
    expect([...listeners.keys()].sort()).toEqual(['will-frame-navigate', 'will-navigate'])
    for (const listener of listeners.values()) {
      const preventDefault = vi.fn()
      listener({ preventDefault })
      expect(preventDefault).toHaveBeenCalledTimes(1)
    }
    expect(openHandler?.()).toEqual({ action: 'deny' })
  })
})
