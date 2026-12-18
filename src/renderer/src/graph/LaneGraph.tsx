import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement
} from 'react'
import type { ItemClass, ProjectGraph } from '@shared/model'
import { CLASS_LABEL } from '@shared/reasons'
import { ClassGlyph } from '../components/ClassBadge'
import { chipsOf, relativeDate, shortHash, type Chip } from './format'
import { layoutLanes, PALETTE_SIZE, type LaneEdge, type LaneLayout } from './layout'
import { compactBoundaries } from './order'

export interface LaneGraphProps {
  graph: ProjectGraph
  /** Controlled selection. Leave it out to let the component keep the selection itself. */
  selectedHash?: string | null
  onSelectCommit?: (hash: string | null) => void
  /** Epoch milliseconds the relative dates are measured from; defaults to the time the graph was read. */
  now?: number
}

export const ROW_HEIGHT = 32
export const LANE_WIDTH = 18
const PAD_X = 14
const DOT_RADIUS = 5
/** From this many commits on, only the rows in view are rendered. */
export const WINDOW_THRESHOLD = 300
const OVERSCAN = 10
const DEFAULT_VIEWPORT = 600
const FADE_LENGTH = ROW_HEIGHT * 0.7

/** Eight lane colours; `index.css` gives each one a value per theme. */
export const LANE_COLORS: readonly string[] = [
  'var(--lane-0)',
  'var(--lane-1)',
  'var(--lane-2)',
  'var(--lane-3)',
  'var(--lane-4)',
  'var(--lane-5)',
  'var(--lane-6)',
  'var(--lane-7)'
]

/** The class colours of the app, so a class looks the same in the graph and in the tables. */
const CLASS_COLOR: Record<ItemClass, string> = {
  pending: 'var(--color-pending)',
  safe: 'var(--color-safe)',
  review: 'var(--color-review)',
  keep: 'var(--color-keep)'
}

const ROOT_STYLE = {
  '--cg-bg': 'var(--color-bg)',
  '--cg-fg': 'var(--color-fg)',
  '--cg-muted': 'var(--color-muted)',
  '--cg-border': 'var(--color-line)',
  '--cg-select': 'color-mix(in srgb, var(--color-accent) 18%, transparent)',
  '--cg-select-edge': 'var(--color-accent)',
  display: 'flex',
  flexDirection: 'column',
  height: '100%',
  minHeight: 0,
  background: 'var(--cg-bg)',
  color: 'var(--cg-fg)',
  fontSize: 'var(--text-sm)',
  fontFamily: 'var(--font-sans)'
} as CSSProperties

const MONO = 'var(--font-mono)'

const laneX = (lane: number): number => PAD_X + lane * LANE_WIDTH
const rowY = (row: number): number => row * ROW_HEIGHT + ROW_HEIGHT / 2
const color = (index: number): string => LANE_COLORS[index % PALETTE_SIZE] ?? 'var(--lane-0)'

/** SVG path of an edge with a known parent: vertical runs joined by smooth S curves. */
function edgePath(edge: LaneEdge): string {
  const toRow = edge.toRow ?? edge.fromRow
  const toLane = edge.toLane ?? edge.fromLane
  const stops: [number, number][] = [[edge.fromLane, edge.fromRow]]
  if (toRow === edge.fromRow + 1) {
    stops.push([toLane, toRow])
  } else {
    if (edge.midLane !== edge.fromLane) stops.push([edge.midLane, edge.fromRow + 1])
    if (toLane !== edge.midLane) {
      const last = stops[stops.length - 1]
      if (!last || last[1] !== toRow - 1) stops.push([edge.midLane, toRow - 1])
      stops.push([toLane, toRow])
    } else {
      stops.push([toLane, toRow])
    }
  }
  const [first, ...rest] = stops
  if (!first) return ''
  let d = `M ${laneX(first[0])} ${rowY(first[1])}`
  let previous = first
  for (const stop of rest) {
    const x = laneX(stop[0])
    const y = rowY(stop[1])
    if (stop[0] === previous[0]) {
      d += ` L ${x} ${y}`
    } else {
      const middle = (rowY(previous[1]) + y) / 2
      d += ` C ${laneX(previous[0])} ${middle}, ${x} ${middle}, ${x} ${y}`
    }
    previous = stop
  }
  return d
}

