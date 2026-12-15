import { expect, mock, test } from 'claude-code/testing'

const PATH = '/home/me/ClaudeToDos/-src-app.md'

const PANE = {
  plugin: 'todo-pane',
  component: 'Pane',
  requestId: 'todo',
  props: {
    title: 'TODO',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

/** The muted count beside each group's title, in order. */
async function summaries(ui: any): Promise<string[]> {
  return ((await ui.findAll({ type: 'Text', text: /^(Empty|No match|\d+\/\d+|\d+ of \d+|\d+ skipped)$/ })) as any[]).map(t => t.text)
}

/** Presses an entry of the header's ⋯ menu: the menu opens, the entry runs, the menu closes. */
async function choose(ui: any, key: string) {
  await ui.press({ key: 'todo-menu' })
  await ui.press({ key })
}

/** How many open notes, each one Markdown block, hold `text`. */
async function notesOpen(ui: any, text: string): Promise<number> {
  return ((await ui.findAll({ type: 'Markdown' })) as any[]).filter(md => md.props.text.includes(text)).length
}

/** A list with ids, as 0.11 writes it: ` ^1`, ` ^2`… in file order, and the counter. */
function ids(text: string): string {
  let n = 0
  const lines = text.split('\n').map(line => (/^- \[.\]/.test(line.replace(/\r$/, '')) ? line.replace(/(\r?)$/, ` ^${++n}$1`) : line))
  if (n === 0) return text
  const cr = text.includes('\r\n') ? '\r' : ''
  const title = lines.findIndex(line => /^#\s/.test(line))
  lines.splice(title + 1, 0, `<!-- todo-pane next-id: ${n + 1} -->${cr}`)
  return lines.join('\n')
}

/** A list as written before ids: each ` ^n` and the counter taken off. */
function plain(text: string | undefined): string | undefined {
  // At the file's top a counter is followed by the blank line the pane writes before a group.
  return text?.replace(/^<!-- todo-pane next-id: \d+ -->\r?\n(?=\r?\n##)\r?\n/, '').replace(/^<!-- todo-pane next-id: \d+ -->\r?\n/m, '').replace(/ \^\d+(\r?)$/gm, '$1')
}

/** A fake host: HOME, a session started in /src/app, and one file system. */
function fakeHost(
  on: any,
  files: Map<string, string>,
  where = { project: '/src/app', cwd: '/src/app' },
  broken = new Set<string>(),
  withIds = true,
) {
  if (withIds) for (const [path, text] of files) if (path.endsWith('.md')) files.set(path, ids(text))
  const ran: string[][] = []
  on('process.run', (_: any, e: any) => {
    const argv: string[] = e.argv
    ran.push(argv)
    if (argv[0] === 'printenv') return { value: { exitCode: 0, stdout: '/home/me\n', stderr: '' } }
    if (argv[0] === 'mv') {
      const [from, to] = argv.slice(-2)
      files.set(to, files.get(from)!)
      files.delete(from)
    }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('process.hookEnv', () => ({ value: { CLAUDE_PROJECT_DIR: where.project } }))
  on('session.cwd', () => ({ value: where.cwd }))
  on('fs.exists', (_: any, e: any) => ({ value: files.has(e.path) || [...files.keys()].some(k => k.startsWith(`${e.path}/`)) }))
  const counts = { stat: 0 }
  on('fs.stat', (_: any, e: any) => {
    counts.stat += 1
    return { value: { kind: 'file', size: 1, mtimeMs: files.get(e.path)!.length, isLink: false } }
  })
  on('fs.read', (_: any, e: any) => {
    if (broken.has(e.path)) throw new Error('EIO: boom')
    return { value: files.get(e.path) }
  })
  on('fs.write', (_: any, e: any) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  // Each file right in the folder, and each folder a file lies deeper in, once.
  on('fs.list', (_: any, e: any) => {
    const base = e.path === '/' ? '' : e.path
    const seen = new Map<string, 'file' | 'dir'>()
    for (const k of files.keys()) {
      if (!k.startsWith(`${base}/`)) continue
      const [name, ...deeper] = k.slice(base.length + 1).split('/')
      if (!seen.has(name!) || deeper.length > 0) seen.set(name!, deeper.length > 0 ? 'dir' : 'file')
    }
    return { value: [...seen].map(([name, kind]) => ({ name, kind, size: 1, mtimeMs: 1, isLink: false })) }
  })
  on('fs.remove', (_: any, e: any) => {
    files.delete(e.path)
    return { value: undefined }
  })
  // The account's store, each key with a version, as sessions share it.
  const store = new Map<string, { value: unknown; version: number }>()
  const storeIs = { broken: false }
  on('store.get', (_: any, e: any) => {
    const held = store.get(e.key)
    return e.isVersioned ? { value: held?.value, version: held?.version ?? 0 } : { value: held?.value }
  })
  on('store.set', (_: any, e: any) => {
    if (storeIs.broken) throw new Error('store locked')
    const version = store.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isSet: false, version } }
    store.set(e.key, { value: e.value, version: version + 1 })
    return { value: { isSet: true, version: version + 1 } }
  })
  on('store.delete', (_: any, e: any) => {
    const version = store.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isDeleted: false, version } }
    store.delete(e.key)
    return { value: { isDeleted: true, version: 0 } }
  })
  on('command.register', () => ({ value: { command: 'todo' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  // The pane is open unless a test closes it.
  const panes = { isOpen: true }
  on('ui.panes', () => ({
    value: panes.isOpen ? [{ id: 'todo', title: 'TODO', isShown: true, isFocused: false, isPlaced: true }] : [],
  }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }))
  // What settings hooks answer when none is configured.
  on('classic.SessionStart', () => ({}))
  on('classic.FileChanged', () => ({}))
  on('classic.Stop', () => ({}))
  return { ran, panes, counts, store, storeIs }
}

test('commands keep the markdown; the file is named for the start folder', async ($, on) => {
  const files = new Map<string, string>()
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  await $.command.run({ command: 'todo', args: 'add Write the parser' })
  await $.command.run({ command: 'todo', args: 'add Add tests' })
  await $.command.run({ command: 'todo', args: 'add <1 Ship it' })
  // Each has an id from the start, which stays as it moves: 1, 2, and 3 on top.
  await $.command.run({ command: 'todo', args: 'start 2' })
  await $.command.run({ command: 'todo', args: 'done 2' })
  await $.command.run({ command: 'todo', args: 'start 1' })
  await $.command.run({ command: 'todo', args: 'start 3' })
  await $.command.run({ command: 'todo', args: 'mv 2 <1' })

  const text = files.get(PATH)!
  // The counter sits under the title.
  expect(text.startsWith('# TODO · app\n<!-- todo-pane next-id: 4 -->\n\nFolder: /src/app\n')).toBe(true)
  expect(text.endsWith(
    [
      '- [*] Ship it ^3',
      '- [x] Add tests ^2',
      '- [/] Write the parser ^1',
      '',
    ].join('\n'),
  )).toBe(true)
})

test('a hand-written file keeps its notes and other lines', async ($, on) => {
  const files = new Map([[PATH, '# Mine\n\nSome intro.\n\n- [ ] One\n  a note\n- [X] Two `1234567`\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  await $.command.run({ command: 'todo', args: 'half 1' })

  // A state change touches only its line: Two keeps its capital X.
  expect(plain(files.get(PATH))).toBe('# Mine\n\nSome intro.\n\n- [/] One\n  a note\n- [X] Two `1234567`\n')
})

test('the pane lists the items, and a press on a box ticks it and unticks it', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n- [x] Two\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /One/ }))?.text).toBe('One ^1')
  await ui.press({ key: 'todo-1' })
  expect(plain(files.get(PATH))).toBe('- [x] One\n- [x] Two\n')
  await ui.press({ key: 'todo-2' })
  expect(plain(files.get(PATH))).toBe('- [x] One\n- [ ] Two\n')
  await ui.unmount()
})

test('skip marks an item won\u2019t do: crossed out, out of the count, and a press reopens it', async ($, on) => {
  const files = new Map([[PATH, '- [x] One\n- [ ] Two\n- [ ] Three\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  await $.command.run({ command: 'todo', args: 'skip 3' })
  expect(plain(files.get(PATH))).toBe('- [x] One\n- [ ] Two\n- [-] Three\n')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /of 2 done/ }))?.text).toContain('1 of 2 done')
  const row = (await ui.find({ type: 'Text', text: /Three/ } as any)) as any
  expect(row.children.find((c: any) => c.children?.[0] === 'Three')?.props).toMatchObject({ strikethrough: true })
  await ui.press({ key: 'todo-3' })
  expect(plain(files.get(PATH))).toBe('- [x] One\n- [ ] Two\n- [ ] Three\n')
  await ui.unmount()

  await $.command.run({ command: 'todo', args: 'skip 2' })
  await $.command.run({ command: 'todo', args: 'clear' })
  expect(plain(files.get(PATH))).toBe('- [ ] Three\n')
})

test('after /clear empties the state, the next look shows the unchanged file again', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n']])
  fakeHost(on, files)
  // What a /clear leaves: the session's view back at its start, until the plugin writes it again.
  let isCleared = false
  on('state.get', async (_: any, e: any, next: any) => {
    const held = await next(e)
    return isCleared && e.key === 'view' ? { ...held, value: { groups: [], items: [] } } : held
  })
  on('state.set', (_: any, e: any, next: any) => {
    if (e.key === 'view') isCleared = false
    return next(e)
  })
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  isCleared = true
  await $.classic.Stop({ stop_hook_active: false })
  expect(isCleared).toBe(false)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /One/ }))?.text).toBe('One ^1')
  await ui.unmount()
})

test('groups: headings round-trip, add and mv find a group by a word', async ($, on) => {
  const files = new Map([[
    PATH,
    [
      '# List',
      '',
      '- [ ] Loose',
      '',
      '## Review of the parser',
      '',
      'Why this group exists.',
      '',
      '- [ ] Parser one',
      '  a note',
      '',
      '## Docs',
      '- [x] Docs one',
      '',
    ].join('\n'),
  ]])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  await $.command.run({ command: 'todo', args: 'add @parser Parser two' })
  await $.command.run({ command: 'todo', args: 'add Docs two' })
  await $.command.run({ command: 'todo', args: 'add ## Later' })
  await $.command.run({ command: 'todo', args: 'mv 1 @later' })
  await $.command.run({ command: 'todo', args: 'mv 5 >2' })

  expect(plain(files.get(PATH))).toBe(
    [
      '# List',
      '',
      '## Review of the parser',
      '',
      'Why this group exists.',
      '',
      '- [ ] Parser one',
      '  a note',
      '- [ ] Docs two',
      '- [ ] Parser two',
      '',
      '## Docs',
      '- [x] Docs one',
      '',
      '## Later',
      '- [ ] Loose',
      '',
    ].join('\n'),
  )
})

test('the pane shows each group with its done count', async ($, on) => {
  const files = new Map([[PATH, '## Alpha\n- [x] A1\n- [ ] A2\n\n## Beta\n- [ ] B1\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^Alpha/ }))?.text).toBe('Alpha')
  // The count sits in the muted line under each title.
  expect((await summaries(ui))[0]).toBe('1/2')
  expect((await summaries(ui))[1]).toBe('0/1')
  expect((await ui.find({ type: 'Text', text: /B1/ }))?.text).toBe('B1 ^3')
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the header says TODO: folder`, async ($, on) => {
    fakeHost(on, new Map([[PATH, '- [ ] One\n']]))
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })

    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^TODO: / }))?.text).toBe('TODO: app · 1 open')
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the field adds an item and shows a progress bar`, async ($, on) => {
    const files = new Map([[PATH, '## Alpha\n- [x] A1\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })

    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^1 of 1 done$/ })).toBeTruthy()
    // The terminal's bar fills the width the figure leaves (the pane is 50 columns here).
    if (surface === 'terminal') expect((await ui.find({ type: 'Text', text: /^━+$/ }))?.text.length).toBe(50 - '1 of 1 done'.length - 3)
    if (surface === 'desktop') expect(await ui.find({ type: 'Svg' })).toBeTruthy()
    // The terminal's bar is one line of text, not the surface's taller Progress.
    if (surface === 'terminal') expect(await ui.find({ type: 'Progress' })).toBeFalsy()
    // The terminal labels the field Add Task; the desktop draws a field of its own.
    const field = (await ui.find({ key: 'todo-add-0' })) as any
    expect(field?.props.label).toBe(surface === 'terminal' ? 'Add Task' : undefined)
    expect(field?.props.placeholder).toBe('@group New task #tag')
    // A new item lands ungrouped, above the first heading; @group files it.
    await ui.input({ key: 'todo-add-0', text: 'A2' })
    expect(plain(files.get(PATH))).toBe('- [ ] A2\n\n## Alpha\n- [x] A1\n')
    expect(await ui.find({ key: 'todo-add-1' })).toBeTruthy()
    await ui.input({ key: 'todo-add-1', text: '@al A3' })
    expect(plain(files.get(PATH))).toBe('- [ ] A2\n\n## Alpha\n- [x] A1\n- [ ] A3\n')
    await ui.unmount()
  })
}

test('desktop widget: a glance at the current and next item, no buttons', async ($, on) => {
  const files = new Map([[PATH, '- [x] Old\n- [*] Now\n- [ ] Later\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  // The current item carries its number, as the list and the /todo commands give it.
  expect((await ui.find({ type: 'Text', text: /Now/ }))?.text).toBe('▶ Now ^2')
  expect((await ui.find({ type: 'Text', text: /^Next/ }))?.text).toBe('Next: Later')
  expect(await ui.find({ type: 'Button' })).toBeFalsy()
  await ui.unmount()
})

test('a cd doesn\u2019t change the list; a branch never named it', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n']])
  const where = { project: '/src/app', cwd: '/src/app' }
  fakeHost(on, files, where)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  where.cwd = '/src/app/sub'
  await $.command.run({ command: 'todo', args: 'add Two' })
  expect(plain(files.get(PATH))).toBe('- [ ] One\n- [ ] Two\n')
  expect((await $.command.run({ command: 'todo', args: 'path' })).text).toBe(PATH)
})

test('desktop: ⋯ opens a row toolbar that makes an item current, the NOW card finishes it, notes show', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n  why it matters\n- [ ] Two\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^why/ }))?.text).toBe('why it matters')
  // The box shows its glyph, not a label in its place.
  expect((await ui.find({ key: 'todo-2' }))?.text).toBe('○')
  // ▶ and ⋯ on every row, hidden until hovered; no strip until ⋯ is pressed.
  const more = (await ui.find({ key: 'todo-more-1' })) as any
  expect(more?.props.label).toBe('More')
  expect(await ui.find({ key: 'todo-start-1' })).toBeTruthy()
  expect(await ui.find({ key: 'todo-bar-1' })).toBeFalsy()
  // ▶ on hover makes it current in one press.
  await ui.press({ key: 'todo-start-2' })
  expect(plain(files.get(PATH))).toBe('- [ ] One\n  why it matters\n- [*] Two\n')
  await $.command.run({ command: 'todo', args: 'reset 2' })
  await ui.press({ key: 'todo-more-1' })
  // Every state but the item's own, then ✎ Edit.
  const bar = ((await ui.findAll({ type: 'Button' })) as any[]).filter(b => String(b.key).startsWith('todo-bar-1-') || b.key === 'todo-edit-1')
  expect(bar.map(b => b.text)).toEqual(['▶ Start', '◐ Half', '? Ask', '✓ Done', '⊖ Skip', '✎ Edit'])
  expect(await ui.find({ key: 'todo-bar-1-reset' })).toBeFalsy()
  // A state closes the strip.
  await ui.press({ key: 'todo-bar-1-start' })
  expect(plain(files.get(PATH))).toBe('- [*] One\n  why it matters\n- [ ] Two\n')
  expect(await ui.find({ key: 'todo-bar-1' })).toBeFalsy()
  // One strip at a time: ⋯ on another row moves it there. Another made current: the old one goes half-done.
  await ui.press({ key: 'todo-more-1' })
  await ui.press({ key: 'todo-more-2' })
  expect(await ui.find({ key: 'todo-bar-1' })).toBeFalsy()
  await ui.press({ key: 'todo-bar-2-start' })
  expect(plain(files.get(PATH))).toBe('- [/] One\n  why it matters\n- [*] Two\n')
  // ⋯ again closes it with nothing changed; while open, ⋯ stays drawn (not hover-only) and ▶ goes.
  await ui.press({ key: 'todo-more-1' })
  expect((await ui.find({ key: 'todo-bar-1' }) as any)?.props.borderStyle).toBe('single')
  expect(await ui.find({ key: 'todo-start-1' })).toBeFalsy()
  await ui.press({ key: 'todo-more-1' })
  expect(await ui.find({ key: 'todo-bar-1' })).toBeFalsy()
  await ui.press({ key: 'todo-more-1' })
  await ui.press({ key: 'todo-bar-1-start' })
  await ui.press({ key: 'todo-now-done' })
  expect(plain(files.get(PATH))).toBe('- [x] One\n  why it matters\n- [/] Two\n')
  // Done rows keep ⋯, to reopen or skip them.
  expect(await ui.find({ key: 'todo-more-1' })).toBeTruthy()
  await ui.unmount()
})

