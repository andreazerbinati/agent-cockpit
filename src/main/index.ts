import { app, BrowserWindow, clipboard, ipcMain, session, shell } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CHANNELS } from '@shared/ipc'
import type { Snapshot } from '@shared/model'
import { createDefaultCockpit } from './cockpit'
import { isFromMainFrame, registerIpc } from './ipc'
import { createOpener } from './open'
import { findTool } from './scan/git'
import { createSkillReader } from './skills'
import { blockNavigation, denyAllPermissions } from './window-security'
import appIcon from '../../resources/icon.png?asset'

const PERIMETER_ROOT = join(homedir(), 'dev')
const PERIMETER_DEPTH = 5
const KNOWLEDGE_ROOT = join(PERIMETER_ROOT, 'knowledge')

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
  // The app runs unpackaged (`electron .`), so without this the Dock shows Electron's own icon.
  app.dock?.setIcon(appIcon)
  denyAllPermissions(session.defaultSession)

  const userData = app.getPath('userData')
  const [gitPath, glabPath, ghPath] = await Promise.all([findTool('git'), findTool('glab'), findTool('gh')])

  const cockpit = createDefaultCockpit({
    gitPath,
    glabPath,
    ghPath,
    root: PERIMETER_ROOT,
    maxDepth: PERIMETER_DEPTH,
    digestRoot: KNOWLEDGE_ROOT,
    storeDirectory: userData,
    emit: (snapshot: Snapshot) => {
      const contents = mainWindow?.webContents
      if (contents && !contents.isDestroyed()) contents.send(CHANNELS.snapshot, snapshot)
    }
  })

  const opener = createOpener({
    shell,
    clipboard,
    getSnapshot: () => cockpit.getSnapshot(),
    getGraph: (projectId) => cockpit.getGraph(projectId),
    settingsFile: join(userData, 'settings.json')
  })

  const skillReader = createSkillReader()

  registerIpc({
    ipcMain,
    cockpit,
    opener,
    readSkills: () =>
      skillReader.read(cockpit.getSnapshot().projects.map(({ id, name, path }) => ({ id, name, path }))),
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
