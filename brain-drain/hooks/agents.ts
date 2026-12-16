// Pure logic for the per-subagent rows (`/drain agents on|off`, on by default): no `$`, so the tests call it directly.
//
// A session's subagents write `<transcript dir>/<sessionId>/subagents/agent-<id>.jsonl`
// (workflow agents one level down, in `workflows/<wf>/`), append-only, beside an
// `agent-<id>.meta.json` naming the agent. register.tsx reads the new bytes of each
// file on a timer and feeds them here; the prompt draws from the stored result.
import { BAD, CONTEXT_DANGER, CONTEXT_WARN, OK, WARN, bareModel, cellWidth, effortLabel, fmtTokens, plain, shortModel } from './core.ts'
import { fmtRun } from './children.ts'
import type { Row, Seg } from './core.ts'
import type { DrainAgent } from '../types'

/** An agent counts as running, as a guess, while its file changed this recently. */
export const RUNNING_GUESS_MS = 30_000
export const MAX_ROWS = 5
/** `/drain agents` lists this many, retired rows among them. */
export const LIST_ROWS = 20
/**
 * A row that is not running stays this long after its transcript's last write
 * (a started process: after the mod saw it end, when that is later), then retires, so agents that are not working do not fill the block in a long
 * session. A done one goes after a minute. Every other goes after five: a
 * failed or stopped one, since it may want a look; an idle one, which
 * waits between turns until a message wakes it and can wait all session; and
 * one with no word (a workflow agent, or any agent where the engine lists
 * none), which may only be inside a long tool call. A retired agent leaves no
 * row and no "+N more"; it stays in the total line's counts and sums. A row
 * comes back when its agent works again. Running rows never retire, nor does a
 * `no transcript` row, which is made only for its first hour.
 */
export const DONE_KEEPS_MS = 60_000
export const QUIET_KEEPS_MS = 300_000

/** Whether an agent's row has had its time (see DONE_KEEPS_MS). */
export function retired(a: DrainAgent, nowMs: number): boolean {
  const w = activity(a, nowMs)
  // A `no transcript` row is a warning, made only for its first hour (children.UNSEEN_ROW_MS): it keeps that hour.
  if (w === 'running' || w === 'no transcript') return false
  // A started process seen to end counts from that moment: its transcript's last write can be long before it (an idle session closed later).
  return nowMs - Math.max(a.mtimeMs, a.endedMs ?? 0) > (w === 'done' ? DONE_KEEPS_MS : QUIET_KEEPS_MS)
}

/**
 * One transcript's running count. A response is written as one record per content
 * block, each carrying the response's usage; the input fields repeat and
 * `output_tokens` grows to its final figure on the last block. So each response is
 * counted once, by `message.id`, with the largest output count seen.
 */
export type Acc = {
  /** Bytes of the file consumed: always just past a newline. */
  offset: number
  /** Per response: [input + cache write + cache read, output] as last seen. */
  seen: Record<string, [number, number]>
  tokens: number
  output: number
  /** The latest response's input + cache write + cache read + output: the agent's context now. */
  context: number
  requests: number
  model?: string
  effort?: string
  /**
   * The transcript ends on the agent's closing answer: a StructuredOutput call
   * whose result was not an error, or a reply that ended its turn with no tool
   * call. Any later prompt, tool result or response sets it back. Read for a
   * workflow's agents, which no agent list names and whose sidecar never says
   * finished (of 563 workflow transcripts read on 8 December 2026, 558 ended
   * one of these two ways; the other five broke off, and keep no word).
   */
  ended?: boolean
  /** The id of the StructuredOutput call whose result would end the agent. */
  endCall?: string
  /** The first record's time, epoch milliseconds: where the agent's lane starts. */
  firstMs?: number
  /** The largest context any of its responses carried: after a compaction, more than `context`. */
  peak: number
  /** The last tool it called. */
  tool?: string
  /** The latest response's calls whose results are not written yet. */
  open: string[]
}

export function newAcc(): Acc {
  return { offset: 0, seen: {}, tokens: 0, output: 0, context: 0, requests: 0, peak: 0, open: [] }
}

