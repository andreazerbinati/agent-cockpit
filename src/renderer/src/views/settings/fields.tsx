// The controls of the settings page that hold something typed and not saved yet.
import { useId, useRef, useState, type ReactNode } from 'react'
import { Button, IconButton } from '../../components/Button'
import { CloseIcon } from '../../components/icons'

const FIELD =
  'h-7 rounded-md border border-line-strong bg-bg px-2 text-sm text-fg placeholder:text-faint focus-visible:outline-offset-0 disabled:opacity-45'

export function Alert({ id, inline = false, children }: { id?: string; inline?: boolean; children: ReactNode }) {
  return (
    <p id={id} role="alert" className={`m-0 text-sm text-danger ${inline ? 'min-w-0' : 'mt-1.5'}`}>
      {children}
    </p>
  )
}

/**
 * A labelled field saved when it loses the focus or on Enter; Escape discards what was typed. It shows
 * the saved value again once the save ends, whether it was saved or refused.
 */
export function DraftField<T extends string | number>({
  id,
  label,
  labelClassName = '',
  saved,
  range,
  inputClassName,
  unit,
  hint,
  parse,
  invalidMessage,
  disabled,
  failure,
  onClearFailure,
  onSave
}: {
  id: string
  label: string
  labelClassName?: string
  saved: T
  /** Makes it a field for a whole number between the two limits. */
  range?: { min: number; max: number }
  inputClassName: string
  /** The words after the field. */
  unit?: string
  /** What the value does, on its own line below the field. */
  hint?: string
  /** The value what was typed stands for; null when it cannot be saved. */
  parse: (text: string) => T | null
  invalidMessage: string
  disabled: boolean
  failure: ReactNode
  onClearFailure: () => void
  /** Settles when the value was saved or refused. `focus`: see `change` in `SettingsView`. */
  onSave: (value: T, focus: Element[]) => Promise<unknown>
}) {
  // What is typed and not saved yet; null shows the saved value.
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const discarding = useRef(false)
  const unitId = unit === undefined ? undefined : `${id}-unit`
  const hintId = hint === undefined ? undefined : `${id}-hint`
  const errorId = invalid ? `${id}-error` : undefined

  const commit = async (focus: Element[]): Promise<void> => {
    if (draft === null || disabled) return
    const value = parse(draft)
    if (value === null) {
      setInvalid(true)
      onClearFailure()
      return
    }
    if (value !== saved) await onSave(value, focus)
    setDraft(null)
  }

  const row = (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className={`shrink-0 text-sm font-medium text-fg ${labelClassName}`}>
        {label}
      </label>
      <input
        id={id}
        type={range ? 'number' : 'text'}
        min={range?.min}
        max={range?.max}
        step={range ? 1 : undefined}
        value={draft ?? String(saved)}
        disabled={disabled}
        aria-invalid={invalid}
        aria-describedby={[unitId, hintId, errorId].filter(Boolean).join(' ') || undefined}
        onChange={(e) => {
          setDraft(e.target.value)
          setInvalid(false)
          onClearFailure()
        }}
        onBlur={() => {
          if (!discarding.current) void commit([])
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void commit([e.currentTarget])
          if (e.key === 'Escape') {
            setDraft(null)
            setInvalid(false)
            discarding.current = true
            e.currentTarget.blur()
            discarding.current = false
          }
        }}
        className={`${FIELD} ${inputClassName}`}
      />
      {unit !== undefined && (
        <span id={unitId} className="shrink-0 text-sm text-muted">
          {unit}
        </span>
      )}
      {/* On the same line: a message that moved what is below would make the click that caused the blur miss. */}
      {invalid && (
        <Alert id={errorId} inline>
          {invalidMessage}
        </Alert>
      )}
      {failure}
    </div>
  )
  if (hint === undefined) return row
  return (
    <div>
      {row}
      <p id={hintId} className="m-0 mt-1 text-sm text-muted">
        {hint}
      </p>
    </div>
  )
}

