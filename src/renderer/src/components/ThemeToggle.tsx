import { useTheme } from '../state/theme'
import { MoonIcon, SunIcon } from './icons'

/** Switches between the dark and the light theme; the icon is the theme a click gives. */
export function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const light = theme === 'light'
  return (
    <button
      type="button"
      role="switch"
      aria-checked={light}
      aria-label="Light theme"
      title={light ? 'Switch to the dark theme' : 'Switch to the light theme'}
      onClick={() => setTheme(light ? 'dark' : 'light')}
      className="inline-flex size-7 items-center justify-center rounded-md border border-transparent text-muted hover:bg-hover hover:text-fg"
    >
      {light ? <MoonIcon /> : <SunIcon />}
    </button>
  )
}
