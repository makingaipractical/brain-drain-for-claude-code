import { describe, expect, test } from 'claude-code/testing'
import * as children from '../hooks/children.ts'
import { HOME, LEGAL_CHECK_PATH, ROOT, SID, settle, start, transcript, world } from './world.ts'

// MC-7061: a Claude Code started from a session's Bash call announces itself to that session.
const PARENT = 'feedface-1111-2222-3333-444444444444'
const CHILD = 'c0ffee00-5555-6666-7777-888888888888'
const DIR = `${HOME}/.claude/${children.CHILDREN_DIR}`

describe('children, pure', () => {
  test('a parent is the inherited session id, never the session itself or junk', () => {
    expect(children.parentOf(PARENT, SID)).toBe(PARENT)
    expect(children.parentOf(SID, SID)).toBeUndefined()
    expect(children.parentOf(undefined, SID)).toBeUndefined()
    expect(children.parentOf('../../etc', SID)).toBeUndefined()
  })

  test('a record parses only whole, and a bad pid is dropped', () => {
    const rec = { v: 1, parent: PARENT, session: CHILD, startedAt: 5, root: '/a', cwd: '/a', interactive: false, pid: 4242 }
    expect(children.parseRecord(rec)).toEqual(rec)
    expect(children.parseRecord({ ...rec, pid: 1 })).toEqual({ ...rec, pid: undefined } as never)
    expect(children.parseRecord({ ...rec, v: 2 })).toBeUndefined()
    expect(children.parseRecord({ ...rec, parent: 7 })).toBeUndefined()
  })

  test('a record keeps the child\'s configuration folder only as a plain absolute path (MC-8313)', () => {
    const rec = { v: 1, parent: PARENT, session: CHILD, startedAt: 5, root: '/a', cwd: '/a', interactive: false, pid: 4242 }
    expect(children.parseRecord({ ...rec, configDir: '/alt/.claude-other/' })?.configDir).toBe('/alt/.claude-other')
    expect(children.parseRecord({ ...rec, configDir: 'relative/dir' })?.configDir).toBeUndefined()
    expect(children.parseRecord({ ...rec, configDir: '/alt/../etc' })?.configDir).toBeUndefined()
    expect(children.parseRecord({ ...rec, configDir: '/alt\nx' })?.configDir).toBeUndefined()
    expect(children.parseRecord({ ...rec, configDir: '/' })?.configDir).toBeUndefined()
  })

  test('the process record is looked for under the child\'s configuration folder first, then the home folder', () => {
    expect(children.processRecordPaths('/h', {}, 77)).toEqual(['/h/.claude/sessions/77.json'])
    expect(children.processRecordPaths('/h', { configDir: '/alt/c' }, 77)).toEqual(['/alt/c/sessions/77.json', '/h/.claude/sessions/77.json'])
    expect(children.processRecordPaths('/h', { configDir: '/h/.claude' }, 77)).toEqual(['/h/.claude/sessions/77.json'])
    // A configuration folder on a mounted volume is never opened (the legal rule).
    expect(children.processRecordPaths('/h', { configDir: '/Volumes/Disk/c' }, 77)).toEqual(['/h/.claude/sessions/77.json'])
    // In other spellings too: letter case, doubled slashes, `.` parts.
    for (const spelled of ['/volumes/Disk/c', '//Volumes/Disk/c', '/./Volumes/Disk/c', '/VOLUMES//Disk/./c/']) {
      const rec = children.parseRecord({ v: 1, parent: 'p', session: 's', startedAt: 1, root: '/r', cwd: '/r', configDir: spelled })
      expect(children.processRecordPaths('/h', rec!, 77)).toEqual(['/h/.claude/sessions/77.json'])
      expect(children.processRecordPaths('/h', { configDir: spelled }, 77)).toEqual(['/h/.claude/sessions/77.json'])
    }
    expect(children.parseRecord({ v: 1, parent: 'p', session: 's', startedAt: 1, root: '/r', cwd: '/r', configDir: '//alt/./c/' })?.configDir).toBe('/alt/c')
  })

  test('the legal rule: any mounted volume is refused; a marker is looked for up to the home folder', () => {
    expect(children.onVolume('/Volumes/Anything/x')).toBe(true)
    expect(children.onVolume('/Users/me/x')).toBe(false)
    expect(children.onVolume('/volumes/Anything')).toBe(true)
    expect(children.onVolume('//Volumes')).toBe(true)
    expect(children.onVolume('/./Volumes/x')).toBe(true)
    expect(children.onVolume('/VolumesX/x')).toBe(false)
    expect(children.onVolume('/System/Volumes/Data/Volumes/Disk')).toBe(true)
    expect(children.onVolume('/system/volumes/data/volumes')).toBe(true)
    expect(children.onVolume('/System/Volumes/Data/Users/me')).toBe(false)
    expect(children.onVolume('/work/../Volumes/Disk')).toBe(true)
    // A path that passes through a drive counts, wherever it ends: the folders above it are listed.
    expect(children.onVolume('/Volumes/../work')).toBe(true)
    expect(children.onVolume('/Volumes/D/../../work')).toBe(true)
    expect(children.onVolume('/a/../Volumes/D/../../work')).toBe(true)
    expect(children.onVolume('/work/a/../b')).toBe(false)
    expect(children.onVolume('/')).toBe(false)
    expect(children.onVolume('')).toBe(false)
    expect(children.plainPath('/a//b/./c/')).toBe('/a/b/c')
    expect(children.plainPath('/')).toBe('/')
    expect(children.ancestors('/h/a/b', '/h')).toEqual(['/h/a/b', '/h/a'])
    expect(children.ancestors('/work/proj', '/h')).toEqual(['/work/proj', '/work'])
  })

  test('the legal check clears a folder only on exit 0 and an `open` line for each folder (MC-7401)', () => {
    expect(children.legalCheckClears(0, 'open   /a\nopen   /b\n', 2)).toBe(true)
    expect(children.legalCheckClears(0, 'open   /a\nLEGAL  /b\n', 2)).toBe(false)
    expect(children.legalCheckClears(0, 'open   /a\n', 2)).toBe(false)
    expect(children.legalCheckClears(1, 'open   /a\n', 1)).toBe(false)
    expect(children.legalCheckClears(0, '', 1)).toBe(false)
    expect(children.legalCheckClears(0, 'opened /a\n', 1)).toBe(false)
    expect(`${HOME}/.claude/${children.LEGAL_CHECK}`).toBe(LEGAL_CHECK_PATH)
  })

  test('where the child\'s transcript may be, its label, its run time', () => {
    const rec = { v: 1 as const, parent: PARENT, session: CHILD, startedAt: 0, root: '/a_b', cwd: '/a_b/c', interactive: false }
    expect(children.transcriptCandidates('/h/.claude/projects', rec)).toEqual([
      `/h/.claude/projects/-a-b/${CHILD}.jsonl`, `/h/.claude/projects/-a-b-c/${CHILD}.jsonl`,
    ])
    expect(children.childLabel(rec, undefined)).toBe('claude -p')
    expect(children.childLabel({ ...rec, interactive: true }, undefined)).toBe('claude')
    expect(children.childLabel(rec, 'helper-run')).toBe('helper-run')
    expect([45, 720, 3900].map(children.fmtRun)).toEqual(['45s', '12m', '1h05'])
  })
})

