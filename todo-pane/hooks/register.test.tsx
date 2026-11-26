import { expect, test } from 'claude-code/testing'

const PATH = '/home/me/Documents/ClaudeToDos/app/feature__x.md'

const PANE = {
  plugin: 'todo-pane',
  component: 'Pane',
  requestId: 'todo',
  props: {
    title: 'ToDo',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

/** A fake host: HOME, a worktree of repo "app" on branch feature/x, and one file system. */
function fakeHost(on: any, files: Map<string, string>, head: { sha: string }, where = { cwd: '/src/wt/x', isGit: true }) {
  on('process.run', (_: any, e: any) => {
    const argv: string[] = e.argv
    if (argv[0] === 'printenv') return { value: { exitCode: 0, stdout: '/home/me\n', stderr: '' } }
    if (argv[0] === 'git' && !where.isGit) return { value: { exitCode: 128, stdout: '', stderr: 'not a git repository' } }
    if (argv.includes('--short')) return { value: { exitCode: 0, stdout: `${head.sha}\n`, stderr: '' } }
    if (argv[0] === 'git')
      return { value: { exitCode: 0, stdout: '/src/app/.git\n/src/wt/x\nfeature/x\n', stderr: '' } }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('session.cwd', () => ({ value: where.cwd }))
  on('fs.exists', (_: any, e: any) => ({ value: files.has(e.path) }))
  on('fs.stat', (_: any, e: any) => ({ value: { kind: 'file', size: 1, mtimeMs: files.get(e.path)!.length, isLink: false } }))
  on('fs.read', (_: any, e: any) => ({ value: files.get(e.path) }))
  on('fs.write', (_: any, e: any) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'todo' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ value: {} }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }))
}

test('commands keep the markdown and the commits an item covers', async ($, on) => {
  const files = new Map<string, string>()
  const head = { sha: 'aaaaaaa' }
  fakeHost(on, files, head)
  await $.session.start({ cwd: '/src/wt/x', surface: 'terminal', isInteractive: true })

  await $.command.run({ command: 'todo', args: 'add Write the parser' })
  await $.command.run({ command: 'todo', args: 'add Add tests' })
  await $.command.run({ command: 'todo', args: 'add! Ship it' })
  await $.command.run({ command: 'todo', args: 'start 2' })
  head.sha = 'bbbbbbb'
  await $.command.run({ command: 'todo', args: 'done 2' })
  await $.command.run({ command: 'todo', args: 'start 3' })
  await $.command.run({ command: 'todo', args: 'start 1' })
  await $.command.run({ command: 'todo', args: 'mv 3 2' })

  const text = files.get(PATH)!
  expect(text.startsWith('# ToDo · app @ feature/x\n')).toBe(true)
  expect(text.endsWith(
    [
      '- [*] Ship it `bbbbbbb..`',
      '- [/] Add tests `bbbbbbb..`',
      '- [x] Write the parser `aaaaaaa..bbbbbbb`',
      '',
    ].join('\n'),
  )).toBe(true)
})

test('a hand-written file keeps its notes and other lines', async ($, on) => {
  const files = new Map([[PATH, '# Mine\n\nSome intro.\n\n- [ ] One\n  a note\n- [X] Two `1234567`\n']])
  fakeHost(on, files, { sha: 'ccccccc' })
  await $.session.start({ cwd: '/src/wt/x', surface: 'terminal', isInteractive: true })

  await $.command.run({ command: 'todo', args: 'half 1' })

  expect(files.get(PATH)).toBe('# Mine\n\nSome intro.\n\n- [/] One\n  a note\n- [x] Two `1234567`\n')
})

test('the pane lists the items, and a press on a box ticks it and unticks it', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n- [x] Two\n']])
  fakeHost(on, files, { sha: 'ddddddd' })
  await $.session.start({ cwd: '/src/wt/x', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /One/ }))?.text).toBe('1. One')
  await ui.press({ key: 'todo-0' })
  expect(files.get(PATH)).toBe('- [x] One\n- [x] Two\n')
  await ui.press({ key: 'todo-1' })
  expect(files.get(PATH)).toBe('- [x] One\n- [ ] Two\n')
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
  fakeHost(on, files, { sha: 'eeeeeee' })
  await $.session.start({ cwd: '/src/wt/x', surface: 'terminal', isInteractive: true })

  await $.command.run({ command: 'todo', args: 'add #parser Parser two' })
  await $.command.run({ command: 'todo', args: 'add Docs two' })
  await $.command.run({ command: 'todo', args: 'group Later' })
  await $.command.run({ command: 'todo', args: 'mv 1 #later' })
  await $.command.run({ command: 'todo', args: 'mv 4 2' })

  expect(files.get(PATH)).toBe(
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
  fakeHost(on, files, { sha: 'fffffff' })
  await $.session.start({ cwd: '/src/wt/x', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^Alpha/ }))?.text).toBe('Alpha')
  expect((await ui.find({ type: 'Text', text: /^\d+\/\d+$/ }))?.text).toBe('1/2')
  expect((await ui.find({ type: 'Text', text: /B1/ }))?.text).toBe('3. B1')
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the pane says it is the ToDo list, above the repo`, async ($, on) => {
    fakeHost(on, new Map([[PATH, '- [ ] One\n']]), { sha: '1111111' })
    await $.session.start({ cwd: '/src/wt/x', surface, isInteractive: true })

    const ui = await $.ui.mount({ ...PANE, surface })
    const caption = await ui.find({ type: 'Text', text: /^TODO$/ })
    expect(caption).toBeTruthy()
    if (surface === 'desktop') expect(caption?.props.size).toBe('heading')
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the field adds an item and shows a progress bar`, async ($, on) => {
    const files = new Map([[PATH, '## Alpha\n- [x] A1\n']])
    fakeHost(on, files, { sha: '1111111' })
    await $.session.start({ cwd: '/src/wt/x', surface, isInteractive: true })

    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^1 of 1 done$/ })).toBeTruthy()
    // The terminal's bar fills the width the figure leaves (the pane is 50 columns here).
    if (surface === 'terminal') expect((await ui.find({ type: 'Text', text: /^━+$/ }))?.text.length).toBe(50 - '1 of 1 done'.length - 3)
    if (surface === 'desktop') expect(await ui.find({ type: 'Svg' })).toBeTruthy()
    // The terminal's bar is one line of text, not the surface's taller Progress.
    if (surface === 'terminal') expect(await ui.find({ type: 'Progress' })).toBeFalsy()
    await ui.input({ key: 'todo-add-0', text: 'A2' })
    expect(files.get(PATH)).toBe('## Alpha\n- [x] A1\n- [ ] A2\n')
    expect(await ui.find({ key: 'todo-add-1' })).toBeTruthy()
    await ui.unmount()
  })
}

