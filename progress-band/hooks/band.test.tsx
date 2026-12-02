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

// A file's modified time follows its content, so a changed spec reads as a changed file.
const mtimeOf = (spec: unknown) => {
  let h = 0
  for (const c of JSON.stringify(spec) ?? '') h = (h * 31 + c.charCodeAt(0)) % 997
  return NOW - 1000 - h
}

// Stands for the engine: the spec files in the progress folder (the test may add more),
// a clock the test moves, and HOME. `scans` counts the folder listings. `io.torn` makes
// every read return a file cut off mid-write; `io.run` answers `$.process.run`.
const files = (on: On, specs: Record<string, Spec>, env: Record<string, string> = { HOME: '/h' }, dir = DIR) => {
  const scans = { count: 0 }
  const io = {
    torn: false,
    stats: 0,
    run: (argv: readonly string[]) => ({ exitCode: 0, stdout: '', stderr: '' }) as { exitCode: number; stdout: string; stderr: string },
  }
  mock.env(on, env)
  const clock = mock.clock(on, { now: NOW })
  on('fs.exists', ($, e) => ({ value: e.path === dir }))
  on('fs.list', () => {
    scans.count += 1
    return {
      value: Object.keys(specs).map(name => ({ name, kind: 'file' as const, size: 1, mtimeMs: mtimeOf(specs[name]), isLink: false })),
    }
  })
  on('fs.read', ($, e) => ({ value: io.torn ? '{"title": "UI te' : JSON.stringify(specs[e.path.slice(dir.length + 1)]) }))
  on('fs.stat', ($, e) => {
    io.stats += 1
    const name = e.path.slice(dir.length + 1)
    if (!(name in specs)) throw new Error('ENOENT')
    return { value: { kind: 'file' as const, size: 1, mtimeMs: mtimeOf(specs[name]), isLink: false } }
  })
  on('process.run', ($, e) => ({ value: io.run(e.argv) }) as any)
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('classic.SessionStart', () => ({}))
  on('classic.FileChanged', () => ({}))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine band</Text>
  })
  on('prompt.submit', ($, e) => ({ text: e.text }))
  return { clock, scans, io }
}

const start = ($: Engine) => $.session.start({ cwd: '/h', surface: 'terminal', isInteractive: true })
// A session the module saw start: the engine watches its folders from here.
const startWatched = async ($: Engine) => {
  await start($)
  return $.classic.SessionStart({ source: 'startup' } as any)
}
const changed = ($: Engine, name: string, event: 'add' | 'change' | 'unlink' = 'change') =>
  $.classic.FileChanged({ file_path: `${DIR}/${name}`, event } as any)
const mount = ($: Engine) => $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })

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

test('watched from the start: nothing is listed on a timer; a write shows at its event, with no prompt', async ($, on) => {
  const specs: Record<string, Spec> = {}
  const { clock, scans } = files(on, specs)
  const started = await startWatched($)
  expect((started as any).watchPaths).toEqual([DIR])
  const asleep = scans.count
  await clock.advance(10 * 60 * 1000)
  expect(scans.count).toBe(asleep)

  specs['tests.json'] = { ...RUN, updatedAt: clock.now() }
  await changed($, 'tests.json', 'add')
  let ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /UI tests · feature\/x/ })).toBeDefined()
  await ui.unmount()
  // An event reads that file alone.
  expect(scans.count).toBe(asleep)

  specs['tests.json'] = { ...RUN, summary: '2/2 done', updatedAt: clock.now() + 1 }
  await clock.advance(1000)
  await changed($, 'tests.json')
  ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /2\/2 done/ })).toBeDefined()
  await ui.unmount()

  // Deleted: gone at its event.
  delete specs['tests.json']
  await changed($, 'tests.json', 'unlink')
  await clock.advance(250)
  ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeUndefined()
  await ui.unmount()
})