/** UTF-8 bytes a string takes; the module has no TextEncoder to ask. */
export function utf8Bytes(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4
      i++
    } else n += 3
  }
  return n
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

type Block = { type?: unknown; name?: unknown; id?: unknown; tool_use_id?: unknown; is_error?: unknown }
const blocks = (content: unknown): Block[] =>
  Array.isArray(content) ? content.filter((b): b is Block => typeof b === 'object' && b !== null) : []

/** A user record: the result of the closing call ends the agent (unless it was refused); anything else means it goes on. */
function userRecord(acc: Acc, message: unknown): void {
  const call = acc.endCall
  const res = call === undefined ? undefined
    : blocks((message as { content?: unknown } | null)?.content).find(b => b.type === 'tool_result' && b.tool_use_id === call)
  if (res) {
    acc.ended = res.is_error !== true
    acc.endCall = undefined
  } else acc.ended = false
}

/** A response's block: a StructuredOutput call waits for its result; another call goes on; a turn ended with none is the end. */
function responseEnding(acc: Acc, message: { content?: unknown; stop_reason?: unknown }): void {
  const calls = blocks(message.content).filter(b => b.type === 'tool_use')
  for (const b of calls) {
    if (typeof b.name === 'string') acc.tool = b.name
    if (typeof b.id === 'string' && !acc.open.includes(b.id)) acc.open.push(b.id)
  }
  const closing = calls.find(b => b.name === 'StructuredOutput' && typeof b.id === 'string')
  acc.ended = calls.length === 0 && message.stop_reason === 'end_turn'
  acc.endCall = closing ? (closing.id as string) : calls.length > 0 ? undefined : acc.endCall
}

function take(acc: Acc, line: string): void {
  if (acc.firstMs === undefined) {
    // A quote inside a record's text is escaped, so this finds only a field.
    const at = Date.parse(/"timestamp":"([^"]{10,40})"/.exec(line)?.[1] ?? '')
    if (Number.isFinite(at)) acc.firstMs = at
  }
  const usage = line.includes('"usage"')
  // A tool's result is found by its call's id alone: the record can be large, and is not parsed for this.
  if (acc.open.length > 0 && line.includes('"type":"user"')) acc.open = acc.open.filter(id => !line.includes(`"tool_use_id":"${id}"`))
  // A user record can change only an ending: parsed only while one is pending or stands.
  if (!usage && (!line.includes('"type":"user"') || (acc.endCall === undefined && !acc.ended))) return
  let row: unknown
  try {
    row = JSON.parse(line)
  } catch {
    return
  }
  if (typeof row !== 'object' || row === null) return
  const r = row as { type?: unknown; message?: unknown; requestId?: unknown; uuid?: unknown; effort?: unknown }
  if (r.type === 'user') return userRecord(acc, r.message)
  if (!usage || r.type !== 'assistant' || typeof r.message !== 'object' || r.message === null) return
  const m = r.message as { id?: unknown; model?: unknown; usage?: Record<string, unknown>; content?: unknown; stop_reason?: unknown }
  const u = m.usage
  if (typeof u !== 'object' || u === null || m.model === '<synthetic>') return
  const input = num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens)
  let out = num(u.output_tokens)
  const key = typeof m.id === 'string' ? m.id : typeof r.requestId === 'string' ? r.requestId : typeof r.uuid === 'string' ? r.uuid : undefined
  const prev = key === undefined ? undefined : acc.seen[key]
  if (prev) {
    // The count only grows over a response's blocks; a lower one is never the final figure.
    out = Math.max(out, prev[1])
    acc.tokens -= prev[0] + prev[1]
    acc.output -= prev[1]
  } else {
    acc.requests++
    // A new response: a call the one before it left open was cut off.
    acc.open = []
  }
  responseEnding(acc, m)
  if (key !== undefined) acc.seen[key] = [input, out]
  acc.tokens += input + out
  acc.output += out
  // Records come in the order they were written, so the last one seen is the latest response.
  acc.context = input + out
  acc.peak = Math.max(acc.peak, acc.context)
  if (typeof m.model === 'string') acc.model = m.model
  if (typeof r.effort === 'string') acc.effort = r.effort
}

