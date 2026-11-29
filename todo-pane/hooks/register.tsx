import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ClearScope, TodoItem, TodoState, TodoView } from '../types'

// A per-repo, per-branch ToDo list kept as markdown outside the repo:
// ~/Documents/ClaudeToDos/<repo>/<branch, "/" as "__">.md
// Outside a git repository the folder names it instead, with no branch and no commits:
// ~/Documents/ClaudeToDos/<folder>/todo.md
//
//   - [ ] to do         - [*] current (one at a time)
//   - [/] half-done     - [x] done
//   - [-] skipped (won't do)
//
// Order is priority. `## Name` headings group the items under them. A trailing
// `abc1234..` (started) or `abc1234..def5678` (done) names the commits an item
// covers. Lines indented under an item are its notes. The engine watches the list's
// folder and the worktree's HEAD, so edits from anywhere and branch switches show up
// with no polling. A press on a box ticks it; Start (on hover) makes an item current.

const PANE = 'todo'
const TITLE = 'ToDo'
const FOLDER = 'Documents/ClaudeToDos'

const view = atom({ plugin: 'todo-pane', key: 'view' } as const, { groups: [], items: [] } as TodoView, {
  shape: 'view-2',
})
/** While on, each row shows ▲ ▼ in place of its other controls. */
const isSorting = atom({ plugin: 'todo-pane', key: 'isSorting' } as const, false)
/** While on, done items fold into a "n done hidden" line per group. The file doesn't change. */
const hideDone = atom({ plugin: 'todo-pane', key: 'hideDone' } as const, false)
/** The Clear Done question while it is asked: the whole list, or one group. */
const clearing = atom({ plugin: 'todo-pane', key: 'clearing' } as const, null as ClearScope | null)
/** Descriptions shown whole, wrapped, by `noteKey`, the NOW card's apart from the list's. The file doesn't change. */
const expanded = atom({ plugin: 'todo-pane', key: 'expanded' } as const, [] as string[])
/** How many done items "Keep Last" keeps. */
const KEEP = 5

const ITEM = /^- \[([ xX*/-])\] ?(.*)$/
const GROUP = /^##\s+(.*?)\s*$/
const COMMITS = /\s+`([0-9a-f]{7,40}\.\.(?:[0-9a-f]{7,40})?|[0-9a-f]{7,40})`$/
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

const GLYPH: Record<TodoState, string> = { ' ': '⬜', '*': '▶️', '/': '⏸️', x: '✅', '-': '⏭️' }
/** Done or skipped: nothing left to do. Hide and Clear treat both alike. */
const isClosed = (state: TodoState) => state === 'x' || state === '-'

/**
 * `branch` is undefined and `head` empty outside a git repository. `headFile` is the
 * worktree's own `HEAD`, which a branch switch rewrites.
 */
type Place = { path: string; repo: string; branch?: string; top: string; head: string; headFile?: string }
/**
 * `groups` in file order; each item names its own (undefined: above the first heading).
 * `intros` keeps lines between a heading and its first item.
 */
type Doc = { preamble: string[]; groups: string[]; intros: Record<string, string[]>; items: TodoItem[] }

// -----------------------------------------------------------------------------
// Markdown
// -----------------------------------------------------------------------------