interface GraphSvgProps {
  layout: LaneLayout
  start: number
  end: number
  selectedRow: number
  fadeId: string
}

function GraphSvg({ layout, start, end, selectedRow, fadeId }: GraphSvgProps): ReactElement {
  const width = PAD_X * 2 + Math.max(0, layout.laneCount - 1) * LANE_WIDTH
  const edges = layout.edges.filter((edge) => {
    const last = edge.toRow ?? edge.fromRow + 1
    return last >= start - 1 && edge.fromRow <= end
  })
  const nodes = layout.nodes.slice(start, end)
  return (
    <svg
      aria-hidden="true"
      width={width}
      height={(end - start) * ROW_HEIGHT}
      style={{
        position: 'absolute',
        left: 0,
        top: start * ROW_HEIGHT,
        pointerEvents: 'none',
        overflow: 'hidden'
      }}
    >
      <defs>
        {LANE_COLORS.map((c, i) => (
          <linearGradient key={i} id={`${fadeId}-${i}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={c} stopOpacity="0.9" />
            <stop offset="1" stopColor={c} stopOpacity="0" />
          </linearGradient>
        ))}
      </defs>
      <g transform={`translate(0 ${-start * ROW_HEIGHT})`}>
        {edges.map((edge) => {
          const key = `${edge.kind}:${edge.from}:${edge.to ?? 'fade'}:${edge.midLane}`
          const stroke = color(edge.colorIndex)
          if (edge.kind === 'fade') {
            const x = laneX(edge.fromLane)
            return (
              <rect
                key={key}
                data-edge="fade"
                x={x - 1}
                y={rowY(edge.fromRow)}
                width={2}
                height={FADE_LENGTH}
                fill={`url(#${fadeId}-${edge.colorIndex % PALETTE_SIZE})`}
              />
            )
          }
          return (
            <path
              key={key}
              data-edge={edge.kind}
              d={edgePath(edge)}
              fill="none"
              stroke={stroke}
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray={edge.kind === 'dashed' ? '3 5' : undefined}
              opacity={edge.kind === 'dashed' ? 0.7 : 1}
            />
          )
        })}
        {nodes.map((node) => {
          const cx = laneX(node.lane)
          const cy = rowY(node.row)
          const stroke = color(node.colorIndex)
          return (
            <g key={node.hash} data-dot={node.boundary ? 'boundary' : 'commit'}>
              {node.row === selectedRow && (
                <circle cx={cx} cy={cy} r={DOT_RADIUS + 3.5} fill="none" stroke="var(--color-fg)" strokeWidth={1.5} />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={DOT_RADIUS}
                fill={node.boundary ? 'var(--cg-bg)' : stroke}
                stroke={stroke}
                strokeWidth={node.boundary ? 2 : 1}
              />
            </g>
          )
        })}
      </g>
    </svg>
  )
}

function ChipView({ chip }: { chip: Chip }): ReactElement {
  const base: CSSProperties = {
    flexShrink: 0,
    maxWidth: '22em',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: MONO,
    fontSize: 'var(--text-xs)',
    lineHeight: '18px',
    padding: '0 6px',
    borderRadius: 4,
    border: '1px solid'
  }
  if (chip.kind === 'tip' || chip.kind === 'worktree') {
    const itemClass = chip.itemClass ?? 'keep'
    const c = CLASS_COLOR[itemClass]
    const label = CLASS_LABEL[itemClass]
    return (
      <span
        data-chip={chip.kind}
        data-class={itemClass}
        title={
          chip.kind === 'worktree' ? `Detached worktree ${chip.path ?? ''} - ${label}` : label
        }
        style={{
          ...base,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          color: c,
          borderColor: c,
          background: `color-mix(in srgb, ${c} 12%, transparent)`,
          borderStyle: chip.kind === 'worktree' ? 'dashed' : 'solid'
        }}
      >
        <span style={{ flexShrink: 0, display: 'inline-flex' }}>
          <ClassGlyph cls={itemClass} size={11} />
        </span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
          {chip.text}
        </span>
        <span className="sr-only">, {label}</span>
      </span>
    )
  }
  if (chip.kind === 'long-lived') {
    return (
      <span
        data-chip="long-lived"
        title="Long-lived branch"
        style={{
          ...base,
          color: 'var(--color-fg)',
          borderColor: 'var(--color-line-strong)',
          background: 'var(--color-raised)',
          fontWeight: 600
        }}
      >
        {chip.text}
      </span>
    )
  }
  return (
    <span
      data-chip="ref"
      style={{ ...base, color: 'var(--cg-muted)', borderColor: 'var(--cg-border)' }}
    >
      {chip.text}
    </span>
  )
}

export function LaneGraph({
  graph,
  selectedHash,
  onSelectCommit,
  now
}: LaneGraphProps): ReactElement {
  const uid = useId().replace(/:/g, '')
  // Fork points are moved up under their last child so that branch lines stay short (see order.ts).
  const ordered = useMemo(() => compactBoundaries(graph), [graph])
  const layout = useMemo(() => layoutLanes(ordered), [ordered])
  const tipsByHash = useMemo(() => {
    const map = new Map<string, ProjectGraph['tips']>()
    for (const tip of graph.tips) map.set(tip.sha, [...(map.get(tip.sha) ?? []), tip])
    return map
  }, [graph.tips])
  const longLived = useMemo(() => new Set(graph.longLived.map((l) => l.name)), [graph.longLived])

  const [innerSelected, setInnerSelected] = useState<string | null>(null)
  const selected = selectedHash === undefined ? innerSelected : selectedHash
  const select = (hash: string | null): void => {
    if (selectedHash === undefined) setInnerSelected(hash)
    onSelectCommit?.(hash)
  }
  const selectedRow = selected === null ? -1 : (layout.rowOf.get(selected) ?? -1)

  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState(DEFAULT_VIEWPORT)
  const scroller = useRef<HTMLDivElement | null>(null)
  const scrollerRef = useCallback((element: HTMLDivElement | null) => {
    scroller.current = element
    if (!element) return undefined
    if (element.clientHeight > 0) setViewport(element.clientHeight)
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => {
      if (element.clientHeight > 0) setViewport(element.clientHeight)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const total = ordered.commits.length
  const windowed = total > WINDOW_THRESHOLD
  const start = windowed ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN) : 0
  const end = windowed
    ? Math.min(total, Math.ceil((scrollTop + viewport) / ROW_HEIGHT) + OVERSCAN)
    : total

  const readNow = now ?? graph.readAt
  const graphWidth = PAD_X * 2 + Math.max(0, layout.laneCount - 1) * LANE_WIDTH
  const rowId = (row: number): string => `${uid}-row-${row}`

  const reveal = (row: number): void => {
    const element = scroller.current
    if (!element || element.clientHeight === 0) return
    const top = row * ROW_HEIGHT
    let next = element.scrollTop
    if (top < next) next = top
    else if (top + ROW_HEIGHT > next + element.clientHeight) next = top + ROW_HEIGHT - element.clientHeight
    if (next !== element.scrollTop) {
      element.scrollTop = next
      setScrollTop(next)
    }
  }

  const moveTo = (row: number): void => {
    const target = layout.nodes[row]
    if (!target) return
    select(target.hash)
    reveal(row)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (total === 0) return
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        moveTo(selectedRow < 0 ? 0 : Math.min(total - 1, selectedRow + 1))
        break
      case 'ArrowUp':
        event.preventDefault()
        moveTo(selectedRow < 0 ? total - 1 : Math.max(0, selectedRow - 1))
        break
      case 'Home':
        event.preventDefault()
        moveTo(0)
        break
      case 'End':
        event.preventDefault()
        moveTo(total - 1)
        break
      case 'Escape':
        if (selected !== null) {
          event.preventDefault()
          select(null)
        }
        break
      default:
    }
  }

  const rows: ReactElement[] = []
  for (let row = start; row < end; row++) {
    const commit = ordered.commits[row]
    if (!commit) continue
    const isSelected = row === selectedRow
    const chips = chipsOf(commit, tipsByHash, longLived)
    rows.push(
      <div
        key={commit.hash}
        id={rowId(row)}
        role="option"
        aria-selected={isSelected}
        data-hash={commit.hash}
        onClick={() => select(isSelected ? null : commit.hash)}
        className="hover:bg-hover"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          height: ROW_HEIGHT,
          boxSizing: 'border-box',
          paddingLeft: graphWidth + 4,
          paddingRight: 12,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          background: isSelected ? 'var(--cg-select)' : undefined,
          boxShadow: isSelected ? 'inset 2px 0 0 var(--cg-select-edge)' : undefined
        }}
      >
        {chips.length > 0 && (
          <span style={{ display: 'flex', gap: 4, flexShrink: 0, maxWidth: '45%', overflow: 'hidden' }}>
            {chips.map((chip) => (
              <ChipView key={chip.key} chip={chip} />
            ))}
          </span>
        )}
        <span
          title={commit.subject}
          style={{
            flex: '1 1 0',
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            opacity: commit.boundary ? 0.6 : 1
          }}
        >
          {commit.subject}
        </span>
        <span
          style={{
            flex: '0 0 9em',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            color: 'var(--cg-muted)'
          }}
        >
          {commit.authorName}
        </span>
        <span
          title={new Date(commit.authorDate).toISOString()}
          style={{ flex: '0 0 5.5em', color: 'var(--cg-muted)', textAlign: 'right' }}
        >
          {relativeDate(commit.authorDate, readNow)}
        </span>
        <span
          title={commit.hash}
          style={{ flex: '0 0 5.5em', fontFamily: MONO, fontSize: 'var(--text-xs)', color: 'var(--cg-muted)' }}
        >
          {shortHash(commit.hash)}
        </span>
      </div>
    )
  }

  return (
    <div
      role="region"
      aria-label="Commit graph of the unmerged branches"
      style={ROOT_STYLE}
      className="focus-within:outline-2 focus-within:outline-accent"
    >
      {graph.truncated && (
        <p
          role="note"
          style={{
            margin: 0,
            padding: '6px 12px',
            flexShrink: 0,
            color: 'var(--cg-muted)',
            borderBottom: '1px solid var(--cg-border)'
          }}
        >
          The commit list was cut at the limit: older commits are not shown.
        </p>
      )}
      {total === 0 ? (
        <p role="status" style={{ margin: 0, padding: 16, color: 'var(--cg-muted)' }}>
          No unmerged commits to show.
        </p>
      ) : (
        <div
          ref={scrollerRef}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          style={{ flex: '1 1 0', minHeight: 0, overflow: 'auto' }}
        >
          <div
            role="listbox"
            tabIndex={0}
            aria-label="Commits"
            aria-activedescendant={selectedRow >= start && selectedRow < end ? rowId(selectedRow) : undefined}
            onKeyDown={onKeyDown}
            style={{
              position: 'relative',
              height: total * ROW_HEIGHT,
              minWidth: graphWidth + 720,
              outline: 'none'
            }}
          >
            <div style={{ position: 'absolute', top: start * ROW_HEIGHT, left: 0, right: 0 }}>
              {rows}
            </div>
            <GraphSvg
              layout={layout}
              start={start}
              end={end}
              selectedRow={selectedRow}
              fadeId={`${uid}-fade`}
            />
          </div>
        </div>
      )}
    </div>
  )
}