/**
 * Feeds text read from `acc.offset` onwards. Only whole lines are taken: a last
 * line still being written stays unread, and the offset stops before it.
 * `cut` says the read was cut short (stdout's cap): a chunk with no newline is
 * then the middle of one huge line, passed over so the file cannot stall on it.
 * A read that starts mid-line skips to the next line.
 *
 * `bytes`, when the reader knows it, is the text's length in bytes. Then only
 * the unfinished line after the last newline is counted, not the whole text:
 * fed 16 MiB, this function spent 263 of its 267 ms counting on Claude Code
 * 2.1.341, which runs mod code without a JIT (MC-9961). An unfinished line
 * holding U+FFFD may be a character the read cut, whose bytes cannot be told
 * from the text, so the whole is counted then.
 */
export function feed(acc: Acc, text: string, cut = false, bytes?: number): void {
  const end = text.lastIndexOf('\n')
  if (end < 0) {
    if (cut) acc.offset += bytes ?? utf8Bytes(text)
    return
  }
  const midLine = acc.offset > 0 && text[0] !== '{' && text[0] !== '\n'
  let body = text.slice(0, end + 1)
  const rest = text.slice(end + 1)
  acc.offset += bytes !== undefined && !rest.includes('�') ? bytes - utf8Bytes(rest) : utf8Bytes(body)
  if (midLine) body = body.slice(body.indexOf('\n') + 1)
  for (const line of body.split('\n')) if (line) take(acc, line)
}

/** The label a meta sidecar gives: the agent's name, else its type. */
export function labelFrom(meta: unknown, id: string): string {
  if (typeof meta === 'object' && meta !== null) {
    const m = meta as { name?: unknown; agentType?: unknown }
    if (typeof m.name === 'string' && m.name) return m.name
    if (typeof m.agentType === 'string' && m.agentType) return m.agentType
  }
  return id
}

/** The sidecar's `description`: the few words the Agent call gave, "bg counter". Undefined when it has none. */
export function detailFrom(meta: unknown): string | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined
  const d = (meta as { description?: unknown }).description
  return typeof d === 'string' && d.trim() ? d.trim() : undefined
}

/**
 * A row's label at this level. Two agents of one type read alike
 * ("general-purpose", "general-purpose": seen live on 6 November), so a row whose
 * label another shown row shares gets its description after it, as Claude Code's
 * own panel writes it: "general-purpose bg counter". Where that is too wide, the
 * description stands in place of the shared type: five rows reading
 * "opus-executor" told the reader nothing about which was which (desktop band,
 * 8 December), while a workflow's "verify:Crash_Concurrency" does.
 */
function rowLabel(a: DrainAgent, shared: Set<string>, lv: Level): string {
  if (!a.detail || !shared.has(a.label)) return a.label
  return lv.detail ? `${a.label} ${a.detail}` : a.detail
}

export type Activity = 'running' | 'idle' | 'done' | 'failed' | 'stopped' | 'no transcript'

/** The engine's AgentStatus (2.1.316) in the row's words. Ended is completed, failed or killed. */
const WORD: Record<string, Activity> = {
  running: 'running', pending: 'running', waiting: 'running',
  idle: 'idle', completed: 'done', failed: 'failed', killed: 'stopped',
  // Ours, not the engine's: a started session announced itself but its transcript is not where this one looks.
  unseen: 'no transcript',
}

/**
 * The row's last word (MC-6748). First the engine's own agent list; then the
 * agent's meta sidecar, which Claude Code rewrites with `finished: true` when an
 * ordinary subagent ends (not in the types, so only a second source); then
 * `running` while the file was written in the last 30 seconds. Until 8 December
 * 2026 that guess read `running?`, a mark defined only in one reply of `/drain agents on`, which nobody would look for (MC-9459); it now
 * reads like the engine's word, since a workflow's agent, the one it is mostly
 * for, has its end read from its transcript. Nothing when none of them
 * knows, once the file has been quiet for 30 seconds: a workflow agent inside a
 * long tool call, say. A workflow's agent, which no list names and whose sidecar
 * never says finished, is `finished` once its transcript ends on its closing
 * answer (Acc.ended).
 */
