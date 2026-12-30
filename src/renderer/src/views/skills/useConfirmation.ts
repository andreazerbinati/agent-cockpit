import { useState } from 'react'
import { rejectionText } from '../../lib/rejection'

/**
 * The state of a dialog that confirms one operation. When `run` rejects, `failure` says why and the
 * operation can be confirmed again; when it resolves, `run` has closed the dialog.
 */
export function useConfirmation(
  run: () => Promise<void>,
  failureText: string
): { busy: boolean; failure: string | null; confirm: () => void } {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const confirm = (): void => {
    setBusy(true)
    setFailure(null)
    run().catch((error: unknown) => {
      setFailure(rejectionText(error, failureText))
      setBusy(false)
    })
  }
  return { busy, failure, confirm }
}