const USER = JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } })
const asst = (id: string, read: number, out: number) => JSON.stringify({
  type: 'assistant', effort: 'low',
  message: { id, model: 'claude-haiku-5-5', usage: { input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: read, output_tokens: out } },
})
const HINT = { plugin: 'brain-drain', component: 'PromptHint' as const, surface: 'terminal' as const, props: { isDraft: false, isWorking: false, hint: '? for shortcuts' } }
const cmd = (args: string) => ({ command: 'drain', args, origin: { kind: 'composer' } as never, presentation: {} as never })
async function ourRows(ui: { findAll: (q: { type: string }) => Promise<{ text: string; props: Record<string, unknown> }[]> }) {
  return (await ui.findAll({ type: 'Text' })).filter(t => t.props.wrap === 'truncate-end').map(t => t.text)
}

test('a session started from another session\'s Bash call writes one record naming its parent', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT } })
  await start($)
  const rec = JSON.parse(w.files.get(`${DIR}/${SID}.json`)!)
  expect(rec).toMatchObject({ v: 1, parent: PARENT, session: SID, pid: 4242, root: ROOT, cwd: ROOT })
})

test('a started session under CLAUDE_CONFIG_DIR names that folder in its record (MC-8313)', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT, CLAUDE_CONFIG_DIR: '/alt/.claude-other/' } })
  await start($)
  const rec = JSON.parse(w.files.get(`${DIR}/${SID}.json`)!)
  expect(rec.configDir).toBe('/alt/.claude-other')
})

test('a configuration folder on a mounted drive is left out of the record', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT, CLAUDE_CONFIG_DIR: '/volumes/Disk/.claude' } })
  await start($)
  const rec = JSON.parse(w.files.get(`${DIR}/${SID}.json`)!)
  expect(rec.parent).toBe(PARENT)
  expect('configDir' in rec).toBe(false)
})

test('a configuration folder under a .legal marker is left out of the record', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT, CLAUDE_CONFIG_DIR: '/vault/case/.claude' }, files: { '/vault/.legal': '' } })
  await start($)
  const rec = JSON.parse(w.files.get(`${DIR}/${SID}.json`)!)
  expect('configDir' in rec).toBe(false)
})

test('a configuration folder the legal check refuses is left out of the record', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT, CLAUDE_CONFIG_DIR: '/alt/.claude-other' }, legalCheck: guardSays(['/alt']) })
  await start($)
  const rec = JSON.parse(w.files.get(`${DIR}/${SID}.json`)!)
  expect(rec.parent).toBe(PARENT)
  expect('configDir' in rec).toBe(false)
})

test('a started session without CLAUDE_CONFIG_DIR writes no configuration folder', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT } })
  await start($)
  const rec = JSON.parse(w.files.get(`${DIR}/${SID}.json`)!)
  expect('configDir' in rec).toBe(false)
})

test('a session from a clean-environment launcher names its parent through BRAIN_DRAIN_PARENT', async ($, on) => {
  const w = world(on, { env: { BRAIN_DRAIN_PARENT: PARENT } })
  await start($)
  const rec = JSON.parse(w.files.get(`${DIR}/${SID}.json`)!)
  expect(rec).toMatchObject({ v: 1, parent: PARENT, session: SID })
})

