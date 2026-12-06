import { describe, expect, test } from 'claude-code/testing'
import type { TurnStepResult } from 'claude-code'
import * as notify from '../hooks/notify.ts'
import { settle, start, world } from './world.ts'
import type { WorldOptions } from './world.ts'

// MC-9297: a context level can be a token count (`300k`) as well as a percentage.
// A percentage is a share of the window the figure is measured against, which under
// a 400k compaction window (MC-9214) puts a 50% "close now" at 200k on a 1M model; a
// token level means the same tokens in every session. It fires at its level, capped at 20k under the
// session's own compaction point, and is never scaled.

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0)
const P = notify.LEVEL_PREFIX
const WIND_DOWN = P + notify.DEFAULT_TEXT['context:30']!
const CLOSE = P + notify.DEFAULT_TEXT['context:50']!
const PREFS = { style: 'bars', place: 'below', warnSeconds: 60, sound: false, agents: false }
const TOKENS = { on: true, context: [], contextTokens: [300000, 340000], v: 2 }
const store = (n: unknown) => ({ prefs: { ...PREFS, notify: n } })
// A 1M model compacting against the 400k window of an experiment: the point is 367k.
const B400 = { rawMaxTokens: 400000, maxTokens: 400000, autocompactSource: 'experiment', autoCompactThreshold: 367000, isAutoCompactEnabled: true, totalTokens: 1, percentage: 1 }
// A session that compacts at 167k.
const B200 = { ...B400, rawMaxTokens: 200000, maxTokens: 200000, autoCompactThreshold: 167000 }
const CMD = (args: string) => ({ command: 'drain', args, origin: { kind: 'composer' } as never, presentation: {} as never })
const SUMMARY = [{ role: 'user', text: 'the conversation so far', toolUses: [] }] as never
const ctx = (tokens: number) => ({ tokens, window: 1000000, percent: tokens / 10000 })

async function setup($: any, on: any, o: WorldOptions = {}) {
  const w = world(on, { now: NOW, context: ctx(50000), store: store(TOKENS), ...o })
  on('prompt.submit', ($2: unknown, e: { text: string; context?: string[] }) => ({ text: e.text, context: e.context }))
  on('tool.call', () => ({ result: { stdout: 'hi', stderr: '', interrupted: false } }))
  on('turn.step', async function* ($2: unknown, e: { turnId: string; index: number }): AsyncGenerator<never, TurnStepResult> {
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 2, output_tokens: 4, model: 'claude-opus-5-5', cache_read_input_tokens: 9000, cache_creation_input_tokens: 1000 } }
  })
  on('session.measure', ($2: unknown, e: { changed: never }) => ({ changed: e.changed }))
  await start($, true)
  await settle()
  return w
}

/** The setup question, answered as typed under Other. */
function answering(on: any, answer: string): void {
  on('tool.call', { tool: 'AskUserQuestion' }, ($2: unknown, e: { questions: { question: string }[] }) =>
    ({ result: { questions: e.questions, answers: { [e.questions[0]!.question]: answer } } }))
}

const submit = async ($: any) => ((await $.prompt.submit({ text: 'go', wait: false, origin: { kind: 'composer' } })) as { context?: string[] }).context ?? []
/** The words a note carries after its facts line; none when no note went. */
const words = async ($: any) => ((await submit($))[0] ?? '').split('\n').slice(1)
const saved = (w: { store: Map<string, unknown> }) => (w.store.get('prefs') as { notify?: Record<string, unknown> } | undefined)?.notify
const run = async ($: any, args: string) => ((await $.command.run(CMD(args))) as { text: string }).text