export function activity(a: DrainAgent, nowMs: number): Activity | undefined {
  const word = a.status === undefined ? undefined : WORD[a.status]
  if (word) return word
  if (a.finished) return 'done'
  return nowMs - a.mtimeMs <= RUNNING_GUESS_MS ? 'running' : undefined
}

/** Still working, as far as anyone knows: these rows sort first. */
export function live(a: DrainAgent, nowMs: number): boolean {
  return activity(a, nowMs) === 'running'
}

/** Claude Code's agent panel keeps a failed or stopped agent's row this long after it ends. */
export const PANEL_KEEPS_MS = 30_000

/**
 * Whether Claude Code's own agent panel, under the prompt, lists this agent now
 * (MC-7035). The panel cannot be hidden and a mod cannot see it, so this follows
 * its rules (2.1.318): a subagent has a row there while the engine says it is
 * pending, running, waiting or idle, and for 30 seconds after it failed or was
 * stopped; a finished one leaves at once. That holds for a subagent Claude waits
 * for (foreground) too: seen live on 6 November, the panel listed one by name while
 * it ran, so it is folded like a background one (the duty had assumed it got no
 * row there). A workflow's agents share one progress line there, so they always
 * keep a row here, as does a Claude Code process the session started (MC-7061),
 * which no panel lists. An agent the panel lists is not
 * drawn twice: it is folded into the total line, by name and size.
 *
 * That panel sits under the prompt in a terminal. The desktop app shows a running
 * workflow as a background task in its session rail, away from the band; there and
 * in the VS Code panel `beside` is false and nothing is folded: a live agent
 * gets a row.
 *
 * A failed or stopped agent's 30 seconds count from its transcript's last write,
 * which can be earlier than its end; then its row here appears a little early.
 */
export function inPanel(a: DrainAgent, nowMs: number, beside = true): boolean {
  if (!beside || a.workflow || a.process) return false
  const s = a.status
  if (s === 'running' || s === 'pending' || s === 'waiting' || s === 'idle') return true
  return (s === 'failed' || s === 'killed') && nowMs - a.mtimeMs <= PANEL_KEEPS_MS
}

/**
 * A running row's word, bar and count on the total line: the theme's success
 * green, the gauge's own colour for a context that is fine, with the word bold. A
 * done row is grey throughout: its word, bar and size faint. Live work catches
 * the eye; a finished agent wants nothing.
 */
export const RUNNING_COLOR = OK

/**
 * A failed agent's word and count: the theme's warning colour, so it is not
 * missed now that the panel has let it go (MC-7035). Never red: nothing in the
 * block asks for action, and red stays the gauge's danger colour.
 */
export const FAILED_COLOR = WARN

/** What colour and weight a state's word takes, here and on the total line. Only done is drawn faint. */
function wordSeg(w: Activity, text: string): Seg {
  if (w === 'done') return { text, dim: true }
  if (w === 'failed' || w === 'no transcript') return { text, color: FAILED_COLOR }
  if (w === 'running') return { text, color: RUNNING_COLOR, bold: true }
  return { text }
}

/** The total line's counts that take their word's colour or weight; the others stay faint. */
const STRONG = new Set<Activity>(['running', 'failed', 'no transcript'])

/** The states the total line counts, in the order it names them. */
const COUNTED: Activity[] = ['running', 'idle', 'done', 'failed', 'stopped', 'no transcript']

/** An agent's state as the total line counts it. */
function counted(a: DrainAgent, nowMs: number): Activity | undefined {
  return activity(a, nowMs)
}

/**
 * The total line's opening: how many agents are in each state, "1 running · 2 done".
 * When some agents have no word (a quiet workflow agent), the count of all agents
 * follows, so the figures still add up: "1 running · 4 agents".
 */
export function stateCounts(agents: DrainAgent[], nowMs: number): string {
  return stateParts(agents, nowMs).map(p => p.text).join(' · ')
}

