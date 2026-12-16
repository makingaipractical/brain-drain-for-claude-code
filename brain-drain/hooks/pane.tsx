// The agents' pane (MC-10448, MC-10669): one pane, three views.
//
//   small  the desktop app's `widget` seat: the running agents, how full each is, how long it has run
//   lanes  one lane per agent on the session's clock, with a mark where it started and one where it ended
//   list   two lines per agent: how full as a slim bar and a percentage, the tool it is in, what it read and wrote
//
// The switch between lanes and list is the first line of both. The small view has
// none: Claude Code's types say of that seat "clicks may not reach it", and nobody
// has yet seen a press arrive there. Its size changes through the app's own buttons.
//
// No `$` here: register.tsx reads the state and hands over what to draw and what a
// press does, so the tests and a page drawn outside Claude Code call it directly.
import { OK, WARN, clock, fmtTokens } from './core.ts'
import { activity, cut, fitApart, live, modelTag, pctColor, stateParts, windowOf } from './agents.ts'
import type { Activity, RowOpts } from './agents.ts'
import type { Row, Seg } from './core.ts'
import type { DrainAgent } from '../types'

export type PaneView = 'lanes' | 'list'
export const VIEWS: readonly PaneView[] = ['lanes', 'list']
/** Agents a full view draws: every running one first, then the newest ended. */
export const PANE_AGENTS = 20
/** Running agents the small view draws. */
export const SMALL_AGENTS = 8
/** A lane's most cells: a wider pane gains nothing from a longer one. */
const LANE_MAX = 96
/** The columns a list row's bar takes; one more stands between it and the percentage. */
const BAR_CELLS = 8
// The colour of a lane outside the time its agent ran.
const TRACK = 'subtle'

export type PaneModel = {
  agents: DrainAgent[]
  nowMs: number
  cols: number
  /** Where the pane is drawn: how many characters fit in `cols` differs by surface (`FIT`). */
  surface: 'terminal' | 'desktop' | 'vscode' | 'mobile'
  opts: RowOpts
  /** This session's own share and the window it is of, as its gauge says. */
  session?: { pct: number; window?: number }
  /** Said in place of the agents when there are none. */
  empty: string
}

/** "45s", "2m11s", "1h05m". */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
}

const startOf = (a: DrainAgent): number => Math.min(a.firstMs ?? a.mtimeMs, a.mtimeMs)
/** Where an agent that is not running stopped: when it was seen to end, else its last write. */
const endOf = (a: DrainAgent): number => Math.max(a.endedMs ?? 0, a.mtimeMs)

/** What an agent is called in the pane: its own name, else the few words it was called with, else its type. */
export const nameOf = (a: DrainAgent): string => (a.named || !a.detail ? a.label : a.detail)

/** "mcp__github__search_code" reads "search_code". */
const toolName = (t: string): string => cut(t.startsWith('mcp__') ? t.slice(t.lastIndexOf('__') + 2) : t, 18)

/** The agents a full view draws, running first by start, then by last write, and how many are left out. */
export function chosen(agents: DrainAgent[], nowMs: number, most = PANE_AGENTS): { shown: DrainAgent[]; more: number } {
  const running = agents.filter(a => live(a, nowMs)).sort((a, b) => startOf(a) - startOf(b))
  const rest = agents.filter(a => !live(a, nowMs)).sort((a, b) => endOf(b) - endOf(a))
  const all = [...running, ...rest]
  return { shown: all.slice(0, most), more: Math.max(0, all.length - most) }
}

/** A context as its share of the agent's window ("34%"), else its size ("138k"), else a dash before its first response. */
function fill(a: DrainAgent, tokens: number, o: RowOpts): { text: string; pct?: number; color?: string; window?: number } {
  if (a.requests === 0) return { text: '–' }
  const window = windowOf(a, o)
  if (window === undefined) return { text: fmtTokens(tokens) }
  const pct = Math.round((tokens / window) * 100)
  const color = pctColor(pct)
  return { text: `${pct}%`, pct, window, ...(color ? { color } : {}) }
}
const peakOf = (a: DrainAgent): number => Math.max(a.peak ?? 0, a.context ?? 0)

const seg = (text: string, color?: string, bold?: boolean): Seg => ({ text, ...(color ? { color } : {}), ...(bold ? { bold } : {}) })
const faint = (text: string): Seg => ({ text, dim: true })

