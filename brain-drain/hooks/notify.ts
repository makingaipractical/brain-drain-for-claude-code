import type { DrainLimit, DrainNotify } from '../types'
import { clock, fmtTokens, resetClock, timeLeft } from './core.ts'

// The self-notice: a one-line note of facts handed to the main session's model
// when a figure crosses a threshold, and facts alone at the session's first
// chance, after a compaction, a five-hour reset or a change of account, and
// every `refresh` minutes (MC-8006). Pure: register.tsx reads the figures, keeps
// which thresholds have fired, and attaches the text.

// On by default for the context stages (MC-6373): a session that is not told
// does not know to look. The first interactive session asks the user, offering
// the default levels, 300k and 340k tokens (MC-9297): at 300k the note says to
// finish the piece in hand and start nothing new, at 340k to close. Each fires at
// most 20k under the point where the session compacts. The percentage words stay
// for users who set those levels themselves (20 is information, 30 wind down,
// 35 consider closing, 50 close). A user's own words for a stage replace these;
// stored as an empty string, they silence them. The 5-hour and weekly thresholds
// are there to turn on.
export const DEFAULT_TEXT: Readonly<Record<string, string>> = {
  'context:20': 'For information: carry on.',
  'context:30': 'Wind down: finish the piece in hand, commit it, and start nothing new.',
  'context:35': 'Consider closing: finish the piece in hand and close the session, unless it clearly makes sense to go on.',
  'context:50': 'Close now: finish the piece in hand, commit it, write a summary of where things stand, and end the session.',
  // The default levels (MC-9297): wind down, then close.
  'context:300k': 'Wind down: finish the piece in hand, commit it, and start nothing new.',
  'context:340k': 'Close now: finish the piece in hand, commit it, write a summary of where things stand, and end the session.',
}
export const DEFAULT_NOTIFY: DrainNotify = { on: true, context: [], contextTokens: [300_000, 340_000], fiveHour: [], week: false, margin: 5, text: { ...DEFAULT_TEXT }, refresh: 30 }
/** The longest refresh interval accepted, in minutes: a day. */
export const MAX_REFRESH = 1440

/**
 * A token level fires at most this many tokens under the point where the session
 * really compacts (MC-9297), so a level set past it still fires before the compaction.
 */
export const COMPACTION_MARGIN = 20_000
/** The largest token level accepted: ten million tokens. */
const MAX_LEVEL_TOKENS = 10_000_000

// 0.2.1 and earlier stored the whole block, defaults included, with any other
// /drain change. A block exactly like this one was never chosen by anyone.
const LEGACY_DEFAULT: Omit<DrainNotify, 'refresh' | 'contextTokens'> = { on: false, context: [70, 90], fiveHour: [80, 95], week: true, margin: 5, text: {} }

export const ENV_NAME = 'BRAIN_DRAIN_NOTIFY'
const MAX_LINES = 10
const MAX_TEXT = 2000

export type Figures = {
  /**
   * `pct` over `window`. With a compaction window smaller than the model's (MC-9214),
   * `window` is the compaction window, so the stages warn before a compaction, and
   * `full` holds the model-window figure the line names beside it.
   */
  context?: { pct: number; tokens: number; window: number; full?: { pct: number; window: number }; point?: number }
  /** `atS`: when the response the figure came from arrived, epoch seconds; undefined when not known (MC-8962). */
  fiveHour?: { pct: number; resetsAt?: number; atS?: number }
  week?: { pct: number; resetsAt?: number }
}

/**
 * How much older than the read the five-hour figure may be before the line
 * names its time (MC-8962). The engine's figure is the one the session's last
 * response carried; while the session waits on a long tool call, other
 * sessions on the same account go on spending the window.
 */
export const STALE_S = 120

/**
 * The figures as the engine reports them. A context with no token count (fresh,
 * or just compacted) is not known. `limitsAtS` is when the limits last came in
 * with a response, as the mod stamped it; the engine gives no time of its own.
 * `compactionWindow`: the window the session compacts against, as the mod last
 * read it (MC-9214); used only when smaller than the model's. `compactionPoint`: the
 * token count where the session really compacts (`core.compactionPoint`, the session
 * file's `compaction_point`); it caps the token levels (MC-9297).
 */
