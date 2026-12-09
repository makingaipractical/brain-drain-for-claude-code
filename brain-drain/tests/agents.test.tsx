import type { AgentInfo, AgentStatus } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'
import * as agentBars from '../hooks/agents.ts'
import { cellWidth, plain } from '../hooks/core.ts'
import type { DrainAgent } from '../types'
import { settle, start, transcript, world } from './world.ts'

// One assistant record as Claude Code writes it: one per content block, each with the response's usage.
function rec(msg: string, block: number, cacheWrite: number, cacheRead: number, out: number, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'assistant', isSidechain: true, requestId: `req_${msg}`, apiBlockIndex: block, effort: 'high',
    message: { id: `msg_${msg}`, model: 'claude-opus-5-5', role: 'assistant',
      usage: { input_tokens: 2, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead, output_tokens: out } },
    ...extra,
  })
}
const USER = JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } })
const lines = (...l: string[]) => l.map(x => `${x}\n`).join('')
// One entry of `$.agent.list()`, whole: the fields the mod reads, the rest at plain defaults.
const listed = (id: string, description: string, type: string, status: AgentStatus): AgentInfo => ({
  id, description, type, status, kind: 'local_agent',
  taskStatus: status === 'completed' ? 'completed' : 'running',
  label: description, startTime: 0, cwd: '/work', tokenCount: 0, tokenSamples: [], hasRow: false,
})

describe('counting', () => {
  test('a response written as several blocks counts once, and its last block\'s output wins', () => {
    const acc = agentBars.newAcc()
    agentBars.feed(acc, lines(
      USER,
      rec('A', 0, 1000, 5000, 7), rec('A', 1, 1000, 5000, 7), rec('A', 2, 1000, 5000, 385),
      rec('B', 0, 0, 6000, 10),
      JSON.stringify({ type: 'assistant', message: { id: 'msg_S', model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 } } }),
    ))
    expect(acc.requests).toBe(2)
    expect(acc.output).toBe(395)
    expect(acc.tokens).toBe(2 + 1000 + 5000 + 385 + (2 + 6000 + 10))
    expect(acc.context).toBe(2 + 6000 + 10)
    expect(acc.model).toBe('claude-opus-5-5')
    expect(acc.effort).toBe('high')
  })

  test('a half-written last line waits for the next read, and a response split across reads still counts once', () => {
    const acc = agentBars.newAcc()
    const done = lines(rec('A', 0, 1000, 5000, 7))
    const rest = lines(rec('A', 1, 1000, 5000, 300), rec('B', 0, 0, 8000, 20))
    const file = done + rest
    const cut = done.length + 25
    agentBars.feed(acc, file.slice(0, cut))
    expect(acc.offset).toBe(done.length)
    expect(acc.requests).toBe(1)
    expect(acc.output).toBe(7)
    expect(acc.context).toBe(2 + 1000 + 5000 + 7)
    agentBars.feed(acc, file.slice(acc.offset))
    expect(acc.offset).toBe(file.length)
    expect(acc.requests).toBe(2)
    expect(acc.output).toBe(320)
    expect(acc.tokens).toBe(2 + 1000 + 5000 + 300 + (2 + 8000 + 20))
    expect(acc.context).toBe(2 + 8000 + 20)
  })

  test('the offset counts UTF-8 bytes, not characters', () => {
    expect(agentBars.utf8Bytes('aé€😀')).toBe(1 + 2 + 3 + 4)
    const acc = agentBars.newAcc()
    const text = lines(rec('A', 0, 10, 10, 1, { note: 'Größe 😀' }))
    agentBars.feed(acc, text)
    expect(acc.offset).toBe(text.length + 1 + 1 + 2) // ö and ß: one unit, two bytes; the emoji: two units, four bytes
    expect(acc.requests).toBe(1)
  })

  test('a read that lands mid-line skips to the next whole line', () => {
    const acc = { ...agentBars.newAcc(), offset: 40 }
    agentBars.feed(acc, `0, "output_tokens": 99}}}\n${rec('B', 0, 0, 100, 5)}\n`)
    expect(acc.requests).toBe(1)
    expect(acc.output).toBe(5)
  })

  // A workflow's agents: no agent list names them and their sidecar never says finished (MC-9459, 8 December).
  test('a transcript that ends on a StructuredOutput call and its accepted result has ended; a refused one goes on', () => {
    const call = (msg: string, id: string) => rec(msg, 1, 0, 100, 5, { message: { id: `msg_${msg}`, model: 'claude-opus-5-5', stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id, name: 'StructuredOutput', input: {} }],
      usage: { input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 100, output_tokens: 5 } } })
    const result = (id: string, error?: boolean) => JSON.stringify({ type: 'user', message: { role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content: error ? 'Output does not match required schema' : 'Structured output provided successfully', ...(error ? { is_error: true } : {}) }] } })
    const attachment = JSON.stringify({ type: 'attachment', attachment: { type: 'hook_success' } })
    const acc = agentBars.newAcc()
    agentBars.feed(acc, lines(USER, rec('A', 0, 0, 100, 5), call('B', 'toolu_1')))
    expect(acc.ended).toBe(false)
    agentBars.feed(acc, lines(attachment, result('toolu_1', true)))
    expect(acc.ended).toBe(false)
    agentBars.feed(acc, lines(call('C', 'toolu_2'), attachment, attachment))
    expect(acc.ended).toBe(false)
    agentBars.feed(acc, lines(result('toolu_2')))
    expect(acc.ended).toBe(true)
    expect(acc.requests).toBe(3)
  })

  test('a reply that ends its turn with no tool call has ended; a later prompt or another tool call sets it back', () => {
    const reply = (msg: string, stop: string | null, content: unknown[]) => rec(msg, 0, 0, 100, 5, { message: { id: `msg_${msg}`, model: 'claude-opus-5-5', stop_reason: stop, content,
      usage: { input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 100, output_tokens: 5 } } })
    const acc = agentBars.newAcc()
    agentBars.feed(acc, lines(reply('A', 'tool_use', [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }])))
    expect(acc.ended).toBe(false)
    // A text block written before the response's last block carries no stop reason yet.
    agentBars.feed(acc, lines(reply('B', null, [{ type: 'text', text: 'Found it.' }])))
    expect(acc.ended).toBe(false)
    agentBars.feed(acc, lines(reply('B', 'end_turn', [{ type: 'text', text: 'Found it.' }])))
    expect(acc.ended).toBe(true)
    // A workflow with a schema answers a reply like that with a reminder, and the agent goes on (seen in 18 of 563 transcripts).
    agentBars.feed(acc, lines(JSON.stringify({ type: 'user', message: { role: 'user', content: '[structured-output-enforce] You MUST call the StructuredOutput tool' } })))
    expect(acc.ended).toBe(false)
    agentBars.feed(acc, lines(reply('C', 'end_turn', [{ type: 'text', text: 'Done.' }])))
    expect(acc.ended).toBe(true)
  })

  test('the label is the meta\'s name, else its type, else the id', () => {
    expect(agentBars.labelFrom({ name: 'exec-hooks', agentType: 'opus-executor' }, 'x')).toBe('exec-hooks')
    expect(agentBars.labelFrom({ agentType: 'general-purpose' }, 'x')).toBe('general-purpose')
    expect(agentBars.labelFrom(undefined, 'a1b2')).toBe('a1b2')
  })
})

