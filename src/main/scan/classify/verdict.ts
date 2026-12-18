import type { ClassVerdict, ItemClass } from '@shared/model'
import type { ReasonCode } from '@shared/reasons'

export type VerdictData = Record<string, string | number>

/** Builds a verdict; keys whose value is undefined are left out, and `data` is omitted when empty. */
export function verdict(
  itemClass: ItemClass,
  reason: ReasonCode,
  data?: Record<string, string | number | undefined>
): ClassVerdict {
  const kept: VerdictData = {}
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value !== undefined) kept[key] = value
  }
  return Object.keys(kept).length > 0 ? { class: itemClass, reason, data: kept } : { class: itemClass, reason }
}
