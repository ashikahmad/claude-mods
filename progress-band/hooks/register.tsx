import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Bar, BarColor, Pin, RunStatus, Shown, SourceKind, Spec } from '../types'

// The band shows one spec at a time, from three kinds of folder:
//
//   session  <config>/progress/sessions/<session id>/  this session's own work, its
//            subagents' and its background commands'. Claude and each agent are told
//            the path; the folder is removed when the session ends.
//   folder   any folder a tool writes its own progress into: `/progress watch <folder>`
//            for this session, the `folders` setting for every session.
//   central  <config>/progress/  the account's, seen by every session.
//
// Each *.json in them is either a spec ({ title, summary, bars, ... }) or a watcher
// ({ "command": [argv] }) whose stdout is the spec, run every second while shown. Picking: the
// newest live spec in the first of session, folder, central that has one, unless
// `/progress show <source>` pinned one for this session.
//
// A run ends the way its writer says: `finished: true` or a done/failed state shows the
// result for LINGER_MS, then hides; deleting the file hides it at once. Until then:
//
//   live     updated within its idle buffer (`idleBuffer` seconds, else IDLE_MS), or its
//            `pid` is still running
//   stale    no update for longer than that: drawn dimmed, "no update for 12m", until
//            STALE_SHOW_MS more have passed; then it hides
//   stopped  its `pid` has exited without saying done: drawn dimmed for STOPPED_SHOW_MS
//
// How it learns of changes:
//
//   - The engine watches the session, central and Always-watch folders from SessionStart
//     (only then can a mod name what is watched): a write there is read at once, that
//     file alone, in any session, idle or not.
//   - A folder nothing watches (one added with /progress watch, or every folder when the
//     module loaded mid-session) is listed every POLL_MS; a read only for what changed.
//   - The watch misses events for a file rewritten in place (none until it stops changing):
//     a watched folder with a recent file, quiet for BACKSTOP_AFTER_MS, is listed every
//     BACKSTOP_MS, and a file caught changing without an event is checked every FAST_MS.
//   - A pid is checked every PID_CHECK_MS; a watcher runs every LIVE_TICK_MS while shown.
//   - State changes (stale, ended, stopped, hidden) and the quiet label come from one
//     timer set for the next such moment; with nothing due, there is no timer at all.
//   - Session start, each prompt, each tool call, each turn's end and /progress list
//     every folder once more.
const LIVE_TICK_MS = 1000
const IDLE_MS = 5 * 60 * 1000
const LINGER_MS = 10 * 1000
const STALE_SHOW_MS = 25 * 60 * 1000
const STOPPED_SHOW_MS = 2 * 60 * 1000
// A spec's own idleBuffer is held to this range, in seconds; a running pid keeps a run
// live at most MAX_BUFFER_S after its last update.
const MIN_BUFFER_S = 10
const MAX_BUFFER_S = 24 * 60 * 60
// While nothing watches a folder, it is listed this often.
const POLL_MS = 2000
// The watch can miss events (a file rewritten in place gets none until it stops changing).
// A watched folder with a file changed in the last BACKSTOP_FOR_MS, and no change read for
// BACKSTOP_AFTER_MS, is listed every BACKSTOP_MS; a file caught changing without an event is
// checked every FAST_MS for FAST_FOR_MS after the last such change.
const BACKSTOP_FOR_MS = 30 * 60 * 1000
const BACKSTOP_AFTER_MS = 15 * 1000
const BACKSTOP_MS = 10 * 1000
const FAST_MS = 1000
const FAST_FOR_MS = 30 * 1000
const PID_CHECK_MS = 5000
// A watcher runs every LIVE_TICK_MS while shown, this often while not.
const HIDDEN_WATCHER_MS = 5000
// Redraws come at most this often.
const DRAW_MS = 250
// A read that landed mid-write is tried again this soon.
const RETRY_MS = 300
const MAX_BARS = 4
// A bar has at least this many cells; when its row cannot give it that, bars go to more rows.
const MIN_CELLS = 6

// What a bar's `color` names: the drawn bar's fill, and the terminal's colour for its blocks.
// The terminal takes its own named colours where it has one, so they follow its theme; it has
// no orange or pink, so those are hex. Green, the default, is the theme's success colour.
const BAR_COLORS: Record<BarColor, { fill: string; term: string }> = {
  blue: { fill: '#0A84FF', term: 'blue' },
  purple: { fill: '#BF5AF2', term: 'magenta' },
  orange: { fill: '#FF9F0A', term: '#FF9F0A' },
  teal: { fill: '#30B0C7', term: 'cyan' },
  pink: { fill: '#FF5FA8', term: '#FF5FA8' },
  green: { fill: '#34C759', term: 'success' },
  yellow: { fill: '#FFCC00', term: 'yellow' },
}
const FAILED_FILL = '#FF453A'
const FADED_FILL = '#8E8E93'
// A name it does not know, in any case, is green.
const colorOf = (bar: Bar) => BAR_COLORS[String(bar.color ?? '').trim().toLowerCase() as BarColor] ?? BAR_COLORS.green

