# Changelog

What changed in each version of Brain Drain for Claude Code, the mod. Update with
`claude plugin update brain-drain@brain-drain`, then `/reload-plugins`.

## 0.5.0 — 2026-12-16

There was no public 0.4.4; what it held is in this version.

- **Each agent row says how full the agent's own context window is, as a number.** The bar of
  ten blocks is gone: it measured each row against the largest row, so three agents holding
  134k, 140k and 145k drew 9, 10 and 10 of 10 and said nothing. A row now reads `34% of 400k`,
  measured the way the gauge measures its own session:
  - a session this one started, against its own window, read from the file its own copy of the mod
    writes, and once more after it has ended, so a short `claude -p` run gets its percentage too;
  - a subagent on this session's model, against this session's window, since Claude Code gives a mod
    no subagent's own window;
  - a subagent on another model, against the window a session on that model last had in the last
    14 days, under the same configuration folder and with its window settled the same way.

  Where none of these is known, the row keeps its size in tokens (`holds 134k`). From 60% the figure
  takes the warning colour, from 80% the danger colour; in these rows a done agent's figure stays faint.
- **Names get the room.** A name could take at most 18 characters, so `refactor the token cache
  and its eviction test` read `refactor the toke…`. With the bar gone, and the model shown only
  on a row whose agent runs a different model or effort from the session, a name now takes up to
  48 characters where the band is wide enough.
- **In the band, the agents fold to one line, and a press shows them.** In the band above the
  prompt (the Claude desktop app, the VS Code chat panel, or a terminal with `/drain place
  above`), the agent block starts folded to its total line, `▸ 2 running · 1 done · …`. A press on
  that line shows every row, marked `▾`; another press folds them again. The choice is kept from
  one session to the next. `/drain agents fold` and `/drain agents unfold` do the same. The rows
  under the prompt in a terminal (`/drain place below`, the default there) do not fold and stay as
  they were.
- **The agents open in a pane, with two views.** A circled arrow, `➲`, after the total line opens
  the agents in a pane, ended ones too (up to twenty); `/drain agents` opens the same pane. The
  surface places it (in a terminal, above the prompt). A switch on its first line changes between:
  - **lanes**, each agent's name, state and share of its window over a line on one clock, from
    the first agent's start to now (to the last one's end, once none runs), with a mark where the
    agent started and one where it ended;
  - **list**, two lines per agent: its name and state, then a slim bar and a percentage for how full
    it is, the tool it is in or how long it ran, what it processed and wrote, and how many requests
    it made. Where a compaction shrank an agent that has ended, the fullest it got is there too. A
    narrow pane drops the later figures for every agent alike.

  The pane opens on the view last used; `/drain agents lanes` and `/drain agents list` open it on
  one. While it is open, the band above the prompt shows no agents. The pane's `↩ back to the band`
  button closes it and shows the rows in the band again. For the desktop app's small pane there is a
  small form that lists the running agents alone; the app decides whether to give it. Where no pane
  can open (a `-p` run, say), `/drain agents` still gives the list as text.
- **A session you started that sat quiet and then closed now shows `done` for its minute.** Its row
  used to count that minute from its transcript's last write, which could be long past, so the row
  left the moment the session closed and `done` never showed. The minute now counts from when the
  mod saw the process end, and the run time it shows runs to that moment too.
- **A session the desktop app links to another one finds its parent more often.** The app keeps
  the parent's transcript id only while the parent's process runs. A linked session started
  while its parent was between processes found no id, stopped looking after four tries and
  showed in no agent block. It now takes the transcript id of the parent's last answer, which
  the app keeps.
- **An agent whose transcript is between 4 and 16 MiB now gets its figures.** The mod's first
  read took such a file whole, which Claude Code refuses for anything over 4 MiB, so the read
  failed on every refresh and the row stayed without a figure. A file over 4 MiB is now read in
  pieces of 4 MiB, as a file over 16 MiB already was.
- **The first look at an agent transcript is quicker.** Since Claude Code 2.1.339 runs a mod's
  code without a JIT compiler, nearly all of a first read went to counting the bytes read: about
  65 ms for 4 MiB on Claude Code 2.1.341. A file read whole now takes its size from the file and
  counts only its unfinished last line, about 1 ms. A file read in pieces is still counted.