test('BRAIN_DRAIN_PARENT that is not a session id writes no record', async ($, on) => {
  const w = world(on, { env: { BRAIN_DRAIN_PARENT: '../../etc' } })
  await start($)
  expect([...w.files.keys()].some(k => k.startsWith(DIR))).toBe(false)
})

test('a top-level session writes no record', async ($, on) => {
  const w = world(on, {})
  await start($)
  expect([...w.files.keys()].some(k => k.startsWith(DIR))).toBe(false)
})

test('a session in a folder under a .legal marker writes no record', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT }, files: { '/work/.legal': '' } })
  await start($)
  expect([...w.files.keys()].some(k => k.startsWith(DIR))).toBe(false)
})

// A user's own rules reach the mod through their check program. A program of theirs might
// answer LEGAL for every project on a list it keeps; here the check stands in for it,
// answering per folder.
const guardSays = (legal: string[]) => (dirs: string[]) => ({
  exitCode: 0,
  stdout: dirs.map(d => `${legal.some(l => d === l || d.startsWith(`${l}/`)) ? 'LEGAL  ' : 'open   '}${d}\n`).join(''),
})

test('a session the legal check calls legal (a protected project) writes no record', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT }, legalCheck: guardSays([ROOT]) })
  await start($)
  expect([...w.files.keys()].some(k => k.startsWith(DIR))).toBe(false)
  expect(w.runs.some(r => r[0] === LEGAL_CHECK_PATH && r.length === 2 && r[1] === ROOT)).toBe(true)
})

test('a session the legal check clears writes its record', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT }, legalCheck: guardSays(['/elsewhere']) })
  await start($)
  expect(w.files.has(`${DIR}/${SID}.json`)).toBe(true)
})

test('a legal check that fails, or answers nothing readable, clears nothing', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT }, legalCheck: () => 'throw' })
  await start($)
  expect([...w.files.keys()].some(k => k.startsWith(DIR))).toBe(false)
})

test('a legal check that exits non-zero clears nothing', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_SESSION_ID: PARENT }, legalCheck: () => ({ exitCode: 2, stdout: '' }) })
  await start($)
  expect([...w.files.keys()].some(k => k.startsWith(DIR))).toBe(false)
})

/** A parent with one child record from `childRoot`, rows on, two minutes on: what the rows read. */
async function rowsForChild($: any, on: any, childRoot: string, extra: Parameters<typeof world>[1] = {}) {
  const w = world(on, {
    ...extra,
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      ...(extra.files ?? {}),
      [transcript()]: `${USER}\n`,
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: false }),
      [`${HOME}/.claude/projects/${childRoot.replace(/[^A-Za-z0-9]/g, '-')}/${CHILD}.jsonl`]: `${USER}\n${asst('m1', 30000, 500)}\n`,
      [`${HOME}/.claude/sessions/777.json`]: JSON.stringify({ pid: 777, sessionId: CHILD, name: 'helper-run', nameSource: 'user' }),
    },
  })
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(120_000)
  await settle()
  const ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  await ui.unmount()
  return rows
}

test('the reader shows a child the legal check clears', async ($, on) => {
  const rows = await rowsForChild($, on, '/work/other', { legalCheck: guardSays([]) })
  expect(rows.some(r => r.includes('helper-run'))).toBe(true)
})

test('the reader shows no child from a folder the legal check calls legal', async ($, on) => {
  const rows = await rowsForChild($, on, '/cc/Protected_Project', { legalCheck: guardSays(['/cc/Protected_Project']) })
  expect(rows.some(r => r.includes('helper-run') || r.includes('running'))).toBe(false)
})

test('the reader shows no child when the legal check cannot answer', async ($, on) => {
  const rows = await rowsForChild($, on, '/work/other', { legalCheck: () => 'throw' })
  expect(rows.some(r => r.includes('helper-run') || r.includes('running'))).toBe(false)
})

test('the reader shows no child from under a .legal marker, with no check placed', async ($, on) => {
  const rows = await rowsForChild($, on, '/work/case/sub', { files: { '/work/case/.legal': '' } })
  expect(rows.some(r => r.includes('helper-run') || r.includes('running'))).toBe(false)
})

test('the reader shows no child from a mounted volume, and never asks the check about it', async ($, on) => {
  let asked = false
  const rows = await rowsForChild($, on, '/Volumes/Disk/proj', { legalCheck: d => { asked = true; return guardSays([])(d) } })
  expect(rows.some(r => r.includes('helper-run') || r.includes('running'))).toBe(false)
  expect(asked).toBe(false)
})

test('the parent shows its child with its name and run time; done once its process is gone', async ($, on) => {
  const childRoot = '/work/other'
  const childTranscript = `${HOME}/.claude/projects/-work-other/${CHILD}.jsonl`
  const w = world(on, {
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: false }),
      [`${DIR}/someone-elses-0000-0000-0000.json`]: JSON.stringify({ v: 1, parent: PARENT, session: 'x0000000-0000', startedAt: 0, root: '/w', cwd: '/w', interactive: false }),
      [childTranscript]: `${USER}\n${asst('m1', 30000, 500)}\n`,
      [`${HOME}/.claude/sessions/777.json`]: JSON.stringify({ pid: 777, sessionId: CHILD, name: 'helper-run', nameSource: 'user' }),
    },
  })
  // The record was written at the clock's start; the session has run two minutes since.
  const t0 = w.clock.now()
  w.files.set(`${DIR}/${CHILD}.json`, w.files.get(`${DIR}/${CHILD}.json`)!.replace('"startedAt":0', `"startedAt":${t0}`))
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(120_000)
  await settle()
  let ui = await $.ui.mount(HINT as never)
  let rows = await ourRows(ui as never)
  expect(rows).toHaveLength(3)
  expect(rows[1]).toBe('  helper-run holds 31k  wrote 500  haiku·low  running 2m')
  expect(rows[2]).toContain('1 running ·')
  await ui.unmount()

  // The process ends: Claude Code removes its record, and the row turns done.
  w.files.delete(`${HOME}/.claude/sessions/777.json`)
  await w.clock.advance(5000)
  await settle()
  ui = await $.ui.mount(HINT as never)
  rows = await ourRows(ui as never)
  expect(rows[1]).toBe('  helper-run held 31k  wrote 500  haiku·low  done 2m')
  await ui.unmount()
})