test('quiet past its idle buffer a run goes stale, then hides, on timers alone', async ($, on) => {
  const { clock, scans } = files(on, { 'tests.json': RUN })
  await startWatched($)

  // Six minutes without an update: still drawn, dimmed, saying so.
  await clock.advance(6 * 60 * 1000)
  let ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /no update for/ }))?.text).toContain('no update for 6m')
  // Faded: the bars lose their colour and dim; the note says why, in the warning colour.
  expect((await ui.find({ type: 'Text', text: /^  · no update for/ }))?.props).toMatchObject({ color: 'warning' })
  expect(((await ui.findAll({ type: 'Text' })) as any[]).filter(t => t.props?.color === 'success' || t.props?.color === 'error')).toHaveLength(0)
  expect((await ui.find({ type: 'Text', text: /^█+$/ }))?.props).toMatchObject({ dimColor: true })
  await ui.unmount()
  const d = await $.ui.mount({ plugin: 'progress-band', surface: 'desktop', ...BAND })
  const svgs = ((await d.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? ''))
  expect(svgs[0]).toContain('opacity="0.4"')
  // Grey, whatever its colour: neither green nor red.
  expect(svgs.join('')).not.toContain('#34C759')
  expect(svgs.join('')).not.toContain('#FF453A')
  await d.unmount()

  // Past 5 + 25 minutes: hidden; then no timer at all.
  await clock.advance(25 * 60 * 1000)
  ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeUndefined()
  await ui.unmount()
  const asleep = scans.count
  await clock.advance(30 * 60 * 1000)
  expect(scans.count).toBe(asleep)
})

test('a shown run quiet for 15 s has its folder listed every 10 s, for a missed event', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': RUN }
  const { clock, scans } = files(on, specs)
  await startWatched($)
  const before = scans.count
  await clock.advance(14 * 1000)
  expect(scans.count).toBe(before)
  // No event comes for this write; the backstop finds it.
  specs['tests.json'] = { ...RUN, summary: 'missed event', updatedAt: clock.now() }
  await clock.advance(12 * 1000)
  expect(scans.count - before).toBe(1)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /missed event/ })).toBeDefined()
  await ui.unmount()
})

test('loaded mid-session, nothing is watched: the folder is listed every 2 s', async ($, on) => {
  const specs: Record<string, Spec> = {}
  const { clock, scans } = files(on, specs)
  await start($)
  const before = scans.count
  await clock.advance(4000)
  expect(scans.count - before).toBe(2)
  specs['tests.json'] = { ...RUN, updatedAt: clock.now() }
  await clock.advance(2000)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /UI tests · feature\/x/ })).toBeDefined()
  await ui.unmount()
})

test('a burst of writes draws at most every 250 ms', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': RUN }
  const { clock } = files(on, specs)
  await startWatched($)
  const ui = await mount($)
  for (let i = 1; i <= 5; i++) {
    specs['tests.json'] = { ...RUN, summary: `step ${i}`, updatedAt: clock.now() }
    await clock.advance(50)
    await changed($, 'tests.json')
  }
  // The last write is drawn once the 250 ms are up.
  await clock.advance(250)
  expect(await ui.find({ type: 'Text', text: /step 5/ })).toBeDefined()
  await ui.unmount()
})

test('a prompt looks once more, for what nothing reported', async ($, on) => {
  const specs: Record<string, Spec> = {}
  const { clock } = files(on, specs)
  await startWatched($)
  specs['tests.json'] = { ...RUN, updatedAt: clock.now() }
  await $.prompt.submit({ text: 'run the tests' } as any)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /UI tests · feature\/x/ })).toBeDefined()
  await ui.unmount()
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