test('terminal: ⋯ stays on every row, Start is in its strip, and no ▶ of its own', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'todo-start-1' })).toBeFalsy()
  await ui.press({ key: 'todo-more-1' })
  // A dim round border, as the ⋯ menu has, so the strip reads apart from the rows.
  expect((await ui.find({ key: 'todo-bar-1' }) as any)?.props.borderStyle).toBe('round')
  expect((await ui.find({ key: 'todo-bar-1' }) as any)?.props.borderDimColor).toBe(true)
  await ui.press({ key: 'todo-bar-1-start' })
  expect(plain(files.get(PATH))).toBe('- [*] One\n')
  // No descriptions: no Expand notes in the menu.
  await ui.press({ key: 'todo-menu' })
  expect(await ui.find({ key: 'todo-expand' })).toBeFalsy()
  expect(await ui.find({ key: 'todo-open' })).toBeTruthy()
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the ⋯ menu has a rule above Open file`, async ($, on) => {
    fakeHost(on, new Map([[PATH, '- [ ] One\n- [x] Two\n']]))
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'todo-menu' })
    const menu = JSON.stringify(await ui.find({ key: 'todo-menu-block' }))
    expect(menu.indexOf('"todo-menu-sep"')).toBeGreaterThan(menu.indexOf('"todo-clear"'))
    expect(menu.indexOf('"todo-menu-sep"')).toBeLessThan(menu.indexOf('"todo-open"'))
    // The menu hugs its entries under ⋯; the terminal's is sized in cells, its rule as wide as its longest entry.
    const block = (await ui.find({ key: 'todo-menu-block' })) as any
    expect(block?.props.alignSelf).toBe('flex-end')
    if (surface === 'terminal') {
      expect(block?.props.width).toBe('Help & shortcuts ✓'.length + 4)
      expect(menu).toContain(JSON.stringify('─'.repeat('Help & shortcuts ✓'.length)))
    }
    // A JSX comment written as // among children would be drawn as text.
    expect(JSON.stringify(ui.tree ?? (await ui.find({ key: 'todo-menu-block' })))).not.toContain('// ')
    // The tint on hover is the surface's to draw: a test's tree carries no hover props, reveals' included.
    await ui.unmount()
  })
}

test('vscode: like the terminal, ⋯ stays on every row, with no hover reveal', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'vscode', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await ui.find({ key: 'todo-start-1' })).toBeFalsy()
  expect(await ui.find({ key: 'todo-more-1' })).toBeTruthy()
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: sort mode moves tasks within and across groups`, async ($, on) => {
    const files = new Map([[PATH, '## A\n- [ ] a1\n- [ ] a2\n\n## B\n- [ ] b1\n\n## C\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })

    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ key: 'todo-up-1' })).toBeFalsy()
    await choose(ui, 'todo-sort')
    expect(await ui.find({ key: 'todo-add-0' })).toBeFalsy()

    // The arrows are keyed by id, so a1's stay its own as it moves.
    await ui.press({ key: 'todo-down-1' }) // a1 below a2
    expect(plain(files.get(PATH))).toBe('## A\n- [ ] a2\n- [ ] a1\n\n## B\n- [ ] b1\n\n## C\n')
    await ui.press({ key: 'todo-down-1' }) // a1 crosses into the top of B
    expect(plain(files.get(PATH))).toBe('## A\n- [ ] a2\n\n## B\n- [ ] a1\n- [ ] b1\n\n## C\n')
    await ui.press({ key: 'todo-down-3' }) // b1 into the empty group C
    expect(plain(files.get(PATH))).toBe('## A\n- [ ] a2\n\n## B\n- [ ] a1\n\n## C\n- [ ] b1\n')
    await ui.press({ key: 'todo-up-2' }) // already at the top: nothing changes
    expect(plain(files.get(PATH))).toBe('## A\n- [ ] a2\n\n## B\n- [ ] a1\n\n## C\n- [ ] b1\n')

    await choose(ui, 'todo-sort')
    expect(await ui.find({ key: 'todo-up-1' })).toBeFalsy()
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: reordering clears the way: no search, Help, NOW or notes; headings move whole groups`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] loose\n\n## A\n- [*] a1\n  a note\n- [x] a2\n\n## B\n- [ ] b1 #ios\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'todo-search-open' })
    await choose(ui, 'todo-help')
    await choose(ui, 'todo-hide')
    expect(await ui.find({ key: 'todo-now' })).toBeTruthy()
    expect(await ui.find({ key: 'todo-notes-2' })).toBeTruthy()

    await choose(ui, 'todo-sort')
    expect(await ui.find({ key: 'todo-search-block' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-help-block' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-now' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-notes-2' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-tag-4-ios' })).toBeFalsy()
    // Headings stay, with their counts; done tasks show, Hide done or not, as a move steps past them.
    expect(await summaries(ui)).toEqual(['0/1', '1/2', '0/1'])
    expect(await ui.find({ key: 'todo-up-3' })).toBeTruthy()
    // Reordering tasks, headings have no arrows. Reordering groups, each is its heading alone, with ▲▼;
    // Ungrouped, the items above the first heading, has none.
    expect(await ui.find({ key: 'todo-group-up-A' })).toBeFalsy()
    expect(((await ui.find({ key: 'todo-sort-tasks' })) as any)?.props.variant).toBe('primary')
    await ui.press({ key: 'todo-sort-groups' })
    expect(((await ui.find({ key: 'todo-sort-groups' })) as any)?.props.variant).toBe('primary')
    expect(await ui.find({ key: 'todo-up-3' })).toBeFalsy()
    expect(await summaries(ui)).toEqual(['0/1', '1/2', '0/1'])
    expect(await ui.find({ key: 'todo-group-up-Ungrouped' })).toBeFalsy()
    expect(((await ui.find({ key: 'todo-group-up-A' })) as any)?.props.dimColor).toBe(true)
    await ui.press({ key: 'todo-group-down-A' })
    expect(plain(files.get(PATH))).toBe('- [ ] loose\n\n## B\n- [ ] b1 #ios\n\n## A\n- [*] a1\n  a note\n- [x] a2\n')
    await ui.press({ key: 'todo-group-down-A' }) // already last: nothing changes
    expect(plain(files.get(PATH))).toBe('- [ ] loose\n\n## B\n- [ ] b1 #ios\n\n## A\n- [*] a1\n  a note\n- [x] a2\n')

    // ⌕ ends reordering, and what it hid comes back.
    await ui.press({ key: 'todo-search-open' })
    expect(await ui.find({ key: 'todo-up-1' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-search-block' })).toBeTruthy()
    expect(await ui.find({ key: 'todo-now' })).toBeTruthy()
    expect(await ui.find({ key: 'todo-notes-2' })).toBeTruthy()
    // So does Help.
    await choose(ui, 'todo-sort')
    await choose(ui, 'todo-help')
    expect(await ui.find({ key: 'todo-up-1' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-help-block' })).toBeTruthy()
    await ui.unmount()
  })
}

test('terminal: reordering says the keys; the focus on a task, or a press on its ▲▼, selects it', async ($, on) => {
  const files = new Map([[PATH, '## A\n- [ ] a1\n- [ ] a2\n\n## B\n- [ ] b1\n']])
  fakeHost(on, files)
  // The engine's own move of the ring, beneath the plugin's hook.
  on('ui.focus', { plugin: '*' }, () => ({}))
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const tint = async (k: string) => ((await ui.find({ key: `todo-row-${k}` })) as any)?.props.backgroundColor
  await choose(ui, 'todo-sort')
  // The terminal hears ↑↓ in the pane itself (a ui.key hook, which a test can't raise): no key area.
  expect((await ui.find({ type: 'Text', text: /^↑↓ select/ }))?.text).toBe('↑↓ select · Shift+↑↓ move · or ▲▼')
  expect(await tint('1')).toBeUndefined()
  // Tab landing on a task's ▲.
  await $.ui.focus({ component: 'Pane', requestId: 'todo', plugin: 'todo-pane', element: 'todo-up-3', origin: { kind: 'person' } })
  expect(await tint('3')).toBeTruthy()
  await ui.press({ key: 'todo-down-1' })
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] a2\n- [ ] a1\n\n## B\n- [ ] b1\n')
  expect(await tint('1')).toBeTruthy()
  expect(await tint('3')).toBeUndefined()
  // Done ends it, and the selection with it.
  await ui.press({ key: 'todo-sort-done' })
  await choose(ui, 'todo-sort')
  expect(await tint('1')).toBeUndefined()
  await ui.unmount()
})

test('desktop: the reorder bar’s key area takes ↑↓ to select and Shift+↑↓ to move, tasks or groups', async ($, on) => {
  const files = new Map([[PATH, '## A\n- [ ] a1\n- [ ] a2\n\n## B\n- [ ] b1\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const key = (k: string, shift = false) => ui.key({ key: k, in: 'todo-sort-keys', ...(shift ? { shift: true as const } : {}) })
  const tint = async (k: string) => ((await ui.find({ key: `todo-row-${k}` })) as any)?.props.backgroundColor
  await choose(ui, 'todo-sort')
  expect(await ui.find({ key: 'todo-sort-keys' })).toBeTruthy()
  await key('down') // nothing selected: ↓ takes the first
  expect(await tint('1')).toBeTruthy()
  await key('down')
  expect(await tint('1')).toBeUndefined()
  expect(await tint('2')).toBeTruthy()
  await key('down', true) // a2 into the top of B
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] a1\n\n## B\n- [ ] a2\n- [ ] b1\n')
  expect(await tint('2')).toBeTruthy() // the selection goes with it
  await key('up', true)
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] a1\n- [ ] a2\n\n## B\n- [ ] b1\n')
  await key('up', true) // a2 above a1
  await key('up', true) // at the top already: nothing changes
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] a2\n- [ ] a1\n\n## B\n- [ ] b1\n')
  // Groups: each heading alone; ↑↓ select one, Shift+↑↓ move it.
  await ui.press({ key: 'todo-sort-groups' })
  expect(await ui.find({ key: 'todo-row-1' })).toBeFalsy()
  await key('down')
  await key('down', true)
  expect(plain(files.get(PATH))).toBe('## B\n- [ ] b1\n\n## A\n- [ ] a2\n- [ ] a1\n')
  // Not reordering, the keys do nothing.
  await ui.press({ key: 'todo-sort-done' })
  expect(await ui.find({ key: 'todo-sort-keys' })).toBeFalsy()
  await ui.unmount()
})

test('desktop: with one group or none, Reorder is for tasks alone: no switch', async ($, on) => {
  fakeHost(on, new Map([[PATH, '- [ ] one\n- [ ] two\n']]))
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await choose(ui, 'todo-sort')
  expect(await ui.find({ key: 'todo-sort-groups' })).toBeFalsy()
  expect(await ui.find({ key: 'todo-sort-keys' })).toBeTruthy()
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: ⋯ on the NOW card sets any other state or edits it; Done stays beside it`, async ($, on) => {
    const files = new Map([[PATH, '- [*] Now one\n- [ ] Next\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ key: 'todo-now-done' })).toBeTruthy()
    expect(await ui.find({ key: 'todo-bar-now' })).toBeFalsy()
    await ui.press({ key: 'todo-more-now' })
    // The states but its own and Done (its own button), then ✎ Edit.
    expect(await ui.find({ key: 'todo-bar-now-start' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-bar-now-done' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-edit-now' })).toBeTruthy()
    expect(((await ui.find({ key: 'todo-bar-now' })) as any)?.props.borderStyle).toBe(surface === 'terminal' ? 'round' : 'single')
    await ui.press({ key: 'todo-bar-now-skip' })
    expect(plain(files.get(PATH))).toBe('- [-] Now one\n- [ ] Next\n')
    expect(await ui.find({ key: 'todo-now' })).toBeFalsy()
    await ui.unmount()
  })
}

test('/todo mv @group <@other or >@other moves a whole group; Ungrouped stays first', async ($, on) => {
  const files = new Map([[PATH, '- [ ] loose\n\n## A\n- [ ] a1\n\n## B\nAbout B.\n\n- [ ] b1\n\n## C\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const run = async (args: string) => (await $.command.run({ command: 'todo', args })).text
  expect(await run('mv @B <@A')).toBe('Moved group B before A.')
  expect(plain(files.get(PATH))).toBe('- [ ] loose\n\n## B\n\nAbout B.\n\n- [ ] b1\n\n## A\n- [ ] a1\n\n## C\n')
  expect(await run('mv @b >@c')).toBe('Moved group B after C.')
  expect(plain(files.get(PATH))).toBe('- [ ] loose\n\n## A\n- [ ] a1\n\n## C\n\n## B\n\nAbout B.\n\n- [ ] b1\n')
  expect(await run('mv @- <@A')).toMatch(/^Ungrouped .* stays first/)
  expect(await run('mv @A >@-')).toMatch(/^Ungrouped .* stays first/)
  expect(await run('mv @A <@A')).toBe('A group can’t move next to itself.')
  expect(await run('mv @Z <@A')).toMatch(/^No group "Z"/)
  expect(await run('mv @A @C')).toMatch(/^Usage: \/todo mv @group/)
  expect(await run('mv @ <@A')).toMatch(/^Name a group after @/)
})

test('clear removes done items: everywhere, in one group, or keeping the last few; an emptied group goes', async ($, on) => {
  const start = '## A\n- [x] a1\n- [x] a2\n\n## B\n- [x] b1\n- [ ] b2\n- [x] b3\n\n## C\n'
  const files = new Map([[PATH, start]])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  await $.command.run({ command: 'todo', args: 'clear @B keep 1' })
  expect(plain(files.get(PATH))).toBe('## A\n- [x] a1\n- [x] a2\n\n## B\n- [ ] b2\n- [x] b3\n\n## C\n')
  await $.command.run({ command: 'todo', args: 'clear keep 2' })
  expect(plain(files.get(PATH))).toBe('## A\n- [x] a2\n\n## B\n- [ ] b2\n- [x] b3\n\n## C\n')
  await $.command.run({ command: 'todo', args: 'clear' })
  // A is emptied by the clear and goes; C was empty already and stays.
  expect(plain(files.get(PATH))).toBe('## B\n- [ ] b2\n\n## C\n')
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Hide Done folds done items; Clear Done asks first`, async ($, on) => {
    const lines = ['## A', ...[1, 2, 3, 4, 5, 6].map(n => `- [x] d${n}`), '- [ ] open']
    const files = new Map([[PATH, lines.join('\n') + '\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })

    const ui = await $.ui.mount({ ...PANE, surface })
    await choose(ui, 'todo-hide')
    expect((await summaries(ui))[0]).toBe('6/7')
    expect(await ui.find({ type: 'Text', text: /d1/ })).toBeFalsy()
    // The fold line says how many, and shows them again.
    expect((await ui.find({ key: 'todo-show-done-0' }))?.text).toBe('✓ 6 done · show')
    await ui.press({ key: 'todo-show-done-0' })
    expect(await ui.find({ type: 'Text', text: /d1/ })).toBeTruthy()
    expect(await ui.find({ key: 'todo-show-done-0' })).toBeFalsy()

    // Nothing goes until an answer.
    await choose(ui, 'todo-clear')
    expect(plain(files.get(PATH))).toBe(lines.join('\n') + '\n')
    await ui.press({ key: 'todo-clear-cancel' })
    expect(await ui.find({ key: 'todo-clear-all' })).toBeFalsy()

    await choose(ui, 'todo-clear')
    await ui.press({ key: 'todo-clear-keep' })
    expect(plain(files.get(PATH))).toBe('## A\n- [x] d2\n- [x] d3\n- [x] d4\n- [x] d5\n- [x] d6\n- [ ] open\n')
    await choose(ui, 'todo-clear')
    // Five or fewer: only All and Cancel.
    expect(await ui.find({ key: 'todo-clear-keep' })).toBeFalsy()
    await ui.press({ key: 'todo-clear-all' })
    expect(plain(files.get(PATH))).toBe('## A\n- [ ] open\n')
    await ui.press({ key: 'todo-menu' })
    expect(await ui.find({ key: 'todo-clear' })).toBeFalsy()
    await ui.press({ key: 'todo-menu' })
    // Undo puts back what the clear took, the file as it was.
    expect((await ui.find({ type: 'Text', text: /^Cleared/ }))?.text).toBe('Cleared 5 done items')
    await ui.press({ key: 'todo-undo' })
    expect(plain(files.get(PATH))).toBe('## A\n- [x] d2\n- [x] d3\n- [x] d4\n- [x] d5\n- [x] d6\n- [ ] open\n')
    expect(await ui.find({ key: 'todo-undo' })).toBeFalsy()
    await ui.unmount()
  })
}

test('Undo after Clear Done puts nothing back once the list changed since', async ($, on) => {
  const files = new Map([[PATH, '- [x] a\n- [ ] b\n']])
  const toasts: string[] = []
  on('ui.toast', (_: any, e: any) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await choose(ui, 'todo-clear')
  await ui.press({ key: 'todo-clear-all' })
  expect(plain(files.get(PATH))).toBe('- [ ] b\n')
  await $.command.run({ command: 'todo', args: 'add c' })
  await ui.press({ key: 'todo-undo' })
  expect(plain(files.get(PATH))).toBe('- [ ] b\n- [ ] c\n')
  expect(toasts.some(text => /changed after the clear/.test(text))).toBe(true)
  expect(await ui.find({ key: 'todo-undo' })).toBeFalsy()
  await ui.unmount()
})

test('desktop: a group heading clears only its own done items', async ($, on) => {
  const files = new Map([[PATH, '## A\n- [x] a1\n- [ ] a2\n\n## B\n- [x] b1\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'todo-clear-group-A' })
  expect((await ui.find({ type: 'Text', text: /^Clear 1 done item in A/ }))?.text).toBe('Clear 1 done item in A?')
  await ui.press({ key: 'todo-clear-all' })
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] a2\n\n## B\n- [x] b1\n')
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the ▷ that starts a description shows it whole, wrapped`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] One\n  first line\n  second line\n    - a sub-point\n- [ ] Two\n- [*] Three\n  now note\n  more now\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })

    const ui = await $.ui.mount({ ...PANE, surface })
    // No description, no toggle. The current item has one in its row and one in the NOW card.
    expect(await ui.find({ key: 'todo-notes-2' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-notes-3' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^second/ })).toBeFalsy()

    // The toggle starts the description's line, a space after it; the title's line has none.
    expect((await ui.find({ key: 'todo-notes-1' }))?.text).toBe('▷ ')
    const boxes = (await ui.findAll({ type: 'Box' })) as any[]
    const around = boxes
      .map(box => JSON.stringify(box))
      .filter(text => text.includes('"todo-notes-1"'))
      .sort((a, b) => a.length - b.length)
    const line = around.find(text => text.includes('first line'))!
    expect(line).toBeTruthy()
    expect(line.includes('One')).toBe(false)
    // On the desktop its box is pulled back half a cell, the inset the desktop gives a button's label.
    const toggleBox = boxes.find(box => JSON.stringify(box) === around[0])
    expect(toggleBox?.props.marginLeft).toBe(surface === 'desktop' ? -0.5 : 0)
    await ui.press({ key: 'todo-notes-1' })
    // Open, the notes are one block of markdown, the shared indent off, so the sub-point stays nested.
    expect((await ui.find({ key: 'todo-note-1' }))?.props.text).toBe('first line\nsecond line\n  - a sub-point')
    await ui.press({ key: 'todo-notes-1' })
    expect(await ui.find({ key: 'todo-note-1' })).toBeFalsy()

    // The card and the row open apart, so the long text shows once.
    await ui.press({ key: 'todo-notes-now' })
    expect(await notesOpen(ui, 'more now')).toBe(1)
    await ui.press({ key: 'todo-notes-3' })
    expect(await notesOpen(ui, 'more now')).toBe(2)
    // Expand notes (in ⋯) opens the list's descriptions, and each row's ▷ turns to ▽; Collapse notes folds them.
    // The NOW card keeps its own.
    await ui.press({ key: 'todo-notes-now' }) // the card closed again
    await ui.press({ key: 'todo-menu' })
    expect((await ui.find({ key: 'todo-expand' }))?.text).toBe('Expand notes')
    await ui.press({ key: 'todo-menu' })
    await choose(ui, 'todo-expand')
    expect(await notesOpen(ui, 'second')).toBe(1)
    expect(await notesOpen(ui, 'more now')).toBe(1)
    for (const key of ['todo-notes-1', 'todo-notes-3']) expect((await ui.find({ key }))?.text).toBe('▽ ')
    expect((await ui.find({ key: 'todo-notes-now' }))?.text).toBe('▷ ')
    await ui.press({ key: 'todo-menu' })
    expect((await ui.find({ key: 'todo-expand' }))?.text).toBe('Collapse notes')
    await ui.press({ key: 'todo-menu' })
    await ui.press({ key: 'todo-notes-now' }) // the card open
    await choose(ui, 'todo-expand')
    expect(await notesOpen(ui, 'second')).toBe(0)
    expect(await notesOpen(ui, 'more now')).toBe(1)
    for (const key of ['todo-notes-1', 'todo-notes-3']) expect((await ui.find({ key }))?.text).toBe('▷ ')
    // Opening a description leaves the file as it was.
    expect(plain(files.get(PATH))).toBe('- [ ] One\n  first line\n  second line\n    - a sub-point\n- [ ] Two\n- [*] Three\n  now note\n  more now\n')
    await ui.unmount()
  })
}

test('the engine watches the list and its folder from the start; a change is read then, not on a timer', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n']])
  const clock = mock.clock(on)
  const { ran } = fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const started = await $.classic.SessionStart({ source: 'startup' })
  expect(started.watchPaths).toEqual(['/home/me/ClaudeToDos', PATH])
  // The folder is made first, so it can be watched before the first list is written.
  expect(ran.some(argv => argv.join(' ') === 'mkdir -p /home/me/ClaudeToDos')).toBe(true)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  files.set(PATH, '- [ ] One\n- [ ] Two\n')
  await clock.advance(60_000)
  expect(await ui.find({ type: 'Text', text: /Two/ })).toBeFalsy()
  await $.classic.FileChanged({ file_path: PATH, event: 'change' })
  expect((await ui.find({ type: 'Text', text: /Two/ }))?.text).toBe('Two ^·')

  files.set(PATH, '- [ ] One\n- [ ] Two\n- [ ] Three\n')
  await $.classic.Stop({ stop_hook_active: false })
  expect((await ui.find({ type: 'Text', text: /Three/ }))?.text).toBe('Three ^3')

  // Watched, so there is no refresh button: ⋯ has Open file, no refresh.
  await ui.press({ key: 'todo-menu' })
  expect(await ui.find({ key: 'todo-refresh' })).toBeFalsy()
  expect(await ui.find({ key: 'todo-open' })).toBeTruthy()
  await ui.unmount()
})

test('loaded after the session started, nothing is watched: it looks every 2 s while the pane is open', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n']])
  const clock = mock.clock(on)
  const { panes } = fakeHost(on, files)
  // An install, an update or a reload mid-session: the module starts, but no SessionStart reaches it.
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  files.set(PATH, '- [ ] One\n- [ ] Two\n')
  await clock.advance(1_000)
  expect(await ui.find({ type: 'Text', text: /Two/ })).toBeFalsy()
  await clock.advance(1_000)
  expect((await ui.find({ type: 'Text', text: /Two/ }))?.text).toBe('Two ^·')

  // A list moved in from elsewhere shows the same way.
  files.set(PATH, '- [ ] One\n- [ ] Two\n- [ ] Moved in\n')
  await clock.advance(2_000)
  expect((await ui.find({ type: 'Text', text: /Moved in/ }))?.text).toBe('Moved in ^·')

  // No look while the pane is closed: the file isn't touched.
  panes.isOpen = false
  files.set(PATH, '- [ ] Closed meanwhile\n')
  await clock.advance(10_000)
  expect(await ui.find({ type: 'Text', text: /Closed meanwhile/ })).toBeFalsy()
  panes.isOpen = true
  await clock.advance(2_000)
  expect((await ui.find({ type: 'Text', text: /Closed meanwhile/ }))?.text).toBe('Closed meanwhile ^·')
  await ui.unmount()
})

test('once a session starts with the watch, the timed look stops', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n']])
  const clock = mock.clock(on)
  const { counts } = fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  await $.classic.SessionStart({ source: 'startup' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const before = counts.stat
  files.set(PATH, '- [ ] One\n- [ ] Two\n')
  await clock.advance(20_000)
  // Watched: time alone looks at nothing; a change the engine reports is read.
  expect(counts.stat).toBe(before)
  expect(await ui.find({ type: 'Text', text: /Two/ })).toBeFalsy()
  await $.classic.FileChanged({ file_path: PATH, event: 'change' })
  expect((await ui.find({ type: 'Text', text: /Two/ }))?.text).toBe('Two ^·')
  await ui.unmount()
})

test('there is no other list file: /todo use is gone, and no tool to load one', async ($, on) => {
  const files = new Map([[PATH, '- [ ] Folder item\n'], ['/src/app/notes/mine.md', '- [ ] Mine\n']])
  let registered = 0
  on('tool.register', () => {
    registered += 1
    return { value: { tool: 'x' } }
  })
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect(registered).toBe(0)
  const said = (await $.command.run({ command: 'todo', args: 'use notes/mine.md' })).text
  expect(said).not.toContain('/todo use')
  expect(said).toContain('/todo add')
  expect((await $.command.run({ command: 'todo', args: 'path' })).text).toBe(PATH)
})

test('the listsFolder setting picks where lists are kept, and is what is watched', { options: { listsFolder: '~/lists' } }, async ($, on) => {
  const files = new Map<string, string>()
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect((await $.classic.SessionStart({ source: 'startup' })).watchPaths).toEqual(['/home/me/lists', '/home/me/lists/-src-app.md'])
  await $.command.run({ command: 'todo', args: 'add One' })
  expect(files.get('/home/me/lists/-src-app.md')!.endsWith('- [ ] One ^1\n')).toBe(true)
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: tags stay in the text as plain text, and show as buttons under the title`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] Fix the branch switching #bug and #ios\n  see #123 and `#notatag`\n- [ ] Plain\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })

    const ui = await $.ui.mount({ ...PANE, surface })
    // A tag inside the sentence stays in the title, plain: the only #bug drawn on its own is its button's.
    expect((await ui.find({ type: 'Text', text: /branch switching/ }))?.text).toBe('Fix the branch switching #bug and #ios ^1')
    expect(await ui.findAll({ type: 'Text', text: /^#bug$/ })).toHaveLength(1)
    // The row's text column may shrink below its one-line description, so the title wraps.
    const column = ((await ui.findAll({ type: 'Box' })) as any[]).find(box => box.props.minWidth === 0 && box.props.flexGrow === 1 && box.props.flexDirection === 'column')
    expect(column?.props).toMatchObject({ flexGrow: 1, flexShrink: 1, flexDirection: 'column' })
    // One button per tag, after the description's first line; #123 and code are not tags.
    expect(await ui.find({ key: 'todo-tag-1-bug' })).toBeTruthy()
    expect(await ui.find({ key: 'todo-tag-1-ios' })).toBeTruthy()
    expect(await ui.find({ key: 'todo-tag-1-123' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-tag-1-notatag' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-tag-2-bug' })).toBeFalsy()
    // A gap sets the tags off the description's line.
    expect(((await ui.find({ key: 'todo-tags-1' })) as any)?.props.marginLeft).toBe(surface === 'desktop' ? 'xs' : 1)
    // And a small gap above each row but the first.
    expect(((await ui.find({ key: 'todo-row-1' })) as any)?.props.marginTop).toBe(0)
    expect(((await ui.find({ key: 'todo-row-2' })) as any)?.props.marginTop).toBe(surface === 'desktop' ? 'xs' : 0)
    // A tag in a row is plain: dim on the desktop (which draws a button's label uncoloured), blue in the terminal.
    expect((await ui.find({ key: 'todo-tag-1-bug' }))?.text).toBe('#bug')
    expect(await ui.find({ key: 'todo-tag-1-bug-chip' })).toBeFalsy()
    expect(((await ui.find({ key: 'todo-tag-1-bug' })) as any)?.props.dimColor).toBe(surface === 'desktop')
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: search and the tag filter narrow the list; numbers stay; no sorting meanwhile`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] Fix login #bug #ios\n- [ ] Write docs\n  about #ios setup\n\n## Later\n- [ ] Polish #bug\n\n## Empty\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'todo-menu' })
    expect(await ui.find({ key: 'todo-sort' })).toBeTruthy()
    await ui.press({ key: 'todo-menu' })
    // No field until ⌕, in the header before ⋯, opens it; / presses it while the pane has the keyboard.
    expect(await ui.find({ key: 'todo-search-0' })).toBeFalsy()
    const open = (await ui.find({ key: 'todo-search-open' })) as any
    // The terminal's is a button with chrome, `[ 🔎 ]`, as is `[ Options ]`; the desktop's a plain glyph.
    expect(open?.text).toBe(surface === 'terminal' ? '🔎' : '⌕')
    expect(open?.props.plain).toBe(surface === 'terminal' ? undefined : true)
    expect(((await ui.find({ key: 'todo-menu' })) as any)?.text).toBe(surface === 'terminal' ? 'Options' : '⋯')
    expect(open?.props.label).toBe('Search')
    expect(open?.props.hotkey).toBe(surface === 'terminal' ? '/' : undefined)
    const header = ((await ui.findAll({ type: 'Box' })) as any[])
      .map(box => JSON.stringify(box))
      .filter(text => text.includes('"todo-menu"'))
      .sort((a, b) => a.length - b.length)[0]!
    expect(header.indexOf('"todo-search-open"')).toBeGreaterThan(-1)
    expect(header.indexOf('"todo-search-open"')).toBeLessThan(header.indexOf('"todo-menu"'))

    // A tag from a row's tag line filters, and shows the field with the filter line; a description's tag counts too.
    await ui.press({ key: 'todo-tag-1-ios' })
    expect(await ui.find({ key: 'todo-search-0' })).toBeTruthy()
    // In the terminal the field sits in a dim rounded border; the desktop draws a field of its own.
    expect(((await ui.find({ key: 'todo-search-row' })) as any)?.props.borderStyle).toBe(surface === 'terminal' ? 'round' : undefined)
    // ⌕ Search stays, selected: the primary button, filled on the desktop, the accent `[ 🔎 ]` in the terminal.
    const selected = (await ui.find({ key: 'todo-search-open' })) as any
    expect(selected?.props.variant).toBe('primary')
    expect(selected?.props.plain).toBeUndefined()
    // A panel: the menu's border, a title with ✕.
    expect(((await ui.find({ key: 'todo-search-block' })) as any)?.props.borderColor).toBe(surface === 'desktop' ? 'subtle' : undefined)
    expect(await ui.find({ key: 'todo-search-close' })).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /Write docs/ }))?.text).toBe('Write docs ^2')
    expect(await ui.find({ type: 'Text', text: /Polish/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /^Filter:$/ })).toBeTruthy()
    // Each tag's ✕ says a tap removes it; no hint line beside.
    expect(await ui.find({ type: 'Text', text: /remove it from the filter/ })).toBeFalsy()
    // Beside groups the ungrouped items are titled Ungrouped and counted as any group is.
    expect((await summaries(ui)).slice(0, 2)).toEqual(['2 of 2', 'No match'])
    expect(await ui.find({ type: 'Text', text: /^Ungrouped$/ })).toBeTruthy()
    // No reordering while filtered: ⋯ leaves it out.
    await ui.press({ key: 'todo-menu' })
    expect(await ui.find({ key: 'todo-sort' })).toBeFalsy()
    await ui.press({ key: 'todo-menu' })
    // The list's other tags are offered beside the active one.
    expect((await ui.find({ key: 'todo-offer-bug' }))?.text).toBe('#bug')
    // Two tags: an item must have both.
    await ui.press({ key: 'todo-tag-1-bug' })
    expect(await ui.find({ type: 'Text', text: /Write docs/ })).toBeFalsy()
    expect((await ui.find({ type: 'Text', text: /Fix login/ }))?.text).toBe('Fix login ^1')
    // A tag in the filter row ends in ✕, and a tap there removes it; a row's tag has no ✕.
    expect((await ui.find({ key: 'todo-filter-bug' }))?.text).toBe('#bug ✕')
    // In the terminal, two cells between tags.
    const filterRow = ((await ui.find({ key: 'todo-filter-row' })) as any)?.props
    expect([filterRow?.columnGap, filterRow?.rowGap]).toEqual(surface === 'terminal' ? [2, 0] : ['xs', 'xs'])
    // In the terminal a line of space between the search block and the add field.
    expect(((await ui.find({ key: 'todo-add-row' })) as any)?.props.marginTop).toBe(surface === 'terminal' ? 1 : 0)
    expect((await ui.find({ key: 'todo-tag-1-bug' }))?.text).toBe('#bug')
    await ui.press({ key: 'todo-filter-bug' })
    await ui.press({ key: 'todo-filter-ios' })
    expect(await ui.find({ type: 'Text', text: /^Filter:$/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /Polish/ })).toBeTruthy()
    // With no filter left, the field goes again.
    expect(await ui.find({ key: 'todo-search-0' })).toBeFalsy()

    // Search: title and description, any case; the number is the file's.
    const closed = (await ui.find({ key: 'todo-search-open' })) as any
    if (surface === 'terminal') expect(closed?.props.variant).toBeUndefined()
    else expect(closed?.props.dimColor).toBe(true)
    await ui.press({ key: 'todo-search-open' })
    expect(await ui.find({ key: 'todo-search-clear-all' })).toBeFalsy() // only while something narrows the list
    await ui.input({ key: 'todo-search-0', text: 'POLISH', kind: 'change' })
    expect((await ui.find({ type: 'Text', text: /Polish/ }))?.text).toBe('Polish ^3')
    expect(await ui.find({ type: 'Text', text: /Fix login/ })).toBeFalsy()
    await ui.input({ key: 'todo-search-0', text: 'setup', kind: 'change' })
    expect((await ui.find({ type: 'Text', text: /Write docs/ }))?.text).toBe('Write docs ^2')
    // How many match, and Clear all: it empties the field and drops every tag; the panel stays open.
    await ui.press({ key: 'todo-tag-2-ios' })
    expect(await ui.find({ type: 'Text', text: /^1 of \d+ tasks match$/ })).toBeTruthy()
    await ui.press({ key: 'todo-search-clear-all' })
    expect(await ui.find({ key: 'todo-search-1' })).toBeTruthy()
    expect(await ui.find({ key: 'todo-filter-ios' })).toBeFalsy()
    expect(await ui.find({ key: 'todo-search-clear-all' })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /Fix login/ })).toBeTruthy()
    // ✕ closes the panel, and ends the search and the filter with it.
    await ui.input({ key: 'todo-search-1', text: 'docs', kind: 'change' })
    await ui.press({ key: 'todo-tag-2-ios' })
    await ui.press({ key: 'todo-search-close' })
    expect(await ui.find({ key: 'todo-search-2' })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /^Filter:$/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /Fix login/ })).toBeTruthy()

    // Adding an item a search would hide clears the search and closes it.
    await ui.press({ key: 'todo-search-open' })
    await ui.input({ key: 'todo-search-2', text: 'login', kind: 'change' })
    await ui.input({ key: 'todo-add-0', text: 'New thing' })
    expect((await ui.find({ type: 'Text', text: /New thing/ }))?.text).toBe('New thing ^4')
    expect(plain(files.get(PATH))).toContain('about #ios setup\n- [ ] New thing\n\n## Later')
    expect(await ui.find({ key: 'todo-search-3' })).toBeFalsy()
    await ui.unmount()
  })
}

test('a worktree with no list yet offers its repo’s per-branch lists from before, and moves one here', async ($, on) => {
  const WT = '/src/app/.claude/worktrees/x'
  const OLD = '/home/me/Documents/ClaudeToDos/app/claude__x.md'
  const HERE = '/home/me/ClaudeToDos/-src-app--claude-worktrees-x.md'
  const files = new Map([[OLD, '- [ ] From before\n'], ['/home/me/Documents/ClaudeToDos/app/main.md', '- [ ] Main\n']])
  const { ran } = fakeHost(on, files, { project: WT, cwd: WT })
  await $.session.start({ cwd: WT, surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ key: `todo-old-${OLD}` }))?.text).toBe('↘ Move claude/x here')
  expect(await ui.find({ key: 'todo-old-/home/me/Documents/ClaudeToDos/app/main.md' })).toBeTruthy()
  await ui.press({ key: `todo-old-${OLD}` })
  // mv makes no folder, so the lists folder is made first.
  const moveAt = ran.findIndex(argv => argv[0] === 'mv')
  expect(ran.slice(0, moveAt).some(argv => argv.join(' ') === 'mkdir -p /home/me/ClaudeToDos')).toBe(true)
  expect(plain(files.get(HERE))).toBe('- [ ] From before\n')
  expect(files.has(OLD)).toBe(false)
  expect((await ui.find({ type: 'Text', text: /From before/ }))?.text).toBe('From before ^1')
  expect(await ui.find({ key: 'todo-old-/home/me/Documents/ClaudeToDos/app/main.md' })).toBeFalsy()
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a list with only skipped items can still be hidden and cleared`, async ($, on) => {
    const files = new Map([[PATH, '- [-] Skipped\n- [ ] Open\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'todo-menu' })
    expect(await ui.find({ key: 'todo-hide' })).toBeTruthy()
    await ui.press({ key: 'todo-menu' })
    await choose(ui, 'todo-clear')
    await ui.press({ key: 'todo-clear-all' })
    expect(plain(files.get(PATH))).toBe('- [ ] Open\n')
    await ui.unmount()
  })
}

test('a file with Windows line endings reads', async ($, on) => {
  fakeHost(on, new Map([[PATH, '- [ ] One\r\n- [x] Two\r\n']]))
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /One/ }))?.text).toBe('One ^1')
  expect((await ui.find({ type: 'Text', text: /Two/ }))?.text).toBe('Two ^2')
  await ui.unmount()
})

test('a failed read is tried again: the next look reads the unchanged file', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n']])
  const broken = new Set([PATH])
  fakeHost(on, files, undefined, broken)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  broken.clear()
  await $.classic.Stop({ stop_hook_active: false })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /One/ }))?.text).toBe('One ^1')
  await ui.unmount()
})