const NOW = Date.UTC(2026, 9, 10, 12, 0, 0)
const agent = (label: string, context: number, output: number, agoS: number, extra: Partial<DrainAgent> = {}): DrainAgent => ({
  id: `a${label}`, label, context, tokens: context * 10, output, requests: 10, model: 'claude-opus-5-5', effort: 'high', mtimeMs: NOW - agoS * 1000, ...extra,
})

describe('rows', () => {
  test('one row per agent showing what it holds and wrote, bars scaled to the largest, a guessed running state, one total line', () => {
    const text = agentBars.agentText([
      agent('rename-executor', 127_592, 11_676, 300, { effort: 'medium', tokens: 1_258_861 }),
      agent('agent-bars', 88_185, 3_329, 5, { tokens: 354_129 }),
    ], NOW)
    expect(text).toBe([
      '  agent-bars      ▰▰▰▰▰▰▰▱▱▱ holds  88k  wrote 3k   opus·high  running',
      '  rename-executor ▰▰▰▰▰▰▰▰▰▰ held  128k  wrote 12k  opus·medium',
      '  1 running · 2 agents · 1.6M tokens processed, each re-read counted · 15k written · bars against the largest',
    ].join('\n'))
  })

  // MC-6284: a screenshot of 27 October 16:31, three opus-executor agents of one session, with
  // their transcripts' figures at 16:31:07. Each row is the agent's context (Claude Code said 157k
  // and 129k for the two finished ones), the total line the sum of every request.
  // MC-7035: the running one is a background agent Claude Code's own panel lists, so it has no row
  // here; its name and size go on the total line.
  test('the 27 October screenshot: finished agents get rows, the running background one folds into the total line', () => {
    const text = agentBars.agentText([
      agent('opus-executor', 155_788, 29_002, 600, { id: 'a08f', tokens: 3_544_545, status: 'completed' }),
      agent('opus-executor', 127_592, 40_147, 3000, { id: 'a52c', tokens: 2_992_824, status: 'completed' }),
      agent('opus-executor', 88_185, 8_010, 1, { id: 'a5ac', tokens: 923_572, status: 'running' }),
    ], NOW)
    expect(text).toBe([
      '  opus-executor ▰▰▰▰▰▰▰▰▰▰ held  156k  wrote 29k  opus·high  done',
      '  opus-executor ▰▰▰▰▰▰▰▰▱▱ held  128k  wrote 40k  opus·high  done',
      '  1 running (opus-executor holds 88k) · 2 done · 7.5M tokens processed, each re-read counted · 77k written · bars against the largest',
    ].join('\n'))
  })

  // MC-7035: rows only for what Claude Code's agent panel never shows.
  test('the panel lists running, pending, waiting and idle agents, foreground ones too (seen live, 6 November); never a workflow agent, never a finished one', () => {
    const inPanel = (extra: Partial<DrainAgent>, agoS = 600) => agentBars.inPanel(agent('x', 1, 1, agoS, extra), NOW)
    for (const status of ['running', 'pending', 'waiting', 'idle']) expect(inPanel({ status })).toBe(true)
    expect(inPanel({ status: 'completed' }, 1)).toBe(false)
    expect(inPanel({ finished: true }, 1)).toBe(false)
    expect(inPanel({ status: 'running', workflow: true })).toBe(false)
    expect(inPanel({ status: 'running', foreground: true })).toBe(true)
    // No engine word: the mod cannot tell, so the agent keeps its row.
    expect(inPanel({}, 1)).toBe(false)
  })

  test('a failed or stopped background agent folds for the panel\'s 30 seconds, then gets its row', () => {
    const inPanel = (status: string, agoS: number) => agentBars.inPanel(agent('x', 1, 1, agoS, { status }), NOW)
    expect(inPanel('failed', 10)).toBe(true)
    expect(inPanel('killed', 30)).toBe(true)
    expect(inPanel('failed', 31)).toBe(false)
    expect(inPanel('killed', 600)).toBe(false)
  })

  test('a workflow agent keeps its row while running; a foreground agent is folded like a background one', () => {
    const rows = agentBars.agentText([
      agent('wf-reader', 40_000, 2_000, 600, { status: 'running', workflow: true }),
      agent('fg-helper', 80_000, 5_000, 500, { status: 'running', foreground: true }),
    ], NOW).split('\n')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatch(/wf-reader .*holds 40k .*running$/)
    expect(rows[1]).toMatch(/^ {2}2 running \(fg-helper holds 80k\) · /)
  })

  test('only running background agents: no rows, the total line names each with its size', () => {
    const rows = agentBars.agentText([
      agent('opus-executor', 226_000, 76_000, 2, { id: 'a1', status: 'running', tokens: 6_900_000 }),
      agent('Explore', 40_000, 3_000, 2, { id: 'a2', status: 'running', tokens: 400_000 }),
    ], NOW).split('\n')
    expect(rows).toEqual(['  2 running (opus-executor holds 226k, Explore 40k) · 7.3M tokens processed, each re-read counted · 79k written'])
  })

  test('many agents in the panel: three named, then +N; narrower, the first only; narrowest, the count alone', () => {
    const list = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map((l, i) => agent(l, (5 - i) * 10_000, 100, 2, { id: l, status: 'running' }))
    const line = (cols?: number) => agentBars.agentRows(list, NOW, cols).map(plain).join('\n')
    expect(line()).toBe('  5 running (alpha holds 50k, beta 40k, gamma 30k, +2) · 1.5M tokens processed, each re-read counted · 500 written')
    expect(line(80)).toBe('  5 running (alpha holds 50k, +4) · 1.5M tokens processed · 500 written')
    expect(line(60)).toBe('  5 running (alpha holds 50k, +4) · 1.5M tokens processed')
    expect(line(30)).toBe('  5 running · 1.5M processed')
  })

  // A replay of a session of 2 November (four background opus-executors) while they ran.
  test('agents of one name in the panel give the name once', () => {
    const list = [589_000, 418_000, 271_000, 209_000].map((c, i) => agent('opus-executor', c, 1000, 2, { id: `a${i}`, status: 'running' }))
    expect(agentBars.agentRows(list, NOW).map(plain)).toEqual(['  4 running (opus-executor holds 589k, 418k, 271k, +1) · 14.9M tokens processed, each re-read counted · 4k written'])
  })

  // A running row's word and bar take the theme's success green, the word bold; a done
  // row's word, bar and size are faint; a failed word the warning colour; a stopped row
  // is plain ink with its word.
  test('running is green and bold, done grey, failed the warning colour; nothing is red', () => {
    const rows = agentBars.agentRows([
      agent('busy', 1000, 10, 600, { status: 'running', workflow: true }),
      agent('waits', 1000, 10, 200, { status: 'idle', workflow: true }),
      agent('broke', 1000, 10, 200, { status: 'failed' }),
      // Ended within their while, so none has retired.
      agent('ended', 1000, 10, 50, { status: 'completed' }),
      agent('halted', 1000, 10, 200, { status: 'killed' }),
    ], NOW)
    const row = (label: string) => rows.find(r => r[0]!.text.includes(label))!
    const last = (label: string) => row(label)[row(label).length - 1]!
    const fill = (label: string) => row(label).find(s => s.text.startsWith('▰'))!
    expect(last('ended')).toEqual({ text: 'done', dim: true })
    expect(fill('ended').color).toBeUndefined()
    expect(fill('ended').dim).toBe(true)
    expect(row('ended').find(s => s.text.trim() === '1k')!.dim).toBe(true)
    expect(last('busy')).toEqual({ text: 'running', color: 'success', bold: true })
    expect(fill('busy').color).toBe('success')
    expect(last('broke')).toEqual({ text: 'failed', color: 'warning' })
    expect(last('halted')).toEqual({ text: 'stopped' })
    expect(last('waits')).toEqual({ text: 'idle' })
    expect(fill('waits').color).toBeUndefined()
    // The figures stay at full ink on every row but a done one, the stopped one too.
    for (const l of ['busy', 'waits', 'broke', 'halted']) expect(row(l).find(s => s.text.trim() === '1k')!.dim).toBeUndefined()
    expect(row('ended').some(s => s.color === 'success')).toBe(false)
    expect(rows.flat().some(s => s.color === 'error')).toBe(false)
  })

  test('on the total line the running count is green and bold, the failed count the warning colour; done and the rest stay faint', () => {
    const rows = agentBars.agentRows([
      agent('busy', 1000, 10, 600, { status: 'running' }),
      agent('ended', 1000, 10, 50, { status: 'completed' }),
      agent('broke', 1000, 10, 200, { status: 'failed' }),
    ], NOW)
    const sum = rows[rows.length - 1]!
    expect(sum.find(s => s.text === '1 done')).toEqual({ text: '1 done', dim: true })
    expect(sum.find(s => s.text === '1 running')).toEqual({ text: '1 running', color: 'success', bold: true })
    expect(sum.find(s => s.text === '1 failed')).toEqual({ text: '1 failed', color: 'warning' })
    expect(sum.find(s => s.text === ' (busy holds 1k)')!.dim).toBe(true)
    expect(sum.map(s => s.text).join('')).toBe('  1 running (busy holds 1k) · 1 done · 1 failed · 30k tokens processed, each re-read counted · 30 written · bars against the largest')
  })

  test('the total line counts each state; agents with no word are covered by the full count', () => {
    const counts = (list: DrainAgent[]) => agentBars.stateCounts(list, NOW)
    expect(counts([agent('a', 1, 1, 600, { status: 'running' }), agent('b', 1, 1, 1)])).toBe('2 running')
    expect(counts([
      agent('a', 1, 1, 600, { status: 'failed' }), agent('b', 1, 1, 600, { status: 'killed' }),
      agent('c', 1, 1, 600, { finished: true }), agent('d', 1, 1, 600, { status: 'idle' }),
    ])).toBe('1 idle · 1 done · 1 failed · 1 stopped')
    expect(counts([agent('a', 1, 1, 600, { finished: true }), agent('wf', 1, 1, 600)])).toBe('1 done · 2 agents')
    expect(counts([agent('wf', 1, 1, 600)])).toBe('1 agent')
  })

  // MC-7035: a bar scaled to the largest agent on screen always looked full when one agent was alone.
  test('a lone row has no bar; two or more compare, and the total line says against what', () => {
    const one = agentBars.agentText([agent('solo', 226_000, 76_000, 600, { status: 'completed' })], NOW)
    expect(one).not.toMatch(/[▰▱]/)
    expect(one).toBe([
      '  solo held  226k  wrote 76k  opus·high  done',
      '  1 done · 2.3M tokens processed, each re-read counted · 76k written',
    ].join('\n'))
    // One row beside a folded agent is still a lone row.
    expect(agentBars.agentText([
      agent('solo', 226_000, 76_000, 600, { status: 'completed' }),
      agent('busy', 50_000, 1_000, 1, { status: 'running' }),
    ], NOW)).not.toMatch(/[▰▱]/)
  })

  test('a row stored before the context field existed draws as zero, not NaN', () => {
    const old = { ...agent('old', 0, 10, 600), context: undefined } as unknown as DrainAgent
    const text = agentBars.agentText([old], NOW)
    expect(text).toContain('held  0')
    expect(text).not.toContain('NaN')
  })

  test('the engine\'s own word beats the guess', () => {
    const rows = agentBars.agentRows([
      agent('busy', 1000, 10, 600, { status: 'running', workflow: true }),
      agent('done', 1000, 10, 1, { status: 'completed' }),
    ], NOW).map(r => r.map(s => s.text).join(''))
    expect(rows[0]).toContain('running')
    expect(rows[1]).not.toContain('running')
  })

  // 8 December: a reader of the desktop band could not tell what "running?" meant.
  test('an agent seen writing in the last 30 seconds reads running, green and bold like the engine\'s word, with no question mark', () => {
    const rows = agentBars.agentRows([
      agent('wf-a', 2000, 10, 5, { workflow: true }),
      agent('wf-b', 1000, 10, 10, { workflow: true }),
    ], NOW, undefined, false)
    for (const r of rows.slice(0, 2)) {
      expect(r[r.length - 1]).toEqual({ text: 'running', color: 'success', bold: true })
      expect(r.find(s => s.text.startsWith('▰'))!.color).toBe('success')
    }
    expect(rows.flat().some(s => s.text.includes('?'))).toBe(false)
    expect(plain(rows[2]!)).toMatch(/^ {2}2 running · /)
  })

  // Four finished agents once showed with no word on any row.
  test('every engine state has its word, and an ended agent says so', () => {
    const word = (extra: Partial<DrainAgent>, agoS = 600) => agentBars.activity(agent('x', 1, 1, agoS, extra), NOW)
    expect(word({ status: 'pending' })).toBe('running')
    expect(word({ status: 'waiting' })).toBe('running')
    expect(word({ status: 'idle' })).toBe('idle')
    expect(word({ status: 'completed' }, 1)).toBe('done')
    expect(word({ status: 'failed' })).toBe('failed')
    expect(word({ status: 'killed' })).toBe('stopped')
  })

  test('without the engine, the sidecar\'s finished says done; without either, the guess or nothing', () => {
    const word = (extra: Partial<DrainAgent>, agoS: number) => agentBars.activity(agent('x', 1, 1, agoS, extra), NOW)
    expect(word({ finished: true }, 1)).toBe('done')
    expect(word({}, 1)).toBe('running')
    expect(word({}, 600)).toBeUndefined()
    expect(word({ status: 'something-new' }, 1)).toBe('running')
    expect(word({ status: 'running', finished: true }, 1)).toBe('running')
  })

  test('finished rows sort after live ones, then by last write', () => {
    const rows = agentBars.agentRows([
      agent('old-done', 1000, 10, 55, { status: 'completed' }),
      agent('new-done', 1000, 10, 20, { finished: true }),
      agent('busy', 1000, 10, 300, { status: 'running', workflow: true }),
    ], NOW).map(r => r.map(s => s.text).join(''))
    expect(rows[0]).toMatch(/busy.*running$/)
    expect(rows[1]).toMatch(/new-done.*done$/)
    expect(rows[2]).toMatch(/old-done.*done$/)
  })

  test('at most five rows, then +N more on the total line', () => {
    const many = Array.from({ length: 7 }, (_, i) => agent(`a${i}`, (i + 1) * 10_000, 1000, 40 + i))
    const rows = agentBars.agentRows(many, NOW)
    expect(rows).toHaveLength(6)
    expect(rows.map(r => r.map(s => s.text).join(''))[5]).toBe('  7 agents · 2.8M tokens processed, each re-read counted · 7k written · +2 more · bars against the largest')
  })

  // Finished agents make room: an ended row leaves after its while, whatever else is on screen.
  test('a done row leaves a minute after its last write, failed, stopped, idle and wordless ones after five; running rows stay', () => {
    const gone = (extra: Partial<DrainAgent>, agoS: number) => agentBars.retired(agent('x', 1, 1, agoS, extra), NOW)
    expect(gone({ status: 'completed' }, 60)).toBe(false)
    expect(gone({ status: 'completed' }, 61)).toBe(true)
    expect(gone({ finished: true }, 61)).toBe(true)
    // A workflow agent between writes has no word: it may be inside a long tool call, so it gets the five minutes.
    expect(gone({ workflow: true }, 300)).toBe(false)
    expect(gone({ workflow: true }, 301)).toBe(true)
    // Idle waits between turns until a message wakes it, all session if none comes.
    for (const status of ['failed', 'killed', 'idle']) {
      expect(gone({ status }, 300)).toBe(false)
      expect(gone({ status }, 301)).toBe(true)
    }
    // A started session whose transcript is not found is a warning: its row is made from minute 2 to its first hour, and keeps all of it.
    expect(gone({ status: 'unseen', process: true }, 3599)).toBe(false)
    for (const status of ['running', 'pending', 'waiting']) expect(gone({ status, workflow: true }, 36_000)).toBe(false)
  })

  test('retired rows are counted on the total line, not drawn, and are not among +N more', () => {
    const texts = (list: DrainAgent[]) => agentBars.agentRows(list, NOW).map(r => r.map(s => s.text).join(''))
    const done = (n: number, agoS: number) => Array.from({ length: n }, (_, i) => agent(`done${agoS}-${i}`, 10_000, 100, agoS + i, { status: 'completed' }))
    const busy = (n: number) => Array.from({ length: n }, (_, i) => agent(`busy${i}`, 10_000, 100, 600 + i, { status: 'running', workflow: true }))

    // A long session whose agents all ended earlier: the total line alone.
    expect(texts(done(6, 900))).toEqual(['  6 done · 600k tokens processed, each re-read counted · 600 written'])

    // Two just ended beside four from earlier: two rows.
    const mixed = texts([...done(4, 900), ...done(2, 10), ...busy(1)])
    expect(mixed).toHaveLength(4)
    expect(mixed[0]).toMatch(/busy0 .*running$/)
    expect(mixed[1]).toMatch(/done10-0 .*done$/)
    expect(mixed[3]).toMatch(/^ {2}1 running · 6 done · /)
    expect(mixed[3]).not.toContain('more')

    // Live rows past five go to +N more; the retired done rows are not among them.
    const full = texts([...done(2, 900), ...busy(6)])
    expect(full).toHaveLength(6)
    expect(full.slice(0, 5).every(r => r.endsWith('running'))).toBe(true)
    expect(full[5]).toContain('· +1 more')
  })

  test('failed and stopped rows outlast done ones, then leave too', () => {
    const list = (agoS: number) => [
      agent('ok', 1000, 10, agoS, { status: 'completed' }),
      agent('broke', 1000, 10, agoS, { status: 'failed' }),
      agent('halted', 1000, 10, agoS, { status: 'killed' }),
    ]
    const texts = (agoS: number) => agentBars.agentRows(list(agoS), NOW).map(r => r.map(s => s.text).join(''))
    expect(texts(200)).toHaveLength(3)
    expect(texts(200)[0]).toMatch(/failed$|stopped$/)
    expect(texts(301)).toEqual(['  1 done · 1 failed · 1 stopped · 30k tokens processed, each re-read counted · 30 written'])
  })

  // The desktop app and the VS Code panel keep their agent list away from the band.
  test('where no agent panel sits beside the gauge, a running agent gets its own row, above the ended ones', () => {
    const list = [
      agent('ended', 30_000, 1_000, 20, { status: 'completed' }),
      agent('opus-executor', 226_000, 76_000, 2, { id: 'a1', status: 'running' }),
      agent('Explore', 40_000, 3_000, 400, { id: 'a2', status: 'running', foreground: true }),
      agent('old', 30_000, 1_000, 900, { status: 'completed' }),
    ]
    const rows = agentBars.agentRows(list, NOW, undefined, false).map(plain)
    expect(rows).toHaveLength(4)
    expect(rows[0]).toMatch(/opus-executor .*holds 226k .*running$/)
    expect(rows[1]).toMatch(/Explore .*holds  40k .*running$/)
    expect(rows[2]).toMatch(/ended .*held   30k .*done$/)
    expect(rows[3]).toMatch(/^ {2}2 running · 2 done · /)
    expect(rows[3]).not.toContain('(')
    // In a terminal the same agents fold, as before.
    const term = agentBars.agentRows(list, NOW).map(plain)
    expect(term).toHaveLength(2)
    expect(term[1]).toMatch(/^ {2}2 running \(opus-executor holds 226k, Explore 40k\) · 2 done · /)
    expect(agentBars.inPanel(list[1]!, NOW, false)).toBe(false)
  })

  test('/drain agents lists the retired rows too', () => {
    const list = Array.from({ length: 7 }, (_, i) => agent(`a${i}`, 10_000, 100, 900 + i, { status: 'completed' }))
    expect(agentBars.agentRows(list, NOW)).toHaveLength(1)
    expect(agentBars.agentText(list, NOW).split('\n')).toHaveLength(8)
  })

  test('a narrow terminal drops the explanation, the output and the model, then the words and half the bar', () => {
    const list = [agent('rename-executor', 127_592, 11_676, 40), agent('agent-bars', 88_185, 3_329, 40)]
    const at = (cols: number) => agentBars.agentRows(list, NOW, cols).map(plain)
    expect(at(70)[0]).toBe('  rename-executor ▰▰▰▰▰▰▰▰▰▰ held  128k  wrote 12k  opus·high')
    expect(at(50)[0]).toBe('  rename-executor ▰▰▰▰▰▰▰▰▰▰ held  128k  opus·high')
    expect(at(40)[0]).toBe('  rename-executor ▰▰▰▰▰▰▰▰▰▰ held  128k')
    expect(at(30)[0]).toBe('  rename-exec… ▰▰▰▰▰ 128k')
    for (const cols of [70, 50, 40, 30]) for (const r of at(cols)) expect([...r].length).toBeLessThanOrEqual(cols)
  })

  test('no agents, no rows', () => {
    expect(agentBars.agentRows([], NOW)).toHaveLength(0)
  })
})