// 0.4.3's review, item B: a session that sat quiet, then closed, showed no done row, since its minute counted from its last write.
test('a child that ends long after its last write shows done for a minute from its end, then leaves', async ($, on) => {
  const childRoot = '/work/other'
  const childTranscript = `${HOME}/.claude/projects/-work-other/${CHILD}.jsonl`
  const w = world(on, {
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: false }),
      [childTranscript]: `${USER}\n${asst('m1', 30000, 500)}\n`,
      [`${HOME}/.claude/sessions/777.json`]: JSON.stringify({ pid: 777, sessionId: CHILD, name: 'helper-run', nameSource: 'user' }),
    },
  })
  const t0 = w.clock.now()
  w.files.set(`${DIR}/${CHILD}.json`, w.files.get(`${DIR}/${CHILD}.json`)!.replace('"startedAt":0', `"startedAt":${t0}`))
  w.mtimes.set(childTranscript, t0)
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  // Ten quiet minutes while its process still runs: a running row stays.
  await w.clock.advance(600_000)
  await settle()
  let ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toMatch(/^ {2}helper-run .*running 10m$/)
  await ui.unmount()
  // The process ends: its done row shows, though its transcript's last write is ten minutes old.
  w.files.delete(`${HOME}/.claude/sessions/777.json`)
  await w.clock.advance(5000)
  await settle()
  ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toMatch(/^ {2}helper-run .*done 10m$/)
  await ui.unmount()
  // A minute after its end it leaves; the total line still counts it.
  await w.clock.advance(65_000)
  await settle()
  ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  expect(rows).toHaveLength(2)
  expect(rows[1]).toMatch(/^ {2}1 done · /)
  await ui.unmount()
})

// MC-9459: a started session's row gives the share of its own window, read from the gauge file its own mod writes.
test('a child with its own gauge file reads its share of its window; without one, its size in tokens', async ($, on) => {
  const childRoot = '/work/other'
  const childTranscript = `${HOME}/.claude/projects/-work-other/${CHILD}.jsonl`
  const w = world(on, {
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: false }),
      [childTranscript]: `${USER}\n${asst('m1', 30000, 500)}\n`,
      [`${HOME}/.claude/sessions/777.json`]: JSON.stringify({ pid: 777, sessionId: CHILD, name: 'helper-run', nameSource: 'user' }),
    },
  })
  const t0 = w.clock.now()
  w.files.set(`${DIR}/${CHILD}.json`, w.files.get(`${DIR}/${CHILD}.json`)!.replace('"startedAt":0', `"startedAt":${t0}`))
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(120_000)
  await settle()
  let ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toBe('  helper-run holds 31k  wrote 500  haiku·low  running 2m')
  await ui.unmount()
  // Its own mod writes its file (a -p run's in the headless folder), compacting at 367k of a 400k window: the row reads against 400k, as its own gauge does.
  w.files.set(`${HOME}/.claude/fuel-gauge-mod/headless/${CHILD}.json`, JSON.stringify({
    writer: 'mod', session_id: CHILD, context_window_size: 1000000, used_percentage: 3,
    compaction_window_size: 400000, compaction_threshold: 367000, compaction_window_source: 'setting',
  }))
  await w.clock.advance(60_000)
  await settle()
  ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toBe('  helper-run 8% of 400k  wrote 500  haiku·low  running 3m')
  await ui.unmount()
})

// With the VS Code extension's bridge as its status line, an interactive child has two files: the bridge's, with only the model's window, and its own mod's, with the compaction point its gauge reads against. The mod's wins.
test('a child with both the bridge\'s gauge file and its own mod\'s reads against its mod\'s window', async ($, on) => {
  const childRoot = '/work/other'
  const childTranscript = `${HOME}/.claude/projects/-work-other/${CHILD}.jsonl`
  const w = world(on, {
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: true }),
      [childTranscript]: `${USER}\n${asst('m1', 30000, 500)}\n`,
      [`${HOME}/.claude/sessions/777.json`]: JSON.stringify({ pid: 777, sessionId: CHILD, name: 'helper-run', nameSource: 'user' }),
      [`${HOME}/.claude/fuel-gauge/${CHILD}.json`]: JSON.stringify({ session_id: CHILD, context_window_size: 1000000, used_percentage: 3 }),
      [`${HOME}/.claude/fuel-gauge-mod/${CHILD}.json`]: JSON.stringify({
        writer: 'mod', session_id: CHILD, context_window_size: 1000000, used_percentage: 3,
        compaction_window_size: 400000, compaction_threshold: 367000, compaction_window_source: 'setting',
      }),
    },
  })
  const t0 = w.clock.now()
  w.files.set(`${DIR}/${CHILD}.json`, w.files.get(`${DIR}/${CHILD}.json`)!.replace('"startedAt":0', `"startedAt":${t0}`))
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(120_000)
  await settle()
  const ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toBe('  helper-run 8% of 400k  wrote 500  haiku·low  running 2m')
  await ui.unmount()
})