- **In a narrow band, two names that start alike no longer read alike.** Cut to fit, the names
  `verify:Crash_Concurrency` and `verify:Crash_Ordering` both read `verify:Cras…`. Where that
  would happen, each now drops the start it shares with the other: `…Concurrency`, `…Ordering`.
- **A `/drain` setting no longer undoes one made in another session.** Each change stored the
  session's whole copy of the settings, so one changed since in another session went back. Now a
  change is put on top of what the store holds by then.
- Docs: tested with Claude Code 2.1.348.

## 0.4.3 — 2026-12-09

- **The agent rows show what is working now, and finished agents make room.** In the Claude desktop
  app and the VS Code chat panel a running subagent used to be named only inside brackets on the
  total line, because in a terminal Claude Code's own agent panel lists it right under the prompt.
  The desktop app shows a running workflow as a background task in its session rail, away from the
  band; there and in the VS Code chat panel every running subagent now has its own row, at the top
  (up to five rows; more go to `+N more`). On every surface a row whose agent is not running leaves
  after a while, counted from its transcript's last write: a finished one after a minute; a failed,
  stopped or idle one, and one whose state the mod cannot tell (a workflow agent between writes),
  after five. It comes back if the agent works again. Until now up to three finished rows stayed for
  the rest of the session, and failed, stopped, idle and workflow rows never left. The total line
  still counts every agent, so a session whose agents all ended earlier shows that one line, and
  `/drain agents` lists the ended ones too (up to twenty).
- **A workflow's agents say `done` when they finish.** The mod gets no state from Claude Code for a
  workflow's agents, so their rows read `running?` while their transcript was being written and then
  nothing, and never left. The mod now reads the end from the transcript
  itself: an agent whose last record is its accepted structured answer, or a reply that ended its
  turn with no tool call, reads `done` and leaves a minute later. A later write sets it back. Of the
  563 workflow transcripts it was tried on, 558 end that way; the other five broke off (an API
  error, the session limit, an interruption, a reply cut off with no end) and keep no word.
- **`running?` is gone.** A row read `running?` when the mod had no state from Claude Code and
  guessed from the transcript's last write, and only the reply to `/drain agents on` said so. That
  guess now reads `running`, green like every running row, and the README says what each word at
  the end of a row means.
- **Rows of one agent type are told apart in a narrow band too.** Two rows of one type already
  showed each agent's description after the type when there was room. Where there is not, as in the
  desktop app's band, the description now takes the type's place: five rows of one workflow read
  `review:Crash_Conc…`, `review:Privacy_Da…` instead of `opus-executor` five times.

## 0.4.2 — 2026-12-06

- **A context level can be a token count.** A percentage level counts against the window the
  session is measured against, so under a 400K compaction window a 50% "close now" came at 200K on a
  1M model, while another session waited for 500K. `/drain notify context 300k 340k` sets levels in
  tokens instead, the same in every session. Each fires at its level, or 20K under the point where
  the session really compacts when that comes first; while that point is not known it stands as
  written. Percentages and token levels are one list: `/drain notify
  context`, the setup answer and `BRAIN_DRAIN_NOTIFY`'s `"context"` (which now takes strings such as
  `"300k"`) each replace both kinds. Words go by `context:300k`; two wait by default, the wind-down
  words at 300k and the close-now words at 340k, and any other token level brings the facts alone
  until given words.

- **The default context levels are now 300K and 340K tokens, in place of 20, 30, 35 and 50%.** At
  300K the note says to wind down, at 340K to close. The setup question offers them, and a session
  with no levels of its own uses them. Levels you set yourself, percentages included, stay as you
  set them, and `/drain notify context off` stays off. In a session that compacts at 320K or less
  both levels fire together, 20K before the compaction, with the close words: a session on a 200K
  model gets that one note, where 0.4.1 gave four (at 20, 30, 35 and 50%). One that compacts between
  320K and 360K gets the close words 20K before the compaction. Where Claude Code gives no
  compaction point (auto-compaction off), the levels stand as written, so on a window under 300K the
  defaults never fire.