// ---------------------------------------------------------------- end to end, through the mod

// Rows are on by default from 0.4. Before that every saved change stored `agents: false`,
// so only a choice made with /drain agents on|off keeps them off.

const DIR = `${transcript().slice(0, -'.jsonl'.length)}/subagents`
const HINT = { plugin: 'brain-drain', component: 'PromptHint' as const, surface: 'terminal' as const, props: { isDraft: false, isWorking: false, hint: '? for shortcuts' } }

async function ourRows(ui: { findAll: (q: { type: string }) => Promise<{ text: string; props: Record<string, unknown> }[]> }) {
  return (await ui.findAll({ type: 'Text' })).filter(t => t.props.wrap === 'truncate-end').map(t => t.text)
}

async function boot($: any, on: any, store?: Record<string, unknown>, o: { surfacesMissing?: boolean; interactive?: boolean } = {}) {
  const w = world(on, {
    ...(store ? { store } : {}),
    ...(o.surfacesMissing ? { surfacesMissing: true } : {}),
    context: { tokens: 312000, window: 1000000, percent: 31 },
    files: {
      [transcript()]: lines(USER),
      [`${DIR}/agent-aexec-1.jsonl`]: lines(USER, rec('A', 0, 1000, 5000, 7), rec('A', 1, 1000, 5000, 400)),
      [`${DIR}/agent-aexec-1.meta.json`]: JSON.stringify({ name: 'exec-hooks', agentType: 'opus-executor' }),
      [`${DIR}/workflows/wf_1/agent-awf-2.jsonl`]: lines(rec('W', 0, 0, 3000, 50)),
      [`${DIR}/workflows/wf_1/agent-awf-2.meta.json`]: JSON.stringify({ agentType: 'general-purpose' }),
    },
  })
  // Quiet for 40 seconds: past the running guess, inside the minute a row keeps.
  for (const k of w.files.keys()) w.mtimes.set(k, w.clock.now() - 40_000)
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($, o.interactive ?? true)
  return w
}