test("a bar's color paints its passed part on both surfaces; failed stays red; an unknown name is green", async ($, on) => {
  const spec: Spec = {
    ...RUN,
    bars: [
      { label: 'iOS', done: 40, total: 66, failed: 2, color: 'blue' },
      { label: 'Web', done: 30, total: 30, state: 'done', color: 'Teal' as any },
      { label: 'Docs', done: 20, total: 50, color: 'red' as any },
      { label: 'API', done: 10, total: 50 },
    ],
  }
  files(on, { 'tests.json': spec })
  await start($)
  const d = await $.ui.mount({ plugin: 'progress-band', surface: 'desktop', ...BAND })
  const svgs = ((await d.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? ''))
  expect(svgs[0]).toContain('fill="#0A84FF"')
  expect(svgs[0]).toContain('fill="#FF453A"')
  expect(svgs[1]).toContain('fill="#30B0C7"')
  // Red is not a bar colour: it means failed.
  expect(svgs[2]).toContain('fill="#34C759"')
  expect(svgs[3]).toContain('fill="#34C759"')
  // ✓ and ✗ keep their own colours.
  expect((await d.find({ type: 'Text', text: /^✗2$/ }))?.props).toMatchObject({ color: 'error' })
  expect((await d.find({ type: 'Text', text: /^✓$/ }))?.props).toMatchObject({ color: 'success' })
  await d.unmount()

  const t = await mount($)
  const colours = ((await t.findAll({ type: 'Text', text: /^█+$/ })) as any[]).map(x => x.props?.color)
  // iOS: its passed blocks, then its failed ones; then Web, Docs and API.
  expect(colours).toEqual(['blue', 'error', 'cyan', 'success', 'success'])
  await t.unmount()
})

test('narrow, bars move to more rows whole and evenly: four that fit three to a row go two by two', async ($, on) => {
  // The widest bar's fixed part: "Android" + "88/110" + "✗2" + 3 = 18 columns, plus 6 cells.
  const FOUR: Spec = {
    ...RUN,
    bars: [
      { label: 'iOS', done: 72, total: 120, failed: 3 },
      { label: 'Android', done: 88, total: 110, failed: 2 },
      { label: 'WebApp', done: 50, total: 64, failed: 1 },
      { label: 'Docs', done: 21, total: 30 },
    ],
  }
  const specs: Record<string, Spec> = { 'tests.json': FOUR }
  const { clock } = files(on, specs)
  await startWatched($)
  const layout = async (bodyColumns: number, surface: 'terminal' | 'desktop' = 'terminal') => {
    const ui = await $.ui.mount({ plugin: 'progress-band', surface, ...BAND, props: { ...BAND.props, bodyColumns } })
    const rows: string[][] = []
    for (let r = 0; ; r++) {
      const row = await ui.find({ key: `row-${r}` })
      if (!row) break
      const labels = ['iOS', 'Android', 'WebApp', 'Docs']
      rows.push(((row as any).children ?? []).map((c: any) => /^bar-(\d)$/.exec(String(c.props?.key ?? ''))?.[1]).filter(Boolean).map((i: string) => labels[Number(i)]))
    }
    // Every bar fits the slot it was given.
    for (const bar of (await ui.findAll({ type: 'Box' })).filter(b => /^bar-/.test(String((b as any).props?.key ?? '')))) {
      const width = (bar as any).props?.width
      if (typeof width === 'number') expect((bar.text ?? '').length).toBeLessThanOrEqual(width)
    }
    const empty = await ui.find({ key: 'empty-1-0' })
    // Where each bar's own bar starts: the terminal's padded label, the desktop's label width.
    const starts: number[] = []
    // How long each bar's own bar is: the terminal's blocks, the desktop's bar Box width.
    const lengths: number[] = []
    for (let i = 0; i < 4; i++) {
      const bar = (await ui.findAll({ type: 'Box' })).find(b => (b as any).props?.key === `bar-${i}`) as any
      if (!bar) continue
      const label = bar.children?.[0]
      starts.push(surface === 'terminal' ? (label?.children ?? []).join('').length : label?.props?.minWidth ?? -1)
      lengths.push(surface === 'terminal'
        ? (bar.children ?? []).slice(1, 4).map((t: any) => (t.children ?? []).join('')).join('').length
        : bar.children?.[1]?.props?.width ?? -1)
    }
    await ui.unmount()
    return { rows, empty, starts, lengths }
  }

  // Wide: one row, as before.
  const wide = await layout(140)
  expect(wide.rows).toEqual([['iOS', 'Android', 'WebApp', 'Docs']])
  // One row is not a grid: labels as written.
  expect(wide.starts).toEqual([4, 8, 7, 5])
  // Room for three: two by two, not three and one; each column's bars start together,
  // iOS with WebApp and Android with Docs, whatever the labels.
  const term = await layout(85)
  expect(term.rows).toEqual([['iOS', 'Android'], ['WebApp', 'Docs']])
  expect(term.starts).toEqual([7, 8, 7, 8])
  const desk85 = await layout(85, 'desktop')
  expect(desk85.rows).toEqual([['iOS', 'Android'], ['WebApp', 'Docs']])
  expect(desk85.starts).toEqual([6, 7, 6, 7])
  // And every bar is as long as every other, in both columns, on both surfaces.
  expect(new Set(term.lengths).size).toBe(1)
  expect(desk85.lengths).toEqual(term.lengths)
  // Room for one: a bar to a row, all starting together.
  const one = await layout(40)
  expect(one.rows).toEqual([['iOS'], ['Android'], ['WebApp'], ['Docs']])
  expect(one.starts).toEqual([8, 8, 8, 8])

  // Three bars with room for two: two, then one; off the terminal the short row keeps an
  // empty place, so its bar is as wide as those above.
  specs['tests.json'] = { ...FOUR, bars: FOUR.bars!.slice(0, 3) }
  await changed($, 'tests.json')
  await clock.advance(300)
  expect((await layout(60)).rows).toEqual([['iOS', 'Android'], ['WebApp']])
  const desk = await layout(60, 'desktop')
  expect(desk.rows).toEqual([['iOS', 'Android'], ['WebApp']])
  expect(desk.empty).toBeDefined()
})