const shown = atom({ plugin: 'progress-band', key: 'shown' } as const, null)
const hiddenKey = atom({ plugin: 'progress-band', key: 'hiddenKey' } as const, null)
const pin = atom({ plugin: 'progress-band', key: 'pin' } as const, null as Pin | null)
const watched = atom({ plugin: 'progress-band', key: 'watched' } as const, [] as string[])

const keyOf = (s: Shown) => `${s.dir}/${s.file}#${s.spec.id ?? s.spec.title}`

// Last spec written to `shown`, so an unchanged look does not redraw.
let lastJson = ''

// `updatedAt` in seconds (a common slip) is read as seconds.
const msOf = (t: number | undefined) => (t === undefined || !Number.isFinite(t) ? undefined : t < 1e12 ? t * 1000 : t)

// How long a spec stays live after its last update.
function idleMsOf(spec: Spec) {
  const s = Number(spec.idleBuffer)
  if (!Number.isFinite(s) || s <= 0) return IDLE_MS
  return Math.min(MAX_BUFFER_S, Math.max(MIN_BUFFER_S, s)) * 1000
}

const isEnded = (spec: Spec) => spec.finished === true || spec.state === 'done' || spec.state === 'failed'

// What the band knows of one file. It is read again only when its modified time changes,
// and keeps the last spec read whole, so a read that lands mid-write keeps what is shown.
type Entry = {
  dir: string
  file: string
  path: string
  /** The modified time last read; -1 reads it again at the next look. */
  mtimeMs: number
  /** The last spec read whole (for a watcher, its last good output); null for none. */
  spec: Spec | null
  /** A watcher's command, its last run, its last output and when that changed. */
  command?: string[]
  ranAt?: number
  out?: string
  outAt?: number
  /** The pid's state at its last check. */
  alive?: boolean
  pidAt?: number
  /** When the band first saw the run end, or its pid gone. */
  endedSeen?: number
  stoppedSeen?: number
  /** When the band last read a change in the file. */
  changedAt: number
  /** A read that failed (mid-write) is tried again then. */
  retryAt?: number
  /** Until then the file is checked every FAST_MS: a change was found that no event reported. */
  fastUntil?: number
  statAt?: number
}

const entries = new Map<string, Entry>()
// When each folder was last listed.
const listedAt = new Map<string, number>()
// The folders the engine watches for this session, named at SessionStart.
const engineWatched = new Set<string>()

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/'))
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

async function runWatcher($: EngineInterface, en: Entry, now: number) {
  en.ranAt = now
  try {
    const ran = await $.process.run(en.command ?? [], { timeoutMs: 10_000 })
    if (ran.exitCode !== 0) return
    const spec: Spec = JSON.parse(ran.stdout)
    // Without its own updatedAt, a watcher's spec is as new as the last change in its output.
    const out = ran.stdout.trim()
    if (out !== en.out) {
      en.out = out
      en.outAt = now
    }
    if (spec?.title) en.spec = { ...spec, updatedAt: msOf(spec.updatedAt) ?? en.outAt ?? now }
  } catch {
    // A failed run keeps the last good output.
  }
}

// Reads a file when its modified time is not the one last read.
// `byEvent`: the engine reported this change. A change found any other way in a watched
// folder means its events are being missed (a file rewritten in place, faster than the
// watch reports), so the file is checked every FAST_MS for a while.
async function readEntry($: EngineInterface, dir: string, file: string, mtimeMs: number, now: number, byEvent = false) {
  const path = `${dir}/${file}`
  const existed = entries.has(path)
  let en = entries.get(path)
  if (!en) {
    en = { dir, file, path, mtimeMs: -1, spec: null, changedAt: now }
    entries.set(path, en)
  }
  if (en.mtimeMs === mtimeMs) return
  if (existed && !byEvent && engineWatched.has(dir)) en.fastUntil = now + FAST_FOR_MS
  try {
    const raw = JSON.parse(await $.fs.read(path))
    en.mtimeMs = mtimeMs
    en.changedAt = now
    en.retryAt = undefined
    if (Array.isArray(raw.command)) {
      en.command = raw.command
      await runWatcher($, en, now)
    } else {
      en.command = undefined
      en.spec = raw?.title ? { ...raw, updatedAt: msOf(raw.updatedAt) ?? mtimeMs } : null
    }
  } catch {
    // Mid-write: keep the last good spec, and read it again shortly, since the event for
    // the rest of the write may never come (the engine can merge them).
    en.mtimeMs = -1
    en.retryAt = now + RETRY_MS
    return
  }
}

