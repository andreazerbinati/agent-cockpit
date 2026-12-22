import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { PerimeterFolder, Snapshot } from '@shared/model'
import {
  isValidExcludeName,
  isValidScanDepth,
  MAX_SCAN_DEPTH,
  MAX_SCAN_EXCLUDE,
  MIN_SCAN_DEPTH,
  type SettingsView as Settings,
  type SettingsWarning
} from '@shared/settings'
import { useCockpit, useSnapshot } from '../../state/cockpit'
import { plural, tildify } from '../../lib/format'
import { rejectionText } from '../../lib/rejection'
import { Button, IconButton } from '../../components/Button'
import { Section } from '../../components/Section'
import { Spinner } from '../../components/Spinner'
import { ThemeToggle } from '../../components/ThemeToggle'
import { ArrowLeftIcon, CloseIcon, FolderIcon, WarningIcon } from '../../components/icons'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; settings: Settings }

/** The control a call was asked from: the message of a rejection is shown next to it. */
type ChangePlace = 'folders' | 'depth' | 'exclude' | 'knowledge'
type Place = ChangePlace | 'file'

const WARNING_TEXT: Record<SettingsWarning, string> = {
  'invalid-json':
    'settings.json is not valid JSON, so every setting has its default. Fix or delete the file to change settings here.',
  'invalid-folder': 'Some scanned folders in the file are not absolute paths and are ignored.',
  'invalid-depth': `The depth in the file is not a whole number from ${MIN_SCAN_DEPTH} to ${MAX_SCAN_DEPTH}; the default is used.`,
  'invalid-exclude': 'Some skipped names in the file are not folder names and are ignored.',
  'invalid-knowledge-folder': 'The knowledge folder in the file is not an absolute path; the default is used.'
}

const FIELD =
  'h-7 rounded-md border border-line-strong bg-bg px-2 text-sm text-fg placeholder:text-faint focus-visible:outline-offset-0 disabled:opacity-45'

function Alert({ id, inline = false, children }: { id?: string; inline?: boolean; children: ReactNode }) {
  return (
    <p id={id} role="alert" className={`m-0 text-sm text-danger ${inline ? 'min-w-0' : 'mt-1.5'}`}>
      {children}
    </p>
  )
}

function Subtitle({ children }: { children: ReactNode }) {
  return <p className="m-0 -mt-2 mb-3 text-sm text-muted">{children}</p>
}

const STATE = 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-sm'

function ReadingState() {
  return (
    <span className={`${STATE} text-muted`}>
      <Spinner />
      Reading…
    </span>
  )
}

function NotFoundState() {
  return (
    <span className={`${STATE} text-danger`}>
      <WarningIcon size={12} />
      Folder not found
    </span>
  )
}

function FolderState({ folder }: { folder: PerimeterFolder | undefined }) {
  if (folder === undefined || folder.found === null) return <ReadingState />
  if (!folder.found) return <NotFoundState />
  return (
    <span className={`${STATE} text-muted`}>
      {folder.projectCount === 0 ? 'No repository found' : plural(folder.projectCount, 'repository', 'repositories')}
    </span>
  )
}

function KnowledgeState({ snapshot, folder }: { snapshot: Snapshot | null; folder: string }) {
  // `folderFound` says nothing before the first read.
  if (snapshot === null || snapshot.digestsRead.root !== folder || snapshot.digestsRead.readAt === null) {
    return <ReadingState />
  }
  if (!snapshot.digestsRead.folderFound) return <NotFoundState />
  return <span className={`${STATE} text-muted`}>{plural(snapshot.digests.length, 'digest')}</span>
}

function FolderPath({ path }: { path: string }) {
  return (
    <>
      <FolderIcon className="shrink-0 text-muted" />
      <code className="min-w-0 flex-1 truncate text-sm text-fg" title={path}>
        {tildify(path)}
      </code>
    </>
  )
}

