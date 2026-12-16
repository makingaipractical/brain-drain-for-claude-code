// Pure logic for the Claude Code processes a session started: no `$`, so the tests call it directly.
//
// A `claude` started from a session's Bash call inherits CLAUDE_CODE_SESSION_ID, the
// session that started it (verified on 2.1.318, 6 November 2026). So the child's own
// mod announces itself: one small file in `~/.claude/fuel-gauge/children/`, named
// after the child's session, naming its parent. The parent's mod lists the files
// that name it and reads each child's transcript as it reads a subagent's. No `ps`,
// and no other process's environment is read. A child that does not load the mod
// (`--bare`, or an install without it) writes no file and does not show.
//
// A launcher that starts its `claude` from a clean environment (`env -i`, or a
// script that drops inherited CLAUDE_ variables on purpose) loses that id. Such a
// launcher names the parent in BRAIN_DRAIN_PARENT instead: a
// plain session id of our own, so passing it carries none of Claude Code's own marks.
//
// The Claude desktop app starts linked sessions itself (its `start_session`
// tool) and passes neither. It keeps the family in its own record of each
// session instead (seen on Claude Code 2.1.334, 2 December 2026): Claude Code's
// `sessions/<pid>.json` names the app's id for the session (`hostSessionId`,
// `local_…`), and the app's record of that id, under
// `~/Library/Application Support/Claude/claude-code-sessions/<a>/<b>/`, names
// the session it was started from (`spawnedFrom.sessionId`); the parent's own
// record names the parent's transcript id (`cliSessionId`). Only those fields
// are taken. The app's id outlives the transcript id, which a /clear or a
// restart changes, so the record carries both and the parent matches either.

/** The folder under `~/.claude/` the records live in, beside the session files. */
export const CHILDREN_DIR = 'fuel-gauge/children'
/**
 * A started session whose transcript is still not found this long after it announced
 * itself gets a row saying so, instead of no row at all: its record is there, so it
 * runs, but its transcript is under another folder than this session's (an account
 * folder that does not share `projects/`). The row stays for an hour.
 */
export const TRANSCRIPT_GRACE_MS = 120_000
export const UNSEEN_ROW_MS = 3600_000

/** Records older than this are removed by any mod that lists the folder. */
export const CHILD_MAX_AGE_MS = 36 * 3600_000

export type ChildRecord = {
  v: 1
  /** The session that started this one: its inherited CLAUDE_CODE_SESSION_ID. */
  parent: string
  session: string
  /** The child's own process (`sh -c 'echo $PPID'` from its mod), for the liveness check. */
  pid?: number
  /** Epoch milliseconds, when the child's mod wrote the record. */
  startedAt: number
  /** The session's root and working folder: the transcript sits under one of them. */
  root: string
  cwd: string
  interactive: boolean
  /**
   * The child's CLAUDE_CONFIG_DIR, when it had one. Claude Code's record of a
   * running process (`sessions/<pid>.json`) may sit under that folder (read from
   * Claude Code's code, not seen in a run), so the parent looks there first.
   */
  configDir?: string
  /** The desktop app's id (`local_…`) of the session that started this one, for a linked session. */
  parentHost?: string
}

/** Under the home folder: where the Claude desktop app keeps its record of each session, two folders down. */
export const DESKTOP_SESSIONS_DIR = 'Library/Application Support/Claude/claude-code-sessions'

/** A desktop app session id: `local_` and a UUID. */
export function safeHostId(v: unknown): v is string {
  return typeof v === 'string' && /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)
}

/**
 * The desktop app's id for a session, from Claude Code's record of its process:
 * only when that record still names the session (a pid can be reused) and the
 * process was started by the desktop app.
 */
export function hostIdOf(processRecord: unknown, session: string): string | undefined {
  if (typeof processRecord !== 'object' || processRecord === null) return undefined
  const r = processRecord as Record<string, unknown>
  if (r.sessionId !== session || r.entrypoint !== 'claude-desktop') return undefined
  return safeHostId(r.hostSessionId) ? r.hostSessionId : undefined
}

/**
 * The session a linked session was started from, by the desktop app's record of
 * it: `spawnedFrom.sessionId`, when the record is this session's own. A fork
 * the user made (a side chat, `userFork`) is a copy of the conversation, not
 * work handed out, and is left out.
 */
