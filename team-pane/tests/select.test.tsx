import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'team-pane', component: 'Pane', requestId: 'team',
  props: { title: 'Team', isFocused: true, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

for (const surface of ['terminal', 'desktop'] as const) {
  test(`picking a "Hide idle after" limit on ${surface} sticks`, async ($, on) => {
    on('command.register', () => ({ value: { command: 'team' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('agent.list', () => ({ value: [] }))
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(((await ui.find({ type: 'Select' } as any)) as any)?.props?.value).toBe('1')
    await $.ui.select({ plugin: 'team-pane', key: 'idle-hours', value: '3' } as any)
    expect(((await ui.find({ type: 'Select' } as any)) as any)?.props?.value).toBe('3')
    await ui.unmount()
  })
}