test('/todo open opens an existing file as it is; rm says what it removed', async ($, on) => {
  const odd = '- [ ]  One\n\n\n- [ ] Two\n'
  const files = new Map([[PATH, odd]])
  const { ran } = fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'todo', args: 'open' })).text).toBe(`Opened ${PATH}`)
  expect(plain(files.get(PATH))).toBe(odd)
  expect(ran.some(argv => argv[0] === 'open' && argv[1] === PATH)).toBe(true)
  expect((await $.command.run({ command: 'todo', args: 'rm 2' })).text).toBe('Removed todo 2 “Two”')
})

test('taking the keyboard looks at the file again, once that draw is done', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n']])
  fakeHost(on, files)
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.unmount()
  files.set(PATH, '- [ ] One\n- [ ] Two\n')
  const focused = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, isFocused: true } })
  // A draw can't write state, so the look comes just after it.
  expect(await focused.find({ type: 'Text', text: /HooksError/ })).toBeFalsy()
  await clock.advance(1)
  expect((await focused.find({ type: 'Text', text: /Two/ }))?.text).toBe('Two ^·')
  await focused.unmount()
})

test('terminal: the search and add fields work side by side', async ($, on) => {
  const files = new Map([[PATH, '- [ ] Alpha\n- [ ] Beta\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'todo-search-open' })
  await ui.input({ key: 'todo-search-0', text: 'alp', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /Beta/ })).toBeFalsy()
  await ui.input({ key: 'todo-add-0', text: 'Alpha two' })
  expect(plain(files.get(PATH))).toBe('- [ ] Alpha\n- [ ] Beta\n- [ ] Alpha two\n')
  // It matched the search, so the search stays.
  expect(await ui.find({ type: 'Text', text: /Beta/ })).toBeFalsy()
  expect((await ui.find({ type: 'Text', text: /Alpha two/ }))?.text).toBe('Alpha two ^3')
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: tag buttons are blue in the terminal, dim on the desktop; an active one is marked; in the title tags are plain`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] Tags #ui #desktop #terminal #tag\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })

    const ui = await $.ui.mount({ ...PANE, surface })
    // Tags that end a title are dropped from it, as the buttons show them; the file keeps them.
    expect((await ui.find({ type: 'Text', text: /^Tags/ }))?.text).toBe('Tags ^1')
    expect(files.get(PATH)).toContain('- [ ] Tags #ui #desktop #terminal #tag ^1')
    for (const tag of ['ui', 'desktop', 'terminal', 'tag']) {
      const texts = (await ui.findAll({ type: 'Text', text: new RegExp(`^#${tag}$`) })) as any[]
      expect(texts.length).toBe(1) // on its button only
      expect(texts[0].props.color).toBe(surface === 'terminal' ? 'ide' : undefined)
    }
    await ui.press({ key: 'todo-tag-1-ui' })
    // In the filter row: ✕ after it; bold in the terminal, outlined on the desktop.
    expect((await ui.find({ key: 'todo-filter-ui' }))?.text).toBe('#ui ✕')
    expect(!!(await ui.find({ key: 'todo-filter-ui-chip' }))).toBe(surface === 'desktop')
    // Chosen: blue and bold in the terminal, a blue outline on the desktop. The others: light grey, uncoloured.
    const chosen = (await ui.find({ key: 'todo-filter-ui' })) as any
    expect(chosen?.props.dimColor).toBe(false)
    if (surface === 'terminal') expect(JSON.stringify(chosen)).toContain('"color":"ide"')
    else expect(((await ui.find({ key: 'todo-filter-ui-chip' })) as any)?.props.borderColor).toBe('suggestion')
    const other = (await ui.find({ key: 'todo-offer-desktop' })) as any
    expect(other?.props.dimColor).toBe(true)
    expect(JSON.stringify(other)).not.toContain('"color":"ide"')
    // Under the task the tags keep their colour in the terminal.
    expect(JSON.stringify(await ui.find({ key: 'todo-tag-1-desktop' }))).toContain(surface === 'terminal' ? '"color":"ide"' : '#desktop')
    await ui.unmount()
  })
}