- **The mod sets itself up once, even when Claude Code starts it twice.** Since Claude Code 2.1.334
  a plugin that finishes loading after its session started can hear that start twice. Setting up
  again on the second would start a second one-second clock, register `/drain` again and start the
  session's reading afresh, leaving the gauge blank until the next reply. Brain Drain now sets up
  once per load.

- **The levels skill no longer tells Claude to do less when the week runs fast.** It used to say
  "with the week above its pace line, prefer the smaller way to the same result", and sessions read
  that as permission to cut their work. The week and its pace line are now given as facts: Claude
  follows the project's own rule on them, and with none plans the work the task needs.

- **A session started with `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` is measured against the point where
  it really compacts.** Claude Code's breakdown reports its threshold without the override, so a
  1M session set to compact at 50% read `967,000` while it compacted at 490,000. Brain Drain now
  reads the variable itself and works out the point as Claude Code 2.1.334 does: the share of the
  window less the reply's reserve (at most 20,000 tokens), never past the usual threshold. The
  band shows and colours by that share: `🧠 61% of 490k · 30% of 1M`. The session file keeps every
  field it had and adds `compaction_point`, `compaction_point_used_percentage` and, when the
  variable is set, `autocompact_pct_override`. Sessions without the override measure as before. The
  note to Claude keeps counting against the compaction window.

- **When a session compacts before its model's window is full, the gauge measures against the
  compaction window.** Claude Code can compact a session against a window smaller than its model's
  (on 2 December 2026, 400K for a 1M model in a desktop app session, set by an experiment). Brain Drain now
  reads it from Claude Code (`$.session.usage({ breakdown: 'summary' })`, at each session start and
  otherwise once a minute at most) and, when it is smaller, shows the share of it first and colours by it:
  `🧠 48% of 400k · 19% of 1M`. So yellow and red come before a compaction, not after it. When the
  two windows are the same, nothing changes. The session file keeps `used_percentage` as tokens
  over the model's window and adds `compaction_window_size`, `compaction_threshold`,
  `compaction_window_source` and `compaction_used_percentage`. The note to Claude counts its context
  levels against the same window and says so: `context 48% of the 400k compaction window (191k;
  19% of the model's 1M)`.

- **The context figure names the window it is a share of: `🧠 19% of 1M`.** The Claude desktop
  app's Context panel measures the same tokens against a smaller compaction window (it read
  `48% used, 191.3K / 400K` beside Brain Drain's bare `19%`), so the bare figure looked wrong.
  The default style, `bars`, `gauge` (`81% left of 1M`) and `line` carry the label; when the
  terminal is narrow it goes after the model and the 5-hour reset time. `compact` stays bare. The
  figure itself and the session file are unchanged.

- **Linked sessions in the Claude desktop app show under the session that started them.** The
  app's `start_session` starts a session of its own. Such sessions wrote no record naming their
  parent (seen on 2 December 2026, six of them), so the parent showed no row for them. A session the app started now
  finds its parent in the app's own records and announces itself like any started session, naming
  the parent by its transcript id and by the app's id, which survives the parent's `/clear` and
  restarts. A side chat you forked is not counted. This was checked against the app's own records; a drawn
  row has not yet been seen live, and if the records differ, no row shows. A started session
  waiting at its prompt now reads `idle` instead of `running`.

- **A session given its own credential no longer takes another account's name.** A session
  started with a token or key in its environment (`CLAUDE_CODE_OAUTH_TOKEN`,
  `CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR`, `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`) was named
  after the account in its configuration folder's `.claude.json`, which is the folder's own
  login and can be another account than the one the credential belongs to. With such a credential
  and neither `CLAUDE_CODE_ACCOUNT_UUID` nor `CLAUDE_CODE_USER_EMAIL` set, the note now reads
  `account not certain` and the session file names no account, with `account_source: credential`
  saying why. A host that sets either variable
  still names the account. Only whether a credential is set is checked; its value is never written into a file or a note.
