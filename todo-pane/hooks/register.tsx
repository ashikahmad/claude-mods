import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ClearScope, Collapsed, OtherDoc, OtherSummary, OthersPanel, SortMode, TodoItem, TodoState, TodoView } from '../types'

// A TODO list per folder, kept as markdown outside it:
// <listsFolder>/<the session's start folder, each character but a letter or digit as "-">.md
// The listsFolder setting is ~/ClaudeToDos by default. The pane shows that one file only.
//
//   - [ ] to do         - [*] current (one at a time)
//   - [/] half-done     - [x] done
//   - [?] question      - [-] skipped (won't do)
//
// Order is priority. `## Name` headings group the items under them, and `#tag` in an item's
// text tags it. Lines indented under an item are its notes. The engine watches the list and its
// folder from the session's start, so an edit from anywhere shows at once, with no button to
// press; the end of each turn and the pane taking the keyboard look again too. Where this module
// never saw the session start (installed, updated or reloaded mid-session), nothing is watched:
// then it looks at the file every couple of seconds while its pane is open, until a session
// starts with the watch. A press on a box ticks it; Start (on hover) makes an item current.

const PANE = 'todo'
const TITLE = 'TODO'
const DEFAULT_FOLDER = '~/ClaudeToDos'
/** Where 0.7 kept lists, one folder per repo, one file per branch. */
const OLD_FOLDER = 'Documents/ClaudeToDos'

const view = atom({ plugin: 'todo-pane', key: 'view' } as const, { groups: [], items: [] } as TodoView, {
  shape: 'view-4',
})
/** While on, each row shows ▲ ▼ in place of its other controls. */
const isSorting = atom({ plugin: 'todo-pane', key: 'isSorting' } as const, false)
/** What Reorder moves: tasks, or groups, each folded to its heading while so. */
const sortMode = atom({ plugin: 'todo-pane', key: 'sortMode' } as const, 'tasks' as SortMode)
/**
 * What ↑↓ select while reordering and Shift+↑↓ move: `task:<row key>` or `group:<name>`; null for none.
 * A press on its ▲ ▼, or the focus landing on its buttons, selects it too.
 */
const sortPick = atom({ plugin: 'todo-pane', key: 'sortPick' } as const, null as string | null)
/** While on, done items fold into a "n done hidden" line per group. The file doesn't change. */
const hideDone = atom({ plugin: 'todo-pane', key: 'hideDone' } as const, false)
/** The Clear Done question while it is asked: the whole list, or one group. */
const clearing = atom({ plugin: 'todo-pane', key: 'clearing' } as const, null as ClearScope | null)
/** Descriptions shown whole, wrapped, by `noteKey`, the NOW card's apart from the list's. The file doesn't change. */
const expanded = atom({ plugin: 'todo-pane', key: 'expanded' } as const, [] as string[])
/** The search field's text. */
const search = atom({ plugin: 'todo-pane', key: 'search' } as const, '')
/** Whether ⌕ Search opened the field. A search or filter in place shows it too. */
const isSearchOpen = atom({ plugin: 'todo-pane', key: 'isSearchOpen' } as const, false)
/**
 * The row whose toolbar ⋯ opened, by its row key; null for none. One at a time; the file doesn't change.
 * A press, not a hover, keeps it: the desktop hides a hover reveal as soon as a popup takes the pointer.
 */
const toolbarRow = atom({ plugin: 'todo-pane', key: 'toolbarRow' } as const, null as string | null)
/** Whether ⋯ opened its menu in the header. */
const isMenuOpen = atom({ plugin: 'todo-pane', key: 'isMenuOpen' } as const, false)
/** How many items the last Clear Done removed, while Undo is offered; null for none. */
const cleared = atom({ plugin: 'todo-pane', key: 'cleared' } as const, null as number | null)
/** The file before and after the last Clear Done, for Undo. Kept for the session; a reload drops it. */
let lastClear: { path: string; before: string; after: string } | undefined
/** The Other lists panel while open: the lists, or one of them; null while closed. */
const othersPanel = atom({ plugin: 'todo-pane', key: 'othersPanel' } as const, null as OthersPanel | null)
/** The list the panel shows, as read; null for none. */
const otherList = atom({ plugin: 'todo-pane', key: 'otherList' } as const, null as OtherDoc | null)
/** What the last move or copy did, while its Undo is offered; null for none. */
const moved = atom({ plugin: 'todo-pane', key: 'moved' } as const, null as string | null)
/** Whether Help & shortcuts opened its section. */
const isHelpOpen = atom({ plugin: 'todo-pane', key: 'isHelpOpen' } as const, false)
/** The tags the list is filtered by, lower case; an item shows when it has all of them. */
const filter = atom({ plugin: 'todo-pane', key: 'filter' } as const, [] as string[])
/**
 * The groups folded away in the shown list. `$.store` keeps them per list file, so a group stays
 * folded across sessions; null until the list's are loaded. The file doesn't change.
 */
const collapsed = atom({ plugin: 'todo-pane', key: 'collapsed' } as const, null as Collapsed | null)
/** How many characters of notes Expand All opens at most: one drawing holds 100,000 in all. */
const EXPAND_CAP = 60_000
/** How many done items "Keep Last" keeps. */
const KEEP = 5
/**
 * How far a desktop button is pulled left, in cells, to undo the inset the desktop gives its
 * label, so a glyph lines up with the text above it. team-pane does the same.
 */
const DESKTOP_BUTTON_INSET = -0.5

const ITEM = /^- \[([ xX*/?-])\] ?(.*)$/
/** An item's id, last on its line: ` ^12`. Numeric only: `^abc`, an Obsidian block id, stays in the title. */
const ID = /\s+\^(\d+)\s*$/
/** The id counter: the next id to give, never one given before. One line above the first item. */
const COUNTER = /^\s*<!--\s*todo-pane next-id:\s*(\d+)\s*-->\s*$/
const counterLine = (next: number) => `<!-- todo-pane next-id: ${next} -->`

/**
 * Where a counter with none in the file goes, among the first `end` lines: under the `# ` title, else
 * under YAML front matter, else first.
 */
function counterSpot(lines: readonly string[], end: number): number {
  const top = lines.slice(0, end).map(line => line.replace(/\r$/, ''))
  const title = top.findIndex(line => /^#\s/.test(line))
  if (title >= 0) return title + 1
  if (top[0] === '---') {
    const close = top.indexOf('---', 1)
    if (close > 0) return close + 1
  }
  return 0
}
const GROUP = /^##\s+(.*?)\s*$/
/** A tag: `#` and a letter, after a space or at the start; `#123` (an issue) is not one. */
const TAG = /(^|\s)#([A-Za-z][\w-]*)/g
/** Code spans: a `#` inside one is not a tag. */
const CODE = /`[^`]*`/g
/**
 * The tag buttons' colour, blue: in this pane blue means a tag, and nothing else is drawn in it. In a
 * title or notes a tag is plain text, as written, since its button shows it already. A theme key, so it
 * reads on light and dark.
 */
const TAG_COLOR = 'ide'

/** A 4px bar as wide as its slot: a grey track that reads on light and dark, the done part green. */
function progressSvg(fraction: number): string {
  const fill = Math.round(Math.min(1, Math.max(0, fraction)) * 400)
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="4" viewBox="0 0 400 4" preserveAspectRatio="none">' +
    '<rect width="400" height="4" rx="2" fill="rgba(128,128,128,0.3)"/>' +
    (fill > 0 ? `<rect width="${fill}" height="4" rx="2" fill="#34C759"/>` : '') +
    '</svg>'
  )
}
/** The desktop's rule under a group's title: a 1px line as wide as the pane, grey on light and dark. */
const HAIRLINE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="1" viewBox="0 0 400 1" preserveAspectRatio="none">' +
  '<rect width="400" height="1" fill="rgba(128,128,128,0.35)"/></svg>'
/**
 * The desktop border of the ⋯ menu and a row's strip: `subtle`, a medium grey on light and dark alike, between
 * the default border (faint there) and `inactive` (too strong for a frame). The terminal keeps its dim one.
 */
const MENU_BORDER = 'subtle'
/** How far the desktop's note line is lowered beside ▷ and its tags, in lines: about four pixels. */
const NOTE_LINE_NUDGE = 0.24
/**
 * The desktop's hover tint for a list row: grey at low alpha, so it reads on light and dark alike, and ties
 * a row's trailing ▶ ⋯ to its title across a wide pane. Square: a round border for corners added space.
 */
/**
 * The selected row while reordering: a tint stronger than the hover's on the desktop; in the terminal the
 * theme's `subtle` grey, which follows a light or dark theme (a fixed dark grey drew as black in 16 colours).
 */
const PICKED_TINT = 'rgba(128,128,128,0.18)'
const PICKED_TERMINAL = 'subtle'
const HOVER_TINT = 'rgba(128,128,128,0.08)'
/** How many tags the search block offers to filter by. */
const MAX_TAG_CHIPS = 16

/**
 * Each state's glyph: text, one cell wide, so it lines up on every surface and reads on light and dark. The
 * terminal colours a glyph (GLYPH_COLOR); a desktop button draws its label uncoloured.
 */
const GLYPH: Record<TodoState, string> = { ' ': '○', '*': '▶', '/': '◐', '?': '?', x: '✓', '-': '⊖' }
/** The colour a glyph is drawn in where the surface colours a button's text: only where colour means something. */
const GLYPH_COLOR: Record<TodoState, 'claude' | 'warning' | 'success' | undefined> = { ' ': undefined, '*': 'claude', '/': undefined, '?': 'warning', x: 'success', '-': undefined }
/** Each state's name, as toasts and help say it. */
const STATE_NAME: Record<TodoState, string> = { ' ': 'To do', '*': 'Current', '/': 'Half-done', '?': 'Question', x: 'Done', '-': 'Skipped' }
/** The desktop picker's options, in the order a list runs: each state's glyph and name. */
const STATE_ORDER: TodoState[] = [' ', '*', '/', '?', 'x', '-']
/** A state as a picker value: `o` for to do, as its command is, the others their own character. */
const stateValue = (state: TodoState) => (state === ' ' ? 'o' : state)
/**
 * The row toolbar's state buttons, in the order work runs: each its glyph, the word its command uses, and
 * that word as its key's end.
 */
const TOOLBAR_STATES: { state: TodoState; word: string; label: string }[] = [
  { state: '*', word: 'start', label: 'Start' },
  { state: '/', word: 'half', label: 'Half' },
  { state: '?', word: 'ask', label: 'Ask' },
  { state: 'x', word: 'done', label: 'Done' },
  { state: '-', word: 'skip', label: 'Skip' },
  { state: ' ', word: 'reset', label: 'Reset' },
]
/** Done or skipped: nothing left to do. Hide and Clear treat both alike. */
const isClosed = (state: TodoState) => state === 'x' || state === '-'

/** `folder` is the session's start folder. */
type Place = { path: string; folder: string }
/**
 * `groups` in file order; each item names its own (undefined: above the first heading).
 * `intros` keeps lines between a heading and its first item.
 */
type Doc = {
  preamble: string[]
  groups: string[]
  intros: Record<string, string[]>
  items: TodoItem[]
  /** Each parsed item's line in the file, for a change that rewrites only that line. */
  lineOf?: Map<TodoItem, number>
  /** The next id, as the counter comment above the first item gives it; undefined with none. */
  next?: number
  /** The counter comment's line in the file. */
  counterAt?: number
}

// -----------------------------------------------------------------------------
// Markdown
// -----------------------------------------------------------------------------

function parse(text: string): Doc {
  const preamble: string[] = []
  const groups: string[] = []
  const intros: Record<string, string[]> = {}
  const items: TodoItem[] = []
  const lineOf = new Map<TodoItem, number>()
  let group: string | undefined
  let started = false
  // Only the end is trimmed, so a line's number is its number in the file.
  let next: number | undefined
  let counterAt: number | undefined
  for (const [n, line] of text.replace(/\s+$/, '').split(/\r?\n/).entries()) {
    // The counter, read anywhere above the first item, and kept apart from the lines around it.
    const counter = items.length === 0 ? COUNTER.exec(line) : null
    if (counter) {
      next = Number(counter[1])
      counterAt = n
      continue
    }
    const heading = GROUP.exec(line)
    if (heading) {
      group = heading[1]
      if (!groups.includes(group)) groups.push(group)
      intros[group] ??= []
      started = true
      continue
    }
    const found = ITEM.exec(line)
    if (found) {
      started = true
      const state = (found[1] === 'X' ? 'x' : found[1]) as TodoState
      const id = ID.exec(found[2]!)
      const item: TodoItem = { state, text: id ? found[2]!.slice(0, id.index) : found[2]!, notes: [], group }
      if (id) item.id = Number(id[1])
      items.push(item)
      lineOf.set(item, n)
    } else if (items.length > 0 && items[items.length - 1].group === group) {
      items[items.length - 1].notes.push(line)
    } else if (started && group !== undefined) {
      intros[group].push(line)
    } else {
      preamble.push(line)
    }
  }
  // Blank lines between items belong to no item.
  for (const item of items) {
    while (item.notes.length > 0 && item.notes[item.notes.length - 1].trim() === '') item.notes.pop()
  }
  for (const name of groups) trimBlanks(intros[name])
  return { preamble, groups, intros, items, lineOf, next, counterAt }
}

function trimBlanks(lines: string[]) {
  while (lines.length > 0 && lines[0].trim() === '') lines.shift()
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
}

/** Keeps the items in group order (ungrouped first), each group's own order as it is. */
function sortByGroup(doc: Doc) {
  const rank = (item: TodoItem) => (item.group === undefined ? -1 : doc.groups.indexOf(item.group))
  doc.items = doc.items.map((item, i) => [item, i] as const)
    .sort(([a, i], [b, j]) => rank(a) - rank(b) || i - j)
    .map(([item]) => item)
}

/**
 * The name Ungrouped goes by where a group's is expected (a fold, a Clear Done): no heading can hold it.
 * Ungrouped is the items above the first `## heading`; new items land at its end.
 */
const LOOSE = '\u0000ungrouped'
/** A group's name as shown: Ungrouped for the items under no heading. */
const groupName = (group: string) => (group === LOOSE ? 'Ungrouped' : group)

/**
 * The group an `@word` names: the one it names exactly, in any case, else the first whose name starts with
 * it, else the first that contains it. Exact first, so a group called `UI` is reached past `UI polish`.
 */
function findGroup(doc: { groups: string[] }, word: string): string | undefined {
  const w = word.toLowerCase()
  return (
    doc.groups.find(g => g.toLowerCase() === w) ??
    doc.groups.find(g => g.toLowerCase().startsWith(w)) ??
    doc.groups.find(g => g.toLowerCase().includes(w))
  )
}

/**
 * A word that names `group` through `findGroup`, for a command the pane writes: the name itself when it is one
 * word, else the first of its words that reaches it. Undefined when none does (another group shares them all).
 */
function wordFor(groups: string[], group: string): string | undefined {
  const words = group.split(/\s+/).filter(word => word !== '' && word !== '-')
  return words.find(word => findGroup({ groups }, word) === group)
}

function format(doc: Doc): string {
  const lines = [...doc.preamble]
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  if (lines.length > 0) lines.push('')
  // The counter goes back where it was, or right under the title; a list with no items has none yet.
  if (doc.next !== undefined && (doc.items.length > 0 || doc.counterAt !== undefined)) {
    lines.splice(counterSpot(lines, lines.length), 0, counterLine(doc.next))
  }
  const write = (item: TodoItem) => {
    lines.push(`- [${item.state}] ${item.text}${item.id !== undefined ? ` ^${item.id}` : ''}`)
    lines.push(...item.notes)
  }
  doc.items.filter(item => item.group === undefined).forEach(write)
  for (const group of doc.groups) {
    if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('')
    lines.push(`## ${group}`)
    const intro = doc.intros[group] ?? []
    if (intro.length > 0) lines.push('', ...intro, '')
    doc.items.filter(item => item.group === group).forEach(write)
  }
  return lines.join('\n') + '\n'
}

function header(place: Place): string[] {
  return [
    `# TODO · ${baseName(place.folder)}`,
    '',
    `Folder: ${place.folder}`,
    'States: `[ ]` to do · `[*]` current · `[/]` half-done · `[?]` question · `[x]` done · `[-]` skipped. Order is priority.',
    '`## Name` headings group items; new ones go above the first, ungrouped; `#tag` in an item tags it; ` ^12` at the end of an item is its id.',
  ]
}

// -----------------------------------------------------------------------------
// Tags and search
// -----------------------------------------------------------------------------

/** The tags in a piece of text, lower case, each once, in order. */
function tagsIn(text: string): string[] {
  const found: string[] = []
  for (const match of text.replace(CODE, ' ').matchAll(TAG)) {
    const tag = match[2].toLowerCase()
    if (!found.includes(tag)) found.push(tag)
  }
  return found
}

/** An item's tags, from its title and its notes. */
const tagsOf = (item: TodoItem) => tagsIn([item.text, ...item.notes].join('\n'))

/** Whether an item shows under the search text and the tag filter. */
function matches(item: TodoItem, query: string, tags: readonly string[]): boolean {
  const q = query.trim().toLowerCase()
  // An id, as 12 or ^12, finds that item too.
  const isId = item.id !== undefined && idIn(q) === item.id
  if (q && !isId && ![item.text, ...item.notes].join('\n').toLowerCase().includes(q)) return false
  const own = tagsOf(item)
  return tags.every(tag => own.includes(tag))
}

// -----------------------------------------------------------------------------
// Where the list is
// -----------------------------------------------------------------------------

let home: string | undefined
let start: string | undefined
/** The listsFolder setting, `~` expanded once `home` is known. */
let listsFolder = DEFAULT_FOLDER

const baseName = (path: string) => path.replace(/\/+$/, '').split('/').pop() || path
/** As Claude Code names a folder's projects: each character but a letter or digit as `-`. */
const slug = (path: string) => path.replace(/\/+$/, '').replace(/[^A-Za-z0-9]/g, '-')
const expand = (path: string) => (path === '~' || path.startsWith('~/') ? `${home}${path.slice(1)}` : path)

/** Home, and the folder the session started in, which a later `cd` doesn't change. */
async function startFolder($: EngineInterface): Promise<string> {
  if (!home) home = (await $.process.run(['printenv', 'HOME'])).stdout.trim()
  if (!start) {
    const env = await $.process.hookEnv().catch(() => ({}) as Record<string, string>)
    start = (env.CLAUDE_PROJECT_DIR || (await $.session.cwd())).replace(/\/+$/, '') || '/'
  }
  return start
}

/** The lists folder, `~` expanded. */
const listsDir = () => expand(listsFolder).replace(/\/+$/, '')

async function locate($: EngineInterface): Promise<Place> {
  const folder = await startFolder($)
  return { path: `${listsDir()}/${slug(folder)}.md`, folder }
}

/** Makes the lists folder, so it can be watched before the first list is written. */
async function makeListsDir($: EngineInterface): Promise<void> {
  await startFolder($)
  await $.process.run(['mkdir', '-p', listsDir()])
}

/**
 * 0.7's lists for this folder: `<repo>/<branch>.md` under ~/Documents/ClaudeToDos, the repo
 * being the folder's name, or for a worktree in `<repo>/.claude/worktrees/<name>` the repo's.
 */
async function oldLists($: EngineInterface, folder: string): Promise<string[]> {
  const worktree = /\/([^/]+)\/\.claude\/worktrees\/[^/]+$/.exec(folder)
  const dir = `${home}/${OLD_FOLDER}/${worktree ? worktree[1] : baseName(folder)}`
  if (!(await $.fs.exists(dir))) return []
  const entries = await $.fs.list(dir)
  return entries.filter(entry => entry.kind === 'file' && entry.name.endsWith('.md')).map(entry => `${dir}/${entry.name}`).sort()
}

// -----------------------------------------------------------------------------
// Other lists: every list in the lists folder but this one, to look at and take tasks from
// -----------------------------------------------------------------------------

/** The folder a list says it is for: its `Folder:` line, or 0.8's `Worktree:` one. */
const LISTED = /^(?:Folder|Worktree):\s*(.+?)\s*$/m
/** A file or folder name as a list's name spells it: each character but a letter or digit as `-`. */
const slugPart = (name: string) => name.replace(/[^A-Za-z0-9]/g, '-')
/** The store key for the notice ✕ hid: it holds what was waiting then, so new open tasks bring it back. */
const NOTICE_KEY = 'notice-hidden'
/** How long a look at the other lists stands, so a burst of changes reads them once. */
const OTHERS_LOOK_MS = 1000

/** Folders found for list names, and each list's counts by file, kept while the module lives. */
const foundFolders = new Map<string, string | undefined>()
const listCounts = new Map<string, { mtimeMs: number; title: string; listed?: string; open: number; total: number }>()
let othersLookedAt = 0

/** A list's title: its first `# heading`, `TODO · ` taken off; else its file's name. */
function titleOf(text: string, path: string): string {
  const heading = /^#\s+(.*?)\s*$/m.exec(text)
  const named = heading ? heading[1]!.replace(/^to\s*do\s*[·:-]\s*/i, '').trim() : ''
  return named || baseName(path).replace(/\.md$/, '')
}

/**
 * The folder a list was made for. A list's name is its folder with each character but a letter or digit as `-`,
 * which can't be read back, so: the folder its own line names, when that gives its name; else the folder on disk
 * whose path gives it, found a level at a time. Undefined when none does: the folder is gone.
 */
