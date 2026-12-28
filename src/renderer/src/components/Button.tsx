import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from 'react'

type Variant = 'default' | 'primary' | 'ghost' | 'danger'

const VARIANT: Record<Variant, string> = {
  default: 'border-line-strong bg-raised text-fg hover:bg-hover',
  primary: 'border-accent/50 bg-accent/15 text-accent hover:bg-accent/25',
  ghost: 'border-transparent bg-transparent text-muted hover:bg-hover hover:text-fg',
  danger: 'border-danger/50 bg-transparent text-danger hover:bg-danger/12'
}

interface ButtonProps extends ComponentProps<'button'> {
  variant?: Variant
  icon?: ReactNode
}

/** A compact button: optional leading icon, visible text. */
export function Button({ variant = 'default', icon, children, className = '', type, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-sm disabled:opacity-45 disabled:hover:bg-transparent ${VARIANT[variant]} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  )
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'title'> {
  /** Names the action; becomes both the accessible name and the tooltip. */
  label: string
  children: ReactNode
}

export function IconButton({ label, children, className = '', type, ...rest }: IconButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      aria-label={label}
      title={label}
      className={`inline-flex size-7 items-center justify-center rounded-md border border-transparent text-muted hover:bg-hover hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

/** A link-looking button, e.g. for a merge request number. */
export function LinkButton({ children, className = '', type, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type ?? 'button'}
      className={`inline-flex min-h-6 items-center gap-1 rounded text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}
