import { expect, test } from 'claude-code/testing'

import { lastLine, parseNotification, pickEmoji, shortModel, span, TASK_EMOJI } from '../hooks/tasks'

const PANE = {
  plugin: 'team-pane', component: 'Pane', requestId: 'team',
  props: { title: 'Team', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const agentInfo = (id: string, description: string, status: string) =>
  ({ id, description, type: 'general-purpose', status, kind: 'local_agent', taskStatus: status === 'running' ? 'running' : 'completed', label: description, startTime: Date.now(), cwd: '/', tokenCount: 0, tokenSamples: [] }) as any

async function start($: any, on: any, agents: unknown[] = [], messages: (e: any) => unknown[] = () => []) {
  on('command.register', () => ({ value: { command: 'team' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: agents }))
  on('session.messages', (_: unknown, e: any) => ({ value: messages(e) }) as any)
  // A background Bash call answers with its task id and where its output goes.
  on('tool.call', (_: unknown, e: any) => {
    if (e.tool !== 'Bash') return { result: {}, text: '' }
    const id = e.description === 'Run the tests' ? 'bt1' : 'bt2'
    return {
      result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: id, ...(e.agentId ? { backgroundWakesOwner: true } : {}) },
      text: `Command running in background with ID: ${id}. Output is being written to: /tmp/x/tasks/${id}.output`,
    }
  })
  on('fs.stat', () => ({ deny: 'not in a test' }))
}

const texts = async (ui: any) => {
  const all = (await ui.findAll?.({ type: 'Text' })) as { text?: string }[] | undefined
  return (all ?? []).map(t => t.text ?? '').join('\n')
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`the lead's background command shows under it with a helper and a timer (${surface})`, async ($, on) => {
    await start($, on)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: 'swift test', description: 'Run the tests', run_in_background: true } as any)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Lead$/ }))?.text).toBe('Lead')
    expect((await ui.find({ type: 'Text', text: /^Run the tests$/ }))?.text).toBe('Run the tests')
    expect((await ui.find({ type: 'Text', text: /^▶ \d+s$/ }))?.text).toMatch(/^▶ \d+s$/)
    const helper = await ui.find({ type: 'Text', text: new RegExp(`^(${TASK_EMOJI.join('|')})$`) })
    expect(helper?.text).toBe(pickEmoji('bt1', new Set()))
    await ui.unmount()
  })

  test(`an agent parked on its own command is at work, waiting ⏳ (${surface})`, async ($, on) => {
    await start($, on, [agentInfo('ag1', 'QA: re-run', 'completed')])
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: 'xcodebuild test', description: 'UI tests', run_in_background: true, agentId: 'ag1' } as any)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^ AT WORK · 1$/ }))?.text).toBe(' AT WORK · 1')
    expect((await ui.find({ type: 'Text', text: /^⏳/ }))?.text).toMatch(/^⏳ (\d+s|…)$/)
    expect((await ui.find({ type: 'Text', text: /^UI tests$/ }))?.text).toBe('UI tests')
    await ui.unmount()
  })

  test(`the lead's task line is the step in progress in Claude's own list (${surface})`, async ($, on) => {
    await start($, on)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Read the code', status: 'completed' }, { content: 'Write the tests', status: 'in_progress' }] } as any)
    let ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Write the tests$/ }))?.text).toBe('Write the tests')
    await ui.unmount()
    await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'Ship it', activeForm: 'Shipping it', status: 'in_progress' }] } as any)
    ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Shipping it$/ }))?.text).toBe('Shipping it')
    await ui.unmount()
  })

  test(`hide idle after: 1 hour by default, 24 hours the longest (${surface})`, async ($, on) => {
    await start($, on)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    const picker = (await ui.find({ type: 'Select' } as any)) as any
    expect(picker?.props?.value).toBe('1')
    expect(picker?.props?.options?.map((o: { value: string }) => o.value)).toEqual(['1', '3', '6', '12', '24'])
    await $.ui.select({ plugin: 'team-pane', key: 'idle-hours', value: '24' } as any)
    expect(((await ui.find({ type: 'Select' } as any)) as any)?.props?.value).toBe('24')
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`a notice ends the command, and it leaves the pane (${surface})`, async ($, on) => {
    await start($, on)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: 'swift test', description: 'Run the tests', run_in_background: true } as any)
    await $.session.append({
      message: { type: 'user', content: [{ type: 'text', text: '<task-notification><task-id>bt1</task-id><status>completed</status><summary>Background command "swift test" completed (exit code 0)</summary></task-notification>' }] },
      origin: { kind: 'task-notification' },
    } as any)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Run the tests$/ }))?.text).toBeUndefined()
    await ui.unmount()
  })
}

