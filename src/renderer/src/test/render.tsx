import type { ReactElement } from 'react'
import { render } from '@testing-library/react'
import { CockpitProvider } from '../state/cockpit'
import type { FakeApi } from './fakeApi'

/** Renders a view inside a `CockpitProvider` over the fake API. */
export function renderWithApi(ui: ReactElement, fake: FakeApi) {
  return render(<CockpitProvider api={fake.api}>{ui}</CockpitProvider>)
}