function DepthField({
  saved,
  disabled,
  failure,
  onClearFailure,
  onSave
}: {
  saved: number
  disabled: boolean
  failure: ReactNode
  onClearFailure: () => void
  /** Settles when the depth was saved or refused. `focus`: see `change` in `SettingsView`. */
  onSave: (depth: number, focus: Element[]) => Promise<unknown>
}) {
  // What is typed and not saved yet; null shows the saved depth.
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const discarding = useRef(false)

  const commit = async (focus: Element[]): Promise<void> => {
    if (draft === null || disabled) return
    const depth = draft.trim() === '' ? NaN : Number(draft)
    if (!isValidScanDepth(depth)) {
      setInvalid(true)
      onClearFailure()
      return
    }
    if (depth !== saved) await onSave(depth, focus)
    setDraft(null)
  }

  return (
    <div className="mt-5">
      <div className="flex items-center gap-2">
        <label htmlFor="scan-depth" className="text-sm font-medium text-fg">
          Depth
        </label>
        <input
          id="scan-depth"
          type="number"
          min={MIN_SCAN_DEPTH}
          max={MAX_SCAN_DEPTH}
          step={1}
          value={draft ?? String(saved)}
          disabled={disabled}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'scan-depth-unit scan-depth-error' : 'scan-depth-unit'}
          onChange={(e) => {
            setDraft(e.target.value)
            setInvalid(false)
            onClearFailure()
          }}
          onBlur={() => {
            if (!discarding.current) void commit([])
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void commit([e.currentTarget])
            if (e.key === 'Escape') {
              setDraft(null)
              setInvalid(false)
              discarding.current = true
              e.currentTarget.blur()
              discarding.current = false
            }
          }}
          className={`${FIELD} w-16`}
        />
        <span id="scan-depth-unit" className="shrink-0 text-sm text-muted">
          levels below each folder
        </span>
        {/* On the same line: a message that moved what is below would make the click that caused the blur miss. */}
        {invalid && (
          <Alert id="scan-depth-error" inline>{`Enter a whole number from ${MIN_SCAN_DEPTH} to ${MAX_SCAN_DEPTH}`}</Alert>
        )}
        {failure}
      </div>
    </div>
  )
}

