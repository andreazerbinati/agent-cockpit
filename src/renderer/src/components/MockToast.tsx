import { useEffect, useState } from 'react'
import { MOCK_ACTION_EVENT } from '../mock/events'

/** Shows what the mock API did instead of opening something. Silent when the real API is in use. */
export function MockToast() {
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAction = (event: Event): void => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return
      setMessage(event.detail)
      clearTimeout(timer)
      timer = setTimeout(() => setMessage(null), 3500)
    }
    window.addEventListener(MOCK_ACTION_EVENT, onAction)
    return () => {
      window.removeEventListener(MOCK_ACTION_EVENT, onAction)
      clearTimeout(timer)
    }
  }, [])

  if (!message) return null
  return (
    <div
      role="status"
      className="pointer-events-none fixed bottom-4 left-1/2 z-50 max-w-[80vw] -translate-x-1/2 truncate rounded-md border border-line-strong bg-raised px-3 py-1.5 text-sm text-fg shadow-lg shadow-shadow/40"
    >
      <span className="mr-2 text-xs uppercase tracking-wide text-faint">Prototype</span>
      {message}
    </div>
  )
}
