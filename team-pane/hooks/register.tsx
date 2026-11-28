import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Action, Activity, Collapsed, History, Peek, HistoryEntry, Lead, Roster, Seen, Task, Tasks } from '../types'
import { LEAD_BODY, bodyColor, mascot, type Mood } from './mascot'
import { KINDS, guessRole, type Kind } from './roles'
import { TASK_EMOJI, isOlderThan, lastLine, parseNotification, pickEmoji, shortModel, span } from './tasks'

const PANE = 'team'
const KEEP = 3
// The main chat's key in `activity` and a task's `owner` when the lead started it.
const LEAD = 'lead'
const HOUR = 3_600_000
// Anything idle or finished longer than this is forgotten.
const FORGET_MS = 24 * HOUR

const activity = atom({ plugin: 'team-pane', key: 'activity' } as const, {} as Activity, { shape: 'activity-1' })
const roster = atom({ plugin: 'team-pane', key: 'roster' } as const, {} as Roster, { shape: 'roster-1' })
const history = atom({ plugin: 'team-pane', key: 'history' } as const, {} as History, { shape: 'history-1' })
const seen = atom({ plugin: 'team-pane', key: 'seen' } as const, {} as Seen, { shape: 'seen-1' })
const tasks = atom({ plugin: 'team-pane', key: 'tasks' } as const, {} as Tasks, { shape: 'tasks-1' })
const lead = atom({ plugin: 'team-pane', key: 'lead' } as const, { isTurnRunning: false } as Lead)
const collapsed = atom({ plugin: 'team-pane', key: 'collapsed' } as const, {} as Collapsed)
// Off the terminal there is no main view to switch, and in it an agent the app no
// longer lists has no thread to open: a tap opens a peek at the agent's latest
// replies and actions in its card instead.
const peek = atom({ plugin: 'team-pane', key: 'peek' } as const, null as Peek | null)
const PEEK_ROWS = 10
// How far a desktop title button is pulled left, in cells, to undo its label inset.
const DESKTOP_BUTTON_INSET = -0.5
// Hide agents closed for longer than this many hours (24 at most: older ones are forgotten).
const idleHours = atom({ plugin: 'team-pane', key: 'idleHours' } as const, 1)
const tick = atom({ plugin: 'team-pane', key: 'tick' } as const, 0)
// Kinds a model gave, by agent id, when roles are classified by model: kept in
// $.state so a reload or a history read never asks again.
const modelKinds = atom({ plugin: 'team-pane', key: 'modelKinds' } as const, {} as Record<string, string>)
// The setting "Classify roles by": guess (keywords, free) or model (one small model call per agent).
let classifyBy: 'guess' | 'model' = 'guess'
// Agents asked about (or being asked) in this module's life.
const asked = new Set<string>()
async function classifyByModel($: any, id: string, scope: string) {
  if (classifyBy !== 'model' || asked.has(id) || !scope.trim()) return
  asked.add(id)
  const known = await read($, modelKinds).catch(() => ({}) as Record<string, string>)
  if (known[id]) return
  try {
    const kind = await $.model.classify(scope.slice(0, 600), KINDS)
    if (kind && (KINDS as readonly string[]).includes(kind)) await update($, modelKinds, all => ({ ...all, [id]: kind }))
  } catch {
    // Offline or refused: the keyword guess stays. Another reload may try again.
    asked.delete(id)
  }
}
// Each running command's latest output line, and when its output last grew.
// Kept in the module: the timer redraws anyway, and a reload starts it over.
const tails = new Map<string, { size: number; line?: string; changedAt: number; unreadable?: boolean }>()
// While the "Hide idle after" picker holds the pane's focus ring, the timer does
// not redraw: a redraw every 1.25 s resets a terminal picker the person has open.
let pickerFocused = false
let pickerFocusedAt = 0
// The ring may leave the pane without a word to the pane; after a minute, redraw again.
const pickerHolds = () => pickerFocused && Date.now() - pickerFocusedAt < 60_000
// Commands this pane saw end or forgot: a history read never brings them back.
// Kept in $.state too, so a reload (which starts the module over) remembers them:
// a notice delivered into a running turn is not in the history to say so again.
const settled = new Set<string>()
const settledIds = atom({ plugin: 'team-pane', key: 'settled' } as const, [] as string[])
async function saveSettled($: any) {
  const ids = [...settled].slice(-300)
  await safe(update($, settledIds, old => (old.length === ids.length && old.every((x, i) => x === ids[i]) ? old : ids)))
}
async function loadSettled($: any) {
  const ids = (await read($, settledIds).catch(() => [])) as string[]
  for (const id of ids) settled.add(id)
}

