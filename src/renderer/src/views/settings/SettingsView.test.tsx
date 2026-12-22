import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { PerimeterFolder, Snapshot } from '@shared/model'
import { MAX_SCAN_EXCLUDE, type SettingsView as Settings } from '@shared/settings'
import { makeSettings } from '../../mock/factories'
import { testSnapshot } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { SettingsView } from './SettingsView'

const DEV = '/Users/alex/dev'
const WORK = '/Users/alex/work'

function snapshotWith(folders: PerimeterFolder[]): Snapshot {
  return { ...testSnapshot(), perimeter: { folders, maxDepth: 5, fromSettings: true } }
}

interface Setup {
  fake: FakeApi
  settings: Settings
  onBack: ReturnType<typeof vi.fn<() => void>>
  unmount: () => void
}

async function setup(partial: Partial<Settings> = {}, snapshot: Snapshot = testSnapshot()): Promise<Setup> {
  const settings = makeSettings(snapshot, partial)
  const fake = createFakeApi(snapshot, undefined, undefined, settings)
  const onBack = vi.fn<() => void>()
  const { unmount } = renderWithApi(<SettingsView onBack={onBack} />, fake)
  await screen.findByRole('heading', { name: 'Scanned folders' })
  return { fake, settings, onBack, unmount }
}

const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name })
const click = (name: string): void => void fireEvent.click(button(name))
const row = (path: string): HTMLElement => screen.getByText(path).closest('li')!
const depth = (): HTMLInputElement => screen.getByRole('spinbutton', { name: 'Depth' })
const nameField = (): HTMLInputElement => screen.getByRole('textbox', { name: 'Folder name to skip' })
/** Waits for the running change to end. */
const settled = (): Promise<void> => waitFor(() => expect(button('Add folder…').disabled).toBe(false))

/** Does what a browser does and jsdom does not: a control that becomes disabled loses the focus. */
function dropFocus(field: HTMLInputElement): void {
  expect(field.disabled).toBe(true)
  field.disabled = false
  act(() => field.blur())
  field.disabled = true
  expect(document.activeElement).toBe(document.body)
}

function addName(name: string): void {
  fireEvent.change(nameField(), { target: { value: name } })
  click('Add name')
}

