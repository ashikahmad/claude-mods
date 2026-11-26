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
function fakeHost(on: any, files: Map<string, string>, head: { sha: string }) {
  on('process.run', (_: any, e: any) => {
    const argv: string[] = e.argv
    if (argv[0] === 'printenv') return { value: { exitCode: 0, stdout: '/home/me\n', stderr: '' } }
    if (argv.includes('--short')) return { value: { exitCode: 0, stdout: `${head.sha}\n`, stderr: '' } }
    if (argv[0] === 'git')
      return { value: { exitCode: 0, stdout: '/src/app/.git\n/src/wt/x\nfeature/x\n', stderr: '' } }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('session.cwd', () => ({ value: '/src/wt/x' }))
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

test('the pane lists the items, and a press advances one', async ($, on) => {
  const files = new Map([[PATH, '- [ ] One\n- [x] Two\n']])
  fakeHost(on, files, { sha: 'ddddddd' })
  await $.session.start({ cwd: '/src/wt/x', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /One/ }))?.text).toBe('1. One')
  await ui.press({ key: 'todo-0' })
  expect(files.get(PATH)).toBe('- [*] One `ddddddd..`\n- [x] Two\n')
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
  expect((await ui.find({ type: 'Text', text: /^Alpha/ }))?.text).toBe('Alpha 1/2')
  expect((await ui.find({ type: 'Text', text: /B1/ }))?.text).toBe('3. B1')
  await ui.unmount()
})
