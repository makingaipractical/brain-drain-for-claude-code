// The agents' pane's three views (MC-10448, MC-10669): the small one, the lanes and the list.
import { describe, expect, test } from 'claude-code/testing'
import * as agentBars from '../hooks/agents.ts'
import { clock, plain } from '../hooks/core.ts'
import * as pane from '../hooks/pane.tsx'
import type { DrainAgent } from '../types'
import { start, transcript, world } from './world.ts'

const NOW = Date.UTC(2026, 11, 8, 10, 6, 30)
const S = 1000
const OPUS = 'claude-opus-5-5'
/** An agent that started `fromS` ago and last wrote `toS` ago. */
const agent = (detail: string, fromS: number, toS: number, context: number, extra: Partial<DrainAgent> = {}): DrainAgent => ({
  id: `a${detail}`, label: 'opus-executor', detail, context, peak: context, tokens: context * 10, output: 12_000, requests: 17, model: OPUS, effort: 'high',
  firstMs: NOW - fromS * S, mtimeMs: NOW - toS * S, status: toS > 0 ? 'completed' : 'running', ...extra,
})
const model = (agents: DrainAgent[], extra: Partial<pane.PaneModel> = {}): pane.PaneModel => ({
  agents, nowMs: NOW, cols: 70, surface: 'terminal', empty: 'No subagents in this session yet.',
  opts: { sessionWindow: 400_000, modelWindows: { [OPUS]: 400_000 }, sessionModel: 'claude-fable-5-2', sessionEffort: 'medium' }, ...extra,
})
const THREE = [
  agent('review:Crash', 390, 27, 252_000, { peak: 300_000 }),
  agent('verify:Crash', 131, 0, 138_000, { tool: 'Bash', inTool: true }),
  agent('verify:Data', 60, 0, 250_000, { tool: 'Read' }),
]