export function figures(context: { tokens?: number; window: number; percent?: number }, limits: DrainLimit[], limitsAtS?: number, compactionWindow?: number, compactionPoint?: number): Figures {
  const f: Figures = {}
  if (context.tokens !== undefined && context.window > 0) {
    const pct = context.percent ?? (context.tokens / context.window) * 100
    const point = compactionPoint !== undefined && compactionPoint > 0 ? { point: compactionPoint } : {}
    f.context = compactionWindow !== undefined && compactionWindow > 0 && compactionWindow < context.window
      ? { pct: (context.tokens / compactionWindow) * 100, tokens: context.tokens, window: compactionWindow, full: { pct, window: context.window }, ...point }
      : { pct, tokens: context.tokens, window: context.window, ...point }
  }
  const five = limits.find(l => l.kind === 'five_hour')
  if (five) f.fiveHour = { pct: five.pct, resetsAt: five.resetsAt, atS: limitsAtS }
  const week = limits.find(l => l.kind === 'seven_day')
  if (week) f.week = { pct: week.pct, resetsAt: week.resetsAt }
  return f
}

/** The share of the week gone since the weekly reset, as a percentage, plus the margin. */
export function paceLine(resetsAtS: number, nowS: number, margin: number): number {
  const daysSince = Math.min(7, Math.max(0, 7 - (resetsAtS - nowS) / 86400))
  return (daysSince / 7) * 100 + margin
}

// ---------------------------------------------------------------- token levels (MC-9297)

// A context level is a percentage (`30`) or a token count written with a k
// (`300k`). A percentage is a share of the window the figure is measured
// against, which can be a smaller compaction window than the model's (MC-9214);
// a token level means the same tokens in every session. Each sits in its own
// list (`context`, `contextTokens`), but to the user they are one list: setting
// either replaces both.

/** The context levels of both kinds, as one setting. */
export type ContextLevels = { context: number[]; contextTokens: number[] }

/** A token level as written: 300000 is `300k`. */
export function tokenLabel(t: number): string {
  return `${t / 1000}k`
}

/** The fired-set and text key of a token level: `context:300k`. */
export function tokenKey(t: number): string {
  return `context:${tokenLabel(t)}`
}

/**
 * The tokens at which a token level fires: the level, or `COMPACTION_MARGIN` under
 * the session's compaction point when that comes first. With no compaction reading
 * yet (the session's first line, a host without a breakdown, auto-compaction off)
 * the level stands uncapped. Levels are never scaled, only capped.
 */
export function tokenThreshold(t: number, point: number | undefined): number {
  return point !== undefined && point > COMPACTION_MARGIN ? Math.min(t, point - COMPACTION_MARGIN) : t
}

/** One context level as typed: `30` or `30%` a percentage from 0 to 100, `300k` a token count above 0. */
export function parseLevel(word: string): { pct: number } | { tokens: number } | undefined {
  const s = word.trim().toLowerCase()
  const k = /^(\d+(?:\.\d+)?)k$/.exec(s)
  if (k) {
    const t = Math.round(Number(k[1]) * 1000)
    return t > 0 && t <= MAX_LEVEL_TOKENS ? { tokens: t } : undefined
  }
  const p = /^(\d+(?:\.\d+)?)%?$/.exec(s)
  if (p) {
    const v = Number(p[1])
    return v <= 100 ? { pct: v } : undefined
  }
  return undefined
}

/**
 * A list of context levels, either kind: numbers are percentages, strings as
 * `parseLevel` reads them. Undefined when any is not a level or there are more
 * than ten; each list comes back sorted and without repeats.
 */
export function contextLevels(v: readonly unknown[]): ContextLevels | undefined {
  if (v.length > MAX_LINES) return undefined
  const pct: number[] = []
  const tokens: number[] = []
  for (const x of v) {
    const l = typeof x === 'number' ? (Number.isFinite(x) && x >= 0 && x <= 100 ? { pct: x } : undefined) : typeof x === 'string' ? parseLevel(x) : undefined
    if (!l) return undefined
    if ('pct' in l) pct.push(l.pct)
    else tokens.push(l.tokens)
  }
  const sorted = (a: number[]) => [...new Set(a)].sort((x, y) => x - y)
  return { context: sorted(pct), contextTokens: sorted(tokens) }
}