async function folderFor($: EngineInterface, path: string, listed: string | undefined): Promise<string | undefined> {
  const name = baseName(path).replace(/\.md$/, '')
  if (listed && slug(listed) === name) return listed
  if (foundFolders.has(name)) return foundFolders.get(name)
  const walk = async (dir: string, rest: string, depth: number): Promise<string | undefined> => {
    if (rest === '') return dir
    if (depth > 16 || !rest.startsWith('-')) return undefined
    let entries: { name: string; kind: string }[]
    try {
      entries = await $.fs.list(dir)
    } catch {
      return undefined
    }
    const fits = entries
      .filter(entry => entry.kind !== 'file')
      .map(entry => ({ entry, part: `-${slugPart(entry.name)}` }))
      .filter(({ part }) => rest === part || rest.startsWith(`${part}-`))
      .sort((a, b) => b.part.length - a.part.length)
    for (const { entry, part } of fits) {
      const found = await walk(`${dir === '/' ? '' : dir}/${entry.name}`, rest.slice(part.length), depth + 1)
      if (found) return found
    }
    return undefined
  }
  const found = await walk('/', name, 0)
  foundFolders.set(name, found)
  return found
}

/** Every list in the lists folder but this one: lists whose folder is gone first (those with open tasks first), then the newest. */
async function otherLists($: EngineInterface): Promise<OtherSummary[]> {
  const here = (await locate($)).path
  const dir = listsDir()
  if (!(await $.fs.exists(dir))) return []
  const lists: OtherSummary[] = []
  for (const entry of await $.fs.list(dir)) {
    const path = `${dir}/${entry.name}`
    if (entry.kind !== 'file' || !entry.name.endsWith('.md') || path === here) continue
    try {
      const { mtimeMs } = await $.fs.stat(path)
      let known = listCounts.get(path)
      if (known?.mtimeMs !== mtimeMs) {
        const text = await $.fs.read(path)
        const doc = parse(text)
        known = {
          mtimeMs,
          title: titleOf(text, path),
          listed: LISTED.exec(text)?.[1],
          open: doc.items.filter(item => !isClosed(item.state)).length,
          total: doc.items.length,
        }
        listCounts.set(path, known)
      }
      const folder = await folderFor($, path, known.listed)
      const isGone = folder === undefined || !(await $.fs.exists(folder))
      lists.push({ path, title: known.title, folder: folder ?? known.listed, isGone, open: known.open, total: known.total, mtimeMs })
    } catch {
      // An unreadable list is left out until it can be read.
    }
  }
  const rank = (list: OtherSummary) => (list.isGone ? (list.open > 0 ? 0 : 1) : 2)
  return lists.sort((a, b) => rank(a) - rank(b) || b.mtimeMs - a.mtimeMs)
}

/** What the notice is about: each list from a removed folder with open tasks, and how many. Empty for none. */
const waitingKey = (lists: readonly OtherSummary[]) =>
  lists.filter(list => list.isGone && list.open > 0).map(list => `${list.path}:${list.open}`).join('\n')

/** Reads the other lists again, and the one the panel shows when its file changed; `force` past the pause between looks. */
async function refreshOthers($: EngineInterface, force = false): Promise<void> {
  const now = Date.now()
  if (!force && now - othersLookedAt < OTHERS_LOOK_MS) return
  othersLookedAt = now
  try {
    const lists = await otherLists($)
    const waiting = waitingKey(lists)
    let isHidden = false
    if (waiting) {
      try {
        isHidden = (await $.store.get(NOTICE_KEY)) === waiting
      } catch {
        // Shown: the notice is what to see when in doubt.
      }
    }
    const was = await read($, view)
    if (JSON.stringify(was.others ?? []) !== JSON.stringify(lists) || (was.noticeHidden ?? false) !== isHidden) {
      await update($, view, old => ({ ...old, others: lists, noticeHidden: isHidden }))
    }
    const shown = await read($, otherList)
    if (shown) {
      const stat = (await $.fs.exists(shown.path)) ? await $.fs.stat(shown.path) : undefined
      if (stat?.mtimeMs !== shown.mtimeMs) await loadOther($, shown.path)
    }
  } catch {
    // Tried again at the next look.
  }
}

/** Reads a list into the panel. Says why when it can't. */
async function loadOther($: EngineInterface, path: string): Promise<string> {
  try {
    if (!(await $.fs.exists(path))) {
      await update($, otherList, () => null)
      return 'That list is gone.'
    }
    const text = await $.fs.read(path)
    const { mtimeMs } = await $.fs.stat(path)
    const doc = parse(text)
    const listed = LISTED.exec(text)?.[1]
    const folder = await folderFor($, path, listed)
    const isGone = folder === undefined || !(await $.fs.exists(folder))
    const open = doc.items.filter(item => !isClosed(item.state)).length
    await update($, otherList, () => ({
      path,
      title: titleOf(text, path),
      folder: folder ?? listed,
      isGone,
      open,
      total: doc.items.length,
      mtimeMs,
      groups: doc.groups,
      items: doc.items,
    }))
    return ''
  } catch (error) {
    return `Couldn’t read that list: ${error}`
  }
}

/** What a take names in the other list: tasks as drawn (`seen`), ids typed, one whole group (LOOSE for Ungrouped), or every open task. */
type Taking = { seen?: Seen[]; ids?: number[]; group?: string; isOpen?: true }

/** The items a take names, in file order; a string says why not. */
function chosen(from: Doc, what: Taking): TodoItem[] | string {
  if (what.isOpen) return from.items.filter(item => !isClosed(item.state))
  if (what.group !== undefined) return from.items.filter(item => (item.group ?? LOOSE) === what.group)
  const at = new Set<number>()
  for (const id of what.ids ?? []) {
    const found = from.items.findIndex(item => item.id === id)
    if (found < 0) return `No todo ${id} in that list.`
    at.add(found)
  }
  for (const seen of what.seen ?? []) {
    const found = pick(from, -1, seen)
    if (typeof found === 'string') return found
    at.add(found)
  }
  return [...at].sort((a, b) => a - b).map(n => from.items[n]!)
}

/**
 * Copies of `items` added to this list. Each goes to the end of the group with its name here, the name matched in
 * any case and without spaces at its ends, this list's spelling kept; with no such group, one is made at the end,
 * with its intro. No near match: nobody picked a group, so a close name would be a guess. Ungrouped stays Ungrouped.
 * A current task arrives half-done, as a list has one current. Ids are given after.
 */
function land(doc: Doc, items: readonly TodoItem[], from: Doc): { arrived: TodoItem[]; into: { name: string; isNew: boolean }[] } {
  const arrived: TodoItem[] = []
  const into: { name: string; isNew: boolean }[] = []
  for (const item of items) {
    let group = item.group
    let isNew = false
    if (group !== undefined) {
      const wanted = group.trim().toLowerCase()
      const same = doc.groups.find(name => name.trim().toLowerCase() === wanted)
      if (same !== undefined) group = same
      else {
        doc.groups.push(group)
        doc.intros[group] = [...(from.intros[group] ?? [])]
        isNew = true
      }
    }
    const copy: TodoItem = { state: item.state === '*' ? '/' : item.state, text: item.text, notes: [...item.notes], group }
    doc.items.push(copy)
    arrived.push(copy)
    const name = group ?? LOOSE
    if (!into.some(was => was.name === name)) into.push({ name, isNew })
  }
  return { arrived, into }
}

/** Takes `items` out of their list; a group they leave empty goes with them, as Clear done does. */
function takeOut(from: Doc, items: readonly TodoItem[]) {
  const left = new Set(items.flatMap(item => (item.group === undefined ? [] : [item.group])))
  from.items = from.items.filter(item => !items.includes(item))
  for (const group of left) {
    if (from.items.some(item => item.group === group)) continue
    from.groups = from.groups.filter(name => name !== group)
    delete from.intros[group]
  }
}

/** The ids that arrived, as a bar or a reply says them: todo 12, todo 12–14, or todo 12, 15. */
function idsSaid(items: readonly TodoItem[]): string {
  const ids = items.flatMap(item => (item.id === undefined ? [] : [item.id])).sort((a, b) => a - b)
  if (ids.length === 0) return `${items.length} ${items.length === 1 ? 'task' : 'tasks'}`
  if (ids.length === 1) return `todo ${ids[0]}`
  const isRun = ids.every((id, n) => n === 0 || id === ids[n - 1]! + 1)
  return isRun ? `todo ${ids[0]}–${ids[ids.length - 1]}` : `todo ${ids.join(', ')}`
}

/** Where they went: into a group, a new one, Ungrouped, or how many. */
function intoSaid(into: readonly { name: string; isNew: boolean }[]): string {
  if (into.length === 1) {
    const [only] = into
    return only!.name === LOOSE ? 'into Ungrouped' : only!.isNew ? `into a new group, ${only!.name}` : `into ${only!.name}`
  }
  const made = into.filter(group => group.isNew).length
  return `into ${into.length} groups${made > 0 ? `, ${made} new` : ''}`
}

/** Both files before and after the last move or copy, for Undo. Kept for the session; a reload drops it. */
let lastMove: { files: { path: string; before?: string; after: string }[] } | undefined

/**
 * Moves (or copies) what `what` names from the list at `path` into this one: copies land here with new ids, then a
 * move takes them out there. Undo is offered for both files. Returns what was done, or why not.
 */
async function take($: EngineInterface, path: string, what: Taking, isCopy: boolean): Promise<string> {
  try {
    const place = await locate($)
    if (path === place.path) return 'That is this list.'
    if (!(await $.fs.exists(path))) return 'That list is gone.'
    const before = await $.fs.read(path)
    const from = parse(before)
    const items = chosen(from, what)
    if (typeof items === 'string') return items
    if (items.length === 0) return 'Nothing to take: no such tasks there.'
    const hereBefore = (await $.fs.exists(place.path)) ? await $.fs.read(place.path) : undefined
    let landed: ReturnType<typeof land> | undefined
    const said = await change($, doc => {
      landed = land(doc, items, from)
    })
    if (said || !landed) return said || 'Nothing was taken.'
    const files: { path: string; before?: string; after: string }[] = [{ path: place.path, before: hereBefore, after: await $.fs.read(place.path) }]
    if (!isCopy) {
      takeOut(from, items)
      const after = format(from)
      await $.fs.write(path, after)
      files.push({ path, before, after })
    }
    const text = `${isCopy ? 'Copied' : 'Moved'} ${idsSaid(landed.arrived)} ${intoSaid(landed.into)}`
    lastMove = { files }
    await update($, moved, () => text)
    await refreshOthers($, true)
    return text
  } catch (error) {
    return `Couldn’t take them: ${error}`
  }
}

/** Puts both lists back as they were before the last move or copy: only while neither changed since, so nothing is lost. */
async function undoMove($: EngineInterface): Promise<string> {
  const kept = lastMove
  lastMove = undefined
  await update($, moved, () => null)
  if (!kept) return 'Nothing to undo.'
  for (const file of kept.files) {
    const now = (await $.fs.exists(file.path)) ? await $.fs.read(file.path) : undefined
    if (now !== file.after) return 'A list changed after the move, so Undo would lose that change. Nothing was put back.'
  }
  for (const file of kept.files) {
    if (file.before === undefined) await $.fs.remove(file.path)
    else await $.fs.write(file.path, file.before)
  }
  await refresh($, true)
  return ''
}

/** Moves a list's file to the Trash (~/.Trash), never this folder's. Returns what was done, or why not. */
async function trashList($: EngineInterface, path: string): Promise<string> {
  const place = await locate($)
  if (path === place.path) return 'That is this list.'
  if (!(await $.fs.exists(path))) return 'That list is gone already.'
  const trash = `${home}/.Trash`
  if (!(await $.fs.exists(trash))) return `No Trash at ${trash}; nothing was deleted.`
  const title = titleOf(await $.fs.read(path), path)
  let to = `${trash}/${baseName(path)}`
  if (await $.fs.exists(to)) to = `${trash}/${baseName(path).replace(/\.md$/, '')} ${Date.now()}.md`
  const done = await $.process.run(['mv', '-n', path, to])
  if (done.exitCode !== 0) return `Couldn’t move it to the Trash: ${done.stderr.trim()}`
  listCounts.delete(path)
  if ((await read($, otherList))?.path === path) await update($, otherList, () => null)
  await refreshOthers($, true)
  return `Moved ${title} to the Trash.`
}

/** A list's folder as the panel says it: a worktree by its repo, else the path with ~ for home. */
function placeSaid(folder: string | undefined): string {
  if (!folder) return 'folder not found'
  const worktree = /\/([^/]+)\/\.claude\/worktrees\/[^/]+$/.exec(folder)
  if (worktree) return `${worktree[1]} worktree`
  return home && (folder === home || folder.startsWith(`${home}/`)) ? `~${folder.slice(home.length)}` : folder
}

/** When a list last changed, roughly: today, yesterday, 3 days ago, 2 weeks ago, 4 months ago. */
function agoSaid(mtimeMs: number, now = Date.now()): string {
  const days = Math.floor((now - mtimeMs) / 86_400_000)
  if (days < 1) return 'today'
  if (days < 2) return 'yesterday'
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  return `${Math.floor(days / 30)} months ago`
}

/** The other list a word names: its number in /todo lists, else its title or file name, exactly, then by start, then within. */
function listNamed(lists: readonly OtherSummary[], word: string): OtherSummary | string {
  const n = /^\d+$/.test(word) ? Number(word) : undefined
  if (n !== undefined && n >= 1 && n <= lists.length) return lists[n - 1]!
  const w = word.toLowerCase()
  const names = (list: OtherSummary) => [list.title.toLowerCase(), baseName(list.path).replace(/\.md$/, '').toLowerCase()]
  const found =
    lists.find(list => names(list).some(name => name === w)) ??
    lists.find(list => names(list).some(name => name.startsWith(w))) ??
    lists.find(list => names(list).some(name => name.includes(w)))
  return found ?? `No other list “${word}”. See them with /todo lists.`
}

// -----------------------------------------------------------------------------
// Reading and changing it
// -----------------------------------------------------------------------------

/** Bumped after each add from the pane's field, so it is drawn empty again. */
let added = 0
/** Bumped when ✕ clears the search field, so it is drawn empty again. */
let searchCleared = 0
/**
 * The text the search field is drawn with: the query as it was when the field was keyed or shown, held while
 * the person types. A field is set to its `value` whenever a draw changes it, so the query itself (which each
 * key writes) would put the text back and move the cursor after every key.
 */
let searchSeed: { key: number; text: string } | undefined
/** Opened or closed, the pane's search field is drawn anew: seeded from the search, not from the last field. */
async function forgetSearchSeed($: any, e: any, next: (e: any) => Promise<any>) {
  searchSeed = undefined
  return next(e)
}

let lastPath = ''
let lastMtime = -1
/** Whether the pane had the keyboard when last drawn. */
let wasFocused = false

/** How often the file is looked at while nothing watches it. */
const UNWATCHED_LOOK_MS = 2000
/** Set once this module named the list to the engine's watch, at the session's start. */
let isWatched = false
/** The look on a timer while unwatched; undefined once watched, or before the session starts. */
let unwatchedLook: { cancel: () => void } | undefined

/**
 * Starts looking at the file on a timer, unless the engine watches it. One `stat` a look, and a
 * read only when its modified time changed; no look while the pane is closed.
 */
function lookWhileUnwatched($: EngineInterface) {
  if (isWatched || unwatchedLook) return
  unwatchedLook = $.clock.every(UNWATCHED_LOOK_MS, () => {
    void (async () => {
      if (isWatched) return stopUnwatchedLook()
      try {
        if (!(await $.ui.panes()).some(pane => pane.id === PANE)) return
        await refresh($)
      } catch {
        // A failed look is tried again at the next tick.
      }
    })()
  })
}

function stopUnwatchedLook() {
  unwatchedLook?.cancel()
  unwatchedLook = undefined
}

/** Reads the list when its file changed, or always with `force`; then the other lists. */
async function refresh($: EngineInterface, force = false): Promise<void> {
  await refreshList($, force)
  await refreshOthers($, force)
}

async function refreshList($: EngineInterface, force: boolean): Promise<void> {
  try {
    const place = await locate($)
    const exists = await $.fs.exists(place.path)
    const mtime = exists ? (await $.fs.stat(place.path)).mtimeMs : 0
    // A /clear starts the session's state over while the file stays as it was, so an
    // unchanged file still reloads when the view no longer shows it.
    const isShown = (await read($, view)).path === place.path
    if (!force && isShown && place.path === lastPath && mtime === lastMtime) return
    const doc = exists ? parse(await $.fs.read(place.path)) : undefined
    const old = !exists ? await oldLists($, place.folder) : []
    await update($, view, was => ({
      others: was.others,
      noticeHidden: was.noticeHidden,
      path: place.path,
      folder: baseName(place.folder),
      groups: doc?.groups ?? [],
      items: doc?.items ?? [],
      oldLists: old.length > 0 ? old : undefined,
    }))
    // A /clear or a reload may have emptied the session's copy: load the list's folds again.
    if ((await read($, collapsed))?.path !== place.path) await loadCollapsed($, place.path)
    // Only once it is shown: a failed read is tried again next time.
    lastPath = place.path
    lastMtime = mtime
  } catch (error) {
    await update($, view, old => ({ ...old, error: String(error) }))
  }
}

/** The store key for a list's folded groups: one key per list file. */
const collapsedKey = (path: string) => `collapsed ${path}`

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []

/** Loads a list's folded groups from the store; none when it can't be read. */
async function loadCollapsed($: EngineInterface, path: string) {
  let groups: string[] = []
  try {
    groups = strings(await $.store.get(collapsedKey(path)))
  } catch {
    // Unfolded is a safe default.
  }
  await update($, collapsed, () => ({ path, groups }))
}

/**
 * Folds a group away or opens it: the pane at once, then the store, so it lasts. The store is
 * written against what it holds now, so two sessions folding different groups both land; names
 * of groups the list no longer has are dropped.
 */
async function setCollapsed($: EngineInterface, path: string, group: string, isFolded: boolean) {
  await update($, collapsed, was => {
    const groups = (was?.path === path ? was.groups : []).filter(g => g !== group)
    return { path, groups: isFolded ? [...groups, group] : groups }
  })
  const live = (await read($, view)).groups
  const key = collapsedKey(path)
  try {
    for (let tries = 0; tries < 3; tries++) {
      const held = await $.store.get(key, { isVersioned: true })
      const kept = strings(held.value).filter(g => g !== group && (live.includes(g) || g === LOOSE))
      const groups = isFolded ? [...kept, group] : kept
      const done =
        groups.length > 0
          ? (await $.store.set(key, groups, { ifVersion: held.version })).isSet
          : held.version === 0 || (await $.store.delete(key, { ifVersion: held.version })).isDeleted
      if (done) return
    }
  } catch {
    // The pane shows it folded this session; the store is tried again at the next press.
  }
}

/** The store key for the next id a list's counter has reached: a copy, so a lost comment never brings old ids back. */
const nextKey = (path: string) => `next-id ${path}`

/** The next id the store holds for a list; 0 when it holds none or can't be read. */
async function storedNext($: EngineInterface, path: string): Promise<number> {
  try {
    const value = await $.store.get(nextKey(path))
    return typeof value === 'number' && Number.isInteger(value) ? value : 0
  } catch {
    return 0
  }
}

/** Raises the store's copy of the counter to `next`; a higher one, from another session, stays. */
async function storeNext($: EngineInterface, path: string, next: number) {
  try {
    for (let tries = 0; tries < 3; tries++) {
      const held = await $.store.get(nextKey(path), { isVersioned: true })
      if (typeof held.value === 'number' && held.value >= next) return
      if ((await $.store.set(nextKey(path), next, { ifVersion: held.version })).isSet) return
    }
  } catch {
    // The file's counter still holds it; the store is tried again at the next write.
  }
}

/** What giving ids did: the items given one, and what to tell the person. */
type Given = { items: TodoItem[]; said: string[] }

/**
 * Gives an id to each item without one, in file order, from the counter: the highest of the file's
 * counter, the store's copy and the highest id + 1, so an id is never given twice. Of two items with one
 * id, the id stays with the one the pane last showed under it (`seen`), else the first; the other gets a
 * new one. A list with no items is left as it is.
 */
function giveIds(doc: Doc, stored: number, seen: readonly TodoItem[]): Given {
  const given: Given = { items: [], said: [] }
  if (doc.items.length === 0) return given
  const top = Math.max(0, ...doc.items.map(item => item.id ?? 0))
  if (top > 0 && (doc.next === undefined || doc.next < stored)) {
    given.said.push(`The id counter was missing or behind; it is ${Math.max(stored, top + 1)} again.`)
  }
  let next = Math.max(doc.next ?? 0, stored, top + 1, 1)
  const copies: { id: number; item: TodoItem }[] = []
  for (const id of new Set(doc.items.flatMap(item => (item.id === undefined ? [] : [item.id])))) {
    const same = doc.items.filter(item => item.id === id)
    if (same.length < 2) continue
    const shown = seen.find(item => item.id === id)
    const keeper = same.find(item => item.text === shown?.text) ?? same[0]!
    for (const item of same) {
      if (item === keeper) continue
      item.id = undefined
      copies.push({ id, item })
    }
  }
  for (const item of doc.items) {
    if (item.id !== undefined) continue
    item.id = next++
    given.items.push(item)
  }
  for (const { id, item } of copies) given.said.push(`Two items had id ${id}; the copy is now ${item.id}.`)
  doc.next = next
  return given
}