describe('reading a transcript for the pane', () => {
  const at = (s: number) => new Date(NOW + s * S).toISOString()
  const says = (id: string, read: number, content: unknown[], s: number) => JSON.stringify({ type: 'assistant', timestamp: at(s),
    message: { id, model: OPUS, content, usage: { input_tokens: 0, cache_read_input_tokens: read, output_tokens: 10 } } })
  const call = (id: string, name: string) => ({ type: 'tool_use', id, name, input: {} })
  const result = (id: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
  const feed = (acc: agentBars.Acc, ...l: string[]) => agentBars.feed(acc, l.map(x => `${x}\n`).join(''))

  test('the start is the first record\'s time, and a time quoted in the prompt is not taken for it', () => {
    const acc = agentBars.newAcc()
    feed(acc, JSON.stringify({ type: 'user', message: { content: 'log says "timestamp":"2020-01-01T00:00:00.000Z"' }, timestamp: at(0) }), says('m1', 100, [], 5))
    expect(acc.firstMs).toBe(NOW)
  })

  test('the peak stays after a compaction shrinks the context', () => {
    const acc = agentBars.newAcc()
    feed(acc, says('m1', 300_000, [], 1), says('m2', 40_000, [], 2))
    expect([acc.context, acc.peak]).toEqual([40_010, 300_010])
  })

  test('an agent is in its tool until every result of that response is written', () => {
    const acc = agentBars.newAcc()
    feed(acc, says('m1', 100, [call('t1', 'Read')], 1), says('m1', 100, [call('t2', 'Bash')], 1))
    expect([acc.tool, acc.open.length]).toEqual(['Bash', 2])
    feed(acc, result('t1'))
    expect(acc.open).toEqual(['t2'])
    feed(acc, result('t2'))
    expect([acc.tool, acc.open.length]).toEqual(['Bash', 0])
  })

  test('a call cut off without a result is dropped at the next response', () => {
    const acc = agentBars.newAcc()
    feed(acc, says('m1', 100, [call('t1', 'Bash')], 1), says('m2', 100, [{ type: 'text', text: 'On.' }], 2))
    expect(acc.open).toEqual([])
  })
})

describe('the small view', () => {
  test('lists the running agents alone, oldest first, each with its share and run time', () => {
    const { rows, more } = pane.smallRows(model(THREE, { cols: 40 }))
    expect(rows.map(r => [r.name, r.fill.text, r.ran])).toEqual([['verify:Crash', '35%', '2m11s'], ['verify:Data', '63%', '1m00s']])
    expect(rows.map(r => r.fill.color)).toEqual([undefined, 'warning'])
    expect(more).toBe(0)
  })

  test('with no window known, the size in tokens', () => {
    const { rows } = pane.smallRows(model(THREE, { opts: {} }))
    expect(rows.map(r => r.fill.text)).toEqual(['138k', '250k'])
  })
})

// The stretch of a lane the agent ran for, marks and all.
const ran = (lane: pane.Lanes['lanes'][number]['lane']) => lane.find(s => /[├┤│]/.test(s.text))?.text

describe('the lanes', () => {
  test('run from the first start, down to the minute, to now; a running lane reaches the mark for now', () => {
    const { axis, lanes } = pane.laneRows(model(THREE))
    expect(lanes.map(l => l.name)).toEqual(['review:Crash', 'verify:Crash', 'verify:Data'])
    expect(lanes.map(l => plain(l.right))).toEqual(['done 27s ago · 63%', 'running 2m11s · 35%', 'running 1m00s · 63%'])
    for (const l of lanes) expect(plain(l.lane)).toHaveLength(70)
    expect(plain(lanes[0]!.lane)).toMatch(/^├─+┤─+┊$/)
    expect(plain(lanes[1]!.lane)).toMatch(/^─+├─+┤┊$/)
    // 131 of 390 seconds, over 69 cells.
    expect(ran(lanes[1]!.lane)).toHaveLength(23)
    // The stretch stands out from the lighter line before and after it, a finished agent's too.
    expect(lanes.map(l => l.lane.map(s => s.color ?? 'faint'))).toEqual([['faint', 'subtle', 'faint'], ['subtle', 'success', 'faint'], ['subtle', 'success', 'faint']])
    expect(axis).toHaveLength(70)
    expect(axis.startsWith(clock(NOW / 1000 - 390))).toBe(true)
    expect(axis.endsWith(`now ${clock(NOW / 1000)}`)).toBe(true)
  })

  test('with nothing running, they end at the last agent\'s end, not at a now hours later', () => {
    const { axis, lanes } = pane.laneRows(model([agent('one', 8000, 7400, 100_000), agent('two', 7700, 7200, 100_000)]))
    expect(axis.endsWith(`last ${clock(NOW / 1000 - 7200)}`)).toBe(true)
    expect(plain(lanes[1]!.lane).endsWith('┤')).toBe(true)
  })

  // Seen live on 15 Dec: two agents two seconds old drew a lane over half the pane, up to a "now" 20 seconds ahead.
  test('in the first minute the right end is still now', () => {
    const { axis, lanes } = pane.laneRows(model([agent('new', 2, 0, 1000)]))
    expect(axis.endsWith(`now ${clock(NOW / 1000)}`)).toBe(true)
    expect(ran(lanes[0]!.lane)).toBe('├┤')
  })

  test('an agent shorter than a cell still shows, as one mark', () => {
    const { lanes } = pane.laneRows(model([agent('long', 36_000, 0, 1000), agent('blink', 18_000, 17_999, 1000)]))
    expect(ran(lanes[1]!.lane)).toBe('│')
  })
})

describe('the list', () => {
  test('two lines per agent, the running ones first, then the newest ended', () => {
    const { rows } = pane.listRows(model(THREE, { cols: 110 }))
    expect(rows.map(r => `${r.name} | ${plain(r.right)}`)).toEqual(['verify:Crash | running 2m11s', 'verify:Data | running 1m00s', 'review:Crash | done 27s ago'])
    expect(plain(rows[0]!.detail)).toBe('35% of 400k  in Bash  1.4M processed  12k written  17 req  opus·high')
    expect(plain(rows[1]!.detail)).toContain('  last tool Read  ')
    // It ended at 63% and had been at 75% before a compaction.
    expect(plain(rows[2]!.detail)).toMatch(/^63% of 400k {2}peak 75% {2}ran 6m03s {2}/)
  })

  test('narrower, the model goes first, then the window\'s size, the requests, what it wrote and what it read', () => {
    const at = (cols: number) => plain(pane.listRows(model(THREE, { cols })).rows[0]!.detail)
    expect(at(80)).toBe('35% of 400k  in Bash  1.4M processed  12k written  17 req')
    expect(at(65)).toBe('35%  in Bash  1.4M processed  12k written  17 req')
    expect(at(57)).toBe('35%  in Bash  1.4M processed  12k written')
    expect(at(44)).toBe('35%  in Bash  1.4M processed')
    expect(at(28)).toBe('35%  in Bash')
    // The longest line decides for all of them.
    expect(pane.listRows(model(THREE, { cols: 64 })).rows.map(r => / req/.test(plain(r.detail)))).toEqual([false, false, false])
  })

  // Seen in the desktop app at about 53 columns: what an agent wrote was dropped with a quarter of the line free.
  test('the desktop app\'s words are narrower than its columns, so more of them fit; elsewhere nothing is measured and less is asked for', () => {
    const at = (surface: 'desktop' | 'vscode') => plain(pane.listRows(model(THREE, { cols: 53, surface })).rows[0]!.detail)
    expect(at('desktop')).toBe('35%  in Bash  1.4M processed  12k written')
    expect(at('vscode')).toBe('35%  in Bash  1.4M processed')
    const lane = (surface: 'desktop' | 'vscode') => plain(pane.laneRows(model(THREE, { cols: 53, surface })).lanes[0]!.lane).length
    expect([lane('desktop'), lane('vscode')]).toEqual([53, 45])
  })

  test('the bar and its percentage are green while the agent runs, grey once it has ended, unless past a warning', () => {
    const row = (pct: number, extra: Partial<DrainAgent> = {}) => pane.listRows(model([agent('x', 60, 0, pct * 4000, extra)])).rows[0]!
    expect([34, 60, 80].map(p => row(p).bar)).toEqual([{ pct: 34, color: 'success' }, { pct: 60, color: 'warning' }, { pct: 80, color: 'error' }])
    expect([34, 60, 80].map(p => row(p).detail[0]!.color)).toEqual(['success', 'warning', 'error'])
    const done = { status: 'completed', mtimeMs: NOW - 5000 } as Partial<DrainAgent>
    expect([row(34, done).bar?.color, row(60, done).bar?.color]).toEqual(['inactive', 'warning'])
    expect([row(34, done).detail[0]!.dim, row(60, done).detail[0]!.color]).toEqual([true, 'warning'])
  })

  test('a terminal\'s bar: any share fills a cell, a full window all eight and no more', () => {
    expect([0, 1, 20, 35, 60, 99, 120].map(pane.barCells)).toEqual([0, 1, 2, 3, 5, 8, 8])
  })

  test('with no window known there is no bar: "holds 138k"; before the first response, "no answer yet"', () => {
    const { rows } = pane.listRows(model([...THREE, agent('new', 5, 0, 0, { requests: 0, tokens: 0 })], { opts: {}, cols: 110 }))
    expect(rows.map(r => r.bar)).toEqual([undefined, undefined, undefined, undefined])
    expect(plain(rows[0]!.detail)).toMatch(/^holds 138k {2}in Bash/)
    expect(plain(rows[2]!.detail)).toBe('no answer yet  opus·high')
    expect(plain(rows[3]!.detail)).toMatch(/^held 252k {2}ran/)
  })

  test('a session whose transcript cannot be found is not said to have run or ended', () => {
    const lost = agent('child', 300, 300, 0, { requests: 0, tokens: 0, output: 0, status: 'unseen', process: true })
    const { rows } = pane.listRows(model([lost]))
    expect([plain(rows[0]!.right), plain(rows[0]!.detail)]).toEqual(['no transcript 5m00s', 'no answer yet  opus·high'])
  })

  test('an agent with a name of its own goes by it, any other by the words it was called with', () => {
    expect(pane.nameOf(agent('fix hooks', 1, 0, 1, { label: 'exec-hooks', named: true }))).toBe('exec-hooks')
    expect(pane.nameOf(agent('fix hooks', 1, 0, 1))).toBe('fix hooks')
  })

  test('more than twenty agents: every running one is drawn, the oldest ended ones are counted', () => {
    const many = [...Array.from({ length: 24 }, (_, i) => agent(`d${i}`, 5000 - i, 100 + i, 1000)), agent('live', 9000, 0, 1000)]
    const { rows, more } = pane.listRows(model(many))
    expect([rows.length, more, rows[0]!.name]).toEqual([20, 5, 'live'])
    expect(rows.some(r => r.name === 'd23')).toBe(false)
  })
})

// ---------------------------------------------------------------- in the engine

const DIR = `${transcript().slice(0, -'.jsonl'.length)}/subagents`
type Ui = { findAll: (q: { type: string }) => Promise<{ text: string; key?: string }[]>; press: (t: { key: string }) => Promise<unknown>; unmount: () => Promise<void> }
const seat = (surface: 'desktop' | 'terminal' | 'vscode', placement: string, requestId = 'brain-drain-agents') => ({
  plugin: 'brain-drain', component: 'Pane', surface, requestId,
  props: { title: 'Brain Drain · agents', isFocused: false, bodyColumns: 70, placement, scroll: { offset: 0, bodyRows: 20 }, view: {} },
})
const cmd = (args: string) => ({ command: 'drain', args, origin: { kind: 'composer' } as never, presentation: {} as never })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function boot($: any, on: any, store: Record<string, unknown> = { notifyAsked: 1 }, extra: Record<string, unknown> = {}) {
  const w = world(on, { store, ...extra, context: { tokens: 228_000, window: 1_000_000, percent: 23 }, files: {
    [transcript()]: '{}\n',
    [`${DIR}/agent-a1.jsonl`]: `${JSON.stringify({ type: 'assistant', timestamp: new Date(Date.UTC(2026, 9, 3, 11, 58)).toISOString(), message: { id: 'm1', model: OPUS, content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }], usage: { input_tokens: 0, cache_read_input_tokens: 138_000, output_tokens: 10 } } })}\n`,
    [`${DIR}/agent-a1.meta.json`]: JSON.stringify({ agentType: 'opus-executor', description: 'verify:Crash' }),
  } })
  const asked: { id: string; placement?: string }[] = []
  on('ui.open', (_: unknown, e: { id: string; placement?: string }) => {
    asked.push({ id: e.id, placement: e.placement })
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: asked.slice(-1).map(a => ({ id: a.id, title: a.id, isShown: true, isFocused: false, isPlaced: true })) }))
  await start($)
  await $.command.run(cmd('agents on'))
  return { w, asked }
}
const texts = async (ui: Ui) => (await ui.findAll({ type: 'Text' })).map(t => t.text)

