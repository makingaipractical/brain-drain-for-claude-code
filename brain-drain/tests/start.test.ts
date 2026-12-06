// Claude Code 2.1.334 can fire a plugin's session.start twice, when the plugin
// finishes loading after the session started (MC-9259). setup() runs once per
// load, so a second session.start starts no second tick.
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { settle, start, world } from './world.ts'
import type { World } from './world.ts'

const STEP_USAGE = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 300000, cache_creation_input_tokens: 12000, model: 'claude-opus-5-5' }

function host(on: On): World {
  const w = world(on)
  on('turn.step', async function* ($2: unknown, e: { turnId: string; index: number }) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: STEP_USAGE } as never
  })
  return w
}

async function step($: Engine): Promise<void> {
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 1 })) { /* drain */ }
  await settle()
}

/** Redraws in one second of the mock clock: the mock answers clock.every itself, so the ticks are counted by what they do. */
async function redrawsPerSecond(w: World): Promise<number> {
  const n = w.invalidates
  await w.clock.advance(1000)
  return w.invalidates - n
}

test('a second session.start starts no second tick', async ($, on) => {
  const w = host(on)
  await start($)
  await step($)
  const once = await redrawsPerSecond(w)
  expect(once).toBeGreaterThan(0)
  await start($)
  await step($)
  expect(await redrawsPerSecond(w)).toBe(once)
})

test('a second session.start does not seed the session again: the gauge keeps drawing before the next request', async ($, on) => {
  const w = host(on)
  await start($)
  await step($)
  const once = await redrawsPerSecond(w)
  await start($)
  await settle()
  expect(await redrawsPerSecond(w)).toBe(once)
})