- **A session started from a token session's shell no longer takes its parent's account name.**
  Claude Code keeps the token from the shells it starts, but the account variables pass on, so a
  `claude` started there runs on its folder's own login while the variables name the parent's
  account. When the launch was marked as one on a token (`BRAIN_DRAIN_TOKEN_LAUNCH=1`, a new mark)
  and no credential is in the environment, the note reads `account not certain` and the session
  file names no account, with `account_source: inherited`.

- **The 5-hour figure in the note to Claude says how old it is.** The figure is the one Claude
  Code's last response to this session carried. While the session waits, for example on a
  ten-minute command, other sessions on the same account go on using the window, and the line
  said only when it was read, so an old figure passed for the account's standing now.
  When that response is more than two minutes older than the read, the line now names its time,
  `5-hour window 85% used (as of 06:52)`; when the time is not known, it says
  `(this session's own last reading, time not known)`. The `levels` skill explains both, and no
  longer says the session file's `timestamp` is the age of its figures.

## 0.4.1 — 2026-11-23

- **A started session under another configuration folder no longer reads done while it runs.**
  The parent looked for a started session's own record only under `~/.claude`. A started session
  now names its configuration folder (`CLAUDE_CONFIG_DIR`, when set) in its record in
  `~/.claude/fuel-gauge/children/`, and the parent looks in that folder first. A configuration
  folder whose path lies under `/Volumes` (macOS), under a folder holding a `.legal` marker, or
  not cleared by your legal check is left out of the record, so the parent never opens it.
- **A folder under `/Volumes` is recognised in more spellings.** The check that keeps Brain Drain
  away from mounted drives now also catches the path written in other letter case, with doubled
  slashes, with `.` parts, or by macOS's long name `/System/Volumes/Data/Volumes`, and a path that
  passes through `/Volumes` on its way (`/Volumes/D/../../work`) counts as well. It reads the path's
  letters only and does not follow a link to see where it leads.
- **A Claude Code that cannot say where a session draws no longer stops the agent rows.** Where
  the call that lists a session's surfaces fails, the mod asks the older call for one surface, and
  failing that takes an interactive session to draw in its terminal and a `claude -p` run to draw
  nowhere. A terminal session keeps its agent rows and its file; a `-p` run still writes nothing
  to the folders the gauges read.

## 0.4.0 — 2026-11-21

- **A `claude -p` run writes its session file too, in a folder of its own.** Before, a
  non-interactive run wrote none, so nothing outside the run could read its figures. Its file now
  goes to `~/.claude/fuel-gauge-mod/headless/` once its first figures are in, with the same fields
  as any other session file, and is removed after 6 hours. Neither the VS Code extension nor anything else that lists the session folders
  looks inside it, so a `claude -p` run still never shows in a gauge.
- **Your `labels.json` is no longer removed after 36 hours.** The file that gives an account a short
  name, `~/.claude/fuel-gauge-mod/labels.json`, is one you write yourself (or a tool of yours
  does). The clean-up of old session files counted it as one of them, and since it rarely changes,
  it would have been deleted.
- **Agent rows are on by default.** The rows under the gauge for subagents and for the Claude Code
  sessions this session started were a prototype, off unless asked for. They now show unless you
  turn them off with `/drain agents off`, which is remembered. Before this version every saved
  setting stored "off" for the rows too, so only an explicit `/drain agents off` keeps them off now.
  If you turned the rows off before 0.4.0, run `/drain agents off` once more.
- **A started session that cannot be read says so.** When a session this one started has announced
  itself but its transcript is not where Brain Drain looks (for example under another account
  folder), its row reads `no transcript` after two minutes, for an hour, instead of no row at all.
- **A session started from a clean environment can still show under the session that launched
  it.** A `claude` started with `env -i`, or by a launcher that leaves out Claude Code's own
  variables, no longer knows which session started it, so it showed no agent row. Such a launcher
  can now set `BRAIN_DRAIN_PARENT` to the launching session's id (`$CLAUDE_CODE_SESSION_ID`), and
  the row appears as it does for any `claude` started from a Bash call.
