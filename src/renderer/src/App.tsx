import { useCallback, useMemo, useRef, useState } from 'react'
import { MockToast } from './components/MockToast'
import { Overview, type OverviewUi } from './views/overview/Overview'
import { ProjectDetail } from './views/project/ProjectDetail'
import { SkillsView } from './views/skills/SkillsView'

type View = { kind: 'overview' } | { kind: 'project'; id: string } | { kind: 'skills' }

/**
 * The app shell: the overview, one project's detail, or the skill inspector. The view is plain React state; the overview's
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
  const openSkills = useCallback(() => setView({ kind: 'skills' }), [])

  const focusUsed = useCallback(() => setFocusProjectId(null), [])

  return (
    <div className="h-full bg-bg text-fg">
      {view.kind === 'overview' ? (
        <Overview
          ui={ui}
          onOpenProject={openProject}
          onOpenSkills={openSkills}
          focusProjectId={focusProjectId}
          onFocusUsed={focusUsed}
        />
      ) : view.kind === 'skills' ? (
        <SkillsView onBack={back} />
      ) : (
        <ProjectDetail key={view.id} projectId={view.id} onBack={back} />
      )}
      <MockToast />
    </div>
  )
}