// The window was read only every minute while the child ran, so one that ended before
// its next read, or had ended by the time it was first seen, never got its percentage. Once ended, it is read once more.
test('a child that ends before its window\'s next read gets its percentage from one read at its end', async ($, on) => {
  const childRoot = '/work/other'
  const childTranscript = `${HOME}/.claude/projects/-work-other/${CHILD}.jsonl`
  const w = world(on, {
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: false }),
      [childTranscript]: `${USER}\n${asst('m1', 30000, 500)}\n`,
      [`${HOME}/.claude/sessions/777.json`]: JSON.stringify({ pid: 777, sessionId: CHILD, name: 'helper-run', nameSource: 'user' }),
    },
  })
  const t0 = w.clock.now()
  w.files.set(`${DIR}/${CHILD}.json`, w.files.get(`${DIR}/${CHILD}.json`)!.replace('"startedAt":0', `"startedAt":${t0}`))
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(5000)
  await settle()
  let ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toMatch(/^ {2}helper-run holds 31k .*running/)
  await ui.unmount()
  // Its mod writes its file after its first response, and it ends a few seconds later, well inside the minute.
  w.files.set(`${HOME}/.claude/fuel-gauge-mod/headless/${CHILD}.json`, JSON.stringify({
    writer: 'mod', session_id: CHILD, context_window_size: 1000000, used_percentage: 3,
    compaction_window_size: 400000, compaction_threshold: 367000, compaction_window_source: 'setting',
  }))
  w.files.delete(`${HOME}/.claude/sessions/777.json`)
  await w.clock.advance(5000)
  await settle()
  ui = await $.ui.mount(HINT as never)
  expect((await ourRows(ui as never))[1]).toMatch(/^ {2}helper-run 8% of 400k .*done/)
  await ui.unmount()
})

test('a child already ended when first seen reads its window once', async ($, on) => {
  const childRoot = '/work/other'
  const childTranscript = `${HOME}/.claude/projects/-work-other/${CHILD}.jsonl`
  const w = world(on, {
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: false }),
      [childTranscript]: `${USER}\n${asst('m1', 30000, 500)}\n`,
      [`${HOME}/.claude/fuel-gauge-mod/headless/${CHILD}.json`]: JSON.stringify({
        writer: 'mod', session_id: CHILD, context_window_size: 1000000, used_percentage: 3,
        compaction_window_size: 400000, compaction_threshold: 367000, compaction_window_source: 'setting',
      }),
    },
  })
  const t0 = w.clock.now()
  w.files.set(`${DIR}/${CHILD}.json`, w.files.get(`${DIR}/${CHILD}.json`)!.replace('"startedAt":0', `"startedAt":${t0}`))
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(5000)
  await settle()
  const text = ((await $.command.run(cmd('agents'))) as { text: string }).text
  expect(text).toMatch(/^ {2}claude -p 8% of 400k .*done/)
})

test('a child under another configuration folder reads running while its process record is there, done once it goes (MC-8313)', async ($, on) => {
  const childRoot = '/work/other'
  const ALT = '/alt/.claude-other'
  const w = world(on, {
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: false, configDir: ALT }),
      [`${HOME}/.claude/projects/-work-other/${CHILD}.jsonl`]: `${USER}\n${asst('m1', 30000, 500)}\n`,
      // Only under the child's own configuration folder (where Claude Code's code suggests it is kept); none under the home folder.
      [`${ALT}/sessions/777.json`]: JSON.stringify({ pid: 777, sessionId: CHILD, name: 'other-config', nameSource: 'user' }),
    },
  })
  const t0 = w.clock.now()
  w.files.set(`${DIR}/${CHILD}.json`, w.files.get(`${DIR}/${CHILD}.json`)!.replace('"startedAt":0', `"startedAt":${t0}`))
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(120_000)
  await settle()
  let ui = await $.ui.mount(HINT as never)
  let rows = await ourRows(ui as never)
  expect(rows[1]).toBe('  other-config holds 31k  wrote 500  haiku·low  running 2m')
  await ui.unmount()

  w.files.delete(`${ALT}/sessions/777.json`)
  await w.clock.advance(5000)
  await settle()
  ui = await $.ui.mount(HINT as never)
  rows = await ourRows(ui as never)
  expect(rows[1]).toBe('  other-config held 31k  wrote 500  haiku·low  done 2m')
  await ui.unmount()
})