test('desktop: a group heading longer than a hover scope allows still draws, and clears its own', async ($, on) => {
  const LONG = 'A group heading that runs long enough to pass sixty four characters'
  const files = new Map([[PATH, `## ${LONG}\n- [x] done one\n- [ ] open one\n`]])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /open one/ }))?.text).toBe('open one ^2')
  await ui.press({ key: `todo-clear-group-${LONG}` })
  await ui.press({ key: 'todo-clear-all' })
  expect(plain(files.get(PATH))).toBe(`## ${LONG}\n- [ ] open one\n`)
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the NOW card names the item's group beside NOW; none above the first heading`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] Loose\n\n## Release\n- [*] App icon\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    const label = (await ui.find({ type: 'Text', text: /^NOW/ })) as any
    expect(label?.text).toBe('NOW · Release')
    expect(label?.props.wrap).toBe('truncate-end')
    // One text, NOW's colour and weight: nothing makes the group look fainter.
    expect(label?.props).toMatchObject({ color: 'claude', weight: 'semibold' })
    expect(label?.props.dimColor).toBeFalsy()
    await ui.unmount()

    // A new length is a new modified time in this fake host, so the pane reads it again.
    files.set(PATH, '- [*] Loose one\n\n## Release\n- [ ] App icon\n')
    await $.command.run({ command: 'todo', args: '' })
    const loose = await $.ui.mount({ ...PANE, surface })
    expect((await loose.find({ type: 'Text', text: /^NOW/ }))?.text).toBe('NOW')
    await loose.unmount()
  })
}