// "Task — M1 step 5, **records rework** (server, …):" → one plain sentence.
function taskFrom(prompt: string): string | undefined {
  const m = prompt.match(/Task\s*[—:-]+\s*([^\n]{8,240})/)
  return m?.[1]?.replace(/\*\*/g, '').replace(/[`]/g, '').replace(/[:.]\s*$/, '').trim()
}

const base = (p: unknown) => (typeof p === 'string' ? p.split('/').pop() ?? p : '')
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

function describe(tool: string, a: Record<string, unknown>): string {
  const s = (k: string) => (typeof a[k] === 'string' ? (a[k] as string) : '')
  switch (tool) {
    case 'Bash': return clip(s('description') || s('command'), 140)
    case 'Read': return `Reading ${base(a.file_path)}`
    case 'Edit': return `Editing ${base(a.file_path)}`
    case 'Write': return `Writing ${base(a.file_path)}`
    case 'Grep': return clip(`Searching for “${s('pattern')}”`, 140)
    case 'Glob': return clip(`Looking for ${s('pattern')}`, 140)
    case 'Agent': return clip(`Asking a helper: ${s('description')}`, 140)
    case 'SendMessage': return 'Sending a message'
    default: return clip(tool.startsWith('mcp__') ? tool.split('__').slice(2).join(' ') || tool : tool, 140)
  }
}

// A background command's name: its description, else its command's first line.
function label(a: Record<string, unknown>): string {
  const d = typeof a.description === 'string' ? a.description.trim() : ''
  const c = typeof a.command === 'string' ? (a.command.split('\n')[0] ?? '').trim() : ''
  return d || c || 'Background command'
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

// "14:32", or "Mon 14:32" when it was another day.
function clock(at: number, now: number): string {
  const d = new Date(at)
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

// Each teammate's own frame: its own phase, and a slightly different pace,
// so two of them never move in step.
function beat(frame: number, n: number, slow: number): number {
  const pace = slow * (1 + (n % 3) * 0.35)
  return Math.floor((frame + n * 7) / pace)
}

// Awake: running or about to; idle time counts from when an agent stops being so.
const isLive = (s: string) => s === 'running' || s === 'pending'
// AT WORK: awake, or waiting on something of its own (a command, an approval, a helper).
const isAtWork = (s: string) => isLive(s) || s === 'waiting'
const moodOf = (s: string): Mood =>
  s === 'running' ? 'working' : s === 'pending' ? 'still' : s === 'failed' ? 'failed' : s === 'killed' ? 'killed' : 'asleep'
const safe = (p: Promise<unknown>) => p.catch(() => undefined)

// A background command as the Bash result reports it: its id, whether its agent
// parks until it ends, and the output file named in the text Claude reads.
function startedTask(ran: unknown, text: string | undefined): { id: string; wakesOwner: boolean; endsWithTurn: boolean; outputPath?: string } | undefined {
  const r = (ran ?? {}) as Record<string, unknown>
  const id = typeof r.backgroundTaskId === 'string' ? r.backgroundTaskId : undefined
  if (!id) return undefined
  const outputPath = (typeof r.backgroundOutputPath === 'string' ? r.backgroundOutputPath : undefined)
    ?? text?.match(/(\/[^\s'"`]+\.output)\b/)?.[1]
  return { id, wakesOwner: r.backgroundWakesOwner === true, endsWithTurn: r.backgroundEndsWithFinalResponse === true, outputPath }
}

// Ends running commands, by id, with how and when.
function endTasks(all: Tasks, ends: { id: string; status: Task['status']; durationMs?: number }[], now: number): Tasks {
  let out: Tasks | undefined
  for (const n of ends) {
    settled.add(n.id)
    const t = (out ?? all)[n.id]
    if (!t || t.status !== 'running') continue
    out ??= { ...all }
    out[n.id] = { ...t, status: n.status, endedAt: now, durationMs: n.durationMs ?? (t.startedAt !== undefined ? now - t.startedAt : undefined) }
  }
  return out ?? all
}

function addTask(all: Tasks, t: Omit<Task, 'emoji' | 'status'> & { status?: Task['status'] }): Tasks {
  if (all[t.id] || settled.has(t.id)) return all
  const inUse = new Set(Object.values(all).filter(x => x.status === 'running').map(x => x.emoji))
  return { ...all, [t.id]: { ...t, status: t.status ?? 'running', emoji: pickEmoji(t.id, inUse) } }
}

// Each running command's output file: when it grew, read its last few KB for
// the last line. A file the mod may not read leaves the row without one.
async function refreshTails($: any, all: Tasks) {
  for (const t of Object.values(all)) {
    if (t.status !== 'running' || !t.outputPath) { tails.delete(t.id); continue }
    const was = tails.get(t.id)
    if (was?.unreadable) continue
    try {
      const { size, mtimeMs } = await $.fs.stat(t.outputPath)
      if (was && was.size === size) continue
      const offset = Math.max(0, size - 4096)
      const text = size === 0 ? '' : String(await $.fs.read(t.outputPath, { offset, length: size - offset }))
      tails.set(t.id, { size, line: lastLine(text) ?? was?.line, changedAt: size > 0 ? (mtimeMs || Date.now()) : (was?.changedAt ?? t.startedAt ?? Date.now()) })
    } catch (err) {
      // Refused: give up on it. Missing (not written yet): try again next time.
      if (/EACCES|EPERM|denied|refus|not allowed/i.test(String(err))) tails.set(t.id, { size: 0, changedAt: Date.now(), unreadable: true })
    }
  }
}

// Claude's own task list, per loop (LEAD or an agent's id), from the calls that
// keep it: TodoWrite, TaskCreate/TaskUpdate, and the desktop app's update_plan.
type Step = { id?: string; text: string; active?: string; status: string }
const plans = new Map<string, Step[]>()