test('the small seat lists the running agent and holds nothing to press; the same pane expanded holds the switch', async ($, on) => {
  const { asked } = await boot($, on)
  await $.command.run(cmd('agents'))
  expect(asked).toEqual([{ id: 'brain-drain-agents', placement: 'widget' }])
  const small = (await $.ui.mount(seat('desktop', 'widget') as never)) as unknown as Ui
  expect(await small.findAll({ type: 'Button' })).toHaveLength(0)
  const said = await texts(small)
  expect(said).toContain('verify:Crash')
  expect(said).toContain('2m00s')
  expect(said).toContain('Expand for lanes or a list')
  await small.unmount()
  for (const placement of ['dock', 'full', 'inline']) {
    const full = (await $.ui.mount(seat('desktop', placement) as never)) as unknown as Ui
    expect((await full.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['agents-view-lanes', 'agents-view-list', 'agents-back'])
    await full.unmount()
  }
})

test('the switch changes the view, and a later session opens on the last one used', async ($, on) => {
  const { w } = await boot($, on)
  const ui = (await $.ui.mount(seat('desktop', 'dock') as never)) as unknown as Ui
  expect((await texts(ui)).some(t => /├─*┤┊$/.test(t))).toBe(true)
  expect((await texts(ui)).some(t => t.includes('in Bash'))).toBe(false)
  await ui.press({ key: 'agents-view-list' })
  expect((await texts(ui)).some(t => t.includes('in Bash'))).toBe(true)
  expect((w.store.get('prefs') as { agentsPaneView?: string }).agentsPaneView).toBe('list')
  await ui.press({ key: 'agents-view-lanes' })
  expect((w.store.get('prefs') as { agentsPaneView?: string }).agentsPaneView).toBe('lanes')
  await ui.unmount()
})

test('/drain agents list and lanes open the pane on that view and keep it', async ($, on) => {
  const { w, asked } = await boot($, on)
  for (const view of ['list', 'lanes']) {
    await $.command.run(cmd(`agents ${view}`))
    expect((w.store.get('prefs') as { agentsPaneView?: string }).agentsPaneView).toBe(view)
  }
  expect(asked.map(a => a.id)).toEqual(['brain-drain-agents', 'brain-drain-agents'])
  expect(((await $.command.run(cmd('agents table'))) as { text: string }).text).toMatch(/^Use \/drain agents on/)
})

test('a press on the switch keeps a setting another session changed since', async ($, on) => {
  const { w } = await boot($, on)
  w.store.set('prefs', { ...(w.store.get('prefs') as object), style: 'bars', agents: false })
  const ui = (await $.ui.mount(seat('desktop', 'dock') as never)) as unknown as Ui
  await ui.press({ key: 'agents-view-list' })
  expect(w.store.get('prefs')).toMatchObject({ agentsPaneView: 'list', style: 'bars', agents: false })
  // This session goes on as it was.
  expect((await texts(ui)).some(t => t.includes('in Bash'))).toBe(true)
  await ui.unmount()
})

test('the list draws each share as a slim bar: boxes off the terminal, a heavy line and a light one in it', async ($, on) => {
  // The agent has a share only once a window is known for its model: here the session's own.
  const breakdown = { rawMaxTokens: 400000, maxTokens: 400000, autocompactSource: 'experiment', autoCompactThreshold: 367000, isAutoCompactEnabled: true, totalTokens: 1, percentage: 1 }
  const { w } = await boot($, on, { notifyAsked: 1, prefs: { agentsPaneView: 'list' } }, { model: OPUS, breakdown })
  await w.clock.advance(5000)
  for (const surface of ['desktop', 'vscode', 'terminal'] as const) {
    const ui = (await $.ui.mount(seat(surface, surface === 'terminal' ? 'inline' : 'dock') as never)) as unknown as Ui
    const boxes = ((await ui.findAll({ type: 'Box' })) as unknown as { props: Record<string, unknown> }[]).filter(b => b.props.height === 0.3).map(b => b.props.width)
    expect(boxes).toEqual(surface === 'terminal' ? [] : [8, '35%'])
    const said = await texts(ui)
    expect(said.includes('━━━─────')).toBe(surface === 'terminal')
    expect(said.find(t => t.startsWith('35%'))).toContain('  in Bash  138k processed')
    expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['agents-view-lanes', 'agents-view-list', 'agents-back'])
    await ui.unmount()
  }
})

test('a stored view opens the pane on it', async ($, on) => {
  await boot($, on, { notifyAsked: 1, prefs: { agentsPaneView: 'list' } })
  const ui = (await $.ui.mount(seat('terminal', 'inline') as never)) as unknown as Ui
  expect((await texts(ui)).some(t => t.includes('in Bash'))).toBe(true)
  await ui.unmount()
})