describe('the default levels: 300k and 340k', () => {
  test('with no levels stored, the defaults are the token levels 300k and 340k', () => {
    for (const stored of [undefined, {}, { on: true }, { on: true, v: 2 }]) {
      const n = notify.sanitize(stored)
      expect(n.context).toEqual([])
      expect(n.contextTokens).toEqual([300000, 340000])
    }
    // The words for the percentage stages stay, for users who set those levels themselves.
    for (const k of ['context:20', 'context:30', 'context:35', 'context:50', 'context:300k', 'context:340k']) expect(notify.DEFAULT_TEXT[k]).toBeDefined()
  })
  test('stored percentages alone stay exactly those, with no token levels added', () => {
    const n = notify.sanitize({ on: true, context: [20, 30, 35, 50], v: 2 })
    expect(n.context).toEqual([20, 30, 35, 50])
    expect(n.contextTokens).toEqual([])
    const f = notify.figures(ctx(360000), [], undefined, undefined, 967000)
    expect(notify.evaluate(f, n, [], 0).crossed).toEqual(['context:20', 'context:30', 'context:35'])
  })
  test('stored token levels alone stay exactly those', () => {
    expect(notify.sanitize({ context: [], contextTokens: [300000] })).toMatchObject({ context: [], contextTokens: [300000] })
    expect(notify.sanitize({ contextTokens: [250000] })).toMatchObject({ context: [], contextTokens: [250000] })
  })
  test('nothing stored: wind-down at 300k and close at 340k in a session that compacts at 367k of 400k, nothing at 200k', async ($, on) => {
    answering(on, 'On at 300K and 340K')
    const w = await setup($, on, { store: {}, breakdown: B400 })
    expect(saved(w)).toEqual({ on: true, v: 2 })
    w.context = ctx(200000)
    expect(await words($)).toEqual([])
    expect(await words($)).toEqual([])
    w.context = ctx(299000)
    expect(await words($)).toEqual([])
    w.context = ctx(300000)
    expect(await words($)).toEqual([WIND_DOWN])
    w.context = ctx(339000)
    expect(await submit($)).toEqual([])
    w.context = ctx(340000)
    expect(await words($)).toEqual([CLOSE])
  })
  test('nothing stored, a session that compacts at 167k: one note at 147k, the close words alone', async ($, on) => {
    const w = await setup($, on, { store: store({ on: true, v: 2 }), breakdown: B200 })
    await submit($)
    w.context = ctx(146000)
    expect(await words($)).toEqual([])
    w.context = ctx(147000)
    expect(await words($)).toEqual([CLOSE])
    w.context = ctx(150000)
    expect(await submit($)).toEqual([])
  })
  test('a session with stored percentages fires those and no token level', async ($, on) => {
    const w = await setup($, on, { store: store({ on: true, context: [20, 30, 35, 50], v: 2 }), breakdown: B400 })
    expect(await run($, 'notify')).toContain('context  20%, 30%, 35%, 50%\n')
    await submit($)
    // 80k of the 400k compaction window is 20%: the first percentage stage, with its words.
    w.context = ctx(80000)
    expect(await words($)).toEqual([P + notify.DEFAULT_TEXT['context:20']!])
  })
  test('context off stays off: no levels of either kind come back as defaults', async ($, on) => {
    const w = await setup($, on, { store: store({ on: true, v: 2 }), breakdown: B400 })
    await run($, 'notify context off')
    expect(saved(w)).toEqual({ on: true, context: [], v: 2 })
    expect(notify.sanitize(saved(w))).toMatchObject({ context: [], contextTokens: [] })
    expect(await run($, 'notify')).toContain('context  off')
    await submit($)
    w.context = ctx(345000)
    expect(await submit($)).toEqual([])
    // A new load reads the stored block the same way.
    await start($, true)
    await settle()
    expect(notify.sanitize(saved(w))).toMatchObject({ context: [], contextTokens: [] })
  })
})

describe('token levels in a session that compacts at 367k of a 400k window', () => {
  test('nothing at 200k, the wind-down words at 300k, the close words at 340k', async ($, on) => {
    const w = await setup($, on, { breakdown: B400 })
    w.context = ctx(200000)
    // The session's first note: the facts alone, no level crossed.
    expect(await words($)).toEqual([])
    expect(await words($)).toEqual([])
    w.context = ctx(300000)
    expect(await words($)).toEqual([WIND_DOWN])
    w.context = ctx(340000)
    expect(await words($)).toEqual([CLOSE])
  })
  test('both crossed together: the close words alone', async ($, on) => {
    const w = await setup($, on, { breakdown: B400 })
    await submit($)
    w.context = ctx(345000)
    expect(await words($)).toEqual([CLOSE])
  })
})

describe('the cap', () => {
  test('a session that compacts at 167k: the 340k level fires at 147k', async ($, on) => {
    const w = await setup($, on, { breakdown: B200 })
    await submit($)
    w.context = ctx(146000)
    expect(await words($)).toEqual([])
    w.context = ctx(147000)
    expect(await words($)).toEqual([CLOSE])
  })
  test('the level, or 20k under the point when that comes first; never scaled', () => {
    expect(notify.tokenThreshold(340000, 167000)).toBe(147000)
    expect(notify.tokenThreshold(300000, 367000)).toBe(300000)
    expect(notify.tokenThreshold(340000, 367000)).toBe(340000)
  })
  test('no compaction reading yet: the levels stand uncapped', async ($, on) => {
    expect(notify.tokenThreshold(340000, undefined)).toBe(340000)
    const f = notify.figures(ctx(330000), [], undefined, undefined, undefined)
    expect(f.context?.point).toBeUndefined()
    expect(notify.evaluate(f, notify.sanitize(TOKENS), [], 0).crossed).toEqual(['context:300k'])
    // A host with no breakdown: 147k crosses nothing, 340k crosses the close level.
    const w = await setup($, on)
    await submit($)
    w.context = ctx(147000)
    expect(await words($)).toEqual([])
    w.context = ctx(340000)
    expect(await words($)).toEqual([CLOSE])
  })
})

