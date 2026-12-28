import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { PerimeterFolder, Snapshot } from '@shared/model'
import {
  AUTO_FETCH_MINUTES,
  isValidAppName,
  isValidBranchName,
  isValidBranchPrefix,
  isValidDays,
  isValidExcludeName,
  isValidScanDepth,
  MAX_DAYS,
  MAX_LONG_LIVED,
  MAX_SCAN_DEPTH,
  MAX_SCAN_EXCLUDE,
  MIN_DAYS,
  MIN_SCAN_DEPTH,
  type BranchRules,
  type OpenApplications,
  type SettingsView as Settings,
  type SettingsWarning
} from '@shared/settings'
import { useCockpit, useSnapshot } from '../../state/cockpit'
import { autoFetchLabel, plural, tildify } from '../../lib/format'
import { rejectionText } from '../../lib/rejection'
import { Button, IconButton } from '../../components/Button'
import { Section } from '../../components/Section'
import { Spinner } from '../../components/Spinner'
import { ThemeToggle } from '../../components/ThemeToggle'
import { ArrowLeftIcon, CloseIcon, FolderIcon, WarningIcon } from '../../components/icons'
import { Alert, DraftField, ListField, SelectField } from './fields'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; settings: Settings }

/** The fields of one value: a save of one disables that field only. */
const DRAFT_PLACES = ['depth', 'staleDays', 'recentDays', 'autoFetch', 'editorApp', 'terminalApp'] as const
type DraftPlace = (typeof DRAFT_PLACES)[number]

/** The control a call was asked from: the message of a rejection is shown next to it. */
type ChangePlace = 'folders' | 'exclude' | 'longLivedNames' | 'longLivedPrefixes' | 'knowledge' | DraftPlace
type Place = ChangePlace | 'file'

function isDraftPlace(place: Place): place is DraftPlace {
  return (DRAFT_PLACES as readonly Place[]).includes(place)
}

/** The number of days that was typed; null when it is not one the rules accept. */
function parseDays(text: string): number | null {
  const days = text.trim() === '' ? NaN : Number(text)
  return isValidDays(days) ? days : null
}

function parseDepth(text: string): number | null {
  const depth = text.trim() === '' ? NaN : Number(text)
  return isValidScanDepth(depth) ? depth : null
}

function parseAppName(text: string): string | null {
  const name = text.trim()
  return isValidAppName(name) ? name : null
}

const DAYS_MESSAGE = `Enter a whole number from ${MIN_DAYS} to ${MAX_DAYS}`