/** The context levels as the user reads them: `20, 30%` for percentages alone, else `20%, 300k`. */
export function contextLabel(l: ContextLevels): string {
  if (l.contextTokens.length === 0) return `${l.context.join(', ')}%`
  return [...l.context.map(p => `${p}%`), ...l.contextTokens.map(tokenLabel)].join(', ')
}

/** Whether the level a text key names is set: `context:35`, `context:300k`, `5h:80`, `week`. */
export function levelSet(n: DrainNotify, k: string): boolean {
  if (k === 'week') return n.week
  if (k.startsWith('context:')) {
    const v = k.slice(8)
    return v.endsWith('k') ? n.contextTokens.includes(Math.round(Number(v.slice(0, -1)) * 1000)) : n.context.includes(Number(v))
  }
  return n.fiveHour.includes(Number(k.slice(3)))
}

/** Each configured threshold with whether it stands crossed now; undefined where its figure is not known. */
function states(f: Figures, n: DrainNotify, nowS: number): { key: string; crossed?: boolean }[] {
  const out: { key: string; crossed?: boolean }[] = []
  for (const t of n.context) out.push({ key: `context:${t}`, crossed: f.context ? f.context.pct >= t : undefined })
  for (const t of n.contextTokens) out.push({ key: tokenKey(t), crossed: f.context ? f.context.tokens >= tokenThreshold(t, f.context.point) : undefined })
  for (const t of n.fiveHour) out.push({ key: `5h:${t}`, crossed: f.fiveHour ? f.fiveHour.pct >= t : undefined })
  if (n.week) {
    const w = f.week
    out.push({ key: 'week', crossed: w && w.resetsAt !== undefined ? w.pct > paceLine(w.resetsAt, nowS, n.margin) : undefined })
  }
  return out
}

// A compaction seen as a fall in the context figure (MC-7602). Where an
// organization manages Claude Code (a managed settings file is enough), the
// built-in guard passes over a user's session.compact hooks, so the notice
// notices the compaction itself. The fall has to be large on both counts: earlier
// turns' thinking dropped from a request lowers the figure a little, a
// compaction or a rewind by a large share.
export const DROP_SHARE = 0.4
export const DROP_MIN_TOKENS = 20000

/** True when the context fell from `before` to `after` tokens as only a compaction or a rewind makes it fall. */
export function contextDropped(before: number | undefined, after: number | undefined): boolean {
  if (before === undefined || after === undefined) return false
  const fall = before - after
  return fall >= DROP_MIN_TOKENS && fall >= before * DROP_SHARE
}

/**
 * Which thresholds are newly crossed, and the fired set after this reading:
 * a crossed threshold fires once; one whose figure fell back below re-arms; one
 * whose figure is not known keeps its state. A context not known (just
 * compacted or resumed) clears the context stages, so the first figure after
 * it is told again: the earlier notes went into the summary.
 */
export function evaluate(f: Figures, n: DrainNotify, fired: readonly string[], nowS: number): { crossed: string[]; fired: string[] } {
  const kept = f.context ? fired : fired.filter(k => !k.startsWith('context:'))
  const was = new Set(kept)
  const now = new Set(kept)
  const crossed: string[] = []
  for (const s of states(f, n, nowS)) {
    if (s.crossed === undefined) continue
    if (s.crossed && !was.has(s.key)) {
      crossed.push(s.key)
      now.add(s.key)
    } else if (!s.crossed) {
      now.delete(s.key)
    }
  }
  return { crossed, fired: [...now] }
}

/** Says the account is not known. A note never names an account it is not sure of. */
export const NO_ACCOUNT = 'account not certain'

/** What follows the five-hour figure when its response time is not known: never read as fresh (MC-8962). */
export const AGE_NOT_KNOWN = "this session's own last reading, time not known"