function ExcludeField({
  names,
  disabled,
  failure,
  onClearFailure,
  onSave
}: {
  names: string[]
  disabled: boolean
  failure: ReactNode
  onClearFailure: () => void
  /** Resolves with whether the names were saved. `focus`: see `change` in `SettingsView`. */
  onSave: (edit: (names: string[]) => string[], focus: (Element | null)[]) => Promise<boolean>
}) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const addRef = useRef<HTMLButtonElement>(null)

  const refuse = (message: string): void => {
    setError(message)
    onClearFailure()
  }

  const add = async (): Promise<void> => {
    const name = text.trim()
    if (!isValidExcludeName(name)) refuse('Enter a folder name, not a path')
    else if (names.includes(name)) refuse('Already in the list')
    else if (names.length >= MAX_SCAN_EXCLUDE) refuse(`The list can hold ${MAX_SCAN_EXCLUDE} names at most`)
    else if (await onSave((latest) => [...latest, name], [document.activeElement])) setText('')
  }

  const remove = (name: string): void => {
    setError(null)
    void onSave(
      (latest) => latest.filter((n) => n !== name),
      [document.activeElement, addRef.current]
    )
  }

  return (
    <div className="mt-5">
      <h3 id="skipped-names" className="text-sm font-medium text-fg">
        Skipped names
      </h3>
      <p className="m-0 mt-0.5 text-sm text-muted">Folders with these names are never entered, at any depth.</p>
      {names.length > 0 && (
        <ul aria-labelledby="skipped-names" className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
          {names.map((name) => (
            <li
              key={name}
              className="inline-flex max-w-full items-center rounded-md border border-line-strong bg-raised pl-2 text-sm text-fg"
            >
              <code className="truncate" title={name}>
                {name}
              </code>
              <IconButton
                label={`Stop skipping ${name}`}
                disabled={disabled}
                onClick={() => remove(name)}
                className="shrink-0"
              >
                <CloseIcon size={12} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex items-center gap-2">
        <input
          type="text"
          aria-label="Folder name to skip"
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : 'skipped-name-error'}
          value={text}
          placeholder="Folder name"
          disabled={disabled}
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
            onClearFailure()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add()
            if (e.key === 'Escape') {
              setText('')
              setError(null)
              onClearFailure()
              e.currentTarget.blur()
            }
          }}
          className={`${FIELD} w-48`}
        />
        <Button ref={addRef} disabled={disabled} onClick={() => void add()}>
          Add name
        </Button>
      </div>
      {error !== null && <Alert id="skipped-name-error">{error}</Alert>}
      {failure}
    </div>
  )
}

/**
 * The settings page: which folders are scanned and how, and where the digests are. Each change is saved
 * at once and answered with the settings in effect; what was found in each folder comes from the snapshot.
 */
export function SettingsView({ onBack }: { onBack: () => void }) {
  const api = useCockpit()
  const snapshot = useSnapshot()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [savingDepth, setSavingDepth] = useState(false)
  const [failures, setFailures] = useState<Partial<Record<Place, string>>>({})
  const heading = useRef<HTMLHeadingElement>(null)
  const addFolderRef = useRef<HTMLButtonElement>(null)
  const focusAfter = useRef<(Element | null)[]>([])
  // The settings the last finished call gave, and the last change asked for while it is not finished.
  const latest = useRef<Settings | null>(null)
  const lastChange = useRef<Promise<boolean> | null>(null)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    heading.current?.focus()
  }, [])

  useEffect(() => {
    let current = true
    api.getSettings().then(
      (settings) => {
        if (!current) return
        latest.current = settings
        setState({ status: 'ready', settings })
      },
      (error: unknown) => {
        if (current) setState({ status: 'error', message: rejectionText(error, 'unknown error') })
      }
    )
    return () => {
      current = false
    }
  }, [api, attempt])

  // Escape goes back, unless the focus is in a field (there it discards what was typed).
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const inField = event.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)
      if (event.key === 'Escape' && !event.defaultPrevented && !inField) onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  // The controls are disabled while a change runs, and a removed row is gone after it: both drop the focus.
  useLayoutEffect(() => {
    if (busy || savingDepth) return
    const targets = focusAfter.current
    focusAfter.current = []
    if (document.activeElement !== null && document.activeElement !== document.body) return
    const target = targets.find((el) => el?.isConnected)
    if (target instanceof HTMLElement) target.focus()
  }, [busy, savingDepth])

  const clearFailure = (place: Place): void => setFailures((f) => ({ ...f, [place]: undefined }))

  /**
   * Runs one change after those already asked for, and shows the settings it resolves with; resolves with
   * whether it was saved. `call` gets the settings in effect when it runs, which may be newer than those on screen.
   * A depth save disables only its own field: the click that took the focus from the field must still land.
   * `focus`: the elements to give the focus back to when the change dropped it; the first one still on the page gets it.
   */
  const change = async (
    place: ChangePlace,
    call: (latest: Settings) => Promise<Settings>,
    focus: (Element | null)[] = [document.activeElement]
  ): Promise<boolean> => {
    const setRunning = place === 'depth' ? setSavingDepth : setBusy
    if (busy || (place === 'depth' && savingDepth)) return false
    focusAfter.current = focus
    setRunning(true)
    if (place === 'depth') clearFailure(place)
    else setFailures({})

    const previous = lastChange.current
    const run = async (): Promise<boolean> => {
      if (previous) await previous
      if (!mounted.current || latest.current === null) return false
      try {
        const settings = await call(latest.current)
        latest.current = settings
        setState({ status: 'ready', settings })
        return true
      } catch (error) {
        setFailures((f) => ({ ...f, [place]: rejectionText(error) }))
        return false
      } finally {
        setRunning(false)
      }
    }
    const running = run()
    lastChange.current = running
    const saved = await running
    if (lastChange.current === running) lastChange.current = null
    return saved
  }

  const showFile = (): void => {
    clearFailure('file')
    api.showSettingsFile().catch((error: unknown) => {
      setFailures((f) => ({ ...f, file: rejectionText(error, "Couldn't show the file.") }))
    })
  }

  const retry = (): void => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }

  const failureAt = (place: Place): ReactNode =>
    failures[place] !== undefined && <Alert inline={place === 'depth'}>{failures[place]}</Alert>
  const settings = state.status === 'ready' ? state.settings : null

  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-line bg-surface px-6 py-3">
        <Button variant="ghost" icon={<ArrowLeftIcon />} onClick={onBack} title="Back to the overview (Esc)" className="-ml-2">
          Projects
        </Button>
        <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-fg outline-none">
          Settings
        </h1>
        <div className="ml-auto flex items-center">
          <ThemeToggle />
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto pb-8">
        {state.status === 'loading' && (
          <p role="status" className="m-0 flex items-center gap-2 px-6 py-6 text-muted">
            <Spinner size={14} />
            Reading the settings
          </p>
        )}
        {state.status === 'error' && (
          <div role="alert" className="flex items-center gap-3 px-6 py-6">
            <span className="text-danger">Could not read the settings: {state.message}</span>
            <Button onClick={retry}>Try again</Button>
          </div>
        )}
        {settings && (
          <div className="max-w-3xl">
            <Section title="Scanned folders">
              <Subtitle>Every git repository inside them is a project</Subtitle>
              {settings.folders.length === 0 ? (
                <p className="m-0 text-muted">No folder is scanned. Add one to see its repositories.</p>
              ) : (
                <ul aria-label="Scanned folders" className="m-0 list-none border-b border-line p-0">
                  {settings.folders.map((path) => (
                    <li key={path} className="flex items-center gap-2 border-t border-line py-1">
                      <FolderPath path={path} />
                      <FolderState folder={snapshot?.perimeter.folders.find((f) => f.path === path)} />
                      <IconButton
                        label={`Remove ${tildify(path)}`}
                        disabled={busy}
                        onClick={() =>
                          void change('folders', () => api.removeScanFolder(path), [document.activeElement, addFolderRef.current])
                        }
                        className="shrink-0"
                      >
                        <CloseIcon size={12} />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              )}
              {!settings.foldersFromFile && settings.folders.length > 0 && (
                <p className="m-0 mt-1.5 text-sm text-muted">
                  This is the default folder. Adding or removing a folder saves the list.
                </p>
              )}
              <div className="mt-3 flex items-center gap-3">
                <Button ref={addFolderRef} disabled={busy} onClick={() => void change('folders', () => api.addScanFolders())}>
                  Add folder…
                </Button>
                <span className="text-sm text-muted">Opens the system folder dialog</span>
              </div>
              {failureAt('folders')}

              <DepthField
                saved={settings.maxDepth}
                disabled={busy || savingDepth}
                failure={failureAt('depth')}
                onClearFailure={() => clearFailure('depth')}
                onSave={(maxDepth, focus) =>
                  change('depth', ({ exclude }) => api.setScanOptions({ maxDepth, exclude }), focus)
                }
              />
              <ExcludeField
                names={settings.exclude}
                disabled={busy}
                failure={failureAt('exclude')}
                onClearFailure={() => clearFailure('exclude')}
                onSave={(edit, focus) =>
                  change(
                    'exclude',
                    ({ maxDepth, exclude }) => api.setScanOptions({ maxDepth, exclude: edit(exclude) }),
                    focus
                  )
                }
              />
            </Section>

            <Section title="Knowledge folder">
              <Subtitle>Where the digests are read from</Subtitle>
              <div className="flex items-center gap-2">
                <FolderPath path={settings.knowledgeFolder} />
                <KnowledgeState snapshot={snapshot} folder={settings.knowledgeFolder} />
                <Button disabled={busy} onClick={() => void change('knowledge', () => api.chooseKnowledgeFolder())}>
                  Choose…
                </Button>
              </div>
              {failureAt('knowledge')}
            </Section>

            {settings.warnings.length > 0 && (
              <Section title="Ignored values">
                <ul aria-label="Ignored values" className="m-0 list-none space-y-1 p-0 text-sm">
                  {settings.warnings.map((warning) => (
                    <li key={warning} className="flex items-baseline gap-1.5 text-fg">
                      <WarningIcon size={12} className="shrink-0 translate-y-0.5 text-muted" />
                      {WARNING_TEXT[warning]}
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            <footer className="border-t border-line-strong px-6 pt-4 text-sm text-muted">
              <div className="flex items-center gap-3">
                <span className="min-w-0 break-words">
                  Saved in <code>{tildify(settings.file)}</code>
                </span>
                <Button className="shrink-0" onClick={showFile}>
                  Show in Finder
                </Button>
              </div>
              {failureAt('file')}
            </footer>
          </div>
        )}
      </main>
    </div>
  )
}
