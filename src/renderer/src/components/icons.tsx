import type { ReactNode, SVGProps } from 'react'

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  size?: number
}

function Icon({ size = 14, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  )
}

export const ArrowLeftIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M13 8H3M7 4 3 8l4 4" />
  </Icon>
)
export const RefreshIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" />
  </Icon>
)
export const CloudIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.5 12.5a3 3 0 0 1-.4-5.97 4 4 0 0 1 7.7.07 2.95 2.95 0 0 1-.3 5.9z" />
  </Icon>
)
export const CloudDownIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.5 11.5a3 3 0 0 1-.4-5.97A4 4 0 0 1 11.8 5.6a2.95 2.95 0 0 1-.3 5.9M8 7v6m-2-2 2 2 2-2" />
  </Icon>
)
export const CodeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m5.5 4.5-3.5 3.5 3.5 3.5M10.5 4.5 14 8l-3.5 3.5" />
  </Icon>
)
export const TerminalIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
    <path d="m4.5 6.25 2 1.75-2 1.75M8.25 10h3" />
  </Icon>
)
export const FolderIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M1.75 4.5a1 1 0 0 1 1-1h3l1.5 1.75h5a1 1 0 0 1 1 1v5.25a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1z" />
  </Icon>
)
export const ExternalIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 2.5h4.5V7M13.5 2.5 7 9M11.5 9.5v3a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h3" />
  </Icon>
)
export const ChevronRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </Icon>
)
export const SearchIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.25 10.25 3.25 3.25" />
  </Icon>
)
export const WarningIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8 2.25 14.25 13H1.75zM8 6.5v3M8 11.25v.01" />
  </Icon>
)
export const InfoIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.25v3.5M8 5v.01" />
  </Icon>
)
export const LockIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.25" y="7" width="9.5" height="6.75" rx="1.25" />
    <path d="M5.25 7V5a2.75 2.75 0 0 1 5.5 0v2" />
  </Icon>
)
export const StashIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2 4.5h12v2H2zM3 6.5V13h10V6.5M6.5 9h3" />
  </Icon>
)
export const BranchIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="4.5" cy="3.5" r="1.5" />
    <circle cx="4.5" cy="12.5" r="1.5" />
    <circle cx="11.5" cy="5.5" r="1.5" />
    <path d="M4.5 5v6M11.5 7a4 4 0 0 1-4 4H6" />
  </Icon>
)
export const WorktreeIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="2" y="2.5" width="12" height="4" rx="1" />
    <rect x="2" y="9.5" width="12" height="4" rx="1" />
  </Icon>
)
export const MergeRequestIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="4.5" cy="3.5" r="1.5" />
    <circle cx="4.5" cy="12.5" r="1.5" />
    <circle cx="11.5" cy="12.5" r="1.5" />
    <path d="M4.5 5v6M11.5 11V7a2 2 0 0 0-2-2H8M9.5 3 8 5l1.5 2" />
  </Icon>
)
export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m3 8.5 3 3 7-7" />
  </Icon>
)
export const SkillIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8 1.75 9.6 6.4l4.65 1.6-4.65 1.6L8 14.25 6.4 9.6 1.75 8 6.4 6.4z" />
  </Icon>
)
export const GearIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="1.9" />
    <path d="M6.89 3.54L7.00 1.68L9.00 1.68L9.11 3.54L10.37 4.06L11.76 2.82L13.18 4.24L11.94 5.63L12.46 6.89L14.32 7.00L14.32 9.00L12.46 9.11L11.94 10.37L13.18 11.76L11.76 13.18L10.37 11.94L9.11 12.46L9.00 14.32L7.00 14.32L6.89 12.46L5.63 11.94L4.24 13.18L2.82 11.76L4.06 10.37L3.54 9.11L1.68 9.00L1.68 7.00L3.54 6.89L4.06 5.63L2.82 4.24L4.24 2.82L5.63 4.06z" />
  </Icon>
)
export const CloseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Icon>
)
// Two Zs and not a clock, which is the glyph of the Pending class.
export const SnoozeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 7h5.5l-5.5 6.5H8M10 2.5h3.75L10 7h3.75" />
  </Icon>
)
export const PlayIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 3.25v9.5L12.5 8z" />
  </Icon>
)
export const SunIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="2.75" />
    <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.05 1.05M11.55 11.55l1.05 1.05M3.4 12.6l1.05-1.05M11.55 4.45l1.05-1.05" />
  </Icon>
)
export const MoonIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M13.25 9.5A5.5 5.5 0 0 1 6.5 2.75a5.5 5.5 0 1 0 6.75 6.75z" />
  </Icon>
)

// Class glyphs: a distinct shape per class so colour is never the only carrier.
export const PendingGlyph = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M8 4.75V8l2.25 1.5" />
  </Icon>
)
export const ReviewGlyph = (p: IconProps) => (
  <Icon {...p}>
    <path d="M1.5 8s2.3-4.25 6.5-4.25S14.5 8 14.5 8s-2.3 4.25-6.5 4.25S1.5 8 1.5 8z" />
    <circle cx="8" cy="8" r="1.75" />
  </Icon>
)
export const SafeGlyph = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="5.75" />
    <path d="m5.5 8.25 1.75 1.75 3.25-3.5" />
  </Icon>
)
export const KeepGlyph = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M5.5 8h5" />
  </Icon>
)
