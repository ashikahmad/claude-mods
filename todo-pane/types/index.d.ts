/**
 * `[ ]` to do, `[*]` current (one at a time), `[/]` half-done, `[?]` question (needs a review or an
 * answer), `[x]` done, `[-]` skipped (won't do).
 */
export type TodoState = ' ' | '*' | '/' | '?' | 'x' | '-'

export type TodoItem = {
  state: TodoState
  /** The title as written, `#tags` included. */
  text: string
  /** Lines under the item, as written. */
  notes: string[]
  /** The `## heading` it sits under; undefined above the first one. */
  group?: string
}

export type TodoView = {
  /** The list's file; undefined until it is located. */
  path?: string
  /** The name of the session's start folder. */
  folder?: string
  /** The `## headings`, in file order, empty ones included. */
  groups: string[]
  /** Every item in file order; its index + 1 is the number commands use. */
  items: TodoItem[]
  /** 0.7's per-branch lists for this folder, offered while it has no list of its own. */
  oldLists?: string[]
  error?: string
}

/** The groups folded away in a list, as `$.store` keeps them for its file. */
export type Collapsed = { path: string; groups: string[] }

/** What Clear Done asks about: the whole list, or one group. */
export type ClearScope = { group?: string }

declare module 'claude-code' {
  interface PluginState {
    'todo-pane': { view: Shaped<TodoView>; isSorting: boolean; hideDone: boolean; clearing: ClearScope | null; expanded: string[]; search: string; isSearchOpen: boolean; filter: string[]; collapsed: Collapsed | null }
  }
}