/** Whether a list needs ids given: an item without one, two with one, or a counter missing or behind. */
function needsIds(doc: Doc, stored: number): boolean {
  if (doc.items.length === 0) return false
  const ids = doc.items.map(item => item.id)
  if (ids.includes(undefined) || new Set(ids).size < ids.length) return true
  const top = Math.max(...(ids as number[]))
  return doc.next === undefined || doc.next <= top || doc.next < stored
}

/** Tells what giving ids said, as toasts. */
async function tell($: EngineInterface, given: Given) {
  for (const line of given.said) await $.ui.toast(line)
}

/** Reads the file as it is now, changes it, writes it back and redraws. */
async function change($: EngineInterface, edit: (doc: Doc) => string | void): Promise<string> {
  try {
    const place = await locate($)
    const exists = await $.fs.exists(place.path)
    const doc: Doc = exists
      ? parse(await $.fs.read(place.path))
      : { preamble: header(place), groups: [], intros: {}, items: [] }
    const stored = await storedNext($, place.path)
    const seen = (await read($, view)).items
    // Ids first, so the edit can name items by them; then again, for the items it added.
    const given = giveIds(doc, stored, seen)
    const problem = edit(doc)
    if (problem) {
      // The file may have changed under the view: show it as it is.
      await refresh($)
      return problem
    }
    giveIds(doc, stored, seen)
    sortByGroup(doc)
    await $.fs.write(place.path, format(doc))
    if (doc.next !== undefined) await storeNext($, place.path, doc.next)
    await refresh($, true)
    await tell($, given)
    return ''
  } catch (error) {
    return `Couldn’t change the list: ${error}`
  }
}

/** An item as the pane last drew it: what an action pressed or a number typed meant. */
type Seen = { id?: number; text: string; group?: string }

/**
 * Where the item drawn at `i` as `seen` is in the file now. The file may have changed since the draw
 * (Claude, an editor, another session). An item drawn with an id is the one with that id (of two, the
 * one with its text). One drawn before it had an id: still at `i`, else the one item with its text in
 * its group, else the one with its text anywhere. A string says why not. Without `seen`, `i` as it is.
 */
function pick(doc: Doc, i: number, seen: Seen | undefined): number | string {
  if (!seen) return i >= 0 && i < doc.items.length ? i : `No item ${i + 1}.`
  if (seen.id !== undefined) {
    const found = doc.items.flatMap((item, n) => (item.id === seen.id ? [n] : []))
    const same = found.filter(n => doc.items[n]!.text === seen.text)
    if (found.length === 1) return found[0]!
    if (same.length === 1) return same[0]!
    return `The list changed: todo ${seen.id} is gone or there more than once now. Nothing was changed.`
  }
  const isIt = (item: TodoItem | undefined, inGroup: boolean) =>
    item !== undefined && item.text === seen.text && (!inGroup || item.group === seen.group)
  if (isIt(doc.items[i], true)) return i
  for (const inGroup of [true, false]) {
    const found = doc.items.flatMap((item, n) => (isIt(item, inGroup) ? [n] : []))
    if (found.length === 1) return found[0]!
    if (found.length > 1) break
  }
  return `The list changed: “${seen.text}” is gone or there more than once now. Nothing was changed.`
}

/** Writes `id` last on an item's line, in place of any it had; the line's `\r` stays at its end. */
function withId(line: string, id: number): string {
  const cr = line.endsWith('\r') ? '\r' : ''
  const body = line.slice(0, line.length - cr.length).replace(ID, '').replace(/\s+$/, '')
  return `${body} ^${id}${cr}`
}

/**
 * As `change`, for an edit made to the file's lines themselves: `edit` gets the parsed list and the
 * lines (each `\r` kept at its line's end) and changes only the lines it means to; every other byte
 * stays as written. Ids are given first, each on its own item's line, and the counter set last.
 */
async function changeLines($: EngineInterface, edit: (doc: Doc, lines: string[]) => string | void): Promise<string> {
  try {
    const place = await locate($)
    const text = (await $.fs.exists(place.path)) ? await $.fs.read(place.path) : ''
    const doc = parse(text)
    const lines = text.split('\n')
    const stored = await storedNext($, place.path)
    const given = giveIds(doc, stored, (await read($, view)).items)
    for (const item of given.items) {
      const n = doc.lineOf?.get(item)
      if (n === undefined || !ITEM.test(lines[n]!.replace(/\r$/, ''))) throw new Error(`line of “${item.text}” not found`)
      lines[n] = withId(lines[n]!, item.id!)
    }
    const problem = edit(doc, lines)
    if (problem) {
      await refresh($)
      return problem
    }
    if (doc.next !== undefined) {
      // Above the first item, so no edit of an item's lines has moved it.
      const cr = text.includes('\r\n') ? '\r' : ''
      if (doc.counterAt !== undefined) lines[doc.counterAt] = counterLine(doc.next) + cr
      else {
        const first = lines.findIndex(line => ITEM.test(line.replace(/\r$/, '')))
        lines.splice(counterSpot(lines, first < 0 ? lines.length : first), 0, counterLine(doc.next) + cr)
      }
    }
    await $.fs.write(place.path, lines.join('\n'))
    if (doc.next !== undefined) await storeNext($, place.path, doc.next)
    await refresh($, true)
    await tell($, given)
    return ''
  } catch (error) {
    return `Couldn’t change the list: ${error}`
  }
}

/**
 * As `changeLines`, for an edit that only sets states: it rewrites the state character on each line
 * whose item changed. `change` writes the whole list back in its own format.
 */
async function changeStates($: EngineInterface, edit: (doc: Doc) => string | void): Promise<string> {
  const place = await locate($)
  if (!(await $.fs.exists(place.path))) return change($, edit)
  return changeLines($, (doc, lines) => {
    const before = doc.items.map(item => item.state)
    const problem = edit(doc)
    if (problem) return problem
    for (const [i, item] of doc.items.entries()) {
      if (item.state === before[i]) continue
      const n = doc.lineOf?.get(item)
      if (n === undefined || !ITEM.test(lines[n]!.replace(/\r$/, ''))) throw new Error(`line of “${item.text}” not found`)
      lines[n] = `${lines[n]!.slice(0, 3)}${item.state}${lines[n]!.slice(4)}`
    }
  })
}

/**
 * Gives ids to a list that needs them, keeping every other byte: at the end of Claude's turn, so an edit
 * Claude is making never meets a file changed under it. Nothing is written when nothing is missing.
 */
async function fillIds($: EngineInterface) {
  const place = await locate($)
  if (!(await $.fs.exists(place.path))) return
  if (!needsIds(parse(await $.fs.read(place.path)), await storedNext($, place.path))) return
  const said = await changeLines($, () => {})
  if (said) await $.ui.toast(said)
}

/**
 * The words of `extra` to add to an item: a `#tag` it has already, in its title or notes, in any
 * case, is left out, and said so; one given twice is kept once. Returns what is left and what was left out.
 */
function newWords(extra: string, item: TodoItem): { kept: string; skipped: string[] } {
  const had = new Set(tagsOf(item))
  const given = new Set<string>()
  const skipped: string[] = []
  const kept = extra
    .split(/\s+/)
    .filter(word => {
      const tag = /^#([A-Za-z][\w-]*)$/.exec(word)?.[1].toLowerCase()
      if (tag === undefined) return true
      if (had.has(tag)) return void skipped.push(word)
      if (given.has(tag)) return false
      given.add(tag)
      return true
    })
    .join(' ')
  return { kept, skipped }
}

/**
 * Moves item `i` one place up (-1) or down (+1). At the edge of its group it crosses into
 * the neighbouring group (empty ones included), landing at that group's near end.
 */
function moveBy(doc: Doc, i: number, by: -1 | 1): boolean {
  const item = doc.items[i]
  if (!item) return false
  const neighbour = doc.items[i + by]
  if (neighbour && neighbour.group === item.group) {
    doc.items[i] = neighbour
    doc.items[i + by] = item
    return true
  }
  const hasLoose = doc.items.some(other => other.group === undefined)
  const order: (string | undefined)[] = [...(hasLoose ? [undefined] : []), ...doc.groups]
  const next = order.indexOf(item.group) + by
  if (next < 0 || next >= order.length) return false
  // Kept at its index, sortByGroup puts it at the end of the group above or the start of the one below.
  item.group = order[next]
  return true
}

/**
 * Moves the group at `at` in the file's order one place up (-1) or down (+1), its heading, intro and items
 * with it. Ungrouped is the items above the first heading, so it stays first.
 */
function moveGroup(doc: Doc, at: number, by: -1 | 1): boolean {
  const to = at + by
  if (at < 0 || to < 0 || to >= doc.groups.length) return false
  ;[doc.groups[at], doc.groups[to]] = [doc.groups[to]!, doc.groups[at]!]
  // change() puts the items back in group order.
  return true
}

/** One current item at a time: starting one makes the old one half-done. */
function setState(item: TodoItem, state: TodoState, doc: Doc) {
  if (state === '*') for (const other of doc.items) if (other !== item && other.state === '*') other.state = '/'
  item.state = state
}

/**
 * Removes done and skipped items, in one group (LOOSE for Ungrouped) or everywhere, keeping the `keep` lowest in the list
 * (the latest finished, as the list runs). A group emptied by this goes too; a group
 * that was empty already stays. Returns how many were removed.
 */
function clearDone(doc: Doc, group: string | undefined, keep: number): number {
  const inScope = (item: TodoItem) => isClosed(item.state) && (group === undefined || (item.group ?? LOOSE) === group)
  const done = doc.items.filter(inScope)
  const gone = new Set(done.slice(0, Math.max(0, done.length - keep)))
  if (gone.size === 0) return 0
  const had = new Set(doc.items.map(item => item.group))
  doc.items = doc.items.filter(item => !gone.has(item))
  const has = new Set(doc.items.map(item => item.group))
  for (const name of [...doc.groups]) {
    if (had.has(name) && !has.has(name)) {
      doc.groups = doc.groups.filter(g => g !== name)
      delete doc.intros[name]
    }
  }
  return gone.size
}

/** A press on a box ticks it as a checkbox does: anything open → done, done or skipped → to do. */
const TICK: Record<TodoState, TodoState> = { ' ': 'x', '*': 'x', '/': 'x', '?': 'x', x: ' ', '-': ' ' }

const USAGE = [
  '/todo                     open the pane',
  '/todo add [<id|>id|@group] <text> [^n]  add just before or after an item, or at the end of a group (@group! its top); the end of Ungrouped by default; each line after the first is a note',
  '/todo add ## <name>       add a group, at the end of the list',
  '/todo start <id>          make it current (the current one becomes half-done); also /todo * <id>',
  '/todo half|ask|done|skip|reset <id> [<id>…]  set the state of one or more; also / ? x - o',
  '/todo mv <id> <id|>id|@group  move it just before or after another item, or to the end of a group (@group! its top)',
  '/todo mv @group <@other|>@other  move a whole group just before or after another',
  '/todo edit <id>           put the item in the prompt box to change it',
  '/todo edit @group [<title>]  rename a group: its title into the prompt box, or the new title given',
  '/todo note <id> <text>    add a line to its description',
  '/todo rm <id>|@group      remove it; a group: its done items go, the rest move to Ungrouped (rm @- is clear @-)',
  '/todo clear [@group] [keep <n>]  remove done and skipped items (a group left empty goes too)',
  '/todo renumber            give the items 1, 2, 3… in file order (asks first)',
  '/todo open | path         open the file, or show where it is',
  '/todo lists               the other folders’ lists, those whose folder is gone first',
  '/todo take <list> <ids|@group|open> [copy]  move tasks here from another list (its number in /todo lists, or a word of its name); copy leaves them there too',
  '/todo help                what each state and command does',
  '@-                        Ungrouped, the items above the first group: mv 12 @-, @-! its top, clear @-',
].join('\n')

/**
 * Puts an item in the prompt box, to change and send back: `/todo edit 12 <title>` on the first line,
 * its notes under it, one line each, their shared indent removed. Only an empty box is filled, so
 * nothing typed is lost.
 */
async function fillEdit($: EngineInterface, id: number): Promise<string> {
  const place = await locate($)
  const doc = (await $.fs.exists(place.path)) ? parse(await $.fs.read(place.path)) : undefined
  const item = doc?.items.find(other => other.id === id)
  if (!item) return `No todo ${id}.`
  if ((await $.prompt.read()).text.trim() !== '') return 'The prompt box has text in it: clear it, then edit again.'
  const draft = [`/todo edit ${id} ${item.text}`, ...allNotes(item, true)].join('\n')
  const filled = await $.prompt.fill({ text: draft })
  if (!filled.isFilled) return `Couldn’t fill the prompt box. Send this, changed:\n${draft}`
  return `todo ${id} is in the prompt box: change it and send it.`
}

/**
 * Puts a group's title in the prompt box, as `/todo edit @word <title>`, to change and send back. `word` is
 * what named it, so the line sent names the same group.
 */
async function fillGroupEdit($: EngineInterface, word: string): Promise<string> {
  const place = await locate($)
  const doc = (await $.fs.exists(place.path)) ? parse(await $.fs.read(place.path)) : undefined
  const found = doc ? groupFor(doc, { name: word, isLoose: false }) : `No group "${word}".`
  if (typeof found === 'string') return found
  if ((await $.prompt.read()).text.trim() !== '') return 'The prompt box has text in it: clear it, then edit again.'
  const draft = `/todo edit @${word} ${found.group}`
  const filled = await $.prompt.fill({ text: draft })
  if (!filled.isFilled) return `Couldn’t fill the prompt box. Send this, changed:\n${draft}`
  return `Group ${found.group} is in the prompt box: change its title and send it.`
}

/** What ⓘ Help shows and /todo help prints: each state, how items are named, the commands. */
/**
 * What `/todo help` prints: the whole reference, in sections, each a column of commands and what they do.
 * The pane's Help is the short version.
 */
const HELP_SECTIONS: readonly { title: string; rows: readonly (readonly [string, string])[]; after?: readonly string[] }[] = [
  {
    title: 'STATES   the box as written in the file; the commands that set it',
    rows: STATE_ORDER.map(state => {
      const word = { ' ': 'reset', '*': 'start', '/': 'half', '?': 'ask', x: 'done', '-': 'skip' }[state]
      const what = { ' ': 'to do', '*': 'current, one at a time', '/': 'half-done', '?': 'question', x: 'done', '-': 'skipped: won’t do' }[state]
      return [`${GLYPH[state]}  [${state}]  /todo ${stateValue(state)} 12`, `${what} · or /todo ${word} 12`] as const
    }),
    after: [
      'A question needs a review, or has a question or a doubt.',
      'Several at once: /todo x 3 5 8.',
      'Starting one makes the current one half-done.',
    ],
  },
  {
    title: 'ADD AND MOVE',
    rows: [
      ['/todo add <text>', 'end of Ungrouped; later lines are notes'],
      ['/todo add @group <text>', 'at the end of a group'],
      ['/todo add @group! <text>', 'at the top of a group'],
      ['/todo add <4 <text>', 'just before todo 4, in its group'],
      ['/todo add >4 <text>', 'just after todo 4'],
      ['/todo add <text> ^20', 'with a free id of your own, up to the next'],
      ['/todo add ## <name>', 'add a group, at the end of the list'],
      ['/todo mv 12 <4', 'just before todo 4, into its group'],
      ['/todo mv 12 >4', 'just after todo 4'],
      ['/todo mv 12 @group', 'to the end of a group'],
      ['/todo mv 12 @group!', 'to the top of a group'],
      ['/todo mv! 12', 'to the top of its own group'],
      ['/todo mv @group <@other', 'a whole group, just before another'],
      ['/todo mv @group >@other', 'a whole group, just after another'],
    ],
  },
  {
    title: 'CHANGE AND REMOVE',
    rows: [
      ['/todo edit 12', 'into the prompt box, to change and send'],
      ['/todo edit @group', 'rename a group, in the prompt box'],
      ['/todo note 12 <text>', 'add a line to its notes'],
      ['/todo rm 12', 'remove it'],
      ['/todo rm @group', 'remove it; its open items move to Ungrouped'],
      ['/todo clear', 'remove done and skipped; emptied groups go'],
      ['/todo clear @group keep 5', 'only in one group; keep the last 5 done'],
      ['/todo renumber', 'ids 1, 2, 3… in file order (asks first)'],
    ],
  },
  {
    title: 'THE LIST',
    rows: [
      ['/todo', 'open the pane'],
      ['/todo open', 'open the file'],
      ['/todo path', 'show where it is'],
      ['/todo lists', 'other folders’ lists, gone folders first'],
      ['/todo take 2 4 6', 'move todo 4 and 6 here from list 2'],
      ['/todo take 2 @ux copy', 'copy a group here; open: every open task'],
      ['/todo help', 'this'],
    ],
  },
  {
    title: 'GOOD TO KNOW',
    rows: [],
    after: [
      'Ids: the muted ^12 after a title. Say todo 12; write 12 or ^12.',
      'An id stays the same as items move.',
      '@- is Ungrouped, the items above the first group.',
      'Use it as a group: mv 12 @-, @-! its top, clear @- (as rm @-).',
      'Notes are markdown; change a checkbox in one with /todo edit 12.',
    ],
  },
]
/**
 * No line wraps: a transcript beside the docked pane is some 75 columns, and the desktop's is wide and
 * proportional, where a line broken by hand reads as broken. Each description fits its column instead.
 */
const HELP_COLUMN = Math.max(...HELP_SECTIONS.flatMap(section => section.rows.map(([left]) => left.length))) + 2
/**
 * The desktop app draws a command's output in a proportional font and folds runs of spaces into one, so its
 * indents and the gap before each description are no-break spaces, which it keeps; the terminal draws them
 * as spaces.
 */
const keepSpaces = (line: string) => line.replace(/ {2,}/g, run => ' '.repeat(run.length))
const HELP = [
  // Under the plugin's name, which the transcript puts before the first line.
  'Every state and command of /todo.',
  '',
  ...HELP_SECTIONS.flatMap((section, n) => [
    ...(n > 0 ? [''] : []),
    section.title,
    ...section.rows.map(([left, right]) => `  ${left.padEnd(HELP_COLUMN)}${right}`),
    ...(section.after ?? []).map(line => `  ${line}`),
  ]),
].map(keepSpaces)

/**
 * The pane's Help: short, in three groups, where `/todo help` prints the whole reference (HELP) into the chat.
 * The common commands, each with what it does; the states' own commands are one line, `also o * / ? -`.
 */
const HELP_COMMANDS: readonly (readonly [string, string])[] = [
  ['/todo add <text>', 'add a task'],
  ['/todo start 12', 'make it current'],
  ['/todo x 12', 'done · also o * / ? -'],
  ['/todo edit 12', 'change it in the prompt box'],
  ['/todo mv 12 >4', 'move it after todo 4'],
  ['/todo clear', 'remove done items'],
]
/** The states in Help, three to a line: the glyph, then its name. */
const HELP_STATES: readonly (readonly [TodoState, string][])[] = [
  [[' ', 'to do'], ['*', 'current'], ['/', 'half-done']],
  [['?', 'question'], ['x', 'done'], ['-', 'skipped']],
]

/** What the add field takes, in Help's first section (ⓘ beside the field opens it): what to type, then where it goes. */
const HELP_ADD: readonly (readonly [string, string])[] = [
  ['New task #tag', 'at the end of Ungrouped'],
  ['@group New task', 'at the end of a group'],
  ['@group! New task', 'at the top of a group'],
  ['<12 or >12 New task', 'just before or after todo 12'],
  ['New task ^7', 'with id 7, if it is free'],
  ['## Group name', 'a new group, at the end'],
]
/** The field holds several lines: the first is the task, each later one a note. A terminal may not tell Shift+Enter
 *  from Enter (until /terminal-setup); \ then Enter types a new line in any, as in the prompt box. */
const HELP_ADD_LINES = ['Shift+Enter', 'a new line: each after the first is a note'] as const
const HELP_ADD_LINES_TERMINAL = ['\\ then Enter', 'a new line: each after the first is a note; Shift+Enter in some terminals'] as const

/** How a toast or a reply names an item: by its id, its title quoted. */
const named = (item: TodoItem) => `todo ${item.id ?? '·'} “${item.text}”`

/** An id as typed: `12` or `^12`. */
const idIn = (word: string | undefined) => {
  const found = /^\^?(\d+)$/.exec(word ?? '')
  return found ? Number(found[1]) : undefined
}

/** A `@group` word, `!` at its end for the group's top; `@-` is Ungrouped. */
const groupIn = (word: string | undefined) => {
  if (!word?.startsWith('@')) return undefined
  const name = word.slice(1).replace(/!$/, '')
  return { name, isTop: word.endsWith('!'), isLoose: name === '-' }
}
/** A bare `@` names no group: refused, as matching every name it would pick the first group. */
const NO_NAME = 'Name a group after @, or write @- for Ungrouped.'
/**
 * The group a `@word` names in this list: undefined for `@-`, or what to say when there is none. Where an item
 * was to go (`add`, `mv`), `isPlace`: the answer says how to make the group too.
 */