/** Says how old the five-hour figure is, when that matters: nothing within `STALE_S` of the read. */
function fiveHourAge(atS: number | undefined, nowS: number): string {
  if (atS === undefined) return ` (${AGE_NOT_KNOWN})`
  return nowS - atS > STALE_S ? ` (as of ${resetClock(atS, nowS)})` : ''
}

/**
 * The facts, one line, with the account they belong to and when they were read:
 * `Brain Drain, work@, read 23:14: context 11% (110k of 1M) · 5-hour window 75% used, resets 00:00 (in 46 min) · week 36% used, resets Sun 22 Nov 08:00 (in 4 d 8 h; pace line 43%)`.
 * A reset names its clock time, with weekday and date only when it is not
 * today (local time), and how long until it. A window whose reset has passed
 * shows no figure: the one held is the old window's.
 *
 * The five-hour figure is the session's last response's, not the account's at
 * the read: more than two minutes older than the read, it names its time,
 * `5-hour window 85% used (as of 06:52)`; with no known time it says it is
 * this session's own last reading (MC-8962).
 */
export function factsLine(f: Figures, n: DrainNotify, nowS: number, account: string = NO_ACCOUNT): string {
  const parts: string[] = []
  if (f.context) {
    const c = f.context
    parts.push(c.full
      ? `context ${Math.round(c.pct)}% of the ${fmtTokens(c.window)} compaction window (${fmtTokens(c.tokens)}; ${Math.round(c.full.pct)}% of the model's ${fmtTokens(c.full.window)})`
      : `context ${Math.round(c.pct)}% (${fmtTokens(c.tokens)} of ${fmtTokens(c.window)})`)
  }
  if (f.fiveHour) {
    const r = f.fiveHour.resetsAt
    const left = r !== undefined ? timeLeft(r, nowS) : undefined
    if (r !== undefined && !left) parts.push(`5-hour window reset at ${resetClock(r, nowS)}, no new figure yet`)
    else parts.push(`5-hour window ${Math.round(f.fiveHour.pct)}% used${fiveHourAge(f.fiveHour.atS, nowS)}${r !== undefined ? `, resets ${resetClock(r, nowS)} (${left})` : ''}`)
  }
  if (f.week) {
    const r = f.week.resetsAt
    const left = r !== undefined ? timeLeft(r, nowS) : undefined
    if (r !== undefined && !left) parts.push(`week reset at ${resetClock(r, nowS)}, no new figure yet`)
    else parts.push(`week ${Math.round(f.week.pct)}% used${r !== undefined ? `, resets ${resetClock(r, nowS)} (${left}; pace line ${Math.round(paceLine(r, nowS, n.margin))}%)` : ''}`)
  }
  return `Brain Drain, ${account}, read ${clock(nowS)}: ${parts.length > 0 ? parts.join(' · ') : 'no figures yet'}`
}

/** What the last note in this session told: when, the five-hour reset it named, the account it named. */
export type Told = { at?: number; fiveReset?: number; account?: string }

/**
 * Whether the facts go to the model now, though no threshold was crossed
 * (MC-8006): at the session's first chance; after a compaction not yet told,
 * once the new context figure is known; when the account named changes; when
 * the five-hour window has started again, once its new reset is known (or a
 * five-hour figure is known for the first time); and `refresh` minutes after
 * the last note.
 */
export function factsDue(f: Figures, n: DrainNotify, told: Told, account: string, compacted: boolean, nowS: number): boolean {
  if (told.at === undefined) return true
  if (compacted && f.context) return true
  if (told.account !== undefined && told.account !== account) return true
  const five = f.fiveHour?.resetsAt
  if (five !== undefined && five !== told.fiveReset && (told.fiveReset === undefined || nowS >= told.fiveReset)) return true
  return n.refresh > 0 && nowS - told.at >= n.refresh * 60
}

/** Ends the facts line of every note: who speaks. */
export const NOTE_SOURCE = 'An automatic note from the Brain Drain mod, not typed by the user.'
/**
 * Opens each line of a level's words: they were set ahead of time, not written now.
 * It names no author: the words may be the user's, the default they accepted, or
 * those of whatever launched the session for them (BRAIN_DRAIN_NOTIFY, MC-7275).
 */
export const LEVEL_PREFIX = 'Set ahead of time for this level: '