const NOTICE = (id: string, status: string, summary: string) =>
  `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>tu-${id}</tool-use-id>\n<output-file>/tmp/x/tasks/${id}.output</output-file>\n<status>${status}</status>\n<summary>${summary}</summary>\n<usage><duration_ms>252000</duration_ms></usage>\n</task-notification>`

for (const surface of ['terminal', 'desktop'] as const) {
  test(`a notice delivered into a running turn (the engine's attachment) ends it too (${surface})`, async ($, on) => {
    await start($, on)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: 'swift test', description: 'Run the tests', run_in_background: true } as any)
    await $.session.append({
      message: { type: 'attachment', name: 'queued_command', content: [{ type: 'text', text: NOTICE('bt1', 'completed', 'Background command "Run the tests" completed (exit code 0)') }] },
      origin: { kind: 'engine' }, door: 'attachment',
    } as any)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Run the tests$/ }))?.text).toBeUndefined()
    await ui.unmount()
  })

  test(`a stopped command leaves only once TaskStop worked (${surface})`, async ($, on) => {
    let refuse = true
    on('tool.call', { tool: 'TaskStop' } as any, () => (refuse ? { result: 'No such task', isError: true, text: 'No such task' } : { result: { message: 'stopped', task_id: 'bt1' }, text: 'stopped' }) as any)
    await start($, on)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: 'npm run dev', description: 'Run the tests', run_in_background: true } as any)
    await $.tool.call({ tool: 'TaskStop', task_id: 'bt1' } as any).catch(() => undefined)
    let ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Run the tests$/ }))?.text).toBe('Run the tests')
    await ui.unmount()
    refuse = false
    await $.tool.call({ tool: 'TaskStop', task_id: 'bt1' } as any)
    ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Run the tests$/ }))?.text).toBeUndefined()
    await ui.unmount()
  })

  test(`two commands running at once get different helpers (${surface})`, async ($, on) => {
    await start($, on)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: 'swift test', description: 'Run the tests', run_in_background: true } as any)
    await $.tool.call({ tool: 'Bash', command: 'npm run dev', description: 'Dev server', run_in_background: true } as any)
    const ui = await $.ui.mount({ ...PANE, surface })
    const faces = new Set<string>()
    for (const e of TASK_EMOJI) if ((await ui.find({ type: 'Text', text: new RegExp(`^${e}$`) }))?.text) faces.add(e)
    expect(faces.size).toBe(2)
    await ui.unmount()
  })
}

test('the status tag wins over words in the command\'s own name', () => {
  const n = parseNotification([
    NOTICE('k1', 'completed', 'Background command "Kill stale simulators" completed (exit code 0)'),
    NOTICE('g1', 'completed', 'Background command "Grep error logs" completed (exit code 0)'),
    NOTICE('f1', 'failed', 'Background command "make" failed with exit code 2'),
  ].join('\n'))
  expect(n.map(x => [x.id, x.status, x.durationMs])).toEqual([['k1', 'completed', 252000], ['g1', 'completed', 252000], ['f1', 'failed', 252000]])
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`each status has its mark and face (${surface})`, async ($, on) => {
    await start($, on, ['running', 'pending', 'waiting', 'idle', 'completed', 'failed', 'killed'].map((st, i) => agentInfo(`s${i}`, `Agent ${st}`, st)))
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^ AT WORK · 3$/ }))?.text).toBe(' AT WORK · 3')
    expect((await ui.find({ type: 'Text', text: /^ IDLE · 1$/ }))?.text).toBe(' IDLE · 1')
    expect((await ui.find({ type: 'Text', text: /^ CLOSED · 3$/ }))?.text).toBe(' CLOSED · 3')
    expect((await ui.find({ type: 'Text', text: /^⋯$/ }))?.text).toBe('⋯')
    expect((await ui.find({ type: 'Text', text: /^✓ / }))?.text).toMatch(/^✓ /)
    expect((await ui.find({ type: 'Text', text: /^⌃$/ }))?.text).toBe('⌃')
    expect((await ui.find({ type: 'Text', text: /^×$/ }))?.text).toBe('×')
    await ui.unmount()
  })
}