/** stateCounts as its parts, each with the state it counts (none for the count of all agents). */
export function stateParts(agents: DrainAgent[], nowMs: number): { state?: Activity; text: string }[] {
  const n: Partial<Record<Activity, number>> = {}
  let known = 0
  for (const a of agents) {
    const w = counted(a, nowMs)
    if (w === undefined) continue
    n[w] = (n[w] ?? 0) + 1
    known++
  }
  const parts: { state?: Activity; text: string }[] = COUNTED.filter(w => n[w]).map(w => ({ state: w, text: `${n[w]} ${w}` }))
  if (known < agents.length) parts.push({ text: `${agents.length} agent${agents.length === 1 ? '' : 's'}` })
  return parts
}

function fit(label: string, width: number): string {
  const chars = [...label]
  if (chars.length <= width) return label + ' '.repeat(width - chars.length)
  return `${chars.slice(0, width - 1).join('')}…`
}

/** A label cut to `width` characters, not padded. */
export function cut(label: string, width: number): string {
  return fit(label, width).trimEnd()
}

const WORD_BREAKS = ' :_-/.'

/**
 * Where a label cut at its start begins, given the `p` characters it shares with
 * another: at the start of the word the difference falls in, and a word earlier
 * while what is left would fill less than half the room ("part A", not "A").
 */
function apartFrom(c: string[], p: number, width: number): number {
  let start = p
  // A difference that starts on a break starts its own word; one inside a word takes the whole word.
  if (!WORD_BREAKS.includes(c[p] ?? ' ')) while (start > 0 && !WORD_BREAKS.includes(c[start - 1]!)) start--
  while (start > 0 && c.length - start < width / 2) {
    let s = start - 1
    while (s > 0 && WORD_BREAKS.includes(c[s - 1]!)) s--
    while (s > 0 && !WORD_BREAKS.includes(c[s - 1]!)) s--
    if (c.length - s > width - 1) break
    start = s
  }
  return start
}

/**
 * Labels fitted to `width`, with rows that would read alike told apart. Two
 * names that differ only past the cut ("verify:Crash_Concurrency" and
 * "verify:Crash_Ordering" at 12 columns both read "verify:Cras…") drop the
 * start they share instead: "…Concurrency", "…Ordering". Where that still reads
 * alike, each shows its end. Names that are the same whole stay the same.
 */
export function fitApart(labels: string[], width: number): string[] {
  const out = labels.map(l => fit(l, width))
  if (width < 2) return out
  const groups = new Map<string, number[]>()
  out.forEach((f, i) => groups.set(f, [...(groups.get(f) ?? []), i]))
  for (const idx of groups.values()) {
    if (new Set(idx.map(i => labels[i])).size < 2) continue
    const whole = idx.map(i => [...labels[i]!])
    let p = 0
    while (whole.every(c => p < c.length && c[p] === whole[0]![p])) p++
    let next = whole.map((c, k) => (c.length > p ? fit(`…${c.slice(apartFrom(c, p, width)).join('')}`, width) : out[idx[k]!]!))
    if (new Set(next).size < next.length) next = whole.map(c => (c.length > width ? `…${c.slice(1 - width).join('')}` : fit(c.join(''), width)))
    idx.forEach((i, k) => { out[i] = next[k]! })
  }
  return out
}

/**
 * The word before an agent's size, so a row such as "226k out 76k" is not left to
 * guesswork. The size is what the agent's latest request carried, its context: what
 * it holds while it works, what it held when it stopped.
 */
export function sizeVerb(w: Activity | undefined): string {
  return w === 'running' || w === 'idle' ? 'holds' : 'held'
}

type Level = {
  out: boolean
  /** The model and effort, on a row whose agent runs other than the session's (all rows when the session's are not known). */
  model: boolean
  labelMax: number
  /** The words that say what each figure is: "of 400k", "holds", "wrote", "tokens processed". */
  words: boolean
  /** The total line says how the processed figure counts. */
  explain: boolean
  /** Agents the panel lists, after their count: every one by name and size (at most PANEL_NAMES), the first only, or none. */
  panel: 'all' | 'first' | 'none'
  /** Rows whose label repeats show their description after it, in a label column up to DETAIL_MAX wide; without, in its place. */
  detail: boolean
}
/** The label column's width when it carries descriptions. */
const DETAIL_MAX = 34
/**
 * From the widest to the narrowest; the first whose every row fits is drawn. The
 * name gets the room first (titles were capped at 18 cells beside a bar of ten
 * blocks and a repeated model, and could not be read), then the explanations go, then the figures.
 */