/**
 * The note as the model receives it: the facts and who speaks, then the words
 * for each kind of threshold just crossed, one per line. Where several stages
 * of one kind cross together (30 and 35 after a big tool result), the words of
 * the highest one that has any, alone.
 *
 * Since Claude Code 2.1.318 a note attached at prompt.submit arrives inside
 * the user's turn (labelled only "prompt.submit hook additional context"), so
 * the note names its source itself and marks the level's words as set in
 * advance: a model must not take them for the user's message of the moment
 * (MC-6969).
 *
 * Context levels of both kinds count as one kind (MC-9297): the highest is the
 * one that fires at the most tokens (a percentage taken of the figure's window,
 * a token level after its cap), and on a tie the larger level, so two token
 * levels the cap brings to the same point give the later one's words.
 */
export function noticeText(f: Figures, n: DrainNotify, crossed: readonly string[], nowS: number, account: string = NO_ACCOUNT): string {
  const top = new Map<string, string>()
  for (const k of crossed) {
    const t = n.text[k]
    if (typeof t !== 'string' || t.trim() === '') continue
    const kind = k.split(':')[0]!
    const held = top.get(kind)
    if (held === undefined || higher(rank(k, f), rank(held, f))) top.set(kind, k)
  }
  return [`${factsLine(f, n, nowS, account)}. ${NOTE_SOURCE}`, ...[...top.values()].map(k => LEVEL_PREFIX + n.text[k]!)].join('\n')
}

/**
 * Where a level fires, to compare levels of one kind: the tokens it fires at, then
 * the level itself in tokens. A percentage with no figure known ranks by its value.
 */
function rank(k: string, f: Figures): [number, number] {
  const v = k.split(':')[1] ?? ''
  if (k.startsWith('context:') && v.endsWith('k')) {
    const t = Number(v.slice(0, -1)) * 1000
    return [tokenThreshold(t, f.context?.point), t]
  }
  if (k.startsWith('context:') && f.context) {
    const at = (Number(v) * f.context.window) / 100
    return [at, at]
  }
  return [Number(v), Number(v)]
}

function higher(a: [number, number], b: [number, number]): boolean {
  return a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])
}

// ---------------------------------------------------------------- settings

function lines(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || v.length > MAX_LINES) return undefined
  if (!v.every(x => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 100)) return undefined
  return [...new Set(v as number[])].sort((a, b) => a - b)
}

/** Stored token levels: whole token counts above 0, ten at most. */
function tokenLines(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || v.length > MAX_LINES) return undefined
  if (!v.every(x => typeof x === 'number' && Number.isInteger(x) && x > 0 && x <= MAX_LEVEL_TOKENS)) return undefined
  return [...new Set(v as number[])].sort((a, b) => a - b)
}

/** A text key names a threshold kind and, for context and 5h, its value: `context:35`, `context:300k`, `5h:80`, `week`. */
export function isTextKey(k: string): boolean {
  return k === 'week' || /^context:\d+(\.\d+)?k?$/.test(k) || /^5h:\d+(\.\d+)?$/.test(k)
}

/** A token level's key as the mod writes it: `context:300.0k` is `context:300k`. */
function canonicalKey(k: string): string {
  return k.startsWith('context:') && k.endsWith('k') ? tokenKey(Math.round(Number(k.slice(8, -1)) * 1000)) : k
}

function texts(v: unknown): Record<string, string> | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const out: Record<string, string> = {}
  for (const [k, t] of Object.entries(v)) {
    if (!isTextKey(k) || typeof t !== 'string' || t.length > MAX_TEXT) return undefined
    out[canonicalKey(k)] = t.trim() === '' ? '' : t
  }
  return out
}

function sameList(a: unknown, b: readonly number[]): boolean {
  return Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i])
}

/**
 * The fields of a stored block the user chose, or undefined for none. The
 * block 0.2.1 saved along with another setting, untouched, counts as none, so
 * the new defaults reach everyone who never set the notice.
 */
