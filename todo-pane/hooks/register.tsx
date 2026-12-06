import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ClearScope, Collapsed, TodoItem, TodoState, TodoView } from '../types'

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
  shape: 'view-3',
})
/** While on, each row shows ▲ ▼ in place of its other controls. */
const isSorting = atom({ plugin: 'todo-pane', key: 'isSorting' } as const, false)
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
/** The desktop's gap above an item's tag line, in lines of its code font: a little less than `xs`. */
const TAG_LINE_GAP = 0.15

const ITEM = /^- \[([ xX*/?-])\] ?(.*)$/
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

/** A 6px bar as wide as its slot: a grey track that reads on light and dark, the done part green. */
function progressSvg(fraction: number): string {
  const fill = Math.round(Math.min(1, Math.max(0, fraction)) * 400)
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="6" viewBox="0 0 400 6" preserveAspectRatio="none">' +
    '<rect width="400" height="6" rx="3" fill="rgba(128,128,128,0.3)"/>' +
    (fill > 0 ? `<rect width="${fill}" height="6" rx="3" fill="#34C759"/>` : '') +
    '</svg>'
  )
}

const GLYPH: Record<TodoState, string> = { ' ': '⬜', '*': '▶️', '/': '⏸️', '?': '❓', x: '✅', '-': '⏭️' }
/** Each state's name, as toasts and help say it. */
const STATE_NAME: Record<TodoState, string> = { ' ': 'To do', '*': 'Current', '/': 'Half-done', '?': 'Question', x: 'Done', '-': 'Skipped' }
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
  for (const [n, line] of text.replace(/\s+$/, '').split(/\r?\n/).entries()) {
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
      const item: TodoItem = { state, text: found[2], notes: [], group }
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
  return { preamble, groups, intros, items, lineOf }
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

/** The group an `@word` names: the first whose name starts with it, else contains it. */
function findGroup(doc: Doc, word: string): string | undefined {
  const w = word.toLowerCase()
  return doc.groups.find(g => g.toLowerCase().startsWith(w)) ?? doc.groups.find(g => g.toLowerCase().includes(w))
}

function format(doc: Doc): string {
  const lines = [...doc.preamble]
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  if (lines.length > 0) lines.push('')
  const write = (item: TodoItem) => {
    lines.push(`- [${item.state}] ${item.text}`)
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
    '`## Name` headings group items; `#tag` in an item tags it.',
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
  if (q && ![item.text, ...item.notes].join('\n').toLowerCase().includes(q)) return false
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
// Reading and changing it
// -----------------------------------------------------------------------------

/** Bumped after each add from the pane's field, so it is drawn empty again. */
let added = 0
/** Bumped when ✕ clears the search field, so it is drawn empty again. */
let searchCleared = 0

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

/** Reads the list when its file changed, or always with `force`. */
async function refresh($: EngineInterface, force = false): Promise<void> {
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
    await update($, view, () => ({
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
      const kept = strings(held.value).filter(g => g !== group && live.includes(g))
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

/** Reads the file as it is now, changes it, writes it back and redraws. */
async function change($: EngineInterface, edit: (doc: Doc) => string | void): Promise<string> {
  try {
    const place = await locate($)
    const exists = await $.fs.exists(place.path)
    const doc: Doc = exists
      ? parse(await $.fs.read(place.path))
      : { preamble: header(place), groups: [], intros: {}, items: [] }
    const problem = edit(doc)
    if (problem) {
      // The file may have changed under the view: show it as it is.
      await refresh($)
      return problem
    }
    sortByGroup(doc)
    await $.fs.write(place.path, format(doc))
    await refresh($, true)
    return ''
  } catch (error) {
    return `Couldn’t change the list: ${error}`
  }
}

/** An item as the pane last drew it: what an action pressed or a number typed meant. */
type Seen = { text: string; group?: string }

/**
 * Where the item drawn at `i` as `seen` is in the file now. The file may have changed since the draw
 * (Claude, an editor, another session), so a number alone could name another item. Still at `i`,
 * else the one item with its text in its group, else the one with its text anywhere. A string says
 * why not: gone, or there more than once. Without `seen`, `i` as it is.
 */
function pick(doc: Doc, i: number, seen: Seen | undefined): number | string {
  if (!seen) return i >= 0 && i < doc.items.length ? i : `No item ${i + 1}.`
  const isIt = (item: TodoItem | undefined, inGroup: boolean) =>
    item !== undefined && item.text === seen.text && (!inGroup || item.group === seen.group)
  if (isIt(doc.items[i], true)) return i
  for (const inGroup of [true, false]) {
    const found = doc.items.flatMap((item, n) => (isIt(item, inGroup) ? [n] : []))
    if (found.length === 1) return found[0]
    if (found.length > 1) break
  }
  return `The list changed: “${seen.text}” is gone or there more than once now. Nothing was changed.`
}

/**
 * As `change`, for an edit that only sets states: it rewrites the state character on each line whose
 * item changed, and leaves every other byte of the file as written (blank lines, repeated headings,
 * code blocks, line endings). `change` writes the whole list back in its own format.
 */
async function changeStates($: EngineInterface, edit: (doc: Doc) => string | void): Promise<string> {
  try {
    const place = await locate($)
    if (!(await $.fs.exists(place.path))) return change($, edit)
    const text = await $.fs.read(place.path)
    const doc = parse(text)
    const before = doc.items.map(item => item.state)
    const problem = edit(doc)
    if (problem) {
      await refresh($)
      return problem
    }
    // Split on \n alone: a \r stays at its line's end, so joining gives the file back byte for byte.
    const lines = text.split('\n')
    for (const [i, item] of doc.items.entries()) {
      if (item.state === before[i]) continue
      const n = doc.lineOf?.get(item)
      if (n === undefined || !ITEM.test(lines[n].replace(/\r$/, ''))) throw new Error(`line of “${item.text}” not found`)
      lines[n] = `${lines[n].slice(0, 3)}${item.state}${lines[n].slice(4)}`
    }
    await $.fs.write(place.path, lines.join('\n'))
    await refresh($, true)
    return ''
  } catch (error) {
    return `Couldn’t change the list: ${error}`
  }
}

/**
 * As `change`, for an edit made to the file's lines themselves: `edit` gets the parsed list and the
 * lines (each `\r` kept at its line's end) and changes only the lines it means to; every other byte
 * stays as written.
 */
async function changeLines($: EngineInterface, edit: (doc: Doc, lines: string[]) => string | void): Promise<string> {
  try {
    const place = await locate($)
    const text = (await $.fs.exists(place.path)) ? await $.fs.read(place.path) : ''
    const doc = parse(text)
    const lines = text.split('\n')
    const problem = edit(doc, lines)
    if (problem) {
      await refresh($)
      return problem
    }
    await $.fs.write(place.path, lines.join('\n'))
    await refresh($, true)
    return ''
  } catch (error) {
    return `Couldn’t change the list: ${error}`
  }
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

/** One current item at a time: starting one makes the old one half-done. */
function setState(item: TodoItem, state: TodoState, doc: Doc) {
  if (state === '*') for (const other of doc.items) if (other !== item && other.state === '*') other.state = '/'
  item.state = state
}

/**
 * Removes done and skipped items, in one group or everywhere, keeping the `keep` lowest in the list
 * (the latest finished, as the list runs). A group emptied by this goes too; a group
 * that was empty already stays. Returns how many were removed.
 */
function clearDone(doc: Doc, group: string | undefined, keep: number): number {
  const inScope = (item: TodoItem) => isClosed(item.state) && (group === undefined || item.group === group)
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
  '/todo add [@group] <text> add at the end of a group, the last one by default (add! puts it on top)',
  '/todo group <name>        add a group',
  '/todo start <n>           make it current (the current one becomes half-done); also /todo * <n>',
  '/todo half|ask|done|skip|reset <n> [<n>…]  set the state of one or more; also / ? x - o',
  '/todo mv <n> <to>|@group  move it to a place (priority) or to the end of a group',
  '/todo edit <n> <text>     rename it',
  '/todo append <n> <text>   add to the end of its title (a #tag it has already is left out)',
  '/todo note <n> <text>     add a line to its description',
  '/todo rm <n>              remove it',
  '/todo clear [@group] [keep <n>]  remove done and skipped items (a group left empty goes too)',
  '/todo open | path         open the file, or show where it is',
].join('\n')

async function runCommand($: EngineInterface, args: string): Promise<string> {
  const [verb = '', ...rest] = args.trim().split(/\s+/).filter(Boolean)
  const text = args.trim().slice(verb.length).trim()
  const index = (s: string | undefined, doc: Doc) => {
    const n = Number(s)
    return Number.isInteger(n) && n >= 1 && n <= doc.items.length ? n - 1 : -1
  }
  // Numbers are read off the pane: item n is the one it showed as n, wherever that is in the file now.
  const shown = await read($, view)
  const numbered = (s: string | undefined, doc: Doc): number | string => {
    const n = Number(s)
    if (!Number.isInteger(n) || n < 1) return `No item ${s ?? ''}.`
    return pick(doc, n - 1, shown.path ? shown.items[n - 1] : undefined)
  }
  const noGroup = (word: string, doc: Doc) => `No group "${word}". Groups: ${doc.groups.join(', ') || 'none'}.`
  const states: Record<string, TodoState> = {
    start: '*', half: '/', ask: '?', done: 'x', skip: '-', reset: ' ',
    '*': '*', '/': '/', '?': '?', x: 'x', X: 'x', '-': '-', o: ' ',
  }

  switch (verb) {
    case '':
      await $.ui.open({ id: PANE, title: TITLE })
      await refresh($, true)
      return 'TODO pane opened.'
    case 'add':
    case 'add!': {
      const named = rest[0]?.startsWith('@') ? rest[0].slice(1) : undefined
      const body = named !== undefined ? text.slice(rest[0].length).trim() : text
      if (!body) return 'Usage: /todo add [@group] <text>'
      let into: string | undefined
      const said = await change($, doc => {
        into = named !== undefined ? findGroup(doc, named) : doc.groups[doc.groups.length - 1]
        if (named !== undefined && !into) return noGroup(named, doc)
        const item: TodoItem = { state: ' ', text: body, notes: [], group: into }
        verb === 'add!' ? doc.items.unshift(item) : doc.items.push(item)
      })
      return said || `Added${into ? ` to ${into}` : ''}: ${body}`
    }
    case 'group': {
      if (!text) return 'Usage: /todo group <name>'
      const said = await change($, doc => {
        if (doc.groups.includes(text)) return `There is a group "${text}" already.`
        doc.groups.push(text)
        doc.intros[text] = []
      })
      return said || `Added group: ${text}`
    }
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
      if (rest.length === 0) return `Usage: /todo ${verb} <n> [<n>…]`
      if (to === '*' && rest.length > 1) return 'Only one item can be current: /todo start <n>'
      const names: string[] = []
      const said = await changeStates($, doc => {
        const picked: number[] = []
        for (const word of rest) {
          const i = numbered(word, doc)
          if (typeof i === 'string') return i
          if (!picked.includes(i)) picked.push(i)
        }
        for (const i of picked) {
          names.push(`${i + 1}. ${doc.items[i]!.text}`)
          setState(doc.items[i]!, to, doc)
        }
      })
      return said || `${STATE_NAME[to]}: ${names.join(' · ')}`
    }
    case 'mv': {
      const said = await change($, doc => {
        const from = numbered(rest[0], doc)
        if (typeof from === 'string') return rest[0] && Number(rest[0]) >= 1 ? from : 'Usage: /todo mv <n> <to>|@group'
        if (rest[1]?.startsWith('@')) {
          const group = findGroup(doc, rest[1].slice(1))
          if (!group) return noGroup(rest[1].slice(1), doc)
          const [item] = doc.items.splice(from, 1)
          doc.items.push({ ...item, group })
          return
        }
        const to = index(rest[1], doc)
        if (to < 0) return 'Usage: /todo mv <n> <to>|@group'
        const [item] = doc.items.splice(from, 1)
        // It joins the group of the item whose place it takes.
        const target = doc.items[Math.min(to, doc.items.length - 1)]
        doc.items.splice(to, 0, { ...item, group: target ? target.group : item.group })
      })
      return said || `Moved ${rest[0]} to ${rest[1]}.`
    }
    case 'edit': {
      const said = await change($, doc => {
        const i = numbered(rest[0], doc)
        const name = text.slice((rest[0] ?? '').length).trim()
        if (!name || (typeof i === 'string' && !(Number(rest[0]) >= 1))) return 'Usage: /todo edit <n> <text>'
        if (typeof i === 'string') return i
        doc.items[i].text = name
      })
      return said || `Renamed ${rest[0]}.`
    }
    case 'append':
    case 'note': {
      // Each changes one line, or adds one, and leaves the rest of the file as written.
      const usage = `Usage: /todo ${verb} <n> <text>`
      const extra = text.slice((rest[0] ?? '').length).trim()
      if (!extra || !(Number(rest[0]) >= 1)) return usage
      let title = ''
      let at = 0
      let added = ''
      let skipped: string[] = []
      const said = await changeLines($, (doc, lines) => {
        const i = numbered(rest[0], doc)
        if (typeof i === 'string') return i
        const item = doc.items[i]
        const n = doc.lineOf?.get(item)
        if (n === undefined || !ITEM.test(lines[n].replace(/\r$/, ''))) throw new Error(`line of “${item.text}” not found`)
        at = i
        ;({ kept: added, skipped } = newWords(extra, item))
        if (!added) return `${i + 1}. ${item.text} has ${skipped.join(' ')} already. Nothing was changed.`
        const cr = lines[n].endsWith('\r') ? '\r' : ''
        if (verb === 'append') {
          const line = lines[n].slice(0, lines[n].length - cr.length).replace(/\s+$/, '')
          lines[n] = `${line} ${added}${cr}`
          title = ITEM.exec(line)![2] + ` ${added}`
          return
        }
        // After its last note line, indented as its first one is (two spaces when it has none).
        title = item.text
        const first = item.notes.find(note => note.trim() !== '')
        const indent = first === undefined ? '  ' : /^\s*/.exec(first)![0]
        lines.splice(n + item.notes.length + 1, 0, `${indent}${added}${cr}`)
      })
      if (said) return said
      const left = skipped.length > 0 ? ` (it had ${skipped.join(' ')} already)` : ''
      return verb === 'append' ? `Appended to ${at + 1}. ${title}${left}` : `Noted under ${at + 1}. ${title}: ${added}${left}`
    }
    case 'rm': {
      let title = ''
      let at = 0
      const said = await change($, doc => {
        const i = numbered(rest[0], doc)
        if (typeof i === 'string') return i
        title = doc.items[i].text
        at = i
        doc.items.splice(i, 1)
      })
      return said || `Removed ${at + 1}. ${title}`
    }
    case 'clear': {
      let removed = 0
      let scope: string | undefined
      const said = await change($, doc => {
        const named = rest.find(word => word.startsWith('@'))
        if (named) {
          scope = findGroup(doc, named.slice(1))
          if (!scope) return noGroup(named.slice(1), doc)
        }
        const at = rest.indexOf('keep')
        const keep = at >= 0 ? Number(rest[at + 1]) : 0
        if (!Number.isInteger(keep) || keep < 0) return 'Usage: /todo clear [@group] [keep <n>]'
        removed = clearDone(doc, scope, keep)
        if (removed === 0) return `Nothing done to clear${scope ? ` in ${scope}` : ''}.`
      })
      return said || `Cleared ${removed} done${scope ? ` in ${scope}` : ''}.`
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
    case 'path':
      return (await locate($)).path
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

/** Names an item across moves and renumbering: its group and its text. */
const noteKey = (item: TodoItem, isCard: boolean) => `${isCard ? 'now' : 'list'}\u0000${item.group ?? ''}\u0000${item.text}`

type Row = { item: TodoItem; i: number }
/** The pane's sections: ungrouped items (if any), then each group, items numbered as in the file. */
function sections(current: TodoView): { title?: string; rows: Row[] }[] {
  const rows = current.items.map((item, i) => ({ item, i }))
  const loose = rows.filter(row => row.item.group === undefined)
  return [
    ...(loose.length > 0 ? [{ rows: loose }] : []),
    ...current.groups.map(title => ({ title, rows: rows.filter(row => row.item.group === title) })),
  ]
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

  // A look at the end of each turn too, for what the watch or the timer missed.
  on('classic.Stop', async ($, e, next) => {
    await refresh($)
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
            'Read it when the user asks about their tasks or progress. Edit it when the user asks you to add, change, tick or reorder items; keep the format and everything you do not change as it is.',
            'When you work on items from this list, keep it current as you go: mark the item you start `[*]`, tick it `[x]` when it is done (`[/]` if left half-done), and add short notes for what you found, as each step finishes rather than only at the end.',
          ].join('\n'),
        },
      ],
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    // Focus is a prop, so taking it redraws: one look at the file then, for an edit made elsewhere.
    // After this draw, not during it: a draw may read state but not write it.
    if (e.props.isFocused && !wasFocused) $.clock.after(0, () => void refresh($))
    wasFocused = e.props.isFocused === true
    const elements = $.ui.resolve(e)
    const { Box, Text, Button, Input, Progress, Markdown } = elements
    // The terminal's table lists Svg too, but draws none there.
    const Svg = e.surface !== 'terminal' && 'Svg' in elements ? elements.Svg : undefined
    const isTerminal = e.surface === 'terminal'
    const current = await read($, view)
    const total = current.items.length
    const done = current.items.filter(item => item.state === 'x').length
    const closed = current.items.filter(item => isClosed(item.state)).length
    // Skipped items leave the count: progress is done out of what is still meant to be done.
    const counted = total - current.items.filter(item => item.state === '-').length
    const now = current.items.findIndex(item => item.state === '*')
    // Each press carries the item as drawn, and finds it in the file as it is now.
    const seenAt = (i: number): Seen | undefined => current.items[i] && { text: current.items[i].text, group: current.items[i].group }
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
    const query = await read($, search)
    const tags = await read($, filter)
    const isFiltering = query.trim() !== '' || tags.length > 0
    // The field shows when ⌕ Search opened it, or while a search or filter is on.
    const showsSearch = (await read($, isSearchOpen)) || query !== '' || tags.length > 0
    /** Closing the field ends the search and the filter with it: nothing filters out of sight. */
    const closeSearch = async () => {
      searchCleared += 1
      await update($, search, () => '')
      await update($, filter, () => [])
      await update($, isSearchOpen, () => false)
    }
    const shows = (item: TodoItem) => !isFiltering || matches(item, query, tags)
    // Moving in a partial view is ambiguous: no sorting while filtered.
    const sorting = (await read($, isSorting)) && total > 1 && !isFiltering
    const toggleSort = async () => {
      await update($, isSorting, wasSorting => !wasSorting)
      await update($, clearing, () => null)
    }
    const hiding = await read($, hideDone)
    const asking = await read($, clearing)
    const doneIn = (group: string | undefined) =>
      current.items.filter(item => isClosed(item.state) && (group === undefined || item.group === group)).length
    const foldedNow = await read($, collapsed)
    const folded = new Set(foldedNow?.path === current.path ? foldedNow.groups : [])
    const fold = (group: string, isFolded: boolean) => async () => {
      if (current.path) await setCollapsed($, current.path, group, isFolded)
    }
    /**
     * A group's summary, under its title. Searching, how many of its items match, then the matches'
     * statuses in brackets; else the done count of those not skipped, then the other statuses.
     */
    const subtitle = (rows: Row[], shown: Row[], hidden: number) => {
      if (rows.length === 0) return 'Empty'
      const items = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`
      if (shown.length === 0) return `No match here · ${items(rows.length)}`
      const count = (state: TodoState) => shown.filter(row => row.item.state === state).length
      const done = count('x')
      const statuses = [
        ...(isFiltering && done > 0 ? [`${done} done`] : []),
        ...(count('/') > 0 ? [`${count('/')} half-done`] : []),
        ...(count('?') > 0 ? [`${count('?')} ${count('?') === 1 ? 'question' : 'questions'}`] : []),
        ...(count('-') > 0 ? [`${count('-')} skipped`] : []),
        ...(hidden > 0 ? [`${hidden} done hidden`] : []),
      ]
      if (isFiltering) {
        const match = `${shown.length} of ${rows.length} match`
        return statuses.length > 0 ? `${match} (${statuses.join(' · ')})` : match
      }
      const counted = shown.length - count('-')
      return [...(counted > 0 ? [`${done}/${counted} done`] : []), ...statuses].join(' · ')
    }
    const ask = (scope: ClearScope) => async () => {
      await update($, clearing, () => scope)
    }
    const clear = (scope: ClearScope, keep: number) => async () => {
      await update($, clearing, () => null)
      await change($, doc => {
        clearDone(doc, scope.group, keep)
      })
    }
    const move = (i: number, by: -1 | 1) => {
      const seen = seenAt(i)
      return async () => {
        const said = await change($, doc => {
          const at = pick(doc, i, seen)
          if (typeof at === 'string') return at
          if (!moveBy(doc, at, by)) return 'Already at the edge.'
        })
        // At the edge, the dimmed arrow says it already.
        if (said !== 'Already at the edge.') await say(said)
      }
    }
    const toggleTag = (tag: string) => async () => {
      await update($, filter, was => (was.includes(tag) ? was.filter(t => t !== tag) : [...was, tag]))
    }
    // Hover reveals the row's Skip and Start controls where a surface has a pointer.
    const canHover = !isTerminal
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
    /**
     * A tag as a button: coloured `#tag` in the terminal. A desktop draws its own native button
     * and leaves the label uncoloured, so there a thin blue border carries it, with
     * no padding of its own, as the button pads itself. `single`, not `round`: a desktop draws
     * `round` with a fixed radius, a capsule at this height. In the filter row it ends in ✕, as
     * a press there removes it.
     */
    const tagButton = (tag: string, key: string, isActive = false) => {
      const button = (
        <Button key={key} plain onPress={toggleTag(tag)}>
          <Text size="caption" color={TAG_COLOR}>{isActive ? `#${tag} ✕` : `#${tag}`}</Text>
        </Button>
      )
      if (isTerminal) return button
      return (
        <Box key={`${key}-chip`} borderStyle="single" borderColor={TAG_COLOR} paddingX={0} paddingY={0} flexShrink={0}>
          {button}
        </Box>
      )
    }
    /**
     * ⌕ Search, a toggle. Selected while the field shows: full strength, not dimmed, and on the desktop
     * (which draws the label itself, uncoloured) a thin border, as a tag's, in the text colour.
     */
    const searchToggle = () => {
      const button = (
        <Button
          key="todo-search-open"
          plain
          dimColor={!showsSearch}
          onPress={showsSearch ? closeSearch : async () => void (await update($, isSearchOpen, () => true))}
        >
          <Text bold={isTerminal && showsSearch}>⌕ Search</Text>
        </Button>
      )
      if (isTerminal || !showsSearch) return button
      return (
        <Box key="todo-search-open-chip" borderStyle="single" paddingX={0} paddingY={0} flexShrink={0}>
          {button}
        </Box>
      )
    }
    /**
     * The line of tag buttons under a title; none where the item has no tags. On the desktop a small
     * gap above it keeps the outlined tags off the title, a fraction of a line, less than `xs`; the
     * terminal's next line is gap enough.
     */
    const tagLine = (item: TodoItem, id: string) => {
      const own = tagsOf(item)
      if (own.length === 0) return undefined
      return (
        <Box key={`todo-tags-${id}`} flexDirection="row" gap="xs" flexWrap="wrap" marginTop={isTerminal ? 0 : TAG_LINE_GAP}>
          {own.map(tag => tagButton(tag, `todo-tag-${id}-${tag}`))}
        </Box>
      )
    }
    /** Outlined triangles: light enough at body size, and they sit centred on the line. */
    const triangle = (isDown: boolean) => (isDown ? '▽' : '▷')
    /**
     * The description under a title: ▷ and its first line cut short, or, toggled open, ▽ and every
     * line wrapped to the pane's width. The toggle starts the description's line, not the title's:
     * a Button can't sit inside a Text, so beside a wrapped title it would leave the last word.
     * Here it is in one place on every row, next to what it opens.
     */
    const description = (item: TodoItem, id: string) => {
      const first = firstNote(item)
      if (first === undefined) return undefined
      const isShown = isOpen(item, id)
      return (
        <Box flexDirection="row" alignItems="flex-start">
          {/* Pulled back on the desktop, so ▷ lines up with the title's number above it. */}
          <Box flexShrink={0} marginLeft={isTerminal ? 0 : DESKTOP_BUTTON_INSET}>
            <Button key={`todo-notes-${id}`} plain dimColor onPress={toggleNotes(item, id)}>
              {/* A space after: the gap from the text. */}
              <Text size="caption">{`${triangle(isShown)} `}</Text>
            </Button>
          </Box>
          {/* minWidth 0, so a one-line description is cut at the pane's edge, with its ellipsis. */}
          <Box flexShrink={1} minWidth={0} flexDirection="column">
            {isShown ? (
              <Markdown key={`todo-note-${id}`} text={notesMarkdown(item)} dimColor />
            ) : (
              <Text size="caption" dimColor wrap="truncate-end">
                {first}
              </Text>
            )}
          </Box>
        </Box>
      )
    }
    // Where the surface draws an Svg (the desktop app), the bar is ours, so its empty
    // track always shows; elsewhere the surface's own Progress.
    // The terminal's own Progress takes several lines; there a one-line bar, the figure beside it.
    const progressLine = () => {
      const label = `${done} of ${counted} done`
      // The bar takes the width the figure leaves; the figure sits at the trailing edge.
      const width = Math.max(8, (e.props.bodyColumns ?? 40) - label.length - 3)
      const filled = Math.round((done / Math.max(1, counted)) * width)
      return (
        <Box flexDirection="row" justifyContent="space-between">
          <Text>
            {/* One heavy line, the track as thick as the filled part. */}
            <Text color="success">{'━'.repeat(filled)}</Text>
            <Text dimColor>{'━'.repeat(width - filled)}</Text>
          </Text>
          <Text dimColor tabular>{label}</Text>
        </Box>
      )
    }
    const progress =
      counted > 0 &&
      (isTerminal ? progressLine() : Svg !== undefined ? (
        <Box flexDirection="column" gap="xs">
          <Text size="caption" dimColor tabular>{`${done} of ${counted} done`}</Text>
          <Svg source={progressSvg(done / Math.max(1, counted))} alt={`${done} of ${counted} done`} height={6} />
        </Box>
      ) : (
        <Progress label="Progress" value={done} max={counted} valueText={`${done} of ${counted} done`} color="success" />
      ))

    // With nothing current, why: the first item waiting on a question, or how many are.
    const questions = current.items.flatMap((item, i) => (item.state === '?' ? [i] : []))
    const questionNote =
      questions.length === 0 ? '' : questions.length === 1 ? ` · ${questions[0]! + 1} has a question` : ` · ${questions.length} questions`
    // The desktop app's minimized pane: a glance, no controls (clicks may not reach it).
    if (e.props.placement === 'widget') {
      const nowItem = current.items[now]
      const upNext = current.items.find(item => item.state === ' ' || item.state === '/')
      return (
        <Box flexDirection="column" gap="xs">
          {current.error && <Text color="error">{current.error}</Text>}
          {nowItem ? (
            <Text weight="semibold">
              {mark('*')} <Text dimColor tabular>{`${now + 1}. `}</Text>{nowItem.text}
            </Text>
          ) : (
            <Text dimColor>{`Nothing in progress${questionNote}`}</Text>
          )}
          {upNext && (
            <Text size="caption" dimColor wrap="truncate-end">
              Next: {upNext.text}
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
    return (
      <Box flexDirection="column" gap="sm">
        {/* Header: whose list it is, and the file. */}
        <Box flexDirection="row" justifyContent="space-between" alignItems="flex-start">
          {/* What the pane is, and where: the engine draws no title while it is the only pane. */}
          <Box flexShrink={1}>
            <Text size="heading" weight="semibold" bold>
              {current.folder ? `TODO: ${current.folder}` : 'TODO'}
            </Text>
          </Box>
          {current.path && (
            <Box flexDirection="row" gap="sm" flexShrink={0}>
              {/* Opens the search field just below, and stays selected while it shows; a press again closes it. */}
              {total > 0 && searchToggle()}
              <Button key="todo-open" plain dimColor onPress={async () => void (await runCommand($, 'open'))}>
                ↗ Open File
              </Button>
            </Box>
          )}
        </Box>
        {current.error && <Text color="error">{current.error}</Text>}
        {/* Search and the tag filter: one block, under the header's ⌕ Search. */}
        {total > 0 && showsSearch && (
          // A blank line after it in the terminal sets it apart from the NOW card or the progress bar.
          <Box key="todo-search-block" flexDirection="column" gap="xs" marginBottom={isTerminal ? 1 : 0}>
            {/* The terminal draws an empty field as dim text alone; a border shows it is one, ✕ inside it. */}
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
                  placeholder="Search"
                  submitLabel="Search"
                  value={query}
                  onInput={async (value: string) => void (await update($, search, () => value))}
                  onSubmit={async (value: string) => void (await update($, search, () => value))}
                />
              </Box>
              {/* ✕ clears the text; the field stays open. */}
              {query !== '' && (
                <Box flexShrink={0}>
                  <Button
                    key="todo-search-clear"
                    plain
                    dimColor
                    onPress={async () => {
                      searchCleared += 1
                      await update($, search, () => '')
                    }}
                  >
                    ✕
                  </Button>
                </Box>
              )}
            </Box>
            {tags.length > 0 && (
              // Two cells between tags in the terminal, so each ✕ sits with its own tag.
              <Box key="todo-filter-row" flexDirection="row" gap={isTerminal ? 'md' : 'xs'} flexWrap="wrap" alignItems="center">
                <Text size="caption" dimColor>Filter:</Text>
                {tags.map(tag => tagButton(tag, `todo-filter-${tag}`, true))}
              </Box>
            )}
          </Box>
        )}

        {/* What is being worked on now; search and filter leave it be. */}
        {nowItem && (
          <Box flexDirection="column" borderStyle="round" borderColor="claude" paddingX={1}>
            <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
              {/* Its group beside NOW, as strong as NOW, as the card sits apart from the group's heading; a long one is cut, not the title. */}
              <Box flexShrink={1} minWidth={0}>
                <Text size="caption" color="claude" weight="semibold" wrap="truncate-end">
                  NOW
                  {nowItem.group !== undefined && ` • ${nowItem.group}`}
                </Text>
              </Box>
              <Button key="todo-now-done" plain onPress={set(now, () => 'x')}>
                {/* A control, not a status: plain words, the accent colour. */}
                <Text size="caption" color="claude">
                  ✓ Mark Done
                </Text>
              </Button>
            </Box>
            {/* Its number, as the list and the /todo commands give it. */}
            <Box flexDirection="row" alignItems="flex-start">
              <Box flexShrink={1}>
                <Text weight="semibold">
                  <Text dimColor tabular>{`${now + 1}. `}</Text>
                  {nowItem.text}
                </Text>
              </Box>
            </Box>
            {description(nowItem, 'now')}
            {tagLine(nowItem, 'now')}
          </Box>
        )}

        {!nowItem && questions.length > 0 && (
          <Text key="todo-now-none" size="caption" dimColor>{`Nothing current${questionNote}`}</Text>
        )}

        {/* How far along, and what to do with the list as a whole. */}
        {total > 0 && (
          <Box flexDirection="column" gap="xs">
            {progress}
            {/* Pulled back by the desktop's button inset, so ∇ Expand All lines up with the text above. */}
            <Box key="todo-actions" flexDirection="row" gap="sm" flexWrap="wrap" marginLeft={isTerminal ? 0 : DESKTOP_BUTTON_INSET}>
              {sorting && (
                <Button key="todo-sort" variant="primary" onPress={toggleSort}>
                  ✓ Done
                </Button>
              )}
              {!sorting && total > 1 && !isFiltering && (
                <Button key="todo-sort" plain dimColor onPress={toggleSort}>
                  ⇅ Sort
                </Button>
              )}
              {!sorting && allKeys.length > 0 && (
                <Button key="todo-expand" plain dimColor onPress={toggleAll}>
                  {isAllOpen ? `${triangle(false)} Collapse All` : `${triangle(true)} Expand All`}
                </Button>
              )}
              {!sorting && closed > 0 && (
                <Button key="todo-hide" plain dimColor onPress={async () => void (await update($, hideDone, was => !was))}>
                  {hiding ? '◉ Show Done' : '◌ Hide Done'}
                </Button>
              )}
              {!sorting && closed > 0 && (
                <Button key="todo-clear" plain dimColor onPress={ask({})}>
                  ✕ Clear Done…
                </Button>
              )}
            </Box>
            {/* The question, asked in place: nothing is removed without an answer. */}
            {asking && !sorting && doneIn(asking.group) > 0 && (
              <Box flexDirection="column" borderStyle="round" paddingX={1} gap="xs">
                <Text size="caption">
                  {`Clear ${doneIn(asking.group)} done${asking.group ? ` in ${asking.group}` : ''}? This can’t be undone.`}
                </Text>
                <Box flexDirection="row" gap="sm" flexWrap="wrap">
                  <Button key="todo-clear-all" plain onPress={clear(asking, 0)}>
                    <Text size="caption" color="error">All</Text>
                  </Button>
                  {doneIn(asking.group) > KEEP && (
                    <Button key="todo-clear-keep" plain onPress={clear(asking, KEEP)}>
                      <Text size="caption" color="claude">{`Keep Last ${KEEP}`}</Text>
                    </Button>
                  )}
                  <Button key="todo-clear-cancel" plain dimColor onPress={async () => void (await update($, clearing, () => null))}>
                    <Text size="caption">Cancel</Text>
                  </Button>
                </Box>
              </Box>
            )}
          </Box>
        )}

        {current.path && total === 0 && !current.error && (
          <Box flexDirection="column" gap="xs">
            <Text dimColor>No items yet. Add one below.</Text>
            {current.oldLists && (
              <Box flexDirection="column" gap="xs">
                <Text size="caption" dimColor>Lists kept per branch before; move one here:</Text>
                {current.oldLists.slice(0, 5).map(path => (
                  <Button key={`todo-old-${path}`} plain onPress={moveOld(path)}>
                    <Text size="caption" color="claude">{`↘ ${baseName(path).replace(/\.md$/, '').replaceAll('__', '/')}`}</Text>
                  </Button>
                ))}
              </Box>
            )}
          </Box>
        )}

        {sections(current).map((section, at) => {
          // A hover scope is 1 to 64 characters, so it names the group by its place, not its name:
          // a long heading would otherwise make the desktop refuse the whole pane.
          const place = section.title === undefined ? 'loose' : String(current.groups.indexOf(section.title))
          const headScope = `todo-head-${place}`
          const shown = section.rows.filter(row => shows(row.item))
          // Above the first heading there is no title to say "No match here" under.
          if (isFiltering && section.title === undefined && shown.length === 0) return undefined
          const visible = shown.filter(row => !(hiding && !sorting && isClosed(row.item.state)))
          const hidden = shown.length - visible.length
          // Search and sorting open every group while on: a match or a move is never out of sight.
          const canFold = section.title !== undefined && !isFiltering && !sorting
          const isFolded = canFold && folded.has(section.title!)
          return (
            // A line above each group in the terminal. On the desktop the pane's own gap spaces its parts,
            // so the first group takes nothing more and each later one a step, to part it from the one above.
            <Box key={`todo-group-${section.title ?? ''}`} flexDirection="column" marginTop={isTerminal ? 1 : at > 0 ? 'sm' : 0}>
              {section.title !== undefined && (
                // A little air under the subtitle where the surface has sub-line spacing.
                <Box
                  flexDirection="row"
                  justifyContent="space-between"
                  alignItems="flex-start"
                  marginBottom={isFolded || isTerminal ? 0 : 'xs'}
                  hover={canHover ? { scope: headScope } : undefined}
                >
                  <Box flexDirection="row" alignItems="flex-start" flexShrink={1} minWidth={0}>
                    {/* The triangle alone is the button: beside a wrapped title it keeps its place.
                        Pulled back on the desktop, so it lines up with the boxes below. */}
                    <Box flexShrink={0} marginLeft={isTerminal ? 0 : DESKTOP_BUTTON_INSET}>
                      {canFold ? (
                        <Button key={`todo-fold-${place}`} plain dimColor onPress={fold(section.title!, !isFolded)}>
                          {/* A space after: the gap from the title, and more to press in the terminal. */}
                          <Text>{`${triangle(!isFolded)} `}</Text>
                        </Button>
                      ) : (
                        // Held open: the same triangle, still, so the title doesn't move.
                        <Text dimColor>{`${triangle(true)} `}</Text>
                      )}
                    </Box>
                    <Box flexDirection="column" flexShrink={1} minWidth={0}>
                      {/* The terminal draws no sizes: the name stands out by colour, the summary stays quiet. */}
                      <Text weight="semibold" bold={isTerminal} color={isTerminal ? undefined : 'subtle'}>
                        {section.title}
                      </Text>
                      <Text key={`todo-sub-${place}`} size="caption" dimColor tabular wrap="truncate-end">
                        {subtitle(section.rows, shown, hidden)}
                      </Text>
                    </Box>
                  </Box>
                  {canHover && !sorting && !isFiltering && doneIn(section.title) > 0 && (
                    <Box flexShrink={0} display="none" hover={{ scope: headScope, display: 'flex' }}>
                      <Button key={`todo-clear-group-${section.title}`} plain onPress={ask({ group: section.title })}>
                        <Text size="caption" color="claude">✕ Clear Done</Text>
                      </Button>
                    </Box>
                  )}
                </Box>
              )}
              {section.title === undefined && hidden > 0 && (
                <Text size="caption" dimColor italic>
                  {`${hidden} done hidden`}
                </Text>
              )}
              {!isFolded &&
                visible.map(({ item, i }, n) => {
                const isDone = isClosed(item.state)
                const isSkipped = item.state === '-'
                // The current item is shown in the NOW card; here it only keeps its place.
                const isNow = item.state === '*'
                return (
                  // Two columns: the box, then the text, whose wrapped lines stay clear of it. On the desktop a
                  // small gap above each row but the first keeps one row's tags off the next one's title.
                  <Box
                    key={`todo-row-${i}`}
                    flexDirection="row"
                    alignItems="flex-start"
                    marginTop={!isTerminal && n > 0 ? 'xs' : 0}
                    hover={canHover ? { scope: `todo-row-${i}` } : undefined}
                  >
                    {/* The box's button pulled back by the desktop's inset, in line with the text above. */}
                    <Box width={3} flexShrink={0} marginLeft={isTerminal ? 0 : DESKTOP_BUTTON_INSET}>
                      <Button key={`todo-${i}`} plain dimColor={isDone} onPress={set(i, state => TICK[state])}>
                        {GLYPH[item.state]}
                      </Button>
                    </Box>
                    {/* minWidth 0: else a one-line description holds the column at its full length, so the
                        title can't wrap and both run past the pane's edge. */}
                    <Box flexGrow={1} flexShrink={1} minWidth={0} flexDirection="column">
                      {/* The current item stays at full strength; only done items fade. */}
                      {/* On the desktop the smaller "in progress" sits on the title's last line, not its top. */}
                      <Box key={`todo-title-${i}`} flexDirection="row" alignItems={isTerminal ? 'flex-start' : 'flex-end'}>
                        <Box flexShrink={1}>
                          <Text dimColor={isDone} weight={isNow ? 'semibold' : undefined}>
                            <Text dimColor tabular>{`${i + 1}. `}</Text>
                            {isSkipped ? <Text strikethrough>{item.text}</Text> : item.text}
                          </Text>
                        </Box>
                        {isNow && (
                          <Box flexShrink={0}>
                            <Text size="caption" color="claude">{' in progress'}</Text>
                          </Box>
                        )}
                      </Box>
                      {description(item, String(i))}
                      {tagLine(item, String(i))}
                    </Box>
                    {sorting && (
                      <Box flexDirection="row" gap="xs" flexShrink={0}>
                        <Button key={`todo-up-${i}`} plain dimColor={i === 0} onPress={move(i, -1)}>
                          ▲
                        </Button>
                        <Button key={`todo-down-${i}`} plain dimColor={i === total - 1} onPress={move(i, 1)}>
                          ▼
                        </Button>
                      </Box>
                    )}
                    {!sorting && canHover && !isDone && !isNow && (
                      <Box flexShrink={0} flexDirection="row" display="none" hover={{ scope: `todo-row-${i}`, display: 'flex' }}>
                        <Button key={`todo-skip-${i}`} plain onPress={set(i, () => '-')}>
                          <Text size="caption" dimColor>
                            {'⏭ Skip  '}
                          </Text>
                        </Button>
                        <Button key={`todo-start-${i}`} plain onPress={set(i, () => '*')}>
                          <Text size="caption" color="claude">
                            ▶ Start
                          </Text>
                        </Button>
                      </Box>
                    )}
                  </Box>
                )
              })}
            </Box>
          )
        })}

        {current.path && !sorting && (
          <Box key="todo-add-row" marginTop={isTerminal ? 1 : 'xs'} flexDirection="column" width="100%">
            {/* A new key after each add empties the field. */}
            <Input
              key={`todo-add-${added}`}
              // The terminal draws an empty field as dim text alone, like a note; the label marks it as a field.
              label={isTerminal ? 'Add' : undefined}
              placeholder="[@group] New task"
              submitLabel="Add Task"
              onSubmit={async (value: string) => {
                const text = value.trim()
                if (!text) return
                added += 1
                const said = await runCommand($, `add ${text}`)
                if (!said.startsWith('Added')) return void $.ui.toast(said)
                // The new item shows: a search or filter it wouldn't pass is cleared.
                const body = text.startsWith('@') ? text.slice(text.split(/\s+/)[0].length).trim() : text
                if (isFiltering && !matches({ state: ' ', text: body, notes: [] }, query, tags)) await closeSearch()
              }}
            />
          </Box>
        )}
        <Text size="caption" dimColor>
          {sorting
            ? '▲ ▼ move a task; at a group’s edge it moves into the next group'
            : canHover
            ? 'Click a box to tick it · hover a row to start it · /todo help'
            : 'Click a box to tick it · /todo start <n> · /todo help'}
        </Text>
      </Box>
    )
  })
}