test('the summary is drawn muted and uncoloured, whatever the state', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': RUN }
  const { clock } = files(on, specs)
  await startWatched($)
  for (const state of ['running', 'warning', 'done', 'failed'] as const) {
    specs['tests.json'] = { ...RUN, id: `run-${state}`, title: `UI tests · ${state}`, state }
    await changed($, 'tests.json')
    await clock.advance(300)
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ plugin: 'progress-band', surface, ...BAND })
      // The run drawn is this state's.
      expect(await ui.find({ type: 'Text', text: `UI tests · ${state}` })).toBeDefined()
      const props = (await ui.find({ type: 'Text', text: /^  \(1\/2 done · 70 passed · 1 failed\)$/ }))?.props
      expect(props).toMatchObject({ dimColor: true })
      expect(props?.color).toBeUndefined()
      await ui.unmount()
    }
  }
})

test('a spec with an idleBuffer stays live that long after its last update', async ($, on) => {
  files(on, { 'slow.json': { ...RUN, idleBuffer: 20 * 60, updatedAt: NOW - 12 * 60 * 1000 } })
  await start($)
  const ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeDefined()
  await ui.unmount()
})

test('a run stale for under a minute says so in seconds', async ($, on) => {
  files(on, { 'quick.json': { ...RUN, idleBuffer: 10, updatedAt: NOW - 17 * 1000 } })
  await start($)
  const ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect((await ui.find({ type: 'Text', text: /no update for/ }))?.text).toContain('no update for 15s')
  await ui.unmount()
})

test('a short idleBuffer makes a quiet run stale sooner than five minutes', async ($, on) => {
  files(on, { 'quick.json': { ...RUN, idleBuffer: 30, updatedAt: NOW - 2 * 60 * 1000 } })
  await start($)
  const ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect((await ui.find({ type: 'Text', text: /no update for/ }))?.text).toContain('no update for 2m')
  await ui.unmount()
})

test('updatedAt in seconds is read as seconds', async ($, on) => {
  files(on, { 'tests.json': { ...RUN, updatedAt: Math.floor((NOW - 1000) / 1000) } })
  await start($)
  const ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeDefined()
  await ui.unmount()
})

test('a read that lands mid-write keeps the band up', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': RUN }
  const { clock, io } = files(on, specs)
  await startWatched($)
  io.torn = true
  specs['tests.json'] = { ...RUN, summary: 'next', updatedAt: clock.now() }
  await changed($, 'tests.json')
  await clock.advance(5000)
  const ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /UI tests · feature\/x/ })).toBeDefined()
  await ui.unmount()
})

