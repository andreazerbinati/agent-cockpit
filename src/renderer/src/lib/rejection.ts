/**
 * The message of a rejected API call, without what Electron puts before it
 * (`Error invoking remote method '…': SomeError: `); `fallback` when it has none.
 */
export function rejectionText(error: unknown, fallback = "Couldn't save the settings."): string {
  const text = error instanceof Error ? error.message : String(error)
  const marker = text.lastIndexOf('Error: ')
  if (marker >= 0) return text.slice(marker + 'Error: '.length).trim() || fallback
  return text.startsWith('Error invoking remote method') ? fallback : text.trim() || fallback
}