const LONG = 'Wait forty-five seconds on purpose so the Team pane can show this agent\'s current action, which has a deliberately long description that should wrap onto a second line'
for (const surface of ['terminal', 'desktop'] as const) {
  test(`a running agent's current action may take two rows (${surface})`, async ($, on) => {
    await start($, on, [agentInfo('ag9', 'Long action', 'running')])
    on('tool.run', () => new Promise(() => {}) as any)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    // The call never returns: the action stays in progress while the pane draws.
    void $.tool.call({ tool: 'Grep', pattern: 'x', description: LONG, agentId: 'ag9' } as any).catch(() => undefined)
    await new Promise(r => (globalThis as any).setTimeout(r, 30))
    const ui = await $.ui.mount({ ...PANE, surface })
    const line = (await ui.find({ type: 'Text', text: /^↳ Searching/ })) as any
    expect(line?.props?.maxLines ?? line?.maxLines).toBe(2)
    // Wrapping is the default; a surface may leave the prop out.
    expect([undefined, 'wrap']).toContain(line?.props?.wrap ?? line?.wrap)
    await ui.unmount()
  })
}

test('in the terminal: a free row under the tabs and a free column on the right', async ($, on) => {
  await start($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const root = (await ui.find({ type: 'Box' } as any)) as any
  expect(root?.props?.paddingTop).toBe(1)
  expect(root?.props?.width).toBe(PANE.props.bodyColumns - 1)
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`a section folds away and opens again from its title (${surface})`, async ($, on) => {
    await start($, on, [agentInfo('c1', 'Finished job', 'completed')])
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^▽$/ }))?.text).toBe('▽')
    expect((await ui.find({ type: 'Text', text: /^Finished job$/ }))?.text).toBe('Finished job')
    await ui.press({ key: 'sec-closed' } as any)
    expect((await ui.find({ type: 'Text', text: /^▷$/ }))?.text).toBe('▷')
    expect((await ui.find({ type: 'Text', text: /^Finished job$/ }))?.text).toBeUndefined()
    await ui.press({ key: 'sec-closed' } as any)
    expect((await ui.find({ type: 'Text', text: /^Finished job$/ }))?.text).toBe('Finished job')
    await ui.unmount()
  })
}

test("in the terminal a title opens that agent's thread; the lead's goes back to the main one", async ($, on) => {
  const views: unknown[] = []
  on('ui.view', (_: unknown, e: any) => (views.push(e), { value: {} }) as any)
  await start($, on, [agentInfo('ag1', 'QA: re-run', 'running')])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // ↗: this name opens the thread; ▷ would be a peek.
  expect((await ui.find({ type: 'Text', text: /^ {2}↗$/ }))?.text).toBe('  ↗')
  expect((await ui.find({ type: 'Text', text: /▷/ }))?.text).toBeUndefined()
  await ui.press({ key: 'open-ag1' } as any)
  await ui.press({ key: 'open-lead' } as any)
  expect(views.map((v: any) => v.agentId)).toEqual(['ag1', undefined])
  await ui.unmount()
})

test('in the terminal the agent whose thread is in view is marked', async ($, on) => {
  await start($, on, [agentInfo('ag1', 'QA: re-run', 'running')])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, view: { agentId: 'ag1' } } } as any)
  expect((await ui.find({ type: 'Text', text: /viewing/ }))?.text).toContain('viewing')
  await ui.unmount()
  const main = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await main.find({ type: 'Text', text: /viewing/ }))?.text).toBeUndefined()
  await main.unmount()
})

test("on the desktop a title opens a peek at the agent's latest lines, and closes it again", async ($, on) => {
  const views: unknown[] = []
  on('ui.view', (_: unknown, e: any) => (views.push(e), { value: {} }) as any)
  await start($, on, [agentInfo('ag1', 'QA: re-run', 'running')], e => e.agentId === 'ag1'
    ? [
        { role: 'user', text: 'the brief', toolUses: [] },
        { role: 'assistant', text: 'Looking at the sync tests first.', toolUses: [{ tool_use_id: 't1', tool: 'Read', input: { file_path: '/x/SyncTests.swift' } }] },
        { role: 'assistant', text: 'Two tests fail on the outbox retry.', toolUses: [] },
      ]
    : [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /outbox retry/ }))?.text).toBeUndefined()
  await ui.press({ key: 'open-ag1' } as any)
  expect((await ui.find({ type: 'Text', text: /^💬 Two tests fail on the outbox retry\.$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^↳ Reading SyncTests\.swift$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /the brief/ }))?.text).toBeUndefined()
  expect(views).toHaveLength(0)
  await ui.press({ key: 'open-ag1' } as any)
  expect((await ui.find({ type: 'Text', text: /outbox retry/ }))?.text).toBeUndefined()
  await ui.unmount()
})

