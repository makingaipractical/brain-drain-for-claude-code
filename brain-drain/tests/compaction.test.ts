import { describe, expect, test } from 'claude-code/testing'
import * as core from '../hooks/core.ts'
import * as notify from '../hooks/notify.ts'
import type { DrainReading } from '../types'
import { start, world, settle, SID } from './world.ts'

// MC-9214: a session can compact against a window smaller than the model's (the desktop
// app showed 191k of 400k while Brain Drain showed 19% of 1M). The band then shows the
// share of the compaction window first, coloured by it, with the model figure beside it.
// used_percentage in the session file stays tokens over the model's window.

const NOW = 2_000_000_000
const COMP = { window: 400000, threshold: 367000, source: 'model-default' }
const base: DrainReading = {
  ...core.emptyReading(3600, 'transcript'),
  percent: 19, tokens: 191300, window: 1000000,
  rateLimits: [{ kind: 'five_hour', pct: 26 }, { kind: 'seven_day', pct: 81 }],
  model: 'claude-fable-5-2', effort: 'medium', lastApiS: NOW - 2, observed: true,
  compaction: COMP,
}
const view = (r: Partial<DrainReading> = {}) => core.makeView({ ...base, ...r }, NOW, false)
const BREAKDOWN = { rawMaxTokens: 400000, maxTokens: 400000, autocompactSource: 'model-default', autoCompactThreshold: 367000, isAutoCompactEnabled: true, totalTokens: 188000, percentage: 47 }

describe('reading the compaction window', () => {
  test('a breakdown with auto-compaction on gives the window, the threshold and the source', () => {
    expect(core.compactionFrom(BREAKDOWN)).toEqual(COMP)
  })
  test('no breakdown, auto-compaction off, or no usable window gives nothing', () => {
    expect(core.compactionFrom(undefined)).toBeUndefined()
    expect(core.compactionFrom({ ...BREAKDOWN, isAutoCompactEnabled: false })).toBeUndefined()
    expect(core.compactionFrom({ ...BREAKDOWN, rawMaxTokens: 0 })).toBeUndefined()
    expect(core.compactionFrom({ ...BREAKDOWN, rawMaxTokens: 'x' })).toBeUndefined()
  })
  test('a missing threshold leaves only the threshold out', () => {
    expect(core.compactionFrom({ ...BREAKDOWN, autoCompactThreshold: undefined })).toEqual({ window: 400000, source: 'model-default' })
  })
  test('the share comes from the main figure\'s tokens, not the breakdown\'s estimate', () => {
    expect(core.compactionPct(base)).toBe(48)
    // No tokens held yet (a restored file): the model figure is scaled.
    expect(core.compactionPct({ ...base, tokens: undefined })).toBe(48)
    expect(core.compactionPct({ ...base, compaction: undefined })).toBeUndefined()
  })
})

describe('the band with a smaller compaction window', () => {
  test('every style leads with the compaction share and keeps the model figure where it has room', () => {
    expect(core.styleText('minimal', view())).toBe('🧠 48% of 400k · 19% of 1M │ ◷ 59:58 │ 5h 26% · wk 81% │ fable·medium')
    expect(core.styleText('bars', view())).toBe('ctx ▰▰▰▰▰▱▱▱▱▱ 48% of 400k · 19% of 1M │ cache ▰▰▰▰▰▰▰▰▰▰ 59:58 │ 5h ▰▱▱▱▱ 26%  wk ▰▰▰▰▱ 81% │ fable·medium')
    expect(core.styleText('gauge', view())).toBe('E ━━━━━━━━◆─────── F 52% left of 400k │ ◷ 59:58 │ 5h 26% · wk 81% │ fable·medium')
    expect(core.styleText('compact', view())).toBe('🧠48% ◷59:58 5h26 wk81')
    expect(core.styleText('line', view())).toBe('🧠 48% of 400k · 19% of 1M · cache 59:58 · 5h 26% · wk 81% · fable·medium')
  })
  test('the colours follow the compaction window: yellow and red before a compaction', () => {
    // 260k tokens: 26% of 1M would be green; 65% of 400k is yellow.
    const warn = core.renderRows('minimal', view({ tokens: 260000, percent: 26 }))[0]!
    expect(warn.find(s => s.text === '65%')?.color).toBe(core.WARN)
    // 330k: 83% of 400k is red, still below the 367k threshold.
    const bad = core.renderRows('minimal', view({ tokens: 330000, percent: 33 }))[0]!
    expect(bad.find(s => s.text === '83%')?.color).toBe(core.BAD)
    expect(bad.find(s => s.text === ' of 400k · 33% of 1M')?.dim).toBe(true)
  })
  test('on a narrow terminal the model figure goes before the window label', () => {
    const v = view()
    const noReset = '🧠 48% of 400k · 19% of 1M │ ◷ 59:58 │ 5h 26% · wk 81%'
    const short = '🧠 48% of 400k │ ◷ 59:58 │ 5h 26% · wk 81%'
    const bare = '🧠 48% │ ◷ 59:58 │ 5h 26% · wk 81%'
    expect(core.plain(core.renderRows('minimal', v, core.cellWidth(noReset))[0]!)).toBe(noReset)
    expect(core.plain(core.renderRows('minimal', v, core.cellWidth(noReset) - 1)[0]!)).toBe(short)
    expect(core.plain(core.renderRows('minimal', v, core.cellWidth(short) - 1)[0]!)).toBe(bare)
  })
  test('a held figure after a compaction is marked on both numbers', () => {
    expect(core.styleText('line', view({ unknown: true }))).toMatch(/^🧠 ~48% of 400k · ~19% of 1M · /)
  })
})

