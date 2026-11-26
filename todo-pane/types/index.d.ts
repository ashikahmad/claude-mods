/** `[ ]` to do, `[*]` current (one at a time), `[/]` half-done, `[x]` done. */
export type TodoState = ' ' | '*' | '/' | 'x'

export type TodoItem = {
  state: TodoState
  text: string
  /** The commits it covers: `abc1234..` while started, `abc1234..def5678` once done. */
  commits?: string
  /** Lines under the item, as written. */
  notes: string[]
}

export type TodoView = {
  /** The list's file; undefined outside a git repository. */
  path?: string
  repo?: string
  branch?: string
  items: TodoItem[]
  error?: string
}

declare module 'claude-code' {
  interface PluginState {
    'todo-pane': { view: Shaped<TodoView> }
  }
}