const LEVELS: Level[] = [
  { out: true, model: true, labelMax: 48, words: true, explain: true, panel: 'all', detail: true },
  { out: true, model: true, labelMax: 48, words: true, explain: false, panel: 'all', detail: true },
  { out: true, model: true, labelMax: 48, words: true, explain: false, panel: 'all', detail: false },
  { out: true, model: true, labelMax: 40, words: true, explain: false, panel: 'first', detail: false },
  { out: true, model: false, labelMax: 40, words: true, explain: false, panel: 'first', detail: false },
  { out: false, model: false, labelMax: 32, words: true, explain: false, panel: 'first', detail: false },
  { out: false, model: false, labelMax: 24, words: true, explain: false, panel: 'first', detail: false },
  { out: false, model: false, labelMax: 18, words: false, explain: false, panel: 'none', detail: false },
  { out: false, model: false, labelMax: 12, words: false, explain: false, panel: 'none', detail: false },
]
const PANEL_NAMES = 3
/** A name on the total line, beside the panel that lists the agent in full, keeps the old cap: the line holds up to three. */
const PANEL_LABEL_MAX = 18

/** An agent's context now; a row stored before the field existed reads 0 until the next refresh. */
const ctx = (a: DrainAgent): number => a.context ?? 0

/** All an agent wrote, or a dash before its first response has ended (a transcript gets its first usage record only then). */
const wroteText = (a: DrainAgent): string => (a.requests === 0 ? '–' : fmtTokens(a.output))

/**
 * The agents the panel lists in one state, for the total line: "opus-executor holds 226k, Explore 40k".
 * A label the one before it already gave is not repeated: "opus-executor holds 589k, 418k, 271k, +1".
 */
function panelText(list: DrainAgent[], lv: Level, nowMs: number): string {
  const named = lv.panel === 'all' ? list.slice(0, PANEL_NAMES) : list.slice(0, 1)
  const one = (a: DrainAgent, i: number) => {
    const label = i > 0 && named[i - 1]!.label === a.label ? '' : `${cut(a.label, Math.min(lv.labelMax, PANEL_LABEL_MAX))} `
    // Before its first request ends an agent has no size yet: its name alone, or '–' after a repeated one.
    if (a.requests === 0) return label.trimEnd() || '–'
    return `${label}${i === 0 ? `${sizeVerb(activity(a, nowMs))} ` : ''}${fmtTokens(ctx(a))}`
  }
  const rest = list.length - named.length
  return [...named.map(one), ...(rest > 0 ? [`+${rest}`] : [])].join(', ')
}

/** What the rows know of the session they sit under, to measure and to leave out what repeats. */
export type RowOpts = {
  /** The window the session's own gauge measures against: its compaction point or window where that is smaller than the model's, else the model's. */
  sessionWindow?: number
  /** Other models' windows, by bare id, as sessions on them last read them here (`windowsFor`). */
  modelWindows?: Record<string, number>
  sessionModel?: string
  sessionEffort?: string
}
/**
 * The window an agent's context is measured against. A Claude Code process the
 * session started has its own, read from the gauge file its own mod writes
 * (`window`), and nothing is guessed for one without it. A subagent runs inside
 * this session's process, under its compaction settings, so it takes the
 * session's window when it runs the session's model; on another model, the window a
 * session on that model last read on this machine, settled the same way (MC-10564);
 * with none read, its size stays in tokens. Assumed, not read: no list or file of the
 * engine's (2.1.346) gives a subagent's window.
 */