// The file can change between a draw and a press (Claude, an editor, another session). An action
// is for the item that was drawn, wherever that item is now; when it can't be told, nothing changes.
for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a press after the file changed acts on the item drawn, found by its text`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] One\n- [ ] Two\n\n## Later\n- [ ] Three\n']])
    fakeHost(on, files, undefined, undefined, false)
    const toasts: string[] = []
    on('ui.toast', (_: any, e: any) => {
      toasts.push(JSON.stringify(e))
      return { value: undefined }
    })
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })

    // Items written without ids (as Claude may) are found by their text.
    // An item lands on top after the draw: the box drawn for "One" still ticks One.
    files.set(PATH, '- [ ] New\n- [ ] One\n- [ ] Two\n\n## Later\n- [ ] Three\n')
    await ui.press({ key: 'todo-n0' })
    expect(plain(files.get(PATH))).toBe('- [ ] New\n- [x] One\n- [ ] Two\n\n## Later\n- [ ] Three\n')
    await ui.unmount()

    // That press gave each an id. Drawn again, then moved to another group: Start finds it by its id.
    expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 5 -->\n- [ ] New ^1\n- [x] One ^2\n- [ ] Two ^3\n\n## Later\n- [ ] Three ^4\n')
    const again = await $.ui.mount({ ...PANE, surface })
    files.set(PATH, '<!-- todo-pane next-id: 5 -->\n- [ ] New ^1\n- [x] One ^2\n\n## Later\n- [ ] Three ^4\n- [ ] Two ^3\n')
    if (surface === 'desktop') {
      await again.press({ key: 'todo-more-3' })
      await again.press({ key: 'todo-bar-3-start' })
    }
    else await again.press({ key: 'todo-3' })
    expect(plain(files.get(PATH))).toBe(
      surface === 'desktop'
        ? '- [ ] New\n- [x] One\n\n## Later\n- [ ] Three\n- [*] Two\n'
        : '- [ ] New\n- [x] One\n\n## Later\n- [ ] Three\n- [x] Two\n',
    )
    expect(toasts).toEqual([])
    await again.unmount()
  })

  test(`${surface}: a press for an item gone, or now there twice, changes nothing and says so`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] One\n- [ ] Two\n']])
    fakeHost(on, files, undefined, undefined, false)
    const toasts: string[] = []
    on('ui.toast', (_: any, e: any) => {
      toasts.push(JSON.stringify(e))
      return { value: undefined }
    })
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })

    files.set(PATH, '- [ ] Two\n- [ ] Other\n')
    await ui.press({ key: 'todo-n0' })
    expect(plain(files.get(PATH))).toBe('- [ ] Two\n- [ ] Other\n')
    expect(toasts.length).toBe(1)
    expect(toasts[0]).toMatch(/One/)
    await ui.unmount()

    // The pane read the file again after saying so: "Two" is drawn at 0. Now it is there twice, neither at 0.
    const twice = await $.ui.mount({ ...PANE, surface })
    files.set(PATH, '- [ ] Other item\n- [ ] Two\n- [ ] Two\n')
    await twice.press({ key: 'todo-n0' })
    expect(plain(files.get(PATH))).toBe('- [ ] Other item\n- [ ] Two\n- [ ] Two\n')
    expect(toasts.length).toBe(2)
    expect(toasts[1]).toMatch(/Two/)
    await twice.unmount()
  })

  test(`${surface}: ▲ after the file changed moves the item drawn`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] A\n- [ ] B\n- [ ] C\n']])
    fakeHost(on, files, undefined, undefined, false)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await choose(ui, 'todo-sort')
    files.set(PATH, '- [ ] Z\n- [ ] A\n- [ ] B\n- [ ] C\n')
    await ui.press({ key: 'todo-up-n2' }) // drawn as C
    expect(plain(files.get(PATH))).toBe('- [ ] Z\n- [ ] A\n- [ ] C\n- [ ] B\n')
    await ui.unmount()
  })
}

test('/todo <verb> <id> means the item with that id, wherever it is in the file now; never a place', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n- [ ] Two\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  // Claude added an item on top, without an id, and left the counter out.
  files.set(PATH, '- [ ] New\n- [ ] One ^1\n- [ ] Two ^2\n')
  const done = await $.command.run({ command: 'todo', args: 'done 2' })
  // The write gives New the next id, and puts the counter back.
  expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 4 -->\n- [ ] New ^3\n- [ ] One ^1\n- [x] Two ^2\n')
  expect(done.text).toBe('Done: todo 2 “Two”')
  expect((await $.command.run({ command: 'todo', args: 'rm ^1' })).text).toBe('Removed todo 1 “One”')
  expect(plain(files.get(PATH))).toBe('- [ ] New\n- [x] Two\n')
  // A cleared id is never given again, and names nothing.
  const gone = await $.command.run({ command: 'todo', args: 'rm 1' })
  expect(gone.text).toBe('No todo 1.')
  expect((await $.command.run({ command: 'todo', args: 'done Two' })).text).toMatch(/^Not an id/)
})

// A state change (tick, Start, Skip, Mark Done, /todo start|half|done|skip|reset) rewrites only the
// state character on the lines it changes: the rest of a hand-written file stays as written.
const HAND = [
  '# Mine',
  '',
  '```',
  '## not a group',
  '```',
  '',
  '## A',
  '- [ ] One',
  '',
  '- [X] Two',
  '',
  '## B',
  '- [*] Three',
  '',
  '## A',
  '- [ ] Four',
  '',
].join('\n')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a press that only changes states keeps the rest of the file as written`, async ($, on) => {
    const files = new Map([[PATH, HAND]])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    const one = await ui.find({ type: 'Text', text: /^One \^/ })
    const id = /\^(\d+)$/.exec(String(one?.text))?.[1]
    await ui.press({ key: `todo-${id}` })
    expect(plain(files.get(PATH))).toBe(HAND.replace('- [ ] One', '- [x] One'))
    await ui.unmount()
  })
}

test('/todo state commands keep the file as written; starting one makes the current one half-done in place', async ($, on) => {
  const files = new Map([[PATH, HAND]])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  // Numbers are the file's: One is 1, Three (the current one) is 3.
  const started = await $.command.run({ command: 'todo', args: 'start 1' })
  expect(started.text).toBe('Current: todo 1 “One”')
  expect(plain(files.get(PATH))).toBe(HAND.replace('- [ ] One', '- [*] One').replace('- [*] Three', '- [/] Three'))
  await $.command.run({ command: 'todo', args: 'skip 1' })
  expect(plain(files.get(PATH))).toBe(HAND.replace('- [ ] One', '- [-] One').replace('- [*] Three', '- [/] Three'))
})

test('a state change keeps Windows line endings', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\r\n\r\n- [ ] Two\r\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'todo', args: 'done 2' })
  expect(plain(files.get(PATH))).toBe('- [ ] One\r\n\r\n- [x] Two\r\n')
})

// /todo append and /todo note change one line, or add one, and keep the rest as written.
test('/todo append is gone: /todo edit changes a title', async ($, on) => {
  const files = new Map([[PATH, HAND]])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const said = await $.command.run({ command: 'todo', args: 'append 1 #ux' })
  expect(said.text).toMatch(/^\/todo  /)
  expect(said.text).not.toMatch(/append/)
  expect(plain(files.get(PATH))).toBe(HAND)
})

test('/todo note adds a line under an item’s last note, indented as its first; a tag counts across both', async ($, on) => {
  const files = new Map([[PATH, '## A\n- [ ] One #ui\n    first\n\n    second\n\n- [ ] Two\n## B\n- [ ] Three\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const said = await $.command.run({ command: 'todo', args: 'note 1 check hover #ux #UI' })
  expect(said.text).toBe('Noted under todo 1 “One #ui”: check hover #ux (it had #UI already)')
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] One #ui\n    first\n\n    second\n    check hover #ux\n\n- [ ] Two\n## B\n- [ ] Three\n')
  // No notes yet: two spaces, right under it; the heading after it stays where it is.
  await $.command.run({ command: 'todo', args: 'note 2 #ux' })
  expect(plain(files.get(PATH))).toContain('- [ ] Two\n  #ux\n## B\n')
})

test('/todo note on the file’s last line, with no newline after it', async ($, on) => {
  const files = new Map([[PATH, '- [ ] Last']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'todo', args: 'note 1 more' })
  expect(plain(files.get(PATH))).toBe('- [ ] Last\n  more')
})

test('/todo note and the ids it gives keep Windows line endings', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\r\n- [ ] Two\r\n']])
  fakeHost(on, files, undefined, undefined, false)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'todo', args: 'note 1 why' })
  expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 3 -->\r\n- [ ] One ^1\r\n  why\r\n- [ ] Two ^2\r\n')
})


const GROUPS = '## Mixed\n- [x] apple\n- [x] apricot\n- [/] banana\n- [-] avocado\n- [ ] cherry\n\n## Nothing yet\n\n## Skipped\n- [-] almond\n'

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: under each title a muted summary: the done count, the other states, or why nothing shows`, async ($, on) => {
    fakeHost(on, new Map([[PATH, GROUPS]]))
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    // Beside each title: done of those not skipped; Empty; skipped alone.
    expect((await summaries(ui))[0]).toBe('2/4')
    expect((await summaries(ui))[1]).toBe('Empty')
    expect((await summaries(ui))[2]).toBe('1 skipped')

    // Searching: how many of the group match.
    await ui.press({ key: 'todo-search-open' })
    await ui.input({ key: 'todo-search-0', text: 'ap', kind: 'change' })
    expect((await summaries(ui))[0]).toBe('2 of 5')
    expect((await summaries(ui))[2]).toBe('No match')
    await ui.input({ key: 'todo-search-0', text: 'a', kind: 'change' })
    expect((await summaries(ui))[0]).toBe('4 of 5')
    await ui.input({ key: 'todo-search-0', text: 'cherry', kind: 'change' })
    expect((await summaries(ui))[0]).toBe('1 of 5')
    await ui.unmount()
  })

  test(`${surface}: ▽ folds a group to its title and summary, and it stays folded in the next session`, async ($, on) => {
    const files = new Map([[PATH, GROUPS]])
    const { store } = fakeHost(on, files)
    // What a /clear leaves: the folds back at their start, until the plugin writes them again.
    let isCleared = false
    on('state.get', async (_: any, e: any, next: any) => {
      const held = await next(e)
      return isCleared && e.key === 'collapsed' ? { ...held, value: { ...held.value, value: null } } : held
    })
    on('state.set', (_: any, e: any, next: any) => {
      if (e.key === 'collapsed') isCleared = false
      return next(e)
    })
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ key: 'todo-fold-0' }))?.text).toBe('▽ ')
    expect(await ui.find({ type: 'Text', text: /cherry/ })).toBeTruthy()

    await ui.press({ key: 'todo-fold-0' })
    expect((await ui.find({ key: 'todo-fold-0' }))?.text).toBe('▷ ')
    expect(await ui.find({ type: 'Text', text: /cherry/ })).toBeFalsy()
    expect((await summaries(ui))[0]).toBe('2/4')
    // Kept per list file; the file itself doesn't change.
    expect(store.get(`collapsed ${PATH}`)?.value).toEqual(['Mixed'])
    expect(plain(files.get(PATH))).toBe(GROUPS)

    // A /clear empties the session's state: the fold is read back from the store.
    isCleared = true
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    expect(isCleared).toBe(false)
    expect(await ui.find({ type: 'Text', text: /cherry/ })).toBeFalsy()

    // Searching and sorting open it while on, with a still triangle in place of the button.
    await ui.press({ key: 'todo-search-open' })
    await ui.input({ key: 'todo-search-0', text: 'cherry', kind: 'change' })
    expect(await ui.find({ type: 'Text', text: /cherry/ })).toBeTruthy()
    expect(await ui.find({ key: 'todo-fold-0' })).toBeFalsy()
    await ui.input({ key: 'todo-search-0', text: '', kind: 'change' })
    expect(await ui.find({ type: 'Text', text: /cherry/ })).toBeFalsy()
    await choose(ui, 'todo-sort')
    expect(await ui.find({ type: 'Text', text: /cherry/ })).toBeTruthy()
    await choose(ui, 'todo-sort')
    expect(await ui.find({ type: 'Text', text: /cherry/ })).toBeFalsy()

    // Opened again, the key goes.
    await ui.press({ key: 'todo-fold-0' })
    expect(await ui.find({ type: 'Text', text: /cherry/ })).toBeTruthy()
    expect(store.has(`collapsed ${PATH}`)).toBe(false)
    await ui.unmount()
  })
}

test('folds are kept per list; a group gone from the list leaves the store at the next press', async ($, on) => {
  const files = new Map([[PATH, GROUPS]])
  const { store } = fakeHost(on, files)
  store.set('collapsed /home/me/ClaudeToDos/-other.md', { value: ['Mixed'], version: 1 })
  store.set(`collapsed ${PATH}`, { value: ['Gone', 'Skipped'], version: 4 })
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // Another list's fold doesn't reach this one; this one's does.
  expect(await ui.find({ type: 'Text', text: /cherry/ })).toBeTruthy()
  expect((await ui.find({ key: 'todo-fold-2' }))?.text).toBe('▷ ')
  await ui.press({ key: 'todo-fold-1' })
  expect(store.get(`collapsed ${PATH}`)?.value).toEqual(['Skipped', 'Nothing yet'])
  expect(store.get('collapsed /home/me/ClaudeToDos/-other.md')?.value).toEqual(['Mixed'])
  await ui.unmount()
})

test('a store that can\u2019t be written still folds the group for the session', async ($, on) => {
  const { storeIs } = fakeHost(on, new Map([[PATH, GROUPS]]))
  storeIs.broken = true
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'todo-fold-0' })
  expect(await ui.find({ type: 'Text', text: /cherry/ })).toBeFalsy()
  await ui.unmount()
})

