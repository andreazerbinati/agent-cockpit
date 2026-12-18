import { createMockApi, type MockScenario } from './api'

/**
 * Installs the mock as `window.cockpit` when there is no preload script (the renderer served alone in
 * a browser). `?mock=empty` shows the first-read state with no projects.
 */
export function installMockIfNeeded(): void {
  if (typeof window.cockpit !== 'undefined') return
  const scenario: MockScenario =
    new URLSearchParams(window.location.search).get('mock') === 'empty' ? 'empty' : 'default'
  window.cockpit = createMockApi({ scenario })
}