export function windowOf(a: DrainAgent, o: RowOpts = {}): number | undefined {
  if (a.window !== undefined && a.window > 0) return a.window
  const own = bareModel(a.model)
  if (a.process || !own) return undefined
  const w = own === bareModel(o.sessionModel) ? o.sessionWindow : o.modelWindows?.[own]
  return w !== undefined && w > 0 ? w : undefined
}
/** The share of its window an agent's context takes, rounded; undefined with no window or no figure yet. */
export function pctOf(a: DrainAgent, o: RowOpts = {}): number | undefined {
  const w = windowOf(a, o)
  return w === undefined || a.requests === 0 ? undefined : Math.round((ctx(a) / w) * 100)
}
/** A share's colour, the gauge's thresholds: plain while fine, the warning and danger colours above. */
export function pctColor(pct: number): string | undefined {
  return pct >= CONTEXT_DANGER ? BAD : pct >= CONTEXT_WARN ? WARN : undefined
}

/**
 * The rows under the gauge (MC-7035): one per agent Claude Code's agent panel does
 * not list beside them (finished agents, a workflow's agents, and failed
 * or stopped ones once the panel let them go; with `panelBeside` false, the
 * desktop app and the VS Code panel, every agent), live first, then the most recently
 * written, at most MAX_ROWS; then one total line. A row that is not running retires after a
 * while (`retired`): it is counted on the total line, not drawn, so a session
 * whose agents all ended long ago shows the total line alone. An agent the panel lists gets no
 * row: its name and size go on the total line beside its state's count. `all`
 * is the list `/drain agents` gives: nothing retired, up to LIST_ROWS.
 *
 * A row's figure is the share of its own window its context takes, "34% of 400k"
 * (`pctOf`); where no window is known, the context in tokens, "holds 134k". The
 * context is the agent's latest request's input + cache write + cache read +
 * output (close to the figure Claude Code reports when the agent finishes, 0.5 to
 * 0.9% under it on 28 October); "wrote" is all its output. Until 9 December 2026
 * a bar of ten blocks compared the rows with the largest, which is no ceiling:
 * three agents of 134k, 140k and 145k drew 9, 10 and 10 of 10 (MC-9459). The
 * total line's processed figure sums every request, so each re-read counts again.
 * The model shows only on a row whose agent runs other than the session (`o`).
 * Empty when the session has no agents.
 */