test("in the terminal an agent the app no longer lists peeks instead; at most the last 10 lines", async ($, on) => {
  const views: unknown[] = []
  on('ui.view', (_: unknown, e: any) => (views.push(e), { value: {} }) as any)
  // Known from the session history (an Agent call, then its notice), not listed by the app.
  const rows = Array.from({ length: 14 }, (_, i) => ({ role: 'assistant', text: `Step ${i + 1} done.`, toolUses: [] }))
  const history = [
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Agent', input: { description: 'QA: old run', prompt: 'You are **QA**', subagent_type: 'general-purpose' }, text: 'agentId: gone1' }] },
    { role: 'user', text: '<task-notification><task-id>gone1</task-id><status>completed</status><summary>Agent "QA: old run" finished</summary></task-notification>', toolUses: [] },
  ]
  on('clock.every', () => ({ value: { cancel() {} } }) as any)
  await start($, on, [], e => (e.agentId === 'gone1' ? rows : e.agentId ? [] : history))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'team', args: '' } as any)
  await new Promise(r => (globalThis as any).setTimeout(r, 50))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'open-gone1' } as any)
  expect(views).toHaveLength(0)
  const lines = ((await ui.findAll({ type: 'Text', text: /^💬 Step \d+ done\.$/ })) as any[]).map(t => t.text)
  expect(lines).toHaveLength(10)
  expect(lines[0]).toBe('💬 Step 5 done.')
  expect(lines[9]).toBe('💬 Step 14 done.')
  await ui.unmount()
})

test("on the desktop the lead's title is plain: the main conversation is already there", async ($, on) => {
  await start($, on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'open-lead' } as any)).toBeUndefined()
  await ui.unmount()
})

test('a notice ends a command: completed, failed, killed; a waiting one is not an end', () => {
  const n = parseNotification([
    '<task-notification><task-id>bt1</task-id><tool-use-id>tu1</tool-use-id><status>completed</status><summary>Background command "swift test" completed (exit code 0)</summary></task-notification>',
    '<task-notification><task-id>bt2</task-id><status>failed</status><summary>Background command "make" failed with exit code 2</summary></task-notification>',
    '<task-notification><task-id>bt3</task-id><status>killed</status><summary>Background command "npm run dev" was stopped</summary></task-notification>',
    '<task-notification><task-id>ag1</task-id><summary>Agent "M2" is waiting on its own background work</summary></task-notification>',
  ].join('\n'))
  expect(n.map(x => [x.id, x.status])).toEqual([['bt1', 'completed'], ['bt2', 'failed'], ['bt3', 'killed']])
  expect(n[0]?.toolUseId).toBe('tu1')
})

test('the last line: colours dropped, a progress bar\'s last frame, blanks skipped', () => {
  expect(lastLine('Building…\n\x1b[32mTest Suite \'Sync\' passed\x1b[0m\n\n')).toBe("Test Suite 'Sync' passed")
  expect(lastLine('Downloading 10%\rDownloading 55%\rDownloading 90%')).toBe('Downloading 90%')
  expect(lastLine('\n  \n')).toBeUndefined()
})

test('run times read 45s, 4m 12s, 1h 5m', () => {
  expect(span(45_000)).toBe('45s')
  expect(span(252_000)).toBe('4m 12s')
  expect(span(3_900_000)).toBe('1h 5m')
})

test('each command keeps its helper; one on screen already is skipped', () => {
  const first = pickEmoji('bt1', new Set())
  expect(pickEmoji('bt1', new Set())).toBe(first)
  expect(pickEmoji('bt1', new Set([first]))).not.toBe(first)
  expect(TASK_EMOJI).toHaveLength(17)
})

test('model ids are made short for the label', () => {
  expect(shortModel('claude-opus-5-5')).toBe('Opus 5.5')
  expect(shortModel('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5')
  expect(shortModel('claude-opus-4-20250514')).toBe('Opus 4')
  expect(shortModel('us.anthropic.claude-haiku-5-5-v1:0')).toBe('Haiku 5.5')
  expect(shortModel('claude-opus-5-5[1m]')).toBe('Opus 5.5 1m')
  expect(shortModel('haiku')).toBe('Haiku')
})
