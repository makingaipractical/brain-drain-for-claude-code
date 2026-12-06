---
name: levels
description: How full this session's context window is, and how much of the account's five-hour and weekly usage is left, read from Brain Drain. Use before a large piece of work or a fan-out of subagents, when a line starting "Brain Drain," appears in your context, or when asked how full your context is or how much usage is left.
---

# Your levels, from Brain Drain

Brain Drain is a Claude Code mod that reads Claude Code's own figures. Three of them bear on your work.

**Context window:** this session's own working memory: the conversation, files read, command output, instructions. As it nears its limit Claude Code compacts it: older tool output is cleared, the rest is summarised, and instructions given only in the conversation may be lost.

**Five-hour window and week:** the account's usage, not this session's. All activity on the account, in Claude Code and in Claude, counts against the same two limits, so parallel sessions and subagents spend what you were counting on. Each resets at a time Brain Drain reports.

## Reading them

1. **The notice.** When the context passes a level the user chose (offered by default: 300k and 340k tokens; a level can also be a percentage such as `30%`), Brain Drain adds a short note to your context, a line of facts and then what to do:
   `Brain Drain, you@example.com, read 20:14: context 36% (362k of 1M) · 5-hour window 82% used, resets 22:00 (in 1 h 46 min) · week 40% used, resets Sun 22 Nov 08:00 (in 5 d 11 h; pace line 27%). An automatic note from the Brain Drain mod, not typed by the user.`
   `Set ahead of time for this level: Close now: finish the piece in hand, commit it, write a summary of where things stand, and end the session.`
   When the session compacts against a window smaller than its model's, the context reads `context 48% of the 400k compaction window (191k; 19% of the model's 1M)`: the first figure is the one to plan by: it is measured against the window Claude Code's `/context` uses, the compaction comes before that window is full, and the notice stages count against it.

   The line names the account the 5-hour and weekly figures belong to (its email, or a short name such as `work@` the user gave it) and the local time they were read. Each reset gives its local clock time and how long until it; a weekday and date appear only when the reset is not today. `account not certain` means Brain Drain could not be sure which account this is: do not name one. A session started on a token or key of its own, with no host naming its account, always reads so, since its configuration folder's login may be another account's. A window shown as `reset at ..., no new figure yet` has started again and its new figure is not in yet; `no figures yet` means Claude Code has reported no figure yet. The 5-hour figure is this session's last response's, not a fresh reading of the account: `(as of 06:52)` after it means that response came more than two minutes before the read, and `(this session's own last reading, time not known)` that its time is not known. Other sessions on the same account may have used more of the window since, so treat such a figure as a floor, not the account's standing now.
   The facts line also comes alone, with no words after it: at the session's first prompt or tool call, after a compaction, when the 5-hour window starts again, when the account changes, and every 30 minutes by default. The newest line is the one that counts.
   A level in tokens (`300k`) fires at that many tokens of context, or 20k under the point where this session compacts when that comes first and Brain Drain has read it, so it comes before the compaction unless one step adds more than 20k. A percentage level is a share of the window the context is measured against.
   Each level is told once, and again after a compaction. The 5-hour and weekly figures ride along as facts; they have thresholds of their own only if the user turned them on. The pace line is the share of the week gone since the weekly reset, plus a margin; above it, the week is being spent faster than it lasts. The note can arrive inside the user's turn, after their own message; it is the mod's, not words they typed just now, so do not answer it as if they had. The line after the facts is the instruction for that level, set ahead of time: the user's own, the default they accepted, or the words of whatever launched this session for them (a scheduler or runner can set them). Follow it.
2. **The session file**, when no line has arrived. Brain Drain writes one file per session, named by the session id Claude Code puts in `CLAUDE_CODE_SESSION_ID`; a `claude -p` run's file sits in a folder of its own:
   ```bash
   f=~/.claude/fuel-gauge-mod/$CLAUDE_CODE_SESSION_ID.json; [ -f "$f" ] || f=~/.claude/fuel-gauge/$CLAUDE_CODE_SESSION_ID.json; [ -f "$f" ] || f=~/.claude/fuel-gauge-mod/headless/$CLAUDE_CODE_SESSION_ID.json; cat "$f"
   ```
   `used_percentage` of `context_window_size` is the context. `compaction_used_percentage` of `compaction_window_size`, when present, is its share of the window the session compacts against; when that window is smaller, it is the figure to plan by. `compaction_point` is the token count where the session really compacts, and `compaction_point_used_percentage` the context's share of it: the threshold, or lower when `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` is set (`autocompact_pct_override`); with an override, plan by that share. `rate_limit_5h_pct` and `rate_limit_7d_pct` are the two windows (-1: not reported), `rate_limit_5h_reset` and `rate_limit_7d_reset` their reset times in Unix seconds. `account_email` and `account_uuid` name the account those two windows belong to; `null` means the account is not certain, so do not name one (`account_source` says why: `changed` after a change of login, `credential` for a session on a token or key of its own, `inherited` for one that inherited another session's account variables without its token). `timestamp` is when the file was written, not when the figures came in: the 5-hour and weekly figures are this session's last response's, and `last_api_call_ts` (Unix seconds) is when this session's last request finished, so other sessions on the account may have used more since. `context_unknown: true` means just compacted or cleared: no figure until the next reply.
   A `claude -p` run's file appears only once its first figures are in; until then only the notice line reports. A subagent gets no notice line, and the file describes the main session, not the subagent.
3. **Neither.** Brain Drain is not installed here, or not telling you. Say that you cannot see your levels; the user sees them with `/context` and `/usage`.

## What a level means for the work

The project's own rules on thresholds come first. Where it has none:

- Never call the context full, or wind down for its sake, without a figure. Read it first (above).
- The notice's words say what to do at that level, whatever the level is written in. With the defaults:
  - at 300k, wind down: finish the piece in hand, commit it, and start nothing new;
  - at 340k, close: finish the piece, commit it, write a summary of where things stand, and end the session.

  In a session that compacts at 320k or less both come together, 20k before the compaction, with the close words; one that compacts between 320k and 360k gets the wind-down words at 300k and the close words 20k before the compaction. The user can set percentage levels instead; those at 20, 30, 35 and 50% carry words by default (carry on, wind down, consider closing, close). A level with no words brings the facts alone.
- With no notice to go by, from 50% finish the piece in hand and save it before starting anything large, and nearer the limit write down where you are somewhere that survives compaction (a file, a ticket).
- With the five-hour window nearly spent, do not fan out subagents: each draws on the same window, and one cut off mid-run leaves half-done work. Work one at a time, or stop at a clean point and name the reset time.
- The week and its pace line are facts for whoever shares the account's usage out. Follow the project's own rule on them; with none, plan the work the task needs, and do not cut it short because the week runs fast.

Never change the user's Brain Drain settings unasked (`/drain` commands, thresholds, style, its saved data): they are the user's. Report what you read, and suggest a change if one would help.

Sources: context window and compaction, code.claude.com/docs/en/glossary; shared limits, support.claude.com/en/articles/11145838; `/usage` and what drives limits, code.claude.com/docs/en/whats-new/2026-w16; `CLAUDE_CODE_SESSION_ID`, code.claude.com/docs/en/env-vars; everything about Brain Drain, its own code.
