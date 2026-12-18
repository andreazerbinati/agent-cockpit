// The restrictions of the one window: it never asks for a permission, never leaves its own page and
// never opens another window. Kept apart from `index.ts` so that tests need no running Electron.
import type { Session, WebContents } from 'electron'

/** Denies every permission request (camera, notifications, clipboard, ...) and every permission check. */
export function denyAllPermissions(session: Pick<Session, 'setPermissionRequestHandler' | 'setPermissionCheckHandler'>): void {
  session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false)
  })
  session.setPermissionCheckHandler(() => false)
}

/** Blocks navigation of every frame, the main one included, and every new window. */
export function blockNavigation(contents: Pick<WebContents, 'on' | 'setWindowOpenHandler'>): void {
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.on('will-frame-navigate', (event) => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
}