export function spawnedFromOf(appRecord: unknown, host: string): string | undefined {
  if (typeof appRecord !== 'object' || appRecord === null) return undefined
  const r = appRecord as Record<string, unknown>
  if (r.sessionId !== host) return undefined
  const from = r.spawnedFrom
  if (typeof from !== 'object' || from === null) return undefined
  const f = from as Record<string, unknown>
  if (f.userFork === true) return undefined
  return safeHostId(f.sessionId) && f.sessionId !== host ? f.sessionId : undefined
}

/**
 * A session's transcript id, by the desktop app's record of it, when the record
 * is that session's: `cliSessionId`, the transcript of its running process. The
 * app clears that field when the process leaves, so a session between processes
 * falls back to `lastAssistantCliSessionId`, the transcript its last answer was
 * written to (on one Mac, 10 December 2026, 41 of 92 records had no
 * `cliSessionId`, and each of the 41 had this one). That id may be an older
 * transcript than the parent's next one; the record also carries the parent's
 * app id, which outlives both, so the parent still finds the child.
 */
export function cliSessionOf(appRecord: unknown, host: string): string | undefined {
  if (typeof appRecord !== 'object' || appRecord === null) return undefined
  const r = appRecord as Record<string, unknown>
  if (r.sessionId !== host) return undefined
  for (const v of [r.cliSessionId, r.lastAssistantCliSessionId]) {
    if (typeof v === 'string' && safeId(v)) return v
  }
  return undefined
}

/** Whether a record names this session as its parent: by transcript id, or by the desktop app's id when both have one. */
export function namesParent(rec: ChildRecord, own: string, ownHost: string | undefined): boolean {
  return rec.parent === own || (ownHost !== undefined && rec.parentHost === ownHost)
}

/**
 * A path written plainly: repeated slashes made one, `.` parts and a trailing
 * slash dropped, and each `..` taking off the part before it (by the letters
 * only; no link is followed).
 */
export function plainPath(p: string): string {
  const out: string[] = []
  for (const s of p.split('/')) {
    if (s === '' || s === '.') continue
    if (s === '..') out.pop()
    else out.push(s)
  }
  return `/${out.join('/')}`
}

/** A configuration folder as a record may name it: an absolute path, no `..`, no control character. */
export function safeConfigDir(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = v.trim()
  if (!t.startsWith('/') || /[\u0000-\u001f\u007f]/.test(t) || t.split('/').includes('..')) return undefined
  const d = plainPath(t)
  return d === '/' ? undefined : d
}

/**
 * Where Claude Code's record of the child's process may be: under the child's
 * configuration folder first, when the record names one, then under the home
 * folder's `.claude`. The record found must still name the child's session.
 * A configuration folder whose path lies under /Volumes is never opened, as no
 * folder there is listed for the legal rule. Only the path is checked: a link
 * elsewhere that leads onto a drive is not followed to find out.
 */
export function processRecordPaths(home: string, rec: Pick<ChildRecord, 'configDir'>, pid: number): string[] {
  const own = rec.configDir && !onVolume(rec.configDir) ? rec.configDir : undefined
  const dirs = [own, `${home}/.claude`].filter((d): d is string => !!d)
  return [...new Set(dirs)].map(d => `${d}/sessions/${pid}.json`)
}

/** A record read from disk, or undefined when it is not one. */
export function parseRecord(v: unknown): ChildRecord | undefined {
  if (typeof v !== 'object' || v === null) return undefined
  const r = v as Record<string, unknown>
  if (r.v !== 1 || typeof r.parent !== 'string' || typeof r.session !== 'string' || typeof r.startedAt !== 'number') return undefined
  if (typeof r.root !== 'string' || typeof r.cwd !== 'string') return undefined
  return {
    v: 1, parent: r.parent, session: r.session, startedAt: r.startedAt, root: r.root, cwd: r.cwd,
    interactive: r.interactive === true,
    ...(typeof r.pid === 'number' && Number.isInteger(r.pid) && r.pid > 1 ? { pid: r.pid } : {}),
    ...(safeConfigDir(r.configDir) ? { configDir: safeConfigDir(r.configDir) } : {}),
    ...(safeHostId(r.parentHost) ? { parentHost: r.parentHost } : {}),
  }
}

