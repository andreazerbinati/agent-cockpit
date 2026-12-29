import type { ItemClass } from '@shared/model'
import { CLASS_LABEL } from '@shared/reasons'
import { CLASS_ORDER } from '../state/selectors'
import { Button } from './Button'
import { ClassGlyph } from './ClassBadge'

/** One button per class, pressed while its rows are shown. `rows` names them, as in "branches". */
export function ClassFilter({
  rows,
  shown,
  counts,
  onToggle,
  canShowAll,
  onShowAll
}: {
  rows: string
  shown: ReadonlySet<ItemClass>
  counts: Record<ItemClass, number>
  onToggle: (cls: ItemClass) => void
  /** Some row is hidden by the filter. */
  canShowAll: boolean
  onShowAll: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div role="group" aria-label={`Show ${rows} by class`} className="flex flex-wrap gap-1.5">
        {CLASS_ORDER.map((cls) => {
          const on = shown.has(cls)
          return (
            <button
              key={cls}
              type="button"
              aria-pressed={on}
              title={`${on ? 'Hide' : 'Show'} the ${rows} of class ${CLASS_LABEL[cls]}`}
              onClick={() => onToggle(cls)}
              className={`inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-sm ${
                on
                  ? 'border-line-strong bg-raised text-fg'
                  : 'border-line bg-transparent text-muted hover:bg-hover'
              }`}
            >
              <ClassGlyph cls={cls} />
              {CLASS_LABEL[cls]}
              <span className={on ? 'text-fg' : 'text-muted'}>{counts[cls]}</span>
            </button>
          )
        })}
      </div>
      {canShowAll && (
        <Button variant="ghost" onClick={onShowAll} title={`Show the ${rows} of every class`}>
          Show all
        </Button>
      )}
    </div>
  )
}