describe('BRAIN_DRAIN_NOTIFY gives the levels of both kinds', () => {
  test('percentages over saved token levels: only the percentages apply', async ($, on) => {
    const env = notify.parseEnv('{"context":[48]}').value
    expect(notify.effective(notify.sanitize(TOKENS), env)).toMatchObject({ context: [48], contextTokens: [] })
    const w = await setup($, on, { env: { BRAIN_DRAIN_NOTIFY: '{"context":[48],"text":{"context:48":"stop"}}' } })
    await submit($)
    w.context = ctx(345000)
    expect(await words($)).toEqual([])
    w.context = ctx(480000)
    expect(await words($)).toEqual([P + 'stop'])
  })
  test('token levels over saved percentages: only the token levels apply', async ($, on) => {
    const env = notify.parseEnv('{"context":["300k"]}').value
    expect(env).toMatchObject({ context: [], contextTokens: [300000] })
    expect(notify.effective(notify.sanitize({ context: [20, 30] }), env)).toMatchObject({ context: [], contextTokens: [300000] })
    const w = await setup($, on, { store: store({ on: true, context: [20, 30], v: 2 }), env: { BRAIN_DRAIN_NOTIFY: '{"context":["300k"]}' } })
    await submit($)
    w.context = ctx(299000)
    expect(await words($)).toEqual([])
    w.context = ctx(300000)
    expect(await words($)).toEqual([WIND_DOWN])
  })
  // MC-9348: a launcher that wants one note just before compaction, and no other
  // context level, sends one level above any compaction point and lets the cap place it.
  test('one level above any point fires once, 20k under the point; with no point it never fires', async ($, on) => {
    const ENV = '{"context":["10000k"],"text":{"context:10000k":"compaction is near"}}'
    expect(notify.parseEnv(ENV).value).toMatchObject({ context: [], contextTokens: [10000000], text: { 'context:10000k': 'compaction is near' } })
    // 1000k works the same while no point passes 1,020,000.
    expect(notify.tokenThreshold(1000000, 967000)).toBe(947000)
    expect(notify.tokenThreshold(10000000, 967000)).toBe(947000)
    expect(notify.tokenThreshold(10000000, undefined)).toBe(10000000)
    const w = await setup($, on, { breakdown: B400, env: { BRAIN_DRAIN_NOTIFY: ENV } })
    await submit($)
    // The defaults 300k and 340k are replaced: nothing until 20k under the 367k point.
    w.context = ctx(346000)
    expect(await words($)).toEqual([])
    w.context = ctx(347000)
    expect(await words($)).toEqual([P + 'compaction is near'])
    w.context = ctx(360000)
    expect(await submit($)).toEqual([])
    // After a compaction (no context figure) the level is armed again.
    const f = notify.figures({ window: 1000000 }, [], undefined, undefined, 367000)
    expect(notify.evaluate(f, notify.effective(notify.sanitize(TOKENS), notify.parseEnv(ENV).value), ['context:10000k'], 0).fired).toEqual([])
  })
  test('one level above any point, on a host with no breakdown: no note at any figure', async ($, on) => {
    const w = await setup($, on, { env: { BRAIN_DRAIN_NOTIFY: '{"context":["10000k"],"text":{"context:10000k":"compaction is near"}}' } })
    await submit($)
    w.context = ctx(990000)
    expect(await words($)).toEqual([])
  })
  test('a bad level is an error and the saved settings stand', () => {
    expect(notify.parseEnv('{"context":["300x"]}').error).toContain('"context"')
    expect(notify.parseEnv('{"context":["0k"]}').error).toContain('"context"')
    expect(notify.parseEnv('{"context":[30, "300k"]}').value).toMatchObject({ context: [30], contextTokens: [300000] })
  })
})

