import { useCockpit, fireAndForget } from '../state/cockpit'
import { IconButton } from './Button'
import { CodeIcon, FolderIcon, TerminalIcon } from './icons'

/** Open a checkout in the editor, the terminal or the Finder. `what` names it for the tooltips. */
export function OpenButtons({ path, what, disabled }: { path: string; what: string; disabled?: boolean }) {
  const api = useCockpit()
  return (
    <span className="inline-flex items-center">
      <IconButton
        label={`Open ${what} in the editor`}
        disabled={disabled}
        onClick={() => fireAndForget(api.openPath(path, 'editor'))}
      >
        <CodeIcon />
      </IconButton>
      <IconButton
        label={`Open ${what} in the terminal`}
        disabled={disabled}
        onClick={() => fireAndForget(api.openPath(path, 'terminal'))}
      >
        <TerminalIcon />
      </IconButton>
      <IconButton
        label={`Show ${what} in the Finder`}
        disabled={disabled}
        onClick={() => fireAndForget(api.openPath(path, 'finder'))}
      >
        <FolderIcon />
      </IconButton>
    </span>
  )
}