test('a running child shows from its start, its figures a dash until its first response ends (live test, 6 November)', async ($, on) => {
  const childRoot = '/work/other'
  const childTranscript = `${HOME}/.claude/projects/-work-other/${CHILD}.jsonl`
  const w = world(on, {
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: false }),
      [childTranscript]: `${USER}\n`,
      [`${HOME}/.claude/sessions/777.json`]: JSON.stringify({ pid: 777, sessionId: CHILD, name: 'helper-run', nameSource: 'user' }),
    },
  })
  const t0 = w.clock.now()
  w.files.set(`${DIR}/${CHILD}.json`, w.files.get(`${DIR}/${CHILD}.json`)!.replace('"startedAt":0', `"startedAt":${t0}`))
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(120_000)
  await settle()
  let ui = await $.ui.mount(HINT as never)
  let rows = await ourRows(ui as never)
  expect(rows[1]).toBe('  helper-run holds –  wrote –  running 2m')
  expect(rows[2]).toContain('1 running ·')
  // Nothing is known yet, so the total line says so instead of summing zeros (review of 6 November).
  expect(rows[2]).toContain('· – tokens processed')
  expect(rows[2]).toContain('· – written')
  expect(rows[2]).not.toContain(' 0 ')
  await ui.unmount()

  // Its first response ends: the figures and the model appear.
  w.files.set(childTranscript, `${USER}\n${asst('m1', 30000, 500)}\n`)
  await w.clock.advance(5000)
  await settle()
  ui = await $.ui.mount(HINT as never)
  rows = await ourRows(ui as never)
  expect(rows[1]).toBe('  helper-run holds 31k  wrote 500  haiku·low  running 2m')
  await ui.unmount()
})

test('a run that ends before any answer leaves no row', async ($, on) => {
  const childRoot = '/work/other'
  const w = world(on, {
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: false }),
      [`${HOME}/.claude/projects/-work-other/${CHILD}.jsonl`]: `${USER}\n`,
      // No sessions/777.json: the process has already gone.
    },
  })
  const t0 = w.clock.now()
  w.files.set(`${DIR}/${CHILD}.json`, w.files.get(`${DIR}/${CHILD}.json`)!.replace('"startedAt":0', `"startedAt":${t0}`))
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(120_000)
  await settle()
  const ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  expect(rows.some(r => r.includes('claude -p') || r.includes('running') || r.includes('done'))).toBe(false)
  await ui.unmount()
})

test('child records older than 36 hours are removed at session start, with agent rows off', async ($, on) => {
  const rec = (session: string) => JSON.stringify({ v: 1, parent: PARENT, session, startedAt: 0, root: '/w', cwd: '/w', interactive: false })
  const OLD = `${DIR}/a0000000-0000-0000-0000-000000000001.json`
  const NEW = `${DIR}/a0000000-0000-0000-0000-000000000002.json`
  const w = world(on, { files: { [OLD]: rec('a0000000-0000-0000-0000-000000000001'), [NEW]: rec('a0000000-0000-0000-0000-000000000002') } })
  w.mtimes.set(OLD, w.clock.now() - 37 * 3600_000)
  w.mtimes.set(NEW, w.clock.now() - 3600_000)
  await start($)
  expect(w.files.has(OLD)).toBe(false)
  expect(w.files.has(NEW)).toBe(true)
})

/** A parent whose child announced itself `startedAgo` ms before the session started, with no transcript anywhere it looks. */
async function rowsForUnseenChild($: any, on: any, startedAgo: number, after: number) {
  const w = world(on, { context: { tokens: 1000, window: 1000000, percent: 1 }, files: { [transcript()]: `${USER}\n` } })
  w.files.set(`${DIR}/${CHILD}.json`, JSON.stringify({ v: 1, parent: SID, session: CHILD, pid: 777, startedAt: w.clock.now() - startedAgo, root: '/work/other', cwd: '/work/other', interactive: false }))
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await w.clock.advance(after)
  await settle()
  const ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  await ui.unmount()
  return rows
}

test('a started session whose transcript is not found says so after two minutes, instead of no row', async ($, on) => {
  const rows = await rowsForUnseenChild($, on, 0, 125_000)
  expect(rows.some(r => r.includes('claude -p') && r.includes('no transcript'))).toBe(true)
})

test('before two minutes a missing transcript is still only late: no row', async ($, on) => {
  const rows = await rowsForUnseenChild($, on, 0, 30_000)
  expect(rows.some(r => r.includes('no transcript'))).toBe(false)
})

test('the no-transcript row leaves after an hour', async ($, on) => {
  const rows = await rowsForUnseenChild($, on, 3600_000, 5_000)
  expect(rows.some(r => r.includes('no transcript'))).toBe(false)
})

// MC-9199: a linked session the desktop app started from another session. Ids, titles and folders are invented.
const PARENT_HOST = 'local_0a0a0a0a-1111-2222-3333-444444444444'
const CHILD_HOST = 'local_0b0b0b0b-5555-6666-7777-888888888888'
const APP = `${HOME}/Library/Application Support/Claude/claude-code-sessions/acct-0001/org-0001`
const DESKTOP = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }
const linked = (extra: Record<string, unknown> = {}) => JSON.stringify({
  sessionId: CHILD_HOST, cliSessionId: SID, title: 'Some task',
  spawnedFrom: { sessionId: PARENT_HOST, taskId: 'task_0001', sideSession: true, sharedFolder: true, ...extra },
})
const parentApp = JSON.stringify({ sessionId: PARENT_HOST, cliSessionId: PARENT, title: 'Orchestrator' })
const ownProcess = (host = CHILD_HOST, entrypoint = 'claude-desktop') =>
  JSON.stringify({ pid: 4242, sessionId: SID, entrypoint, hostSessionId: host, status: 'busy' })