/** Whether this session was started by another one, and which: the inherited id, when it is not its own. Called with the inherited CLAUDE_CODE_SESSION_ID first, then with BRAIN_DRAIN_PARENT. */
export function parentOf(inherited: string | undefined, own: string): string | undefined {
  const p = inherited?.trim()
  return p && p !== own && /^[A-Za-z0-9-]{8,80}$/.test(p) ? p : undefined
}

/** A session id safe to use as a file name. */
export function safeId(id: string): boolean {
  return /^[A-Za-z0-9-]{8,80}$/.test(id)
}

/**
 * The rule for folders a session must not show, as far as a mod can apply it on
 * its own: anything on a mounted volume is refused outright, since looking for a
 * marker there would already be looking inside it; anything under a folder that
 * carries a `.legal` marker is refused too. This is the first half, which needs
 * no file system; `ancestors` lists where to look for the marker. A user's own
 * rules (a list of protected projects, say) are asked through the program at
 * `LEGAL_CHECK`.
 */
export function onVolume(dir: string): boolean {
  // The Mac's own disk ignores letter case, so /volumes is the same folder, and
  // macOS also reaches it by its long name under /System/Volumes/Data. Every
  // point the path passes through counts, not only where it ends: the folders
  // above a path are listed by their letters, so `/Volumes/D/../../work` would
  // list `/Volumes/D` on the way.
  const mount = /^(\/system\/volumes\/data)?\/volumes(\/|$)/i
  const out: string[] = []
  for (const s of dir.split('/')) {
    if (s === '' || s === '.') continue
    if (s === '..') out.pop()
    else out.push(s)
    if (mount.test(`/${out.join('/')}`)) return true
  }
  return false
}

/** The folders from `dir` up to the root, the home folder and above left out: where a `.legal` marker could sit. */
export function ancestors(dir: string, home?: string): string[] {
  const out: string[] = []
  let d = dir.replace(/\/+$/, '')
  const stop = home?.replace(/\/+$/, '')
  while (d && d !== '/') {
    if (stop && (d === stop || stop.startsWith(`${d}/`))) break
    out.push(d)
    d = d.slice(0, d.lastIndexOf('/'))
  }
  return out
}

/**
 * Where, under `~/.claude/`, a user may place a program that judges folders by
 * rules of their own. It is run with the folders as arguments and must exit 0
 * and print one line per folder, `open` first on each line for a folder that is
 * not legal (`LEGAL` first, say, for one that is). When it is there,
 * nothing it does not clear is announced or shown.
 */
export const LEGAL_CHECK = 'fuel-gauge/legal-check'

/**
 * Whether the legal check's answer clears every one of `count` folders: exit 0
 * and `count` lines, each starting `open`. Anything else counts as legal (a
 * `LEGAL` line, a failure, too few lines, an empty answer), since a check that
 * cannot be read clears nothing.
 */
export function legalCheckClears(exitCode: number, stdout: string, count: number): boolean {
  if (exitCode !== 0 || count < 1) return false
  const lines = stdout.split('\n').filter(l => l.trim() !== '')
  return lines.length === count && lines.every(l => /^open(\s|$)/.test(l))
}

/** The transcript paths a child's session may have, under the parent's projects folder. */
export function transcriptCandidates(projectsDir: string, rec: ChildRecord): string[] {
  const slug = (d: string) => d.replace(/[^A-Za-z0-9]/g, '-')
  return [...new Set([rec.root, rec.cwd])].map(d => `${projectsDir}/${slug(d)}/${rec.session}.jsonl`)
}

/**
 * The child's label: the name a script gave it with `--name`, else what it is.
 */
export function childLabel(rec: ChildRecord, userName: string | undefined): string {
  const n = userName?.trim()
  if (n) return n
  return rec.interactive ? 'claude' : 'claude -p'
}

/** A run time in a few characters: `45s`, `12m`, `1h05`. */
export function fmtRun(s: number): string {
  const t = Math.max(0, Math.round(s))
  if (t < 60) return `${t}s`
  if (t < 3600) return `${Math.floor(t / 60)}m`
  return `${Math.floor(t / 3600)}h${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}`
}