- **The note's wording is shared with other tools, and an account can have a short name.** The
  figures now read `5-hour window 86% used` and `week 37% used`. Each reset gives its clock time
  and how long until it, with the weekday and date only when it is not today:
  `resets 22:00 (in 1 h 46 min)`, `resets Sun 22 Nov 08:00 (in 5 d 11 h; pace line 27%)`. A 5-hour
  reset just after midnight is not today, so it gets its date. An optional local file,
  `~/.claude/fuel-gauge-mod/labels.json`, maps an account's id to a short name such as `work@`,
  which the note then uses instead of the email. Brain Drain only reads it, at most once a minute.
  Without it the note shows the email, and a name never replaces `account not certain`.
- **The note to Claude names its account and reads its own time, and comes without a threshold
  too.** Every session, `claude -p` runs included, should know which account it is on, how much of
  it is left and when each window resets. The line of facts now reads
  `Brain Drain, you@example.com, read 20:14: context 11% (110k of 1M) · 5-hour window 75% used, resets 22:00 (in 1 h 46 min) · week 36% used, resets Sun 22 Nov 08:00 (in 5 d 11 h; pace line 27%)`.
  The account is the login's email, or `account` and the start of its id, or `account not
  certain` (no record found, or the login changed during the session). A window whose reset has
  passed shows no figure until the new one is reported. Besides the thresholds, the facts alone
  now go at a session's first prompt or tool call, after a compaction even below every level, when
  the 5-hour window has started again, when the account changes, and 30 minutes after the last
  note. The interval is the new `refresh` setting: `/drain notify refresh <minutes>|off`, or
  `"refresh"` in `BRAIN_DRAIN_NOTIFY`; 0 turns the timed note off. A note on a prompt that never
  went through does not count as told.
- **Each session file names its account.** The 5-hour and weekly figures belong to the account
  the session runs on, and the file did not say which, so anything reading several sessions'
  files had to guess. The file now carries `account_uuid`, `account_email` and `account_source`:
  from the variables a host such as the Desktop app hands the session (`session`), else from the
  configuration folder's `.claude.json` (`folder`). The account fields are `null` when the account
  is not certain: with no record, and after a `/login` to another account on the same folder since
  the session started, when `account_source` reads `changed` for the rest of that process.
- **The gauge in the Claude Desktop app and in VS Code's chat panel.** The Code tab of the Desktop
  app and Anthropic's VS Code chat panel show a mod's band above the prompt box but never the line
  under it, where the gauge draws by default, so nothing showed. In both the gauge now draws in the
  band, whatever `/drain place` says; the `line` style uses the status line, and `/drain off` hides
  it. Both start their sessions as non-interactive; a session in either now writes its session
  file from its first request, and a `claude -p` run started from inside one writes only to the
  headless folder (see the first entry).
- **The context notice notices a compaction where an organization manages Claude Code.** After a
  compaction the earlier notes are only in the summary, so the first figure after it is told
  again. The mod learned of the compaction from Claude Code's compaction event, which a machine
  with managed settings (or a Team or Enterprise login) withholds from the mods a user installs.
  The notice now also counts a large fall in the context figure as a compaction: at least 40% and
  20,000 tokens since the figure it last read. A rewind that large counts too.
- **The cache countdown keeps a colour of its own.** `◷` used to take the context's colour while
  time was comfortable, so a cache with 57 minutes left turned yellow once the context passed its
  warning. It is now green until its own steps: for the one-hour cache yellow from 25 minutes left
  and red from 5; for the five-minute cache yellow under a minute and red under 15 seconds, as
  before. `expired` stays red.
- **The context note says who speaks.** Since Claude Code 2.1.318 a note attached when you send a
  prompt reaches Claude inside your own turn, where it used to arrive as a system message. The line
  of facts now ends `An automatic note from the Brain Drain mod, not typed by the user.`, and each
  level's words open `Set ahead of time for this level:`, so Claude does not read them as
  something you just typed. That line names no author, since a launcher that starts sessions for
  you can set the words too. The line of facts starts `Brain Drain,`, then the account and the
  time the figures were read.
- **Subagent rows say when an agent has finished.** Each row ends with
  `running`, `idle`, `done`, `failed` or `stopped`, as Claude Code reports the agent. Up to now a
  finished agent's row carried no word, so it looked the same as one whose state was unknown.
  Where Claude Code's agent list does not name the agent, the agent's own record beside its
  transcript can still say it finished. A workflow's agents appear in neither, so their rows keep
  the `running?` guess from the transcript's last write. Finished rows sort below the live ones.
- **Running rows turn green, finished rows grey, and the total line counts states.** A `running`
  row's bar and word take your theme's success green, the colour the gauge uses for a context that
  is fine, with the word in bold, so the agent still working is the line that catches the eye. A
  `done` row's bar, size and word are grey. The total line
  opens with the count in each state, `1 running · 2 done · 7.5M tokens processed`, the running
  count in green, and adds the number of all agents when some have no word yet.
- **Finished subagent rows give way.** A `done` row draws only while fewer than three rows stand
  above it, so once other agents fill the block the finished ones retire. A retired agent leaves no
  row and is not part of `+N more`; the total line's `done` count and its token sums still include
  it. Failed and stopped rows stay.
- **A running agent is counted from its start.** The total line counted an agent only once its
  first request had ended, so one that writes a single long reply was missing from `1 running`
  until it was already done. An agent Claude Code lists as running is now counted from its start,
  by name alone until it has a size: `1 running (story-writer)`.
- **Subagent rows sit beside Claude Code's own agent panel instead of repeating it.** The panel
  under the prompt lists each background subagent while it runs, and cannot be hidden. The mod now
  draws a row only for what the panel never shows: finished agents and each agent of a workflow.
  A subagent Claude waits for is listed by the panel while it runs, like a background one. A failed or stopped agent gets its row once the panel lets it go,
  30 seconds after. A running agent the panel lists is named on the total line with its size
  instead: `1 running (opus-executor holds 226k) · 6 done · 29.7M tokens processed`.
- **Claude Code processes that your session started get rows too.** A `claude` or `claude -p` that a
  session starts from a Bash call now shows under the agent rows of that session, with its name
  (`--name`), size, output, model and effort, `running` or `done`, and how long it ran. The row
  appears as soon as it starts; until its first answer is complete its figures read `–`, since
  Claude Code records the sizes only then. The started session's own copy of the mod announces
  it: it writes one small file in
  `~/.claude/fuel-gauge/children/` naming the session that started it, and nothing else. A
  session without the mod (`--bare`) does not show. Nothing is announced or shown for a folder on
  a drive under `/Volumes` (macOS) or under a folder holding a `.legal` marker. If you keep rules of your own
  about which folders must stay private, place a program at `~/.claude/fuel-gauge/legal-check`:
  it is given the folders and must print one line for each, starting `open` for a folder that may
  be shown. A folder it does not clear, or any answer it cannot give, keeps the run unannounced
  and unshown.
- **The figures say what they are.** A row reads `holds 226k  wrote 76k`: what the agent's latest
  request carried (`held` once it stopped), and all it has written. The total line says `tokens
  processed, each re-read counted` and `written`. A failed agent's word is in your theme's warning
  colour; a stopped row is drawn at full ink like the rest, its word saying so.
- **The bar compares, or is not drawn.** It is scaled to the largest row, so a lone agent's bar was
  always full. A single row now has no bar; with two or more the total line says `bars against the
  largest`.
- **Two agents of one type can be told apart.** Rows whose label another row shares add the few
  words the agent was started with, as Claude Code's panel does: `general-purpose bg counter`,
  `general-purpose fg rivers`. A row with a label of its own keeps it short. In a narrow terminal
  these words go first.
- **`5h –` when your plan reports no 5-hour limit.** When Claude Code sends a weekly figure but
  none for the 5-hour window, every style now shows `5h –` before the weekly figure, uncoloured,
  instead of leaving the 5-hour figure out. A missing figure looked like a broken line. With
  neither figure (an API key, or before the first response) both stay hidden. The session file is
  unchanged: it still writes `-1` for a figure Claude Code did not send. The VS Code extension
  shows the same `5h –` from its version 0.10.1.
- **Sessions in Anthropic's VS Code chat panel write their session file.** The panel starts its
  sessions as not interactive, so the mod wrote nothing for them, and the VS Code extension's gauge
  stayed dark there. A session the panel draws on now writes from its first request, as a terminal
  session does. A `claude -p` run, also one started from inside a panel session, writes only to the
  headless folder (see the first entry).

## 0.3.0 — 2026-11-02

- **Brain Drain asks whether Claude should be told how full its context is.** The first time it
  starts in an interactive session, it asks, offering on at 20, 30, 35 and 50% as the default; you
  can also pick Off or type other levels. When the context passes a level, Brain Drain adds a short
  note to what Claude reads: a line of facts, then what to do. At 20% it is for information; at 30%
  it says to finish the piece in hand, commit it and start nothing new; at 35% it suggests
  finishing the piece in hand and closing, unless going on clearly makes sense; at 50% it says to
  close now: finish the piece, commit it, write a summary. Until now this notice was off unless you
  turned it on, spoke at 70% and 90% only, and stated facts alone. Each level is told once, and
  again after a compaction. `/drain notify off` stops it; `/drain notify context 30 50`
  sets other levels; `/drain notify text context 35 "..."` replaces a level's words. If you had
  changed any notice setting, you are not asked and your settings stay as they were; if you only
  turned it on and off again, that cannot be told apart from never touching it, so you are asked.
  A question left unanswered leaves the default on. Sessions that are not interactive cannot ask:
  `claude -p` runs, and, when we last tested it, Claude Code's VS Code chat panel. They get the note
  with your saved settings, or the default. The 5-hour and weekly thresholds are now off unless
  you set them (`/drain notify 5h 80 95`, `/drain notify week on`); their figures still appear in
  the line.
- **Subagent rows show each agent's context.** With `/drain agents on`, a row's number and bar were
  every request of that agent added up, cache re-reads included, so an agent holding 156k of
  context read 3.5M. A row now shows the agent's context as of its latest request. That is close
  to the figure Claude Code reports when the agent finishes, not equal to it: Claude Code's count
  ran 0.5 to 0.9% higher in our test (157k where the row showed 156k). The added-up figure stays on
  the total line, now called "tokens processed".
- **A skill for Claude: `/brain-drain:levels`.** It tells a session how to read its own context
  and the account's 5-hour and weekly usage from Brain Drain: the note when it arrives, otherwise
  the session file Brain Drain writes. Claude loads it by itself before a large piece of work, or
  when asked how full its context is.

## 0.2.1 — 2026-10-21

- **The exact cache TTL on a Team account.** Claude Code 2.1.304 on a Team plan runs a built-in
  security plugin ahead of every mod, and it skips the mod's start-of-session and
  end-of-turn hooks, which were the only place the mod learned where the session's transcript is. The
  mod now finds the transcript itself and reads it when the turn ends, so the TTL is read from the
  transcript again instead of carried over from the last session.
- **No more "its classic.Stop hook was skipped" line.** On a Team login Claude Code
  printed that line at session start, once for each of the two hooks the security plugin skipped. The
  mod no longer has those hooks: it follows `/clear` and `/resume` on its own, and the subagent rows
  find the transcript before the first turn ends. It also looks for the transcript under
  `CLAUDE_CONFIG_DIR` when you set one.

## 0.2.0 — 2026-10-15

- **When the 5-hour window resets.** The default style shows it beside the 5-hour figure, in your
  local time: `5h 55% ↻18:20`. On a narrow terminal the model name is dropped first, then the reset time.
- **The context figure keeps up during a turn.** It is updated from each request Claude Code makes,
  not only when the turn ends.
- **With the VS Code extension:** the mod checks before every write, not only at the start and end of
  a turn, whether the extension's bridge holds the status line.
- **After `/clear`, the line carries on.** Before, it lost your chosen style and other settings, its
  cache clock fell back to 5 minutes and could say "expired" when it was not, and the session file for
  the VS Code extension stopped. Now the new session starts with your settings, the right cache time
  and its own session file. After `/resume` the line switches to the resumed session at once, not at
  your next message.

## 0.1.0 — 2026-10-11

First public version: context, cache countdown, 5-hour and weekly limits, and model and effort,
under Claude Code's prompt; a warning when you start typing into a cold cache; a notice before the
cache expires; the `/drain` cache-miss report; the optional self-notice (`/drain notify`); and the
session file the Brain Drain VS Code extension reads.