const cmd = (args: string) => ({ command: 'drain', args, origin: { kind: 'composer' } as never, presentation: {} as never })

test('turned off it reads nothing; on, it reads every agent once, then only what each file gained', async ($, on) => {
  const w = await boot($, on, { notifyAsked: 1, prefs: { agents: false, agentsChosen: true } })
  await w.clock.advance(5000)
  await settle()
  let ui = await $.ui.mount(HINT as never)
  expect(await ourRows(ui as never)).toHaveLength(1)
  expect(w.runs.some(r => r[0] === 'tail' && r[2]?.startsWith('+'))).toBe(false)
  await ui.unmount()

  const reply = (await $.command.run(cmd('agents on'))) as { text: string }
  expect(reply.text).toContain('Subagent rows on')
  ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  expect(rows).toHaveLength(4)
  expect(rows[1]).toBe('  exec-hooks      ▰▰▰▰▰▰▰▰▰▰ held  6k  wrote 400  opus·high')
  expect(rows[2]).toBe('  general-purpose ▰▰▰▰▰▱▱▱▱▱ held  3k  wrote 50   opus·high')
  expect(rows[3]).toBe('  2 agents · 9k tokens processed, each re-read counted · 450 written · bars against the largest')
  await ui.unmount()

  // The agent writes another response: the next refresh reads from where the last one stopped.
  const path = `${DIR}/agent-aexec-1.jsonl`
  const before = w.files.get(path)!.length
  w.files.set(path, w.files.get(path)! + lines(rec('B', 0, 0, 20000, 100)))
  w.mtimes.set(path, w.clock.now())
  w.runs.length = 0
  await w.clock.advance(5000)
  await settle()
  const tails = w.runs.filter(r => r[0] === 'tail')
  expect(tails).toEqual([['tail', '-c', `+${before + 1}`, path]])
  ui = await $.ui.mount(HINT as never)
  const after = await ourRows(ui as never)
  // The row is the latest response (20k), not the sum of both (27k).
  expect(after[1]).toBe('  exec-hooks      ▰▰▰▰▰▰▰▰▰▰ holds 20k  wrote 500  opus·high  running')
  await ui.unmount()

  // No growth, no reads.
  w.runs.length = 0
  await w.clock.advance(5000)
  await settle()
  expect(w.runs.filter(r => r[0] === 'tail')).toHaveLength(0)

  expect(((await $.command.run(cmd('agents'))) as { text: string }).text).toContain('2 agents · 30k tokens processed')
  await $.command.run(cmd('agents off'))
  ui = await $.ui.mount(HINT as never)
  expect(await ourRows(ui as never)).toHaveLength(1)
  await ui.unmount()
  expect((w.store.get('prefs') as { agents: boolean }).agents).toBe(false)
})

