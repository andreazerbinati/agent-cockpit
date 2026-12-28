import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSettingsStore, SettingsRejectedError, type SettingsStore } from './settings'
import { createSettingsActions, type SettingsActions, type SettingsActionsDeps } from './settings-actions'

const HOME = '/Users/alex'

let directory: string
let file: string
let store: SettingsStore
let actions: SettingsActions
const showOpenDialog = vi.fn<SettingsActionsDeps['showOpenDialog']>()
const showItemInFolder = vi.fn<(path: string) => void>()
const onChanged = vi.fn<() => void>()

/** The content of the file; null when there is none. */
const written = (): Promise<Record<string, unknown> | null> =>
  readFile(file, 'utf8').then((text) => JSON.parse(text) as Record<string, unknown>, () => null)
const write = (content: unknown): Promise<void> => writeFile(file, JSON.stringify(content))
const choose = (...filePaths: string[]): void => {
  showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths })
}

beforeEach(async () => {
  vi.resetAllMocks()
  directory = await mkdtemp(join(tmpdir(), 'cockpit-settings-actions-'))
  file = join(directory, 'settings.json')
  store = createSettingsStore({ file, home: HOME, isDirectory: () => Promise.resolve(true) })
  actions = createSettingsActions({ store, showOpenDialog, shell: { showItemInFolder }, onChanged })
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('get', () => {
  it('gives what the store loaded and the path of the file', async () => {
    await write({ scan: { folders: ['/a'], maxDepth: 99 } })
    expect(await actions.get()).toEqual({ file, ...(await store.load()) })
    expect(await actions.get()).toMatchObject({ folders: ['/a'], foldersFromFile: true, warnings: ['invalid-depth'] })
    expect(onChanged).not.toHaveBeenCalled()
  })
})

describe('addScanFolders', () => {
  it('adds the chosen folders after the current ones', async () => {
    await write({ scan: { folders: ['/a'] }, editorApp: 'Zed' })
    choose('/b', '/a', '/c/')
    const view = await actions.addScanFolders()
    expect(view.folders).toEqual(['/a', '/b', '/c'])
    expect(view.file).toBe(file)
    expect(await written()).toEqual({ scan: { folders: ['/a', '/b', '/c'] }, editorApp: 'Zed' })
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(showOpenDialog).toHaveBeenCalledExactlyOnceWith({
      title: 'Choose the folders to scan',
      message: 'Choose the folders to scan',
      properties: ['openDirectory', 'multiSelections', 'createDirectory']
    })
  })

  it('writes the default folder too when the file names none', async () => {
    choose('/b')
    const view = await actions.addScanFolders()
    expect(view).toMatchObject({ folders: ['/Users/alex/dev', '/b'], foldersFromFile: true })
  })

  it.each([
    ['the dialog is cancelled', { canceled: true, filePaths: [] }],
    ['the dialog is cancelled but gives paths', { canceled: true, filePaths: ['/b'] }],
    ['nothing is chosen', { canceled: false, filePaths: [] }],
    ['every chosen folder is already scanned', { canceled: false, filePaths: ['/Users/alex/dev/'] }]
  ])('writes nothing when %s', async (_name, answer) => {
    showOpenDialog.mockResolvedValueOnce(answer)
    expect(await actions.addScanFolders()).toEqual(await actions.get())
    expect(await written()).toBeNull()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('rejects what the store refuses, without calling onChanged', async () => {
    choose('relative')
    await expect(actions.addScanFolders()).rejects.toThrow(SettingsRejectedError)
    expect(await written()).toBeNull()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('starts from the folders in effect when the dialog closes, and an open dialog blocks no other change', async () => {
    await write({ scan: { folders: ['/a', '/b'] } })
    let answer: (value: { canceled: boolean; filePaths: string[] }) => void = () => undefined
    showOpenDialog.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      })
    )
    const adding = actions.addScanFolders()
    expect((await actions.removeScanFolder('/a')).folders).toEqual(['/b'])
    answer({ canceled: false, filePaths: ['/c'] })
    expect((await adding).folders).toEqual(['/b', '/c'])
  })
})

describe('removeScanFolder', () => {
  it('writes the list without the folder, down to the empty one', async () => {
    await write({ scan: { folders: ['/a', '/b'] } })
    expect((await actions.removeScanFolder('/a')).folders).toEqual(['/b'])
    expect(await actions.removeScanFolder('/b')).toMatchObject({ folders: [], foldersFromFile: true })
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  it('removes the default folder', async () => {
    expect(await actions.removeScanFolder('/Users/alex/dev')).toMatchObject({ folders: [], foldersFromFile: true })
  })

  it.each(['/c', '/a/', '/a/x', '/'])('rejects %s, which is not exactly a scanned folder', async (path) => {
    await write({ scan: { folders: ['/a'] } })
    await expect(actions.removeScanFolder(path)).rejects.toThrow(new SettingsRejectedError('Not a scanned folder'))
    expect(await written()).toEqual({ scan: { folders: ['/a'] } })
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('keeps both of two changes made together', async () => {
    await write({ scan: { folders: ['/a', '/b', '/c'] } })
    await Promise.all([actions.removeScanFolder('/a'), actions.removeScanFolder('/b')])
    expect((await actions.get()).folders).toEqual(['/c'])
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  it('still applies a change asked for after one that is rejected', async () => {
    await write({ scan: { folders: ['/a', '/b'] } })
    const rejected = actions.removeScanFolder('/nope')
    const removed = actions.removeScanFolder('/a')
    await expect(rejected).rejects.toThrow('Not a scanned folder')
    expect((await removed).folders).toEqual(['/b'])
    expect(onChanged).toHaveBeenCalledTimes(1)
  })
})

describe('setScanOptions', () => {
  it('writes the options', async () => {
    expect(await actions.setScanOptions({ maxDepth: 2, exclude: ['old'] })).toMatchObject({ maxDepth: 2, exclude: ['old'] })
    expect(await written()).toEqual({ scan: { maxDepth: 2, exclude: ['old'] } })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('rejects values the store refuses', async () => {
    await expect(actions.setScanOptions({ maxDepth: 0, exclude: [] })).rejects.toThrow(SettingsRejectedError)
    await expect(actions.setScanOptions({ maxDepth: 2, exclude: ['a/b'] })).rejects.toThrow(SettingsRejectedError)
    expect(await written()).toBeNull()
    expect(onChanged).not.toHaveBeenCalled()
  })
})

describe('setBranchRules', () => {
  const rules = { longLivedNames: ['trunk'], longLivedPrefixes: ['rel-'], staleDays: 30, recentDays: 1 }

  it('writes the rules and has the projects read again', async () => {
    expect((await actions.setBranchRules(rules)).branches).toEqual(rules)
    expect(await written()).toEqual({ branches: rules })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('rejects values the store refuses', async () => {
    await expect(actions.setBranchRules({ ...rules, staleDays: -1 })).rejects.toThrow(SettingsRejectedError)
    expect(await written()).toBeNull()
    expect(onChanged).not.toHaveBeenCalled()
  })
})

describe('setAutoFetchMinutes', () => {
  it('writes the interval and tells the cockpit', async () => {
    expect((await actions.setAutoFetchMinutes(60)).autoFetchMinutes).toBe(60)
    expect(await written()).toEqual({ autoFetchMinutes: 60 })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })
})

describe('setApplications', () => {
  it('writes the applications without a new read', async () => {
    const applications = { editorApp: 'Zed', terminalApp: 'Ghostty' }
    expect((await actions.setApplications(applications)).applications).toEqual(applications)
    expect(await written()).toEqual(applications)
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('rejects a path', async () => {
    await expect(actions.setApplications({ editorApp: '/bin/sh', terminalApp: 'iTerm' })).rejects.toThrow(
      SettingsRejectedError
    )
    expect(await written()).toBeNull()
  })
})

describe('chooseKnowledgeFolder', () => {
  it('writes the chosen folder', async () => {
    choose('/notes')
    expect((await actions.chooseKnowledgeFolder()).knowledgeFolder).toBe('/notes')
    expect(await written()).toEqual({ knowledgeFolder: '/notes' })
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(showOpenDialog).toHaveBeenCalledExactlyOnceWith({
      title: 'Choose the knowledge folder',
      message: 'Choose the knowledge folder',
      properties: ['openDirectory', 'createDirectory']
    })
  })

  it.each([
    ['the dialog is cancelled', { canceled: true, filePaths: [] }],
    ['the same folder is chosen', { canceled: false, filePaths: ['/Users/alex/dev/knowledge'] }],
    ['the same folder is chosen with a trailing slash', { canceled: false, filePaths: ['/Users/alex/dev/knowledge/'] }]
  ])('writes nothing when %s', async (_name, answer) => {
    showOpenDialog.mockResolvedValueOnce(answer)
    expect((await actions.chooseKnowledgeFolder()).knowledgeFolder).toBe('/Users/alex/dev/knowledge')
    expect(await written()).toBeNull()
    expect(onChanged).not.toHaveBeenCalled()
  })
})

describe('showSettingsFile', () => {
  it('shows the folder while the file does not exist, then the file', async () => {
    await actions.showSettingsFile()
    expect(showItemInFolder).toHaveBeenLastCalledWith(directory)
    await write({})
    await actions.showSettingsFile()
    expect(showItemInFolder).toHaveBeenLastCalledWith(file)
  })
})