test('[?] is a question: its own glyph, open, exclusive with current; NOW says why it is empty', async ($, on) => {
  const files = new Map([[PATH, '## Work\n\n- [*] One\n- [ ] Two\n- [?] Three\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ key: 'todo-3' }))?.text).toBe('?')
  // Open: counted with what is left to do.
  expect((await summaries(ui))[0]).toBe('0/3')

  // Starting a question replaces it; the old current item goes half-done.
  await $.command.run({ command: 'todo', args: 'start 3' })
  expect(plain(files.get(PATH))).toBe('## Work\n\n- [/] One\n- [ ] Two\n- [*] Three\n')
  // Asking about the current item empties NOW, and the pane says why.
  const asked = await $.command.run({ command: 'todo', args: 'ask 3' })
  expect(asked.text).toBe('Question: todo 3 “Three”')
  expect(plain(files.get(PATH))).toBe('## Work\n\n- [/] One\n- [ ] Two\n- [?] Three\n')
  expect((await ui.find({ type: 'Text', text: /^Nothing in progress/ }))?.text).toBe('Nothing in progress · todo 3 has a question')
  // Its glyph alone marks it: no word after the title.
  expect((await ui.find({ type: 'Text', text: /^Three/ }))?.text).toBe('Three ^3')
  // Start next makes the first open item current: One, half-done, above Two.
  await ui.press({ key: 'todo-start-next' })
  expect(plain(files.get(PATH))).toBe('## Work\n\n- [*] One\n- [ ] Two\n- [?] Three\n')
  await $.command.run({ command: 'todo', args: 'half 1' })
  // A press on its box ticks it, as any open item.
  await ui.press({ key: 'todo-3' })
  expect(plain(files.get(PATH))).toBe('## Work\n\n- [/] One\n- [ ] Two\n- [x] Three\n')
  await ui.unmount()
})

test('a state’s character works as its command, on several items at once', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n- [ ] Two\n- [ ] Three\n- [ ] Four\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  const done = await $.command.run({ command: 'todo', args: 'x 1 3' })
  expect(done.text).toBe('Done: todo 1 “One” · todo 3 “Three”')
  await $.command.run({ command: 'todo', args: '? 2' })
  await $.command.run({ command: 'todo', args: '* 4' })
  expect(plain(files.get(PATH))).toBe('- [x] One\n- [?] Two\n- [x] Three\n- [*] Four\n')
  await $.command.run({ command: 'todo', args: '/ 4' })
  await $.command.run({ command: 'todo', args: '- 2' })
  await $.command.run({ command: 'todo', args: 'o 1 3' })
  expect(plain(files.get(PATH))).toBe('- [ ] One\n- [-] Two\n- [ ] Three\n- [/] Four\n')
  // One bad number changes nothing.
  const bad = await $.command.run({ command: 'todo', args: 'x 1 9' })
  expect(bad.text).toBe('No todo 9.')
  expect(plain(files.get(PATH))).toBe('- [ ] One\n- [-] Two\n- [ ] Three\n- [/] Four\n')
  // Only one item is current at a time.
  expect((await $.command.run({ command: 'todo', args: '* 1 3' })).text).toMatch(/^Only one/)
})

test('notes draw as markdown: headings bold, no tables, images as links; folded, plain text', async ($, on) => {
  const notes = [
    '  - [ ] **Check** the [docs](https://example.com)',
    '  ## Why',
    '  Setext',
    '  ---',
    '  | a | b |',
    '  |---|---|',
    '  ![shot](https://example.com/a.png)',
    '',
    '  ```',
    '  # not a heading',
    '  ```',
  ]
  const files = new Map([[PATH, ['- [ ] One', ...notes, ''].join('\n')]])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Folded: the first line, its markers off.
  expect(await ui.find({ type: 'Text', text: 'Check the docs' })).toBeTruthy()
  await ui.press({ key: 'todo-notes-1' })
  expect((await ui.find({ key: 'todo-note-1' }))?.props.text).toBe(
    [
      '- [ ] **Check** the [docs](https://example.com)',
      '**Why**',
      '**Setext**',
      '| a | b |',
      '\\|---\\|---\\|',
      '[shot](https://example.com/a.png)',
      '',
      '```',
      '# not a heading',
      '```',
    ].join('\n'),
  )
  // The file keeps what was written.
  expect(plain(files.get(PATH))).toBe(['- [ ] One', ...notes, ''].join('\n'))
  await ui.unmount()
})

/** Collects toasts as text. */
function toasts(on: any): string[] {
  const said: string[] = []
  on('ui.toast', (_: any, e: any) => {
    said.push(e.text ?? JSON.stringify(e))
    return { value: undefined }
  })
  return said
}

test('ids: an item Claude adds without one gets it at the end of the turn, in place; until then it shows ·', async ($, on) => {
  const files = new Map([[PATH, '# Mine\n\n- [ ] One\n']])
  fakeHost(on, files, undefined, undefined, false)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The first look writes nothing: Claude may be editing the file.
  expect((await ui.find({ type: 'Text', text: /One/ }))?.text).toBe('One ^·')
  expect(files.get(PATH)).toBe('# Mine\n\n- [ ] One\n')
  // The turn's end gives today's numbers as ids, and the counter under the title; every other byte stays.
  await $.classic.Stop({ stop_hook_active: false })
  expect(files.get(PATH)).toBe('# Mine\n<!-- todo-pane next-id: 2 -->\n\n- [ ] One ^1\n')
  expect((await ui.find({ type: 'Text', text: /One/ }))?.text).toBe('One ^1')
  // Nothing missing: nothing written.
  files.set(PATH, '# Mine\n<!-- todo-pane next-id: 2 -->\n\n- [ ] One ^1\n- [ ] Two\n  a note\n')
  await $.classic.Stop({ stop_hook_active: false })
  expect(files.get(PATH)).toBe('# Mine\n<!-- todo-pane next-id: 3 -->\n\n- [ ] One ^1\n- [ ] Two ^2\n  a note\n')
  const after = files.get(PATH)
  await $.classic.Stop({ stop_hook_active: false })
  expect(files.get(PATH)).toBe(after)
  await ui.unmount()
})

test('ids: never given twice; a lost counter comes back from the store; Clear Done keeps the counter', async ($, on) => {
  const files = new Map([[PATH, '- [x] One\n- [x] Two\n']])
  fakeHost(on, files)
  const said = toasts(on)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'todo', args: 'clear' })
  await $.command.run({ command: 'todo', args: 'add Three' })
  expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 4 -->\n- [ ] Three ^3\n')
  // The counter line deleted by hand, and the item renumbered by hand: the store remembers 4.
  files.set(PATH, '- [ ] Three ^1\n')
  await $.command.run({ command: 'todo', args: 'add Four' })
  expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 5 -->\n- [ ] Three ^1\n- [ ] Four ^4\n')
  expect(said.some(text => /counter/.test(text))).toBe(true)
  // An id typed by hand past the counter moves it on.
  files.set(PATH, '<!-- todo-pane next-id: 5 -->\n- [ ] Three ^1\n- [ ] Four ^4\n- [ ] Nine ^9\n- [ ] New\n')
  await $.command.run({ command: 'todo', args: 'done 9' })
  expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 11 -->\n- [ ] Three ^1\n- [ ] Four ^4\n- [x] Nine ^9\n- [ ] New ^10\n')
})

test('ids: of two items with one id, the one the pane showed keeps it; the copy gets the next', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n- [ ] Two\n']])
  fakeHost(on, files)
  const said = toasts(on)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // A copied line, put above the one it came from, its title changed.
  files.set(PATH, '<!-- todo-pane next-id: 3 -->\n- [ ] One again ^1\n- [ ] One ^1\n- [ ] Two ^2\n')
  await ui.press({ key: 'todo-1' })
  expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 4 -->\n- [ ] One again ^3\n- [x] One ^1\n- [ ] Two ^2\n')
  expect(said).toContain('Two items had id 1; the copy is now 3.')
  await ui.unmount()
})

test('/todo add ^n picks a free id up to the next one; Obsidian’s ^abc stays in the title', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n- [ ] Two\n- [ ] Three\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'todo', args: 'rm 2' })
  expect((await $.command.run({ command: 'todo', args: 'add Again ^2' })).text).toBe('Added: todo 2 “Again”')
  expect((await $.command.run({ command: 'todo', args: 'add Taken ^3' })).text).toMatch(/^todo 3 is taken/)
  expect((await $.command.run({ command: 'todo', args: 'add Far ^5' })).text).toBe('The next id is 4; ^5 is past it.')
  expect((await $.command.run({ command: 'todo', args: 'add Next ^4' })).text).toBe('Added: todo 4 “Next”')
  await $.command.run({ command: 'todo', args: 'add See ^abc' })
  expect(plain(files.get(PATH))).toBe('- [ ] One\n- [ ] Three\n- [ ] Again\n- [ ] Next\n- [ ] See ^abc\n')
  expect(files.get(PATH)!.endsWith('- [ ] See ^abc ^5\n')).toBe(true)
})

test('/todo mv puts an item just before or after another, or at a group’s end or top; a bare number is refused', async ($, on) => {
  const files = new Map([[PATH, '## A\n- [ ] a1\n- [ ] a2\n\n## B\n- [ ] b1\n- [ ] b2\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'todo', args: 'mv 1 >4' })).text).toBe('Moved todo 1 “a1” after todo 4.')
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] a2\n\n## B\n- [ ] b1\n- [ ] b2\n- [ ] a1\n')
  await $.command.run({ command: 'todo', args: 'mv 4 <3' })
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] a2\n\n## B\n- [ ] b2\n- [ ] b1\n- [ ] a1\n')
  await $.command.run({ command: 'todo', args: 'mv 1 @a!' })
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] a1\n- [ ] a2\n\n## B\n- [ ] b2\n- [ ] b1\n')
  await $.command.run({ command: 'todo', args: 'mv! 3' })
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] a1\n- [ ] a2\n\n## B\n- [ ] b1\n- [ ] b2\n')
  await $.command.run({ command: 'todo', args: 'mv! 4 @a' })
  expect(plain(files.get(PATH))).toBe('## A\n- [ ] b2\n- [ ] a1\n- [ ] a2\n\n## B\n- [ ] b1\n')
  const bare = await $.command.run({ command: 'todo', args: 'mv 1 2' })
  expect(bare.text).toBe('Write <2 to put it just before todo 2, or >2 just after it.')
  expect((await $.command.run({ command: 'todo', args: 'mv 1 <7' })).text).toBe('No todo 7.')
})