/** The state's word; an agent nobody has a word for, silent past the guess, is `quiet`. */
function word(w: Activity | undefined): Seg {
  if (w === 'running') return seg(w, OK, true)
  if (w === 'failed' || w === 'no transcript') return seg(w, WARN)
  return faint(w ?? 'quiet')
}

/** An agent's state and its time: "running 2m12s", "done 19s ago", "idle 40s". */
function stateOf(a: DrainAgent, nowMs: number): Row {
  const act = activity(a, nowMs)
  if (act === 'running') return [word(act), faint(` ${span(nowMs - startOf(a))}`)]
  const quiet = span(nowMs - endOf(a))
  return [word(act), faint(act === 'idle' || act === 'no transcript' || act === undefined ? ` ${quiet}` : ` ${quiet} ago`)]
}

/** The counts, "3 running · 6 done", each with its word's colour. */
function counts(m: PaneModel): Row {
  const out: Row = []
  stateParts(m.agents, m.nowMs).forEach((p, i) => {
    if (i > 0) out.push(faint(' · '))
    out.push(p.state === 'running' ? seg(p.text, OK, true) : p.state === 'failed' ? seg(p.text, WARN) : faint(p.text))
  })
  return out
}

function sessionRow(m: PaneModel): Row {
  if (!m.session) return []
  return [faint('this session '), seg(`${m.session.pct}%`, pctColor(m.session.pct), true), ...(m.session.window ? [faint(` of ${fmtTokens(m.session.window)}`)] : [])]
}

/** Under the switch: this session, the counts, and what every request of every agent added up to. */
function summary(m: PaneModel): Row {
  const known = m.agents.some(a => a.requests > 0)
  const own = sessionRow(m)
  return [...own, ...(own.length > 0 ? [faint(' · ')] : []), ...counts(m), faint(` · ${known ? fmtTokens(m.agents.reduce((n, a) => n + a.tokens, 0)) : '–'} processed`)]
}

/**
 * The characters a line may have for each column of `cols`, in the monospaced face
 * and in the app's own. Measured on the desktop app, 15 December 2026: a column was
 * about 9.8 px, a monospaced character 8.6 and one in a line of words 7.6.
 * Nothing is measured for VS Code and the phones, so there less is asked for.
 */
const FIT = { terminal: { mono: 1, words: 1 }, desktop: { mono: 1, words: 1.1 }, other: { mono: 0.85, words: 0.9 } }
const room = (m: PaneModel, face: 'mono' | 'words', cols = m.cols): number =>
  Math.floor(cols * FIT[m.surface === 'terminal' || m.surface === 'desktop' ? m.surface : 'other'][face])

const widthOf = (r: Row): number => r.reduce((n, s) => n + [...s.text].length, 0)

// ---------------------------------------------------------------- what each view says, as text

/** The small view's lines: each running agent's name, how full it is, how long it has run. */
export function smallRows(m: PaneModel): { rows: { id: string; name: string; fill: Seg; ran: string }[]; more: number } {
  const running = chosen(m.agents.filter(a => live(a, m.nowMs)), m.nowMs, SMALL_AGENTS)
  const names = fitApart(running.shown.map(nameOf), Math.max(8, m.cols - 14))
  return {
    rows: running.shown.map((a, i) => {
      const f = fill(a, a.context ?? 0, m.opts)
      return { id: a.id, name: names[i]!.trimEnd(), fill: seg(f.text, f.color), ran: span(m.nowMs - startOf(a)) }
    }),
    more: running.more,
  }
}

export type Lanes = { axis: string; lanes: { id: string; name: string; right: Row; lane: Row }[]; more: number }

/** Minutes between two times on the axis: the first that leaves them at least ten cells apart is used. */
const STEPS_MIN = [1, 2, 5, 10, 15, 30, 60, 120, 240, 480, 1440]

/**
 * Every lane runs from the first agent's start, down to the minute, to now; with
 * no agent running, to the last one's end, so a session whose agents ended hours
 * ago does not squeeze them into the left edge.
 */