test('a finished run shows its result briefly, then hides', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': RUN }
  const { clock } = files(on, specs)
  await startWatched($)
  specs['tests.json'] = { ...RUN, state: 'done', finished: true, summary: 'all passed', updatedAt: clock.now() }
  await changed($, 'tests.json')
  await clock.advance(3000)
  let ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /all passed/ })).toBeDefined()
  await ui.unmount()
  await clock.advance(15_000)
  ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeUndefined()
  await ui.unmount()
})

test('a running pid keeps a quiet run live; once it exits, the run shows stopped, then hides', async ($, on) => {
  const { clock, io } = files(on, { 'tests.json': { ...RUN, pid: 4242 } })
  let alive = true
  let checks = 0
  io.run = argv => {
    if (argv[0] === 'kill') checks += 1
    return { exitCode: argv[0] === 'kill' && !alive ? 1 : 0, stdout: '', stderr: '' }
  }
  await startWatched($)
  await clock.advance(20 * 60 * 1000)
  let ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /no update|stopped/ })).toBeUndefined()
  await ui.unmount()

  // Checked every 5 s, not every second.
  expect(checks).toBeLessThanOrEqual(20 * 60 / 5 + 2)
  alive = false
  await clock.advance(5000)
  ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect((await ui.find({ type: 'Text', text: /stopped/ }))?.text).toContain('stopped')
  await ui.unmount()

  await clock.advance(3 * 60 * 1000)
  ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeUndefined()
  await ui.unmount()
})

test("a watcher's spec without updatedAt is as new as its output's last change", async ($, on) => {
  const { clock, io } = files(on, { 'watch.json': { command: ['parse'] } as any })
  let out: Spec = { ...RUN, updatedAt: undefined, summary: 'step 1' }
  io.run = () => ({ exitCode: 0, stdout: JSON.stringify(out), stderr: '' })
  await startWatched($)
  // The watcher file is old, but its output keeps changing: live.
  await clock.advance(4 * 60 * 1000)
  out = { ...out, summary: 'step 2' }
  await clock.advance(4 * 60 * 1000)
  let ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /step 2/ })).toBeDefined()
  await ui.unmount()
  // Output unchanged for over five minutes: stale.
  await clock.advance(2 * 60 * 1000)
  ui = await $.ui.mount({ plugin: 'progress-band', surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /no update for/ })).toBeDefined()
  await ui.unmount()
})

test('a failed state alone ends a run: the result shows briefly, then hides', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': RUN }
  const { clock } = files(on, specs)
  await startWatched($)
  specs['tests.json'] = { ...RUN, state: 'failed', summary: '3 failed', updatedAt: clock.now() }
  await changed($, 'tests.json')
  await clock.advance(3000)
  let ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /3 failed/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /no update|stopped/ })).toBeUndefined()
  await ui.unmount()
  await clock.advance(15_000)
  ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeUndefined()
  await ui.unmount()
})

test('a run quiet for over an hour says so in hours and minutes', async ($, on) => {
  files(on, { 'long.json': { ...RUN, idleBuffer: 3600, updatedAt: NOW - 65 * 60 * 1000 } })
  await startWatched($)
  const ui = await mount($)
  expect((await ui.find({ type: 'Text', text: /no update for/ }))?.text).toContain('no update for 1h 5m')
  await ui.unmount()
})

test('a running pid keeps a run live for at most 24 h after its last update', async ($, on) => {
  const { io } = files(on, { 'old.json': { ...RUN, pid: 4242, updatedAt: NOW - 25 * 60 * 60 * 1000 } })
  io.run = () => ({ exitCode: 0, stdout: '', stderr: '' })
  await startWatched($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeUndefined()
  await ui.unmount()
})

test('events for other files are ignored: not .json, or outside its folders', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': RUN }
  const { clock, io } = files(on, specs)
  await startWatched($)
  const before = io.stats
  await clock.advance(1000)
  await $.classic.FileChanged({ file_path: `${DIR}/notes.txt`, event: 'change' } as any)
  await $.classic.FileChanged({ file_path: '/h/elsewhere/build.json', event: 'add' } as any)
  expect(io.stats).toBe(before)
})

