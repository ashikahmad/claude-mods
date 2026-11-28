import { expect, mock, test } from 'claude-code/testing'
import type { On, RenderPropsOf } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import type { Spec } from '../types'

const NOW = 1_800_000_000_000
// No CLAUDE_CONFIG_DIR: the default account's folder.
const DIR = '/h/.claude/progress'

const RUN: Spec = {
  id: 'run-1',
  icon: '🧪',
  title: 'UI tests · feature/x',
  summary: '1/2 done · 70 passed · 1 failed',
  state: 'running',
  updatedAt: NOW - 1000,
  bars: [
    { label: 'S1', done: 40, total: 40, state: 'done' },
    { label: 'S2', done: 31, total: 66, failed: 1, state: 'running' },
  ],
}

// The band reads these four; scroll and view are the engine's and unused here.
const BAND = {
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 140 } as RenderPropsOf['AbovePrompt'],
} as const

// Stands for the engine: the spec files in the progress folder (the test may add more),
// a clock the test moves, and HOME. `scans` counts the folder listings: one per check.
const files = (on: On, specs: Record<string, Spec>, env: Record<string, string> = { HOME: '/h' }, dir = DIR) => {
  const scans = { count: 0 }
  mock.env(on, env)
  const clock = mock.clock(on, { now: NOW })
  on('fs.exists', ($, e) => ({ value: e.path === dir }))
  on('fs.list', () => {
    scans.count += 1
    return {
      value: Object.keys(specs).map(name => ({ name, kind: 'file' as const, size: 1, mtimeMs: NOW - 1000, isLink: false })),
    }
  })
  on('fs.read', ($, e) => ({ value: JSON.stringify(specs[e.path.slice(dir.length + 1)]) }))
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: NOW - 1000, isLink: false } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine band</Text>
  })
  on('prompt.submit', ($, e) => ({ text: e.text }))
  return { clock, scans }
}

const start = ($: Engine) => $.session.start({ cwd: '/h', surface: 'terminal', isInteractive: true })

test('draws the title, summary and one bar per entry', async ($, on) => {
  files(on, { 'tests.json': RUN })
  await start($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'progress-band', surface, ...BAND })
    expect(await ui.find({ type: 'Text', text: /UI tests · feature\/x/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /1\/2 done · 70 passed · 1 failed/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /40\/40/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /31\/66/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /✗1/ })).toBeDefined()
    await ui.unmount()
  }
})

test('leaves out a run that has not changed for five minutes', async ($, on) => {
  files(on, { 'old.json': { ...RUN, finished: true, updatedAt: NOW - 6 * 60 * 1000 } })
  await start($)
  const ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeUndefined()
  await ui.unmount()
})

test('checks every second while live, then hides and stops five minutes after the last change', async ($, on) => {
  const { clock, scans } = files(on, { 'tests.json': RUN })
  await start($)
  const before = scans.count
  await clock.advance(3000)
  expect(scans.count - before).toBe(3)

  await clock.advance(5 * 60 * 1000)
  const ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeUndefined()
  await ui.unmount()

  const asleep = scans.count
  await clock.advance(10 * 60 * 1000)
  expect(scans.count).toBe(asleep)
})

test('asleep, a prompt looks once and wakes the band when a run has started', async ($, on) => {
  const specs: Record<string, Spec> = {}
  const { clock, scans } = files(on, specs)
  await start($)
  const asleep = scans.count
  await clock.advance(60 * 1000)
  expect(scans.count).toBe(asleep)

  specs['tests.json'] = { ...RUN, updatedAt: clock.now() }
  await $.prompt.submit({ text: 'run the tests' } as any)
  await clock.settle()
  const ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /UI tests · feature\/x/ })).toBeDefined()
  await ui.unmount()

  const woke = scans.count
  await clock.advance(2000)
  expect(scans.count - woke).toBe(2)
})

test('another account reads the progress folder in its own config folder', async ($, on) => {
  files(on, { 'tests.json': RUN }, { HOME: '/h', CLAUDE_CONFIG_DIR: '/h/.claude-th' }, '/h/.claude-th/progress')
  await start($)
  const ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect((await ui.find({ type: 'Text', text: /UI tests · feature\/x/ }))?.text).toContain('UI tests · feature/x')
  await ui.unmount()
})


test('off the terminal: no rule, and each bar keeps its passed and failed shares', async ($, on) => {
  files(on, { 'tests.json': RUN })
  await start($)
  const ui = await $.ui.mount({ plugin: 'progress-band', surface: 'desktop', ...BAND })
  expect(await ui.find({ type: 'Text', text: /^─+$/ })).toBeUndefined()
  const svgs = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? ''))
  expect(svgs).toHaveLength(2)
  // S1: 40/40, all passed. S2: 31/66 with one failure: a green part and a red part.
  expect(svgs[0]).toContain('width="100.00%" height="6" fill="#34C759"')
  // The whole bar is rounded; the parts inside are not.
  expect(svgs[0]).toContain('rx="3"')
  expect(svgs[0]?.match(/rx=/g)).toHaveLength(1)
  expect(svgs[1]).toContain('fill="#34C759"')
  expect(svgs[1]).toContain('fill="#FF453A"')
  await ui.unmount()
  const term = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await term.find({ type: 'Text', text: /^─+$/ })).toBeDefined()
  await term.unmount()
})