describe('/drain notify context', () => {
  test('token levels replace the percentages; percentages replace the token levels; mixed; off', async ($, on) => {
    const w = await setup($, on, { store: store({ on: true, v: 2 }) })
    expect(await run($, 'notify context 300k 340k')).toContain('context thresholds: 300k, 340k.')
    expect(saved(w)).toMatchObject({ context: [], contextTokens: [300000, 340000] })
    expect(notify.sanitize(saved(w)).context).toEqual([])
    const shown = await run($, 'notify')
    expect(shown).toContain('context  300k, 340k (each capped at 20k under where this session compacts)')
    expect(shown).toContain('context 300k: ' + notify.DEFAULT_TEXT['context:30'])
    await run($, 'notify context 20 30')
    expect(saved(w)).toMatchObject({ context: [20, 30] })
    expect(saved(w)).not.toHaveProperty('contextTokens')
    expect(await run($, 'notify context 340k 30 300K')).toContain('context thresholds: 30%, 300k, 340k.')
    expect(saved(w)).toMatchObject({ context: [30], contextTokens: [300000, 340000] })
    expect(await run($, 'notify')).toContain('context  30%, 300k, 340k (token levels each capped at 20k under')
    await run($, 'notify context off')
    expect(saved(w)).toMatchObject({ context: [] })
    expect(saved(w)).not.toHaveProperty('contextTokens')
    expect(notify.sanitize(saved(w))).toMatchObject({ context: [], contextTokens: [] })
  })
  test('a bad value: a clear error, nothing saved', async ($, on) => {
    const w = await setup($, on)
    for (const bad of ['300x', '0k', '101', '-5k']) {
      const r = await run($, `notify context 300k ${bad}`)
      expect(r).toContain(`"${bad}" is not a level.`)
      expect(saved(w)).toEqual(TOKENS)
    }
    expect(await run($, 'notify context')).toContain('Give up to ten levels')
    expect(saved(w)).toEqual(TOKENS)
  })
  test('words for a token level', async ($, on) => {
    const w = await setup($, on)
    expect(await run($, 'notify text context 300k "save your work"')).toBe('When context 300k fires, the note adds: save your work')
    expect((saved(w) as { text: Record<string, string> }).text).toEqual({ 'context:300k': 'save your work' })
    expect(await run($, 'notify text context 310k "x"')).toContain('(No context 310k threshold is set yet.)')
  })
})

describe('the pieces', () => {
  test('levelsFrom reads token levels', () => {
    expect(notify.levelsFrom('300k 340k')).toEqual({ context: [], contextTokens: [300000, 340000] })
    expect(notify.levelsFrom('30, 300k and 340K')).toEqual({ context: [30], contextTokens: [300000, 340000] })
    expect(notify.levelsFrom('0k')).toBeUndefined()
    expect(notify.levelsFrom('kick off')).toBeUndefined()
  })
  test('the setup answer can be token levels', async ($, on) => {
    answering(on, '300k 340k')
    const w = await setup($, on, { store: {} })
    expect(saved(w)).toEqual({ on: true, context: [], contextTokens: [300000, 340000], v: 2 })
    expect(w.toasts.at(-1)).toContain('Context notice on at 300k, 340k.')
  })
  test('text keys for token levels', () => {
    expect(notify.isTextKey('context:300k')).toBe(true)
    expect(notify.isTextKey('context:300.5k')).toBe(true)
    expect(notify.isTextKey('5h:300k')).toBe(false)
    expect(notify.isTextKey('context:k')).toBe(false)
    // Written another way, the key is stored the way the mod looks it up.
    expect(notify.storedText({ text: { 'context:300.0k': 'a' } })).toEqual({ 'context:300k': 'a' })
  })
  test('noticeText picks the level that fires at the most tokens, of either kind', () => {
    const n = notify.sanitize({ context: [30], contextTokens: [300000, 340000] })
    // 30% of a 400k window is 120k: under the token levels.
    const f400 = notify.figures(ctx(345000), [], undefined, 400000, 367000)
    expect(notify.noticeText(f400, n, ['context:30', 'context:300k', 'context:340k'], 0).split('\n').slice(1)).toEqual([CLOSE])
    // 30% of 1M is 300k, as high as the 300k level; 340k is higher still.
    const f1m = notify.figures(ctx(345000), [], undefined, undefined, 967000)
    expect(notify.noticeText(f1m, n, ['context:30', 'context:300k'], 0).split('\n').slice(1)).toEqual([WIND_DOWN])
    // A percentage above a token level wins: 50% of 1M is 500k.
    const m = notify.sanitize({ context: [50], contextTokens: [300000] })
    expect(notify.noticeText(notify.figures(ctx(510000), [], undefined, undefined, 967000), m, ['context:300k', 'context:50'], 0).split('\n').slice(1)).toEqual([CLOSE])
  })
})

test('a compaction clears the token levels too', async ($, on) => {
  on('session.compact', () => ({ messages: SUMMARY }))
  const w = await setup($, on)
  await submit($)
  w.context = ctx(345000)
  expect(await words($)).toEqual([CLOSE])
  expect(await submit($)).toEqual([])
  await $.session.compact({ trigger: 'auto', messages: SUMMARY })
  // The compaction summary went over 345k again: told again, words and all.
  w.context = ctx(345000)
  expect(await words($)).toEqual([CLOSE])
})
