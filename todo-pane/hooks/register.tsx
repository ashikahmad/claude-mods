import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { TodoItem, TodoState, TodoView } from '../types'

// A per-repo, per-branch ToDo list kept as markdown outside the repo:
// ~/Documents/ClaudeToDos/<repo>/<branch, "/" as "__">.md
//
//   - [ ] to do         - [*] current (one at a time)
//   - [/] half-done     - [x] done
//
// Order is priority. `## Name` headings group the items under them. A trailing
// `abc1234..` (started) or `abc1234..def5678` (done) names the commits an item
// covers. Lines indented under an item are its notes. The pane polls the file,
// so edits from anywhere show up.

const PANE = 'todo'
const TITLE = 'ToDo'
const FOLDER = 'Documents/ClaudeToDos'
const POLL_MS = 2000

const view = atom({ plugin: 'todo-pane', key: 'view' } as const, { groups: [], items: [] } as TodoView, {
  shape: 'view-2',
})

const ITEM = /^- \[([ xX*/])\] ?(.*)$/
const GROUP = /^##\s+(.*?)\s*$/
const COMMITS = /\s+`([0-9a-f]{7,40}\.\.(?:[0-9a-f]{7,40})?|[0-9a-f]{7,40})`$/
const GLYPH: Record<TodoState, string> = { ' ': '⬜', '*': '▶️', '/': '⏸️', x: '✅' }

type Place = { path: string; repo: string; branch: string; top: string; head: string }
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
    `# ToDo · ${place.repo} @ ${place.branch}`,
    '',
    `Worktree: ${place.top}`,
    'States: `[ ]` to do · `[*]` current · `[/]` half-done · `[x]` done. Order is priority.',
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
    ['git', 'rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel', '--abbrev-ref', 'HEAD'],
    { cwd },
  )
  if (ran.exitCode !== 0) return undefined
  const [common, top, abbrev] = ran.stdout.trim().split('\n')
  const headRan = await $.process.run(['git', 'rev-parse', '--short', 'HEAD'], { cwd })
  const head = headRan.exitCode === 0 ? headRan.stdout.trim() : ''
  // The main repository's folder names the repo, so every worktree shares it.
  const parts = common.replace(/\/\.git\/?$/, '').split('/')
  const repo = parts[parts.length - 1] || 'repo'
  const branch = abbrev === 'HEAD' ? 'detached' : abbrev
  const path = `${home}/${FOLDER}/${repo}/${branch.replaceAll('/', '__')}.md`
  return { path, repo, branch, top, head }
}

// -----------------------------------------------------------------------------
// Reading and changing it
// -----------------------------------------------------------------------------

let lastPath = ''
let lastMtime = -1