describe('when the band stays as it was', () => {
  const today = '🧠 19% of 1M │ ◷ 59:58 │ 5h 26% · wk 81% │ fable·medium'
  test('a compaction window as large as the model\'s draws nothing new', () => {
    expect(core.styleText('minimal', view({ compaction: { window: 1000000, threshold: 967000, source: 'model-default' } }))).toBe(today)
  })
  test('no compaction window read draws nothing new', () => {
    expect(core.styleText('minimal', view({ compaction: undefined }))).toBe(today)
  })
  test('no figure yet: no label and no compaction share', () => {
    expect(core.styleText('minimal', view({ tokens: undefined, percent: undefined, lastApiS: undefined, rateLimits: [] }))).toBe('🧠 –% │ fable·medium')
  })
})

describe('the session file', () => {
  const ids = { sessionId: SID, cwd: '/w', projectDir: '/w' }
  test('used_percentage stays the model-window figure; the compaction figures are new fields', () => {
    const f = core.sessionFile(base, ids, NOW)
    expect(f).toMatchObject({ used_percentage: 19, context_window_size: 1000000, compaction_window_size: 400000, compaction_threshold: 367000, compaction_window_source: 'model-default', compaction_used_percentage: 48 })
  })
  test('an equal window is written too, so a reader can always prefer the new field', () => {
    const f = core.sessionFile({ ...base, compaction: { window: 1000000, threshold: 967000, source: 'model-default' } }, ids, NOW)
    expect(f).toMatchObject({ used_percentage: 19, compaction_window_size: 1000000, compaction_used_percentage: 19 })
  })
  test('no compaction window read: no new field at all', () => {
    const f = core.sessionFile({ ...base, compaction: undefined }, ids, NOW)
    expect(Object.keys(f).filter(k => k.startsWith('compaction'))).toEqual([])
  })
  test('a resumed session reads its compaction window back from its file', () => {
    const r = core.readingFromFile(core.sessionFile(base, ids, NOW), 300, 'default')
    expect(r?.compaction).toEqual(COMP)
  })
})

describe('the hook reads it', () => {
  const ctx = { tokens: 191300, window: 1000000, percent: 19 }
  const file = (w: ReturnType<typeof world>) => JSON.parse(w.files.get(`/h/.claude/fuel-gauge/${SID}.json`)!)

  test('at start and on a measure, the file carries the compaction window', async ($, on) => {
    const w = world(on, { context: ctx, breakdown: BREAKDOWN })
    await start($)
    await settle()
    expect(file(w)).toMatchObject({ used_percentage: 19, compaction_window_size: 400000, compaction_used_percentage: 48, compaction_window_source: 'model-default' })
  })

  test('a measure within a minute does not ask again; after a minute it does', async ($, on) => {
    const w = world(on, { context: ctx, breakdown: BREAKDOWN })
    on('session.measure', ($2, e) => ({ changed: e.changed }))
    await start($)
    await settle()
    const after = w.breakdownCalls
    const measure = () => $.session.measure({ context: w.context, rateLimits: w.rateLimits, cost: { usd: 0 }, changed: ['context'] as never })
    await measure()
    await settle()
    expect(w.breakdownCalls).toBe(after)
    await w.clock.advance(61_000)
    w.breakdown = { ...BREAKDOWN, rawMaxTokens: 500000, maxTokens: 500000, autocompactSource: 'settings', autoCompactThreshold: 467000 }
    await measure()
    await settle()
    expect(w.breakdownCalls).toBe(after + 1)
    expect(file(w)).toMatchObject({ compaction_window_size: 500000, compaction_window_source: 'settings', compaction_used_percentage: 38 })
  })

  test('a failing breakdown call leaves the file as it was before MC-9214', async ($, on) => {
    const w = world(on, { context: ctx, breakdown: 'throw' })
    await start($)
    await settle()
    const f = file(w)
    expect(f.used_percentage).toBe(19)
    expect(Object.keys(f).filter(k => k.startsWith('compaction'))).toEqual([])
  })

  test('no breakdown in the answer (a host without one) leaves the file as it was', async ($, on) => {
    const w = world(on, { context: ctx })
    await start($)
    await settle()
    expect(Object.keys(file(w)).filter(k => k.startsWith('compaction'))).toEqual([])
  })
})