function parse(text: string): Doc {
  const preamble: string[] = []
  const groups: string[] = []
  const intros: Record<string, string[]> = {}
  const items: TodoItem[] = []
  let group: string | undefined
  let started = false
  for (const line of text.replace(/\n+$/, '').split('\n')) {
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
      const commits = COMMITS.exec(found[2])
      items.push({
        state,
        text: commits ? found[2].slice(0, commits.index) : found[2],
        commits: commits?.[1],
        notes: [],
        group,
      })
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
  return { preamble, groups, intros, items }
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

/** The group a `#word` names: the first whose name starts with it, else contains it. */
function findGroup(doc: Doc, word: string): string | undefined {
  const w = word.toLowerCase()
  return doc.groups.find(g => g.toLowerCase().startsWith(w)) ?? doc.groups.find(g => g.toLowerCase().includes(w))
}

function format(doc: Doc): string {
  const lines = [...doc.preamble]
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  if (lines.length > 0) lines.push('')
  const write = (item: TodoItem) => {
    lines.push(`- [${item.state}] ${item.text}${item.commits ? ` \`${item.commits}\`` : ''}`)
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
    `# ToDo · ${place.repo}${place.branch ? ` @ ${place.branch}` : ''}`,
    '',
    `${place.branch ? 'Worktree' : 'Folder'}: ${place.top}`,
    'States: `[ ]` to do · `[*]` current · `[/]` half-done · `[x]` done · `[-]` skipped. Order is priority.',
    'A trailing `abc1234..def5678` names the commits an item covers. `## Name` headings group items.',
  ]
}

// -----------------------------------------------------------------------------
// Where the list is
// -----------------------------------------------------------------------------

let home: string | undefined

async function locate($: EngineInterface): Promise<Place | undefined> {
  if (!home) {
    const ran = await $.process.run(['printenv', 'HOME'])
    home = ran.stdout.trim()
  }
  const cwd = await $.session.cwd()
  const ran = await $.process.run(
    ['git', 'rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel', '--abbrev-ref', 'HEAD', '--absolute-git-dir'],
    { cwd },
  )
  if (ran.exitCode !== 0) {
    // No git: the folder alone names the list.
    const top = cwd.replace(/\/+$/, '')
    const repo = top.split('/').pop() || 'root'
    return { path: `${home}/${FOLDER}/${repo}/todo.md`, repo, top, head: '' }
  }
  const [common, top, abbrev, gitDir] = ran.stdout.trim().split('\n')
  const headRan = await $.process.run(['git', 'rev-parse', '--short', 'HEAD'], { cwd })
  const head = headRan.exitCode === 0 ? headRan.stdout.trim() : ''
  // The main repository's folder names the repo, so every worktree shares it.
  const parts = common.replace(/\/\.git\/?$/, '').split('/')
  const repo = parts[parts.length - 1] || 'repo'
  const branch = abbrev === 'HEAD' ? 'detached' : abbrev
  const path = `${home}/${FOLDER}/${repo}/${branch.replaceAll('/', '__')}.md`
  return { path, repo, branch, top, head, headFile: gitDir ? `${gitDir}/HEAD` : undefined }
}

/**
 * What the engine watches for this session: the list's folder (an edit, or a new branch's
 * list), the list itself, and the worktree's HEAD (a branch switch).
 */
function watchPaths(place: Place): string[] {
  const folder = place.path.slice(0, place.path.lastIndexOf('/'))
  return [folder, place.path, ...(place.headFile ? [place.headFile] : [])]
}

// -----------------------------------------------------------------------------
// Reading and changing it
// -----------------------------------------------------------------------------

/** Bumped after each add from the pane's field, so it is drawn empty again. */
let added = 0

let lastPath = ''
let lastMtime = -1

async function refresh($: EngineInterface, force = false): Promise<Place | undefined> {
  try {
    const place = await locate($)
    if (!place) {
      await update($, view, () => ({ groups: [], items: [], error: 'No folder to keep a list for.' }))
      return undefined
    }
    const exists = await $.fs.exists(place.path)
    const mtime = exists ? (await $.fs.stat(place.path)).mtimeMs : 0
    // A /clear starts the session's state over while the file stays as it was, so an
    // unchanged file still reloads when the view no longer shows it.
    const isShown = (await read($, view)).path === place.path
    if (!force && isShown && place.path === lastPath && mtime === lastMtime) return place
    lastPath = place.path
    lastMtime = mtime
    const doc = exists ? parse(await $.fs.read(place.path)) : undefined
    await update($, view, () => ({
      path: place.path,
      repo: place.repo,
      branch: place.branch,
      groups: doc?.groups ?? [],
      items: doc?.items ?? [],
    }))
    return place
  } catch (error) {
    await update($, view, old => ({ ...old, error: String(error) }))
    return undefined
  }
}

/** Reads the file as it is now, changes it, writes it back and redraws. */
async function change($: EngineInterface, edit: (doc: Doc, place: Place) => string | void): Promise<string> {
  const place = await locate($)
  if (!place) return 'No folder to keep a list for.'
  const exists = await $.fs.exists(place.path)
  const doc: Doc = exists
    ? parse(await $.fs.read(place.path))
    : { preamble: header(place), groups: [], intros: {}, items: [] }
  const problem = edit(doc, place)
  if (problem) return problem
  sortByGroup(doc)
  await $.fs.write(place.path, format(doc))
  await refresh($, true)
  return ''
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

function setState(item: TodoItem, state: TodoState, doc: Doc, head: string) {
  if (state === '*') {
    for (const other of doc.items) if (other !== item && other.state === '*') other.state = '/'
    if (!item.commits && head) item.commits = `${head}..`
  }
  if (state === 'x' && item.commits?.endsWith('..')) {
    const start = item.commits.slice(0, -2)
    item.commits = head && head !== start ? `${start}..${head}` : undefined
  }
  if ((state === ' ' || state === '-') && item.commits?.endsWith('..')) item.commits = undefined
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
const TICK: Record<TodoState, TodoState> = { ' ': 'x', '*': 'x', '/': 'x', x: ' ', '-': ' ' }

const USAGE = [
  '/todo                     open the pane',
  '/todo add [#group] <text> add at the end of a group, the last one by default (add! puts it on top)',
  '/todo group <name>        add a group',
  '/todo start <n>           make it current (the current one becomes half-done)',
  '/todo half|done|skip|reset <n>  set its state (skip: won’t do)',
  '/todo mv <n> <to>|#group  move it to a place (priority) or to the end of a group',
  '/todo edit <n> <text>     rename it',
  '/todo rm <n>              remove it',
  '/todo clear [#group] [keep <n>]  remove done and skipped items (a group left empty goes too)',
  '/todo open | path         open the file, or show where it is',
].join('\n')

async function runCommand($: EngineInterface, args: string): Promise<string> {
  const [verb = '', ...rest] = args.trim().split(/\s+/).filter(Boolean)
  const text = args.trim().slice(verb.length).trim()
  const index = (s: string | undefined, doc: Doc) => {
    const n = Number(s)
    return Number.isInteger(n) && n >= 1 && n <= doc.items.length ? n - 1 : -1
  }
  const states: Record<string, TodoState> = { start: '*', half: '/', done: 'x', skip: '-', reset: ' ' }

  switch (verb) {
    case '':
      await $.ui.open({ id: PANE, title: TITLE })
      await refresh($, true)
      return 'ToDo pane opened.'
    case 'add':
    case 'add!': {
      const named = rest[0]?.startsWith('#') ? rest[0].slice(1) : undefined
      const body = named !== undefined ? text.slice(rest[0].length).trim() : text
      if (!body) return 'Usage: /todo add [#group] <text>'
      let into: string | undefined
      const said = await change($, doc => {
        into = named !== undefined ? findGroup(doc, named) : doc.groups[doc.groups.length - 1]
        if (named !== undefined && !into) return `No group "${named}". Groups: ${doc.groups.join(', ') || 'none'}.`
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
    case 'done':
    case 'skip':
    case 'reset': {
      const said = await change($, (doc, place) => {
        const i = index(rest[0], doc)
        if (i < 0) return `No item ${rest[0] ?? ''}.`
        setState(doc.items[i], states[verb], doc, place.head)
      })
      return said || `${verb}: ${rest[0]}`
    }
    case 'mv': {
      const said = await change($, doc => {
        const from = index(rest[0], doc)
        if (from < 0) return 'Usage: /todo mv <n> <to>|#group'
        if (rest[1]?.startsWith('#')) {
          const group = findGroup(doc, rest[1].slice(1))
          if (!group) return `No group "${rest[1].slice(1)}". Groups: ${doc.groups.join(', ') || 'none'}.`
          const [item] = doc.items.splice(from, 1)
          doc.items.push({ ...item, group })
          return
        }
        const to = index(rest[1], doc)
        if (to < 0) return 'Usage: /todo mv <n> <to>|#group'
        const [item] = doc.items.splice(from, 1)
        // It joins the group of the item whose place it takes.
        const target = doc.items[Math.min(to, doc.items.length - 1)]
        doc.items.splice(to, 0, { ...item, group: target ? target.group : item.group })
      })
      return said || `Moved ${rest[0]} to ${rest[1]}.`
    }
    case 'edit': {
      const said = await change($, doc => {
        const i = index(rest[0], doc)
        const name = text.slice((rest[0] ?? '').length).trim()
        if (i < 0 || !name) return 'Usage: /todo edit <n> <text>'
        doc.items[i].text = name
      })
      return said || `Renamed ${rest[0]}.`
    }
    case 'rm': {
      const said = await change($, doc => {
        const i = index(rest[0], doc)
        if (i < 0) return `No item ${rest[0] ?? ''}.`
        doc.items.splice(i, 1)
      })
      return said || `Removed ${rest[0]}.`
    }
    case 'clear': {
      let removed = 0
      let scope: string | undefined
      const said = await change($, doc => {
        const named = rest.find(word => word.startsWith('#'))
        if (named) {
          scope = findGroup(doc, named.slice(1))
          if (!scope) return `No group "${named.slice(1)}". Groups: ${doc.groups.join(', ') || 'none'}.`
        }
        const at = rest.indexOf('keep')
        const keep = at >= 0 ? Number(rest[at + 1]) : 0
        if (!Number.isInteger(keep) || keep < 0) return 'Usage: /todo clear [#group] [keep <n>]'
        removed = clearDone(doc, scope, keep)
        if (removed === 0) return `Nothing done to clear${scope ? ` in ${scope}` : ''}.`
      })
      return said || `Cleared ${removed} done${scope ? ` in ${scope}` : ''}.`
    }
    case 'open': {
      const said = await change($, () => {})
      if (said) return said
      const place = await locate($)
      await $.process.run(['open', place!.path])
      return `Opened ${place!.path}`
    }
    case 'path': {
      const place = await locate($)
      return place ? place.path : 'No folder to keep a list for.'
    }
    default:
      return USAGE
  }
}

/** An item's first written note line, trimmed of its indent and list mark. */
function firstNote(item: TodoItem): string | undefined {
  const line = item.notes.find(note => note.trim() !== '')
  return line?.trim().replace(/^[-*]\s+/, '')
}

/** Every written note line, the indent they share removed, so sub-bullets keep theirs. */
function allNotes(item: TodoItem): string[] {
  const lines = item.notes.filter(note => note.trim() !== '')
  const indent = Math.min(...lines.map(line => line.length - line.trimStart().length))
  return lines.map(line => line.slice(indent).trimEnd())
}

/** Names an item across moves and renumbering: its group and its text. */
const noteKey = (item: TodoItem, isCard: boolean) => `${isCard ? 'now' : 'list'}\u0000${item.group ?? ''}\u0000${item.text}`

/** The pane's sections: ungrouped items (if any), then each group, items numbered as in the file. */
function sections(current: TodoView): { title?: string; rows: { item: TodoItem; i: number }[] }[] {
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

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'todo', description: 'Your ToDo list for this repo and branch, or this folder (/todo help)' })
    await refresh($, true)
    void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  // The engine watches what the session's start names and raises FileChanged when one
  // changes: the list is read again then, and only then. Only SessionStart can name them.
  on('classic.SessionStart', async ($, e, next) => {
    const answered = await next(e)
    const place = await refresh($, true)
    if (!place) return answered
    return { ...answered, watchPaths: [...(answered.watchPaths ?? []), ...watchPaths(place)] }
  })

  // A changed file may be another hook's; refresh reads the list again only when its file changed.
  on('classic.FileChanged', async ($, e, next) => {
    await refresh($)
    return next(e)
  })

  // A new folder can mean another repo or branch.
  on('classic.CwdChanged', async ($, e, next) => {
    await refresh($)
    return next(e)
  })

  // A safety net where nothing is watched (a mod loaded after the session started, as a hot
  // reload does, never saw SessionStart): one look at the end of each turn.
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
            `The user keeps a ToDo list for this ${current.branch ? 'repo and branch' : 'folder'} at ${current.path} (markdown, shown in a side pane).`,
            'States: `- [ ]` to do, `- [*]` current (at most one), `- [/]` half-done, `- [x]` done, `- [-]` skipped (won’t do). Order is priority; `## Name` headings group the items under them.',
            'A trailing `abc1234..` or `abc1234..def5678` names the commits an item covers; lines indented under an item are its notes.',
            'Read it when the user asks about their tasks or progress. Edit it only when the user asks you to add, change, tick or reorder items; keep the format and everything you do not change as it is.',
          ].join('\n'),
        },
      ],
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button, Input, Progress } = elements
    // The terminal's table lists Svg too, but draws none there.
    const Svg = e.surface !== 'terminal' && 'Svg' in elements ? elements.Svg : undefined
    const current = await read($, view)
    const total = current.items.length
    const done = current.items.filter(item => item.state === 'x').length
    // Skipped items leave the count: progress is done out of what is still meant to be done.
    const counted = total - current.items.filter(item => item.state === '-').length
    const now = current.items.findIndex(item => item.state === '*')
    const set = (i: number, to: (state: TodoState) => TodoState) => async () => {
      await change($, (doc, place) => {
        const item = doc.items[i]
        if (item) setState(item, to(item.state), doc, place.head)
      })
    }
    const sorting = (await read($, isSorting)) && total > 1
    const toggleSort = async () => {
      await update($, isSorting, wasSorting => !wasSorting)
      await update($, clearing, () => null)
    }
    const hiding = await read($, hideDone)
    const asking = await read($, clearing)
    const doneIn = (group: string | undefined) =>
      current.items.filter(item => isClosed(item.state) && (group === undefined || item.group === group)).length
    const ask = (scope: ClearScope) => async () => {
      await update($, clearing, () => scope)
    }
    const clear = (scope: ClearScope, keep: number) => async () => {
      await update($, clearing, () => null)
      await change($, doc => {
        clearDone(doc, scope.group, keep)
      })
    }
    const move = (i: number, by: -1 | 1) => async () => {
      await change($, doc => {
        if (!moveBy(doc, i, by)) return 'Already at the edge.'
      })
    }
    // Hover reveals the row's Skip and Start controls where a surface has a pointer.
    const canHover = e.surface !== 'terminal'
    const mark = (state: TodoState) => GLYPH[state]
    const open = new Set(await read($, expanded))
    const isOpen = (item: TodoItem, id: string) => open.has(noteKey(item, id === 'now'))
    const toggleNotes = (item: TodoItem, id: string) => async () => {
      const key = noteKey(item, id === 'now')
      await update($, expanded, keys => (keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]))
    }
    // Toggle all: the list's descriptions only; the NOW card keeps its own.
    const allKeys = current.items.filter(item => firstNote(item) !== undefined).map(item => noteKey(item, false))
    const isAllOpen = allKeys.length > 0 && allKeys.every(key => open.has(key))
    const toggleAll = async () => {
      await update($, expanded, keys =>
        isAllOpen ? keys.filter(key => !allKeys.includes(key)) : [...new Set([...keys, ...allKeys])],
      )
    }
    /** Outlined triangles: light enough at body size, and they sit centred on the line. */
    const triangle = (isDown: boolean) => (isDown ? '▽' : '▷')
    /** The toggle after a title: only where there is a description to show or hide. */
    const notesToggle = (item: TodoItem, id: string) =>
      firstNote(item) !== undefined && (
        <Box flexShrink={0}>
          <Button key={`todo-notes-${id}`} plain dimColor onPress={toggleNotes(item, id)}>
            {/* A space each side: the gap from the title, and more to press than one glyph. */}
            <Text>{` ${triangle(isOpen(item, id))} `}</Text>
          </Button>
        </Box>
      )
    /** One line cut short, or, toggled open, every line wrapped to the pane's width. */
    const description = (item: TodoItem, id: string) => {
      const first = firstNote(item)
      if (first === undefined) return undefined
      if (!isOpen(item, id)) {
        return (
          <Text size="caption" dimColor wrap="truncate-end">
            {first}
          </Text>
        )
      }
      return (
        <Box flexDirection="column">
          {allNotes(item).map((line, n) => (
            <Text key={`todo-note-${id}-${n}`} size="caption" dimColor wrap="wrap">
              {line}
            </Text>
          ))}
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
            <Text color="success">{'━'.repeat(filled)}</Text>
            <Text dimColor>{'─'.repeat(width - filled)}</Text>
          </Text>
          <Text dimColor tabular>{label}</Text>
        </Box>
      )
    }
    const progress =
      counted > 0 &&
      (e.surface === 'terminal' ? progressLine() : Svg !== undefined ? (
        <Box flexDirection="column" gap="xs">
          <Text size="caption" dimColor tabular>{`${done} of ${counted} done`}</Text>
          <Svg source={progressSvg(done / Math.max(1, counted))} alt={`${done} of ${counted} done`} height={6} />
        </Box>
      ) : (
        <Progress label="Progress" value={done} max={counted} valueText={`${done} of ${counted} done`} color="success" />
      ))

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
            <Text dimColor>Nothing in progress</Text>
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
    return (
      <Box flexDirection="column" gap="sm">
        {/* Header: where the list is, and the file. */}
        {current.repo && (
          <Box flexDirection="row" justifyContent="space-between" alignItems="flex-start">
            {/* What the pane is, and where: the engine draws no title while it is the only pane. */}
            <Box flexShrink={1}>
              <Text size="heading" weight="semibold" bold>
                {`TODO: ${current.repo} `}
                <Text weight="regular" bold={false} dimColor>{`(${current.branch ?? 'no git'})`}</Text>
              </Text>
            </Box>
            {current.path && (
              <Box flexDirection="row" gap="sm" flexShrink={0}>
                <Button key="todo-open" plain dimColor onPress={async () => void (await runCommand($, 'open'))}>
                  ↗ Open File
                </Button>
              </Box>
            )}
          </Box>
        )}
        {!current.repo && (
          <Text size="heading" weight="semibold" bold>
            TODO
          </Text>
        )}
        {current.error && <Text color="error">{current.error}</Text>}

        {/* What is being worked on now. */}
        {nowItem && (
          <Box flexDirection="column" borderStyle="round" borderColor="claude" paddingX={1}>
            <Box flexDirection="row" justifyContent="space-between" alignItems="center">
              <Text size="caption" color="claude" weight="semibold">
                NOW
              </Text>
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
              {notesToggle(nowItem, 'now')}
            </Box>
            {description(nowItem, 'now')}
            {nowItem.commits && (
              <Text size="caption" dimColor mono>
                {nowItem.commits}
              </Text>
            )}
          </Box>
        )}

        {/* How far along, and what to do with the list as a whole. */}
        {total > 0 && (
          <Box flexDirection="column" gap="xs">
            {progress}
            <Box flexDirection="row" gap="sm" flexWrap="wrap">
              {sorting && (
                <Button key="todo-sort" variant="primary" onPress={toggleSort}>
                  ✓ Done
                </Button>
              )}
              {!sorting && total > 1 && (
                <Button key="todo-sort" plain dimColor onPress={toggleSort}>
                  ⇅ Sort
                </Button>
              )}
              {!sorting && allKeys.length > 0 && (
                <Button key="todo-expand" plain dimColor onPress={toggleAll}>
                  {isAllOpen ? `${triangle(false)} Collapse All` : `${triangle(true)} Expand All`}
                </Button>
              )}
              {!sorting && done > 0 && (
                <Button key="todo-hide" plain dimColor onPress={async () => void (await update($, hideDone, was => !was))}>
                  {hiding ? '◉ Show Done' : '◌ Hide Done'}
                </Button>
              )}
              {!sorting && done > 0 && (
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

        {current.path && total === 0 && (
          <Text dimColor>No items yet. Add one below.</Text>
        )}

        {sections(current).map(section => (
          <Box key={`todo-group-${section.title ?? ''}`} flexDirection="column" marginTop={1}>
            {section.title !== undefined && (
              // A little air under the title where the surface has sub-line spacing.
              <Box
                flexDirection="row"
                justifyContent="space-between"
                marginBottom={e.surface === 'terminal' ? 0 : 'xs'}
                hover={canHover ? { scope: `todo-head-${section.title}` } : undefined}
              >
                {/* The terminal draws no sizes: the name stands out by colour, the count stays quiet. */}
                <Text weight="semibold" bold={e.surface === 'terminal'} color={e.surface === 'terminal' ? undefined : 'subtle'}>
                  {section.title}
                </Text>
                <Box flexDirection="row" gap="sm" flexShrink={0}>
                  {canHover && !sorting && doneIn(section.title) > 0 && (
                    <Box display="none" hover={{ scope: `todo-head-${section.title}`, display: 'flex' }}>
                      <Button key={`todo-clear-group-${section.title}`} plain onPress={ask({ group: section.title })}>
                        <Text size="caption" color="claude">✕ Clear Done</Text>
                      </Button>
                    </Box>
                  )}
                  <Text size="caption" dimColor tabular>
                    {`${section.rows.filter(row => row.item.state === 'x').length}/${section.rows.filter(row => row.item.state !== '-').length}`}
                  </Text>
                </Box>
              </Box>
            )}
            {section.rows.length === 0 && (
              <Text size="caption" dimColor italic>
                Empty
              </Text>
            )}
            {hiding && !sorting && section.rows.some(row => isClosed(row.item.state)) && (
              <Text size="caption" dimColor italic>
                {`${section.rows.filter(row => isClosed(row.item.state)).length} done hidden`}
              </Text>
            )}
            {section.rows.filter(row => !(hiding && !sorting && isClosed(row.item.state))).map(({ item, i }) => {
              const isDone = isClosed(item.state)
              const isSkipped = item.state === '-'
              // The current item is shown in the NOW card; here it only keeps its place.
              const isNow = item.state === '*'
              return (
                // Two columns: the box, then the text, whose wrapped lines stay clear of it.
                <Box key={`todo-row-${i}`} flexDirection="row" alignItems="flex-start" hover={canHover ? { scope: `todo-row-${i}` } : undefined}>
                  <Box width={3} flexShrink={0}>
                    <Button
                      key={`todo-${i}`}
                      plain
                      dimColor={isDone}
                      onPress={set(i, state => TICK[state])}
                    >
                      {GLYPH[item.state]}
                    </Button>
                  </Box>
                  <Box flexGrow={1} flexShrink={1} flexDirection="column">
                    {/* The current item stays at full strength; only done items fade. */}
                    <Box flexDirection="row" alignItems="flex-start">
                      <Box flexShrink={1}>
                        <Text dimColor={isDone} weight={isNow ? 'semibold' : undefined}>
                          <Text dimColor tabular>{`${i + 1}. `}</Text>
                          {isSkipped ? <Text strikethrough>{item.text}</Text> : item.text}
                        </Text>
                      </Box>
                      {notesToggle(item, String(i))}
                      {/* After the triangle, so the triangle stays next to the title it opens. */}
                      {isNow && (
                        <Box flexShrink={0}>
                          <Text size="caption" color="claude">{' in progress'}</Text>
                        </Box>
                      )}
                    </Box>
                    {description(item, String(i))}
                    {item.commits && item.state === 'x' && (
                      <Text size="caption" dimColor mono>
                        {item.commits}
                      </Text>
                    )}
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
        ))}

        {current.path && !sorting && (
          <Box marginTop={1} flexDirection="column" width="100%">
            {/* A new key after each add empties the field. */}
            <Input
              key={`todo-add-${added}`}
              placeholder="[#group] New task"
              submitLabel="Add Task"
              onSubmit={async (value: string) => {
                const text = value.trim()
                if (!text) return
                added += 1
                const said = await runCommand($, `add ${text}`)
                if (!said.startsWith('Added')) void $.ui.toast(said)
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