export function laneRows(m: PaneModel): Lanes {
  const { shown, more } = chosen(m.agents, m.nowMs)
  if (shown.length === 0) return { axis: '', lanes: [], more }
  const isLive = shown.some(a => live(a, m.nowMs))
  // One cell of the width is the mark for now, at the lane's right end.
  const cells = Math.max(12, Math.min(LANE_MAX, room(m, 'mono'))) - 1
  const to = isLive ? m.nowMs : Math.max(...shown.map(endOf))
  // At least a minute wide, opened at its left: the right end is always now, or the last end.
  const from = Math.min(Math.floor(Math.min(...shown.map(startOf)) / 60_000) * 60_000, to - 60_000)
  const at = (t: number): number => Math.max(0, Math.min(cells, Math.round((cells * (t - from)) / (to - from))))

  const last = `${isLive ? 'now' : 'last'} ${clock(to / 1000)}`
  const step = (STEPS_MIN.find(s => (cells * s * 60_000) / (to - from) >= 10) ?? Math.ceil((to - from) / 60_000)) * 60_000
  let axis = ''
  for (let t = from; t < to; t += step) {
    const x = at(t)
    if (x + 5 + 2 > cells + 1 - last.length) break
    axis = axis.padEnd(x) + clock(t / 1000)
  }
  axis = axis.padEnd(cells + 1 - last.length) + last

  // Read down the page in the order they started.
  const order = [...shown].sort((a, b) => startOf(a) - startOf(b))
  const rights = order.map((a): Row => {
    const f = fill(a, a.context ?? 0, m.opts)
    return [...stateOf(a, m.nowMs), ...(a.requests === 0 ? [] : [faint(' · '), f.color ? seg(f.text, f.color) : faint(f.text)])]
  })
  const names = fitApart(order.map(nameOf), Math.max(8, m.cols - 2 - Math.max(...rights.map(widthOf))))
  return {
    axis,
    lanes: order.map((a, i) => {
      const act = activity(a, m.nowMs)
      const x0 = Math.min(at(startOf(a)), cells - 1)
      const x1 = Math.max(x0 + 1, act === 'running' ? cells : at(endOf(a)))
      // A mark where it started and one where it ended, or where now is; both in one cell, one mark.
      const ran = x1 - x0 < 2 ? '│' : `├${'─'.repeat(x1 - x0 - 2)}┤`
      // The line before and after is lighter, not the stretch bolder: a bold face's cells can be of another width, and the marks for now would not line up.
      const lane: Row = [
        seg('─'.repeat(x0), TRACK),
        act === 'running' ? seg(ran, OK) : act === 'failed' ? seg(ran, WARN) : faint(ran),
        seg('─'.repeat(cells - x1), TRACK),
        ...(isLive ? [faint('┊')] : []),
      ]
      return { id: a.id, name: names[i]!.trimEnd(), right: rights[i]!, lane: lane.filter(s => s.text !== '') }
    }),
    more,
  }
}

/** A list row's share, drawn as the bar before its line. Green is live work, as in the lanes. */
export type Bar = { pct: number; color: string }
/** The filled cells of a terminal's bar: anything above nothing fills at least one. */
export const barCells = (pct: number): number => (pct <= 0 ? 0 : Math.max(1, Math.min(BAR_CELLS, Math.round((pct * BAR_CELLS) / 100))))

