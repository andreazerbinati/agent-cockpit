// Updating installed skills from the skill inspector: the dialog that confirms the update and the list
// of what was updated.
import { useState } from 'react'
import type { DeletableSkill } from '@shared/skill-deletion'
import type { SkillUpdateOutcome } from '@shared/skill-updates'
import { useCockpit } from '../../state/cockpit'
import { plural } from '../../lib/format'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { DoneList } from './DoneList'
import { nameOf, repositoryOf } from './SkillDeletion'
import { useConfirmation } from './useConfirmation'

/** An installed skill to update, as every agent that has it shows it. */
export interface UpdatableSkill {
  target: DeletableSkill
  /** True when the update would overwrite changes of the developer. */
  changedLocally: boolean
}

function SkillNames({ label, skills }: { label: string; skills: readonly UpdatableSkill[] }) {
  return (
    <ul aria-label={label} className="m-0 mt-1 list-none space-y-0.5 p-0">
      {skills.map(({ target }) => (
        <li key={target.folder} className="flex flex-wrap gap-x-3">
          <span className="break-all font-medium">{nameOf(target)}</span>
          <span className="break-all text-muted">{repositoryOf(target)}</span>
        </li>
      ))}
    </ul>
  )
}

/** Confirms the update of `skills`, as they were when it opened: they do not follow a new read. */
export function UpdateSkillsDialog({
  skills,
  others,
  onClose,
  onUpdated,
  onFailed
}: {
  skills: readonly UpdatableSkill[]
  /** How many selected skills have no update to install. */
  others: number
  onClose: () => void
  /** Called with what became of each skill; the dialog is still open. */
  onUpdated: (outcomes: SkillUpdateOutcome[]) => void
  /** Called when the update gave no result: some skills may have changed all the same. */
  onFailed: () => void
}) {
  const api = useCockpit()
  const [request] = useState(() =>
    skills.map(({ target, changedLocally }) => ({ folder: target.folder, overwrite: changedLocally }))
  )
  const changed = skills.filter(({ changedLocally }) => changedLocally)
  const unchanged = skills.filter(({ changedLocally }) => !changedLocally)
  const [only] = skills
  const single = skills.length === 1 && only !== undefined
  const confirmation = useConfirmation(
    async () => {
      try {
        onUpdated(await api.updateSkills(request))
      } catch (error) {
        onFailed()
        throw error
      }
    },
    single ? "Couldn't update the skill." : "Couldn't update the skills."
  )
  return (
    <ConfirmDialog
      title={single ? `Update ${nameOf(only.target)}?` : `Update ${skills.length} skills?`}
      confirmLabel={single ? 'Update skill' : `Update ${skills.length} skills`}
      variant="primary"
      busyText="Updating…"
      status=""
      ready
      busy={confirmation.busy}
      failure={confirmation.failure}
      onConfirm={confirmation.confirm}
      onClose={onClose}
    >
      <p className="m-0 text-muted">
        The latest version is installed from the repository of each skill, for every agent that has it. Agents follow the
        instructions of a skill: update only from repositories you trust.
      </p>
      {changed.length > 0 && (
        <div className="rounded-md border border-danger/50 px-3 py-2">
          <p className="m-0 font-medium text-danger">
            {changed.length === 1 ? '1 skill has' : `${changed.length} skills have`} local changes that will be overwritten
          </p>
          <SkillNames label="Skills with local changes" skills={changed} />
          <p className="m-0 mt-1 text-muted">
            A copy with your changes goes to the Trash first. To keep a skill as it is, cancel and clear its checkbox.
          </p>
        </div>
      )}
      {unchanged.length > 0 && <SkillNames label="Skills to update" skills={unchanged} />}
      {others > 0 && (
        <p className="m-0 text-muted">
          {others === 1 ? 'Another selected skill has' : `${others} other selected skills have`} no update to install and
          will not change.
        </p>
      )}
    </ConfirmDialog>
  )
}

/** A skill that was updated. */
export interface UpdatedSkill {
  target: DeletableSkill
  copyInTrash: boolean
}

/** The skills updated since the list was last dismissed. */
export function UpdatedSkills({ updated, onDismiss }: { updated: readonly UpdatedSkill[]; onDismiss: () => void }) {
  return (
    <DoneList
      title={`Updated ${plural(updated.length, 'skill')}.`}
      label="Updated skills"
      items={updated.map(({ target, copyInTrash }) => ({
        folder: target.folder,
        name: nameOf(target),
        text: `from ${repositoryOf(target)}${copyInTrash ? '; a copy with your changes is in the Trash' : ''}`
      }))}
      onDismiss={onDismiss}
    />
  )
}
