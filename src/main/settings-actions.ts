// What the settings page can ask for. The window never supplies a folder: a path that is written
// comes from the system folder dialog or from the settings already in effect.
import { access } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { AutoFetchMinutes, BranchRules, OpenApplications, ScanOptions, SettingsView } from '@shared/settings'
import { SettingsRejectedError, type LoadedSettings, type SettingsStore } from './settings'

export interface SettingsActionsDeps {
  store: SettingsStore
  /** The system folder dialog; `index.ts` binds it to the window. */
  showOpenDialog(options: {
    title: string
    /** Shown inside the dialog on macOS, which shows no title. */
    message?: string
    properties: Array<'openDirectory' | 'multiSelections' | 'createDirectory'>
  }): Promise<{ canceled: boolean; filePaths: string[] }>
  shell: { showItemInFolder(path: string): void }
  /** Called after every written change that the cockpit must apply: every one but that of the applications. */
  onChanged(): void
  /** True when the path exists. Defaults to an `access` check. */
  exists?(path: string): Promise<boolean>
}

export interface SettingsActions {
  get(): Promise<SettingsView>
  addScanFolders(): Promise<SettingsView>
  removeScanFolder(path: string): Promise<SettingsView>
  setScanOptions(options: ScanOptions): Promise<SettingsView>
  chooseKnowledgeFolder(): Promise<SettingsView>
  setBranchRules(rules: BranchRules): Promise<SettingsView>
  setAutoFetchMinutes(minutes: AutoFetchMinutes): Promise<SettingsView>
  setApplications(applications: OpenApplications): Promise<SettingsView>
  showSettingsFile(): Promise<void>
}

function defaultExists(path: string): Promise<boolean> {
  return access(path).then(() => true, () => false)
}

export function createSettingsActions(deps: SettingsActionsDeps): SettingsActions {
  const { store } = deps
  const exists = deps.exists ?? defaultExists
  /** Settles when the last change asked for is finished; never rejects. */
  let lastChange: Promise<unknown> = Promise.resolve()

  const toView = (loaded: LoadedSettings): SettingsView => ({ file: store.file, ...loaded })

  /**
   * Runs `write` on the settings in effect, after the changes already asked for: a change starts from
   * the result of the previous one, so none undoes another. `write` gives null when there is nothing
   * to change. A dialog is always answered before this is called, so an open one blocks no change.
   * `notify` is false for a change that needs no new read.
   */
  function change(
    write: (current: LoadedSettings) => Promise<LoadedSettings> | null,
    notify = true
  ): Promise<SettingsView> {
    const result = lastChange.then(async () => {
      const current = await store.load()
      const writing = write(current)
      if (writing === null) return toView(current)
      const changed = await writing
      if (notify) deps.onChanged()
      return toView(changed)
    })
    lastChange = result.catch(() => undefined)
    return result
  }

  /** The folders chosen in the dialog; empty when it is cancelled. */
  async function chooseFolders(
    title: string,
    properties: Parameters<SettingsActionsDeps['showOpenDialog']>[0]['properties']
  ): Promise<string[]> {
    const { canceled, filePaths } = await deps.showOpenDialog({ title, message: title, properties })
    return canceled ? [] : filePaths
  }

  return {
    async get() {
      return toView(await store.load())
    },

    async addScanFolders() {
      const chosen = await chooseFolders('Choose the folders to scan', [
        'openDirectory',
        'multiSelections',
        'createDirectory'
      ])
      // The default folder is written too when the file names none: otherwise adding one would lose it.
      return change(({ folders }) =>
        chosen.every((path) => folders.includes(resolve(path))) ? null : store.setFolders([...folders, ...chosen])
      )
    },

    removeScanFolder(path) {
      return change(({ folders }) => {
        if (!folders.includes(path)) throw new SettingsRejectedError('Not a scanned folder')
        return store.setFolders(folders.filter((folder) => folder !== path))
      })
    },

    setScanOptions(options) {
      return change(() => store.setScanOptions(options))
    },

    async chooseKnowledgeFolder() {
      const [chosen] = await chooseFolders('Choose the knowledge folder', ['openDirectory', 'createDirectory'])
      return change(({ knowledgeFolder }) =>
        chosen === undefined || resolve(chosen) === knowledgeFolder ? null : store.setKnowledgeFolder(chosen)
      )
    },

    setBranchRules(rules) {
      return change(() => store.setBranchRules(rules))
    },

    setAutoFetchMinutes(minutes) {
      return change(() => store.setAutoFetchMinutes(minutes))
    },

    setApplications(applications) {
      // `open.ts` reads the file each time it opens something.
      return change(() => store.setApplications(applications), false)
    },

    async showSettingsFile() {
      deps.shell.showItemInFolder((await exists(store.file)) ? store.file : dirname(store.file))
    }
  }
}