export function chosen(v: unknown): Record<string, unknown> | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const o = v as Record<string, unknown>
  const d = LEGACY_DEFAULT
  const untouched =
    Object.keys(o).length === 6 && o.on === d.on && sameList(o.context, d.context) && sameList(o.fiveHour, d.fiveHour) &&
    o.week === d.week && o.margin === d.margin && typeof o.text === 'object' && o.text !== null && Object.keys(o.text).length === 0
  return untouched ? undefined : o
}

/**
 * Saved prefs, field by field: a field missing or of the wrong shape falls back to its
 * default. The context levels are one setting (MC-9297): with either kind stored, the
 * other kind is empty, never the default, so stored percentages alone stay exactly
 * those and a stored `context: []` with no token levels (`context off`) stays off.
 * Only a block with neither kind gets the default levels.
 */
export function sanitize(v: unknown): DrainNotify {
  const o = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {}
  const pct = lines(o.context)
  const tokens = tokenLines(o.contextTokens)
  const none = pct === undefined && tokens === undefined
  return {
    on: typeof o.on === 'boolean' ? o.on : DEFAULT_NOTIFY.on,
    context: none ? [...DEFAULT_NOTIFY.context] : (pct ?? []),
    contextTokens: none ? [...DEFAULT_NOTIFY.contextTokens] : (tokens ?? []),
    fiveHour: lines(o.fiveHour) ?? DEFAULT_NOTIFY.fiveHour,
    week: typeof o.week === 'boolean' ? o.week : DEFAULT_NOTIFY.week,
    margin: typeof o.margin === 'number' && Number.isFinite(o.margin) && Math.abs(o.margin) <= 100 ? o.margin : DEFAULT_NOTIFY.margin,
    text: { ...DEFAULT_TEXT, ...storedText(o) },
    refresh: isRefresh(o.refresh) ? o.refresh : DEFAULT_NOTIFY.refresh,
  }
}

/** A refresh interval in minutes: 0 (off) to a day. */
export function isRefresh(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_REFRESH
}

/** The words the user set themselves, an empty string where they silenced a default. */
export function storedText(v: unknown): Record<string, string> {
  return (typeof v === 'object' && v !== null ? texts((v as Record<string, unknown>).text) : undefined) ?? {}
}

/**
 * Levels typed as an answer: `25 40 60`, `25, 40 and 60%`, `300k 340k`. Undefined
 * unless the answer is levels alone, so a stray prompt (`fix ticket 42`) sets
 * nothing, and when one is out of range.
 */
export function levelsFrom(answer: string): ContextLevels | undefined {
  if (!/^[\d\s.,;%k]+$/i.test(answer.replace(/\band\b/gi, ' '))) return undefined
  const words = answer.match(/\d+(\.\d+)?k?/gi) ?? []
  return words.length > 0 ? contextLevels(words) : undefined
}

/**
 * `BRAIN_DRAIN_NOTIFY`, the per-run override for launchers: `on`, `off`, or a
 * JSON object with any of `on`, `context`, `5h`, `week`, `margin`, `text`, `refresh`.
 * Each key given replaces the saved value for this run; a JSON value turns the
 * feature on unless it says `"on": false`. Anything else is an error, and the
 * saved prefs stand. `context` takes percentages as numbers or strings and token
 * levels as strings (`[30, "300k"]`), and replaces the saved levels of both kinds.
 */
