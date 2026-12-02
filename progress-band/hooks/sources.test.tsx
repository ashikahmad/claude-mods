import { expect, mock, test } from 'claude-code/testing'
import type { On, RenderPropsOf } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import type { Spec } from '../types'

const NOW = 1_800_000_000_000
const CENTRAL = '/h/.claude/progress'
const SESSION = `${CENTRAL}/sessions/S1`
const JOBS = '/h/jobs/imports'

const spec = (title: string, ago = 1000): Spec => ({ id: title, title, summary: 'running', state: 'running', updatedAt: NOW - ago })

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

// Stands for the engine: a set of folders, each with its spec files.
function folders(on: On, byDir: Record<string, Record<string, Spec>>) {
  mock.env(on, { HOME: '/h' })
  const clock = mock.clock(on, { now: NOW })
  on('session.id', () => ({ value: 'S1' }) as any)
  on('session.cwd', () => ({ value: '/h/work' }) as any)
  on('fs.exists', ($, e) => ({ value: e.path in byDir }))
  on('fs.list', ($, e) => ({
    value: Object.keys(byDir[e.path] ?? {}).map(name => ({ name, kind: 'file' as const, size: 1, mtimeMs: mtimeOf(byDir[e.path]?.[name]), isLink: false })),
  }))
  on('fs.read', ($, e) => {
    const dir = e.path.slice(0, e.path.lastIndexOf('/'))
    return { value: JSON.stringify(byDir[dir]?.[e.path.slice(dir.length + 1)]) }
  })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: NOW - 1000, isLink: false } }))
  const ran: string[] = []
  on('process.run', ($, e) => {
    ran.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as any
  })
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('classic.SessionStart', () => ({}))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine band</Text>
  })
  return { clock, ran }
}

const start = ($: Engine) => $.session.start({ cwd: '/h/work', surface: 'terminal', isInteractive: true })
const band = async ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') => $.ui.mount({ plugin: 'progress-band', surface, ...BAND })
const run = ($: Engine, args: string) => $.command.run({ command: 'progress', args } as any)

for (const surface of ['terminal', 'desktop'] as const) {
  test(`this session's run comes first, labelled, with the others counted (${surface})`, async ($, on) => {
    folders(on, { [CENTRAL]: { 'build.json': spec('Release build', 500) }, [SESSION]: { 'tests.json': spec('Unit tests', 2000) } })
    await start($)
    const ui = await band($, surface)
    expect((await ui.find({ type: 'Text', text: /Unit tests/ }))?.text).toContain('Unit tests')
    expect((await ui.find({ type: 'Text', text: /Release build/ }))?.text).toBeUndefined()
    expect((await ui.find({ type: 'Text', text: /^session · \+1$/ }))?.text).toBe('session · +1')
    await ui.unmount()
  })
}

test('a live run elsewhere comes before a stale one in this session', async ($, on) => {
  folders(on, { [CENTRAL]: { 'build.json': spec('Release build', 500) }, [SESSION]: { 'tests.json': spec('Unit tests', 10 * 60 * 1000) } })
  await start($)
  const ui = await band($)
  expect((await ui.find({ type: 'Text', text: /Release build/ }))?.text).toContain('Release build')
  expect((await ui.find({ type: 'Text', text: /^central · \+1$/ }))?.text).toBe('central · +1')
  await ui.unmount()
})

test('with no session run, central shows, labelled central', async ($, on) => {
  folders(on, { [CENTRAL]: { 'build.json': spec('Release build') } })
  await start($)
  const ui = await band($)
  expect((await ui.find({ type: 'Text', text: /Release build/ }))?.text).toContain('Release build')
  expect((await ui.find({ type: 'Text', text: /^central$/ }))?.text).toBe('central')
  await ui.unmount()
})

test('show central pins it for this session; show alone goes back to automatic', async ($, on) => {
  folders(on, { [CENTRAL]: { 'build.json': spec('Release build') }, [SESSION]: { 'tests.json': spec('Unit tests') } })
  await start($)
  await run($, 'show central')
  let ui = await band($)
  expect((await ui.find({ type: 'Text', text: /Release build/ }))?.text).toContain('Release build')
  expect((await ui.find({ type: 'Text', text: /^central$/ }))?.text).toBe('central')
  await ui.unmount()
  await run($, 'show')
  ui = await band($)
  expect((await ui.find({ type: 'Text', text: /Unit tests/ }))?.text).toContain('Unit tests')
  await ui.unmount()
})

test('a watched folder ranks above central and is labelled by its name; ~ is home', async ($, on) => {
  folders(on, { [CENTRAL]: { 'build.json': spec('Release build') }, [JOBS]: { 'import.json': spec('Nightly import') } })
  await start($)
  await run($, 'watch ~/jobs/imports')
  const ui = await band($)
  expect((await ui.find({ type: 'Text', text: /Nightly import/ }))?.text).toContain('Nightly import')
  expect((await ui.find({ type: 'Text', text: /^imports · \+1$/ }))?.text).toBe('imports · +1')
  await ui.unmount()
  await run($, 'unwatch ~/jobs/imports')
  const after = await band($)
  expect((await after.find({ type: 'Text', text: /Release build/ }))?.text).toContain('Release build')
  await after.unmount()
})