function trackPlan(owner: string, tool: string, input: Record<string, unknown>, ran: unknown) {
  const steps = plans.get(owner) ?? []
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
  if (tool === 'TodoWrite' && Array.isArray(input.todos)) {
    plans.set(owner, (input.todos as any[]).map(t => ({ text: String(t?.content ?? ''), active: str(t?.activeForm), status: String(t?.status ?? 'pending') })))
  } else if (/wrap_up$/.test(tool)) {
    plans.set(owner, steps.map(s => ({ ...s, status: 'completed' })))
  } else if (/update_plan$/.test(tool)) {
    if (Array.isArray(input.items)) {
      plans.set(owner, (input.items as any[]).map(t => ({ text: String(t?.content ?? ''), status: String(t?.status ?? 'pending') })))
      return
    }
    const next = steps.map(s => ({ ...s }))
    const at = (n: unknown) => (typeof n === 'number' ? next[n - 1] : undefined)
    if (input.advance === true) {
      const i = next.findIndex(s => s.status === 'in_progress')
      if (i >= 0) next[i]!.status = 'completed'
      const p = next.findIndex(s => s.status === 'pending')
      if (p >= 0) next[p]!.status = 'in_progress'
    }
    if (Array.isArray(input.done)) for (const n of input.done) { const s = at(n); if (s) s.status = 'completed' }
    const start = at(input.start)
    if (start) { for (const s of next) if (s.status === 'in_progress') s.status = 'pending'; start.status = 'in_progress' }
    plans.set(owner, next)
  } else if (tool === 'TaskCreate') {
    const r = (ran ?? {}) as Record<string, any>
    const id = str(r.task?.id) ?? str(r.id) ?? String(steps.length + 1)
    plans.set(owner, [...steps, { id, text: str(input.subject) ?? '', active: str(input.activeForm), status: 'pending' }])
  } else if (tool === 'TaskUpdate' && input.taskId !== undefined) {
    const id = String(input.taskId)
    plans.set(owner, input.status === 'deleted'
      ? steps.filter(s => s.id !== id)
      : steps.map(s => (s.id === id ? { ...s, status: str(input.status) ?? s.status, text: str(input.subject) ?? s.text, active: str(input.activeForm) ?? s.active } : s)))
  }
}

// The step in progress, as Claude names it while working on it.
function currentStep(owner: string): string | undefined {
  const s = plans.get(owner)?.find(x => x.status === 'in_progress')
  return s ? (s.active || s.text) : undefined
}

// The agent's latest replies (💬) and actions (↳), newest last, from its own rows.
async function fetchPeek($: any, id: string) {
  try {
    const rows = await $.session.messages({ agentId: id, last: 40 })
    const items: string[] = []
    for (const m of (Array.isArray(rows) ? rows : []) as any[]) {
      if (m.role !== 'assistant') continue
      const text = typeof m.text === 'string' ? m.text.replace(/\s+/g, ' ').trim() : ''
      if (text) items.push(`💬 ${text}`)
      for (const u of (m.toolUses ?? []) as any[]) items.push(`↳ ${describe(String(u.tool), (u.input ?? {}) as Record<string, unknown>)}`)
    }
    const lines = items.slice(-PEEK_ROWS)
    await update($, peek, p => (p?.id === id ? { id, lines } : p))
  } catch (err) {
    await safe(update($, peek, p => (p?.id === id ? { id, lines: [], error: 'Its messages are not available here.' } : p)))
  }
}

// Forget what has been idle or finished for a day; finished commands after an hour.
async function prune($: any, now: number) {
  const old = (at: number | undefined) => isOlderThan(at, now, FORGET_MS)
  const keep = <T,>(all: Record<string, T>, drop: (v: T, id: string) => boolean) => {
    const entries = Object.entries(all)
    const kept = entries.filter(([id, v]) => !drop(v, id))
    return kept.length === entries.length ? all : Object.fromEntries(kept)
  }
  await safe(update($, seen, all => keep(all, v => !isLive(v.status) && old(v.idleSince ?? v.firstAt))))
  await safe(update($, roster, all => keep(all, v => old(v.at))))
  await safe(update($, activity, (all: Activity) => keep(all, (v, id) => id !== LEAD && old(v.lastAt))))
  // A command rebuilt from the history may belong to a process that is gone: once
  // its output has been still for 10 minutes, let it go.
  const stale = (v: Task) => v.startedAt === undefined && isOlderThan(tails.get(v.id)?.changedAt ?? v.recoveredAt ?? 0, now, 10 * 60_000)
  await safe(update($, tasks, (all: Tasks) => keep(all, (v, id) => {
    const drop = v.status === 'running' ? old(v.startedAt) || stale(v) : isOlderThan(v.endedAt ?? v.startedAt ?? 0, now, HOUR)
    if (drop) { settled.add(id); tails.delete(id) }
    return drop
  })))
  await saveSettled($)
}