test('/todo add goes just before or after an item, or to a group’s end or top; add! is gone', async ($, on) => {
  const files = new Map([[PATH, '## A\n- [ ] a1\n- [ ] a2\n\n## B\n- [ ] b1\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'todo', args: 'add >1 After a1' })).text).toBe('Added after todo 1: todo 4 “After a1”')
  expect((await $.command.run({ command: 'todo', args: 'add <^3 Before b1 ^6' })).text).toBe('The next id is 5; ^6 is past it.')
  // It takes the group of the item it goes next to.
  expect((await $.command.run({ command: 'todo', args: 'add <^3 Before b1' })).text).toBe('Added before todo 3: todo 5 “Before b1”')
  await $.command.run({ command: 'todo', args: 'add @a! Top of A' })
  await $.command.run({ command: 'todo', args: 'add @b End of B' })
  expect(plain(files.get(PATH))).toBe(
    '## A\n- [ ] Top of A\n- [ ] a1\n- [ ] After a1\n- [ ] a2\n\n## B\n- [ ] Before b1\n- [ ] b1\n- [ ] End of B\n',
  )
  const before = files.get(PATH)
  expect((await $.command.run({ command: 'todo', args: 'add <9 Lost' })).text).toBe('No todo 9.')
  expect((await $.command.run({ command: 'todo', args: 'add >1! Top' })).text).toMatch(/^! is for a group's top only/)
  expect((await $.command.run({ command: 'todo', args: 'add! Ship it' })).text).toMatch(/^add! is gone/)
  expect((await $.command.run({ command: 'todo', args: 'add >2' })).text).toMatch(/^Usage/)
  expect(files.get(PATH)).toBe(before)
  // A bare number is part of the title; with no place named it lands ungrouped, above the first heading.
  expect((await $.command.run({ command: 'todo', args: 'add 4 eggs' })).text).toBe('Added to Ungrouped: todo 8 “4 eggs”')
  expect(plain(files.get(PATH)).startsWith('- [ ] 4 eggs\n\n## A\n')).toBe(true)
})

test('Ungrouped: new items land at its end; @- moves to it, @-! to its top; a bare @ is refused', async ($, on) => {
  const files = new Map([[PATH, '- [ ] u1\n\n## A\n- [ ] a1\n- [x] a2\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'todo', args: 'add u2' })
  expect(plain(files.get(PATH))).toBe('- [ ] u1\n- [ ] u2\n\n## A\n- [ ] a1\n- [x] a2\n')
  expect((await $.command.run({ command: 'todo', args: 'mv 2 @-' })).text).toBe('Moved todo 2 “a1” to the end of Ungrouped.')
  await $.command.run({ command: 'todo', args: 'mv 3 @-!' })
  expect(plain(files.get(PATH))).toBe('- [x] a2\n- [ ] u1\n- [ ] u2\n- [ ] a1\n\n## A\n')
  await $.command.run({ command: 'todo', args: 'add @-! Top' })
  expect(plain(files.get(PATH)).startsWith('- [ ] Top\n- [x] a2\n')).toBe(true)
  // Clear Done in Ungrouped alone.
  expect((await $.command.run({ command: 'todo', args: 'clear @-' })).text).toBe('Cleared 1 done in Ungrouped.')
  const before = files.get(PATH)
  for (const args of ['add @ home', 'mv 1 @', 'mv 1 @!', 'clear @']) {
    expect((await $.command.run({ command: 'todo', args })).text).toBe('Name a group after @, or write @- for Ungrouped.')
  }
  // Where an item was to go, the answer says how to make the group.
  expect((await $.command.run({ command: 'todo', args: 'mv 1 @zz' })).text).toBe('No group "zz". Groups: A; @- is Ungrouped. To make it, add ## zz.')
  expect(files.get(PATH)).toBe(before)
})

test('/todo rm @group clears its done items, moves the rest to Ungrouped and drops the heading; rm @- is clear @-', async ($, on) => {
  const files = new Map([[PATH, '- [ ] u1\n\n## A\n\nWhy A.\n\n- [x] a1\n- [ ] a2\n  a note\n- [-] a3\n- [?] a4\n\n## B\n\n## C\n- [x] c1\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'todo', args: 'rm @a' })).text)
    .toBe('Removed group A: cleared 2 done; 2 items moved to Ungrouped; its intro went too.')
  expect(plain(files.get(PATH))).toBe('- [ ] u1\n- [ ] a2\n  a note\n- [?] a4\n\n## B\n\n## C\n- [x] c1\n')
  expect((await $.command.run({ command: 'todo', args: 'rm @b' })).text).toBe('Removed group B.')
  expect((await $.command.run({ command: 'todo', args: 'rm @c' })).text).toBe('Removed group C: cleared 1 done.')
  expect(plain(files.get(PATH))).toBe('- [ ] u1\n- [ ] a2\n  a note\n- [?] a4\n')
  await $.command.run({ command: 'todo', args: 'x 1' })
  expect((await $.command.run({ command: 'todo', args: 'rm @-' })).text).toBe('Cleared 1 done in Ungrouped.')
  expect(plain(files.get(PATH))).toBe('- [ ] a2\n  a note\n- [?] a4\n')
  expect((await $.command.run({ command: 'todo', args: 'rm @' })).text).toBe('Name a group after @, or write @- for Ungrouped.')
  expect((await $.command.run({ command: 'todo', args: 'rm @zz' })).text).toBe('No group "zz". Groups: none; @- is Ungrouped.')
  expect((await $.command.run({ command: 'todo', args: 'rm 3' })).text).toBe('Removed todo 3 “a2”')
})

test('desktop: Ungrouped folds and clears its own done items like any group; alone it has no title', async ($, on) => {
  const files = new Map([[PATH, '- [x] u1\n- [ ] u2\n\n## A\n- [x] a1\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await summaries(ui))[0]).toBe('1/2')
  await ui.press({ key: 'todo-clear-ungrouped' })
  await ui.press({ key: 'todo-clear-all' })
  expect(plain(files.get(PATH))).toBe('- [ ] u2\n\n## A\n- [x] a1\n')
  await ui.press({ key: 'todo-fold-loose' })
  expect(await ui.find({ type: 'Text', text: /u2/ })).toBeFalsy()
  await ui.unmount()
  files.set(PATH, '- [ ] Only\n')
  await $.command.run({ command: 'todo', args: '' })
  const alone = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await alone.find({ type: 'Text', text: /^Ungrouped$/ })).toBeFalsy()
  await alone.unmount()
})

test('/todo renumber asks first, then gives 1, 2, 3… in file order and starts the counter again', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n- [ ] Two\n- [ ] Three\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'todo', args: 'rm 1' })
  await $.command.run({ command: 'todo', args: 'mv 3 <2' })
  expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 4 -->\n- [ ] Three ^3\n- [ ] Two ^2\n')
  const asked = await $.command.run({ command: 'todo', args: 'renumber' })
  expect(asked.text).toMatch(/will point at different items/)
  expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 4 -->\n- [ ] Three ^3\n- [ ] Two ^2\n')
  await $.command.run({ command: 'todo', args: 'renumber yes' })
  expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 3 -->\n- [ ] Three ^1\n- [ ] Two ^2\n')
  // The store's copy started again too.
  await $.command.run({ command: 'todo', args: 'add Four' })
  expect(files.get(PATH)!.endsWith('- [ ] Four ^3\n')).toBe(true)
})

test('search finds an item by its id, as 12 or ^12', async ($, on) => {
  fakeHost(on, new Map([[PATH, '- [ ] One\n- [ ] Two\n- [ ] Twelve\n']]))
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'todo-search-open' })
  await ui.input({ key: 'todo-search-0', text: '^2', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /Two/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /One/ })).toBeFalsy()
  await ui.unmount()
})

/** A prompt box: what it holds, and each fill. */
function promptBox(on: any, held = '') {
  const box = { text: held, fills: [] as string[] }
  on('prompt.read', () => ({ value: { text: box.text, cursor: box.text.length } }))
  on('prompt.fill', (_: any, e: any) => {
    box.fills.push(e.text)
    box.text = e.text
    return { isFilled: true }
  })
  return box
}

test('/todo edit <id> puts the item in an empty prompt box; sent back, it replaces the title and notes', async ($, on) => {
  const files = new Map([[PATH, '- [/] One\n- [ ] Two #ux\n      first\n        - nested\n\n      after a gap\n- [ ] Three\n']])
  fakeHost(on, files)
  const box = promptBox(on)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })

  expect((await $.command.run({ command: 'todo', args: 'edit 2' })).text).toBe('todo 2 is in the prompt box: change it and send it.')
  // The shared indent is off; the nested list keeps its own.
  expect(box.fills).toEqual(['/todo edit 2 Two #ux\nfirst\n  - nested\n\nafter a gap'])
  // Sent as it was: nothing changes.
  expect((await $.command.run({ command: 'todo', args: box.text.slice('/todo '.length) })).text).toBe('todo 2: nothing changed.')

  // A new title, a note changed, one removed; the rest of the file as it was, the state and id kept.
  const said = await $.command.run({ command: 'todo', args: 'edit 2 Two, renamed #ux\nfirst, changed\n  - nested\n\n' })
  expect(said.text).toBe('todo 2: title, 2 notes, 1 removed.')
  expect(plain(files.get(PATH))).toBe('- [/] One\n- [ ] Two, renamed #ux\n  first, changed\n    - nested\n- [ ] Three\n')
  expect(files.get(PATH)).toContain('- [ ] Two, renamed #ux ^2\n')

  // No line break: all of it is the title, and the notes go.
  expect((await $.command.run({ command: 'todo', args: 'edit 2 Just a title' })).text).toBe('todo 2: title, 0 notes, 2 removed.')
  expect(plain(files.get(PATH))).toBe('- [/] One\n- [ ] Just a title\n- [ ] Three\n')

  // An id can't be changed this way; ^ elsewhere in a title is plain text.
  expect((await $.command.run({ command: 'todo', args: 'edit 2 Moved ^7' })).text).toMatch(/^An item’s id can’t be edited/)
  await $.command.run({ command: 'todo', args: 'edit 1 Raise x^2 by one' })
  expect(files.get(PATH)).toContain('- [/] Raise x^2 by one ^1\n')

  // A box with text in it is left alone.
  box.text = 'half a thought'
  expect((await $.command.run({ command: 'todo', args: 'edit 1' })).text).toMatch(/^The prompt box has text in it/)
  expect(box.text).toBe('half a thought')
  expect((await $.command.run({ command: 'todo', args: 'edit 9' })).text).toBe('No todo 9.')
})

test('desktop: ✎ Edit in the row toolbar puts the item in the prompt box, giving it an id first if it has none', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n  why\n']])
  fakeHost(on, files, undefined, undefined, false)
  const box = promptBox(on)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'todo-more-n0' })
  await ui.press({ key: 'todo-edit-n0' })
  expect(files.get(PATH)).toBe('<!-- todo-pane next-id: 2 -->\n- [ ] One ^1\n  why\n')
  expect(box.fills).toEqual(['/todo edit 1 One\nwhy'])
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Help & shortcuts in ⋯ is short, closes with ✕, and points to /todo help; the footer says how to act`, async ($, on) => {
    fakeHost(on, new Map([[PATH, '- [ ] One\n']]))
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    // Headed NOTE:, a line of space above it.
    expect(((await ui.find({ key: 'todo-note-line' })) as any)?.props.marginTop).toBe(surface === 'desktop' ? 'sm' : 1)
    expect((await ui.find({ type: 'Text', text: /^NOTE: / }))?.text).toBe(
      surface === 'desktop' ? 'NOTE: Click a checkbox to tick/reset it. Hover a task for ▶ (Start) or ⋯ (More).' : 'NOTE: Click a checkbox to tick/reset it. ⋯ (More) on a task for its actions; / to search.',
    )
    expect(await ui.find({ key: 'todo-help-block' })).toBeFalsy()
    // In ⋯ its row ends in ⓘ, as the field's button; ✓ while Help shows.
    await ui.press({ key: 'todo-menu' })
    expect(JSON.stringify(await ui.find({ key: 'todo-help-row' }))).toContain('ⓘ')
    await ui.press({ key: 'todo-menu' })
    await choose(ui, 'todo-help')
    // Short, in three groups: the states, what to do in the pane, the common commands; the menu's border.
    const help = (await ui.find({ key: 'todo-help-block' })) as any
    expect(help?.props.borderColor).toBe(surface === 'desktop' ? 'subtle' : undefined)
    expect(await ui.find({ key: 'todo-help-state-?' })).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /^Click a checkbox/ }))?.text).toBe('Click a checkbox to tick or reset it.')
    expect(await ui.find({ type: 'Text', text: surface === 'desktop' ? /^Hover a task/ : /^⋯ on a task/ })).toBeTruthy()
    expect((await ui.find({ key: 'todo-help-cmd-/todo x 12' }))).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^Every command: \/todo help$/ })).toBeTruthy()
    // The long reference is no longer in the pane; /todo help still prints it whole.
    expect(await ui.find({ type: 'Text', text: /^\/todo renumber/ })).toBeFalsy()
    const printed = await $.command.run({ command: 'todo', args: 'help' })
    // In sections, a column of commands and what each does; every detail kept.
    // Indents and gaps are no-break spaces, which the desktop keeps where it folds spaces; read as spaces here.
    expect(printed.text).not.toMatch(/ {2}/)
    expect(printed.text).toContain('\u00a0\u00a0/todo add <text>')
    const lines = printed.text!.replace(/\u00a0/g, ' ').split('\n')
    expect(lines[0]).toBe('Every state and command of /todo.')
    expect(lines.filter(line => /^[A-Z][A-Z ]+(\s|$)/.test(line)).map(line => line.split('   ')[0])).toEqual(['STATES', 'ADD AND MOVE', 'CHANGE AND REMOVE', 'THE LIST', 'GOOD TO KNOW'])
    expect(lines).toContain('  ○  [ ]  /todo o 12' + ' '.repeat(9) + 'to do · or /todo reset 12')
    expect(lines).toContain('  A question needs a review, or has a question or a doubt.')
    // One column for what each does. No line is broken by hand, and none passes 72, so none wraps beside the pane.
    const rows = lines.filter(line => /^  (\/todo|\S  \[)/.test(line))
    expect(rows.length).toBe(35)
    expect(rows.every(line => line[28] === ' ' && line[29] !== ' ')).toBe(true)
    expect(lines.filter(line => /^ {3,}/.test(line))).toEqual([])
    expect(Math.max(...lines.map(line => line.length))).toBeLessThanOrEqual(72)
    expect(printed.text).toContain('/todo renumber')
    expect(printed.text).toContain('rm @-')
    expect(printed.text).toContain('^20')
    // ✕ closes it in place; Help & shortcuts in ⋯ still toggles it.
    await ui.press({ key: 'todo-help-close' })
    expect(await ui.find({ key: 'todo-help-block' })).toBeFalsy()
    await choose(ui, 'todo-help')
    expect(await ui.find({ key: 'todo-help-block' })).toBeTruthy()
    await choose(ui, 'todo-help')
    expect(await ui.find({ key: 'todo-help-block' })).toBeFalsy()
    await ui.unmount()
  })
}

// Groups: `## Name` adds one (the file's own spelling); `/todo group` is gone; an exact name wins.
test('/todo add ## Name adds a group at the end, its title one line; /todo group is gone', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n\n## UI polish\n- [ ] Two\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'todo', args: 'add ## Release 1.0' })).text).toBe('Added group: Release 1.0')
  // The space after ## may be left out; the file always has it.
  expect((await $.command.run({ command: 'todo', args: 'add ##UI' })).text).toBe('Added group: UI')
  expect(plain(files.get(PATH))).toBe('- [ ] One\n\n## UI polish\n- [ ] Two\n\n## Release 1.0\n\n## UI\n')
  // Taken, in any case; empty; Ungrouped's own name; more than one line.
  expect((await $.command.run({ command: 'todo', args: 'add ## release 1.0' })).text).toBe('There is a group "Release 1.0" already.')
  expect((await $.command.run({ command: 'todo', args: 'add ##' })).text).toBe('Name the group after ##: /todo add ## Release 1.0')
  expect((await $.command.run({ command: 'todo', args: 'add ## -' })).text).toBe('@- is Ungrouped already: choose another title.')
  expect((await $.command.run({ command: 'todo', args: 'add ## Two\nlines' })).text).toBe('A group title is one line.')
  // ### is a task's text, not a group.
  expect((await $.command.run({ command: 'todo', args: 'add ### not a group' })).text).toMatch(/^Added to Ungrouped: todo \d+ “### not a group”/)
  // An exact name wins: @ui is the group UI, not UI polish, which comes first.
  await $.command.run({ command: 'todo', args: 'add @ui Three' })
  expect(plain(files.get(PATH))).toContain('## UI\n- [ ] Three\n')
  // A missing group says how to make it.
  expect((await $.command.run({ command: 'todo', args: 'add @relase Four' })).text).toBe(
    'No group "relase". Groups: UI polish, Release 1.0, UI; @- is Ungrouped. To make it, add ## relase.',
  )
  expect((await $.command.run({ command: 'todo', args: 'group Later' })).text).toBe(
    'group is gone: write /todo add ## <name>, or type ## <name> in the pane’s field.',
  )
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the field adds a group with ## Name; a refused add keeps what was typed`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] One\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    // No such group: the field keeps its key, so what was typed stays to fix or send again.
    await ui.input({ key: 'todo-add-0', text: '@later Ship it' })
    expect(await ui.find({ key: 'todo-add-0' })).toBeTruthy()
    expect(plain(files.get(PATH))).toBe('- [ ] One\n')
    await ui.input({ key: 'todo-add-0', text: '## Later' })
    expect(plain(files.get(PATH))).toBe('- [ ] One\n\n## Later\n')
    // Added: a new key empties the field.
    expect(await ui.find({ key: 'todo-add-1' })).toBeTruthy()
    await ui.input({ key: 'todo-add-1', text: '@later Ship it' })
    expect(plain(files.get(PATH))).toBe('- [ ] One\n\n## Later\n- [ ] Ship it\n')
    expect(await ui.find({ key: 'todo-add-2' })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: ⓘ beside the field opens Help at what the field takes, and closes it`, async ($, on) => {
    fakeHost(on, new Map([[PATH, '- [ ] One\n']]))
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ key: 'todo-help-block' })).toBeFalsy()
    await ui.press({ key: 'todo-add-help' })
    expect(await ui.find({ key: 'todo-help-block' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^Add a task: type in the field$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^## Group name$/ })).toBeTruthy()
    // Selected while Help shows, as ⌕ is while search does.
    expect(((await ui.find({ key: 'todo-add-help' })) as any)?.props.variant).toBe('primary')
    await ui.press({ key: 'todo-add-help' })
    expect(await ui.find({ key: 'todo-help-block' })).toBeFalsy()
    await ui.unmount()
  })
}

test('/todo edit @group puts its title in the prompt box; sent back, only its heading lines change', async ($, on) => {
  const files = new Map([[PATH, '- [ ] Loose\n\n## Release 1.0\n\nWhy this group.\n\n- [ ] One\n\n## Docs\n- [ ] Two\n\n## Release 1.0\n- [ ] Three\n']])
  fakeHost(on, files)
  const box = promptBox(on)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'todo', args: 'edit @rel' })).text).toBe('Group Release 1.0 is in the prompt box: change its title and send it.')
  expect(box.fills).toEqual(['/todo edit @rel Release 1.0'])
  expect((await $.command.run({ command: 'todo', args: 'edit @rel Release 1.0' })).text).toBe('Group Release 1.0: nothing changed.')
  const before = files.get(PATH)!
  expect((await $.command.run({ command: 'todo', args: 'edit @rel Release 2.0 Plan' })).text).toBe('Renamed group Release 1.0 to Release 2.0 Plan.')
  // Both of its headings, and nothing else: the intro, the items, their ids.
  expect(files.get(PATH)).toBe(before.split('## Release 1.0').join('## Release 2.0 Plan'))
  // One line; a title another group has; Ungrouped; a bare @; no such group.
  expect((await $.command.run({ command: 'todo', args: 'edit @docs Docs\nmore' })).text).toBe('A group title is one line.')
  expect((await $.command.run({ command: 'todo', args: 'edit @docs release 2.0 plan' })).text).toBe('There is a group "Release 2.0 Plan" already.')
  expect((await $.command.run({ command: 'todo', args: 'edit @- Loose ones' })).text).toBe('Ungrouped has no title to change.')
  expect((await $.command.run({ command: 'todo', args: 'edit @ x' })).text).toBe('Name a group after @, or write @- for Ungrouped.')
  expect((await $.command.run({ command: 'todo', args: 'edit @zz New' })).text).toBe('No group "zz". Groups: Release 2.0 Plan, Docs; @- is Ungrouped.')
})

test('a folded group stays folded under its new title', async ($, on) => {
  const files = new Map([[PATH, '## Alpha\n- [ ] One\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'todo-fold-0' })
  expect(await ui.find({ type: 'Text', text: /One/ })).toBeFalsy()
  await $.command.run({ command: 'todo', args: 'edit @alpha Beta' })
  expect(await ui.find({ type: 'Text', text: /^Beta$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /One/ })).toBeFalsy()
  await ui.unmount()
})

test('desktop: ✎ Rename on a group title puts it in the prompt box, by a word only it has', async ($, on) => {
  const files = new Map([[PATH, '## Release 1.0\n- [ ] One\n\n## Release notes\n- [ ] Two\n']])
  fakeHost(on, files)
  const box = promptBox(on)
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'todo-rename-group-Release notes' })
  // "Release" would reach Release 1.0 first; "notes" reaches this one alone.
  expect(box.fills).toEqual(['/todo edit @notes Release notes'])
  await ui.unmount()
})

test('terminal: no ✎ Rename on group titles (no hover there); /todo edit @group does it', async ($, on) => {
  fakeHost(on, new Map([[PATH, '## Alpha\n- [ ] One\n']]))
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'todo-rename-group-Alpha' })).toBeFalsy()
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: typing in search keeps the field's value as drawn, so the text and cursor stay where the person put them`, async ($, on) => {
    fakeHost(on, new Map([[PATH, '- [ ] Fix login\n- [ ] Write docs\n']]))
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'todo-search-open' })
    const value = async (key: string) => ((await ui.find({ key })) as any)?.props.value
    expect(await value('todo-search-0')).toBe('')
    // Each key narrows the list, but the field is drawn with the same value: a changed one would be set into it.
    for (const text of ['w', 'wr', 'wri']) {
      await ui.input({ key: 'todo-search-0', text, kind: 'change' })
      expect(await value('todo-search-0')).toBe('')
    }
    expect(await ui.find({ type: 'Text', text: /Fix login/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /Write docs/ })).toBeTruthy()
    // Cleared, the field is new and empty.
    await ui.press({ key: 'todo-search-clear-all' })
    expect(await value('todo-search-1')).toBe('')
    await ui.input({ key: 'todo-search-1', text: 'fix', kind: 'change' })
    expect(await value('todo-search-1')).toBe('')
    await ui.unmount()
    // Opened again (/todo) with a search on, the field shows the search.
    await $.command.run({ command: 'todo', args: '' })
    const again = await $.ui.mount({ ...PANE, surface })
    expect(((await again.find({ key: 'todo-search-1' })) as any)?.props.value).toBe('fix')
    await again.unmount()
  })
}

test('/todo add: each line after the first is a note; where it goes and its ^n stay on the first', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n\n## Later\n- [ ] Two\n']])
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'todo', args: 'add @later Ship it #release ^3\nwhy it matters\n  - a nested point\n\nafter a gap\n\n' })).text).toBe(
    'Added to Later: todo 3 “Ship it #release”, 3 notes',
  )
  expect(files.get(PATH)).toContain('## Later\n- [ ] Two ^2\n- [ ] Ship it #release ^3\n  why it matters\n    - a nested point\n\n  after a gap\n')
  // One line, as before: no notes said.
  expect((await $.command.run({ command: 'todo', args: 'add Plain' })).text).toBe('Added to Ungrouped: todo 4 “Plain”')
  // No title on the first line: refused.
  expect((await $.command.run({ command: 'todo', args: 'add @later\n' })).text).toMatch(/^Usage: \/todo add/)
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the add field is two lines tall, Help saying how to start a note`, async ($, on) => {
    const files = new Map([[PATH, '- [ ] One\n']])
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(((await ui.find({ key: 'todo-add-0' })) as any)?.props.rows).toBe(2)
    // The terminal wraps a field where its box ends only when the box has a width in cells: the pane less `[ ⓘ ]`.
    expect(((await ui.find({ key: 'todo-add-field' })) as any)?.props.width).toBe(surface === 'terminal' ? 42 : undefined)
    await ui.press({ key: 'todo-add-help' })
    // A terminal may not tell Shift+Enter from Enter: there \ then Enter, which works in any, comes first.
    expect((await ui.find({ type: 'Text', text: /^(Shift\+Enter|\\ then Enter)$/ }))?.text).toBe(surface === 'terminal' ? '\\ then Enter' : 'Shift+Enter')
    expect(Boolean(await ui.find({ type: 'Text', text: /Shift\+Enter in some terminals/ }))).toBe(surface === 'terminal')
    await ui.input({ key: 'todo-add-0', text: 'Two\nwith a note' })
    expect(plain(files.get(PATH))).toBe('- [ ] One\n- [ ] Two\n  with a note\n')
    await ui.unmount()
  })
}

test('desktop: ⓘ is a bordered button level with Add Task, at the top of the add row', async ($, on) => {
  fakeHost(on, new Map([[PATH, '- [ ] One\n']]))
  await $.session.start({ cwd: '/src/app', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(((await ui.find({ key: 'todo-add-line' })) as any)?.props.alignItems).toBe('flex-start')
  // A bordered button, as Add Task is, 0.4 of a cell down to sit level with it; the same while selected.
  expect(((await ui.find({ key: 'todo-add-help-box' })) as any)?.props.marginTop).toBe(0.4)
  expect(((await ui.find({ key: 'todo-add-help' })) as any)?.props.plain).toBeUndefined()
  // The field's box is a growing column: only so does the desktop draw the two-line field wider than its fixed width.
  const box = (await ui.find({ key: 'todo-add-field' })) as any
  expect([box?.props.flexDirection, box?.props.flexGrow]).toEqual(['column', 1])
  await ui.press({ key: 'todo-add-help' })
  expect(((await ui.find({ key: 'todo-add-help-box' })) as any)?.props.marginTop).toBe(0.4)
  expect(((await ui.find({ key: 'todo-add-help' })) as any)?.props.variant).toBe('primary')
  await ui.unmount()
})

// -----------------------------------------------------------------------------
// Other lists
// -----------------------------------------------------------------------------

const LISTS = '/home/me/ClaudeToDos'
const OLD = `${LISTS}/-src-old.md`
const LIVE = `${LISTS}/-src-live.md`

/** This list, one whose folder is gone (/src/old), and one whose folder is there (/src/live). */
function threeLists(here = '- [ ] Here\n'): Map<string, string> {
  return new Map([
    [PATH, here],
    [OLD, '# TODO · old\n\nFolder: /src/old\n\n- [ ] Loose one\n\n## UX\n\n- [*] Wrap chips\n- [ ] Faint titles\n- [x] Bigger close\n'],
    [LIVE, '# TODO · live\n\nFolder: /src/live\n\n- [x] Shipped\n'],
    ['/src/live/README.md', 'here'],
    ['/home/me/.Trash/.keep', ''],
  ])
}

test('/todo lists: every other list, those whose folder is gone first; never this one', async ($, on) => {
  fakeHost(on, threeLists())
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const said = (await $.command.run({ command: 'todo', args: 'lists' })).text!
  const lines = said.split('\n')
  expect(lines[1]).toBe('1. old · folder gone · 3 open · /src/old')
  expect(lines[2]).toBe('2. live · nothing open · /src/live')
  expect(said).not.toContain('app')
})

test('a list without a Folder line is matched to its folder on disk, a level at a time', async ($, on) => {
  const files = threeLists()
  files.set(`${LISTS}/-src-my-app-v2.md`, '# TODO · mine\n\n- [ ] One\n')
  files.set('/src/my.app/v2/index.ts', '')
  files.set('/src/my-app/README.md', '')
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const said = (await $.command.run({ command: 'todo', args: 'lists' })).text!
  expect(said).toContain('mine · 1 open · /src/my.app/v2')
})

test('/todo take moves a group here as a new one, ids given here; it leaves the other list', async ($, on) => {
  const files = threeLists()
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const said = (await $.command.run({ command: 'todo', args: 'take old @ux' })).text!
  expect(said).toBe('Moved todo 2–4 into a new group, UX')
  const here = files.get(PATH)!
  // The current one arrives half-done; the done one comes too, as the whole group was asked for.
  expect(here).toContain('## UX\n- [/] Wrap chips ^2\n- [ ] Faint titles ^3\n- [x] Bigger close ^4\n')
  expect(files.get(OLD)).not.toContain('## UX')
  expect(files.get(OLD)).toContain('- [ ] Loose one')
})

test('/todo take: a group of the same name here, in any case, takes them at its end; no near match', async ($, on) => {
  const files = threeLists('- [ ] Here\n\n## ux\n- [ ] Mine\n\n## UX polish\n- [ ] Other\n')
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'todo', args: 'take old open copy' })).text).toBe('Copied todo 4–6 into 2 groups')
  const here = files.get(PATH)!
  expect(here).toContain('- [ ] Here ^1\n- [ ] Loose one ^4\n')
  expect(here).toContain('## ux\n- [ ] Mine ^2\n- [/] Wrap chips ^5\n- [ ] Faint titles ^6\n')
  expect(here).not.toContain('## UX\n')
  // Copied: the other list is as it was.
  expect(files.get(OLD)).toContain('- [*] Wrap chips')
})

test('/todo take by id, and what it refuses', async ($, on) => {
  const files = threeLists()
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'todo', args: 'take old 9' })).text).toBe('No todo 9 in that list.')
  expect((await $.command.run({ command: 'todo', args: 'take nowhere 1' })).text).toContain('No other list “nowhere”')
  expect((await $.command.run({ command: 'todo', args: 'take old @nope' })).text).toContain('No group "nope" in old')
  expect((await $.command.run({ command: 'todo', args: 'take 1 1' })).text).toBe('Moved todo 2 into Ungrouped')
  expect(files.get(OLD)).not.toContain('Loose one')
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Other lists in ⋯ lists them, opens one read-only, moves a task here, and Undo puts both back`, async ($, on) => {
    const files = threeLists()
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'todo-menu' })
    // One list from a removed folder has open tasks: the entry says so.
    expect(await ui.find({ type: 'Text', text: '1 to review' })).toBeTruthy()
    await ui.press({ key: 'todo-others' })
    expect(await ui.find({ key: 'todo-others-block' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'folder gone' })).toBeTruthy()
    await ui.press({ key: 'todo-other-open-0' })
    // Read-only: no checkbox to press, a ⋯ on each task; the first section open, the group after it closed.
    expect(await ui.find({ key: 'todo-other-more-1' })).toBeTruthy()
    expect(await ui.find({ key: 'todo-other-more-2' })).toBeFalsy()
    await ui.press({ key: 'todo-other-fold-1' })
    await ui.press({ key: 'todo-other-more-3' })
    await ui.press({ key: 'todo-other-move-3' })
    expect(files.get(PATH)).toContain('## UX\n- [ ] Faint titles ^2\n')
    expect(files.get(OLD)).not.toContain('Faint titles')
    expect(await ui.find({ type: 'Text', text: 'Moved todo 2 into a new group, UX' })).toBeTruthy()
    // Done tasks start folded in the list shown.
    expect(await ui.find({ type: 'Text', text: '✓ 1 done · show' })).toBeTruthy()
    const before = files.get(PATH)
    await ui.press({ key: 'todo-moved-undo' })
    expect(files.get(OLD)).toContain('- [ ] Faint titles ^3')
    expect(files.get(PATH)).not.toBe(before)
    expect(files.get(PATH)).not.toContain('Faint titles')
    await ui.unmount()
  })

  test(`${surface}: a list whose folder is gone offers Move N open here; the list's ⋯ deletes it, to the Trash, after asking`, async ($, on) => {
    const files = threeLists()
    fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await choose(ui, 'todo-others')
    await ui.press({ key: 'todo-other-open-0' })
    await ui.press({ key: 'todo-other-take-open' })
    expect(files.get(PATH)).toContain('- [ ] Here ^1\n- [ ] Loose one ^2\n')
    expect(files.get(PATH)).toContain('## UX\n- [/] Wrap chips ^3\n- [ ] Faint titles ^4\n')
    // Nothing open is left, so no button now; the done one stays there.
    expect(await ui.find({ key: 'todo-other-take-open' })).toBeFalsy()
    expect(files.get(OLD)).toContain('- [x] Bigger close')
    await ui.press({ key: 'todo-other-menu' })
    await ui.press({ key: 'todo-other-delete' })
    expect(await ui.find({ type: 'Text', text: 'Delete old? 0 open and 1 done go with it.' })).toBeTruthy()
    await ui.press({ key: 'todo-other-delete-yes' })
    expect(files.has(OLD)).toBe(false)
    expect(files.has('/home/me/.Trash/-src-old.md')).toBe(true)
    // Back on the lists, the deleted one gone from them.
    expect(await ui.find({ key: 'todo-other-open-1' })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: the notice under the field names what waits in removed folders; ✕ hides it until that changes`, async ($, on) => {
    const files = threeLists()
    const host = fakeHost(on, files)
    await $.session.start({ cwd: '/src/app', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: '1 list from a removed folder has 3 open tasks ·' })).toBeTruthy()
    await ui.press({ key: 'todo-notice-hide' })
    expect(await ui.find({ key: 'todo-notice' })).toBeFalsy()
    expect(host.store.get('notice-hidden')?.value).toBe(`${OLD}:3`)
    // A new open task there brings it back.
    files.set(OLD, `${files.get(OLD)}- [ ] Another\n`)
    await $.command.run({ command: 'todo', args: 'add Poke' })
    expect(await ui.find({ type: 'Text', text: '1 list from a removed folder has 4 open tasks ·' })).toBeTruthy()
    // Review opens that list in the panel.
    await ui.press({ key: 'todo-notice-review' })
    expect(await ui.find({ key: 'todo-other-head' })).toBeTruthy()
    expect(await ui.find({ key: 'todo-other-readonly-badge' })).toBeTruthy()
    await ui.unmount()
  })
}

test('Undo refuses once a list changed after the move', async ($, on) => {
  const files = threeLists()
  fakeHost(on, files)
  const toasts: string[] = []
  on('ui.toast', (_: any, e: any) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.command.run({ command: 'todo', args: 'take old 1' })
  files.set(OLD, `${files.get(OLD)}- [ ] Edited since\n`)
  await ui.press({ key: 'todo-moved-undo' })
  expect(toasts.join('\n')).toContain('Nothing was put back')
  expect(files.get(PATH)).toContain('Loose one')
  await ui.unmount()
})

test('terminal: no button is one cell wide, whatever the pane shows', async ($, on) => {
  const files = threeLists('- [*] Current #a\n  a note\n- [ ] Here #bug\n  a note\n- [x] Closed\n\n## ux\n- [ ] Mine\n- [x] Old\n\n## Last\n- [ ] End\n')
  fakeHost(on, files)
  await $.session.start({ cwd: '/src/app', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const narrow = new Set<string>()
  const seen = new Set<string>()
  // A button with its chrome, `[ ⋯ ]`, is wide enough with one glyph; a plain one is as wide as its text.
  const look = async () => {
    for (const button of (await ui.findAll({ type: 'Button' })) as any[]) {
      seen.add(button.key)
      if (button.props.plain && [...String(button.text ?? '')].length < 2) narrow.add(button.key)
    }
  }
  const press = async (key: string) => {
    await ui.press({ key })
    await look()
  }
  await look()
  for (const key of ['todo-more-2', 'todo-more-now', 'todo-search-open', 'todo-search-close', 'todo-add-help', 'todo-help-close']) await press(key)
  for (const key of ['todo-menu', 'todo-sort', 'todo-sort-groups', 'todo-sort-done']) await press(key)
  for (const key of ['todo-menu', 'todo-clear', 'todo-clear-all', 'todo-undo-dismiss']) await press(key)
  for (const key of ['todo-menu', 'todo-others', 'todo-other-open-0', 'todo-other-fold-1', 'todo-other-more-3', 'todo-other-move-3']) await press(key)
  for (const key of ['todo-moved-dismiss', 'todo-other-back', 'todo-others-close', 'todo-notice-hide']) await press(key)
  expect([...narrow]).toEqual([])
  // Each was drawn, so the check above saw it.
  for (const key of ['todo-up-2', 'todo-group-up-ux', 'todo-fold-1', 'todo-notes-2', 'todo-2']) expect([...seen]).toContain(key)
  await ui.unmount()
})