describe('linked desktop sessions, pure', () => {
  test('the app id comes from this process\'s own record, started by the desktop app', () => {
    expect(children.hostIdOf(JSON.parse(ownProcess()), SID)).toBe(CHILD_HOST)
    expect(children.hostIdOf(JSON.parse(ownProcess()), PARENT)).toBeUndefined()
    expect(children.hostIdOf(JSON.parse(ownProcess(CHILD_HOST, 'cli')), SID)).toBeUndefined()
    expect(children.hostIdOf(JSON.parse(ownProcess('local_../../x')), SID)).toBeUndefined()
    expect(children.hostIdOf(undefined, SID)).toBeUndefined()
  })

  test('the parent is spawnedFrom in the session\'s own app record; a fork the user made is not a child', () => {
    expect(children.spawnedFromOf(JSON.parse(linked()), CHILD_HOST)).toBe(PARENT_HOST)
    expect(children.spawnedFromOf(JSON.parse(linked()), PARENT_HOST)).toBeUndefined()
    expect(children.spawnedFromOf(JSON.parse(linked({ userFork: true, btw: true })), CHILD_HOST)).toBeUndefined()
    expect(children.spawnedFromOf(JSON.parse(parentApp), PARENT_HOST)).toBeUndefined()
    expect(children.spawnedFromOf(JSON.parse(linked({ sessionId: CHILD_HOST })), CHILD_HOST)).toBeUndefined()
  })

  test('the parent\'s transcript id is cliSessionId in its own app record', () => {
    expect(children.cliSessionOf(JSON.parse(parentApp), PARENT_HOST)).toBe(PARENT)
    expect(children.cliSessionOf(JSON.parse(parentApp), CHILD_HOST)).toBeUndefined()
    expect(children.cliSessionOf({ sessionId: PARENT_HOST, cliSessionId: '../x' }, PARENT_HOST)).toBeUndefined()
  })

  test('a parent between processes is found by the transcript of its last answer', () => {
    const between = { sessionId: PARENT_HOST, lastAssistantCliSessionId: PARENT, title: 'Orchestrator' }
    expect(children.cliSessionOf(between, PARENT_HOST)).toBe(PARENT)
    expect(children.cliSessionOf({ ...between, cliSessionId: SID }, PARENT_HOST)).toBe(SID)
    expect(children.cliSessionOf({ ...between, cliSessionId: '' }, PARENT_HOST)).toBe(PARENT)
    expect(children.cliSessionOf({ ...between, lastAssistantCliSessionId: '../x' }, PARENT_HOST)).toBeUndefined()
    expect(children.cliSessionOf(between, CHILD_HOST)).toBeUndefined()
  })

  test('a record names its parent by transcript id, or by app id when both carry one', () => {
    const rec = children.parseRecord({ v: 1, parent: 'old0000-transcript', session: CHILD, startedAt: 0, root: '/a', cwd: '/a', parentHost: PARENT_HOST })!
    expect(rec.parentHost).toBe(PARENT_HOST)
    expect(children.namesParent(rec, SID, PARENT_HOST)).toBe(true)
    expect(children.namesParent(rec, SID, undefined)).toBe(false)
    expect(children.namesParent(rec, 'old0000-transcript', undefined)).toBe(true)
    expect(children.parseRecord({ v: 1, parent: PARENT, session: CHILD, startedAt: 0, root: '/a', cwd: '/a', parentHost: 'junk' })!.parentHost).toBeUndefined()
  })
})

test('a linked session the desktop app started writes a record naming its parent by both ids', async ($, on) => {
  const w = world(on, {
    env: DESKTOP,
    files: { [`${HOME}/.claude/sessions/4242.json`]: ownProcess(), [`${APP}/${CHILD_HOST}.json`]: linked(), [`${APP}/${PARENT_HOST}.json`]: parentApp },
  })
  await start($)
  const rec = JSON.parse(w.files.get(`${DIR}/${SID}.json`)!)
  expect(rec).toMatchObject({ v: 1, parent: PARENT, parentHost: PARENT_HOST, session: SID, pid: 4242, root: ROOT })
  expect(w.reads).toContain(`${APP}/${CHILD_HOST}.json`)
})

test('a linked session whose parent is between processes names it by its last answer\'s transcript', async ($, on) => {
  const between = JSON.stringify({ sessionId: PARENT_HOST, lastAssistantCliSessionId: PARENT, title: 'Orchestrator' })
  const w = world(on, {
    env: DESKTOP,
    files: { [`${HOME}/.claude/sessions/4242.json`]: ownProcess(), [`${APP}/${CHILD_HOST}.json`]: linked(), [`${APP}/${PARENT_HOST}.json`]: between },
  })
  await start($)
  expect(JSON.parse(w.files.get(`${DIR}/${SID}.json`)!)).toMatchObject({ parent: PARENT, parentHost: PARENT_HOST, session: SID })
})

test('a side chat the user forked writes no record', async ($, on) => {
  const w = world(on, {
    env: DESKTOP,
    files: { [`${HOME}/.claude/sessions/4242.json`]: ownProcess(), [`${APP}/${CHILD_HOST}.json`]: linked({ userFork: true, btw: true }), [`${APP}/${PARENT_HOST}.json`]: parentApp },
  })
  await start($)
  expect([...w.files.keys()].some(k => k.startsWith(DIR))).toBe(false)
})

