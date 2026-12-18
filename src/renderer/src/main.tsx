import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import type { CockpitApi } from '@shared/ipc'
import { App } from './App'
import { CockpitProvider } from './state/cockpit'
import { applyTheme, readTheme } from './state/theme'

/** `window.cockpit` from the preload script, or, with no preload (a plain browser), the mock. */
async function resolveApi(): Promise<CockpitApi> {
  if (typeof window.cockpit === 'undefined') {
    const { installMockIfNeeded } = await import('./mock')
    installMockIfNeeded()
  }
  return window.cockpit
}

applyTheme(readTheme())

const root = document.getElementById('root')
if (!root) throw new Error('Root element not found')

void resolveApi().then((api) => {
  createRoot(root).render(
    <StrictMode>
      <CockpitProvider api={api}>
        <App />
      </CockpitProvider>
    </StrictMode>
  )
})