/** The list's two lines per agent: its name and state, then its bar, where its window is known, and its figures. */
export function listRows(m: PaneModel): { rows: { id: string; name: string; right: Row; bar?: Bar; detail: Row }[]; more: number } {
  const { shown, more } = chosen(m.agents, m.nowMs)
  const sessionTag = m.opts.sessionModel === undefined ? undefined : modelTag(m.opts.sessionModel, m.opts.sessionEffort)
  const rights = shown.map(a => stateOf(a, m.nowMs))
  const names = fitApart(shown.map(nameOf), Math.max(8, m.cols - 2 - Math.max(0, ...rights.map(widthOf))))
  type Part = { row: Row; drop: number; glued?: boolean }
  const bars: (Bar | undefined)[] = []
  const lines = shown.map((a): Part[] => {
    const act = activity(a, m.nowMs)
    const isLive = act === 'running'
    const f = fill(a, a.context ?? 0, m.opts)
    const peak = fill(a, peakOf(a), m.opts)
    bars.push(f.pct === undefined ? undefined : { pct: f.pct, color: f.color ?? (isLive ? OK : 'inactive') })
    const share: Row = f.pct === undefined
      ? [faint(a.requests === 0 ? 'no answer yet' : `${isLive || act === 'idle' ? 'holds' : 'held'} ${f.text}`)]
      : [f.color ? seg(f.text, f.color) : isLive ? seg(f.text, OK) : faint(f.text)]
    const tag = modelTag(a.model, a.effort)
    // The highest `drop` goes first where the pane is narrow. The window's size is glued to the share, the rest stand apart.
    return [
      { row: share, drop: 0 },
      ...(f.window === undefined ? [] : [{ row: [faint(` of ${fmtTokens(f.window)}`)], drop: 4, glued: true }]),
      // An ended agent that was fuller than it ended, after a compaction: the fullest it got.
      ...(isLive || f.pct === undefined || peak.pct === undefined || peak.pct <= f.pct ? [] : [{ row: [faint('peak '), peak.color ? seg(peak.text, peak.color) : faint(peak.text)], drop: 4 }]),
      // Nothing says when a session without a transcript stopped, or that it did.
      ...(act === 'no transcript' ? [] : !isLive ? [{ row: [faint(`ran ${span(endOf(a) - startOf(a))}`)], drop: 0 }]
        : a.tool ? [{ row: [seg(`${a.inTool ? 'in' : 'last tool'} ${toolName(a.tool)}`)], drop: 0 }] : []),
      ...(a.requests === 0 ? [] : [
        { row: [faint(`${fmtTokens(a.tokens)} processed`)], drop: 1 },
        { row: [faint(`${fmtTokens(a.output)} written`)], drop: 2 },
        { row: [faint(`${a.requests} req`)], drop: 3 },
      ]),
      ...(tag && tag !== sessionTag ? [{ row: [faint(tag)], drop: 5 }] : []),
    ]
  })
  const join = (ps: Part[]): Row => ps.flatMap((p, k) => (k === 0 || p.glued ? p.row : [faint('  '), ...p.row]))
  // Every agent gives up the same figure, so the lines read alike down the page.
  const fits = bars.map(b => room(m, 'words', b ? m.cols - BAR_CELLS - 1 : m.cols))
  let kept = lines
  for (let d = 5; d > 0 && kept.some((ps, i) => widthOf(join(ps)) > fits[i]!); d--) kept = kept.map(ps => ps.filter(p => p.drop !== d))
  return { rows: shown.map((a, i) => ({ id: a.id, name: names[i]!.trimEnd(), right: rights[i]!, ...(bars[i] ? { bar: bars[i] } : {}), detail: join(kept[i]!) })), more }
}

// ---------------------------------------------------------------- drawn

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Els = { Box: any; Text: any; Button: any }

function segs(Text: Els['Text'], row: Row) {
  return row.map(s => (
    <Text color={s.color} dimColor={s.dim} bold={s.bold}>
      {s.text}
    </Text>
  ))
}

const moreText = (n: number): string => `+${n} more, not drawn`

/** The small form: what reads at a glance, and nothing to press. */
export function drawSmall({ Box, Text }: Els, m: PaneModel) {
  if (m.agents.length === 0) return <Text key="pane-empty" dimColor>{m.empty}</Text>
  const { rows, more } = smallRows(m)
  const own = sessionRow(m)
  return (
    <Box flexDirection="column">
      <Text key="small-counts" wrap="truncate-end">{segs(Text, counts(m))}</Text>
      {rows.map(r => (
        <Box key={`small-${r.id}`} flexDirection="row" gap={1}>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="truncate-end">{r.name}</Text>
          </Box>
          <Box flexShrink={0} minWidth={4} justifyContent="flex-end">
            <Text tabular color={r.fill.color}>{r.fill.text}</Text>
          </Box>
          <Box flexShrink={0} minWidth={6} justifyContent="flex-end">
            <Text tabular dimColor>{r.ran}</Text>
          </Box>
        </Box>
      ))}
      {more > 0 ? <Text key="small-more" dimColor>{moreText(more)}</Text> : []}
      {own.length > 0 ? <Text key="small-session" wrap="truncate-end">{segs(Text, own)}</Text> : []}
      <Text key="small-hint" dimColor wrap="truncate-end">Expand for lanes or a list</Text>
    </Box>
  )
}