describe('SettingsView', () => {
  it('says it is reading, then shows the settings with the heading focused', async () => {
    const fake = createFakeApi(testSnapshot())
    renderWithApi(<SettingsView onBack={() => undefined} />, fake)
    expect(screen.getByRole('status').textContent).toContain('Reading the settings')
    expect(await screen.findByRole('heading', { name: 'Knowledge folder' })).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Settings' }))
    expect(screen.queryByRole('heading', { name: 'Ignored values' })).toBeNull()
  })

  it('offers to try again when the settings cannot be read', async () => {
    const fake = createFakeApi(testSnapshot())
    fake.api.getSettings.mockRejectedValueOnce(
      new Error("Error invoking remote method 'cockpit:get-settings': Error: EACCES: permission denied")
    )
    renderWithApi(<SettingsView onBack={() => undefined} />, fake)
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not read the settings: EACCES: permission denied'
    )
    click('Try again')
    expect(await screen.findByRole('heading', { name: 'Scanned folders' })).toBeTruthy()
    expect(fake.api.getSettings).toHaveBeenCalledTimes(2)
  })

  describe('scanned folders', () => {
    it('shows the state of each folder from the snapshot', async () => {
      const folders = [DEV, WORK, '/one', '/gone', '/pending', '/unknown']
      await setup(
        { folders },
        snapshotWith([
          { path: DEV, found: true, projectCount: 6 },
          { path: WORK, found: true, projectCount: 0 },
          { path: '/one', found: true, projectCount: 1 },
          { path: '/gone', found: false, projectCount: 0 },
          { path: '/pending', found: null, projectCount: 0 }
        ])
      )
      expect(within(row('~/dev')).getByText('6 repositories')).toBeTruthy()
      expect(within(row('~/work')).getByText('No repository found')).toBeTruthy()
      expect(within(row('/one')).getByText('1 repository')).toBeTruthy()
      expect(within(row('/gone')).getByText('Folder not found').className).toContain('text-danger')
      expect(within(row('/pending')).getByText('Reading…')).toBeTruthy()
      expect(within(row('/unknown')).getByText('Reading…')).toBeTruthy()
    })

    it('follows the snapshots that are pushed', async () => {
      const reading = snapshotWith([{ path: DEV, found: null, projectCount: 0 }])
      const { fake } = await setup({}, reading)
      expect(within(row('~/dev')).getByText('Reading…')).toBeTruthy()
      act(() => fake.push(snapshotWith([{ path: DEV, found: true, projectCount: 2 }])))
      expect(within(row('~/dev')).getByText('2 repositories')).toBeTruthy()
    })

    it('says when the list is the default one', async () => {
      await setup()
      expect(screen.getByText('This is the default folder. Adding or removing a folder saves the list.')).toBeTruthy()
    })

    it('does not call the folders of the file the default', async () => {
      await setup({ foldersFromFile: true })
      expect(screen.queryByText(/This is the default folder/)).toBeNull()
    })

    it('says when no folder is scanned', async () => {
      await setup({ folders: [] })
      expect(screen.getByText('No folder is scanned. Add one to see its repositories.')).toBeTruthy()
      expect(screen.queryByText(/This is the default folder/)).toBeNull()
    })

    it('adds folders without naming one, and disables the changes meanwhile', async () => {
      const { fake, settings } = await setup()
      let finish: (settings: Settings) => void = () => undefined
      fake.api.addScanFolders.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
      click('Add folder…')
      expect(fake.api.addScanFolders).toHaveBeenCalledWith()
      for (const name of ['Add folder…', 'Remove ~/dev', 'Add name', 'Stop skipping archive', 'Choose…']) {
        expect(button(name).disabled).toBe(true)
      }
      expect(depth().disabled).toBe(true)
      expect(nameField().disabled).toBe(true)
      expect(button('Projects').disabled).toBe(false)

      await act(async () => finish({ ...settings, folders: [DEV, WORK], foldersFromFile: true }))
      expect(row('~/work')).toBeTruthy()
      expect(button('Add folder…').disabled).toBe(false)
    })

    it('removes a folder by its exact path and keeps the focus in the section', async () => {
      const { fake, settings } = await setup({ folders: [DEV, WORK] })
      fake.api.removeScanFolder.mockResolvedValueOnce({ ...settings, folders: [DEV] })
      button('Remove ~/work').focus()
      click('Remove ~/work')
      expect(fake.api.removeScanFolder).toHaveBeenCalledWith(WORK)
      await waitFor(() => expect(screen.queryByText('~/work')).toBeNull())
      expect(document.activeElement).toBe(button('Add folder…'))
    })

    it('shows the message of a rejected call, until the next change', async () => {
      const { fake } = await setup()
      fake.api.addScanFolders.mockRejectedValueOnce(
        new Error("Error invoking remote method 'cockpit:add-scan-folders': SettingsRejectedError: Too many folders")
      )
      click('Add folder…')
      expect((await screen.findByRole('alert')).textContent).toBe('Too many folders')
      await settled()
      click('Add folder…')
      expect(screen.queryByRole('alert')).toBeNull()
      await settled()
    })

    it('has a message for a rejection without one', async () => {
      const { fake } = await setup()
      fake.api.removeScanFolder.mockRejectedValueOnce(
        new Error("Error invoking remote method 'cockpit:remove-scan-folder': SettingsRejectedError: ")
      )
      click('Remove ~/dev')
      expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save the settings.")
    })
  })

  describe('depth', () => {
    it('saves a new depth on blur, with the skipped names in effect', async () => {
      const { fake, settings } = await setup({ maxDepth: 4, exclude: ['vendor'] })
      fake.api.setScanOptions.mockResolvedValueOnce({ ...settings, maxDepth: 3 })
      fireEvent.change(depth(), { target: { value: '3' } })
      expect(fake.api.setScanOptions).not.toHaveBeenCalled()
      fireEvent.blur(depth())
      expect(fake.api.setScanOptions).toHaveBeenCalledWith({ maxDepth: 3, exclude: ['vendor'] })
      await settled()
      expect(depth().value).toBe('3')
    })

    it('saves on Enter, once, and keeps the focus', async () => {
      const { fake, settings } = await setup()
      fake.api.setScanOptions.mockResolvedValueOnce({ ...settings, maxDepth: 8 })
      depth().focus()
      fireEvent.change(depth(), { target: { value: '8' } })
      fireEvent.keyDown(depth(), { key: 'Enter' })
      expect(fake.api.setScanOptions).toHaveBeenCalledTimes(1)
      expect(depth().disabled).toBe(true)
      dropFocus(depth())
      await waitFor(() => expect(depth().disabled).toBe(false))
      expect(document.activeElement).toBe(depth())
      expect(depth().value).toBe('8')
      expect(fake.api.setScanOptions).toHaveBeenCalledTimes(1)
    })

    it('replaces the message of a rejection when something else is typed', async () => {
      const { fake } = await setup()
      fake.api.setScanOptions.mockRejectedValueOnce(new Error('SettingsRejectedError: Read-only disk'))
      fireEvent.change(depth(), { target: { value: '3' } })
      fireEvent.blur(depth())
      expect((await screen.findByRole('alert')).textContent).toBe('Read-only disk')
      fireEvent.change(depth(), { target: { value: '9' } })
      expect(screen.queryByRole('alert')).toBeNull()
      fireEvent.blur(depth())
      expect(screen.getByRole('alert').textContent).toBe('Enter a whole number from 1 to 8')
    })

    it('does not save the depth that is already saved', async () => {
      const { fake } = await setup()
      fireEvent.change(depth(), { target: { value: '4' } })
      fireEvent.change(depth(), { target: { value: '5' } })
      fireEvent.blur(depth())
      expect(fake.api.setScanOptions).not.toHaveBeenCalled()
    })

    it.each(['0', '9', '2.5', ''])('refuses "%s"', async (value) => {
      const { fake } = await setup()
      fireEvent.change(depth(), { target: { value } })
      fireEvent.blur(depth())
      expect(screen.getByRole('alert').textContent).toBe('Enter a whole number from 1 to 8')
      expect(depth().getAttribute('aria-invalid')).toBe('true')
      expect(fake.api.setScanOptions).not.toHaveBeenCalled()
    })

    it('goes back to the saved depth when the change is rejected', async () => {
      const { fake } = await setup()
      fake.api.setScanOptions.mockRejectedValueOnce(new Error('SettingsRejectedError: The file is not valid JSON'))
      fireEvent.change(depth(), { target: { value: '3' } })
      fireEvent.blur(depth())
      expect((await screen.findByRole('alert')).textContent).toBe('The file is not valid JSON')
      expect(depth().value).toBe('5')
    })

    it('discards what was typed with Escape, without leaving the page', async () => {
      const { fake, onBack } = await setup()
      depth().focus()
      fireEvent.change(depth(), { target: { value: '3' } })
      fireEvent.keyDown(depth(), { key: 'Escape' })
      expect(depth().value).toBe('5')
      expect(document.activeElement).not.toBe(depth())
      expect(fake.api.setScanOptions).not.toHaveBeenCalled()
      expect(onBack).not.toHaveBeenCalled()
    })
  })

  describe('a change asked for while the depth is being saved', () => {
    /** Edits the depth and leaves the field; the save stays pending until one of the functions is called. */
    async function editDepth() {
      const page = await setup({ maxDepth: 5, exclude: ['vendor'] })
      let resolve: (settings: Settings) => void = () => undefined
      let reject: (error: Error) => void = () => undefined
      page.fake.api.setScanOptions.mockReturnValueOnce(
        new Promise((res, rej) => {
          resolve = res
          reject = rej
        })
      )
      fireEvent.change(depth(), { target: { value: '3' } })
      fireEvent.blur(depth())
      return {
        ...page,
        save: () => act(async () => resolve({ ...page.settings, maxDepth: 3 })),
        refuse: () => act(async () => reject(new Error('SettingsRejectedError: Read-only disk')))
      }
    }

    it('runs after the depth is saved', async () => {
      const { fake, settings, save } = await editDepth()
      fake.api.addScanFolders.mockResolvedValueOnce({ ...settings, maxDepth: 3, folders: [DEV, WORK] })
      expect(depth().disabled).toBe(true)
      expect(button('Add folder…').disabled).toBe(false)
      click('Add folder…')
      expect(button('Add folder…').disabled).toBe(true)
      click('Add folder…')
      expect(fake.api.addScanFolders).not.toHaveBeenCalled()

      await save()
      await settled()
      expect(fake.api.setScanOptions).toHaveBeenCalledTimes(1)
      expect(fake.api.addScanFolders).toHaveBeenCalledTimes(1)
      expect(row('~/work')).toBeTruthy()
      expect(depth().value).toBe('3')
      expect(depth().disabled).toBe(false)
    })

    it('starts from the settings the depth save gave', async () => {
      const { fake, save } = await editDepth()
      addName('dist')
      expect(fake.api.setScanOptions).toHaveBeenCalledTimes(1)
      await save()
      await settled()
      expect(fake.api.setScanOptions.mock.calls).toEqual([
        [{ maxDepth: 3, exclude: ['vendor'] }],
        [{ maxDepth: 3, exclude: ['vendor', 'dist'] }]
      ])
    })

    it('still runs when the depth is refused, whose message stays', async () => {
      const { fake, refuse } = await editDepth()
      addName('dist')
      await refuse()
      await settled()
      expect(fake.api.setScanOptions).toHaveBeenLastCalledWith({ maxDepth: 5, exclude: ['vendor', 'dist'] })
      expect(screen.getByRole('alert').textContent).toBe('Read-only disk')
      expect(depth().value).toBe('5')
    })

    it('does not run once the page is closed', async () => {
      const { fake, save, unmount } = await editDepth()
      click('Add folder…')
      unmount()
      await save()
      expect(fake.api.addScanFolders).not.toHaveBeenCalled()
    })
  })

  describe('skipped names', () => {
    it('adds a trimmed name with the button and clears the field', async () => {
      const { fake, settings } = await setup({ maxDepth: 3, exclude: ['dist'] })
      const exclude = ['dist', 'vendor']
      fake.api.setScanOptions.mockResolvedValueOnce({ ...settings, exclude })
      addName('  vendor ')
      expect(fake.api.setScanOptions).toHaveBeenCalledWith({ maxDepth: 3, exclude })
      expect(await screen.findByRole('button', { name: 'Stop skipping vendor' })).toBeTruthy()
      await waitFor(() => expect(nameField().value).toBe(''))
    })

    it('adds a name with Enter and keeps the focus in the field', async () => {
      const { fake } = await setup()
      nameField().focus()
      fireEvent.change(nameField(), { target: { value: 'vendor' } })
      fireEvent.keyDown(nameField(), { key: 'Enter' })
      expect(fake.api.setScanOptions).toHaveBeenCalledTimes(1)
      dropFocus(nameField())
      await settled()
      expect(document.activeElement).toBe(nameField())
    })

    it('removes a name and moves the focus to "Add name"', async () => {
      const { fake, settings } = await setup()
      button('Stop skipping archive').focus()
      fake.api.setScanOptions.mockResolvedValueOnce({ ...settings, exclude: ['node_modules'] })
      click('Stop skipping archive')
      expect(fake.api.setScanOptions).toHaveBeenCalledWith({ maxDepth: 5, exclude: ['node_modules'] })
      await waitFor(() => expect(screen.queryByText('archive')).toBeNull())
      expect(document.activeElement).toBe(button('Add name'))
    })

    it.each([
      ['archive', 'Already in the list'],
      ['a/b', 'Enter a folder name, not a path'],
      ['..', 'Enter a folder name, not a path'],
      ['  ', 'Enter a folder name, not a path']
    ])('refuses "%s"', async (name, message) => {
      const { fake } = await setup()
      addName(name)
      expect(screen.getByRole('alert').textContent).toBe(message)
      expect(fake.api.setScanOptions).not.toHaveBeenCalled()
    })

    it('refuses a name when the list is full', async () => {
      const { fake } = await setup({ exclude: Array.from({ length: MAX_SCAN_EXCLUDE }, (_, i) => `n${i}`) })
      addName('vendor')
      expect(screen.getByRole('alert').textContent).toBe('The list can hold 64 names at most')
      expect(fake.api.setScanOptions).not.toHaveBeenCalled()
    })

    it('keeps the typed name when the change is rejected', async () => {
      const { fake } = await setup()
      fake.api.setScanOptions.mockRejectedValueOnce(new Error('SettingsRejectedError: Read-only disk'))
      addName('vendor')
      expect((await screen.findByRole('alert')).textContent).toBe('Read-only disk')
      expect(nameField().value).toBe('vendor')
    })

    it('replaces the message of a rejection when something else is typed', async () => {
      const { fake } = await setup()
      fake.api.setScanOptions.mockRejectedValueOnce(new Error('SettingsRejectedError: Read-only disk'))
      addName('x')
      expect((await screen.findByRole('alert')).textContent).toBe('Read-only disk')
      fireEvent.change(nameField(), { target: { value: 'a/b' } })
      expect(screen.queryByRole('alert')).toBeNull()
      fireEvent.keyDown(nameField(), { key: 'Enter' })
      expect(screen.getByRole('alert').textContent).toBe('Enter a folder name, not a path')
    })

    it('replaces the message of a rejected removal when the typed name is refused', async () => {
      const { fake } = await setup()
      fireEvent.change(nameField(), { target: { value: 'a/b' } })
      fake.api.setScanOptions.mockRejectedValueOnce(new Error('SettingsRejectedError: Read-only disk'))
      click('Stop skipping archive')
      await screen.findByRole('alert')
      click('Add name')
      expect(screen.getByRole('alert').textContent).toBe('Enter a folder name, not a path')
    })

    it('discards the typed name and its error with Escape', async () => {
      const { onBack } = await setup()
      nameField().focus()
      addName('a/b')
      expect(screen.getByRole('alert')).toBeTruthy()
      fireEvent.keyDown(nameField(), { key: 'Escape' })
      expect(nameField().value).toBe('')
      expect(screen.queryByRole('alert')).toBeNull()
      expect(document.activeElement).not.toBe(nameField())
      expect(onBack).not.toHaveBeenCalled()
    })
  })

  describe('knowledge folder', () => {
    const section = (): HTMLElement => screen.getByRole('region', { name: 'Knowledge folder' })

    it('counts the digests, then waits for the read of a newly chosen folder', async () => {
      const { fake, settings } = await setup()
      expect(within(section()).getByText('~/dev/knowledge')).toBeTruthy()
      expect(within(section()).getByText(`${testSnapshot().digests.length} digests`)).toBeTruthy()

      fake.api.chooseKnowledgeFolder.mockResolvedValueOnce({ ...settings, knowledgeFolder: '/notes' })
      click('Choose…')
      expect(await within(section()).findByText('/notes')).toBeTruthy()
      expect(within(section()).getByText('Reading…')).toBeTruthy()
    })

    it('says when the folder does not exist', async () => {
      const snapshot = testSnapshot()
      await setup({}, { ...snapshot, digests: [], digestsRead: { ...snapshot.digestsRead, folderFound: false } })
      expect(within(section()).getByText('Folder not found').className).toContain('text-danger')
    })

    it('shows the message of a rejection next to its button', async () => {
      const { fake } = await setup()
      fake.api.chooseKnowledgeFolder.mockRejectedValueOnce(new Error('SettingsRejectedError: Read-only disk'))
      click('Choose…')
      expect((await within(section()).findByRole('alert')).textContent).toBe('Read-only disk')
      await settled()
    })

    it('is reading before the first read', async () => {
      const snapshot = testSnapshot()
      await setup({}, { ...snapshot, digestsRead: { ...snapshot.digestsRead, readAt: null, folderFound: false } })
      expect(within(section()).getByText('Reading…')).toBeTruthy()
    })
  })

  it('lists the ignored values of the file', async () => {
    await setup({
      warnings: ['invalid-json', 'invalid-folder', 'invalid-depth', 'invalid-exclude', 'invalid-knowledge-folder']
    })
    const lines = within(screen.getByRole('list', { name: 'Ignored values' })).getAllByRole('listitem')
    expect(lines.map((l) => l.textContent)).toEqual([
      'settings.json is not valid JSON, so every setting has its default. Fix or delete the file to change settings here.',
      'Some scanned folders in the file are not absolute paths and are ignored.',
      'The depth in the file is not a whole number from 1 to 8; the default is used.',
      'Some skipped names in the file are not folder names and are ignored.',
      'The knowledge folder in the file is not an absolute path; the default is used.'
    ])
  })

  it('names the settings file and shows it in the Finder', async () => {
    const { fake } = await setup()
    expect(screen.getByText('~/Library/Application Support/agent-cockpit/settings.json')).toBeTruthy()
    click('Show in Finder')
    expect(fake.api.showSettingsFile).toHaveBeenCalledTimes(1)
    fake.api.showSettingsFile.mockRejectedValueOnce(new Error(''))
    click('Show in Finder')
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't show the file.")
  })

  it('goes back with the button and with Escape, but not from a field', async () => {
    const { onBack } = await setup()
    fireEvent.keyDown(nameField(), { key: 'Escape' })
    expect(onBack).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onBack).toHaveBeenCalledTimes(1)
    click('Projects')
    expect(onBack).toHaveBeenCalledTimes(2)
  })
})