test('show <folder> pins a folder, watching it if it was not', async ($, on) => {
  folders(on, { [SESSION]: { 'tests.json': spec('Unit tests') }, [JOBS]: { 'import.json': spec('Nightly import') } })
  await start($)
  await run($, `show ${JOBS}`)
  const ui = await band($)
  expect((await ui.find({ type: 'Text', text: /Nightly import/ }))?.text).toContain('Nightly import')
  expect((await ui.find({ type: 'Text', text: /^imports$/ }))?.text).toBe('imports')
  await ui.unmount()
})

test("Claude's system prompt names this session's folder", async ($, on) => {
  folders(on, {})
  on('prompt.compose', () => ({ sections: [] }) as any)
  await start($)
  const r = (await ($ as any).prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [], sections: [] })) as { sections: { id: string; text: string }[] }
  const note = r.sections.find(s => s.id === 'progress-band:folder')
  expect(note?.text).toContain(SESSION)
})

test('the desktop band has a close control that hides the run; the terminal has none of its own', async ($, on) => {
  folders(on, { [SESSION]: { 'tests.json': spec('Unit tests') } })
  await start($)
  const term = await band($, 'terminal')
  expect(await term.find({ type: 'Button', key: 'progress-hide' } as any)).toBeUndefined()
  await term.unmount()
  const ui = await band($, 'desktop')
  expect((await ui.find({ type: 'Button', key: 'progress-hide' } as any))?.props).toMatchObject({ plain: true, dimColor: true, label: '✕' })
  await ui.press({ key: 'progress-hide' } as any)
  expect((await ui.find({ type: 'Text', text: /Unit tests/ }))?.text).toBeUndefined()
  await ui.unmount()
})

test('a folder watched mid-session is listed every 2 s; /progress says which folders are watched and which polled', async ($, on) => {
  const byDir: Record<string, Record<string, Spec>> = { [CENTRAL]: {}, [SESSION]: {}, [JOBS]: {} }
  const { clock } = folders(on, byDir)
  await start($)
  const started = await $.classic.SessionStart({ source: 'startup' } as any)
  expect((started as any).watchPaths).toEqual([CENTRAL, SESSION])
  await run($, 'watch ~/jobs/imports')
  byDir[JOBS]!['import.json'] = spec('Nightly import')
  // Nothing watches it, so a timer lists it: within 2 s, with no prompt.
  await clock.advance(2000)
  const ui = await band($)
  expect((await ui.find({ type: 'Text', text: /Nightly import/ }))?.text).toContain('Nightly import')
  await ui.unmount()
  const report = (await run($, '')) as any
  expect(report.text).toContain(`session: ${SESSION} (watched)`)
  expect(report.text).toContain(`central: ${CENTRAL} (watched)`)
  expect(report.text).toContain(`imports: ${JOBS} (polled every 2 s)`)
})

test('Always-watch folders are watched from the start, after the session and central folders', { options: { folders: '~/jobs/imports, ~/missing' } } as any, async ($, on) => {
  folders(on, { [CENTRAL]: {}, [SESSION]: {}, [JOBS]: {} })
  await start($)
  const started = await $.classic.SessionStart({ source: 'startup' } as any)
  // A folder that is not there is not named to the watch.
  expect((started as any).watchPaths).toEqual([CENTRAL, SESSION, JOBS])
})

test('/progress hide hides the run until one with another id appears', async ($, on) => {
  const byDir: Record<string, Record<string, Spec>> = { [SESSION]: { 'tests.json': spec('Unit tests') } }
  folders(on, byDir)
  await start($)
  expect(((await run($, 'hide')) as any).text).toContain('Hidden until a new run: Unit tests')
  let ui = await band($)
  expect(await ui.find({ type: 'Text', text: /Unit tests/ })).toBeUndefined()
  await ui.unmount()
  byDir[SESSION]!['tests.json'] = spec('Unit tests, again')
  await run($, '')
  ui = await band($)
  expect((await ui.find({ type: 'Text', text: /Unit tests, again/ }))?.text).toContain('Unit tests, again')
  await ui.unmount()
})

test("each subagent's brief names this session's folder", async ($, on) => {
  folders(on, {})
  let brief = ''
  on('agent.spawn', ($, e) => {
    brief = e.prompt
    return { model: 'm', agentId: 'a1' } as any
  })
  await start($)
  await ($ as any).agent.spawn({ prompt: 'Run the tests.', tool_use_id: 't1' })
  expect(brief).toContain('Run the tests.')
  expect(brief).toContain(SESSION)
})

test("the session's folder is removed when the session ends, but not on /clear", async ($, on) => {
  const { ran } = folders(on, {})
  on('session.end', ($, e) => ({ sessionId: e.sessionId }) as any)
  await start($)
  await ($ as any).session.end({ reason: 'clear', sessionId: 'S1', resume: {} })
  expect(ran.filter(r => r.startsWith('rm '))).toHaveLength(0)
  await ($ as any).session.end({ reason: 'prompt_input_exit', sessionId: 'S1', resume: {} })
  expect(ran).toContain(`rm -rf ${SESSION}`)
})