test('the first read takes the file whole; an addition longer than one tail catches up over several, whole lines only', async ($, on) => {
  const w = await boot($, on)
  await $.command.run(cmd('agents on'))
  expect(w.runs.filter(r => r[0] === 'tail' && r[2]?.startsWith('+'))).toHaveLength(0)
  const path = `${DIR}/agent-aexec-1.jsonl`
  w.files.set(path, w.files.get(path)! + lines(rec('B', 0, 0, 1000, 10), rec('C', 0, 0, 1000, 10), rec('D', 0, 0, 1000, 10)))
  w.tailCap = 500
  await w.clock.advance(5000)
  await settle()
  expect(w.runs.filter(r => r[0] === 'tail' && r[3] === path).length).toBeGreaterThan(1)
  const ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toBe('  exec-hooks      ▰▰▰▱▱▱▱▱▱▱ held  1k  wrote 430  opus·high')
  await ui.unmount()
})

test('a line longer than one read is passed over, not stalled on', async ($, on) => {
  const w = await boot($, on)
  const path = `${DIR}/agent-aexec-1.jsonl`
  await $.command.run(cmd('agents on'))
  const huge = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(2000) } })
  w.files.set(path, w.files.get(path)! + lines(huge, rec('B', 0, 0, 1000, 10)))
  w.tailCap = 500
  await w.clock.advance(5000)
  await settle()
  const ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toBe('  exec-hooks      ▰▰▰▱▱▱▱▱▱▱ held  1k  wrote 410  opus·high')
  await ui.unmount()
})