const WARNING_TEXT: Record<SettingsWarning, string> = {
  'invalid-json':
    'settings.json is not valid JSON, so every setting has its default. Fix or delete the file to change settings here.',
  'invalid-folder': 'Some scanned folders in the file are not absolute paths and are ignored.',
  'invalid-depth': `The depth in the file is not a whole number from ${MIN_SCAN_DEPTH} to ${MAX_SCAN_DEPTH}; the default is used.`,
  'invalid-exclude': 'Some skipped names in the file are not folder names and are ignored.',
  'invalid-knowledge-folder': 'The knowledge folder in the file is not an absolute path; the default is used.',
  'invalid-long-lived': 'Some long-lived branch names or prefixes in the file are not valid and are ignored.',
  'invalid-days': `A number of days in the file is not a whole number from ${MIN_DAYS} to ${MAX_DAYS}; the default is used.`,
  'invalid-auto-fetch': `The minutes between automatic fetches in the file are not one of ${AUTO_FETCH_MINUTES.join(', ')}; the default is used.`,
  'invalid-application': 'An application in the file is not a name the app can use; the default is used.'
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

/**
 * The settings page: which folders are scanned and how, which branches are long-lived, how often the
 * projects are fetched, where the digests are and which applications open a checkout. Each change is saved
 * at once and answered with the settings in effect; what was found in each folder comes from the snapshot.
 */
export function SettingsView({ onBack }: { onBack: () => void }) {
  const api = useCockpit()
  const snapshot = useSnapshot()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState<Partial<Record<DraftPlace, boolean>>>({})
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
  const savingField = DRAFT_PLACES.some((place) => saving[place])
  useLayoutEffect(() => {
    if (busy || savingField) return
    const targets = focusAfter.current
    focusAfter.current = []
    if (document.activeElement !== null && document.activeElement !== document.body) return
    const target = targets.find((el) => el?.isConnected)
    if (target instanceof HTMLElement) target.focus()
  }, [busy, savingField])

  const clearFailure = (place: Place): void => setFailures((f) => ({ ...f, [place]: undefined }))

  /**
   * Runs one change after those already asked for, and shows the settings it resolves with; resolves with
   * whether it was saved. `call` gets the settings in effect when it runs, which may be newer than those on screen.
   * A save of a draft field disables only that field: the click that took the focus from it must still land.
   * `focus`: the elements to give the focus back to when the change dropped it; the first one still on the page gets it.
   */
  const change = async (
    place: ChangePlace,
    call: (latest: Settings) => Promise<Settings>,
    focus: (Element | null)[] = [document.activeElement]
  ): Promise<boolean> => {
    const setRunning = (running: boolean): void => {
      if (isDraftPlace(place)) setSaving((s) => ({ ...s, [place]: running }))
      else setBusy(running)
    }
    if (busy || (isDraftPlace(place) && saving[place])) return false
    focusAfter.current = focus
    setRunning(true)
    if (isDraftPlace(place)) clearFailure(place)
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
    failures[place] !== undefined && <Alert inline={isDraftPlace(place)}>{failures[place]}</Alert>

  /** What every draft field gets from the page. */
  const draftProps = (place: DraftPlace) => ({
    disabled: busy || saving[place] === true,
    failure: failureAt(place),
    onClearFailure: () => clearFailure(place)
  })

  /** Saves one of the branch rules, on top of those in effect when the save runs. */
  const saveRules = (place: ChangePlace, edit: (rules: BranchRules) => Partial<BranchRules>, focus: (Element | null)[]) =>
    change(place, ({ branches }) => api.setBranchRules({ ...branches, ...edit(branches) }), focus)

  const saveApplication = (place: keyof OpenApplications, name: string, focus: Element[]) =>
    change(place, ({ applications }) => api.setApplications({ ...applications, [place]: name }), focus)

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

              <div className="mt-5">
                <DraftField
                  id="scan-depth"
                  label="Depth"
                  unit="levels below each folder"
                  inputClassName="w-16"
                  range={{ min: MIN_SCAN_DEPTH, max: MAX_SCAN_DEPTH }}
                  saved={settings.maxDepth}
                  parse={parseDepth}
                  invalidMessage={`Enter a whole number from ${MIN_SCAN_DEPTH} to ${MAX_SCAN_DEPTH}`}
                  {...draftProps('depth')}
                  onSave={(maxDepth, focus) =>
                    change('depth', ({ exclude }) => api.setScanOptions({ maxDepth, exclude }), focus)
                  }
                />
              </div>
              <ListField
                title="Skipped names"
                hint="Folders with these names are never entered, at any depth."
                values={settings.exclude}
                max={MAX_SCAN_EXCLUDE}
                isValid={isValidExcludeName}
                invalidMessage="Enter a folder name, not a path"
                fullMessage={`The list can hold ${MAX_SCAN_EXCLUDE} names at most`}
                inputLabel="Folder name to skip"
                placeholder="Folder name"
                addText="Add name"
                removeLabel={(name) => `Stop skipping ${name}`}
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

            <Section title="Branches">
              <Subtitle>Other branches merge into the long-lived ones, and unmerged work is measured against them</Subtitle>
              <ListField
                title="Long-lived names"
                hint="A branch with one of these names is long-lived. The default branch of a project always is."
                values={settings.branches.longLivedNames}
                max={MAX_LONG_LIVED}
                isValid={isValidBranchName}
                invalidMessage="Enter a whole branch name, without spaces or wildcards"
                fullMessage={`The list can hold ${MAX_LONG_LIVED} names at most`}
                inputLabel="Long-lived branch name"
                placeholder="Branch name"
                addText="Add long-lived name"
                removeLabel={(name) => `Remove long-lived name ${name}`}
                disabled={busy}
                failure={failureAt('longLivedNames')}
                onClearFailure={() => clearFailure('longLivedNames')}
                onSave={(edit, focus) =>
                  saveRules('longLivedNames', (rules) => ({ longLivedNames: edit(rules.longLivedNames) }), focus)
                }
              />
              <ListField
                title="Long-lived prefixes"
                hint="A branch whose name starts with one of these is long-lived too."
                values={settings.branches.longLivedPrefixes}
                max={MAX_LONG_LIVED}
                isValid={isValidBranchPrefix}
                invalidMessage="Enter the start of a branch name, without spaces or wildcards"
                fullMessage={`The list can hold ${MAX_LONG_LIVED} prefixes at most`}
                inputLabel="Long-lived prefix"
                placeholder="Prefix, such as release/"
                addText="Add prefix"
                removeLabel={(prefix) => `Remove long-lived prefix ${prefix}`}
                disabled={busy}
                failure={failureAt('longLivedPrefixes')}
                onClearFailure={() => clearFailure('longLivedPrefixes')}
                onSave={(edit, focus) =>
                  saveRules('longLivedPrefixes', (rules) => ({ longLivedPrefixes: edit(rules.longLivedPrefixes) }), focus)
                }
              />
              <div className="mt-5 space-y-3">
                <DraftField
                  id="stale-days"
                  label="Needs a look after"
                  labelClassName="w-32"
                  unit="days"
                  hint="A pushed branch, not merged and with no open merge request, whose last commit is older than this. A clean worktree that was not used for longer than this, when its branch is Keep."
                  inputClassName="w-20"
                  range={{ min: MIN_DAYS, max: MAX_DAYS }}
                  saved={settings.branches.staleDays}
                  parse={parseDays}
                  invalidMessage={DAYS_MESSAGE}
                  {...draftProps('staleDays')}
                  onSave={(staleDays, focus) => saveRules('staleDays', () => ({ staleDays }), focus)}
                />
                <DraftField
                  id="recent-days"
                  label="Left alone for"
                  labelClassName="w-32"
                  unit="days"
                  hint="A worktree used within this time is Keep instead of Safe to clean. So is a new branch, never pushed and without commits of its own."
                  inputClassName="w-20"
                  range={{ min: MIN_DAYS, max: MAX_DAYS }}
                  saved={settings.branches.recentDays}
                  parse={parseDays}
                  invalidMessage={DAYS_MESSAGE}
                  {...draftProps('recentDays')}
                  onSave={(recentDays, focus) => saveRules('recentDays', () => ({ recentDays }), focus)}
                />
              </div>
            </Section>

            <Section title="Automatic fetch">
              <Subtitle>Does by itself what “Fetch &amp; merge requests” does, for every project with a remote</Subtitle>
              <SelectField
                id="auto-fetch"
                label="Fetch"
                hint="Counted from the last fetch of every project: when that is older, a fetch starts right away. Runs only while the app is open and the computer has a connection."
                saved={settings.autoFetchMinutes}
                options={AUTO_FETCH_MINUTES.map((value) => ({ value, label: autoFetchLabel(value) }))}
                disabled={busy || saving.autoFetch === true}
                failure={failureAt('autoFetch')}
                onSave={(minutes, focus) => void change('autoFetch', () => api.setAutoFetchMinutes(minutes), focus)}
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

            <Section title="Applications">
              <Subtitle>What “Open in the editor” and “Open in the terminal” start</Subtitle>
              <div className="space-y-2">
                <DraftField
                  id="editor-app"
                  label="Editor"
                  labelClassName="w-16"
                  inputClassName="w-64"
                  saved={settings.applications.editorApp}
                  parse={parseAppName}
                  invalidMessage="Enter the name of an application, not a path"
                  {...draftProps('editorApp')}
                  onSave={(name, focus) => saveApplication('editorApp', name, focus)}
                />
                <DraftField
                  id="terminal-app"
                  label="Terminal"
                  labelClassName="w-16"
                  inputClassName="w-64"
                  saved={settings.applications.terminalApp}
                  parse={parseAppName}
                  invalidMessage="Enter the name of an application, not a path"
                  {...draftProps('terminalApp')}
                  onSave={(name, focus) => saveApplication('terminalApp', name, focus)}
                />
              </div>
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