describe('the self-notice counts against the compaction window', () => {
  const ctx = { tokens: 191300, window: 1000000, percent: 19 }
  test('a smaller compaction window gives the share of it, and the model figure beside it', () => {
    const f = notify.figures(ctx, [], undefined, 400000)
    expect(f.context?.window).toBe(400000)
    expect(Math.round(f.context!.pct)).toBe(48)
    expect(f.context?.full).toEqual({ pct: 19, window: 1000000 })
  })
  test('an equal window, or none, gives the figure as before', () => {
    expect(notify.figures(ctx, [], undefined, 1000000).context).toEqual({ pct: 19, tokens: 191300, window: 1000000 })
    expect(notify.figures(ctx, []).context).toEqual({ pct: 19, tokens: 191300, window: 1000000 })
  })
  test('the line says which window the percentage is of', () => {
    const line = notify.factsLine(notify.figures(ctx, [], undefined, 400000), notify.DEFAULT_NOTIFY, NOW)
    expect(line).toContain("context 48% of the 400k compaction window (191k; 19% of the model's 1M)")
    expect(notify.factsLine(notify.figures(ctx, []), notify.DEFAULT_NOTIFY, NOW)).toContain('context 19% (191k of 1M)')
  })
  test('the stages cross on the compaction share: 35% of 400k crosses three, 14% of 1M crosses none', () => {
    const f = notify.figures({ tokens: 140000, window: 1000000, percent: 14 }, [], undefined, 400000)
    // Percentage levels set by the user; the defaults are token levels since MC-9297.
    const pct = notify.sanitize({ context: [20, 30, 35, 50] })
    expect(notify.evaluate(f, pct, [], NOW).crossed).toEqual(['context:20', 'context:30', 'context:35'])
    const old = notify.figures({ tokens: 140000, window: 1000000, percent: 14 }, [])
    expect(notify.evaluate(old, pct, [], NOW).crossed).toEqual([])
  })
})

// MC-9217: CLAUDE_AUTOCOMPACT_PCT_OVERRIDE moves the point where a session compacts,
// and the breakdown's threshold never carries it. A session started with 50 on a 1M model
// compacts at 490,000 (Claude Code 2.1.334: the share of the window less the 20,000
// output reserve), while the breakdown says 967,000.

const ONE_M = { window: 1000000, threshold: 967000, source: 'model-default' }
const AWAY = { ...ONE_M, pctOverride: 50 }
// The breakdown of a 1M session, as Claude Code reports it. Kept as a constant:
// written inline, `maxTokens` (which compactionFrom never reads) fails the type check.
const BREAKDOWN_1M = { ...BREAKDOWN, rawMaxTokens: 1000000, maxTokens: 1000000, autoCompactThreshold: 967000 }

describe('the real compaction point', () => {
  test('the override is taken as Claude Code takes it', () => {
    expect(core.overridePct('50')).toBe(50)
    expect(core.overridePct('35.5')).toBe(35.5)
    expect(core.overridePct('100')).toBe(100)
    for (const bad of [undefined, '', '0', '-5', '101', 'x']) expect(core.overridePct(bad)).toBeUndefined()
  })
  test('a breakdown read with an override carries it; without, nothing is added', () => {
    expect(core.compactionFrom(BREAKDOWN_1M, '50')).toEqual(AWAY)
    expect(core.compactionFrom(BREAKDOWN, 'nonsense')).toEqual(COMP)
  })
  test('without an override the point is the threshold', () => {
    expect(core.compactionPoint(ONE_M, 1000000)).toBe(967000)
    expect(core.compactionPoint(COMP, 1000000)).toBe(367000)
    expect(core.compactionPoint(undefined)).toBeUndefined()
  })
  test('with one, the share of the window less the reserve, never past the threshold', () => {
    expect(core.compactionPoint(AWAY, 1000000)).toBe(490000)
    expect(core.compactionPoint({ ...ONE_M, pctOverride: 35 }, 1000000)).toBe(343000)
    expect(core.compactionPoint({ ...ONE_M, pctOverride: 100 }, 1000000)).toBe(967000)
    expect(core.compactionPoint({ ...COMP, pctOverride: 50 }, 1000000)).toBe(190000)
  })
  test('a window from an experiment takes the share of the model\'s whole window', () => {
    const exp = { window: 400000, threshold: 367000, source: 'experiment', pctOverride: 50 }
    expect(core.compactionPoint(exp, 1000000)).toBe(367000)
    expect(core.compactionPoint({ ...exp, pctOverride: 30 }, 1000000)).toBe(294000)
  })
  test('no threshold read: the reserve is taken at its 20,000 cap', () => {
    expect(core.compactionPoint({ window: 1000000, source: 'x', pctOverride: 50 }, 1000000)).toBe(490000)
  })
})