// Lists one folder (its files only, not its subfolders): reads what changed, drops what went.
async function listDir($: EngineInterface, dir: string, now: number) {
  listedAt.set(dir, now)
  const list = (await $.fs.exists(dir).catch(() => false)) ? await $.fs.list(dir).catch(() => []) : []
  const names = new Set<string>()
  for (const entry of list) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
    names.add(entry.name)
    await readEntry($, dir, entry.name, entry.mtimeMs, now)
  }
  for (const [path, en] of entries) if (en.dir === dir && !names.has(en.file)) entries.delete(path)
}

// One file the engine says changed: read it if it is there, drop it if not.
async function refreshFile($: EngineInterface, path: string, now: number, byEvent = false) {
  const stat = await $.fs.stat(path).catch(() => null)
  if (!stat || stat.kind !== 'file') {
    entries.delete(path)
    return
  }
  const en = entries.get(path)
  if (en) en.statAt = now
  await readEntry($, dirOf(path), nameOf(path), stat.mtimeMs, now, byEvent)
}

// Whether a process still runs; when it cannot tell, it says yes.
async function running($: EngineInterface, pid: number) {
  if (!Number.isInteger(pid) || pid <= 0) return true
  const r = await $.process.run(['kill', '-0', String(pid)], { timeoutMs: 2_000 }).catch(() => null)
  return !r || r.exitCode === 0
}

// What the band makes of one file now; null when it should not show.
function statusOf(en: Entry, now: number): { status: RunStatus; quietMs: number } | null {
  const spec = en.spec
  if (!spec) return null
  const quietMs = Math.max(0, now - (spec.updatedAt ?? en.mtimeMs))
  const idle = idleMsOf(spec)
  if (isEnded(spec)) {
    en.stoppedSeen = undefined
    if (quietMs > idle) return null
    en.endedSeen ??= now
    return now - en.endedSeen <= LINGER_MS ? { status: 'ended', quietMs } : null
  }
  en.endedSeen = undefined
  if (typeof spec.pid === 'number') {
    if (en.alive !== false) {
      en.stoppedSeen = undefined
      return quietMs <= MAX_BUFFER_S * 1000 ? { status: 'live', quietMs } : null
    }
    en.stoppedSeen ??= now
    return now - en.stoppedSeen <= STOPPED_SHOW_MS ? { status: 'stopped', quietMs } : null
  }
  if (quietMs <= idle) return { status: 'live', quietMs }
  if (quietMs <= idle + STALE_SHOW_MS) return { status: 'stale', quietMs }
  return null
}

// The next moment this file's state or label changes, so a timer can wait for it.
function nextChangeOf(en: Entry, st: { status: RunStatus; quietMs: number }, isShown: boolean, now: number) {
  const spec = en.spec as Spec
  const updated = spec.updatedAt ?? en.mtimeMs
  const idle = idleMsOf(spec)
  const at: number[] = []
  if (st.status === 'ended') at.push(Math.min((en.endedSeen ?? now) + LINGER_MS, updated + idle) + 1)
  if (st.status === 'stopped') at.push((en.stoppedSeen ?? now) + STOPPED_SHOW_MS + 1)
  if (st.status === 'live' && typeof spec.pid === 'number') at.push((en.pidAt ?? now) + PID_CHECK_MS)
  if (st.status === 'live' && typeof spec.pid !== 'number') at.push(updated + idle + 1)
  if (st.status === 'stale') {
    at.push(updated + idle + STALE_SHOW_MS + 1)
    // The "no update for …" label: every 5 s under a minute, then each minute.
    if (isShown) {
      const step = st.quietMs < 60_000 ? 5_000 : 60_000
      at.push(updated + (Math.floor(st.quietMs / step) + 1) * step)
    }
  }
  if (en.command) at.push((en.ranAt ?? now) + (isShown ? LIVE_TICK_MS : HIDDEN_WATCHER_MS))
  return Math.min(...at)
}

let central = ''
let sessionDir = ''
let home = ''
let cwd = ''
// Folders the `folders` setting names, watched in every session.
let configured: string[] = []
let options: unknown

type Source = { kind: SourceKind; dir: string; label: string }

const lastPart = (dir: string) => dir.replace(/\/+$/, '').split('/').pop() || dir

// A folder as typed: `~` is home, a relative one is from the session's folder.
function absolute(dir: string) {
  const t = dir.trim().replace(/\/+$/, '')
  if (t === '~' || t.startsWith('~/')) return home + t.slice(1)
  return t.startsWith('/') ? t : `${cwd.replace(/\/+$/, '')}/${t}`
}