/** An agent's first line: its name at the left, its state at the right. */
function nameLine({ Box, Text }: Els, name: string, right: Row) {
  return (
    <Box flexDirection="row" justifyContent="space-between" gap={1}>
      <Box flexShrink={1}>
        <Text bold wrap="truncate-end">{name}</Text>
      </Box>
      <Box flexShrink={0}>
        <Text wrap="truncate-end">{segs(Text, right)}</Text>
      </Box>
    </Box>
  )
}

export const viewKey = (v: PaneView): string => `agents-view-${v}`

export type Press = { view: PaneView; pick: (v: PaneView) => unknown; back: () => unknown; backText: string; backKey: string }

/** A full view: the switch on its first line, the sum under it, then the agents. */
export function drawFull(els: Els, m: PaneModel, p: Press) {
  const { Box, Text, Button } = els
  const isEmpty = m.agents.length === 0
  return (
    <Box flexDirection="column">
      <Box key="pane-switch" flexDirection="row" gap={1}>
        {VIEWS.map(v => (
          // The dot marks the pressed view where a Button has no fill to show it.
          <Button key={viewKey(v)} label={m.surface === 'terminal' && v === p.view ? `● ${v}` : v} variant={v === p.view ? 'primary' : 'secondary'} onPress={() => p.pick(v)} />
        ))}
        <Button key={p.backKey} plain label={p.backText} onPress={() => p.back()} />
      </Box>
      {isEmpty ? <Text key="pane-empty" dimColor>{m.empty}</Text> : <Text key="pane-sum" wrap="truncate-end">{segs(Text, summary(m))}</Text>}
      {isEmpty ? [] : p.view === 'lanes' ? lanesBody(els, m) : listBody(els, m)}
    </Box>
  )
}

function lanesBody(els: Els, m: PaneModel) {
  const { Box, Text } = els
  const l = laneRows(m)
  // Lanes and the times over them line up only in cells of one width.
  const mono = m.surface === 'terminal' ? {} : { mono: true }
  return [
    <Box key="lane-axis" marginTop="sm" {...mono}>
      <Text dimColor wrap="truncate-end">{l.axis}</Text>
    </Box>,
    ...l.lanes.map(r => (
      <Box key={`lane-${r.id}`} flexDirection="column" marginTop="sm">
        {nameLine(els, r.name, r.right)}
        <Box {...mono}>
          <Text wrap="truncate-end">{segs(Text, r.lane)}</Text>
        </Box>
      </Box>
    )),
    ...(l.more > 0 ? [<Text key="pane-more" dimColor>{moreText(l.more)}</Text>] : []),
  ]
}

function listBody(els: Els, m: PaneModel) {
  const { Box, Text } = els
  const l = listRows(m)
  return [
    ...l.rows.map(r => (
      <Box key={`list-${r.id}`} flexDirection="column" marginTop={1}>
        {nameLine(els, r.name, r.right)}
        {r.bar ? barLine(els, m, r.bar, r.detail) : <Text wrap="truncate-end">{segs(Text, r.detail)}</Text>}
      </Box>
    )),
    ...(l.more > 0 ? [<Text key="pane-more" dimColor>{moreText(l.more)}</Text>] : []),
  ]
}

// ---------------------------------------------------------------- the list's slim bar
//
// Not the engine's own `Progress`: for the app the engine turns that into a line of words
// over a bar of the pane's whole width. These are the boxes it draws, short and beside the
// figure. A terminal draws whole rows only, so there the bar is a heavy line, then a light one.

/** The height of the bar `Progress` becomes off the terminal, in rows. */
const BAR_HIGH = 0.3

function barLine({ Box, Text }: Els, m: PaneModel, bar: Bar, detail: Row) {
  const n = barCells(bar.pct)
  return (
    <Box flexDirection="row" alignItems="center" gap={1}>
      {m.surface === 'terminal' ? (
        <Box flexShrink={0}>
          <Text>{segs(Text, [seg('━'.repeat(n), bar.color), seg('─'.repeat(BAR_CELLS - n), TRACK)].filter(s => s.text !== ''))}</Text>
        </Box>
      ) : (
        <Box flexShrink={0} width={BAR_CELLS} height={BAR_HIGH} backgroundColor="userMessageBackground">
          <Box width={`${Math.min(100, bar.pct)}%`} height={BAR_HIGH} backgroundColor={bar.color} />
        </Box>
      )}
      <Box flexShrink={1}>
        <Text wrap="truncate-end">{segs(Text, detail)}</Text>
      </Box>
    </Box>
  )
}