export function agentRows(agents: DrainAgent[], nowMs: number, cols?: number, panelBeside = true, all = false, o: RowOpts = {}): Row[] {
  if (agents.length === 0) return []
  const folded = agents.filter(a => inPanel(a, nowMs, panelBeside)).sort((a, b) => ctx(b) - ctx(a))
  const own = agents.filter(a => !inPanel(a, nowMs, panelBeside))
  const ranked = [...own].sort((a, b) => {
    const act = Number(live(b, nowMs)) - Number(live(a, nowMs))
    return act !== 0 ? act : b.mtimeMs - a.mtimeMs
  })
  // Live rows first, then the rest by last write; an ended row only for its while.
  const shown: DrainAgent[] = []
  let more = 0
  for (const a of ranked) {
    if (!all && retired(a, nowMs)) continue
    if (shown.length < (all ? LIST_ROWS : MAX_ROWS)) shown.push(a)
    else more++
  }
  const total = agents.reduce((n, a) => n + a.tokens, 0)
  const output = agents.reduce((n, a) => n + a.output, 0)
  // While no row has a figure yet (a process before its first answer ends), the sums are unknown, not zero.
  const known = agents.some(a => a.requests > 0)
  const counts = stateParts(agents, nowMs)
  const sessionTag = o.sessionModel === undefined ? undefined : modelTag(o.sessionModel, o.sessionEffort)

  const seen = new Set<string>()
  const shared = new Set<string>()
  for (const a of shown) (seen.has(a.label) ? shared : seen).add(a.label)

  const build = (lv: Level): Row[] => {
    const labels = shown.map(a => rowLabel(a, shared, lv))
    const labelCap = lv.detail && shared.size > 0 ? Math.max(lv.labelMax, DETAIL_MAX) : lv.labelMax
    const width = Math.min(labelCap, Math.max(0, ...labels.map(l => [...l].length)))
    const sizes = shown.map(a => figure(a, activity(a, nowMs), lv, o))
    const sizeW = Math.max(0, ...sizes.map(f => f.text.length))
    const outW = Math.max(0, ...shown.map(a => wroteText(a).length))
    const fitted = fitApart(labels, width)
    const rows: Row[] = shown.map((a, i) => {
      const act = activity(a, nowMs)
      const row: Row = [{ text: `  ${fitted[i]!} `, dim: true }]
      const done = act === 'done'
      const f = sizes[i]!
      const pad = ' '.repeat(sizeW - f.text.length)
      // A share right-aligns on its % sign; a size in tokens keeps its word in front.
      row.push(f.pct ? { text: pad } : { text: '' }, { text: f.text, ...(done ? { dim: true } : f.color ? { color: f.color } : {}) }, f.pct ? { text: '' } : { text: pad })
      if (lv.out) row.push({ text: `  wrote ${wroteText(a).padEnd(outW)}`, dim: true })
      const tag = modelTag(a.model, a.effort)
      if (lv.model && tag && tag !== sessionTag) row.push({ text: `  ${tag}`, dim: true })
      if (act) row.push({ text: '  ' }, wordSeg(act, act))
      // A process the session started says how long it ran (MC-7061).
      if (a.runS !== undefined) row.push({ text: ` ${fmtRun(a.runS)}`, dim: true })
      // A figure that ends the row leaves no padding after it.
      while (row.length > 1 && row[row.length - 1]!.text.trim() === '') row.pop()
      return row.filter(seg => seg.text !== '')
    })
    // A running or failed count takes its row word's colour or weight; the rest of the line stays faint.
    const sum: Seg[] = [{ text: '  ', dim: true }]
    counts.forEach((p, i) => {
      if (i > 0) sum.push({ text: ' · ', dim: true })
      sum.push(p.state && STRONG.has(p.state) ? wordSeg(p.state, p.text) : { text: p.text, dim: true })
      const inP = p.state === undefined ? [] : folded.filter(a => counted(a, nowMs) === p.state)
      if (inP.length > 0 && lv.panel !== 'none') sum.push({ text: ` (${panelText(inP, lv, nowMs)})`, dim: true })
    })
    sum.push({ text: ` · ${known ? fmtTokens(total) : '–'} ${lv.words ? 'tokens processed' : 'processed'}${lv.explain ? ', each re-read counted' : ''}`, dim: true })
    if (lv.out) sum.push({ text: ` · ${known ? fmtTokens(output) : '–'} written`, dim: true })
    if (more > 0) sum.push({ text: ` · +${more} more`, dim: true })
    rows.push(sum)
    return rows
  }
  for (const lv of LEVELS) {
    const rows = build(lv)
    if (cols === undefined || rows.every(r => cellWidth(plain(r)) <= cols)) return rows
  }
  return build(LEVELS[LEVELS.length - 1]!)
}

/** "opus·high": the short model and its effort, or undefined with no model. */
export function modelTag(model: string | undefined, effort: string | undefined): string | undefined {
  const m = shortModel(model)
  if (!m) return undefined
  const e = effortLabel(effort)
  return e ? `${m}·${e}` : m
}

/** A row's figure: its share of its window ("34% of 400k"), else its size ("holds 134k"), else a dash before its first response. */
function figure(a: DrainAgent, act: Activity | undefined, lv: Level, o: RowOpts): { text: string; pct: boolean; color?: string } {
  if (a.requests === 0) return { text: lv.words ? `${sizeVerb(act)} –` : '–', pct: false }
  const pct = pctOf(a, o)
  if (pct !== undefined) {
    const color = pctColor(pct)
    return { text: lv.words ? `${pct}% of ${fmtTokens(windowOf(a, o)!)}` : `${pct}%`, pct: true, ...(color ? { color } : {}) }
  }
  return { text: lv.words ? `${sizeVerb(act)} ${fmtTokens(ctx(a))}` : fmtTokens(ctx(a)), pct: false }
}

/** Every agent as plain text, for `/drain agents`: the rows that retired from the block are listed here. */
export function agentText(agents: DrainAgent[], nowMs: number, o: RowOpts = {}): string {
  if (agents.length === 0) return 'No subagents in this session yet.'
  return agentRows(agents, nowMs, undefined, true, true, o).map(plain).join('\n')
}