// MC-8315 item 6: a Claude Code without `$.session.surfaces()` answers as the method documents
// for the plain cases: a terminal under an interactive prompt, nothing in a -p run.
describe('without $.session.surfaces()', () => {
  const named = async ($: any) => {
    await $.command.run(cmd('agents on'))
    const ui = await $.ui.mount(HINT as never)
    const rows = await ourRows(ui as never)
    await ui.unmount()
    return rows.some(r => r.includes('exec-hooks'))
  }
  test('an interactive session still draws its agents', async ($, on) => {
    await boot($, on, undefined, { surfacesMissing: true })
    expect(await named($)).toBe(true)
  })
  test('a session not interactive draws none, though one with a surface does', async ($, on) => {
    await boot($, on, undefined, { surfacesMissing: true, interactive: false })
    expect(await named($)).toBe(false)
  })
  test('the same session with a terminal surface draws them', async ($, on) => {
    await boot($, on, undefined, { interactive: false })
    expect(await named($)).toBe(true)
  })
})

// MC-7035: a running background agent is in Claude Code's own panel, so it gets no row here.
test('an agent the engine lists as running folds into the total line; the workflow agent keeps its row', async ($, on) => {
  on('agent.list', () => ({ value: [listed('aexec-1', 'hooks', 'opus-executor', 'running')] }))
  await boot($, on)
  await $.command.run(cmd('agents on'))
  const ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  expect(rows).toHaveLength(3)
  expect(rows[1]).toBe('  general-purpose held  3k  wrote 50  opus·high')
  expect(rows[2]).toBe('  1 running (exec-hooks holds 6k) · 2 agents · 9k tokens processed, each re-read counted · 450 written')
  await ui.unmount()
})

