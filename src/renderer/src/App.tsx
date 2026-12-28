import { useCallback, useMemo, useRef, useState } from 'react'
import { MockToast } from './components/MockToast'
import { Overview, type OverviewUi } from './views/overview/Overview'
import { ProjectDetail } from './views/project/ProjectDetail'
import { SettingsView } from './views/settings/SettingsView'
import { SkillsView } from './views/skills/SkillsView'

type View = { kind: 'overview' } | { kind: 'project'; id: string } | { kind: 'skills' } | { kind: 'settings' }

/**
 * The app shell: the overview, one project's detail, the skill inspector, or the settings. The view is plain
 * React state; the overview's filter, list toggles and scroll offset live here so they survive a visit to a project.
 */
export function App() {
  const [view, setView] = useState<View>({ kind: 'overview' })
  const [filter, setFilter] = useState('')
  const [quietOpen, setQuietOpen] = useState(false)
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const scrollTopRef = useRef(0)
  // The project last opened: the overview focuses its button when the developer comes back.
  const [focusProjectId, setFocusProjectId] = useState<string | null>(null)

  const ui = useMemo<OverviewUi>(
    () => ({ filter, setFilter, quietOpen, setQuietOpen, snoozedOpen, setSnoozedOpen, scrollTopRef }),
    [filter, quietOpen, snoozedOpen]
  )
  const openProject = useCallback((id: string) => {
    setFocusProjectId(id)
    setView({ kind: 'project', id })
  }, [])
  const back = useCallback(() => setView({ kind: 'overview' }), [])
  const openSkills = useCallback(() => setView({ kind: 'skills' }), [])
  const openSettings = useCallback(() => setView({ kind: 'settings' }), [])

  const focusUsed = useCallback(() => setFocusProjectId(null), [])

  return (
    <div className="h-full bg-bg text-fg">
      {view.kind === 'overview' ? (
        <Overview
          ui={ui}
          onOpenProject={openProject}
          onOpenSkills={openSkills}
          onOpenSettings={openSettings}
          focusProjectId={focusProjectId}
          onFocusUsed={focusUsed}
        />
      ) : view.kind === 'skills' ? (
        <SkillsView onBack={back} />
      ) : view.kind === 'settings' ? (
        <SettingsView onBack={back} />
      ) : (
        <ProjectDetail key={view.id} projectId={view.id} onBack={back} />
      )}
      <MockToast />
    </div>
  )
}
