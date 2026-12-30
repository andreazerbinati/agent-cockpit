// Deleting personal skills from the skill inspector: the dialog that confirms the deletion and the
// list of what was deleted.
import { useState } from 'react'
import type { DeletableSkill, SkillDeletion } from '@shared/skill-deletion'
import { AGENT_LABEL } from '@shared/skills'
import { useCockpit } from '../../state/cockpit'
import { shortRepository } from '../../state/skills'
import { plural, tildify } from '../../lib/format'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { DoneList } from './DoneList'
import { useConfirmation } from './useConfirmation'

export function nameOf({ folder, skills }: DeletableSkill): string {
  return skills[0]?.name ?? folder
}

export function repositoryOf({ skills }: DeletableSkill): string {
  return shortRepository(skills.find((skill) => skill.installedFrom !== null)?.installedFrom ?? '')
}

function consequence(target: DeletableSkill): string {
  switch (target.removal) {
    case 'installed':
      return `Installed from ${repositoryOf(target)}: it is removed for every agent it was installed for, and a copy goes to the Trash`
    case 'folder':
      return 'The folder goes to the Trash'
    case 'links':
      return `Only the ${target.skills.length === 1 ? 'link is' : 'links are'} removed: the folder stays in ${tildify(target.folder)}`
  }
}

function outcome(target: DeletableSkill): string {
  switch (target.removal) {
    case 'installed':
      return `a copy is in the Trash; it was installed from ${repositoryOf(target)}`
    case 'folder':
      return 'in the Trash'
    case 'links':
      return `the folder is still in ${tildify(target.folder)}`
  }
}

/** Confirms the deletion of `targets`, as they were when it opened: they do not follow a new read. */
export function DeleteSkillsDialog({
  targets,
  onClose,
  onDeleted
}: {
  targets: readonly DeletableSkill[]
  onClose: () => void
  /** Called with what became of each folder; the dialog is still open. */
  onDeleted: (deletions: SkillDeletion[]) => void
}) {
  const api = useCockpit()
  const [folders] = useState(() => targets.map(({ folder, skills }) => ({ folder, ids: skills.map(({ id }) => id) })))
  const [only] = targets
  const single = targets.length === 1 && only !== undefined
  const confirmation = useConfirmation(
    async () => onDeleted(await api.deleteSkills(folders)),
    single ? "Couldn't delete the skill." : "Couldn't delete the skills."
  )
  return (
    <ConfirmDialog
      status=""
      ready
      title={single ? `Delete ${nameOf(only)}?` : `Delete ${targets.length} skills?`}
      confirmLabel={single ? 'Delete skill' : `Delete ${targets.length} skills`}
      busy={confirmation.busy}
      failure={confirmation.failure}
      onConfirm={confirmation.confirm}
      onClose={onClose}
    >
      <ul aria-label="Skills to delete" className="m-0 list-none space-y-3 p-0">
        {targets.map((target) => (
          <li key={target.folder}>
            <div className="font-medium">{nameOf(target)}</div>
            {target.skills.map((skill) => (
              <div key={skill.id} className="text-muted">
                {AGENT_LABEL[skill.agent]} <span className="break-all font-mono text-xs">{tildify(skill.path)}</span>
              </div>
            ))}
            <div className="text-muted">{consequence(target)}</div>
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  )
}

/** The skills deleted since the list was last dismissed, with where each one still is. */
export function DeletedSkills({ deleted, onDismiss }: { deleted: readonly DeletableSkill[]; onDismiss: () => void }) {
  return (
    <DoneList
      title={`Deleted ${plural(deleted.length, 'skill')}.`}
      label="Deleted skills"
      items={deleted.map((target) => ({ folder: target.folder, name: nameOf(target), text: outcome(target) }))}
      onDismiss={onDismiss}
    />
  )
}