// The session's folders, once: session.start and SessionStart may come in either order.
async function init($: EngineInterface) {
  if (central) return
  home = String(await $.env.get('HOME'))
  cwd = String(await $.session.cwd().catch(() => home))
  configured = String((options as { folders?: unknown } | undefined)?.folders ?? '')
    .split(',').map(f => f.trim()).filter(Boolean).map(absolute)
  // The account's own config folder: CLAUDE_CONFIG_DIR when set, else ~/.claude.
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${home}/.claude`
  central = `${String(config).replace(/\/+$/, '')}/progress`
  const id = String(await $.session.id().catch(() => '')).replace(/[^A-Za-z0-9_-]/g, '')
  sessionDir = id ? `${central}/sessions/${id}` : ''
}

async function sources($: EngineInterface): Promise<Source[]> {
  const mine = (await read($, watched).catch(() => [])) as string[]
  const folders = [...new Set([...mine, ...configured])]
  const all: Source[] = [
    ...(sessionDir ? [{ kind: 'session' as const, dir: sessionDir, label: 'session' }] : []),
    ...folders.map(dir => ({ kind: 'folder' as const, dir, label: lastPart(dir) })),
    ...(central ? [{ kind: 'central' as const, dir: central, label: 'central' }] : []),
  ]
  const p = (await read($, pin).catch(() => null)) as Pin | null
  if (!p) return all
  if (p === 'session' || p === 'central') return all.filter(s => s.kind === p)
  return all.filter(s => s.dir === p.folder).concat(all.some(s => s.dir === p.folder) ? [] : [{ kind: 'folder', dir: p.folder, label: lastPart(p.folder) }])
}

// Every source's best run, in the order the band ranks them; and the next moment any changes.
async function candidates($: EngineInterface, now: number, shownPath: string) {
  const found: Shown[] = []
  let nextAt = Infinity
  for (const s of await sources($)) {
    let best: Shown | null = null
    for (const en of entries.values()) {
      if (en.dir !== s.dir) continue
      // A pid is checked every PID_CHECK_MS; once gone, never again.
      if (en.spec && typeof en.spec.pid === 'number' && !isEnded(en.spec) && en.alive !== false
        && (en.pidAt === undefined || now - en.pidAt >= PID_CHECK_MS)) {
        en.alive = await running($, en.spec.pid)
        en.pidAt = now
      }
      // A watcher runs every second while shown, every few while not.
      if (en.command && now - (en.ranAt ?? 0) >= (en.path === shownPath ? LIVE_TICK_MS : HIDDEN_WATCHER_MS)) {
        await runWatcher($, en, now)
      }
      const st = statusOf(en, now)
      if (!st) continue
      nextAt = Math.min(nextAt, nextChangeOf(en, st, en.path === shownPath, now))
      const spec = en.spec as Spec
      // In steps (5 s under a minute, then whole minutes), so a quiet run does not redraw every second.
      const step = st.quietMs < 60_000 ? 5_000 : 60_000
      const it: Shown = { file: en.file, spec, status: st.status, quietMs: Math.floor(st.quietMs / step) * step, source: s.kind, dir: s.dir, label: s.label, others: 0 }
      const better = !best
        || tier(it.status) < tier(best.status)
        || (tier(it.status) === tier(best.status) && (spec.updatedAt ?? 0) > (best.spec.updatedAt ?? 0))
      if (better) best = it
    }
    if (best) found.push(best)
  }
  return { found, nextAt }
}

// Live and ended runs come before stale and stopped ones.
const tier = (s: RunStatus) => (s === 'live' || s === 'ended' ? 0 : 1)
const rank = { session: 0, folder: 1, central: 2 } as const

// The last change read in a folder.
const lastChangeIn = (dir: string) => Math.max(-Infinity, ...[...entries.values()].filter(en => en.dir === dir).map(en => en.changedAt))

// Watched folders with a file changed in the last BACKSTOP_FOR_MS.
function backstopDirs(now: number) {
  const dirs = new Set<string>()
  for (const en of entries.values()) {
    if (engineWatched.has(en.dir) && en.mtimeMs !== -1 && now - en.mtimeMs <= BACKSTOP_FOR_MS) dirs.add(en.dir)
    if (engineWatched.has(en.dir) && en.mtimeMs === -1) dirs.add(en.dir)
  }
  return dirs
}

let timer: Timer | null = null
let busy = false
let again = false
let lastDrawAt = -Infinity

// Works out what to show from what the band knows, draws it if it changed, and sets one
// timer for the next thing that needs a look: a state change, a pid or watcher due, a
// folder nothing watches, or the backstop on a quiet shown run. None due: no timer.
async function settle($: EngineInterface, now: number) {
  const before = (await read($, shown)) as Shown | null
  const shownPath = before ? `${before.dir}/${before.file}` : ''
  const { found, nextAt: changeAt } = await candidates($, now, shownPath)
  // A live run before a stale one; then the first kind with one; within it, the newest.
  const top = found.reduce<Shown | null>((best, s) => {
    if (!best) return s
    if (tier(s.status) !== tier(best.status)) return tier(s.status) < tier(best.status) ? s : best
    if (rank[s.source] !== rank[best.source]) return rank[s.source] < rank[best.source] ? s : best
    return (s.spec.updatedAt ?? 0) > (best.spec.updatedAt ?? 0) ? s : best
  }, null)
  const best = top ? { ...top, others: found.length - 1 } : null
  const json = JSON.stringify(best)
  if (json !== lastJson) {
    lastJson = json
    lastDrawAt = now
    await update($, shown, () => best)
  }

  let nextAt = changeAt
  for (const s of await sources($)) {
    // A folder nothing watches is listed every POLL_MS.
    if (!engineWatched.has(s.dir)) nextAt = Math.min(nextAt, (listedAt.get(s.dir) ?? now) + POLL_MS)
  }
  // A read that landed mid-write is tried again.
  for (const en of entries.values()) if (en.retryAt !== undefined) nextAt = Math.min(nextAt, en.retryAt)
  // Backstop, for events the watch misses: a watched folder holding a file changed in the
  // last BACKSTOP_FOR_MS, quiet in events for BACKSTOP_AFTER_MS, is listed every BACKSTOP_MS;
  // a file caught changing without an event is checked every FAST_MS for a while.
  for (const dir of backstopDirs(now)) {
    nextAt = Math.min(nextAt, Math.max(lastChangeIn(dir) + BACKSTOP_AFTER_MS, (listedAt.get(dir) ?? now) + BACKSTOP_MS))
  }
  for (const en of entries.values()) {
    if (en.fastUntil !== undefined && en.fastUntil > now) nextAt = Math.min(nextAt, (en.statAt ?? now) + FAST_MS)
  }
  timer?.cancel()
  timer = null
  if (Number.isFinite(nextAt)) timer = $.clock.after(Math.max(0, nextAt - now), () => {
    timer = null
    void pulse($)
  })
}

// Runs one piece of work at a time; work asked for meanwhile runs once more after it.
// Work that answers 'defer' leaves the drawing to a timer: a burst of writes draws at most
// every DRAW_MS.
async function serial($: EngineInterface, work: (now: number) => Promise<void | 'defer'>) {
  if (!central) return
  if (busy) {
    again = true
    return
  }
  busy = true
  try {
    do {
      again = false
      const now = await $.clock.now()
      if ((await work(now)) === 'defer') {
        timer?.cancel()
        timer = $.clock.after(Math.max(0, lastDrawAt + DRAW_MS - now), () => {
          timer = null
          void pulse($)
        })
        continue
      }
      await settle($, now)
    } while (again)
  } finally {
    busy = false
  }
}

// A look: every folder listed (a read only for what changed).
const look = ($: EngineInterface) => serial($, async now => {
  for (const s of await sources($)) await listDir($, s.dir, now)
})

// The timer: what is due — reads to try again, folders nothing watches, and the backstop's folder.
const pulse = ($: EngineInterface) => serial($, async now => {
  for (const en of [...entries.values()]) {
    const retry = en.retryAt !== undefined && now >= en.retryAt - 20
    const fast = en.fastUntil !== undefined && en.fastUntil > now && now - (en.statAt ?? 0) >= FAST_MS - 20
    if (retry || fast) await refreshFile($, en.path, now)
  }
  const backstop = backstopDirs(now)
  for (const s of await sources($)) {
    const due = !engineWatched.has(s.dir)
      ? now - (listedAt.get(s.dir) ?? 0) >= POLL_MS - 50
      : backstop.has(s.dir) && now - lastChangeIn(s.dir) >= BACKSTOP_AFTER_MS - 50 && now - (listedAt.get(s.dir) ?? 0) >= BACKSTOP_MS - 50
    if (due) await listDir($, s.dir, now)
  }
})

// A file the engine says changed: that file alone. Redraws come at most every DRAW_MS.
async function changed($: EngineInterface, path: string) {
  if (!path.endsWith('.json')) return
  const dirs = (await sources($)).map(s => s.dir)
  if (!dirs.includes(dirOf(path))) return
  await serial($, async now => {
    await refreshFile($, path, now, true)
    return now - lastDrawAt < DRAW_MS ? 'defer' : undefined
  })
}

// A source change (/progress show, watch, unwatch): show what is there now.
function rescan() {
  lastJson = ''
}

// What Claude and each agent are told: where this session's progress goes.
const folderNote = () =>
  `Progress band: this session's progress folder is ${sessionDir}. ` +
  `Only when work runs for minutes and has countable progress (a test run, a build, a batch) ` +
  `write a spec there, as the progress-band skill describes; skip it for short tasks. ` +
  `End the run by setting "finished": true (or deleting the file), set "idleBuffer" (seconds) above ` +
  `the longest gap between updates, and give "pid" when a process of its own does the work. ` +
  `Use ${central} only when every session should see it.`

export const register: Register = (on, opts) => {
  options = opts

  on('session.start', async ($, e, next) => {
    await init($)
    await $.command.register({
      name: 'progress',
      description: 'Progress band: what it shows and from where; show a source, hide a run, watch a folder',
      argumentHint: 'show [session | central | <folder>] | hide | watch <folder> | unwatch <folder>',
    })
    await look($)

    return next(e)
  })

  // Only SessionStart can name what the engine watches: the session's folder, central and
  // the Always-watch folders, made first where they are ours, so they can be watched before
  // the first spec is written. A module loaded mid-session never gets here, and lists them
  // on a timer instead.
  on('classic.SessionStart', async ($, e, next) => {
    const answered = await next(e)
    await init($)
    const ours = [central, sessionDir].filter(Boolean)
    await $.process.run(['mkdir', '-p', ...ours], { timeoutMs: 2_000 }).catch(() => undefined)
    const dirs: string[] = []
    for (const dir of [...ours, ...configured]) {
      if (await $.fs.exists(dir).catch(() => false)) dirs.push(dir)
    }
    for (const dir of dirs) engineWatched.add(dir)
    await look($)
    return { ...answered, watchPaths: [...(answered.watchPaths ?? []), ...dirs] }
  })

  on('classic.FileChanged', async ($, e, next) => {
    await changed($, e.file_path)
    return next(e)
  })

  // Claude learns this session's folder from its system prompt; each agent from its brief.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    if (!sessionDir) return r
    return { sections: [...r.sections, { id: 'progress-band:folder', text: folderNote(), scope: 'session' as const }] }
  })

  on('agent.spawn', ($, e, next) => (sessionDir ? next({ ...e, prompt: `${e.prompt}\n\n${folderNote()}` }) : next(e)))

  // The session's folder goes with the session. A /clear goes on in this process with the
  // same folder and its watch, so it stays until the session really ends.
  on('session.end', async ($, e, next) => {
    if (e.reason !== 'clear' && sessionDir.includes('/progress/sessions/')) {
      await $.process.run(['rm', '-rf', sessionDir], { timeoutMs: 2_000 }).catch(() => undefined)
    }
    return next(e)
  })

  on('prompt.submit', ($, e, next) => {
    void look($)
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    void look($)
    return result
  })

  on('turn.complete', ($, e, next) => {
    void look($)
    return next(e)
  })

  on('command.run', { command: 'progress' }, async ($, e) => {
    const args = e.args.trim()
    const [verb = ''] = args.split(/\s+/)
    const rest = args.slice(verb.length).trim()
    const say = (text: string) => ({ text })

    if (verb === 'hide') {
      await look($)
      const current = await read($, shown)
      if (!current) return say('Nothing is showing.')
      await update($, hiddenKey, () => keyOf(current))
      return say(`Hidden until a new run: ${current.spec.title}`)
    }
    if (verb === 'show') {
      await update($, hiddenKey, () => null)
      const to: Pin | null = !rest ? null : rest === 'session' || rest === 'central' ? rest : { folder: absolute(rest) }
      await update($, pin, () => to)
      rescan()
      await look($)
      const current = await read($, shown)
      const from = !to ? 'whichever source has a live run (session, then watched folders, then central)' : typeof to === 'string' ? to : to.folder
      return say(`${to ? 'Pinned to' : 'Showing'} ${from}. ${current ? `Now: ${current.spec.title}` : 'Nothing live there right now.'}`)
    }
    if (verb === 'watch' || verb === 'unwatch') {
      if (!rest) return say(`Usage: /progress ${verb} <folder>`)
      const dir = absolute(rest)
      await update($, watched, list => (verb === 'watch' ? (list.includes(dir) ? list : [...list, dir]) : list.filter(d => d !== dir)))
      rescan()
      await look($)
      return say(verb === 'watch' ? `Watching ${dir} for this session.` : `No longer watching ${dir}.`)
    }

    // No verb: what is shown, from where, and every source with what is live in it.
    await look($)
    const current = await read($, shown)
    const p = await read($, pin)
    const all = (await candidates($, await $.clock.now(), '').catch(() => ({ found: [] as Shown[] }))).found
    const how = (dir: string) => (engineWatched.has(dir) ? 'watched' : `polled every ${POLL_MS / 1000} s`)
    const lines = [
      current
        ? `Showing ${current.spec.title} (${current.spec.summary ?? ''}), ${current.status}, from ${current.label}: ${current.dir}/${current.file}`
        : 'Nothing to show; asleep.',
      `Source: ${!p ? 'auto (session, then watched folders, then central)' : typeof p === 'string' ? `pinned to ${p}` : `pinned to ${p.folder}`}`,
      'Folders:',
      ...(await sources($)).map(s => `  ${s.label}: ${s.dir} (${how(s.dir)})`),
      ...(all.length > 1 ? [`Also live: ${all.filter(s => !current || keyOf(s) !== keyOf(current)).map(s => `${s.spec.title} (${s.label})`).join(', ')}`] : []),
      'Usage: /progress show [session | central | <folder>] | hide | watch <folder> | unwatch <folder>',
    ]
    return say(lines.join('\n'))
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, shown)
    if (e.props.hasSurvey || !current || (await read($, hiddenKey)) === keyOf(current)) {
      return next(e)
    }

    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    // Not every surface draws SVG (the terminal does not): those keep the block bars.
    const Svg = 'Svg' in els ? els.Svg : undefined
    // The terminal draws its bars with block characters; the other surfaces draw them.
    const isTerminal = e.surface === 'terminal'
    const { spec } = current
    // A stale or stopped run is drawn dimmed, with why.
    const faded = current.status === 'stale' || current.status === 'stopped'
    const quiet = current.quietMs ?? 0
    const mins = Math.floor(quiet / 60_000)
    const ago = quiet < 60_000 ? `${Math.max(5, Math.floor(quiet / 1000))}s` : mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}`
    const why = current.status === 'stopped' ? 'stopped' : current.status === 'stale' ? `no update for ${ago}` : ''
    const bars = (spec.bars ?? []).slice(0, MAX_BARS)

    const countOf = (bar: Bar) => bar.text ?? `${bar.done}/${bar.total}`
    const markOf = (bar: Bar) =>
      bar.failed ? `✗${bar.failed}` : bar.state === 'done' ? '✓' : ''
    const gap = 3
    // Each bar whole, in the fewest rows that give every bar MIN_CELLS, spread as evenly as
    // they go: four bars that fit three to a row draw two by two, not three and one.
    const fixed = Math.max(0, ...bars.map(b => b.label.length + countOf(b).length + markOf(b).length + 3))
    const slotFor = (n: number) => Math.floor((e.props.bodyColumns - gap * (n - 1)) / n)
    let fit = bars.length
    while (fit > 1 && slotFor(fit) - fixed < MIN_CELLS) fit -= 1
    const rowCount = bars.length ? Math.ceil(bars.length / fit) : 0
    const perRow = rowCount ? Math.ceil(bars.length / rowCount) : 0
    const rows = Array.from({ length: rowCount }, (_, r) => bars.slice(r * perRow, (r + 1) * perRow))
    const slot = perRow ? slotFor(perRow) : 0
    const cells = Math.max(MIN_CELLS, Math.min(30, slot - fixed))
    // In a grid each column's labels, counts and marks take the width of its widest, so its
    // bars start and end together whatever their labels.
    const grid = rowCount > 1
    const widest = (f: (b: Bar) => number) =>
      Array.from({ length: perRow }, (_, j) => Math.max(0, ...bars.filter((_, i) => i % perRow === j).map(f)))
    const labelW = widest(b => b.label.length)
    const countW = widest(b => countOf(b).length)
    const markW = widest(b => markOf(b).length)

    // Off the terminal: a thin bar of its own, drawn as SVG so the passed part (the bar's
    // colour), the failed part (red) and what is left (a dim track) keep their shares; a
    // native progress bar has one fill and a label of its own. Faded: all grey, dimmed.
    const svgBar = (bar: Bar) => {
      const total = Math.max(bar.total, bar.done, 1)
      const done = Math.min(100, (bar.done / total) * 100)
      const failed = bar.failed ? Math.min(done, Math.max(2, (bar.failed / total) * 100)) : 0
      const passed = Math.max(0, done - failed)
      // Percent widths, no stretched viewBox: the whole bar's ends are rounded (a 3 px
      // clip), the parts inside it are square.
      return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="6">`
        + `<defs><clipPath id="bar"><rect width="100%" height="6" rx="3" ry="3"/></clipPath></defs>`
        + `<g clip-path="url(#bar)"${faded ? ' opacity="0.4"' : ''}>`
        + `<rect width="100%" height="6" fill="${FADED_FILL}" fill-opacity="0.25"/>`
        + `<rect width="${passed.toFixed(2)}%" height="6" fill="${faded ? FADED_FILL : colorOf(bar).fill}"/>`
        + `<rect x="${passed.toFixed(2)}%" width="${failed.toFixed(2)}%" height="6" fill="${faded ? FADED_FILL : FAILED_FILL}"/>`
        + `</g></svg>`
    }

    const drawDrawn = (bar: Bar, i: number) => {
      const mark = markOf(bar)
      const col = i % perRow
      return (
        <Box key={`bar-${i}`} flexDirection="row" alignItems="center" gap={1} flexGrow={1} minWidth={0}>
          <Box flexShrink={0} minWidth={grid ? labelW[col] : undefined}><Text dimColor={faded || bar.state === 'pending'}>{bar.label}</Text></Box>
          {/* One row: the bar fills what is left. A grid: every bar the terminal's cells
              wide, so all columns' bars match, as they do there. */}
          <Box {...(grid ? { width: cells, flexShrink: 0 } : { flexGrow: 1, minWidth: 4 })}>
            {Svg && <Svg source={svgBar(bar)} alt={`${bar.label} ${countOf(bar)}${bar.failed ? `, ${bar.failed} failed` : ''}`} height={6} />}
          </Box>
          <Box flexShrink={0} minWidth={grid ? countW[col] : undefined}><Text dimColor={faded}>{countOf(bar)}</Text></Box>
          {/* In a grid a column with any mark keeps its place, so a bar without one ends with the rest. */}
          {(mark || (grid && markW[col] > 0)) && (
            <Box flexShrink={0} minWidth={grid ? markW[col] : undefined}>
              {mark ? (faded ? <Text dimColor>{mark}</Text> : <Text color={bar.failed ? 'error' : 'success'}>{mark}</Text>) : <Text> </Text>}
            </Box>
          )}
        </Box>
      )
    }

    const drawBar = (bar: Bar, i: number) => {
      const total = Math.max(bar.total, bar.done, 1)
      const done = Math.min(cells, Math.round((bar.done / total) * cells))
      const failed = bar.failed ? Math.min(done || 1, Math.max(1, Math.round((bar.failed / total) * cells))) : 0
      const passed = Math.max(0, done - failed)
      const rest = Math.max(0, cells - passed - failed)
      const mark = markOf(bar)

      // In a grid each bar takes its slot, so the columns line up row to row.
      return (
        <Box key={`bar-${i}`} flexDirection="row" width={rowCount > 1 ? slot : undefined} flexShrink={0}>
          <Text dimColor={faded || bar.state === 'pending'}>{grid ? bar.label.padEnd(labelW[i % perRow]) : bar.label} </Text>
          {/* Stale or stopped: the whole bar dim, no colour, so it reads as not moving. */}
          {faded ? <Text dimColor>{'█'.repeat(passed + failed)}</Text> : <Text color={colorOf(bar).term}>{'█'.repeat(passed)}</Text>}
          {!faded && <Text color="error">{'█'.repeat(failed)}</Text>}
          <Text dimColor>{'░'.repeat(rest)}</Text>
          <Text dimColor={faded}> {countOf(bar)}</Text>
          {mark && (faded ? <Text dimColor> {mark}</Text> : <Text color={bar.failed ? 'error' : 'success'}> {mark}</Text>)}
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        {/* In the terminal a rule keeps the band apart from the transcript; the desktop
            draws the band in a card of its own. */}
        {isTerminal && <Text dimColor wrap="truncate-end">{'─'.repeat(e.props.bodyColumns)}</Text>}
        <Box flexDirection="row" gap={2}>
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text wrap="truncate-end">
              {spec.icon ? `${spec.icon} ` : ''}
              <Text bold={!faded} dimColor={faded}>{spec.title}</Text>
              {/* Muted and uncoloured: the bars carry the colour. */}
              {spec.summary ? <Text dimColor>{`  (${spec.summary})`}</Text> : ''}
              {/* The one part of a faded run in colour: why it is faded. */}
              {why ? <Text color="warning">{`  · ${why}`}</Text> : ''}
            </Text>
          </Box>
          {/* Where it comes from, quietly at the end: session, central or the folder's
              name, and how many other sources have a live run. */}
          <Box flexShrink={0}>
            <Text dimColor>{(current.others ?? 0) > 0 ? `${current.label ?? ''} · +${current.others}` : (current.label ?? '')}</Text>
          </Box>
          {/* A plain muted ✕ on the desktop (the terminal has its [-]): hides this run
              until a new one starts, as /progress hide does. */}
          {!isTerminal && (
            <Box flexShrink={0}>
              <Button key="progress-hide" plain dimColor label="✕" onPress={() => void update($, hiddenKey, () => keyOf(current))} />
            </Box>
          )}
        </Box>
        {rows.map((row, r) => (
          <Box key={`row-${r}`} flexDirection="row" gap={gap}>
            {row.map((bar, j) => (isTerminal || !Svg ? drawBar : drawDrawn)(bar, r * perRow + j))}
            {/* Off the terminal bars grow to fill their row: a short last row keeps
                empty places, so its bars stay the width of those above. */}
            {!isTerminal && Svg && Array.from({ length: perRow - row.length }, (_, k) => (
              <Box key={`empty-${r}-${k}`} flexGrow={1} minWidth={0} />
            ))}
          </Box>
        ))}
      </Box>
    )
  })
}
