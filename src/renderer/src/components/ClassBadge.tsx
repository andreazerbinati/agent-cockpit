import type { JSX } from 'react'
import type { ItemClass } from '@shared/model'
import { CLASS_LABEL } from '@shared/reasons'
import { KeepGlyph, PendingGlyph, ReviewGlyph, SafeGlyph, type IconProps } from './icons'

export const CLASS_TEXT: Record<ItemClass, string> = {
  pending: 'text-pending',
  review: 'text-review',
  safe: 'text-safe',
  keep: 'text-keep'
}

const CLASS_PILL: Record<ItemClass, string> = {
  pending: 'text-pending bg-pending/12 border-pending/30',
  review: 'text-review bg-review/12 border-review/30',
  safe: 'text-safe bg-safe/12 border-safe/30',
  keep: 'text-keep bg-keep/10 border-keep/25'
}

const GLYPH: Record<ItemClass, (p: IconProps) => JSX.Element> = {
  pending: PendingGlyph,
  review: ReviewGlyph,
  safe: SafeGlyph,
  keep: KeepGlyph
}

export function ClassGlyph({ cls, size = 12 }: { cls: ItemClass; size?: number }) {
  const Glyph = GLYPH[cls]
  return <Glyph size={size} className={CLASS_TEXT[cls]} />
}

/** The class as a pill: glyph and text label. */
export function ClassBadge({ cls }: { cls: ItemClass }) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-1.5 text-xs leading-4 ${CLASS_PILL[cls]}`}
    >
      <ClassGlyph cls={cls} size={11} />
      {CLASS_LABEL[cls]}
    </span>
  )
}
