/**
 * `[ ]` to do, `[*]` current (one at a time), `[/]` half-done, `[?]` question (needs a review or an
 * answer), `[x]` done, `[-]` skipped (won't do).
 */
export type TodoState = ' ' | '*' | '/' | '?' | 'x' | '-'

export type TodoItem = {
  state: TodoState
  /**
   * Its id, written ` ^12` at the end of its line: what commands and the pane name it by, kept across
   * moves. Undefined until one is given.
   */
  id?: number
  /** The title as written, `#tags` included, the id not. */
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
  /** Every item in file order. */
  items: TodoItem[]
  /** 0.7's per-branch lists for this folder, offered while it has no list of its own. */
  oldLists?: string[]
  /** Every other list in the lists folder: lists whose folder is gone first, then the newest. */
  others?: OtherSummary[]
  /** Whether ✕ hid the notice about lists from removed folders, for the open tasks they have now. */
  noticeHidden?: boolean
  error?: string
}

/** Another folder's list, as the Other lists panel shows it. */
export type OtherSummary = {
  /** Its file. */
  path: string
  /** Its first heading, `TODO · ` taken off; its file's name without one. */
  title: string
  /** The folder it was made for; undefined when none can be found. */
  folder?: string
  /** Whether that folder is gone: a worktree removed, a folder deleted. */
  isGone: boolean
  /** Items not done or skipped. */
  open: number
  /** Every item. */
  total: number
  /** When the file last changed. */
  mtimeMs: number
}

/** The list the panel shows: read-only, its tasks to move or copy here. */
export type OtherDoc = OtherSummary & {
  groups: string[]
  items: TodoItem[]
}

/** The Other lists panel while open. */
export type OthersPanel = {
  /** The list shown; null for the lists themselves. */
  path: string | null
  /** Whether the shown list's own ⋯ opened its menu. */
  isMenuOpen: boolean
  /** The task (`t:<row key>`) or group (`g:<name>`) whose ⋯ opened its strip; null for none. */
  bar: string | null
  /** Groups opened or closed against the default: the first section open, the rest closed. */
  toggled: string[]
  /** Groups whose done and skipped tasks show; folded by default. */
  showDone: string[]
  /** Whether Delete list… is asking. */
  isDeleting: boolean
}

/** The groups folded away in a list, as `$.store` keeps them for its file. */
export type Collapsed = { path: string; groups: string[] }

/** What Clear Done asks about: the whole list, or one group. */
export type ClearScope = { group?: string }

/** What Reorder moves: tasks, or whole groups (each shown folded to its heading). */
export type SortMode = 'tasks' | 'groups'

declare module 'claude-code' {
  interface PluginState {
    'todo-pane': { view: Shaped<TodoView>; isSorting: boolean; hideDone: boolean; clearing: ClearScope | null; expanded: string[]; search: string; isSearchOpen: boolean; isHelpOpen: boolean; isMenuOpen: boolean; cleared: number | null; toolbarRow: string | null; filter: string[]; collapsed: Collapsed | null; sortMode: SortMode; sortPick: string | null; othersPanel: OthersPanel | null; otherList: OtherDoc | null; moved: string | null }
  }
}
