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

// Stands for the engine: a set of folders, each with its spec files.
function folders(on: On, byDir: Record<string, Record<string, Spec>>) {
  mock.env(on, { HOME: '/h' })
  mock.clock(on, { now: NOW })
  on('session.id', () => ({ value: 'S1' }) as any)
  on('session.cwd', () => ({ value: '/h/work' }) as any)
  on('fs.exists', ($, e) => ({ value: e.path in byDir }))
  on('fs.list', ($, e) => ({
    value: Object.keys(byDir[e.path] ?? {}).map(name => ({ name, kind: 'file' as const, size: 1, mtimeMs: NOW - 1000, isLink: false })),
  }))
  on('fs.read', ($, e) => {
    const dir = e.path.slice(0, e.path.lastIndexOf('/'))
    return { value: JSON.stringify(byDir[dir]?.[e.path.slice(dir.length + 1)]) }
  })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: NOW - 1000, isLink: false } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine band</Text>
  })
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
