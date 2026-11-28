import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'team-pane',
  component: 'Pane',
  requestId: 'team',
  props: { title: 'Team', isFocused: false, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

test('the pane draws with no agents and with one', async ($, on) => {
  on('command.register', () => ({ value: { command: 'team' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [{ id: 'a1', description: 'M2 step 7 SyncEngine', type: 'general-purpose', status: 'running' }] as any }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const t = await ui.find({ type: 'Text', text: /AT WORK/ })
  expect(t?.text).toContain('AT WORK')
  await ui.unmount()
})

test('the pane draws idle and remembered teammates', async ($, on) => {
  on('command.register', () => ({ value: { command: 'team' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', () => ({ value: { cancel() {} } }) as any)
  on('agent.list', () => ({ value: [{ id: 'a2', description: 'Code review', type: 'code-reviewer', status: 'completed' }] as any }))
  on('state.get', (_, e, next) => {
    const key = (e as unknown as { key: string }).key
    if (key === 'roster') return { value: { value: { a3: { role: 'Mobile developer', task: 'Outbox', at: Date.now() - 600000 } }, version: 1 } }
    if (key === 'seen') return { value: { value: { a4: { description: 'Old one', type: 'general-purpose', status: 'completed', firstAt: Date.now() - 900000, idleSince: Date.now() - 800000 } }, version: 1 } }
    return next(e)
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Both ended: they sit under CLOSED, not IDLE.
  const t = await ui.find({ type: 'Text', text: /CLOSED/ })
  expect(t?.text).toContain('CLOSED')
  await ui.unmount()
})

test('teammates come from the session history, with roles from the task line', async ($, on) => {
  on('command.register', () => ({ value: { command: 'team' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', () => ({ value: { cancel() {} } }) as any)
  on('agent.list', () => ({ value: [] }))
  on('session.messages', () => ({
    value: [
      { role: 'assistant', text: '', toolUses: [
        { tool_use_id: 't1', tool: 'Agent', input: { description: 'QA: M1 re-run', prompt: 'You are **QA** …', subagent_type: 'general-purpose' }, text: 'Async agent launched. agentId: qa1 (internal ID)' },
        { tool_use_id: 't2', tool: 'Agent', input: { description: 'M2 step 7 SyncEngine', prompt: 'You are the **mobile developer** … Task — **M2 step 7, the SyncEngine**:', subagent_type: 'general-purpose' }, text: 'agentId: mob7' },
      ] },
      { role: 'user', text: '<task-notification><task-id>qa1</task-id><status>completed</status><summary>Agent "QA: M1 re-run" finished</summary></task-notification>', toolUses: [] },
      { role: 'user', text: '<task-notification><task-id>mob7</task-id><status>completed</status><summary>Agent "M2 step 7" is waiting on its own background work</summary></task-notification>', toolUses: [] },
    ],
  }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'team', args: '' } as any)
  await new Promise(r => (globalThis as any).setTimeout(r, 50))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Waiting on its own background work: at work, ⏳; the finished one is idle.
  expect((await ui.find({ type: 'Text', text: /AT WORK · 1/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /CLOSED · 1/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /Mobile developer/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^⏳/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^QA$/ }))?.text).toBe('QA')
  await ui.unmount()
})

// The child Text holding exactly `text`, anywhere under a found row.
const tag = (n: any, text: string): any =>
  n?.children?.[0] === text ? n.props : (n?.children ?? []).map((c: any) => (typeof c === 'object' ? tag(c, text) : undefined)).find(Boolean)

for (const surface of ['terminal', 'desktop'] as const) {
  test(`each title has its model beside it, muted (${surface})`, async ($, on) => {
    on('command.register', () => ({ value: { command: 'team' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.model', () => ({ value: 'claude-opus-5-5[1m]' }) as any)
    on('agent.list', () => ({ value: [{ id: 'a1', description: 'Code review', type: 'code-reviewer', status: 'running', model: 'claude-haiku-5-5' }] as any }))
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(tag((await ui.find({ type: 'Text', text: /Opus/ } as any)) as any, 'Opus 5.5 1m')).toMatchObject({ color: '#8E8E93' })
    expect(tag((await ui.find({ type: 'Text', text: /Haiku/ } as any)) as any, 'Haiku 5.5')).toMatchObject({ color: '#8E8E93' })
    await ui.unmount()
  })
}

test('classified by model: an agent takes the kind the model names, asked once', async ($, on) => {
  let asked = 0
  on('command.register', () => ({ value: { command: 'team' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', () => ({ value: { cancel() {} } }) as any)
  on('config.set', () => ({ value: 'model' }) as any)
  on('model.classify', () => { asked++; return { value: 'Debugger' } as any })
  on('agent.list', () => ({ value: [] }))
  on('session.messages', () => ({
    value: [{ role: 'assistant', text: '', toolUses: [
      { tool_use_id: 't1', tool: 'Agent', input: { description: 'Mira la caída', prompt: 'La app se cierra al iniciar sesión. Encuentra la causa.', subagent_type: 'general-purpose' }, text: 'agentId: b1' },
    ] }],
  }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'team', args: 'classify-by model' } as any)
  await new Promise(r => (globalThis as any).setTimeout(r, 50))
  await $.command.run({ command: 'team', args: '' } as any)
  await new Promise(r => (globalThis as any).setTimeout(r, 50))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Debugger/ }))?.text).toContain('Debugger')
  await ui.unmount()
  expect(asked).toBe(1)
})
