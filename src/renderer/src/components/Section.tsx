import { useId, type ReactNode } from 'react'

/** A titled block of the project detail: a rule above, no box around it. */
export function Section({
  title,
  count,
  aside,
  children
}: {
  title: string
  /** A number, or text such as `4 of 9` when part of the rows are hidden. */
  count?: number | string
  aside?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="border-t border-line px-6 py-4">
      <div className="mb-2 flex items-center gap-2">
        <h2 id={id} className="text-base font-semibold text-fg">
          {title}
        </h2>
        {count !== undefined && <span className="text-muted">{count}</span>}
        {aside && <div className="ml-auto flex items-center gap-2 text-sm text-muted">{aside}</div>}
      </div>
      {children}
    </section>
  )
}
