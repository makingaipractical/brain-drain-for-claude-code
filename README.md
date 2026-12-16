# Brain Drain for Claude Code

How full Claude's context is, when its cache goes cold, and how much of your 5-hour and weekly
limits is left — right under the prompt in Claude Code.

<img src="images/brain-drain-minimal.png" width="496" alt="Claude Code's prompt with Brain Drain's line under it: 🧠 34% │ ◷ 59:59 │ 5h 12% ↻22:40 · wk 25% │ opus·x-high">

Brain Drain is a Claude Code mod: a plugin that runs inside Claude Code and reads its figures
from Claude Code itself. It never calls a model, makes no network requests, and never changes
what you type. It adds two things to what Claude reads: the name and description of its skill,
`/brain-drain:levels`, which Claude Code lists like any installed skill, and a short note so Claude
knows how full its own context is. The note comes when the context passes set levels, and also at
a session's first prompt or tool call, after a compaction, when the 5-hour window starts again, when
the account changes, and every 30 minutes by default. It names the account the figures belong to:
the login's email or a short label you chose (below), else the start of the account's id, or
`account not certain` when it is not known. The first time Brain Drain starts
in an interactive session, it asks whether to turn that note on, and the default it offers is on,
at 300K and 340K tokens of context; `/drain notify off` stops it at any time. To check
this yourself before installing, clone the repository and run `claude plugin validate ./brain-drain`:
its `hooks:` and `calls:` lines list everything the mod asks Claude Code to do
([Mods overview](https://code.claude.com/docs/en/plugins/mods/overview)).

Not made by or affiliated with Anthropic.

## What it shows

- **Context:** how full the model's context window is, with the window named beside the figure
  (`19% of 1M`, dropped first when the terminal is narrow), green, then yellow from 60%, red from
  80%. It is the tokens in the context over the model's whole window, the figure Claude Code's
  status line gave before v2.1.336. Since v2.1.336 the status line, like `/context` and the Context
  panel of the Claude desktop app, measures the same tokens against the window the session
  compacts against, which can be smaller, so it can show a larger share for the same moment. On 2 December 2026 the app's panel read `48% used,
  191.3K / 400K` beside Brain Drain's `19%` of a 1M window. When a session compacts against a
  window smaller than the model's, Brain Drain shows its share of that window first and colours by
  it, so yellow and red come before the compaction: `48% of 400k · 19% of 1M`. On a narrow
  terminal the model-window figure is dropped before the window label. A session started with
  `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` compacts earlier in that window, and Brain Drain measures
  against that point instead: at 50 on a 1M model the session compacts at 490K (half of what is
  left of the window once Claude Code keeps 20K for the reply), so the band reads `61% of 490k · 30% of 1M`.
  An override that leaves the point where it was changes nothing.
- **Cache countdown:** how long until the prompt cache expires, using the TTL Claude Code actually
  wrote (one hour or five minutes), read from the session transcript rather than guessed; if that
  cannot be read, the last lifetime seen on this account. Its colour is its own, never the
  context's: green, then for the one-hour cache yellow from 25 minutes left and red from 5, for the
  five-minute cache yellow under 60 seconds and red under 15, then `expired` in red (`exp` when the
  terminal is narrow).
- **Limits:** your 5-hour (`5h`) and weekly (`wk`) usage, yellow from 70%, red from 90%. When
  Claude Code reports a weekly figure but no 5-hour one, the line shows `5h –`: your plan reports
  no 5-hour limit right now. Both are hidden when Claude Code reports neither. The default style
  also shows when the 5-hour window resets, in your local time: `5h 55% ↻18:20`.
- **Model and effort**, for example `opus·medium`.

The context figure reads `–%` before the first reading, `~42%` after `/compact` until the next one,
and `⚠ 42%` when Claude Code reports a context window smaller than the tokens already in it.

Why the cache matters: Claude Code's documentation says that "after a long enough gap, the next
request recomputes the full input and re-establishes the cache, which is why the first turn back
after stepping away can be noticeably slower." It also says that once you go over your plan's
usage limit and draw on usage credits, "Claude Code drops the main conversation to the
five-minute TTL" ([How Claude Code uses prompt caching](https://code.claude.com/docs/en/prompt-caching)).
The countdown follows that switch.

## What it warns you about

- **A cold cache while you type.** If the cache has already expired, a red line appears under the
  gauge as soon as you start typing, before you send:
  `▲ cache expired · your next message re-writes ~312k tokens`
- **Expiry coming up.** A notice 60 seconds before the cache expires (`/drain warn` changes the
  lead time; `/drain sound on` adds a short chime).
- **What misses cost.** `/drain` lists the cache misses of today and the last 7 days, with the
  tokens re-written and the change in Claude Code's own session cost figure over the turn that
  opened cold. Misses are kept for 60 days.

## Telling Claude its own levels

Brain Drain adds a short note to Claude's own context, so the session knows where it stands
instead of guessing: one line of facts, and when the context passes a level, a line on what to do.
The facts name the account the usage figures belong to and the time they were read. The note says
it comes from the mod, so Claude does not take it for something you typed.

```
Brain Drain, you@example.com, read 20:14: context 36% (362k of 1M) · 5-hour window 82% used, resets 22:00 (in 1 h 46 min) · week 40% used, resets Sun 22 Nov 08:00 (in 5 d 11 h; pace line 27%). An automatic note from the Brain Drain mod, not typed by the user.
Set ahead of time for this level: Close now: finish the piece in hand, commit it, write a summary of where things stand, and end the session.
```

When the session compacts against a window smaller than its model's, the context figure and the
percentage levels count against that window, which is the one Claude Code's `/context` measures against:
`context 48% of the 400k compaction window (191k; 19% of the model's 1M)`.

A percentage therefore means different tokens in different sessions: 50% is 200k in a session that
compacts against 400k and 500k in one that compacts at 1M. So the default levels are token counts,
300k and 340k, and your own can be too, written with a k: `/drain notify context 250k 320k`. A
token level fires at that many tokens, or
20k under the point where the session really compacts when that comes first, so it comes before
the compaction unless one step adds more than 20k: the note is given at a prompt or a tool
call. Until Brain Drain has read where the session compacts, or where Claude Code gives no such
reading (auto-compaction off, for example), a token level stands as written: in such a session on a
window under 300k the default levels never fire. The two kinds form one list: setting either replaces both,
and `/drain notify context 30 300k` sets one of each.

Each reset gives its local clock time and how long until it. The weekday and date come only when
the reset is not today, so a 5-hour reset just after midnight reads `resets Tue 17 Nov 00:00 (in 19 min)`.
Once a window's reset time has passed, the line gives no figure for it until Claude Code reports
the new window: `5-hour window reset at 18:20, no new figure yet`.

The 5-hour figure is the one Claude Code's last response to this session carried, not a fresh
reading of the account. Other sessions on the same account go on using the window while this one
waits, for example on a long command. So when that response is more than two minutes older than
the read, the line names its time: `5-hour window 85% used (as of 06:52)`. When Brain Drain does
not know when the figure came in, the line says `(this session's own last reading, time not known)`.
That is usual for the first note of a session, whose figures Claude Code may hold before the
session's first response.

The account is the email of the session's login, or `account` and the first 8 characters of its
id when only that is known. It reads `account not certain` when Brain Drain found no login record,
when the login changed while the session ran, or when the session was given a credential of its
own in its environment (`CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR`,
`ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`) and no host named its account: the folder's
record names the folder's own login, which such a session may not be running on. It reads the
same when its launch was marked as one on a token (`BRAIN_DRAIN_TOKEN_LAUNCH=1`) and the
account variables are set but no credential is: Claude Code keeps the token from the shells it
starts, so a `claude` started from such a session's shell inherits the parent's account variables
without the token they belong to. The figures are still the session's own.
Because the note is part of the conversation, the email it names is written into the session's
transcript with it. A short name in `labels.json` (below) stands in for
it, and `/drain notify refresh off` stops the timed note.

- **A short name for the account (optional).** If `~/.claude/fuel-gauge-mod/labels.json` exists,
  the note uses the name it gives the session's account instead of the email, for example
  `{"<account uuid>": "work@"}`. The file is local and optional: Brain Drain only reads it, at most
  once a minute, from that place under your home folder whatever `CLAUDE_CONFIG_DIR` says. Without
  it, as on a plain install, the note shows the email. A name is used only for the account whose id
  matches, never when the account is not certain, and only in the note: the session files keep the
  email. A file that is not a map of names, or a name that is empty or longer than 64 characters, is
  ignored.

- **Setting it up.** The first time Brain Drain starts in an interactive session, it asks, in Claude
  Code's own question dialog, whether to turn the note on. The default it offers is on, at 300K
  tokens to wind down and 340K to close, each at its level or 20K under the point where the session
  would compact, whichever comes first. You can
  pick it, pick Off, or type other levels (`250k 320k`, or percentages such as `30 50`). It asks once; if the
  question is dismissed, the offered default stands and a notice says so. If you changed any notice setting in an
  earlier version, it does not ask, and your settings stay as they were; turning the note on and off
  again cannot be told apart from never touching it, so then it asks.
- **What each level says by default.** At 300K: wind down; finish the piece in hand, commit it,
  and start nothing new. At 340K: close now; finish the piece in hand, commit it, write a summary of
  where things stand, and end the session. In a session that compacts at 320K or less, both levels
  pass together 20K before the compaction, and the note carries the close-now words; one that
  compacts between 320K and 360K gets the wind-down words at 300K and the close-now words 20K
  before the compaction. Percentage levels
  remain possible (`/drain notify context 20 30 35 50`), and words wait at four of them. At 20%: for
  information, carry on. At 30%: wind down. At 35%: consider closing; finish the piece in hand and
  close, unless it clearly makes sense to go on. At 50%: close now. Your own words replace any of
  these: `/drain notify text context 340k "your words"`. The same command with no words silences
  that level's words, and the line of facts still comes. Any other level brings the facts alone
  until you give it words: `/drain notify text context 320k "your words"`.
- It speaks once per level, after a tool call or when you send a prompt, and again only after
  the figure has dropped back below it. After a compaction, the first figure is told again. Where
  several levels pass at once, the note carries the words of the one that fires at the most tokens. It speaks to the main
  conversation only, never to subagents.
- The line of facts also comes on its own, with no words after it: at a session's first prompt or
  tool call (a new session, a `/clear`, a resume, a `claude -p` run), after a compaction even below
  every level, when the 5-hour window has started again and its new reset is known, when the
  account changes, and 30 minutes after the last note. `/drain notify refresh 60` changes the
  interval; `/drain notify refresh off` stops the timed note and leaves the others.
- The 5-hour and weekly figures ride along in the line. Thresholds of their own are off unless you
  set them: `/drain notify 5h 80 95` for the 5-hour window, `/drain notify week on` for weekly use
  going above the pace line (the share of the week gone since your weekly reset, plus 5 points).
- A skill, `/brain-drain:levels`, tells Claude how to read these figures itself; it loads on its own
  before a large piece of work or when Claude is asked how full its context is.
- Other context levels: `/drain notify context 30 50`, or in tokens `/drain notify context 300k 340k`.
  `/drain notify context off` clears them all. `/drain notify off` turns the note off;
  `/drain notify` shows what is set.
- It works in non-interactive `claude -p` runs too, with your saved
  settings, or the default if you never chose; such a run cannot ask. Nor, when we last tested it,
  can a session in Claude Code's VS Code chat panel, which runs as non-interactive. A note given
  before Claude Code has any figure names the account and says `no figures yet`, and the figures
  follow with the next note.

For unattended runs, the environment variable `BRAIN_DRAIN_NOTIFY` overrides your saved settings
for one run. It takes `on`, `off`, or JSON with any of these keys: `on`, `context` (a list of
percentages and token levels as strings, `[30, "300k"]`; it replaces both kinds), `5h` (a list), `week` (true or false), `margin`, `refresh` (minutes, 0 for off), and `text` (keys `"context:35"`, `"context:300k"`, `"5h:80"`,
`"week"`; words given for one level leave the other levels' words as they are). Any JSON value
turns the notice on for that run unless it includes `"on": false`. A run with
`BRAIN_DRAIN_NOTIFY` set is not asked the setup question. For example:

```
BRAIN_DRAIN_NOTIFY='{"context":[30,35],"5h":[80],"text":{"context:35":"stop and write down your state"}}' claude -p "..."
```

## Install

Requires Claude Code v2.1.287 or later (the first version with mods). This version is tested with
v2.1.348 on macOS; older versions of Claude Code are not tested with it. Version 0.2 also ran with
v2.1.301 on Linux (Ubuntu 24.04, arm64, in a dev container). Windows untested.

```
claude plugin marketplace add makingaipractical/brain-drain-for-claude-code
claude plugin install brain-drain@brain-drain
```

On Claude Code v2.1.292 or later, one command does both:
`claude plugin install brain-drain --marketplace makingaipractical/brain-drain-for-claude-code`.

Then run `/reload-plugins` in an open session, or start a new one.

The gauge draws in `claude` in any terminal, including VS Code's integrated terminal. In the Code
tab of the Claude Desktop app, and in Anthropic's VS Code chat panel (extension 2.1.299 or later,
per the [Mods overview](https://code.claude.com/docs/en/plugins/mods/overview), "Where mods run"),
it draws above the prompt box, whatever `/drain place` says: both show a mod's band above the prompt
but not the line under it (checked with Claude Code 2.1.321 in the Desktop app and VS Code extension
2.1.323). The `line` style uses the status line there too, and `/drain off` removes the gauge. A
session in either writes its session file, though both start their sessions as non-interactive.

The [Brain Drain VS Code extension](https://marketplace.visualstudio.com/items?itemName=makingaipractical.claude-code-fuel-gauge)
gets nothing from the panel through its status-line bridge, because the panel does not run Claude
Code's status line (checked on Claude Code 2.1.296). The mod writes a panel session's figures
itself, but the extension has not yet been tried with them.

To update: `claude plugin update brain-drain@brain-drain`, or turn on auto-update for the
marketplace in `/plugin` → Marketplaces.

**Nothing under the prompt?** Run `/plugin`: the line under the tabs should read
`1 mod active · brain-drain`. Check that `claude --version` is 2.1.287 or later. Mods are switched
off by `disableAllHooks` in your settings, by an organisation's `allowManagedModsOnly` or
`allowManagedHooksOnly` ([settings reference](https://code.claude.com/docs/en/settings-reference#what-runs-under-allowmanagedhooksonly)),
and for one session by `--safe-mode`. `/drain` shows what the mod sees. Mods are new, and a Claude Code update
can break one; if Brain Drain stops drawing,
[please open an issue](https://github.com/makingaipractical/brain-drain-for-claude-code/issues)
with your Claude Code version.

## Commands

| Command | What it does |
|---|---|
| `/drain` | The cache-miss report, the TTL and where it came from, and your settings |
| `/drain styles` | Previews every display style with your current figures |
| `/drain <style>` | Switches style (below) |
| `/drain place below\|above` | Draws under the prompt (default) or in the band above it |
| `/drain warn <seconds>` | Lead time of the expiry notice (default 60; 0 turns it off) |
| `/drain sound on\|off` | A short chime with the expiry notice (off by default) |
| `/drain notify ...` | The notice to Claude, above; `/drain notify` shows its settings, `/drain notify refresh <min>\|off` its timed refresh |
| `/drain agents on\|off` | A row under the gauge for each subagent that is working or ended a short while ago: its name, the share of its own context window it fills (`34% of 400k`) and its output. A session this one started is measured against its own window, read from the file its own copy of the mod writes; a subagent on this session's model against this session's window, and one on another model against the window a session on that model last had in the last 14 days, under the same configuration folder and with its window settled the same way (both assumed: Claude Code gives a mod no subagent's own window); otherwise the row gives its context in tokens (`holds 134k`). In a terminal, Claude Code's agent panel under the prompt lists the running and idle ones, so they go by name and size on the total line and only workflow and ended agents get rows; in the desktop app and the VS Code panel every running agent has a row once the block is unfolded. At most five rows show; more are counted as `+N more` on the total line. A finished agent's row leaves a minute after it ended; a failed, stopped or idle one, and one whose state is not known, after five quiet minutes; the total line keeps counting them and `/drain agents` lists them too. Each row ends with the agent's state as Claude Code reports it: `running`, `idle`, `done`, `failed` or `stopped`. The mod gets no state for a workflow's agents, so theirs read `running` while the agent's transcript was written in the last 30 seconds, `done` once it ends on the agent's answer, and nothing in between. Also rows for Claude Code processes the session started from a Bash call, each announced by its own copy of the mod in `~/.claude/fuel-gauge/children/` (a launcher that clears the environment names the parent in `BRAIN_DRAIN_PARENT`), and the linked sessions the Claude desktop app started from it. One whose transcript cannot be found reads `no transcript` after two minutes (on by default) |
| `/drain agents fold\|unfold` | In the band above the prompt the agents fold to their total line (the default). Press that line to show the rows and again to fold them; the circled arrow ➲ beside it opens them in a pane. The command does the same where a surface draws no button |
| `/drain agents` | The agents in a pane, ended ones too (up to twenty); as text where no pane can open. Two views, with a switch on the first line: **lanes**, who ran when on one clock, with a mark where each agent started and one where it ended; and **list**, two lines per agent with how full it is as a slim bar and a percentage of its window, the tool it is in or how long it ran, what it processed and wrote, and its requests. The pane opens on the view last used. While it is open the band shows no agents; `↩ back to the band` closes it and shows the rows in the band again. It asks the Claude desktop app for its small pane, which lists the running agents alone; the app decides whether to give it |
| `/drain agents lanes\|list` | Opens the pane on that view; where it opens small, expand it to see the view |
| `/drain help` | The full list |

Styles:

- `minimal` (default): the figures as numbers, as in the example at the top.
- `bars`: a small bar beside each figure.
- `gauge`: a fuel needle for the context left, from E to F.
- `compact`: the shortest form.
- `line`: one plain line without colour, set as Claude Code's status text instead of drawn under
  the prompt.
- `off`: draws nothing; the session file is still written.

## With the VS Code extension

The two work side by side. The extension's status line bridge writes `~/.claude/fuel-gauge/`,
and while it is connected the mod writes its own copy to `~/.claude/fuel-gauge-mod/` instead, so
neither overwrites the other. If the bridge is not your status line, the mod writes
`~/.claude/fuel-gauge/` itself. A `claude -p` run writes its file to
`~/.claude/fuel-gauge-mod/headless/` once its first 5-hour or weekly figure is in (a run that reports
neither writes none), and never to either folder
above, so the extension never draws one. From extension
v0.9.3, while the mod has written a session file in the last 36 hours, the extension does not ask
for Claude Code's status line, so you can keep your own.

## What it touches

- Reads: Claude Code's own figures and settings (to see whether the VS Code extension's bridge is
  connected), the end of the current session's transcript (for the exact cache TTL; with agent
  rows on, the default, also the subagent transcripts beside it and the `agent-<id>.meta.json` file
  beside each, which names the agent), `account_ttl.json`,
  `~/.claude/fuel-gauge-mod/labels.json` if you made one (above), and which account the session
  runs on: the `CLAUDE_CODE_ACCOUNT_UUID` and `CLAUDE_CODE_USER_EMAIL` variables a host such as
  the Desktop app sets, else the account named in the configuration folder's `.claude.json` (its
  identity only; the login itself is never read). It checks only whether one of the four
  credential variables above is set; their values are never read into a file or a note. It reads
  `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` to know where the session compacts, and asks Claude Code for the
  session's context breakdown (`$.session.usage({ breakdown: 'summary' })`) and its model's id at each
  session start (a /clear included) and otherwise at most once a minute.
  It reads `BRAIN_DRAIN_TOKEN_LAUNCH`, a mark that holds `1` and no secret. Set it when you start Claude
  Code on a long-lived token (`CLAUDE_CODE_OAUTH_TOKEN`) and name its account in the two host
  variables.
- With agent rows on, it also lists `~/.claude/fuel-gauge/children/` and reads each record there
  once, keeping those that name the current session; then the transcripts of the sessions they
  announce, and, for a record that gives a process id, Claude Code's own record of that process, `sessions/<pid>.json` under the
  configuration folder the record names, else under `~/.claude` (never the `.key` file beside it).
  A child that is waiting at its prompt (that record says `idle`) reads `idle`. To measure each
  such session against its own window, it reads the gauge file that session's own copy of the mod
  writes, `<session id>.json` in `~/.claude/fuel-gauge/`, `~/.claude/fuel-gauge-mod/` or
  `~/.claude/fuel-gauge-mod/headless/`, at most once a minute while the session runs, and once
  more after it has ended.
- In a session the Claude desktop app started (`CLAUDE_CODE_ENTRYPOINT=claude-desktop`), it reads
  Claude Code's record of its own process, `sessions/<pid>.json`, for the app's id of the session
  (`hostSessionId`). A session started from another one with the app's linked sessions then reads
  the app's own record of itself and of the session that started it, `<app id>.json` two folders
  down in `~/Library/Application Support/Claude/claude-code-sessions/` (listing the folders there
  to find it), and takes only `sessionId`
  (to check the record is the right one), `spawnedFrom` (which session started it) and, from the
  parent's record, `cliSessionId` (its transcript id) or, where the app has cleared that,
  `lastAssistantCliSessionId` (the transcript of its last answer). A side chat you forked is not counted as a
  started session. These are the app's own records, read as they were in desktop app 18.19841.1
  with Claude Code 2.1.334; if they change, linked sessions simply show no rows. Before any of them
  is opened, the session's own folders go through the legal rule below.
- In a session another session started, in a session the desktop app started, and for each new
  record a parent reads, it lists the
  names in each folder from the session's root and working folder upward (your home folder and
  the folders above it left out) to look for a `.legal` marker; a started session does the same
  from its `CLAUDE_CONFIG_DIR`, when one is set. It opens no file there. A folder on a drive under
  `/Volumes` (macOS) counts as marked and is not listed.
- Writes: one file per session and `account_ttl.json`, in the folder described above, plus its
  own saved data in Claude Code's plugin storage (among it, the context window each model's sessions
  were given, with no session named). Each session file names the account its 5-hour
  and weekly figures belong to (`account_uuid`, `account_email`), or `null` where that is not
  certain, as after a `/login` to another account on the same folder (`account_source: changed`)
  or in a session started on a credential of its own (`account_source: credential`), or one that
  inherited a token session's account variables without its token (`account_source: inherited`).
- A session that another session started (it inherited `CLAUDE_CODE_SESSION_ID`, a launcher set
  `BRAIN_DRAIN_PARENT`, or the desktop app started it as a linked session) also writes one record,
  `~/.claude/fuel-gauge/children/<session>.json`, once at its start (a linked session whose app
  records are not there yet looks again at its next few turns). The record holds both session ids,
  for a linked session the app's id of its parent too, its process id, its start time, its root
  and working folder, whether it is interactive, and its `CLAUDE_CONFIG_DIR` if one is set and
  the same rule clears it (otherwise that one field is left out). It is written whatever the agents setting, in
  `claude -p` runs too, and also while the bridge is connected. It is never written for a folder
  under a `.legal` marker, on a drive under `/Volumes` (macOS), or not cleared by your legal check.
- Removes: any `.json` file older than 36 hours from `~/.claude/fuel-gauge-mod/` except
  `account_ttl.json`, `config.json` and `labels.json` (in practice its own session files), those of
  `claude -p` runs older than 6 hours from its `headless/` folder, records in
  `~/.claude/fuel-gauge/children/` older than 36 hours (at every session start, whatever the agents
  setting), and leftover temp files.
- Runs `tail`, `mv` and `rm` on those files only, `mkdir` for its folders, and
  `sh -c 'echo $PPID'` once in a session another session or the desktop app started, to name its
  process for that session's agent row. It plays a bundled chime if you turn sound on.
- Runs a check program at `~/.claude/fuel-gauge/legal-check` only if you placed one there. It
  gives the program the folders as arguments. A session another session started runs it at its
  start, and once more with its `CLAUDE_CONFIG_DIR` when one is set; a session the desktop app
  started runs it before it opens any of the app's records. A parent runs it for each new
  record it reads. The folders count as cleared only when the program exits 0 and prints one
  `open` line for each. Nothing else is run.

To remove it: `claude plugin uninstall brain-drain@brain-drain`. Uninstalling leaves the session
files in `~/.claude/fuel-gauge-mod/` and the records in `~/.claude/fuel-gauge/children/`; delete
those folders if you want them gone.

## Contact

Questions go in [Discussions](https://github.com/makingaipractical/brain-drain-for-claude-code/discussions); bugs and ideas go in
[the issues](https://github.com/makingaipractical/brain-drain-for-claude-code/issues). What changed in each version is in [CHANGELOG.md](CHANGELOG.md).
If you would rather not use GitHub, or want to talk about something that does not belong on a
public tracker, email [info@makingaipractical.com](mailto:info@makingaipractical.com). A security
problem is best reported privately: [SECURITY.md](SECURITY.md) says how.

## Licence

MIT