export function parseEnv(raw: string | undefined): { value?: Partial<DrainNotify>; error?: string } {
  if (raw === undefined || raw.trim() === '') return {}
  const s = raw.trim()
  if (s === 'on' || s === 'off') return { value: { on: s === 'on' } }
  let o: unknown
  try {
    o = JSON.parse(s)
  } catch {
    return { error: `${ENV_NAME} is neither on, off nor JSON` }
  }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return { error: `${ENV_NAME} must be a JSON object` }
  const src = o as Record<string, unknown>
  const out: Partial<DrainNotify> = { on: true }
  for (const k of Object.keys(src)) {
    if (!['on', 'context', '5h', 'week', 'margin', 'text', 'refresh'].includes(k)) return { error: `${ENV_NAME}: unknown key "${k}"` }
  }
  if ('on' in src) {
    if (typeof src.on !== 'boolean') return { error: `${ENV_NAME}: "on" must be true or false` }
    out.on = src.on
  }
  if ('context' in src) {
    const l = Array.isArray(src.context) ? contextLevels(src.context) : undefined
    if (!l) return { error: `${ENV_NAME}: "context" must be a list of up to ten percentages from 0 to 100 and token counts like "300k"` }
    out.context = l.context
    out.contextTokens = l.contextTokens
  }
  if ('5h' in src) {
    const l = lines(src['5h'])
    if (!l) return { error: `${ENV_NAME}: "5h" must be a list of numbers from 0 to 100` }
    out.fiveHour = l
  }
  if ('week' in src) {
    if (typeof src.week !== 'boolean') return { error: `${ENV_NAME}: "week" must be true or false` }
    out.week = src.week
  }
  if ('margin' in src) {
    if (typeof src.margin !== 'number' || !Number.isFinite(src.margin) || Math.abs(src.margin) > 100) return { error: `${ENV_NAME}: "margin" must be a number from -100 to 100` }
    out.margin = src.margin
  }
  if ('refresh' in src) {
    if (!isRefresh(src.refresh)) return { error: `${ENV_NAME}: "refresh" must be minutes from 0 (off) to ${MAX_REFRESH}` }
    out.refresh = src.refresh
  }
  if ('text' in src) {
    const t = texts(src.text)
    if (!t) return { error: `${ENV_NAME}: "text" must map keys like "context:35", "context:300k", "5h:80" or "week" to strings` }
    out.text = t
  }
  return { value: out }
}

/** The settings in force: the saved ones with the run's override laid over them. */
export function effective(saved: DrainNotify, override: Partial<DrainNotify> | undefined): DrainNotify {
  if (!override) return saved
  // The context levels are one setting (MC-9297): an override that gives either kind
  // replaces both, so a launcher's percentages never run beside saved token levels.
  const levels = override.context !== undefined || override.contextTokens !== undefined
    ? { context: override.context ?? [], contextTokens: override.contextTokens ?? [] }
    : {}
  // Words go level by level: an override's words for one level leave the others' as they were.
  return { ...saved, ...override, ...levels, text: { ...saved.text, ...(override.text ?? {}) } }
}

/** `/drain notify` with no arguments: the settings in force and where they come from. */
export function describe(n: DrainNotify, fromEnv: boolean, envError: string | undefined, fired: readonly string[], now: string): string[] {
  const out = [`Self-notice ${n.on ? 'on' : 'off'}${fromEnv ? ` (this run: ${ENV_NAME} overrides the saved settings)` : ''}`]
  if (envError) out.push(`${envError}; the saved settings stand.`)
  const levels = [...n.context.map(t => `${t}%`), ...n.contextTokens.map(tokenLabel)]
  const cap = n.contextTokens.length === 0 ? ''
    : ` (${n.context.length > 0 ? 'token levels ' : ''}each capped at ${tokenLabel(COMPACTION_MARGIN)} under where this session compacts)`
  out.push(`  context  ${levels.length > 0 ? levels.join(', ') + cap : 'off'}`)
  out.push(`  5h       ${n.fiveHour.length > 0 ? n.fiveHour.map(t => `${t}%`).join(', ') : 'off'}`)
  out.push(`  week     ${n.week ? `above the pace line (days since the weekly reset / 7 x 100, plus ${n.margin} points)` : 'off'}`)
  out.push(`  refresh  ${n.refresh > 0 ? `every ${n.refresh} min since the last note` : 'off'}`)
  out.push('  facts alone also at a session\'s first prompt or tool call, after a compaction, when the five-hour window starts again and when the account changes')
  // Words for a level that is not set never show, so they are not listed.
  const keys = Object.keys(n.text).filter(k => n.text[k]!.trim() !== '' && levelSet(n, k))
  if (keys.length > 0) {
    out.push('  words after the facts:')
    for (const k of keys) out.push(`    ${k.replace(':', ' ')}: ${n.text[k]}`)
  }
  out.push(`  fired this session: ${fired.length > 0 ? fired.map(k => k.replace(':', ' ')).join(', ') : 'none'}`)
  out.push(`The note reads, now: ${now}`)
  return out
}