describe('the band with an override', () => {
  const away = (r: Partial<DrainReading> = {}) => view({ compaction: AWAY, model: 'claude-opus-5-5', percent: 30, tokens: 300000, ...r })
  test('it measures against the compaction point and keeps the model figure beside it', () => {
    expect(core.styleText('minimal', away())).toBe('🧠 61% of 490k · 30% of 1M │ ◷ 59:58 │ 5h 26% · wk 81% │ opus·medium')
    expect(core.styleText('gauge', away())).toMatch(/ F 39% left of 490k │ /)
  })
  test('the colours turn before the compaction: 400k of 1M is red at 82% of 490k', () => {
    const row = core.renderRows('minimal', away({ tokens: 400000, percent: 40 }))[0]!
    expect(row.find(s => s.text === '82%')?.color).toBe(core.BAD)
  })
  test('with a smaller window too, the lower point wins', () => {
    expect(core.styleText('minimal', view({ compaction: { ...COMP, pctOverride: 50 } }))).toMatch(/^🧠 101% of 190k · 19% of 1M/)
  })
  test('an override that leaves the threshold where it was draws the band as before', () => {
    expect(core.styleText('minimal', view({ compaction: { ...ONE_M, pctOverride: 100 } }))).toBe('🧠 19% of 1M │ ◷ 59:58 │ 5h 26% · wk 81% │ fable·medium')
    expect(core.styleText('minimal', view({ compaction: { ...COMP, source: 'experiment', pctOverride: 50 } }))).toMatch(/^🧠 48% of 400k · 19% of 1M/)
  })
})

describe('the session file with an override', () => {
  const ids = { sessionId: SID, cwd: '/w', projectDir: '/w' }
  test('the override and the point are new fields; the existing ones stay as they were', () => {
    const f = core.sessionFile({ ...base, percent: 30, tokens: 300000, compaction: AWAY }, ids, NOW)
    expect(f).toMatchObject({ used_percentage: 30, compaction_window_size: 1000000, compaction_threshold: 967000, compaction_used_percentage: 30, autocompact_pct_override: 50, compaction_point: 490000, compaction_point_used_percentage: 61 })
  })
  test('without an override the point is the threshold and no override field is written', () => {
    const f = core.sessionFile(base, ids, NOW)
    expect(f).toMatchObject({ compaction_point: 367000, compaction_point_used_percentage: 52 })
    expect(f).not.toHaveProperty('autocompact_pct_override')
  })
  test('a resumed session reads the override back', () => {
    const r = core.readingFromFile(core.sessionFile({ ...base, compaction: AWAY }, ids, NOW), 300, 'default')
    expect(r?.compaction).toEqual(AWAY)
  })
})

describe('the hook reads the override', () => {
  const ctx = { tokens: 300000, window: 1000000, percent: 30 }
  const B1M = { ...BREAKDOWN, rawMaxTokens: 1000000, maxTokens: 1000000, autoCompactThreshold: 967000 }
  const file = (w: ReturnType<typeof world>) => JSON.parse(w.files.get(`/h/.claude/fuel-gauge/${SID}.json`)!)
  test('with CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=50 the file names the point at 490,000', async ($, on) => {
    const w = world(on, { context: ctx, breakdown: B1M, env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '50' } })
    await start($)
    await settle()
    expect(file(w)).toMatchObject({ compaction_threshold: 967000, autocompact_pct_override: 50, compaction_point: 490000, compaction_point_used_percentage: 61 })
  })
  test('without it, the point is the threshold', async ($, on) => {
    const w = world(on, { context: ctx, breakdown: B1M })
    await start($)
    await settle()
    expect(file(w)).toMatchObject({ compaction_point: 967000, compaction_point_used_percentage: 31 })
    expect(file(w)).not.toHaveProperty('autocompact_pct_override')
  })
})
