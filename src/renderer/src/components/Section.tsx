import { useId, type ReactNode } from 'react'

/**
 * What sets one section apart from the next: a rule stronger than the one between rows, and
 * more room around it than a row is tall. Shared with the sections that cannot use `Section`.
 * The first section sits under the bar of the view, which already draws a rule.
 */
export const SECTION_FRAME = 'border-t border-line-strong pt-8 pb-6 first:border-t-0'
export const SECTION_TITLE = 'text-lg font-semibold text-fg'

/** A titled block of a view: a rule above, no box around it. */
export function Section({
  title,
  count,
  beside,
  aside,
  flush = false,
  children
}: {
  title: string
  /** A number, or text such as `4 of 9` when part of the rows are hidden. */
  count?: number | string
  /** Controls right after the title. */
  beside?: ReactNode
  aside?: ReactNode
  /** The rows run from edge to edge and bring their own gutter, as in the overview. */
  flush?: boolean
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${SECTION_FRAME} ${flush ? '' : 'px-6'}`}>
      <div className={`mb-3 flex items-baseline gap-2 ${flush ? 'px-4' : ''}`}>
        <h2 id={id} className={SECTION_TITLE}>
          {title}
        </h2>
        {count !== undefined && <span className="text-muted">{count}</span>}
        {beside && <div className="ml-2 flex items-center gap-2 text-sm text-muted">{beside}</div>}
        {aside && <div className="ml-auto flex items-center gap-2 text-sm text-muted">{aside}</div>}
      </div>
      {children}
    </section>
  )
}