test('outside the desktop app the app\'s records are not looked at', async ($, on) => {
  const w = world(on, {
    files: { [`${HOME}/.claude/sessions/4242.json`]: ownProcess(), [`${APP}/${CHILD_HOST}.json`]: linked(), [`${APP}/${PARENT_HOST}.json`]: parentApp },
  })
  await start($)
  expect([...w.files.keys()].some(k => k.startsWith(DIR))).toBe(false)
})

test('a linked session whose records are not there at its start writes its record at a later turn', async ($, on) => {
  on('turn.start', ($2: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  const w = world(on, { env: DESKTOP, files: { [`${APP}/${PARENT_HOST}.json`]: parentApp } })
  await start($)
  expect(w.files.has(`${DIR}/${SID}.json`)).toBe(false)
  w.files.set(`${HOME}/.claude/sessions/4242.json`, ownProcess())
  w.files.set(`${APP}/${CHILD_HOST}.json`, linked())
  await $.turn.start({ text: 'go', turnId: 't1' })
  await settle()
  expect(JSON.parse(w.files.get(`${DIR}/${SID}.json`)!)).toMatchObject({ parent: PARENT, parentHost: PARENT_HOST })
})

test('a linked session gives up after a few turns when its records never appear', async ($, on) => {
  on('turn.start', ($2: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  const w = world(on, { env: DESKTOP, files: { [`${APP}/${PARENT_HOST}.json`]: parentApp } })
  await start($)
  for (const t of ['t1', 't2', 't3']) {
    await $.turn.start({ text: 'go', turnId: t })
    await settle()
  }
  w.files.set(`${HOME}/.claude/sessions/4242.json`, ownProcess())
  w.files.set(`${APP}/${CHILD_HOST}.json`, linked())
  await $.turn.start({ text: 'go', turnId: 't4' })
  await settle()
  expect(w.files.has(`${DIR}/${SID}.json`)).toBe(false)
})

test('the orchestrator shows a linked child whose record names its earlier transcript id, idle while it waits', async ($, on) => {
  const childRoot = ROOT
  const w = world(on, {
    env: DESKTOP,
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      // This session's own process record: the app id the child names.
      [`${HOME}/.claude/sessions/4242.json`]: JSON.stringify({ pid: 4242, sessionId: SID, entrypoint: 'claude-desktop', hostSessionId: PARENT_HOST }),
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: 'dead0000-0000-0000-0000-000000000000', parentHost: PARENT_HOST, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: true }),
      [`${HOME}/.claude/projects/${childRoot.replace(/[^A-Za-z0-9]/g, '-')}/${CHILD}.jsonl`]: `${USER}\n${asst('m1', 30000, 500)}\n`,
      [`${HOME}/.claude/sessions/777.json`]: JSON.stringify({ pid: 777, sessionId: CHILD, name: 'Some task', nameSource: 'user', status: 'idle' }),
    },
  })
  const t0 = w.clock.now()
  w.files.set(`${DIR}/${CHILD}.json`, w.files.get(`${DIR}/${CHILD}.json`)!.replace('"startedAt":0', `"startedAt":${t0}`))
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(120_000)
  await settle()
  const ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  await ui.unmount()
  expect(rows.some(r => r.includes('Some task') && r.includes('idle'))).toBe(true)
})

test('a record naming another orchestrator by both ids is not shown', async ($, on) => {
  const childRoot = ROOT
  const w = world(on, {
    env: DESKTOP,
    context: { tokens: 1000, window: 1000000, percent: 1 },
    files: {
      [transcript()]: `${USER}\n`,
      [`${HOME}/.claude/sessions/4242.json`]: JSON.stringify({ pid: 4242, sessionId: SID, entrypoint: 'claude-desktop', hostSessionId: PARENT_HOST }),
      [`${DIR}/${CHILD}.json`]: JSON.stringify({ v: 1, parent: PARENT, parentHost: CHILD_HOST, session: CHILD, pid: 777, startedAt: 0, root: childRoot, cwd: childRoot, interactive: true }),
      [`${HOME}/.claude/projects/${childRoot.replace(/[^A-Za-z0-9]/g, '-')}/${CHILD}.jsonl`]: `${USER}\n${asst('m1', 30000, 500)}\n`,
      [`${HOME}/.claude/sessions/777.json`]: JSON.stringify({ pid: 777, sessionId: CHILD, name: 'Some task', nameSource: 'user', status: 'idle' }),
    },
  })
  on('ui.render', ($2: any, e: any) => { const { Text } = $2.ui.resolve(e); return <Text key="engine">engine hint</Text> })
  await start($)
  await $.command.run(cmd('agents on'))
  await w.clock.advance(120_000)
  await settle()
  const ui = await $.ui.mount(HINT as never)
  const rows = await ourRows(ui as never)
  await ui.unmount()
  expect(rows.some(r => r.includes('Some task'))).toBe(false)
})

test('a linked session in a folder under a .legal marker opens none of the app\'s records', async ($, on) => {
  const w = world(on, {
    env: DESKTOP,
    files: { '/work/.legal': '', [`${HOME}/.claude/sessions/4242.json`]: ownProcess(), [`${APP}/${CHILD_HOST}.json`]: linked(), [`${APP}/${PARENT_HOST}.json`]: parentApp },
  })
  await start($)
  expect([...w.files.keys()].some(k => k.startsWith(DIR))).toBe(false)
  expect(w.reads.some(p => p.startsWith(APP))).toBe(false)
})