// The teammates this session started, read from its own transcript: each Agent
// call (its short task line, brief and type), the id it got, and what the task
// notifications said about it since. One read, every 2 minutes, never while drawing.
let reading = false
async function readHistory($: any) {
  if (reading) return
  reading = true
  try {
    const found = await $.session.messages()
    if (!Array.isArray(found)) return
    const next: History = {}
    const started: { id: string; label: string; toolUseId?: string; outputPath?: string; wakesOwner: boolean }[] = []
    const ended = new Map<string, Task['status']>()
    let order = 0
    const set = (id: string, state: HistoryEntry['state']) => { const h = next[id]; if (h) next[id] = { ...h, state } }
    for (const m of found as any[]) {
      for (const u of (m.toolUses ?? []) as any[]) {
        const input = (u.input ?? {}) as Record<string, unknown>
        const out = `${u.text ?? ''} ${typeof u.result === 'string' ? u.result : JSON.stringify(u.result ?? '')}`
        if (u.tool === 'Agent') {
          const id = out.match(/agentId:\s*([A-Za-z0-9_-]+)/)?.[1]
          if (!id) continue
          const description = String(input.description ?? '')
          const prompt = String(input.prompt ?? '')
          const type = String(input.subagent_type ?? 'general-purpose')
          const guess = guessRole({ type, description, prompt })
          next[id] = {
            order: order++, description, type, state: 'running',
            role: guess.title, kind: guess.kind,
            task: taskFrom(prompt) ?? description,
          }
          void classifyByModel($, id, guess.scope)
        } else if (u.tool === 'SendMessage' && typeof input.to === 'string' && /Resuming agent|queued/i.test(out)) {
          set(input.to, 'running')
        } else if (u.tool === 'TaskStop' && !u.isError && typeof (input.task_id ?? input.shell_id) === 'string') {
          const stopped = String(input.task_id ?? input.shell_id)
          set(stopped, 'done')
          ended.set(stopped, 'killed')
        } else if (u.tool === 'Bash') {
          const bg = startedTask(u.result, u.text)
          if (bg) started.push({ ...bg, label: label(input), toolUseId: u.tool_use_id })
        }
      }
      const text = typeof m.text === 'string' ? m.text : ''
      for (const n of parseNotification(text)) ended.set(n.id, n.status)
      if (text.includes('<task-notification>')) {
        for (const n of text.split('<task-notification>').slice(1)) {
          const id = n.match(/<task-id>([^<]+)<\/task-id>/)?.[1]?.trim()
          const summary = n.match(/<summary>([^<]*)<\/summary>/)?.[1] ?? ''
          if (!id) continue
          if (/waiting on its own background work/i.test(summary)) set(id, 'waiting')
          else if (/fail|kill|error/i.test(summary)) set(id, 'failed')
          else if (/finished|completed|stopped/i.test(summary)) set(id, 'done')
        }
      }
    }
    await update($, history, all => (JSON.stringify(all) === JSON.stringify(next) ? all : next))
    // The lead's background commands from before the pane loaded: still running
    // unless a notice ended them. Their start time is not known.
    const now = Date.now()
    const open = started.filter(t => !ended.has(t.id))
    await update($, tasks, all => {
      const closed = endTasks(all, [...ended].map(([id, status]) => ({ id, status })), now)
      return open.reduce((acc, t) => addTask(acc, { id: t.id, owner: LEAD, label: t.label, outputPath: t.outputPath, wakesOwner: t.wakesOwner, toolUseId: t.toolUseId, recoveredAt: now }), closed)
    })
    await saveSettled($)
  } catch {
    // Keep the last history; the live hooks still work.
  } finally {
    reading = false
  }
}