async function refresh($: EngineInterface, force = false): Promise<Place | undefined> {
  try {
    const place = await locate($)
    if (!place) {
      await update($, view, () => ({ groups: [], items: [], error: 'Not in a git repository.' }))
      return undefined
    }
    const exists = await $.fs.exists(place.path)
    const mtime = exists ? (await $.fs.stat(place.path)).mtimeMs : 0
    if (!force && place.path === lastPath && mtime === lastMtime) return place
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
  if (!place) return 'Not in a git repository.'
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

function setState(item: TodoItem, state: TodoState, doc: Doc, head: string) {
  if (state === '*') {
    for (const other of doc.items) if (other !== item && other.state === '*') other.state = '/'
    if (!item.commits && head) item.commits = `${head}..`
  }
  if (state === 'x' && item.commits?.endsWith('..')) {
    const start = item.commits.slice(0, -2)
    item.commits = head && head !== start ? `${start}..${head}` : undefined
  }
  if (state === ' ' && item.commits?.endsWith('..')) item.commits = undefined
  item.state = state
}

/** A press on a row: to do → current → done → to do; half-done → current. */
const NEXT: Record<TodoState, TodoState> = { ' ': '*', '*': 'x', '/': '*', x: ' ' }

const USAGE = [
  '/todo                     open the pane',
  '/todo add [#group] <text> add at the end of a group, the last one by default (add! puts it on top)',
  '/todo group <name>        add a group',
  '/todo start <n>           make it current (the current one becomes half-done)',
  '/todo half|done|reset <n> set its state',
  '/todo mv <n> <to>|#group  move it to a place (priority) or to the end of a group',
  '/todo edit <n> <text>     rename it',
  '/todo rm <n>              remove it',
  '/todo open | path         open the file, or show where it is',
].join('\n')

async function runCommand($: EngineInterface, args: string): Promise<string> {
  const [verb = '', ...rest] = args.trim().split(/\s+/).filter(Boolean)
  const text = args.trim().slice(verb.length).trim()
  const index = (s: string | undefined, doc: Doc) => {
    const n = Number(s)
    return Number.isInteger(n) && n >= 1 && n <= doc.items.length ? n - 1 : -1
  }
  const states: Record<string, TodoState> = { start: '*', half: '/', done: 'x', reset: ' ' }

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
    case 'open': {
      const said = await change($, () => {})
      if (said) return said
      const place = await locate($)
      await $.process.run(['open', place!.path])
      return `Opened ${place!.path}`
    }
    case 'path': {
      const place = await locate($)
      return place ? place.path : 'Not in a git repository.'
    }
    default:
      return USAGE
  }
}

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
    await $.command.register({ name: 'todo', description: 'Your ToDo list for this repo and branch (/todo help)' })
    await refresh($, true)
    $.clock.every(POLL_MS, () => {
      void refresh($)
    })
    void $.ui.open({ id: PANE, title: TITLE })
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
            `The user keeps a ToDo list for this repo and branch at ${current.path} (markdown, shown in a side pane).`,
            'States: `- [ ]` to do, `- [*]` current (at most one), `- [/]` half-done, `- [x]` done. Order is priority; `## Name` headings group the items under them.',
            'A trailing `abc1234..` or `abc1234..def5678` names the commits an item covers; lines indented under an item are its notes.',
            'Read it when the user asks about their tasks or progress. Edit it only when the user asks you to add, change, tick or reorder items; keep the format and everything you do not change as it is.',
          ].join('\n'),
        },
      ],
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const current = await read($, view)
    const press = (i: number) => async () => {
      await change($, (doc, place) => {
        const item = doc.items[i]
        if (item) setState(item, NEXT[item.state], doc, place.head)
      })
    }
    const counts = (['*', '/', ' ', 'x'] as TodoState[])
      .map(state => [state, current.items.filter(item => item.state === state).length] as const)
      .filter(([, n]) => n > 0)
      .map(([state, n]) => `${n} ${{ '*': 'current', '/': 'half-done', ' ': 'to do', x: 'done' }[state]}`)
      .join(' · ')

    return (
      <Box flexDirection="column">
        {current.repo && (
          <Text bold>
            {current.repo} <Text dimColor>@ {current.branch}</Text>
          </Text>
        )}
        {counts && <Text dimColor>{counts}</Text>}
        {current.error && <Text color="error">{current.error}</Text>}
        {current.path && current.items.length === 0 && (
          <Text dimColor>No items yet. /todo add &lt;text&gt;</Text>
        )}
        {sections(current).map(section => (
          <Box key={`todo-group-${section.title ?? ''}`} flexDirection="column" marginTop={1}>
            {section.title !== undefined && (
              <Text bold>
                {section.title}{' '}
                <Text dimColor>
                  {section.rows.filter(row => row.item.state === 'x').length}/{section.rows.length}
                </Text>
              </Text>
            )}
            {section.rows.map(({ item, i }) => (
              // Two columns, as a bulleted list: the checkbox, then the text, whose wrapped
              // lines stay clear of the checkbox.
              <Box key={`todo-row-${i}`} flexDirection="row">
                <Box width={3} flexShrink={0}>
                  <Button key={`todo-${i}`} plain onPress={press(i)}>
                    {GLYPH[item.state]}
                  </Button>
                </Box>
                <Box flexGrow={1} flexShrink={1}>
                  <Text dimColor={item.state === 'x'} bold={item.state === '*'}>
                    {`${i + 1}. ${item.text}`}
                    {item.commits && <Text dimColor>{` ${item.commits}`}</Text>}
                  </Text>
                </Box>
              </Box>
            ))}
          </Box>
        ))}
        {current.path && (
          <Box marginTop={1}>
            <Button key="todo-open" onPress={async () => void (await runCommand($, 'open'))}>
              Open file
            </Button>
          </Box>
        )}
        <Text dimColor>Press a box: to do → current → done. /todo help</Text>
      </Box>
    )
  })
}