test('a rename over the file, reported as delete then add, does not blink', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': RUN }
  const { clock } = files(on, specs)
  await startWatched($)
  // The new file is already in place when the delete is reported.
  specs['tests.json'] = { ...RUN, summary: 'renamed in', updatedAt: clock.now() }
  await clock.advance(1000)
  await changed($, 'tests.json', 'unlink')
  let ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /UI tests/ })).toBeDefined()
  await ui.unmount()
  await changed($, 'tests.json', 'add')
  await clock.advance(250)
  ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /renamed in/ })).toBeDefined()
  await ui.unmount()
})

test('a watcher runs every second while shown, every 5 s while another run is', async ($, on) => {
  const specs: Record<string, Spec> = { 'watch.json': { command: ['parse'] } as any }
  const { clock, io } = files(on, specs)
  let runs = 0
  let n = 0
  io.run = argv => {
    if (argv[0] === 'parse') {
      runs += 1
      n += 1
    }
    return { exitCode: 0, stdout: JSON.stringify({ ...RUN, title: 'Parsed', summary: `n${n}`, updatedAt: undefined }), stderr: '' }
  }
  await startWatched($)
  let before = runs
  await clock.advance(5000)
  expect(runs - before).toBeGreaterThanOrEqual(4)
  // A newer plain run takes the band; the watcher drops to every 5 s.
  specs['tests.json'] = { ...RUN, updatedAt: clock.now() + 60_000 }
  await changed($, 'tests.json', 'add')
  await clock.advance(1000)
  before = runs
  await clock.advance(10_000)
  expect(runs - before).toBeLessThanOrEqual(3)
  expect(runs - before).toBeGreaterThanOrEqual(1)
})

test('a watcher that fails keeps its last good output', async ($, on) => {
  const { clock, io } = files(on, { 'watch.json': { command: ['parse'] } as any })
  let ok = true
  io.run = () => (ok
    ? { exitCode: 0, stdout: JSON.stringify({ ...RUN, summary: 'from the watcher', updatedAt: undefined }), stderr: '' }
    : { exitCode: 1, stdout: '', stderr: 'boom' })
  await startWatched($)
  ok = false
  await clock.advance(5000)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /from the watcher/ })).toBeDefined()
  await ui.unmount()
})

test('a read that lands mid-write is tried again 300 ms later, with no further event', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': RUN }
  const { clock, io } = files(on, specs)
  await startWatched($)
  io.torn = true
  specs['tests.json'] = { ...RUN, summary: 'written whole', updatedAt: clock.now() }
  await changed($, 'tests.json')
  // The write finishes; no event says so.
  io.torn = false
  await clock.advance(350)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /written whole/ })).toBeDefined()
  await ui.unmount()
})

test('events that keep failing to read do not hold off the backstop', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': RUN }
  const { clock, io, scans } = files(on, specs)
  await startWatched($)
  io.torn = true
  const before = scans.count
  for (let i = 0; i < 100; i++) {
    specs['tests.json'] = { ...RUN, summary: `torn ${i}`, updatedAt: clock.now() }
    await changed($, 'tests.json')
    await clock.advance(300)
  }
  // 30 s of events, none read whole: the folder was still listed by the backstop.
  expect(scans.count).toBeGreaterThan(before)
})

test('a file rewritten in place, with no events at all, is caught by the backstop and then followed every second', async ($, on) => {
  const specs: Record<string, Spec> = { 'tests.json': { ...RUN, state: 'done', finished: true } }
  const { clock } = files(on, specs)
  await startWatched($)
  // A new run in the same file; the watch reports none of its writes.
  let i = 0
  const write = () => {
    i += 1
    specs['tests.json'] = { ...RUN, id: 'run-2', summary: `write ${i}`, updatedAt: clock.now() }
  }
  for (let t = 0; t < 30; t++) {
    write()
    await clock.advance(1000)
  }
  let ui = await mount($)
  const first = (await ui.find({ type: 'Text', text: /write \d+/ }))?.text ?? ''
  expect(first).toContain('write')
  await ui.unmount()
  // Caught once, it is checked every second: the band keeps up with each write.
  write()
  await clock.advance(1000)
  ui = await mount($)
  expect(await ui.find({ type: 'Text', text: new RegExp(`write ${i}\\b`) })).toBeDefined()
  await ui.unmount()
})