test('desktop widget: a glance at the current and next item, no buttons', async ($, on) => {
  const files = new Map([[PATH, '- [x] Old\n- [*] Now `2222222..`\n- [ ] Later\n']])
  fakeHost(on, files, { sha: '2222222' })
  await $.session.start({ cwd: '/src/wt/x', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  expect((await ui.find({ type: 'Text', text: /Now/ }))?.text).toBe('▶️ Now')
  expect((await ui.find({ type: 'Text', text: /^Next/ }))?.text).toBe('Next: Later')
  expect(await ui.find({ type: 'Button' })).toBeFalsy()
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: outside git the folder names the list`, async ($, on) => {
    const files = new Map<string, string>()
    fakeHost(on, files, { sha: '' }, { cwd: '/src/notes', isGit: false })
    await $.session.start({ cwd: '/src/notes', surface, isInteractive: true })

    await $.command.run({ command: 'todo', args: 'add Plain item' })
    await $.command.run({ command: 'todo', args: 'start 1' })
    await $.command.run({ command: 'todo', args: 'done 1' })
    const path = '/home/me/Documents/ClaudeToDos/notes/todo.md'
    expect(files.get(path)!.startsWith('# ToDo · notes\n\nFolder: /src/notes\n')).toBe(true)
    expect(files.get(path)!.endsWith('- [x] Plain item\n')).toBe(true)

    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^notes/ }))?.text).toBe('notes')
    await ui.unmount()
  })
}

test('desktop: Start makes an item current, the NOW card finishes it, notes show', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n  why it matters\n- [ ] Two\n']])
  const head = { sha: '3333333' }
  fakeHost(on, files, head)
  await $.session.start({ cwd: '/src/wt/x', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^why/ }))?.text).toBe('why it matters')
  // The box shows its emoji, not a label in its place.
  expect((await ui.find({ key: 'todo-1' }))?.text).toBe('⬜')
  await ui.press({ key: 'todo-start-0' })
  expect(files.get(PATH)).toBe('- [*] One `3333333..`\n  why it matters\n- [ ] Two\n')
  expect(await ui.find({ key: 'todo-start-0' })).toBeFalsy()
  head.sha = '4444444'
  await ui.press({ key: 'todo-now-done' })
  expect(files.get(PATH)).toBe('- [x] One `3333333..4444444`\n  why it matters\n- [ ] Two\n')
  await ui.unmount()
})

test('terminal: no hover Start control', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n']])
  fakeHost(on, files, { sha: '5555555' })
  await $.session.start({ cwd: '/src/wt/x', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'todo-start-0' })).toBeFalsy()
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: sort mode moves tasks within and across groups`, async ($, on) => {
    const files = new Map([[PATH, '## A\n- [ ] a1\n- [ ] a2\n\n## B\n- [ ] b1\n\n## C\n']])
    fakeHost(on, files, { sha: '6666666' })
    await $.session.start({ cwd: '/src/wt/x', surface, isInteractive: true })

    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ key: 'todo-up-0' })).toBeFalsy()
    await ui.press({ key: 'todo-sort' })
    expect(await ui.find({ key: 'todo-add-0' })).toBeFalsy()

    await ui.press({ key: 'todo-down-0' }) // a1 below a2
    expect(files.get(PATH)).toBe('## A\n- [ ] a2\n- [ ] a1\n\n## B\n- [ ] b1\n\n## C\n')
    await ui.press({ key: 'todo-down-1' }) // a1 crosses into the top of B
    expect(files.get(PATH)).toBe('## A\n- [ ] a2\n\n## B\n- [ ] a1\n- [ ] b1\n\n## C\n')
    await ui.press({ key: 'todo-down-2' }) // b1 into the empty group C
    expect(files.get(PATH)).toBe('## A\n- [ ] a2\n\n## B\n- [ ] a1\n\n## C\n- [ ] b1\n')
    await ui.press({ key: 'todo-up-0' }) // already at the top: nothing changes
    expect(files.get(PATH)).toBe('## A\n- [ ] a2\n\n## B\n- [ ] a1\n\n## C\n- [ ] b1\n')

    await ui.press({ key: 'todo-sort' })
    expect(await ui.find({ key: 'todo-up-0' })).toBeFalsy()
    await ui.unmount()
  })
}
