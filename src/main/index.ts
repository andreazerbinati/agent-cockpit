import { app, BrowserWindow, clipboard, dialog, ipcMain, net, session, shell } from 'electron'
import { join } from 'node:path'
import { CHANNELS } from '@shared/ipc'
import type { Snapshot } from '@shared/model'
import type { SkillsRead } from '@shared/skills'
import { createDefaultCockpit } from './cockpit'
import { isFromMainFrame, registerIpc } from './ipc'
import { createOpener } from './open'
import { findTool } from './scan/git'
import { createSettingsStore } from './settings'
import { createSettingsActions } from './settings-actions'
import { createSkillReader } from './skills'
import { createSkillDeleter } from './skills/delete'
import { createSkillInstaller } from './skills/installer'
import { createSkillUpdateChecker, createSkillUpdater } from './skills/updates'
import { blockNavigation, denyAllPermissions } from './window-security'
import appIcon from '../../resources/icon.png?asset'

let mainWindow: BrowserWindow | null = null
let quitting = false

function createWindow(onFocus: () => void): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'Agent Cockpit',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  blockNavigation(win.webContents)
  win.on('focus', onFocus)
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

async function main(): Promise<void> {
  await app.whenReady()
  // Unpackaged (`electron .`), without this the Dock shows Electron's own icon. The packaged app has
  // its icon in the bundle, and does not contain this file.
  if (!app.isPackaged) app.dock?.setIcon(appIcon)
  denyAllPermissions(session.defaultSession)

  const userData = app.getPath('userData')
  const settingsStore = createSettingsStore({ file: join(userData, 'settings.json') })
  const [gitPath, glabPath, ghPath] = await Promise.all([findTool('git'), findTool('glab'), findTool('gh')])

  const cockpit = createDefaultCockpit({
    gitPath,
    glabPath,
    ghPath,
    settings: { load: () => settingsStore.load() },
    storeDirectory: userData,
    isOnline: () => net.isOnline(),
    emit: (snapshot: Snapshot) => {
      const contents = mainWindow?.webContents
      if (contents && !contents.isDestroyed()) contents.send(CHANNELS.snapshot, snapshot)
    }
  })

  const opener = createOpener({
    shell,
    clipboard,
    getSnapshot: () => cockpit.getSnapshot(),
    getGraph: (projectId, withKept) => cockpit.getGraph(projectId, withKept),
    settingsFile: settingsStore.file
  })

  const settingsActions = createSettingsActions({
    store: settingsStore,
    // Attached to the window when there is one, so that it cannot be lost behind it.
    showOpenDialog: (options) =>
      mainWindow === null ? dialog.showOpenDialog(options) : dialog.showOpenDialog(mainWindow, options),
    shell,
    onChanged: () => void cockpit.applySettings()
  })

  const skillReader = createSkillReader()
  const readSkills = (): Promise<SkillsRead> =>
    skillReader.read(cockpit.getSnapshot().projects.map(({ id, name, path }) => ({ id, name, path })))
  const skillFiles = {
    readSkills: async () => (await readSkills()).skills,
    trash: (path: string) => shell.trashItem(path)
  }
  const skillDeleter = createSkillDeleter({ ...skillFiles, installer: createSkillInstaller() })

  registerIpc({
    ipcMain,
    cockpit,
    opener,
    settings: settingsActions,
    readSkills,
    skillDeleter,
    skillUpdates: { ...createSkillUpdateChecker({ gitPath }), ...createSkillUpdater({ ...skillFiles, gitPath }) },
    isTrustedSender: (event) =>
      mainWindow !== null &&
      !mainWindow.webContents.isDestroyed() &&
      isFromMainFrame(event, mainWindow.webContents)
  })

  mainWindow = createWindow(() => cockpit.onWindowFocus())
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow(() => cockpit.onWindowFocus())
    }
  })
  app.on('before-quit', (event) => {
    if (quitting) return
    quitting = true
    event.preventDefault()
    void cockpit.stop().finally(() => app.quit())
  })

  // With no git the service emits an empty snapshot with `tools.git: null` and reads nothing.
  void cockpit.start()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow === null) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
  app.on('window-all-closed', () => {
    app.quit()
  })
  void main()
}