test('in the desktop app\'s band the same running agent has its own row, first', async ($, on) => {
  on('agent.list', () => ({ value: [listed('aexec-1', 'hooks', 'opus-executor', 'running')] }))
  await boot($, on)
  await $.command.run(cmd('agents on'))
  for (const surface of ['desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({ plugin: 'brain-drain', component: 'AbovePrompt', surface, props: { hasSurvey: false, bodyColumns: 200 } } as never)
    const rows = await ourRows(ui as never)
    expect(rows).toHaveLength(4)
    expect(rows[1]).toBe('  exec-hooks      ▰▰▰▰▰▰▰▰▰▰ holds 6k  wrote 400  opus·high  running')
    expect(rows[2]).toBe('  general-purpose ▰▰▰▰▰▱▱▱▱▱ held  3k  wrote 50   opus·high')
    expect(rows[3]).toBe('  1 running · 2 agents · 9k tokens processed, each re-read counted · 450 written · bars against the largest')
    await ui.unmount()
  }
})

test('a foreground agent the engine lists as running is folded into the total line, as the panel lists it (seen live, 6 November)', async ($, on) => {
  on('agent.list', () => ({ value: [listed('aexec-1', 'hooks', 'opus-executor', 'running')] }))
  const w = await boot($, on)
  w.files.set(`${DIR}/agent-aexec-1.meta.json`, JSON.stringify({ name: 'exec-hooks', agentType: 'opus-executor', requestShape: 'foreground' }))
  await $.command.run(cmd('agents on'))
  const ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  expect(rows.some(r => r.includes('exec-hooks') && r.endsWith('running'))).toBe(false)
  expect(rows.some(r => r.includes('1 running (exec-hooks holds 6k)'))).toBe(true)
  await ui.unmount()
})

// Seen live on 14 Nov: an agent writing one long reply ran 53 s and was never counted as running.
test('an agent the engine lists as running is counted before its first request ends, by name alone', async ($, on) => {
  on('agent.list', () => ({ value: [listed('anew-3', 'story', 'general-purpose', 'running')] }))
  const w = await boot($, on)
  w.files.set(`${DIR}/agent-anew-3.jsonl`, lines(USER))
  w.files.set(`${DIR}/agent-anew-3.meta.json`, JSON.stringify({ name: 'story-writer', agentType: 'general-purpose' }))
  w.mtimes.set(`${DIR}/agent-anew-3.jsonl`, w.clock.now())
  await $.command.run(cmd('agents on'))
  const ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  expect(rows.some(r => r.includes('story-writer') && !r.includes('1 running'))).toBe(false)
  expect(rows[rows.length - 1]).toMatch(/^ {2}1 running \(story-writer\) · 3 agents · 9k tokens processed/)
  await ui.unmount()
})

test('an agent with no finished request and no live status is still left out', async ($, on) => {
  on('agent.list', () => ({ value: [listed('anew-3', 'story', 'general-purpose', 'completed')] }))
  const w = await boot($, on)
  w.files.set(`${DIR}/agent-anew-3.jsonl`, lines(USER))
  await $.command.run(cmd('agents on'))
  const ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  expect(rows[rows.length - 1]).toMatch(/^ {2}2 agents · 9k tokens processed/)
  await ui.unmount()
})

test('a panel agent with no size yet is named without one after those that have one', () => {
  const a = (id: string, label: string, requests: number, context: number): DrainAgent =>
    ({ id, label, tokens: context, output: 0, context, requests, model: '', mtimeMs: NOW, status: 'running' })
  const rows = agentBars.agentRows([a('1', 'alpha', 2, 50000), a('2', 'beta', 0, 0), a('3', 'beta', 0, 0)], NOW).map(plain)
  expect(rows[0]).toMatch(/^ {2}3 running \(alpha holds 50k, beta, –\) · /)
})

test('an agent the engine lists as completed reads done', async ($, on) => {
  on('agent.list', () => ({ value: [listed('aexec-1', 'hooks', 'opus-executor', 'completed')] }))
  await boot($, on)
  await $.command.run(cmd('agents on'))
  const ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toBe('  exec-hooks      ▰▰▰▰▰▰▰▰▰▰ held  6k  wrote 400  opus·high  done')
  // A done row's word and bar reach the terminal grey (faint), not green.
  const texts = await (ui as unknown as { findAll: (q: { type: string }) => Promise<{ text: string; props: Record<string, unknown> }[]> }).findAll({ type: 'Text' })
  const word = texts.find(t => t.text === 'done')!
  expect(word.props.color).toBeUndefined()
  expect(word.props.dimColor).toBe(true)
  expect(texts.find(t => t.text === '▰▰▰▰▰▰▰▰▰▰')!.props.dimColor).toBe(true)
  await ui.unmount()
})

test('a sidecar rewritten with finished: true turns the row to done at the next refresh', async ($, on) => {
  const w = await boot($, on)
  await $.command.run(cmd('agents on'))
  let ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toBe('  exec-hooks      ▰▰▰▰▰▰▰▰▰▰ held  6k  wrote 400  opus·high')
  await ui.unmount()
  w.files.set(`${DIR}/agent-aexec-1.meta.json`, JSON.stringify({ name: 'exec-hooks', agentType: 'opus-executor', finished: true }))
  await w.clock.advance(5000)
  await settle()
  ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  expect(rows[1]).toBe('  exec-hooks      ▰▰▰▰▰▰▰▰▰▰ held  6k  wrote 400  opus·high  done')
  // The workflow agent's sidecar never says finished and no list names it: still no word.
  expect(rows[2]).toBe('  general-purpose ▰▰▰▰▰▱▱▱▱▱ held  3k  wrote 50   opus·high')
  await ui.unmount()
})

test('a workflow agent whose transcript ends on its closing answer reads done; the next write sets it back (MC-9459)', async ($, on) => {
  const w = await boot($, on)
  await $.command.run(cmd('agents on'))
  const path = `${DIR}/workflows/wf_1/agent-awf-2.jsonl`
  const ending = rec('W2', 0, 0, 3000, 60, { message: { id: 'msg_W2', model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Report written.' }],
    usage: { input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 3000, output_tokens: 60 } } })
  w.files.set(path, w.files.get(path)! + lines(ending))
  await w.clock.advance(5000)
  await settle()
  let ui = await $.ui.mount(HINT as never)
  let rows = await ourRows(ui as never)
  expect(rows[2]).toBe('  general-purpose ▰▰▰▰▰▱▱▱▱▱ held  3k  wrote 110  opus·high  done')
  await ui.unmount()
  w.files.set(path, w.files.get(path)! + lines(JSON.stringify({ type: 'user', message: { role: 'user', content: '[structured-output-enforce] You MUST call the StructuredOutput tool' } })))
  w.mtimes.set(path, w.clock.now())
  await w.clock.advance(5000)
  await settle()
  ui = await $.ui.mount(HINT as never)
  rows = await ourRows(ui as never)
  expect(rows.some(r => r.includes('general-purpose') && r.endsWith('running'))).toBe(true)
  await ui.unmount()
})

test('a session without subagents draws nothing extra', async ($, on) => {
  const w = world(on, { context: { tokens: 1000, window: 1000000, percent: 1 }, files: { [transcript()]: lines(USER) } })
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  const ui = await $.ui.mount(HINT as never)
  expect(await ourRows(ui as never)).toHaveLength(1)
  await ui.unmount()
  expect(((await $.command.run(cmd('agents'))) as { text: string }).text).toBe('No subagents in this session yet.')
  void w
})

describe('rows that share a label (live test, 6 November)', () => {
  test('detailFrom reads the sidecar description, trimmed, or nothing', () => {
    expect(agentBars.detailFrom({ agentType: 'general-purpose', description: ' bg counter ' })).toBe('bg counter')
    expect(agentBars.detailFrom({ agentType: 'general-purpose', description: '' })).toBeUndefined()
    expect(agentBars.detailFrom(undefined)).toBeUndefined()
  })

  test('two done rows of one type show their descriptions; a row of its own type does not', () => {
    const done = { finished: true }
    const text = agentBars.agentText([
      agent('general-purpose', 29_000, 7_000, 60, { ...done, detail: 'fg rivers', effort: 'high' }),
      agent('general-purpose', 36_000, 14_000, 120, { ...done, detail: 'bg counter', effort: 'high' }),
      agent('Explore', 12_000, 2_000, 180, { ...done, detail: 'find the hooks', effort: 'high' }),
    ], NOW)
    const lines = text.split('\n')
    expect(lines[0]!.startsWith('  general-purpose fg rivers  ▰')).toBe(true)
    expect(lines[1]!.startsWith('  general-purpose bg counter ▰')).toBe(true)
    expect(lines[2]!.startsWith('  Explore                    ▰')).toBe(true)
    expect(text).not.toContain('find the hooks')
  })

  test('a narrow terminal puts the descriptions in place of the shared type before dropping anything else', () => {
    const done = { finished: true }
    const agents = [
      agent('general-purpose', 29_000, 7_000, 30, { ...done, detail: 'fg rivers' }),
      agent('general-purpose', 36_000, 14_000, 50, { ...done, detail: 'bg counter' }),
    ]
    const wide = agentBars.agentRows(agents, NOW, 200).map(plain)
    expect(wide[0]).toContain('general-purpose fg rivers')
    const narrow = agentBars.agentRows(agents, NOW, 70).map(plain)
    expect(narrow[0]!.startsWith('  fg rivers  ▰')).toBe(true)
    expect(narrow[1]!.startsWith('  bg counter ▰')).toBe(true)
    expect(narrow.join('\n')).not.toContain('general-purpose')
    expect(narrow.every(r => cellWidth(r) <= 70)).toBe(true)
  })

  // The picture of 8 December: five review agents of one workflow, all "opus-executor", in a band about 60 columns wide.
  test('five running workflow agents of one type are told apart by their descriptions in a narrow band', () => {
    const agents = ['review:Crash_Concurrency', 'review:Privacy_Data', 'review:First_Run_Robustness', 'review:Docs', 'review:Release_Notes']
      .map((d, i) => agent('opus-executor', 200_000 + i * 10_000, 9_000, 3 + i, { workflow: true, detail: d }))
    const rows = agentBars.agentRows(agents, NOW, 62, false).map(plain)
    expect(rows).toHaveLength(6)
    expect(rows.every(r => cellWidth(r) <= 62)).toBe(true)
    expect(rows[0]).toMatch(/^ {2}review:Crash_Conc… /)
    expect(rows[1]).toMatch(/^ {2}review:Privacy_Da… /)
    expect(rows.slice(0, 5).every(r => r.endsWith('running'))).toBe(true)
    expect(rows.join('\n')).not.toContain('opus-executor')
  })
})

test('rows are on for a user who never chose anything', async ($, on) => {
  const w = await boot($, on, { notifyAsked: 1 })
  await w.clock.advance(5000)
  await settle()
  const ui = await $.ui.mount(HINT as never)
  expect(await ourRows(ui as never)).toHaveLength(4)
  await ui.unmount()
})

test('rows are on for a user whose old saved prefs say agents: false without choosing it', async ($, on) => {
  const w = await boot($, on, { notifyAsked: 1, prefs: { style: 'bars', agents: false } })
  await w.clock.advance(5000)
  await settle()
  const ui = await $.ui.mount(HINT as never)
  expect(await ourRows(ui as never)).toHaveLength(4)
  await ui.unmount()
})

test('/drain agents off is kept across sessions', async ($, on) => {
  const w = await boot($, on)
  await $.command.run(cmd('agents off'))
  expect(w.store.get('prefs')).toMatchObject({ agents: false, agentsChosen: true })
})