export const register: Register = (on, options) => {
  classifyBy = (options as { classifyBy?: unknown } | undefined)?.classifyBy === 'model' ? 'model' : 'guess'
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'team', description: 'Show what the team of agents is doing' })
    void $.ui.open({ id: PANE, title: 'Team' })
    // Every few seconds: remember every agent seen (the engine drops finished
    // ones from its list), note when each stopped working, and redraw.
    // Agents already running (or finished) when the pane loads: learn them now.
    // Remember what ended before a reload, then rebuild from the history.
    void loadSettled($).then(() => readHistory($))
    let beat = 0
    $.clock.every(1250, () => {
      void (async () => {
        const redraw = () => (pickerHolds() ? Promise.resolve() : update($, tick, n => n + 1).then(() => undefined))
        if (beat++ % 4 !== 0) return void (await redraw())
        const agents = await $.agent.list()
        const now = Date.now()
        if (beat % 96 === 1) void readHistory($)
        await safe(refreshTails($, await read($, tasks)))
        const open = await read($, peek).catch(() => null)
        if (open) await safe(fetchPeek($, open.id))
        if (beat % 48 === 1) await safe(prune($, now))
        await update($, seen, all => {
          let changed = false
          const merged: Seen = { ...all }
          for (const a of agents) {
            const was = all[a.id]
            const idleSince = isLive(a.status) ? undefined : (was?.idleSince ?? now)
            const model = a.model ?? was?.model
            if (!was || was.status !== a.status || was.description !== a.description || was.model !== model) changed = true
            merged[a.id] = { description: a.description, type: a.type, status: a.status, firstAt: was?.firstAt ?? now, idleSince, model }
          }
          // Gone from the engine's list while we thought it was working: it ended.
          for (const [id, one] of Object.entries(all)) {
            if (!agents.some(a => a.id === id) && isLive(one.status)) {
              merged[id] = { ...one, status: 'completed', idleSince: now }
              changed = true
            }
          }
          return changed ? merged : all
        }).catch(() => undefined)
        await redraw()
      })()
    })
    return next(e)
  })

  on('command.run', { command: 'team' }, async ($, e) => {
    const [verb, value] = String((e as { args?: string }).args ?? '').trim().split(/\s+/)
    if (verb === 'classify-by') {
      if (value !== 'model' && value !== 'guess') {
        return { text: `Roles are classified by ${classifyBy}. /team classify-by model|guess changes it (model: one small model call per agent).` }
      }
      const r = (await $.config.set({ key: 'team-pane.classifyBy', value }).catch((err: unknown) => ({ deny: String(err) }))) as { deny?: string }
      if (r?.deny) return { text: `Couldn't change it: ${r.deny}` }
      classifyBy = value
      if (value === 'model') void readHistory($)
      return { text: value === 'model' ? 'Roles are now classified by a small model, once per agent.' : 'Roles are now guessed from keywords.' }
    }
    if (verb) return { text: '/team opens the pane · /team classify-by model|guess' }
    void readHistory($)
    await $.ui.open({ id: PANE, title: 'Team' })
    return { text: 'Team pane opened.' }
  })

  // Learn each teammate's role and task from the brief it was given.
  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    const agentId = 'agentId' in started ? started.agentId : undefined
    if (agentId) {
      const guess = guessRole({ type: e.subagentType, description: e.description, prompt: e.prompt })
      await safe(update($, roster, all => ({
        ...all,
        [agentId]: { role: guess.title, kind: guess.kind, task: taskFrom(e.prompt), description: e.description, type: e.subagentType, at: Date.now(), model: ('model' in started ? started.model : undefined) ?? e.model },
      })))
      void classifyByModel($, agentId, guess.scope)
    }
    return started
  })

  // The main chat's turns: when one runs, since when, and the last thing asked.
  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    if (e.agentId === undefined) await safe(update($, lead, l => ({ ...l, isTurnRunning: true, turnStartedAt: Date.now() })))
    return started
  })
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    const now = Date.now()
    if (e.agentId === undefined) await safe(update($, lead, l => ({ ...l, isTurnRunning: false, lastEndedAt: now })))
    // Commands that end with their agent's answer get no notice: end them here.
    const owner = e.agentId ?? LEAD
    await safe(update($, tasks, all => endTasks(all, Object.values(all).filter(t => t.owner === owner && t.endsWithTurn).map(t => ({ id: t.id, status: 'killed' as const })), now)))
    await saveSettled($)
    return done
  })
  on('prompt.submit', async ($, e, next) => {
    const first = e.text.split('\n').find(l => l.trim() !== '')?.trim()
    if (first && !first.startsWith('<')) await safe(update($, lead, l => ({ ...l, lastPrompt: clip(first, 200) })))
    return next(e)
  })

  // A background command ends: its notice says how, and often how long it ran.
  // A background command ends: its notice says how, and often how long it ran.
  // Delivered between turns it is a task-notification row; into a running turn,
  // the engine's own attachment. Tool results and responses never carry one.
  on('session.append', async ($, e, next) => {
    const kept = await next(e)
    if (e.door !== 'tool-result' && e.door !== 'response' && e.message.type !== 'assistant') {
      const parts = e.message.content.map(b => {
        const x = b as { type?: string; text?: unknown; content?: unknown }
        return typeof x.text === 'string' ? x.text : typeof x.content === 'string' ? x.content : ''
      })
      let text = parts.join('\n')
      if (!text.includes('<task-notification>') && e.message.type === 'attachment') text = JSON.stringify(e.message.content)
      if (text.includes('<task-notification>')) {
        const notices = parseNotification(text.replace(/\\n/g, '\n'))
        if (notices.length > 0) await safe(update($, tasks, all => endTasks(all, notices, Date.now())))
        if (notices.length > 0) await saveSettled($)
      }
    }
    return kept
  })

  on('tool.call', async ($, e, next) => {
    const agentId = e.agentId ?? LEAD
    const callAt = Date.now()
    const input = e as unknown as Record<string, unknown>
    const id = e.tool_use_id ?? `${Date.now()}-${Math.random()}`
    const now = Date.now()
    const action: Action = { id, text: describe(e.tool, e as unknown as Record<string, unknown>), at: now, isDone: false }
    await safe(update($, activity, all => {
      const one = all[agentId] ?? { firstAt: now, lastAt: now, calls: 0, actions: [] }
      return { ...all, [agentId]: { ...one, lastAt: now, calls: one.calls + 1, actions: [...one.actions, action].slice(-KEEP) } }
    }))
    const ran = await next(e)
    const isError = 'isError' in ran && ran.isError === true
    if (!isError && 'result' in ran) {
      trackPlan(agentId, e.tool, input, ran.result)
      if (e.tool === 'TaskStop') {
        const r = (ran.result ?? {}) as Record<string, unknown>
        const stopped = [r.task_id, input.task_id, input.shell_id].find(v => typeof v === 'string') as string | undefined
        if (stopped) await safe(update($, tasks, all => endTasks(all, [{ id: stopped, status: 'killed' }], Date.now())))
        if (stopped) await saveSettled($)
      }
      // A command sent to the background (asked for, Ctrl+B or a timeout) joins its agent.
      const bg = e.tool === 'Bash' ? startedTask(ran.result, ran.text) : undefined
      if (bg) {
        await safe(update($, tasks, all => addTask(all, { id: bg.id, owner: agentId, label: label(input), startedAt: callAt, outputPath: bg.outputPath, wakesOwner: bg.wakesOwner, endsWithTurn: bg.endsWithTurn, toolUseId: e.tool_use_id })))
      }
    }
    await safe(update($, activity, all => {
      const one = all[agentId]
      if (!one) return all
      return { ...all, [agentId]: { ...one, actions: one.actions.map(x => (x.id === id ? { ...x, isDone: true, isError } : x)) } }
    }))
    return ran
  })

  on('ui.focus', async ($, e, next) => {
    const result = await next(e)
    if (e.requestId === PANE) {
      pickerFocused = e.plugin === 'team-pane' && e.element === 'idle-hours'
      pickerFocusedAt = Date.now()
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Select, Button } = $.ui.resolve(e)
    // Whose transcript the main view shows: an agent's id, or none for the main one.
    const viewing = (e.props as { view?: { agentId?: string } }).view?.agentId
    const opened = await read($, peek)
    // The pane gave up the keyboard: the picker cannot be open.
    if (!e.props.isFocused) pickerFocused = false
    try {
    const frame = await read($, tick)
    const all = await read($, activity)
    const members = await read($, roster)
    const listed = await $.agent.list()
    const listedIds = new Set(listed.map(a => a.id))
    const listedModel = new Map(listed.map(a => [a.id, a.model] as const))
    const leadModel = await $.session.model().catch(() => undefined)
    const remembered = await read($, seen)
    const byModel = await read($, modelKinds)
    const hist = await read($, history)
    const now = Date.now()
    const jobs = await read($, tasks)
    const main = await read($, lead)
    type Row = { id: string; description: string; type: string; status: string; idleSince?: number }
    const byId = new Map<string, Row>()
    for (const [id, one] of Object.entries(remembered)) byId.set(id, { id, ...one })
    for (const a of listed) {
      const was = remembered[a.id]
      // The app counts an agent waiting on its own background work as finished;
      // the task notifications say it is waiting.
      const status = !isLive(a.status) && hist[a.id]?.state === 'waiting' ? 'waiting' : a.status
      byId.set(a.id, { id: a.id, description: a.description, type: a.type, status, idleSince: isLive(status) ? undefined : (was?.idleSince ?? all[a.id]?.lastAt ?? now) })
    }
    // Everyone this session started, from its own history, even before the pane loaded.
    for (const [id, h] of Object.entries(hist)) {
      // Listed agents were placed above; one the app no longer lists that the history
      // still calls running has ended (a resumed session, say).
      const status = h.state === 'done' || h.state === 'running' ? 'completed' : h.state === 'failed' ? 'failed' : 'waiting'
      const was = byId.get(id)
      if (was) {
        if (!isLive(was.status) && status === 'waiting') byId.set(id, { ...was, status })
        continue
      }
      byId.set(id, { id, description: h.description, type: h.type, status, idleSince: remembered[id]?.idleSince ?? all[id]?.lastAt })
    }
    // Teammates the app no longer lists (finished, or waiting on background work of
    // their own) still show, from what was learned when they were started.
    for (const [id, m] of Object.entries(members)) {
      if (byId.has(id)) continue
      byId.set(id, { id, description: m.description ?? '', type: m.type ?? 'teammate', status: 'completed', idleSince: all[id]?.lastAt ?? m.at })
    }

    // Background commands by owner: only the running ones; a finished one leaves at
    // once. One whose agent is not known goes under the lead.
    const shownJobs = Object.values(jobs).filter(t => t.status === 'running')
    const jobsOf = new Map<string, Task[]>()
    for (const t of shownJobs) {
      const owner = t.owner === LEAD || byId.has(t.owner) ? t.owner : LEAD
      jobsOf.set(owner, [...(jobsOf.get(owner) ?? []), t])
    }
    for (const list of jobsOf.values()) list.sort((x, y) => (x.status === 'running' ? 0 : 1) - (y.status === 'running' ? 0 : 1) || (y.startedAt ?? 0) - (x.startedAt ?? 0))
    // An agent parked on its own running command waits for it, whatever the app says.
    for (const [id, list] of jobsOf) {
      const r = byId.get(id)
      if (r && !isLive(r.status) && list.some(t => t.status === 'running' && t.wakesOwner)) byId.set(id, { ...r, status: 'waiting' })
    }

    const agents = [...byId.values()]
    // A stable number per teammate, in the order they first appeared.
    const order = new Map(
      [...agents]
        .sort((a, b) => (hist[a.id]?.order ?? 1e6 + (remembered[a.id]?.firstAt ?? now) / 1e9) - (hist[b.id]?.order ?? 1e6 + (remembered[b.id]?.firstAt ?? now) / 1e9) || a.id.localeCompare(b.id))
        .map((a, i) => [a.id, i] as const),
    )
    // Everything is sized from the pane's width: the character takes 6 cells and
    // a gap, the text column gets the rest, and every line is clipped to it.
    // In the terminal the body runs to the screen's edge: keep one column free on
    // the right, and a row free under the pane's tabs.
    const isTerminal = e.surface === 'terminal'
    const cols = Math.max(24, (e.props.bodyColumns ?? 48) - (isTerminal ? 1 : 0))
    const width = Math.max(16, cols - 7)
    // Most recent first: last activity seen, else the order they were started in.
    const byRecent = (a: { id: string }, b: { id: string }) =>
      (all[b.id]?.lastAt ?? 0) - (all[a.id]?.lastAt ?? 0) || (order.get(b.id) ?? 0) - (order.get(a.id) ?? 0)
    // 0 was "Never" before 24 hours became the longest.
    const stored = await read($, idleHours)
    const hours = stored > 0 && stored <= 24 ? stored : 24
    const atWork = agents.filter(a => isAtWork(a.status)).sort(byRecent)
    // IDLE: between turns, until a message wakes it. CLOSED: ended (completed,
    // failed, killed), though a message may still revive one.
    const isClosed = (s: string) => s === 'completed' || s === 'failed' || s === 'killed'
    const idle = agents.filter(a => !isAtWork(a.status) && !isClosed(a.status)).sort(byRecent)
    const closedAll = agents.filter(a => isClosed(a.status)).sort(byRecent)
    // Closed agents follow the picker; those known only from the history have no
    // time, so the most recent few of them show. One with a command still running
    // always shows.
    let untimed = 0
    const closed = closedAll.filter(a => {
      if (jobsOf.get(a.id)?.some(t => t.status === 'running')) return true
      const since = a.idleSince ?? all[a.id]?.lastAt
      if (since === undefined) return untimed++ < 3
      return now - since < hours * HOUR
    })
    const hidden = closedAll.length - closed.length
    const folded = await read($, collapsed)

    // A command under its agent: its helper, its timer, its name, and below it
    // the last line of its output.
    const jobRow = (t: Task) => {
      const running = t.status === 'running'
      const timer = running
        ? `▶ ${t.startedAt !== undefined ? ago(now - t.startedAt) : '…'}`
        : `${t.status === 'completed' ? '✓' : '✕'}${t.durationMs !== undefined ? ` ${span(t.durationMs)}` : ''}`
      const tail = tails.get(t.id)
      const quietFor = tail ? now - tail.changedAt : t.startedAt !== undefined ? now - t.startedAt : undefined
      const below = !running || !t.outputPath || tail?.unreadable
        ? undefined
        : tail?.line && quietFor !== undefined && quietFor < 60_000
          ? `↳ ${tail.line}`
          : quietFor !== undefined && quietFor >= 60_000
            ? tail?.line ? `↳ ${tail.line} · quiet ${ago(quietFor)}` : `no output for ${ago(quietFor)}`
            : tail?.line ? `↳ ${tail.line}` : undefined
      return (
        <Box key={`job-${t.id}`} flexDirection="column" width={width}>
          <Box flexDirection="row" gap={1} alignItems="center" width={width}>
            {/* A step up from the text beside it, so the helper reads clearly (the terminal has one size). */}
            <Box flexShrink={0}><Text size="heading">{t.emoji}</Text></Box>
            <Box flexShrink={0}><Text size="caption" dimColor>{timer}</Text></Box>
            <Box flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden">
              <Text size="caption" dimColor={!running} wrap="truncate-end">{clip(t.label, width)}</Text>
            </Box>
          </Box>
          {below && (
            <Box paddingLeft={3} width={width}>
              <Text size="caption" dimColor wrap="truncate-end">{clip(below, width - 3)}</Text>
            </Box>
          )}
        </Box>
      )
    }

    // One teammate: its character, its role and timer, its task, what it does now,
    // and the commands it started.
    const card = (key: string, p: { role: string; kind: string; body: string; n: number; mood: Mood; status: string; task: string; current?: Action; lastAt?: number; model?: string }) => (
      <Box key={key} flexDirection="row" alignItems="flex-start" width={cols}>
        {/* 6 cells of character and a free one: a 6-cell hat (QA's) puts its sleeping z there. */}
        <Box flexDirection="column" width={7} flexShrink={0} alignSelf="flex-start">
          {mascot(p.kind, p.body, beat(frame, p.n, p.mood !== 'working' ? 4 : p.lastAt !== undefined && now - p.lastAt < 15000 ? 1 : 3), p.mood).map((r, i) => (
            <Box key={"m" + i} flexDirection="row">
              {r.map((sp, j) => (
                <Text key={"m" + i + "-" + j} mono size="caption" color={sp.fg} backgroundColor={sp.bg}>{sp.t}</Text>
              ))}
            </Box>
          ))}
        </Box>
        {/* Clipped in the terminal only: on the desktop the title button is pulled back into the gap beside the character. */}
        <Box flexDirection="column" width={width} flexShrink={1} overflow={isTerminal ? 'hidden' : undefined}>
          <Box flexDirection="row" gap={1} alignItems="flex-start" width={width}>
            <Box flexGrow={1} flexShrink={1} minWidth={0} overflow={isTerminal ? 'hidden' : undefined} flexDirection="row" flexWrap="wrap" alignItems="flex-start" columnGap={isTerminal ? 2 : 1}>
              {(() => {
                // In the terminal the title opens that agent's thread in the main view
                // (the lead's goes back to the main conversation). Elsewhere there is no
                // main view: it opens a peek at the agent's latest lines in its card.
                // An agent the app no longer lists has no thread to open.
                const title = clip(p.role, Math.max(6, (width - p.status.length - 1) * 2))
                const isLead = key === LEAD
                const peekButton = () => {
                  const isOpen = opened?.id === key
                  const toggle = async () => {
                    await update($, peek, () => (isOpen ? null : { id: key, lines: [] }))
                    if (!isOpen) await fetchPeek($, key)
                  }
                  // The desktop insets a button's label by about a cell: pull it back so
                  // the title lines up with the lines under it.
                  return (
                    <Box key={`open-box-${key}`} marginLeft={isTerminal ? 0 : DESKTOP_BUTTON_INSET}>
                      <Button key={`open-${key}`} plain onPress={toggle}>
                        <Text weight="semibold" wrap="wrap">{title}</Text>
                        <Text color="#8E8E93" weight="regular">{isOpen ? '  ▽' : '  ▷'}</Text>
                      </Button>
                    </Box>
                  )
                }
                if (!isTerminal) return isLead ? <Text weight="semibold" wrap="wrap">{title}</Text> : peekButton()
                const canOpen = isLead || listedIds.has(key)
                // Marked only while an agent's thread is in view; the main one is the usual.
                const isViewed = !isLead && viewing === key
                // ↗ marks a name that opens the thread elsewhere (▷ / ▽ is a peek here).
                const text = (
                  <Text weight="semibold" wrap="wrap">
                    {title}
                    {!isLead && !isViewed ? <Text color="#8E8E93" weight="regular">{'  ↗'}</Text> : ''}
                    {isViewed ? <Text dimColor weight="regular">{'  viewing'}</Text> : ''}
                  </Text>
                )
                // No thread to open in the main view: peek at it in the card instead.
                if (!canOpen) return peekButton()
                return (
                  <Button key={`open-${key}`} plain onPress={async () => {
                    const r = (await $.ui.view(isLead ? {} : { agentId: key }).catch((err: unknown) => ({ deny: String(err) }))) as { deny?: string }
                    if (r?.deny) $.ui.toast(`Can't open that thread: ${r.deny}`)
                  }}>
                    {text}
                  </Button>
                )
              })()}
              {/* The model it runs on, muted, outside the button so it keeps its own colour. */}
              {/* Spaced by the row's gap, not by spaces: wrapped to a line of its own, it starts at the edge. */}
              {p.model && <Text color="#8E8E93">{shortModel(p.model)}</Text>}
            </Box>
            <Box flexShrink={0}>
              <Text size="caption" dimColor>{p.status}</Text>
            </Box>
          </Box>
          {p.task !== '' && <Text size="footnote" dimColor={p.mood !== 'working'} wrap="wrap">{p.task}</Text>}
          {p.current && p.mood === 'working' && (
            <Text size="caption" dimColor wrap="wrap" maxLines={2}>
              {clip(`${p.current.isDone ? (p.current.isError ? '✕ ' : '✓ ') : '↳ '}${p.current.text}`, width * 2)}
            </Text>
          )}
          {(jobsOf.get(key) ?? []).map(jobRow)}
          {opened?.id === key && (
            <Box flexDirection="column" marginTop={1} paddingLeft={1} width={width}>
              {opened.error || opened.lines.length === 0
                ? <Text size="caption" dimColor>{opened.error ?? 'Nothing from it yet.'}</Text>
                : opened.lines.map((l, i) => <Text key={`peek-${i}`} size="caption" dimColor wrap="wrap" maxLines={3}>{l}</Text>)}
            </Box>
          )}
        </Box>
      </Box>
    )

    const row = (agent: (typeof agents)[number]) => {
      const one = all[agent.id]
      const member = members[agent.id]
      // Role: from the task line first, then the brief, then the agent's type.
      // Its kind: what a model said (when asked), else the guess made from its brief
      // as it started, else from its type and short title alone.
      const guess = guessRole({ type: agent.type, description: agent.description })
      const guessed = (member?.kind ?? hist[agent.id]?.kind ?? guess.kind) as Kind
      const kind = (classifyBy === 'model' ? byModel[agent.id] : undefined) ?? guessed
      // Its title: the role its brief gave itself, else the kind.
      const named = member?.role ?? hist[agent.id]?.role
      const role = named && named !== guessed ? named : kind
      const task = clip(currentStep(agent.id) ?? member?.task ?? hist[agent.id]?.task ?? agent.description ?? '', width * 3 - 4)
      const since = agent.idleSince ?? one?.lastAt
      const at = since ? ` ${clock(since, now)}` : ''
      // The engine's own status: ▶ 12m running (since it started), ⋯ pending,
      // ⏳ 3m waiting (for so long), ☾ idle, ✓ completed, ✕ failed or killed (since when).
      const status = agent.status === 'running' ? `▶ ${one ? ago(now - one.firstAt) : '…'}`
        : agent.status === 'pending' ? '⋯'
        : agent.status === 'waiting' ? `⏳ ${since ? ago(now - since) : '…'}`
        : agent.status === 'idle' ? `☾${at}`
        : agent.status === 'failed' || agent.status === 'killed' ? `✕${at}`
        : `✓${at}`
      const n = order.get(agent.id) ?? 0
      return card(agent.id, { role, kind, body: bodyColor(n), n, mood: moodOf(agent.status), status, task, current: one?.actions[one.actions.length - 1], lastAt: one?.lastAt, model: listedModel.get(agent.id) ?? remembered[agent.id]?.model ?? member?.model })
    }

    // The lead: the main chat, always first. Its task is the step Claude's own
    // task list has in progress, else the last thing asked.
    const leadAct = all[LEAD]
    const leadTask = clip(currentStep(LEAD) ?? main.lastPrompt ?? '', width * 3 - 4)
    const leadStatus = main.isTurnRunning
      ? `▶ ${main.turnStartedAt !== undefined ? ago(now - main.turnStartedAt) : '…'}`
      : `☾ ${main.lastEndedAt !== undefined ? clock(main.lastEndedAt, now) : ''}`.trim()
    const leadCard = card(LEAD, { role: 'Lead', kind: 'Lead', body: LEAD_BODY, n: 0, mood: main.isTurnRunning ? 'working' : 'asleep', status: leadStatus, task: leadTask, current: leadAct?.actions[leadAct.actions.length - 1], lastAt: leadAct?.lastAt, model: leadModel })

    // A section's title: press it to fold the section away or open it again.
    // The arrow (▽ open, ▷ folded): a matched pair, one width in any font; a size up
    // from its caption, muted.
    const header = (key: keyof Collapsed, label: string, count: number, gapAbove: boolean) => (
      <Box key={`sec-${key}`} marginTop={gapAbove ? 1 : 0}>
        <Button key={`sec-${key}`} plain onPress={() => void update($, collapsed, c => ({ ...c, [key]: !c[key] }))}>
          {/* Grey alone: dimColor would draw its own faint colour over it. */}
          <Text color="#8E8E93">{folded[key] ? '▷' : '▽'}</Text>
          <Text size="caption" weight="semibold" dimColor>{` ${label} · ${count}`}</Text>
        </Button>
      </Box>
    )

    const choices = [
      { value: '1', label: '1 hour' },
      { value: '3', label: '3 hours' },
      { value: '6', label: '6 hours' },
      { value: '12', label: '12 hours' },
      { value: '24', label: '24 hours' },
    ]

    // The whole list is drawn; the pane scrolls it (wheel, trackpad, arrows).
    return (
      <Box flexDirection="column" gap={1} paddingTop={isTerminal ? 1 : 0} width={cols}>
        {leadCard}
        {atWork.length > 0 && header('atWork', 'AT WORK', atWork.length, false)}
        {!folded.atWork && atWork.map(row)}
        {idle.length > 0 && header('idle', 'IDLE', idle.length, atWork.length > 0)}
        {!folded.idle && idle.map(row)}
        {closed.length > 0 && header('closed', 'CLOSED', closed.length, atWork.length + idle.length > 0)}
        {!folded.closed && closed.map(row)}
        {agents.length === 0 && <Text size="caption" dimColor>Teammates show up here when the lead hands out work.</Text>}
        <Box flexDirection="column" marginTop={1} width={cols}>
          <Select
            key="idle-hours"
            label="Hide closed after"
            value={String(hours)}
            options={choices}
            onSelect={v => void update($, idleHours, () => Number(v))}
          />
          {hidden > 0 && <Text size="caption" dimColor>{hidden} closed longer than that not shown</Text>}
        </Box>
      </Box>
    )
    } catch (err) {
      // Never leave the pane blank: say what went wrong.
      return <Text dimColor>{`The Team pane couldn't draw: ${String(err).slice(0, 200)}`}</Text>
    }
  })
}