const groupFor = (doc: Doc, target: { name: string; isLoose: boolean }, isPlace = false): { group: string | undefined } | string =>
  target.isLoose ? { group: undefined } : findGroup(doc, target.name) !== undefined
    ? { group: findGroup(doc, target.name) }
    : `No group "${target.name}". Groups: ${doc.groups.join(', ') || 'none'}; @- is Ungrouped.${isPlace ? ` To make it, add ## ${target.name}.` : ''}`

async function runCommand($: EngineInterface, args: string): Promise<string> {
  const [said0 = '', ...rest] = args.trim().split(/\s+/).filter(Boolean)
  // `mv!` puts it on top, as `@group!` does; `add!` is gone, and said so. A bare `@` names nothing.
  const isTop = /^(add|mv)!$/.test(said0)
  const verb = isTop ? said0.slice(0, -1) : said0
  const atWords = verb === 'clear' ? rest.filter(word => word.startsWith('@')) : verb === 'mv' ? [rest[0], rest[1]] : verb === 'add' || verb === 'rm' || verb === 'edit' ? [rest[0]] : []
  if (atWords.some(word => word !== undefined && groupIn(word)?.name === '')) return NO_NAME
  const text = args.trim().slice(said0.length).trim()
  // An id names the item with that id, wherever it is in the file now; never a place.
  const numbered = (s: string | undefined, doc: Doc): number | string => {
    const id = idIn(s)
    if (id === undefined) return `Not an id: ${s ?? ''}. Items are named by the number the pane shows, as 12 or ^12.`
    const at = doc.items.findIndex(item => item.id === id)
    return at >= 0 ? at : `No todo ${id}.`
  }
  const states: Record<string, TodoState> = {
    start: '*', half: '/', ask: '?', done: 'x', skip: '-', reset: ' ',
    '*': '*', '/': '/', '?': '?', x: 'x', X: 'x', '-': '-', o: ' ',
  }

  switch (verb) {
    case '':
      await $.ui.open({ id: PANE, title: TITLE })
      await refresh($, true)
      return 'TODO pane opened.'
    case 'add': {
      // `## Name` adds a group, as the file spells one: at the end of the list, its title one line.
      // The space after ## may be left out; ### and deeper are a task's text.
      const heading = /^##(?!#)[ \t]*(.*)$/s.exec(text)
      if (heading && !isTop) {
        const name = heading[1]!.trim()
        if (/[\r\n]/.test(name)) return 'A group title is one line.'
        if (!name) return 'Name the group after ##: /todo add ## Release 1.0'
        if (name === '-') return '@- is Ungrouped already: choose another title.'
        const said = await change($, doc => {
          const same = doc.groups.find(g => g.toLowerCase() === name.toLowerCase())
          if (same) return `There is a group "${same}" already.`
          doc.groups.push(name)
          doc.intros[name] = []
        })
        return said || `Added group: ${name}`
      }
      if (isTop) return 'add! is gone: write /todo add @group! <text> for the top of a group, or <4 or >4 for just before or after todo 4.'
      // Where it goes, as `mv` says it: `<4` just before todo 4, `>4` just after it, `@group[!]` a group's end or top.
      const target = groupIn(rest[0])
      const by = /^([<>])\^?(\d+)$/.exec(rest[0] ?? '')
      if (/^[<>]\^?\d+!$/.test(rest[0] ?? '')) return `! is for a group's top only: write ${rest[0]!.slice(0, -1)} without it.`
      // The first line is the title (where it goes and its ^n on it too); every later one a note, as `edit` takes them.
      const [first = '', ...after] = (target || by ? text.slice(rest[0]!.length).trim() : text).split(/\r?\n/)
      const asked = ID.exec(first)
      const body = (asked ? first.slice(0, asked.index) : first).trim()
      if (!body) return 'Usage: /todo add [<id|>id|@group[!]|@-] <text> [^n]'
      while (after.length > 0 && after[after.length - 1]!.trim() === '') after.pop()
      // Indented, so a nested list or a code fence keeps its shape, and no line reads as an item or a heading.
      const notes = after.map(line => (line.trim() === '' ? '' : `  ${line.replace(/\s+$/, '')}`))
      let into: string | undefined
      let where = ''
      let hasGroups = false
      const item: TodoItem = { state: ' ', text: body, notes }
      const said = await change($, doc => {
        const at = by ? doc.items.findIndex(other => other.id === Number(by[2])) : -1
        if (by && at < 0) return `No todo ${by[2]}.`
        // With no place named, the end of Ungrouped: capture first, file it in a group later.
        const found = target ? groupFor(doc, target, true) : { group: undefined }
        if (typeof found === 'string') return found
        into = by ? doc.items[at]!.group : found.group
        hasGroups = doc.groups.length > 0
        if (asked) {
          const id = Number(asked[1])
          const next = doc.next ?? 1
          if (doc.items.some(other => other.id === id)) return `todo ${id} is taken. Leave the id out, and the next one is given.`
          if (id > next || id < 1) return `The next id is ${next}; ^${id} is past it.`
          item.id = id
        }
        item.group = into
        if (by) {
          // It joins the group of the item it goes next to.
          doc.items.splice(by[1] === '<' ? at : at + 1, 0, item)
          where = ` ${by[1] === '<' ? 'before' : 'after'} todo ${by[2]}`
          return
        }
        target?.isTop ? doc.items.unshift(item) : doc.items.push(item)
      })
      const noted = notes.length > 0 ? `, ${notes.filter(Boolean).length} ${notes.filter(Boolean).length === 1 ? 'note' : 'notes'}` : ''
      return said || `Added${where || (into ? ` to ${into}` : hasGroups ? ' to Ungrouped' : '')}: ${named(item)}${noted}`
    }
    case 'group':
      return 'group is gone: write /todo add ## <name>, or type ## <name> in the pane’s field.'
    case 'start':
    case 'half':
    case 'ask':
    case 'done':
    case 'skip':
    case 'reset':
    case '*':
    case '/':
    case '?':
    case 'x':
    case 'X':
    case '-':
    case 'o': {
      const to = states[verb]!
      if (rest.length === 0) return `Usage: /todo ${verb} <id> [<id>…]`
      if (to === '*' && rest.length > 1) return 'Only one item can be current: /todo start <id>'
      const names: string[] = []
      const said = await changeStates($, doc => {
        const picked: number[] = []
        for (const word of rest) {
          const i = numbered(word, doc)
          if (typeof i === 'string') return i
          if (!picked.includes(i)) picked.push(i)
        }
        for (const i of picked) {
          names.push(named(doc.items[i]!))
          setState(doc.items[i]!, to, doc)
        }
      })
      return said || `${STATE_NAME[to]}: ${names.join(' · ')}`
    }
    case 'mv': {
      // A whole group: `mv @group <@other` just before another, `>@other` just after it.
      const moving = groupIn(rest[0])
      if (moving) {
        const place = /^([<>])@(.+)$/.exec(rest[1] ?? '')
        if (moving.name === '' || !place || rest.length > 2) return 'Usage: /todo mv @group <@other|>@other  (just before or after another group)'
        if (moving.isLoose || place[2] === '-') return 'Ungrouped is the items above the first heading, so it stays first: move the other groups instead.'
        let names: [string, string] | undefined
        const said = await change($, doc => {
          const from = findGroup(doc, moving.name)
          const to = findGroup(doc, place[2]!)
          if (from === undefined) return `No group "${moving.name}". Groups: ${doc.groups.join(', ') || 'none'}.`
          if (to === undefined) return `No group "${place[2]}". Groups: ${doc.groups.join(', ')}.`
          if (from === to) return 'A group can’t move next to itself.'
          doc.groups.splice(doc.groups.indexOf(from), 1)
          doc.groups.splice(doc.groups.indexOf(to) + (place[1] === '>' ? 1 : 0), 0, from)
          names = [from, to]
        })
        return said || `Moved group ${names![0]} ${place[1] === '<' ? 'before' : 'after'} ${names![1]}.`
      }
      const usage = 'Usage: /todo mv <id> <id|>id|@group[!]|@-  (<4 just before todo 4, >4 just after it, @- Ungrouped)'
      const target = groupIn(rest[1])
      const by = /^([<>])\^?(\d+)$/.exec(rest[1] ?? '')
      if (rest[1] !== undefined && idIn(rest[1]) !== undefined) {
        return `Write <${idIn(rest[1])} to put it just before todo ${idIn(rest[1])}, or >${idIn(rest[1])} just after it.`
      }
      if (rest[0] === undefined || (rest[1] === undefined && !isTop) || (rest[1] !== undefined && !target && !by)) return usage
      let moved: TodoItem | undefined
      let where = ''
      const said = await change($, doc => {
        const from = numbered(rest[0], doc)
        if (typeof from === 'string') return from
        const [item] = doc.items.splice(from, 1)
        moved = item!
        if (by) {
          const id = Number(by[2])
          const at = doc.items.findIndex(other => other.id === id)
          if (at < 0) return id === item!.id ? 'An item can’t move next to itself.' : `No todo ${id}.`
          // It joins the group of the item it moves next to.
          item!.group = doc.items[at]!.group
          doc.items.splice(by[1] === '<' ? at : at + 1, 0, item!)
          where = `${by[1] === '<' ? 'before' : 'after'} todo ${id}`
          return
        }
        // To a group's end, or its top: `@group!`, or `mv!`, in its own group when none is named. `@-` is Ungrouped.
        const found = target ? groupFor(doc, target, true) : { group: item!.group }
        if (typeof found === 'string') return found
        const group = found.group
        item!.group = group
        const top = isTop || target?.isTop === true
        top ? doc.items.unshift(item!) : doc.items.push(item!)
        where = `to the ${top ? 'top' : 'end'} of ${group ?? (doc.groups.length > 0 ? 'Ungrouped' : 'the list')}`
      })
      return said || `Moved ${named(moved!)} ${where}.`
    }
    case 'edit': {
      // A group: its title, one line. Only its `## ` lines change; its items, intro, place and fold stay.
      const group = groupIn(rest[0])
      if (group) {
        if (group.isLoose) return 'Ungrouped has no title to change.'
        if (group.isTop) return `Write @${group.name} without the !.`
        const body = text.slice(rest[0]!.length).replace(/^[ \t]+/, '').replace(/\s+$/, '')
        if (body === '') return fillGroupEdit($, group.name)
        if (/[\r\n]/.test(body)) return 'A group title is one line.'
        const title = body.replace(/^##(?!#)[ \t]*/, '').trim()
        if (!title || title === '-') return 'A group needs a title: write it after @group.'
        let from = ''
        const said = await changeLines($, (doc, lines) => {
          const found = groupFor(doc, group)
          if (typeof found === 'string') return found
          from = found.group!
          if (title === from) return `Group ${from}: nothing changed.`
          const other = doc.groups.find(g => g !== from && g.toLowerCase() === title.toLowerCase())
          if (other) return `There is a group "${other}" already.`
          let changed = 0
          for (const [n, line] of lines.entries()) {
            const cr = line.endsWith('\r') ? '\r' : ''
            if (GROUP.exec(line.replace(/\r$/, ''))?.[1] !== from) continue
            lines[n] = `## ${title}${cr}`
            changed += 1
          }
          if (changed === 0) throw new Error(`heading “${from}” not found`)
        })
        if (said) return said
        // A folded group stays folded under its new title.
        const place = await locate($)
        try {
          if (strings(await $.store.get(collapsedKey(place.path))).includes(from)) {
            await setCollapsed($, place.path, from, false)
            await setCollapsed($, place.path, title, true)
          }
        } catch {
          // Unfolded is a safe default.
        }
        return `Renamed group ${from} to ${title}.`
      }
      const usage = 'Usage: /todo edit <id>, then change the item in the prompt box and send it'
      const id = idIn(rest[0])
      if (id === undefined) return usage
      // The text after the id, its line breaks kept: the first line is the title, every later one a note.
      const body = text.slice(rest[0]!.length).replace(/^[ \t]+/, '')
      if (body.trim() === '') return fillEdit($, id)
      const [first = '', ...after] = body.split(/\r?\n/)
      const title = first.trim()
      if (!title) return 'An item needs a title: the first line after the id.'
      if (ID.test(` ${title}`)) return 'An item’s id can’t be edited. Leave the ^n off the title.'
      while (after.length > 0 && after[after.length - 1]!.trim() === '') after.pop()
      // Indented again, so a nested list or a code fence keeps its shape, and no line reads as an item or a heading.
      const notes = after.map(line => (line.trim() === '' ? '' : `  ${line.replace(/\s+$/, '')}`))
      let item: TodoItem | undefined
      let summary = ''
      const said = await changeLines($, (doc, lines) => {
        const i = numbered(rest[0], doc)
        if (typeof i === 'string') return i
        item = doc.items[i]!
        const n = doc.lineOf?.get(item)
        if (n === undefined || !ITEM.test(lines[n]!.replace(/\r$/, ''))) throw new Error(`line of “${item.text}” not found`)
        const cr = lines[n]!.endsWith('\r') ? '\r' : ''
        const had = item.notes.filter(note => note.trim() !== '').length
        const has = notes.filter(note => note !== '').length
        const sameNotes = allNotes(item, true).join('\n') === after.map(line => line.replace(/\s+$/, '')).join('\n') && had === has
        const parts = [
          ...(title !== item.text ? ['title'] : []),
          ...(sameNotes ? [] : [`${has} ${has === 1 ? 'note' : 'notes'}`]),
          ...(has < had ? [`${had - has} removed`] : []),
        ]
        summary = parts.length > 0 ? parts.join(', ') : 'nothing changed'
        if (parts.length === 0) return
        lines.splice(n, item.notes.length + 1, `- [${item.state}] ${title} ^${item.id}${cr}`, ...notes.map(note => note + cr))
        item = { ...item, text: title }
      })
      return said || `todo ${item!.id}: ${summary}.`
    }
    case 'note': {
      // It adds one line, and leaves the rest of the file as written.
      const usage = `Usage: /todo note <id> <text>`
      const extra = text.slice((rest[0] ?? '').length).trim()
      if (!extra || idIn(rest[0]) === undefined) return usage
      let item: TodoItem | undefined
      let added = ''
      let skipped: string[] = []
      const said = await changeLines($, (doc, lines) => {
        const i = numbered(rest[0], doc)
        if (typeof i === 'string') return i
        item = doc.items[i]!
        const n = doc.lineOf?.get(item)
        if (n === undefined || !ITEM.test(lines[n]!.replace(/\r$/, ''))) throw new Error(`line of “${item.text}” not found`)
        ;({ kept: added, skipped } = newWords(extra, item))
        if (!added) return `${named(item)} has ${skipped.join(' ')} already. Nothing was changed.`
        const cr = lines[n]!.endsWith('\r') ? '\r' : ''
        // After its last note line, indented as its first one is (two spaces when it has none).
        const first = item.notes.find(note => note.trim() !== '')
        const indent = first === undefined ? '  ' : /^\s*/.exec(first)![0]
        lines.splice(n + item.notes.length + 1, 0, `${indent}${added}${cr}`)
      })
      if (said) return said
      const left = skipped.length > 0 ? ` (it had ${skipped.join(' ')} already)` : ''
      return `Noted under ${named(item!)}: ${added}${left}`
    }
    case 'rm': {
      const target = groupIn(rest[0])
      // Ungrouped has no heading to remove: its done items go, as `clear @-` does.
      if (target?.isLoose) return runCommand($, 'clear @-')
      if (target) {
        // A group: its done and skipped items go, as Clear Done takes them; the rest move to the end of
        // Ungrouped, in order; then the heading and its intro.
        let name = ''
        let cleared = 0
        let moved = 0
        let hadIntro = false
        const said = await change($, doc => {
          const found = groupFor(doc, target)
          if (typeof found === 'string') return found
          name = found.group!
          hadIntro = (doc.intros[name] ?? []).some(line => line.trim() !== '')
          cleared = clearDone(doc, name, 0)
          for (const item of doc.items) {
            if (item.group !== name) continue
            // Its place in the list is after every ungrouped item, so sorting puts it at Ungrouped's end.
            item.group = undefined
            moved += 1
          }
          doc.groups = doc.groups.filter(g => g !== name)
          delete doc.intros[name]
        })
        if (said) return said
        const parts = [
          ...(cleared > 0 ? [`cleared ${cleared} done`] : []),
          ...(moved > 0 ? [`${moved} ${moved === 1 ? 'item' : 'items'} moved to Ungrouped`] : []),
          ...(hadIntro ? ['its intro went too'] : []),
        ]
        return `Removed group ${name}${parts.length > 0 ? `: ${parts.join('; ')}` : ''}.`
      }
      let item: TodoItem | undefined
      const said = await change($, doc => {
        const i = numbered(rest[0], doc)
        if (typeof i === 'string') return i
        item = doc.items[i]
        doc.items.splice(i, 1)
      })
      return said || `Removed ${named(item!)}`
    }
    case 'renumber': {
      if (rest[0] !== 'yes') {
        return 'Renumbering gives the items 1, 2, 3… in file order. Ids in notes and chats (todo 7) will point at different items. Send /todo renumber yes to go ahead.'
      }
      const place = await locate($)
      if (!(await $.fs.exists(place.path))) return 'No list yet.'
      // The store's copy would hold the counter up: it starts again too.
      try {
        await $.store.delete(nextKey(place.path))
      } catch {
        return 'Couldn’t reset the id counter. Nothing was changed.'
      }
      let count = 0
      const said = await change($, doc => {
        count = doc.items.length
        doc.items.forEach((item, k) => (item.id = k + 1))
        doc.next = count + 1
      })
      return said || `Renumbered ${count} ${count === 1 ? 'item' : 'items'}: the next id is ${count + 1}.`
    }
    case 'clear': {
      let removed = 0
      let scope: string | undefined
      const said = await change($, doc => {
        const named = rest.find(word => word.startsWith('@'))
        if (named) {
          const found = groupFor(doc, groupIn(named)!)
          if (typeof found === 'string') return found
          scope = found.group ?? LOOSE
        }
        const at = rest.indexOf('keep')
        const keep = at >= 0 ? Number(rest[at + 1]) : 0
        if (!Number.isInteger(keep) || keep < 0) return 'Usage: /todo clear [@group|@-] [keep <n>]'
        removed = clearDone(doc, scope, keep)
        if (removed === 0) return `Nothing done to clear${scope ? ` in ${groupName(scope)}` : ''}.`
      })
      return said || `Cleared ${removed} done${scope ? ` in ${groupName(scope)}` : ''}.`
    }
    case 'open': {
      const place = await locate($)
      // Made with its header when missing; an existing file is opened as it is.
      if (!(await $.fs.exists(place.path))) {
        const said = await change($, () => {})
        if (said) return said
      }
      await $.process.run(['open', place.path])
      return `Opened ${place.path}`
    }
    case 'lists': {
      const lists = await otherLists($)
      if (lists.length === 0) return `No other lists in ${listsFolder}.`
      return [
        `Other lists in ${listsFolder}${lists.some(list => list.isGone) ? ', those whose folder is gone first' : ''}:`,
        ...lists.map(
          (list, n) =>
            `${n + 1}. ${list.title} · ${list.isGone ? 'folder gone · ' : ''}${list.open > 0 ? `${list.open} open` : 'nothing open'} · ${placeSaid(list.folder)}`,
        ),
        'Take tasks from one: /todo take <n> <ids|@group|open> [copy]',
      ].join('\n')
    }
    case 'take': {
      const isCopy = rest.includes('copy')
      const [which, ...picks] = rest.filter(word => word !== 'copy')
      const usage = 'Usage: /todo take <list> <ids|@group|open> [copy]; /todo lists names them.'
      if (!which || picks.length === 0) return usage
      const list = listNamed(await otherLists($), which)
      if (typeof list === 'string') return list
      if (picks.length === 1 && picks[0] === 'open') return take($, list.path, { isOpen: true }, isCopy)
      const asked = groupIn(picks[0])
      if (asked) {
        if (picks.length > 1) return usage
        if (!asked.name) return NO_NAME
        if (asked.isLoose) return take($, list.path, { group: LOOSE }, isCopy)
        const from = parse(await $.fs.read(list.path))
        const group = findGroup(from, asked.name)
        if (group === undefined) return `No group "${asked.name}" in ${list.title}. Groups: ${from.groups.join(', ') || 'none'}; @- is Ungrouped.`
        return take($, list.path, { group }, isCopy)
      }
      const ids = picks.map(idIn)
      if (ids.some(id => id === undefined)) return usage
      return take($, list.path, { ids: ids as number[] }, isCopy)
    }
    case 'path':
      return (await locate($)).path
    case 'help':
      return HELP.join('\n')
    default:
      return USAGE
  }
}

/** An item's first written note line, as plain text: its indent and markdown markers taken off. */
function firstNote(item: TodoItem): string | undefined {
  const line = item.notes.find(note => note.trim() !== '' && !/^\s*(```|~~~)/.test(note))
  return line === undefined ? undefined : plainLine(line)
}

/** One line of markdown as plain text: list, quote, heading and checkbox marks, emphasis, code ticks and link targets off. */
function plainLine(line: string): string {
  return line
    .trim()
    .replace(/^(>\s*)+/, '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^([-*+]|\d+[.)])\s+/, '')
    .replace(/^\[[ xX]\]\s+/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
}

/**
 * The notes as the markdown drawn for them: the shared indent removed; headings drawn as bold lines,
 * since a heading in a note would outrank the item; a table's divider row escaped, so no table forms;
 * an image as its link. Lines inside a code fence stay as they are. The file keeps what was written.
 */
function notesMarkdown(item: TodoItem): string {
  const lines = allNotes(item, true)
  let fence: string | undefined
  const out: string[] = []
  for (const [n, line] of lines.entries()) {
    const opens = /^\s*(```|~~~)/.exec(line)?.[1]
    if (fence !== undefined) {
      if (opens === fence) fence = undefined
      out.push(line)
      continue
    }
    if (opens) {
      fence = opens
      out.push(line)
      continue
    }
    const heading = /^\s*#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) out.push(heading[1] ? `**${heading[1]}**` : '')
    else if (/^\s*(=+|-{2,})\s*$/.test(line) && n > 0 && lines[n - 1]!.trim() !== '' && out.length > 0) {
      // A setext heading: the line above, made bold; the underline goes.
      const above = out.pop()!
      out.push(`**${above.trim()}**`)
    } else if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line) && line.includes('|')) out.push(line.replace(/\|/g, '\\|'))
    else out.push(line.replace(/!\[([^\]]*)\]\(([^)]*)\)/g, (_, alt: string, url: string) => `[${alt || 'image'}](${url})`))
  }
  return out.join('\n')
}

