import { useCallback, useMemo, useRef, useState } from 'react'
import { MockToast } from './components/MockToast'
import { Overview, type OverviewUi } from './views/overview/Overview'
import { ProjectDetail } from './views/project/ProjectDetail'

type View = { kind: 'overview' } | { kind: 'project'; id: string }

/**
 * The app shell: the overview or one project's detail. The view is plain React state; the overview's
 * filter, quiet-list toggle and scroll offset live here so they survive a visit to a project.
 */
export function App() {
  const [view, setView] = useState<View>({ kind: 'overview' })
  const [filter, setFilter] = useState('')
  const [quietOpen, setQuietOpen] = useState(false)
  const scrollTopRef = useRef(0)
  // The project last opened: the overview focuses its button when the developer comes back.
  const [focusProjectId, setFocusProjectId] = useState<string | null>(null)

  const ui = useMemo<OverviewUi>(
    () => ({ filter, setFilter, quietOpen, setQuietOpen, scrollTopRef }),
    [filter, quietOpen]
  )
  const openProject = useCallback((id: string) => {
    setFocusProjectId(id)
    setView({ kind: 'project', id })
  }, [])
  const back = useCallback(() => setView({ kind: 'overview' }), [])

  const focusUsed = useCallback(() => setFocusProjectId(null), [])

  return (
    <div className="h-full bg-bg text-fg">
      {view.kind === 'overview' ? (
        <Overview ui={ui} onOpenProject={openProject} focusProjectId={focusProjectId} onFocusUsed={focusUsed} />
      ) : (
        <ProjectDetail key={view.id} projectId={view.id} onBack={back} />
      )}
      <MockToast />
    </div>
  )
}
