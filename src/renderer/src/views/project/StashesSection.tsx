import type { Stash } from '@shared/model'
import { useNow } from '../../state/useNow'
import { formatAgo, formatDateTime } from '../../lib/format'
import { ChevronRightIcon } from '../../components/icons'
import { TABLE, TD, TH } from '../../components/table'

export function StashesSection({ stashes }: { stashes: Stash[] }) {
  const now = useNow()
  return (
    <section aria-label="Stashes" className="border-t border-line px-6 py-4">
      {stashes.length === 0 ? (
        <h2 className="text-base font-semibold text-fg">
          Stashes <span className="font-normal text-muted">0</span>
        </h2>
      ) : (
        <details className="group">
          <summary className="flex cursor-default list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon size={12} className="text-muted group-open:rotate-90" />
            <h2 className="text-base font-semibold text-fg">Stashes</h2>
            <span className="text-muted">{stashes.length}</span>
          </summary>
          <table className={`${TABLE} mt-2`}>
            <thead>
              <tr>
                <th className={TH}>Ref</th>
                <th className={TH}>Branch</th>
                <th className={TH}>Message</th>
                <th className={TH}>Date</th>
              </tr>
            </thead>
            <tbody>
              {stashes.map((s) => (
                <tr key={s.sha}>
                  <td className={`${TD} font-mono text-xs text-fg`}>{s.ref}</td>
                  <td className={`${TD} font-mono text-xs text-muted`}>
                    {s.branch ?? '–'}
                    {s.branch !== null && s.branchExists === false && (
                      <span className="ml-1.5 font-sans text-muted">(branch deleted)</span>
                    )}
                  </td>
                  <td className={`${TD} text-fg`}>{s.message}</td>
                  <td className={`${TD} whitespace-nowrap text-muted`} title={formatDateTime(s.date)}>
                    {formatAgo(s.date, now)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  )
}