/** A labelled choice between a few numbers, saved as soon as one is chosen. */
export function SelectField<T extends number>({
  id,
  label,
  hint,
  saved,
  options,
  disabled,
  failure,
  onSave
}: {
  id: string
  label: string
  hint: string
  saved: T
  options: readonly { value: T; label: string }[]
  disabled: boolean
  failure: ReactNode
  /** `focus`: see `change` in `SettingsView`. */
  onSave: (value: T, focus: Element[]) => void
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="shrink-0 text-sm font-medium text-fg">
          {label}
        </label>
        <select
          id={id}
          value={saved}
          disabled={disabled}
          aria-describedby={`${id}-hint`}
          onChange={(e) => {
            const chosen = options.find((option) => String(option.value) === e.target.value)
            if (chosen) onSave(chosen.value, [e.currentTarget])
          }}
          className={FIELD}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {failure}
      </div>
      <p id={`${id}-hint`} className="m-0 mt-1 text-sm text-muted">
        {hint}
      </p>
    </div>
  )
}

/** A list of short values, each removable, with a field to add one. */
export function ListField({
  title,
  hint,
  values,
  max,
  isValid,
  invalidMessage,
  fullMessage,
  inputLabel,
  placeholder,
  addText,
  removeLabel,
  disabled,
  failure,
  onClearFailure,
  onSave
}: {
  title: string
  hint: string
  values: string[]
  max: number
  isValid: (value: string) => boolean
  invalidMessage: string
  fullMessage: string
  inputLabel: string
  placeholder: string
  /** The text of the button that adds. */
  addText: string
  removeLabel: (value: string) => string
  disabled: boolean
  failure: ReactNode
  onClearFailure: () => void
  /** Resolves with whether the list was saved. `focus`: see `change` in `SettingsView`. */
  onSave: (edit: (values: string[]) => string[], focus: (Element | null)[]) => Promise<boolean>
}) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const errorId = useId()

  const refuse = (message: string): void => {
    setError(message)
    onClearFailure()
  }

  const add = async (): Promise<void> => {
    const value = text.trim()
    if (!isValid(value)) refuse(invalidMessage)
    else if (values.includes(value)) refuse('Already in the list')
    else if (values.length >= max) refuse(fullMessage)
    else if (await onSave((latest) => [...latest, value], [document.activeElement])) setText('')
  }

  const remove = (value: string): void => {
    setError(null)
    void onSave(
      (latest) => latest.filter((v) => v !== value),
      [document.activeElement, addRef.current]
    )
  }

  return (
    <div className="mt-5">
      <h3 id={titleId} className="text-sm font-medium text-fg">
        {title}
      </h3>
      <p className="m-0 mt-0.5 text-sm text-muted">{hint}</p>
      {values.length > 0 && (
        <ul aria-labelledby={titleId} className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
          {values.map((value) => (
            <li
              key={value}
              className="inline-flex max-w-full items-center rounded-md border border-line-strong bg-raised pl-2 text-sm text-fg"
            >
              <code className="truncate" title={value}>
                {value}
              </code>
              <IconButton
                label={removeLabel(value)}
                disabled={disabled}
                onClick={() => remove(value)}
                className="shrink-0"
              >
                <CloseIcon size={12} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex items-center gap-2">
        <input
          type="text"
          aria-label={inputLabel}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : errorId}
          value={text}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
            onClearFailure()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add()
            if (e.key === 'Escape') {
              setText('')
              setError(null)
              onClearFailure()
              e.currentTarget.blur()
            }
          }}
          className={`${FIELD} w-48`}
        />
        <Button ref={addRef} disabled={disabled} onClick={() => void add()}>
          {addText}
        </Button>
      </div>
      {error !== null && <Alert id={errorId}>{error}</Alert>}
      {failure}
    </div>
  )
}