/**
 * Every note line, the indent they share removed, so sub-bullets keep theirs. Blank lines are left out,
 * unless `withBlanks`: markdown needs them, between paragraphs and in code.
 */
function allNotes(item: TodoItem, withBlanks = false): string[] {
  const lines = withBlanks ? item.notes : item.notes.filter(note => note.trim() !== '')
  const written = lines.filter(line => line.trim() !== '')
  const indent = Math.min(...written.map(line => line.length - line.trimStart().length))
  return lines.map(line => (line.trim() === '' ? '' : line.slice(indent).trimEnd()))
}

/**
 * A title as the pane draws it: the tags that end it dropped, as its tag buttons show them. A tag inside the
 * sentence stays, as part of what it says. The file, search and commands keep the title as written.
 */
function shownTitle(text: string): string {
  const run = /(\s+#[A-Za-z][\w-]*)+\s*$/.exec(text)
  if (!run) return text
  const cut = text.slice(0, run.index)
  // "on #ios", "and #ios": the sentence ends in its tag, so it stays.
  if (cut.trim() === '' || CONNECTIVE.test(cut)) return text
  return cut
}
/** A last word that leads into what follows: a title ending in it reads on into its tags. */
const CONNECTIVE = /(^|\s)(and|or|&|for|in|on|at|to|of|with|from|by|via|the|a|an|vs\.?)$/i

/** Names an item across moves: its id, or its group and its text while it has none. */
const noteKey = (item: TodoItem, isCard: boolean) =>
  `${isCard ? 'now' : 'list'}\u0000${item.id ?? `${item.group ?? ''}\u0000${item.text}`}`

/** A row's part of its buttons' keys: its id, or `n` and its place while it has none. */
const rowKey = (item: TodoItem, i: number) => (item.id !== undefined ? String(item.id) : `n${i}`)

/** The id as drawn after a title, muted: ` ^12`, or ` ^·` while it has none. */
const idTag = (item: TodoItem) => ` ^${item.id ?? '·'}`

type Row = { item: TodoItem; i: number }
/**
 * The pane's sections: ungrouped items (if any), then each group, items numbered as in the file.
 * Beside named groups the ungrouped items are a group of their own, titled Ungrouped; alone, they have no title.
 * `group` is the name a fold or a Clear Done goes by.
 */
function sections(current: TodoView): { title?: string; group?: string; rows: Row[] }[] {
  const rows = current.items.map((item, i) => ({ item, i }))
  const loose = rows.filter(row => row.item.group === undefined)
  const hasGroups = current.groups.length > 0
  return [
    ...(loose.length > 0 ? [hasGroups ? { title: groupName(LOOSE), group: LOOSE, rows: loose } : { rows: loose }] : []),
    ...current.groups.map(title => ({ title, group: title, rows: rows.filter(row => row.item.group === title) })),
  ]
}

// -----------------------------------------------------------------------------
// Reordering by key
// -----------------------------------------------------------------------------

/** What ↑↓ step through while reordering, in the order drawn: every task, or every group (Ungrouped stays). */
function pickables(current: TodoView, mode: SortMode): string[] {
  return mode === 'groups' && current.groups.length > 1
    ? current.groups.map(group => `group:${group}`)
    : sections(current).flatMap(section => section.rows.map(({ item, i }) => `task:${rowKey(item, i)}`))
}

/** The ▲ of what is selected: where the terminal's focus goes with the selection, so Enter acts on it. */
const pickButton = (picked: string) =>
  picked.startsWith('group:') ? `todo-group-up-${picked.slice(6)}` : `todo-up-${picked.slice(5)}`

/** Moves the task drawn under row key `key` one place; at a group's edge, into the next. */
async function moveTask($: EngineInterface, key: string, by: -1 | 1): Promise<string> {
  const current = await read($, view)
  const i = current.items.findIndex((item, n) => rowKey(item, n) === key)
  if (i < 0) return ''
  const item = current.items[i]!
  const seen: Seen = { id: item.id, text: item.text, group: item.group }
  const said = await change($, doc => {
    const at = pick(doc, i, seen)
    if (typeof at === 'string') return at
    if (!moveBy(doc, at, by)) return 'Already at the edge.'
  })
  // At the edge, the dimmed arrow says it already.
  return said === 'Already at the edge.' ? '' : said
}

/** Moves group `name` one place, its heading, intro and items with it. */
async function moveGroupNamed($: EngineInterface, name: string, by: -1 | 1): Promise<string> {
  const said = await change($, doc => {
    if (!moveGroup(doc, doc.groups.indexOf(name), by)) return doc.groups.includes(name) ? 'Already at the edge.' : `No group "${name}".`
  })
  return said === 'Already at the edge.' ? '' : said
}

/**
 * ↑ or ↓ while reordering: alone it selects the one above or below, with Shift it moves the selected one.
 * False when it isn't reordering, so the key goes on as it would.
 */
async function sortKey($: EngineInterface, key: string, shift: boolean, isHeld = false): Promise<boolean> {
  if (key !== 'up' && key !== 'down') return false
  const current = await read($, view)
  if (!(await read($, isSorting)) || current.items.length < 2) return false
  const order = pickables(current, await read($, sortMode))
  if (order.length === 0) return false
  const by = key === 'up' ? -1 : 1
  const was = await read($, sortPick)
  const at = was === null ? -1 : order.indexOf(was)
  if (!shift || at < 0) {
    // Nothing selected yet: ↓ takes the first, ↑ the last.
    const picked = order[at < 0 ? (by < 0 ? order.length - 1 : 0) : Math.min(order.length - 1, Math.max(0, at + by))]!
    await update($, sortPick, () => picked)
    return true
  }
  const run = async () => {
    const said = was!.startsWith('group:') ? await moveGroupNamed($, was!.slice(6), by) : await moveTask($, was!.slice(5), by)
    if (said) await $.ui.toast(said)
  }
  // A key hook has 50 ms to answer, or the key goes on as well (out of the pane): the move, a write of the
  // file, runs just after it answers.
  if (isHeld) $.clock.after(0, () => void run())
  else await run()
  return true
}

/** ↑ or ↓ in the pane, in the terminal: taken while reordering, the focus following the selection. */
async function onArrow($: EngineInterface, e: { key: string; shift?: true }, next: (e: any) => Promise<any>): Promise<any> {
  if (!(await sortKey($, e.key, e.shift === true, true))) return next(e)
  const picked = await read($, sortPick)
  if (picked) void $.ui.focus({ requestId: PANE, key: pickButton(picked) }).catch(() => undefined)
  return {}
}

/** What a focused or pressed element selects while reordering: a task's glyph or ▲ ▼, a heading's ▲ ▼. */
function pickOf(element: string | undefined): string | undefined {
  const group = /^todo-group-(?:up|down)-(.+)$/.exec(element ?? '')
  if (group) return `group:${group[1]}`
  const task = /^todo-(?:up-|down-)?(\d+|n\d+)$/.exec(element ?? '')
  return task ? `task:${task[1]}` : undefined
}

// -----------------------------------------------------------------------------
// Hooks
// -----------------------------------------------------------------------------

export const register: Register = (on, options) => {
  const configured = typeof options?.listsFolder === 'string' ? options.listsFolder.trim() : ''
  listsFolder = configured || DEFAULT_FOLDER

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'todo', description: 'Your TODO list for this folder (/todo help)' })
    await refresh($, true)
    void $.ui.open({ id: PANE, title: TITLE })
    // This runs on every load, a mid-session one included; SessionStart, which stops it, doesn't.
    lookWhileUnwatched($)
    return next(e)
  })

  // The list is one known file, so the engine watches it from the start: the list itself, and
  // its folder, for a list written after the start. Only SessionStart can name what is watched.
  on('classic.SessionStart', async ($, e, next) => {
    const answered = await next(e)
    await makeListsDir($)
    const place = await locate($)
    isWatched = true
    stopUnwatchedLook()
    return { ...answered, watchPaths: [...(answered.watchPaths ?? []), listsDir(), place.path] }
  })

  // A changed file may be another hook's; refresh reads the list again only when its file changed.
  on('classic.FileChanged', async ($, e, next) => {
    await refresh($)
    return next(e)
  })

  // A look at the end of each turn too, for what the watch or the timer missed; then ids for items
  // added without one. Not before: Claude may be editing the file in the turn.
  on('classic.Stop', async ($, e, next) => {
    await refresh($)
    try {
      await fillIds($)
    } catch {
      // Tried again at the next turn's end or the next change.
    }
    return next(e)
  })

  on('command.run', { command: 'todo' }, async ($, e) => {
    return { text: await runCommand($, e.args) }
  })

  // Tells the model where the list is, so it can read and edit it when asked.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const current = await read($, view)
    if (!current.path) return composed
    return {
      sections: [
        ...composed.sections,
        {
          id: 'todo-pane:list',
          scope: 'session' as const,
          text: [
            `The user keeps a TODO list for this folder at ${current.path} (markdown, shown in a side pane).`,
            'States: `- [ ]` to do, `- [*]` current (at most one), `- [/]` half-done, `- [?]` question (needs a review, or has a question or a doubt to settle), `- [x]` done, `- [-]` skipped (won’t do). Order is priority; `## Name` headings group the items under them; `#tag` in an item tags it; lines indented under an item are its notes.',
            'Add a new item at the end of the ungrouped items above the first `## ` heading (the pane calls them Ungrouped), unless the user names a group or a place; the user files it later.',
            'Each item ends with its id, ` ^12`, and the line `<!-- todo-pane next-id: N -->` holds the next id. When you add an item, end it with ` ^N` and raise that line to N+1; when you change an item, keep its ` ^n` last on its line. Name items to the user as todo 12, never #12 (that spells a tag).',
            'Read it when the user asks about their tasks or progress. Edit it when the user asks you to add, change, tick or reorder items; keep the format and everything you do not change as it is.',
            'When you work on items from this list, keep it current as you go: mark the item you start `[*]`, tick it `[x]` when it is done (`[/]` if left half-done), and add short notes for what you found, as each step finishes rather than only at the end.',
          ].join('\n'),
        },
      ],
    }
  })

  // Reordering by key in the terminal: ↑↓ select, Shift+↑↓ move. Taken only while reordering; the focus
  // follows the selection, so Enter presses its ▲.
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'up' }, onArrow)
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'down' }, onArrow)
  // Tab, a click or the arrows landing on a task's or a heading's buttons select it.
  on('ui.focus', { requestId: PANE }, async ($, e, next) => {
    const picked = pickOf(e.element)
    if (picked && (await read($, isSorting))) await update($, sortPick, () => picked)
    return next(e)
  })
  // The desktop's key area: it hears the keys once clicked and posts each arrow here.
  on('ui.message', { element: 'todo-sort-keys' }, async ($, e) => {
    const data = e.data as { key?: unknown; shift?: unknown } | null
    if (data && typeof data.key === 'string') await sortKey($, data.key, data.shift === true)
    return {}
  })

  on('ui.open', { id: PANE }, forgetSearchSeed)
  on('ui.close', { id: PANE }, forgetSearchSeed)
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    // Focus is a prop, so taking it redraws: one look at the file then, for an edit made elsewhere.
    // After this draw, not during it: a draw may read state but not write it.
    if (e.props.isFocused && !wasFocused) $.clock.after(0, () => void refresh($))
    wasFocused = e.props.isFocused === true
    const elements = $.ui.resolve(e)
    const { Box, Text, Button, Input, Progress, Markdown } = elements
    // The terminal's table lists Svg too, but draws none there.
    const Svg = e.surface !== 'terminal' && 'Svg' in elements ? elements.Svg : undefined
    // The desktop's region for keys while reordering; the terminal hears them in the pane itself.
    const Client = e.surface === 'desktop' && 'Client' in elements ? elements.Client : undefined
    const isTerminal = e.surface === 'terminal'
    const current = await read($, view)
    const total = current.items.length
    const done = current.items.filter(item => item.state === 'x').length
    const closed = current.items.filter(item => isClosed(item.state)).length
    // Skipped items leave the count: progress is done out of what is still meant to be done.
    const counted = total - current.items.filter(item => item.state === '-').length
    const now = current.items.findIndex(item => item.state === '*')
    // Each press carries the item as drawn, and finds it in the file as it is now.
    const seenAt = (i: number): Seen | undefined =>
      current.items[i] && { id: current.items[i]!.id, text: current.items[i]!.text, group: current.items[i]!.group }
    const say = async (problem: string) => {
      if (problem) await $.ui.toast(problem)
    }
    const set = (i: number, to: (state: TodoState) => TodoState) => {
      const seen = seenAt(i)
      return async () => {
        await say(
          await changeStates($, doc => {
            const at = pick(doc, i, seen)
            if (typeof at === 'string') return at
            setState(doc.items[at], to(doc.items[at].state), doc)
          }),
        )
      }
    }
    /**
     * ✎ Edit: the item into the prompt box, as /todo edit does. One drawn before it had an id gets its
     * id first, so the box names it by one.
     */
    const edit = (i: number) => {
      const seen = seenAt(i)
      return async () => {
        let id = seen?.id
        if (id === undefined) {
          let found: number | undefined
          const said = await changeLines($, doc => {
            const at = pick(doc, i, seen)
            if (typeof at === 'string') return at
            found = doc.items[at]!.id
          })
          if (said) return say(said)
          id = found
        }
        if (id === undefined) return
        const said = await fillEdit($, id)
        if (!said.startsWith(`todo ${id} is in`)) await say(said)
      }
    }
    const openRow = await read($, toolbarRow)
    const setToolbar = (key: string | null) => async () => {
      await update($, toolbarRow, () => key)
    }
    /** A toolbar button: its action done, the toolbar closes. */
    const thenClose = (act: () => Promise<unknown>) => async () => {
      await update($, toolbarRow, () => null)
      await act()
    }
    /**
     * The strip ⋯ opens under a task: every state but its own (and `left out`), then ✎ Edit; ⋯ again closes it.
     * A border on both surfaces, as the ⋯ menu has: the terminal's dim and round, so it reads apart from the rows.
     */
    const actionStrip = (item: TodoItem, i: number, key: string, leftOut: TodoState[] = []) => (
      <Box
        key={`todo-bar-${key}`}
        flexDirection="row"
        flexWrap="wrap"
        gap="sm"
        alignItems="center"
        marginLeft={key === 'now' ? 0 : 2}
        marginTop={isTerminal ? 0 : 'xs'}
        marginBottom={isTerminal ? 0 : 'xs'}
        {...(isTerminal
          ? { borderStyle: 'round' as const, borderDimColor: true, paddingX: 1, columnGap: 2, rowGap: 0 }
          : { borderStyle: 'single' as const, borderColor: MENU_BORDER, paddingX: 'sm' as const, paddingY: 'xs' as const })}
      >
        {TOOLBAR_STATES.filter(({ state }) => state !== item.state && !leftOut.includes(state)).map(({ state, word, label }) => (
          <Button key={`todo-bar-${key}-${word}`} plain onPress={thenClose(set(i, () => state))}>
            <Text size="caption">{`${GLYPH[state]} ${label}`}</Text>
          </Button>
        ))}
        <Button key={`todo-edit-${key}`} plain onPress={thenClose(edit(i))}>
          <Text size="caption" color={isTerminal ? TAG_COLOR : undefined}>✎ Edit</Text>
        </Button>
      </Box>
    )
    const query = await read($, search)
    const tags = await read($, filter)
    const isFiltering = query.trim() !== '' || tags.length > 0
    // The field shows when ⌕ Search opened it, or while a search or filter is on.
    const showsSearch = (await read($, isSearchOpen)) || query !== '' || tags.length > 0
    // Seeded afresh when the field is new or shown again: cleared (a new key), or opened after being hidden.
    if (!showsSearch) searchSeed = undefined
    else if (searchSeed?.key !== searchCleared) searchSeed = { key: searchCleared, text: query }
    /** Closing the field ends the search and the filter with it: nothing filters out of sight. */
    const closeSearch = async () => {
      searchCleared += 1
      await update($, search, () => '')
      await update($, filter, () => [])
      await update($, isSearchOpen, () => false)
    }
    /** Clear all: the field emptied and every tag dropped; the panel stays open. */
    const clearSearch = async () => {
      searchCleared += 1
      await update($, search, () => '')
      await update($, filter, () => [])
    }
    const shows = (item: TodoItem) => !isFiltering || matches(item, query, tags)
    const matching = current.items.filter(shows).length
    // Moving in a partial view is ambiguous: no sorting while filtered.
    const sorting = (await read($, isSorting)) && total > 1 && !isFiltering
    /** Reordering is a mode of its own: entering it closes search and Help, which a press on either ends. */
    const toggleSort = async () => {
      const willSort = !(await read($, isSorting))
      await update($, isSorting, () => willSort)
      await update($, clearing, () => null)
      await update($, sortPick, () => null)
      await update($, sortMode, () => 'tasks')
      if (!willSort) return
      await update($, isSearchOpen, () => false)
      await update($, isHelpOpen, () => false)
    }
    const stopSorting = async () => {
      await update($, isSorting, () => false)
      await update($, sortPick, () => null)
    }
    /** A press on a heading's ▲ ▼: selects the group and moves it. */
    const moveGroupBy = (name: string, by: -1 | 1) => async () => {
      await update($, sortPick, () => `group:${name}`)
      await say(await moveGroupNamed($, name, by))
    }
    const mode = await read($, sortMode)
    const picked = await read($, sortPick)
    // Groups move only with two or more; otherwise Reorder is for tasks alone.
    const canSortGroups = current.groups.length > 1
    const sortsGroups = sorting && canSortGroups && mode === 'groups'
    const setMode = (to: SortMode) => async () => {
      await update($, sortMode, () => to)
      await update($, sortPick, () => null)
    }
    const hiding = await read($, hideDone)
    const asking = await read($, clearing)
    const doneIn = (group: string | undefined) =>
      current.items.filter(item => isClosed(item.state) && (group === undefined || (item.group ?? LOOSE) === group)).length
    const foldedNow = await read($, collapsed)
    const folded = new Set(foldedNow?.path === current.path ? foldedNow.groups : [])
    const fold = (group: string, isFolded: boolean) => async () => {
      if (current.path) await setCollapsed($, current.path, group, isFolded)
    }
    /** A group's count, beside its title: done of those not skipped; searching, how many match. */
    const groupCount = (rows: Row[], shown: Row[]) => {
      if (rows.length === 0) return 'Empty'
      if (isFiltering) return shown.length === 0 ? 'No match' : `${shown.length} of ${rows.length}`
      const skipped = rows.filter(row => row.item.state === '-').length
      const doneHere = rows.filter(row => row.item.state === 'x').length
      return rows.length > skipped ? `${doneHere}/${rows.length - skipped}` : `${skipped} skipped`
    }
    const ask = (scope: ClearScope) => async () => {
      await update($, clearing, () => scope)
    }
    /** ✎ Rename on a group's title: its title into the prompt box, named by a word that reaches it, as /todo edit @group does. */
    const renameGroup = (group: string) => async () => {
      const word = wordFor(current.groups, group)
      if (word === undefined) return say(`Rename it with /todo edit @word <title>, @word a part of “${group}” no other group's title has.`)
      const said = await runCommand($, `edit @${word}`)
      if (!said.endsWith('change its title and send it.')) await say(said)
    }
    /** Clears, keeping the file as it was for Undo while the list stays as the clear left it. */
    const clear = (scope: ClearScope, keep: number) => async () => {
      await update($, clearing, () => null)
      const place = await locate($)
      const before = (await $.fs.exists(place.path)) ? await $.fs.read(place.path) : undefined
      let count = 0
      const said = await change($, doc => {
        count = clearDone(doc, scope.group, keep)
      })
      if (said) return say(said)
      if (before === undefined || count === 0) return
      lastClear = { path: place.path, before, after: await $.fs.read(place.path) }
      await update($, cleared, () => count)
    }
    /** Puts the cleared items back: only while the file is as the clear left it, so no later change is lost. */
    const undoClear = async () => {
      const kept = lastClear
      lastClear = undefined
      await update($, cleared, () => null)
      if (!kept) return say('Nothing to undo.')
      const place = await locate($)
      const now = place.path === kept.path && (await $.fs.exists(kept.path)) ? await $.fs.read(kept.path) : undefined
      if (now !== kept.after) return say('The list changed after the clear, so Undo would lose that change. Nothing was put back.')
      await $.fs.write(kept.path, kept.before)
      await refresh($, true)
    }
    /** A press on a task's ▲ ▼: selects it and moves it. */
    const move = (i: number, by: -1 | 1) => {
      const key = rowKey(current.items[i]!, i)
      return async () => {
        await update($, sortPick, () => `task:${key}`)
        await say(await moveTask($, key, by))
      }
    }
    const toggleTag = (tag: string) => async () => {
      await update($, filter, was => (was.includes(tag) ? was.filter(t => t !== tag) : [...was, tag]))
    }
    // Hover reveals ▶ and ⋯ only in the desktop app. VS Code ignores hover and mobile has none, so there,
    // as in the terminal, ⋯ stays on every row and Start is one of the actions it opens.
    const canHover = e.surface === 'desktop'
    /** A ▲ or ▼: two cells in the terminal, its space before it part of the button; the selected one's bold, in the accent. */
    const arrow = (glyph: string, isPicked: boolean) => (
      <Text color={isPicked && isTerminal ? 'claude' : undefined} bold={isPicked && isTerminal}>{isTerminal ? ` ${glyph}` : glyph}</Text>
    )
    const mark = (state: TodoState) => GLYPH[state]
    const open = new Set(await read($, expanded))
    const isOpen = (item: TodoItem, id: string) => open.has(noteKey(item, id === 'now'))
    const toggleNotes = (item: TodoItem, id: string) => async () => {
      const key = noteKey(item, id === 'now')
      await update($, expanded, keys => (keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]))
    }
    // Toggle all: the list's descriptions only; the NOW card keeps its own. One drawing holds
    // 100,000 characters, so Expand All opens descriptions in order until they come to EXPAND_CAP.
    const withNotes = current.items.filter(item => firstNote(item) !== undefined)
    let room = EXPAND_CAP
    const allKeys = withNotes
      .filter(item => (room -= item.notes.join('\n').length) >= 0)
      .map(item => noteKey(item, false))
    const isAllOpen = allKeys.length > 0 && allKeys.every(key => open.has(key))
    const toggleAll = async () => {
      await update($, expanded, keys =>
        isAllOpen ? keys.filter(key => !allKeys.includes(key)) : [...new Set([...keys, ...allKeys])],
      )
    }
    const isMenuShown = await read($, isMenuOpen)
    /** A ⋯ menu entry: its action done, the menu closes. */
    const fromMenu = (act: () => Promise<unknown>) => async () => {
      await update($, isMenuOpen, () => false)
      await act()
    }
    const showsHelp = await read($, isHelpOpen)
    /** Help & shortcuts in ⋯, and ⓘ beside the add field: opens or closes the one Help panel. Opening ends reordering. */
    const toggleHelp = async () => {
      if (!showsHelp) await stopSorting()
      await update($, isHelpOpen, was => !was)
    }
    const clearedCount = await read($, cleared)
    const movedText = await read($, moved)
    // Other lists: the panel, the list it shows, and the lists from removed folders still holding open tasks.
    const panel = await read($, othersPanel)
    const shownOther = panel?.path ? await read($, otherList) : null
    const others = current.others ?? []
    const waiting = others.filter(list => list.isGone && list.open > 0)
    const setPanel = async (change: (was: OthersPanel) => OthersPanel) => {
      await update($, othersPanel, was => (was ? change(was) : was))
    }
    const freshPanel = (path: string | null): OthersPanel => ({ path, isMenuOpen: false, bar: null, toggled: [], showDone: [], isDeleting: false })
    /** Opens the panel on the lists, or on one of them. Reordering ends, as Help's opening ends it. */
    const openOthers = async (path: string | null) => {
      await stopSorting()
      await update($, othersPanel, () => freshPanel(path))
      await update($, otherList, () => null)
      if (path) await say(await loadOther($, path))
      await refreshOthers($, true)
    }
    const closeOthers = async () => {
      await update($, othersPanel, () => null)
      await update($, otherList, () => null)
    }
    const showList = (path: string) => async () => {
      await setPanel(() => freshPanel(path))
      await say(await loadOther($, path))
    }
    const backToLists = async () => {
      await setPanel(() => freshPanel(null))
      await update($, otherList, () => null)
      await refreshOthers($, true)
    }
    /** Move or Copy here from the list shown: the strip or menu closes, the bar under the field tells what came. */
    const takeHere = (what: Taking, isCopy: boolean) => async () => {
      if (!shownOther) return
      await setPanel(was => ({ ...was, bar: null, isMenuOpen: false }))
      const said = await take($, shownOther.path, what, isCopy)
      if (!/^(Moved|Copied) /.test(said)) await say(said)
    }
    const deleteShown = async () => {
      if (!shownOther) return
      const said = await trashList($, shownOther.path)
      await say(said)
      if (said.startsWith('Moved ')) await backToLists()
      else await setPanel(was => ({ ...was, isDeleting: false }))
    }
    /** ✕ on the notice: hidden until what waits changes, in any session. */
    const hideNotice = async () => {
      try {
        await $.store.set(NOTICE_KEY, waitingKey(others))
      } catch {
        // Hidden this session at least.
      }
      await update($, view, was => ({ ...was, noticeHidden: true }))
    }
    const undoMoved = async () => say(await undoMove($))
    /**
     * A tag as a button. The terminal colours it blue (`ide`): there blue means a tag and nothing else. A
     * desktop draws its own native button and leaves the label uncoloured, so there it is dim, at full
     * strength under the pointer. In the filter row an active tag ends in ✕, as a press removes it, and on
     * the desktop a thin border marks it.
     */
    const tagButton = (tag: string, key: string, isActive = false, isInFilter = false) => {
      // In the filter row a tag not chosen is light grey and a chosen one blue and bold, so the choice stands
      // out; under a task every tag is blue in the terminal.
      const isQuiet = isInFilter ? !isActive : !isTerminal
      const button = (
        <Button key={key} plain dimColor={isQuiet} onPress={toggleTag(tag)}>
          <Text size="caption" color={isTerminal && !(isInFilter && !isActive) ? TAG_COLOR : undefined} bold={isTerminal && isActive}>
            {isActive ? `#${tag} ✕` : `#${tag}`}
          </Text>
        </Button>
      )
      if (isTerminal || !isActive) return button
      return (
        // Outlined in the accent blue: the desktop's button takes no text colour, so the border marks the choice.
        <Box key={`${key}-chip`} borderStyle="single" borderColor="suggestion" paddingX={0} paddingY={0} flexShrink={0}>
          {button}
        </Box>
      )
    }
    /** A header control: ⌕ or ⋯, full strength while what it opens shows. */
    const headerToggle = (
      key: string,
      glyph: string,
      label: string,
      isOn: boolean,
      onPress: () => Promise<void>,
      hotkey?: string,
      terminalText = glyph,
    ) => {
      // The terminal: a button with its chrome, `[ 🔎 ]`, wide to press and plain to see; the accent while open.
      // With chrome its hotkey isn't drawn: Help and the footer name it.
      if (isTerminal)
        return (
          <Button key={key} label={label} hotkey={hotkey} variant={isOn ? 'primary' : undefined} onPress={onPress}>
            {terminalText}
          </Button>
        )
      // The desktop: a plain glyph at rest; while what it opens shows, its filled primary button, plain to see
      // as on (a thin outline was not).
      if (isOn)
        return (
          <Button key={key} label={label} variant="primary" hotkey={hotkey} onPress={onPress}>
            {glyph}
          </Button>
        )
      return (
        <Button key={key} label={label} plain dimColor hotkey={hotkey} onPress={onPress}>
          {glyph}
        </Button>
      )
    }
    /** Outlined triangles: light enough at body size, and they sit centred on the line. */
    const triangle = (isDown: boolean) => (isDown ? '▽' : '▷')
    /**
     * The line under a title: ▷ and the description's first line cut short, then the item's tags. Toggled
     * open, ▽ and the tags, the description whole under it. The toggle is its own button, never the title
     * or the description: a Button draws on one line.
     */
    const metaLine = (item: TodoItem, id: string) => {
      const first = firstNote(item)
      const own = tagsOf(item)
      if (first === undefined && own.length === 0) return undefined
      const isShown = first !== undefined && isOpen(item, id)
      const afterLine = first !== undefined && !isShown
      return (
        <Box key={`todo-meta-${id}`} flexDirection="column">
          {/* One line: ▷, the note's first line, the tags. Centred on the line, not top-aligned: a desktop button
              pads its label, so plain text beside it sat higher than ▷ and the tags. */}
          <Box flexDirection="row" alignItems="center">
            {first !== undefined && (
              // Pulled back on the desktop by its button inset, as every glyph button in the pane is.
              <Box flexShrink={0} marginLeft={isTerminal ? 0 : DESKTOP_BUTTON_INSET}>
                <Button key={`todo-notes-${id}`} label={isShown ? 'Hide notes' : 'Show notes'} plain dimColor onPress={toggleNotes(item, id)}>
                  {/* A space after: the gap from the text, and more to press in the terminal. */}
                  <Text size="caption">{`${triangle(isShown)} `}</Text>
                </Button>
              </Box>
            )}
            {afterLine && (
              // minWidth 0, so the line is cut at the pane's edge with its ellipsis, the tags kept. On the desktop
              // a hair lower, as centring alone left it a pixel or two above the buttons' labels (seen live).
              <Box flexShrink={1} minWidth={0} marginTop={isTerminal ? 0 : NOTE_LINE_NUDGE}>
                <Text size="caption" dimColor wrap="truncate-end">
                  {first}
                </Text>
              </Box>
            )}
            {own.length > 0 && (
              <Box
                key={`todo-tags-${id}`}
                flexDirection="row"
                gap={isTerminal ? 1 : 0}
                flexWrap="wrap"
                flexShrink={afterLine ? 0 : 1}
                // After the line, a gap; after ▽ none; at the line's start on the desktop, pulled back by the
                // button inset, so a tag's # starts in line with the title.
                marginLeft={afterLine ? (isTerminal ? 1 : 'xs') : first !== undefined || isTerminal ? 0 : DESKTOP_BUTTON_INSET}
              >
                {own.map(tag => tagButton(tag, `todo-tag-${id}-${tag}`))}
              </Box>
            )}
          </Box>
          {/* Opened, the note whole, under the line, in line with the title. */}
          {isShown && <Markdown key={`todo-note-${id}`} text={notesMarkdown(item)} dimColor />}
        </Box>
      )
    }
    /** The terminal's rule under a group's title: a dim line as wide as the pane. */
    const rule = (key: string) =>
      isTerminal ? (
        <Text key={key} dimColor wrap="truncate-end">
          {'─'.repeat(Math.max(8, e.props.bodyColumns ?? 40))}
        </Text>
      ) : Svg !== undefined ? (
        <Svg key={key} source={HAIRLINE} alt="" height={1} />
      ) : undefined
    // Where the surface draws an Svg (the desktop app), the bar is ours, so its empty track always shows;
    // the terminal, one line of heavy rules; elsewhere the surface's own Progress. The figure sits at the
    // trailing edge, on the bar's line.
    const progressLabel = `${done} of ${counted} done`
    const progressLine = () => {
      const width = Math.max(8, (e.props.bodyColumns ?? 40) - progressLabel.length - 3)
      const filled = Math.round((done / Math.max(1, counted)) * width)
      return (
        <Box flexDirection="row" justifyContent="space-between">
          <Text>
            <Text color="success">{'━'.repeat(filled)}</Text>
            <Text dimColor>{'━'.repeat(width - filled)}</Text>
          </Text>
          <Text dimColor tabular>{progressLabel}</Text>
        </Box>
      )
    }
    const progress =
      counted > 0 &&
      (isTerminal ? progressLine() : Svg !== undefined ? (
        <Box flexDirection="row" alignItems="center" gap="sm">
          {/* A column, so the bar stretches across it as it did under the header; full width, shrunk by the figure. */}
          <Box flexGrow={1} flexShrink={1} minWidth={0} width="100%" flexDirection="column">
            <Svg source={progressSvg(done / Math.max(1, counted))} alt={progressLabel} height={4} />
          </Box>
          <Box flexShrink={0}>
            <Text size="caption" dimColor tabular>{progressLabel}</Text>
          </Box>
        </Box>
      ) : (
        <Progress label="Progress" value={done} max={counted} valueText={progressLabel} color="success" />
      ))

    // With nothing current, why: the first item waiting on a question, or how many are.
    const questions = current.items.flatMap((item, i) => (item.state === '?' ? [i] : []))
    const questionNote =
      questions.length === 0 ? '' : questions.length === 1 ? ` · todo ${current.items[questions[0]!]!.id ?? '·'} has a question` : ` · ${questions.length} questions`
    const upNextAt = current.items.findIndex(item => item.state === ' ' || item.state === '/')
    // The desktop app's minimized pane: a glance, no controls (clicks may not reach it).
    if (e.props.placement === 'widget') {
      const nowItem = current.items[now]
      const upNext = current.items[upNextAt]
      return (
        <Box flexDirection="column" gap="xs">
          {current.error && <Text color="error">{current.error}</Text>}
          {nowItem ? (
            <Text weight="semibold" color="claude">
              {`${mark('*')} ${shownTitle(nowItem.text)}`}
              <Text dimColor tabular weight="regular">{idTag(nowItem)}</Text>
            </Text>
          ) : (
            <Text dimColor>{`Nothing in progress${questionNote}`}</Text>
          )}
          {upNext && (
            <Text size="caption" dimColor wrap="truncate-end">
              Next: {shownTitle(upNext.text)}
            </Text>
          )}
          {progress}
        </Box>
      )
    }

    const nowItem = current.items[now]
    const moveOld = (from: string) => async () => {
      const place = await locate($)
      // mv makes no folder: the lists folder may not be there yet.
      await makeListsDir($)
      const moved = await $.process.run(['mv', '-n', from, place.path])
      if (moved.exitCode !== 0) void $.ui.toast(`Couldn’t move it: ${moved.stderr.trim()}`)
      await refresh($, true)
    }
    const openCount = current.items.filter(item => !isClosed(item.state)).length
    /** Every tag in the list, in the order they first show; the active ones first. */
    const allTags = [...new Set(current.items.flatMap(tagsOf))]
    const offered = [...tags, ...allTags.filter(tag => !tags.includes(tag))].slice(0, MAX_TAG_CHIPS)
    // The terminal menu's inner width, in cells: its longest entry, label, gap and hint. Every label it can show.
    const menuColumns = Math.max(
      ...[sorting ? 'Stop reordering ▲▼' : 'Reorder… ▲▼', 'Collapse notes', 'Hide done ✓', `Clear done… ${closed}`, 'Open file ↗', waiting.length > 0 ? `Other lists… ${waiting.length} to review` : 'Other lists… ✓', 'Help & shortcuts ✓'].map(
        label => label.length,
      ),
    )
    /** A ⋯ menu row: the entry, then a dim hint or mark at its trailing edge. */
    const menuRow = (key: string, label: string, onPress: () => Promise<unknown>, hint?: string, hintColor?: 'success' | 'warning') => (
      <Box
        key={`${key}-row`}
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
        gap="sm"
      >
        <Button key={key} plain onPress={fromMenu(onPress)}>
          {label}
        </Button>
        {hint !== undefined && (
          <Text size="caption" dimColor={hintColor === undefined} color={hintColor} tabular>
            {hint}
          </Text>
        )}
      </Box>
    )
    /** A ✕ to close a panel or dismiss a bar: in the terminal the space before is part of the button, two cells to press. */
    const closeButton = (key: string, label: string, onPress: () => Promise<void>) => (
      <Button key={key} label={label} plain dimColor onPress={onPress}>
        {isTerminal ? ' ✕' : '✕'}
      </Button>
    )
    /** The strip a ⋯ opens in the panel: Move and Copy, bordered as a row's strip is. */
    const takeStrip = (key: string, what: Taking, noun: string, indent: number) => (
      <Box
        key={`todo-other-bar-${key}`}
        flexDirection="row"
        flexWrap="wrap"
        gap="sm"
        alignItems="center"
        alignSelf="flex-start"
        marginLeft={indent}
        marginTop={isTerminal ? 0 : 'xs'}
        marginBottom={isTerminal ? 0 : 'xs'}
        {...(isTerminal
          ? { borderStyle: 'round' as const, borderDimColor: true, paddingX: 1, columnGap: 2, rowGap: 0 }
          : { borderStyle: 'single' as const, borderColor: MENU_BORDER, paddingX: 'sm' as const, paddingY: 'xs' as const })}
      >
        <Button key={`todo-other-move-${key}`} plain onPress={takeHere(what, false)}>
          <Text size="caption">{`↓ Move ${noun}here`}</Text>
        </Button>
        <Button key={`todo-other-copy-${key}`} plain onPress={takeHere(what, true)}>
          <Text size="caption">{`⧉ Copy ${noun}here`}</Text>
        </Button>
      </Box>
    )
    const toggleBar = (key: string) => async () => {
      await setPanel(was => ({ ...was, bar: was.bar === key ? null : key, isMenuOpen: false }))
    }
    /** A ⋯ in the panel, bold in the terminal while its strip is open. */
    const moreButton = (key: string, label: string, isOpen: boolean, onPress: () => Promise<void>) => (
      <Button key={key} label={label} plain dimColor={!isOpen} onPress={onPress}>
        <Text bold={isTerminal && isOpen}>{isTerminal ? ' ⋯' : '⋯'}</Text>
      </Button>
    )
    /** The lists: each with its folder, when it changed, and what is open; the gone ones first, set apart by a rule. */
    const listsView = () => [
      <Box key="todo-others-head" flexDirection="row" justifyContent="space-between" alignItems="center">
        <Text weight="semibold" bold>Other lists</Text>
        {closeButton('todo-others-close', 'Close other lists', closeOthers)}
      </Box>,
      <Text key="todo-others-about" size="caption" dimColor wrap="wrap">
        {others.length === 0
          ? `No other lists yet. Each folder you open a session in gets its own list, kept in ${listsFolder}.`
          : `${others.length} ${others.length === 1 ? 'list' : 'lists'} in ${listsFolder}.${others.some(list => list.isGone) ? ' Folders that are gone come first.' : ''}`}
      </Text>,
      ...others.flatMap((list, n) => [
        ...(n > 0 && others[n - 1]!.isGone && !list.isGone ? [rule(`todo-others-rule-${n}`)] : []),
        <Box key={`todo-other-${n}`} flexDirection="row" justifyContent="space-between" alignItems="flex-start" gap="sm" marginTop={isTerminal ? 0 : 'xs'}>
          <Box flexDirection="column" flexShrink={1} minWidth={0}>
            <Box flexDirection="row" alignItems="center" columnGap={isTerminal ? 1 : 'xs'} flexWrap="wrap">
              <Button key={`todo-other-open-${n}`} label={`Show ${list.title}`} plain onPress={showList(list.path)}>
                {isTerminal ? `› ${list.title}` : list.title}
              </Button>
              {list.isGone && <Text size="caption" color="warning">folder gone</Text>}
            </Box>
            <Text size="caption" dimColor wrap="truncate-end">{`${placeSaid(list.folder)} · ${agoSaid(list.mtimeMs)}`}</Text>
          </Box>
          <Box flexShrink={0}>
            <Text size="caption" dimColor={list.open === 0} tabular>{list.open > 0 ? `${list.open} open` : 'nothing open'}</Text>
          </Box>
        </Box>,
      ]),
    ]
    /** One list, read-only: every task and group has ⋯ to move or copy it here; the list's own ⋯ for all of it. */
    const listView = () => {
      const other = shownOther
      /** A lock beside the list's title: it is read-only here (the line at the end says so in words). */
      const readOnlyBadge = (
        <Box key="todo-other-readonly-badge" flexShrink={0}>
          <Text size="caption" dimColor>🔒</Text>
        </Box>
      )
      const head = (title: string, isGone: boolean, open?: number) => (
        <Box key="todo-other-head" flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
          <Box flexDirection="row" alignItems="center" columnGap={isTerminal ? 1 : 'xs'} flexShrink={1} minWidth={0}>
            <Button key="todo-other-back" label="Back to other lists" plain dimColor onPress={backToLists}>
              {/* In the terminal the space after is part of the button, two cells to press. */}
              {isTerminal ? '‹ ' : '‹'}
            </Button>
            <Box flexShrink={1} minWidth={0}>
              <Text weight="semibold" bold wrap="truncate-end">
                {title}
                {!isGone && open !== undefined && <Text dimColor weight="regular" bold={false}>{` · ${open} open`}</Text>}
              </Text>
            </Box>
            {isGone && <Text size="caption" color="warning">folder gone</Text>}
            {other && readOnlyBadge}
          </Box>
          <Box flexDirection="row" gap="sm" flexShrink={0} alignItems="center">
            {other && headerToggle('todo-other-menu', '⋯', 'More for this list', panel!.isMenuOpen, async () => void (await setPanel(was => ({ ...was, isMenuOpen: !was.isMenuOpen, isDeleting: false, bar: null }))), undefined, '⋯')}
            {closeButton('todo-others-close', 'Close other lists', closeOthers)}
          </Box>
        </Box>
      )
      if (!other) return [head('Other lists', false), <Text key="todo-other-gone" size="caption" dimColor>That list is gone.</Text>]
      const openHere = other.items.filter(item => !isClosed(item.state)).length
      const closedHere = other.items.length - openHere
      const otherMenuColumns = Math.max(...[`Move open here ${openHere}`, `Copy open here ${openHere}`, 'Open file ↗', 'Delete list…'].map(label => label.length))
      const otherMenuRow = (key: string, label: string, act: () => Promise<unknown>, hint?: string) => (
        <Box key={`${key}-row`} flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
          <Button
            key={key}
            plain
            onPress={async () => {
              await setPanel(was => ({ ...was, isMenuOpen: false }))
              await act()
            }}
          >
            {label}
          </Button>
          {hint !== undefined && <Text size="caption" dimColor tabular>{hint}</Text>}
        </Box>
      )
      const parts = sections({ groups: other.groups, items: other.items } as TodoView)
      return [
        head(other.title, other.isGone, openHere),
        <Text key="todo-other-where" size="caption" dimColor wrap="truncate-end">{`${placeSaid(other.folder)}${other.isGone ? ', removed' : ''} · ${agoSaid(other.mtimeMs)}`}</Text>,
        ...(panel!.isMenuOpen
          ? [
              <Box key="todo-other-menu-block" alignSelf="flex-end" width={isTerminal ? otherMenuColumns + 4 : undefined} flexDirection="column" borderStyle="round" borderDimColor={isTerminal} borderColor={isTerminal ? undefined : MENU_BORDER} paddingX={1}>
                {openHere > 0 && otherMenuRow('todo-other-move-open', 'Move open here', takeHere({ isOpen: true }, false), String(openHere))}
                {openHere > 0 && otherMenuRow('todo-other-copy-open', 'Copy open here', takeHere({ isOpen: true }, true), String(openHere))}
                {openHere > 0 && (
                  <Box key="todo-other-menu-sep" flexDirection="column" width="100%" marginTop={isTerminal ? 0 : 'xs'} marginBottom={isTerminal ? 0 : 'xs'}>
                    {isTerminal ? <Text key="todo-other-menu-rule" dimColor>{'─'.repeat(otherMenuColumns)}</Text> : rule('todo-other-menu-rule')}
                  </Box>
                )}
                {otherMenuRow('todo-other-file', 'Open file', async () => void (await $.process.run(['open', other.path])), '↗')}
                {otherMenuRow('todo-other-delete', 'Delete list…', async () => setPanel(was => ({ ...was, isDeleting: true })))}
              </Box>,
            ]
          : []),
        ...(panel!.isDeleting
          ? [
              <Box key="todo-other-delete-ask" flexDirection="column" borderStyle="round" borderDimColor={isTerminal} paddingX={1} gap="xs">
                <Text size="caption" wrap="wrap">
                  {`Delete ${other.title}? ${other.items.length === 0 ? 'It has no tasks.' : `${openHere} open and ${closedHere} done go with it.`}`}
                </Text>
                <Text size="caption" dimColor wrap="wrap">
                  {`The file moves to the Trash.${other.isGone ? '' : ' Its folder still exists: the next session there starts an empty list.'}`}
                </Text>
                <Box flexDirection="row" gap="sm" alignItems="center">
                  <Button key="todo-other-delete-yes" onPress={deleteShown}>
                    Delete list
                  </Button>
                  <Button key="todo-other-delete-no" plain dimColor onPress={async () => setPanel(was => ({ ...was, isDeleting: false }))}>
                    Cancel
                  </Button>
                </Box>
              </Box>,
            ]
          : []),
        ...(other.items.length === 0
          ? [
              <Text key="todo-other-empty" size="caption" dimColor>Nothing in this list.</Text>,
              ...(panel!.isDeleting
                ? []
                : [
                    <Box key="todo-other-empty-delete" alignSelf="flex-end">
                      <Button key="todo-other-delete-empty" onPress={async () => setPanel(was => ({ ...was, isDeleting: true }))}>
                        Delete list…
                      </Button>
                    </Box>,
                  ]),
            ]
          : []),
        ...parts.map((part, at) => {
          const name = part.group ?? LOOSE
          // The first section open, the rest closed, so a long list stays short above your own; a press flips one.
          const isFolded = part.title !== undefined && (at > 0) !== panel!.toggled.includes(name)
          const showsClosed = panel!.showDone.includes(name)
          const closedRows = part.rows.filter(row => isClosed(row.item.state))
          const rows = showsClosed ? part.rows : part.rows.filter(row => !isClosed(row.item.state))
          const groupBar = `g:${name}`
          return (
            <Box key={`todo-other-group-${at}`} flexDirection="column" marginTop={isTerminal ? (at > 0 ? 1 : 0) : 'xs'}>
              {part.title !== undefined && (
                <Box key={`todo-other-head-${at}`} flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
                  <Box flexDirection="row" alignItems="center" flexShrink={1} minWidth={0}>
                    <Box flexShrink={0} marginLeft={isTerminal ? 0 : DESKTOP_BUTTON_INSET}>
                      <Button
                        key={`todo-other-fold-${at}`}
                        label={isFolded ? 'Open group' : 'Close group'}
                        plain
                        dimColor
                        onPress={async () =>
                          setPanel(was => ({ ...was, toggled: was.toggled.includes(name) ? was.toggled.filter(g => g !== name) : [...was.toggled, name] }))
                        }
                      >
                        {`${triangle(!isFolded)} `}
                      </Button>
                    </Box>
                    <Box flexShrink={1} minWidth={0}>
                      <Text weight="semibold" bold wrap="truncate-end">{part.title}</Text>
                    </Box>
                  </Box>
                  <Box flexDirection="row" alignItems="center" columnGap={isTerminal ? 1 : 'xs'} flexShrink={0}>
                    <Text size="caption" dimColor tabular>{`${closedRows.length}/${part.rows.length}`}</Text>
                    {moreButton(`todo-other-more-g${at}`, `Actions for group ${part.title}`, panel!.bar === groupBar, toggleBar(groupBar))}
                  </Box>
                </Box>
              )}
              {/* The same rule as the pane's own groups: on the desktop with a little space above it. */}
              {part.title !== undefined &&
                (isTerminal ? (
                  rule(`todo-other-rule-g${at}`)
                ) : (
                  <Box key={`todo-other-rule-box-g${at}`} flexDirection="column" width="100%" marginTop="xs" marginBottom={isFolded ? 0 : 'xs'}>
                    {rule(`todo-other-rule-g${at}`)}
                  </Box>
                ))}
              {panel!.bar === groupBar && takeStrip(`g${at}`, { group: name }, 'group ', 0)}
              {!isFolded &&
                rows.map(({ item, i }, n) => {
                  const key = rowKey(item, i)
                  const bar = `t:${key}`
                  const isDone = isClosed(item.state)
                  return (
                    // Spaced as the pane's own rows: a step between rows on the desktop.
                    <Box key={`todo-other-row-${key}`} flexDirection="column" marginTop={!isTerminal && n > 0 ? 'xs' : 0}>
                      <Box flexDirection="row" alignItems="flex-start" gap="sm">
                        <Box width={isTerminal ? 2 : 3} flexShrink={0}>
                          {/* Dim, unlike the pane's own glyphs, which are buttons: nothing here ticks. */}
                          <Text color={GLYPH_COLOR[item.state]} dimColor>{GLYPH[item.state]}</Text>
                        </Box>
                        <Box flexGrow={1} flexShrink={1} minWidth={0}>
                          <Text dimColor={isDone}>
                            {item.state === '-' ? <Text strikethrough>{shownTitle(item.text)}</Text> : shownTitle(item.text)}
                            <Text size="caption" dimColor tabular>{idTag(item)}</Text>
                          </Text>
                        </Box>
                        <Box flexShrink={0}>
                          {moreButton(`todo-other-more-${key}`, `Actions for todo ${item.id ?? '·'}`, panel!.bar === bar, toggleBar(bar))}
                        </Box>
                      </Box>
                      {panel!.bar === bar && takeStrip(key, { seen: [{ id: item.id, text: item.text, group: item.group }] }, '', 2)}
                    </Box>
                  )
                })}
              {!isFolded && closedRows.length > 0 && (
                <Box key={`todo-other-done-${at}`} marginLeft={isTerminal ? 2 : 0}>
                  <Button
                    key={`todo-other-show-done-${at}`}
                    plain
                    dimColor
                    onPress={async () =>
                      setPanel(was => ({ ...was, showDone: showsClosed ? was.showDone.filter(g => g !== name) : [...was.showDone, name] }))
                    }
                  >
                    <Text size="caption">{showsClosed ? `✓ ${closedRows.length} done · hide` : `✓ ${closedRows.length} done · show`}</Text>
                  </Button>
                </Box>
              )}
            </Box>
          )
        }),
        ...(other.isGone && openHere > 0
          ? [
              <Box key="todo-other-foot" flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm" marginTop={isTerminal ? 1 : 'xs'}>
                <Box flexShrink={1} minWidth={0}>
                  <Text size="caption" dimColor wrap="wrap">Its folder is gone: bring what’s open here.</Text>
                </Box>
                <Box flexShrink={0}>
                  <Button key="todo-other-take-open" variant="primary" onPress={takeHere({ isOpen: true }, false)}>
                    {`Move ${openHere} open here`}
                  </Button>
                </Box>
              </Box>,
            ]
          : []),
        <Text key="todo-other-readonly" size="caption" dimColor wrap="wrap">You can’t edit this list here, only take tasks out of it.</Text>,
      ]
    }
    return (
      <Box flexDirection="column" gap="sm">
        {/* Header: whose list it is and what is open, then ⌕ and ⋯. The engine draws no title while it is the only pane. */}
        <Box flexDirection="column" gap="xs">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
            <Box flexShrink={1} minWidth={0}>
              <Text weight="semibold" bold wrap="truncate-end">
                {current.folder ? `TODO: ${current.folder}` : 'TODO'}
                {total > 0 && <Text dimColor weight="regular" bold={false}>{` · ${openCount} open`}</Text>}
              </Text>
            </Box>
            {current.path && (
              <Box flexDirection="row" gap="sm" flexShrink={0}>
                {total > 0 &&
                  headerToggle(
                    'todo-search-open',
                    '⌕',
                    'Search',
                    showsSearch,
                    showsSearch ? closeSearch : async () => {
                      await stopSorting()
                      await update($, isSearchOpen, () => true)
                    },
                    // A desktop draws a key cap beside the button, so the terminal alone has the hotkey.
                    isTerminal ? '/' : undefined,
                    '🔎',
                  )}
                {headerToggle('todo-menu', '⋯', 'More', isMenuShown, async () => void (await update($, isMenuOpen, was => !was)), undefined, 'Options')}
              </Box>
            )}
          </Box>
          {total > 0 && progress}
        </Box>
        {current.error && <Text color="error">{current.error}</Text>}

        {/* ⋯: what acts on the list as a whole, in place under the header. Its border, the help's, the Clear question's
            and a row's strip are dim in the terminal only: dimmed, a desktop's border all but vanishes on a dark theme. */}
        {isMenuShown && current.path && (
          // As wide as its entries and under ⋯, so a hint stays near its label. The terminal sizes it in cells,
          // so its rule fits it whole, with no ellipsis.
          <Box key="todo-menu-block" alignSelf="flex-end" width={isTerminal ? menuColumns + 4 : undefined} flexDirection="column" borderStyle="round" borderDimColor={isTerminal} borderColor={isTerminal ? undefined : MENU_BORDER} paddingX={1}>
            {total > 1 && !isFiltering && menuRow('todo-sort', sorting ? 'Stop reordering' : 'Reorder…', toggleSort, '▲▼')}
            {allKeys.length > 0 && menuRow('todo-expand', isAllOpen ? 'Collapse notes' : 'Expand notes', toggleAll)}
            {closed > 0 && menuRow('todo-hide', 'Hide done', async () => void (await update($, hideDone, was => !was)), hiding ? '✓' : undefined, hiding ? 'success' : undefined)}
            {closed > 0 && menuRow('todo-clear', 'Clear done…', ask({}), String(closed))}
            {/* What acts on the list, then what is about the file and the pane. */}
            {/* A column at full width, so the desktop's rule spans the menu, as the progress bar spans the pane. */}
            <Box key="todo-menu-sep" flexDirection="column" width="100%" marginTop={isTerminal ? 0 : 'xs'} marginBottom={isTerminal ? 0 : 'xs'}>
              {isTerminal ? (
                <Text key="todo-menu-rule" dimColor>
                  {'─'.repeat(menuColumns)}
                </Text>
              ) : (
                rule('todo-menu-rule')
              )}
            </Box>
            {menuRow('todo-open', 'Open file', async () => void (await runCommand($, 'open')), '↗')}
            {/* The other folders' lists, to look at and take tasks from; how many from removed folders wait. */}
            {menuRow(
              'todo-others',
              'Other lists…',
              panel ? closeOthers : async () => openOthers(null),
              panel ? '✓' : waiting.length > 0 ? `${waiting.length} to review` : undefined,
              panel ? 'success' : waiting.length > 0 ? 'warning' : undefined,
            )}
            {/* ⓘ as beside the add field, in the column of Open file's ↗; ✓ while Help shows. */}
            {menuRow('todo-help', 'Help & shortcuts', toggleHelp, showsHelp ? '✓' : 'ⓘ', showsHelp ? 'success' : undefined)}
          </Box>
        )}

        {/* Help, opened from ⋯: short, in three groups; ✕ closes it in place. /todo help prints the whole reference. */}
        {showsHelp && (
          <Box
            key="todo-help-block"
            flexDirection="column"
            gap={isTerminal ? 1 : 'sm'}
            borderStyle="round"
            borderDimColor={isTerminal}
            borderColor={isTerminal ? undefined : MENU_BORDER}
            paddingX={1}
          >
            <Box flexDirection="row" justifyContent="space-between" alignItems="center">
              <Text weight="semibold" bold>Help & shortcuts</Text>
              <Button key="todo-help-close" label="Close help" plain dimColor onPress={async () => void (await update($, isHelpOpen, () => false))}>
                {/* In the terminal the space before is part of the button, two cells to press. */}
                {isTerminal ? ' ✕' : '✕'}
              </Button>
            </Box>
            <Box key="todo-help-add" flexDirection="column">
              <Text size="caption" dimColor>Add a task: type in the field</Text>
              {[...HELP_ADD, isTerminal ? HELP_ADD_LINES_TERMINAL : HELP_ADD_LINES].map(([typed, what]) => (
                <Box key={`todo-help-add-${typed}`} flexDirection="row">
                  <Box width={20} flexShrink={0}>
                    <Text size="caption" tabular>{typed}</Text>
                  </Box>
                  <Box flexShrink={1} minWidth={0}>
                    <Text size="caption" dimColor wrap="wrap">{what}</Text>
                  </Box>
                </Box>
              ))}
            </Box>
            <Box key="todo-help-states" flexDirection="column">
              <Text size="caption" dimColor>States</Text>
              {HELP_STATES.map((line, n) => (
                <Box key={`todo-help-states-${n}`} flexDirection="row">
                  {line.map(([state, name]) => (
                    <Box key={`todo-help-state-${stateValue(state)}`} width={12} flexShrink={0}>
                      <Text size="caption">
                        <Text color={GLYPH_COLOR[state]}>{GLYPH[state]}</Text>
                        {` ${name}`}
                      </Text>
                    </Box>
                  ))}
                </Box>
              ))}
            </Box>
            <Box key="todo-help-pane" flexDirection="column">
              <Text size="caption" dimColor>In the pane</Text>
              {[
                'Click a checkbox to tick or reset it.',
                canHover ? 'Hover a task: ▶ starts it, ⋯ sets any state or edits it.' : '⋯ on a task sets any state, or edits it.',
                isTerminal ? '▷ opens a note · #tag filters · / search' : '▷ opens a note. A #tag filters the list by it.',
                ...(canHover ? ['Hover a group’s title to rename it.'] : []),
              ].map((line, n) => (
                <Text key={`todo-help-pane-${n}`} size="caption" wrap="wrap">
                  {line}
                </Text>
              ))}
            </Box>
            <Box key="todo-help-commands" flexDirection="column">
              <Text size="caption" dimColor>Commands, by id</Text>
              {HELP_COMMANDS.map(([command, what]) => (
                <Box key={`todo-help-cmd-${command}`} flexDirection="row">
                  <Box width={20} flexShrink={0}>
                    <Text size="caption" tabular>{command}</Text>
                  </Box>
                  <Box flexShrink={1} minWidth={0}>
                    <Text size="caption" dimColor wrap="wrap">{what}</Text>
                  </Box>
                </Box>
              ))}
            </Box>
            <Box key="todo-help-foot" flexDirection="column">
              <Text size="caption" dimColor wrap="wrap">The ^12 after a title is its id; it stays as items move.</Text>
              <Text size="caption" dimColor>Every command: /todo help</Text>
            </Box>
          </Box>
        )}

        {/* Other lists, from ⋯: the other folders' lists, or one of them read-only, in the menu's border; ✕ closes it. */}
        {panel && current.path && (
          <Box
            key="todo-others-block"
            flexDirection="column"
            gap={isTerminal ? 0 : 'xs'}
            borderStyle="round"
            borderDimColor={isTerminal}
            borderColor={isTerminal ? undefined : MENU_BORDER}
            paddingX={1}
          >
            {panel.path === null ? listsView() : listView()}
          </Box>
        )}

        {/* Search and the tag filter: a panel under the header's ⌕, in the menu's border, with ✕ to close it as
            Help has. While anything narrows the list, how many match and Clear all, which keeps it open. */}
        {total > 0 && showsSearch && (
          <Box
            key="todo-search-block"
            flexDirection="column"
            gap={isTerminal ? 0 : 'xs'}
            borderStyle="round"
            borderDimColor={isTerminal}
            borderColor={isTerminal ? undefined : MENU_BORDER}
            paddingX={1}
          >
            <Box flexDirection="row" justifyContent="space-between" alignItems="center">
              <Text weight="semibold" bold>Search & filter</Text>
              <Button key="todo-search-close" label="Close search" plain dimColor onPress={closeSearch}>
                {/* In the terminal the space before is part of the button, two cells to press. */}
                {isTerminal ? ' ✕' : '✕'}
              </Button>
            </Box>
            {/* The terminal draws an empty field as dim text alone; a border shows it is one. */}
            <Box
              key="todo-search-row"
              flexDirection="row"
              alignItems="center"
              gap="xs"
              {...(isTerminal ? { borderStyle: 'round', borderDimColor: true, paddingX: 1 } : {})}
            >
              <Box flexGrow={1} flexShrink={1}>
                <Input
                  key={`todo-search-${searchCleared}`}
                  placeholder="Search tasks and notes"
                  submitLabel="Search"
                  value={searchSeed?.text ?? query}
                  onInput={async (value: string) => void (await update($, search, () => value))}
                  onSubmit={async (value: string) => void (await update($, search, () => value))}
                />
              </Box>
            </Box>
            {offered.length > 0 && (
              // Two cells between tags in the terminal, so each ✕ sits with its own tag; no blank line between wrapped rows.
              <Box
                key="todo-filter-row"
                flexDirection="row"
                columnGap={isTerminal ? 2 : 'xs'}
                rowGap={isTerminal ? 0 : 'xs'}
                flexWrap="wrap"
                alignItems="center"
              >
                <Text size="caption" dimColor>Filter:</Text>
                {offered.map(tag => tagButton(tag, tags.includes(tag) ? `todo-filter-${tag}` : `todo-offer-${tag}`, tags.includes(tag), true))}
              </Box>
            )}
            {isFiltering && (
              <Box
                key="todo-search-result"
                flexDirection="row"
                justifyContent="space-between"
                alignItems="center"
                marginTop={isTerminal ? 1 : 'xs'}
              >
                <Text size="caption" dimColor>{`${matching} of ${total} ${total === 1 ? 'task matches' : 'tasks match'}`}</Text>
                <Button key="todo-search-clear-all" label="Clear the search and the tags" plain onPress={clearSearch}>
                  <Text size="caption" color={isTerminal ? 'claude' : undefined} bold={isTerminal}>Clear all</Text>
                </Button>
              </Box>
            )}
          </Box>
        )}

        {/* Add: at the top, where a new task is thought of. Gone while reordering. */}
        {current.path && !sorting && (
          // The desktop draws a one-line field at a fixed width whatever holds it; its two-line field fills a growing
          // column (below). The placeholder is short either way, for the terminal's.
          // In the terminal a line of space after the search block, whose tags otherwise run into the field.
          <Box key="todo-add-row" flexDirection="column" width="100%" marginTop={isTerminal && showsSearch ? 1 : 0}>
            {/* The field, then ⓘ: Help, whose first section is what the field takes. Selected while Help shows, as ⌕ is. */}
            {/* At the top, by Add Task, which the desktop draws at the top of its two-line field. */}
            <Box key="todo-add-line" flexDirection="row" alignItems="flex-start" gap="sm" width="100%">
              {/* A column: in a row Box the desktop draws a two-line field at its narrow fixed width; in a growing
                  column it fills the row up to ⓘ. (A one-line field stays narrow whatever holds it.) */}
              {/* The terminal wraps a field at the pane's width unless the Box holding it has a width in cells: the
                  pane less `[ ⓘ ]` and the gap (ⓘ may take two cells), so the text wraps where the box ends. */}
              <Box
                key="todo-add-field"
                flexGrow={1}
                flexShrink={1}
                minWidth={0}
                flexDirection="column"
                {...(isTerminal ? { width: Math.max(10, (e.props.bodyColumns ?? 40) - 8) } : {})}
              >
                {/* A new key after each add empties the field. */}
                <Input
                  key={`todo-add-${added}`}
                  // The terminal draws an empty field as dim text alone, like a note; the label marks it as a field.
                  label={isTerminal ? 'Add Task' : undefined}
                  placeholder="@group New task #tag"
                  // Two lines tall: a long title wraps rather than scrolls, and Shift+Enter starts a note.
                  rows={2}
                  submitLabel="Add Task"
                  onSubmit={async (value: string) => {
                    const text = value.trim()
                    if (!text) return
                    const said = await runCommand($, `add ${text}`)
                    // Refused (no such group, a typo), the field keeps what was typed: fix it, or add the group, and send again.
                    if (!said.startsWith('Added')) return void $.ui.toast(said)
                    // Added: a new key empties the field.
                    added += 1
                    if (said.startsWith('Added group')) return
                    // The new item shows: a search or filter it wouldn't pass is cleared.
                    const body = /^(@|[<>]\^?\d)/.test(text) ? text.slice(text.split(/\s+/)[0].length).trim() : text
                    if (isFiltering && !matches({ state: ' ', text: body, notes: [] }, query, tags)) await closeSearch()
                  }}
                />
              </Box>
              {/* On the desktop a bordered button as Add Task is, the same height in both looks: the default at rest,
                  primary while Help shows. Add Task sits a little below the field's top; 0.4 of a cell above puts ⓘ
                  level with it (measured: 0.25 is 2 px high, 0.5 1 px low). The terminal's is its header toggle. */}
              <Box key="todo-add-help-box" flexShrink={0} marginTop={isTerminal ? 0 : 0.4}>
                {isTerminal ? (
                  headerToggle('todo-add-help', 'ⓘ', 'What the field takes', showsHelp, toggleHelp)
                ) : (
                  <Button key="todo-add-help" label="What the field takes" variant={showsHelp ? 'primary' : undefined} onPress={toggleHelp}>
                    ⓘ
                  </Button>
                )}
              </Box>
            </Box>
          </Box>
        )}

        {/* Lists from removed folders still holding open tasks: one line under the field, until ✕ hides it. */}
        {current.path && !panel && !sorting && waiting.length > 0 && !current.noticeHidden && (
          <Box key="todo-notice" flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
            <Box flexDirection="row" alignItems="center" columnGap={isTerminal ? 1 : 'xs'} flexWrap="wrap" flexShrink={1} minWidth={0}>
              <Text size="caption" dimColor wrap="wrap">
                {`${waiting.length === 1 ? '1 list from a removed folder has' : `${waiting.length} lists from removed folders have`} ${waiting.reduce((sum, list) => sum + list.open, 0)} open ${waiting.reduce((sum, list) => sum + list.open, 0) === 1 ? 'task' : 'tasks'} ·`}
              </Text>
              <Button key="todo-notice-review" plain onPress={async () => openOthers(waiting.length === 1 ? waiting[0]!.path : null)}>
                <Text size="caption" color={isTerminal ? 'claude' : undefined} bold>Review</Text>
              </Button>
            </Box>
            <Box flexShrink={0}>{closeButton('todo-notice-hide', 'Hide this notice', hideNotice)}</Box>
          </Box>
        )}

        {/* Reordering: what moves (tasks, or groups folded to their headings), the keys, and Done to stop. */}
        {sorting && (
          <Box key="todo-sort-bar" flexDirection="column" gap={isTerminal ? 0 : 'xs'}>
            <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
              <Box flexDirection="row" alignItems="center" columnGap={isTerminal ? 1 : 'xs'} flexWrap="wrap">
                <Text size="caption" dimColor>Reorder</Text>
                {canSortGroups ? (
                  [
                    <Button key="todo-sort-tasks" label="Reorder tasks" variant={sortsGroups ? undefined : 'primary'} onPress={setMode('tasks')}>
                      Tasks
                    </Button>,
                    <Button key="todo-sort-groups" label="Reorder groups" variant={sortsGroups ? 'primary' : undefined} onPress={setMode('groups')}>
                      Groups
                    </Button>,
                  ]
                ) : (
                  <Text size="caption" dimColor>tasks</Text>
                )}
              </Box>
              <Button key="todo-sort-done" variant="primary" onPress={toggleSort}>
                Done
              </Button>
            </Box>
            {/* The keys: the terminal hears them in the pane; the desktop's pane only in a region drawn for it,
                which takes them once clicked. */}
            {Client ? (
              <Client key="todo-sort-keys" module="./sort-keys.tsx" props={{ what: sortsGroups ? 'group' : 'task' }} width="100%" />
            ) : (
              <Text key="todo-sort-hint" size="caption" dimColor>
                {isTerminal ? '↑↓ select · Shift+↑↓ move · or ▲▼' : '▲▼ move'}
              </Text>
            )}
          </Box>
        )}

        {/* The question, asked in place: nothing is removed without an answer. */}
        {asking && !sorting && doneIn(asking.group) > 0 && (
          <Box key="todo-clear-ask" flexDirection="column" borderStyle="round" borderDimColor={isTerminal} paddingX={1} gap="xs">
            <Text size="caption">
              {`Clear ${doneIn(asking.group)} done ${doneIn(asking.group) === 1 ? 'item' : 'items'}${asking.group ? ` in ${groupName(asking.group)}` : ''}?`}
            </Text>
            <Box flexDirection="row" gap="sm" flexWrap="wrap" alignItems="center">
              <Button key="todo-clear-all" onPress={clear(asking, 0)}>
                Clear all
              </Button>
              {doneIn(asking.group) > KEEP && (
                <Button key="todo-clear-keep" plain onPress={clear(asking, KEEP)}>
                  {`Keep last ${KEEP}`}
                </Button>
              )}
              <Button key="todo-clear-cancel" plain dimColor onPress={async () => void (await update($, clearing, () => null))}>
                Cancel
              </Button>
            </Box>
          </Box>
        )}
        {clearedCount !== null && !asking && (
          <Box key="todo-undo-bar" flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
            <Text size="caption" dimColor>{`Cleared ${clearedCount} done ${clearedCount === 1 ? 'item' : 'items'}`}</Text>
            <Box flexDirection="row" gap="sm" flexShrink={0}>
              <Button key="todo-undo" plain onPress={undoClear}>
                <Text color={isTerminal ? 'claude' : undefined} bold={isTerminal}>Undo</Text>
              </Button>
              {closeButton('todo-undo-dismiss', 'Dismiss', async () => void (await update($, cleared, () => null)))}
            </Box>
          </Box>
        )}

        {/* A move or copy from another list: what came, with Undo while neither list has changed. */}
        {movedText !== null && (
          <Box key="todo-moved-bar" flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
            <Box flexShrink={1} minWidth={0}>
              <Text size="caption" dimColor wrap="wrap">{movedText}</Text>
            </Box>
            <Box flexDirection="row" gap="sm" flexShrink={0}>
              <Button key="todo-moved-undo" plain onPress={undoMoved}>
                <Text color={isTerminal ? 'claude' : undefined} bold={isTerminal}>Undo</Text>
              </Button>
              {closeButton('todo-moved-dismiss', 'Dismiss', async () => void (await update($, moved, () => null)))}
            </Box>
          </Box>
        )}

        {/* What is being worked on now; search and filter leave it be. */}
        {/* While reordering the current task shows in its group alone, so the rows are all there is. */}
        {nowItem && !sorting && (
          <Box key="todo-now" flexDirection="column" borderStyle="round" borderColor="claude" paddingX={1}>
            <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
              {/* Its group beside NOW; a long one is cut, not the title. */}
              <Box flexShrink={1} minWidth={0}>
                <Text size="caption" color="claude" weight="semibold" bold={isTerminal} wrap="truncate-end">
                  NOW
                  {nowItem.group !== undefined && ` · ${nowItem.group}`}
                </Text>
              </Box>
              {/* ⋯ for the other states and ✎ Edit, as a row has; Done stays the one-press way out. */}
              <Box flexShrink={0} flexDirection="row" alignItems="center" columnGap={isTerminal ? 1 : 'xs'}>
                <Button key="todo-more-now" label="More" plain dimColor={openRow !== 'now'} onPress={setToolbar(openRow === 'now' ? null : 'now')}>
                  <Text bold={isTerminal && openRow === 'now'}>{isTerminal ? ' ⋯' : '⋯'}</Text>
                </Button>
                <Button key="todo-now-done" variant="primary" onPress={set(now, () => 'x')}>
                  Done
                </Button>
              </Box>
            </Box>
            <Text weight="semibold" bold={isTerminal}>
              {shownTitle(nowItem.text)}
              <Text size="caption" dimColor tabular weight="regular" bold={false}>{idTag(nowItem)}</Text>
            </Text>
            {openRow === 'now' && actionStrip(nowItem, now, 'now', ['x'])}
            {metaLine(nowItem, 'now')}
          </Box>
        )}

        {!nowItem && !sorting && total > 0 && (questions.length > 0 || upNextAt >= 0) && (
          <Box key="todo-now-none" flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
            <Box flexShrink={1} minWidth={0}>
              <Text size="caption" dimColor wrap="truncate-end">{`Nothing in progress${questionNote}`}</Text>
            </Box>
            {upNextAt >= 0 && (
              <Box flexShrink={0}>
                <Button key="todo-start-next" plain onPress={set(upNextAt, () => '*')}>
                  <Text size="caption" color={isTerminal ? 'claude' : undefined} bold={isTerminal}>Start next</Text>
                </Button>
              </Box>
            )}
          </Box>
        )}

        {current.path && total === 0 && !current.error && (
          <Box key="todo-empty" flexDirection="column" gap="xs">
            <Text weight="semibold" bold>No tasks yet</Text>
            <Text size="caption" dimColor wrap="wrap">Add one above, or ask Claude: “add a todo to check the release notes”.</Text>
            {current.oldLists && (
              <Box flexDirection="column" gap="xs">
                <Text size="caption" dimColor>Found lists from 0.7, kept per branch:</Text>
                {current.oldLists.slice(0, 5).map(path => (
                  <Button key={`todo-old-${path}`} plain onPress={moveOld(path)}>
                    <Text size="caption" color={isTerminal ? 'claude' : undefined}>{`↘ Move ${baseName(path).replace(/\.md$/, '').replaceAll('__', '/')} here`}</Text>
                  </Button>
                ))}
              </Box>
            )}
          </Box>
        )}

        {sections(current).map((section, at) => {
          // Names the group by its place, not its name, so a long heading makes no long key.
          const place = section.group === undefined || section.group === LOOSE ? 'loose' : String(current.groups.indexOf(section.group))
          // Hover reveals hang on keyed Boxes, never on a hover scope: the desktop app draws a reveal under a
          // hovered keyed Box, but none by scope (checked live, Claude.app 18.57950).
          const headKey = `todo-head-${place}`
          const shown = section.rows.filter(row => shows(row.item))
          // Above the first heading there is no title to say "No match" beside.
          if (isFiltering && section.title === undefined && shown.length === 0) return undefined
          const visible = shown.filter(row => !(hiding && !sorting && isClosed(row.item.state)))
          const hidden = shown.length - visible.length
          // Search and sorting open every group while on: a match or a move is never out of sight.
          const canFold = section.group !== undefined && !isFiltering && !sorting
          // Reordering groups, each is its heading alone: a move is one line, easy to follow. The folds kept stay.
          const isFolded = (canFold && folded.has(section.group!)) || (sortsGroups && section.title !== undefined)
          const isHeadPicked = sortsGroups && picked === `group:${section.group}`
          return (
            // A line above each group in the terminal; on the desktop a step, to part it from the one above.
            <Box key={`todo-group-${section.group === LOOSE ? 'ungrouped' : section.title ?? ''}`} flexDirection="column" marginTop={isTerminal ? 1 : at > 0 ? 'sm' : 0}>
              {section.title !== undefined && (
                <Box key={`${headKey}-block`} flexDirection="column" marginBottom={isFolded || isTerminal ? 0 : 'xs'}>
                  <Box
                    flexDirection="row"
                    justifyContent="space-between"
                    alignItems="center"
                    gap="sm"
                    key={headKey}
                    {...(isHeadPicked ? { backgroundColor: isTerminal ? PICKED_TERMINAL : PICKED_TINT } : {})}
                  >
                    <Box flexDirection="row" alignItems="flex-start" flexShrink={1} minWidth={0}>
                      {/* The triangle alone is the button: a Button draws on one line, a long title wraps.
                          Pulled back on the desktop, so it lines up with the glyphs below. */}
                      <Box flexShrink={0} marginLeft={isTerminal ? 0 : DESKTOP_BUTTON_INSET}>
                        {canFold ? (
                          <Button key={`todo-fold-${place}`} label={isFolded ? 'Unfold group' : 'Fold group'} plain dimColor onPress={fold(section.group!, !isFolded)}>
                            {/* A space after: the gap from the title, and more to press in the terminal. */}
                            <Text>{`${triangle(!isFolded)} `}</Text>
                          </Button>
                        ) : (
                          // Held open: the same triangle, still, so the title doesn't move.
                          <Text dimColor>{`${triangle(true)} `}</Text>
                        )}
                      </Box>
                      <Box flexShrink={1} minWidth={0}>
                        <Text weight="semibold" bold={isTerminal}>
                          {section.title}
                        </Text>
                      </Box>
                    </Box>
                    <Box flexDirection="row" gap="sm" flexShrink={0} alignItems="center">
                      {/* On hover, as Clear done: ✎ Rename puts the title in the prompt box. Ungrouped has no title to change. */}
                      {canHover && !sorting && section.group !== LOOSE && (
                        <Box flexShrink={0} display="none" hover={{ display: 'flex' }}>
                          <Button key={`todo-rename-group-${section.title}`} label="Rename group" plain dimColor onPress={renameGroup(section.group!)}>
                            <Text size="caption">✎ Rename</Text>
                          </Button>
                        </Box>
                      )}
                      {canHover && !sorting && !isFiltering && doneIn(section.group) > 0 && (
                        <Box flexShrink={0} display="none" hover={{ display: 'flex' }}>
                          <Button key={section.group === LOOSE ? 'todo-clear-ungrouped' : `todo-clear-group-${section.title}`} plain dimColor onPress={ask({ group: section.group })}>
                            <Text size="caption">Clear done</Text>
                          </Button>
                        </Box>
                      )}
                      <Text key={`todo-sub-${place}`} size="caption" dimColor tabular>
                        {groupCount(section.rows, shown)}
                      </Text>
                      {/* Reordering: the whole group moves, in line with the rows' arrows. Ungrouped stays first. */}
                      {sortsGroups && section.group !== LOOSE && (
                        <Box flexDirection="row" gap={isTerminal ? 0 : 'xs'} flexShrink={0}>
                          <Button key={`todo-group-up-${section.title}`} label="Move group up" plain dimColor={!isHeadPicked && current.groups.indexOf(section.group!) === 0} onPress={moveGroupBy(section.group!, -1)}>
                            {arrow('▲', isHeadPicked)}
                          </Button>
                          <Button key={`todo-group-down-${section.title}`} label="Move group down" plain dimColor={!isHeadPicked && current.groups.indexOf(section.group!) === current.groups.length - 1} onPress={moveGroupBy(section.group!, 1)}>
                            {arrow('▼', isHeadPicked)}
                          </Button>
                        </Box>
                      )}
                    </Box>
                  </Box>
                  {/* On the desktop a little space between the title and its rule; the terminal's sits on the next line. */}
                  {isTerminal ? (
                    rule(`todo-rule-${place}`)
                  ) : (
                    <Box key={`todo-rule-box-${place}`} flexDirection="column" width="100%" marginTop="xs">
                      {rule(`todo-rule-${place}`)}
                    </Box>
                  )}
                </Box>
              )}
              {!isFolded &&
                visible.map(({ item, i }, n) => {
                const key = rowKey(item, i)
                const isDone = isClosed(item.state)
                const isSkipped = item.state === '-'
                // The current item also shows in the NOW card; here it keeps its place, in the accent colour.
                const isNow = item.state === '*'
                const isBarOpen = !sorting && openRow === key
                const isPicked = sorting && !sortsGroups && picked === `task:${key}`
                return (
                  // Two columns, then the trailing controls: the glyph, then the text, whose wrapped lines stay clear of it.
                  // On the desktop the row tints under the pointer, tying ▶ ⋯ at its end to its title on a wide pane.
                  <Box
                    key={`todo-row-${key}`}
                    flexDirection="column"
                    marginTop={!isTerminal && n > 0 ? 'xs' : 0}
                    {...(isPicked ? { backgroundColor: isTerminal ? PICKED_TERMINAL : PICKED_TINT } : canHover ? { hover: { backgroundColor: HOVER_TINT } } : {})}
                  >
                    <Box flexDirection="row" alignItems="flex-start">
                      {/* The glyph's button pulled back by the desktop's inset, in line with the text above. */}
                      {/* Two cells in the terminal; three on the desktop, whose native button pads its label and clips it in less. */}
                      <Box width={isTerminal ? 2 : 3} flexShrink={0} marginLeft={isTerminal ? 0 : DESKTOP_BUTTON_INSET}>
                        <Button key={`todo-${key}`} plain dimColor={isDone && item.state !== 'x'} onPress={set(i, state => TICK[state])}>
                          {/* In the terminal the space after is part of the button, so the glyph is two cells to press. */}
                          <Text color={GLYPH_COLOR[item.state]}>{isTerminal ? `${GLYPH[item.state]} ` : GLYPH[item.state]}</Text>
                        </Button>
                      </Box>
                      {/* minWidth 0: else a one-line description holds the column at its full length. */}
                      <Box flexGrow={1} flexShrink={1} minWidth={0} flexDirection="column">
                        <Text dimColor={isDone} color={isNow ? 'claude' : undefined} weight={isNow ? 'semibold' : undefined} bold={isTerminal && isNow}>
                          {isSkipped ? <Text strikethrough>{shownTitle(item.text)}</Text> : shownTitle(item.text)}
                          <Text size="caption" dimColor tabular weight="regular" bold={false}>{idTag(item)}</Text>
                        </Text>
                        {/* While reordering, one line a task: no note, no tags. */}
                        {!sorting && metaLine(item, key)}
                      </Box>
                      {sorting && (
                        // In the terminal each arrow is two cells, its space before it part of the button, as ⋯ is.
                        <Box flexDirection="row" gap={isTerminal ? 0 : 'xs'} flexShrink={0}>
                          <Button key={`todo-up-${key}`} label="Move up" plain dimColor={!isPicked && i === 0} onPress={move(i, -1)}>
                            {arrow('▲', isPicked)}
                          </Button>
                          <Button key={`todo-down-${key}`} label="Move down" plain dimColor={!isPicked && i === total - 1} onPress={move(i, 1)}>
                            {arrow('▼', isPicked)}
                          </Button>
                        </Box>
                      )}
                      {!sorting && (
                        // Desktop: ▶ and ⋯ on hover, ⋯ kept while its strip is open. Elsewhere ⋯ always.
                        <Box
                          flexShrink={0}
                          flexDirection="row"
                          gap="xs"
                          height={1}
                          {...(canHover && !isBarOpen ? { display: 'none' as const, hover: { display: 'flex' as const } } : {})}
                        >
                          {canHover && !isBarOpen && item.state !== '*' && (
                            <Button key={`todo-start-${key}`} label="Start" plain dimColor onPress={set(i, () => '*')}>
                              ▶
                            </Button>
                          )}
                          <Button key={`todo-more-${key}`} label="More" plain dimColor={!isBarOpen} onPress={setToolbar(isBarOpen ? null : key)}>
                            {/* In the terminal the space before is part of the button, two cells to press. */}
                            <Text bold={isTerminal && isBarOpen}>{isTerminal ? ' ⋯' : '⋯'}</Text>
                          </Button>
                        </Box>
                      )}
                    </Box>
                    {isBarOpen && actionStrip(item, i, key)}
                  </Box>
                )
              })}
              {!isFolded && hidden > 0 && (
                <Box key={`todo-hidden-${place}`} marginLeft={isTerminal ? 2 : 0}>
                  <Button key={`todo-show-done-${place}`} plain dimColor onPress={async () => void (await update($, hideDone, () => false))}>
                    <Text size="caption">{`✓ ${hidden} done · show`}</Text>
                  </Button>
                </Box>
              )}
            </Box>
          )
        })}

        {/* The note under the list: a line of space above it, and NOTE: so it reads apart from the last row. */}
        <Box key="todo-note-line" marginTop={isTerminal ? 1 : 'sm'}>
          <Text size="caption" dimColor>
            {`NOTE: ${
              sorting
                ? sortsGroups
                  ? 'Groups show as their headings while reordering them; Ungrouped stays first.'
                  : '▲ ▼ move a task one place, into the next group at an edge.'
                : canHover
                ? 'Click a checkbox to tick/reset it. Hover a task for ▶ (Start) or ⋯ (More).'
                : 'Click a checkbox to tick/reset it. ⋯ (More) on a task for its actions; / to search.'
            }`}
          </Text>
        </Box>
      </Box>
    )
  })
}
