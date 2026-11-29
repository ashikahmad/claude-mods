/** `[ ]` to do, `[*]` current (one at a time), `[/]` half-done, `[x]` done, `[-]` skipped (won't do). */
export type TodoState = ' ' | '*' | '/' | 'x' | '-'

export type TodoItem = {
  state: TodoState
  text: string
  /** The commits it covers: `abc1234..` while started, `abc1234..def5678` once done. */
  commits?: string
  /** Lines under the item, as written. */
  notes: string[]
  /** The `## heading` it sits under; undefined above the first one. */
  group?: string
}

export type TodoView = {
  /** The list's file; undefined until it is located. */
  path?: string
  repo?: string
  /** Undefined outside a git repository. */
  branch?: string
  /** The `## headings`, in file order, empty ones included. */
  groups: string[]
  /** Every item in file order; its index + 1 is the number commands use. */
  items: TodoItem[]
  error?: string
}

/** What Clear Done asks about: the whole list, or one group. */
export type ClearScope = { group?: string }

declare module 'claude-code' {
  interface PluginState {
    'todo-pane': { view: Shaped<TodoView>; isSorting: boolean; hideDone: boolean; clearing: ClearScope | null; expanded: string[] }
  }
}
