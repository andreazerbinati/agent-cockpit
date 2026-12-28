// Glossary "Kept as reference": the rules the main process and the renderer share. Pure.
import type { Branch } from './model'

/** The longest note, in UTF-16 code units, after the white space around it is removed. */
export const MAX_REFERENCE_NOTE = 500

/**
 * True when the branch can be kept as reference: it is unmerged and has no open merge request, which
 * is work under review. A mark on a branch that stops being so does not hold.
 */
export function canKeepAsReference(branch: Pick<Branch, 'unmerged' | 'mergeRequests'>): boolean {
  return branch.unmerged && !branch.mergeRequests.some((mr) => mr.state === 'opened')
}

/**
 * True for an unmerged branch that is work in flight: it counts as unmerged, makes its project active
 * and is always drawn in the lane graph. A branch kept as reference is unmerged but none of these.
 */
export function countsAsUnmerged(branch: Pick<Branch, 'unmerged' | 'reference'>): boolean {
  return branch.unmerged && branch.reference?.held !== true
}

/** The mark of one branch, as `references.json` holds it. */
export interface ReferenceMark {
  /** Full hash of the commit the branch was on when it was kept. */
  tip: string
  /** Empty without a note. */
  note: string
}

/** The marks of one project, by branch name; also the ones that no longer hold. */
export type ReferenceMarks = ReadonlyMap<string, ReferenceMark>
