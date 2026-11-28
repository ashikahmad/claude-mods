// Background commands: their little helpers, the notices that end them, and the
// last line of their output.

export const TASK_EMOJI = ['🤡', '👻', '👽', '👾', '🤖', '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮'] as const

function hash(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return h >>> 0
}

// Seeded by the task's id, so it keeps its helper; the next free one when another
// command on screen already has it.
export function pickEmoji(id: string, inUse: ReadonlySet<string>): string {
  const start = hash(id) % TASK_EMOJI.length
  for (let i = 0; i < TASK_EMOJI.length; i++) {
    const e = TASK_EMOJI[(start + i) % TASK_EMOJI.length]!
    if (!inUse.has(e)) return e
  }
  return TASK_EMOJI[start]!
}

export type Notice = { id: string; status: 'completed' | 'failed' | 'killed'; toolUseId?: string; durationMs?: number; outputPath?: string }

const tag = (block: string, name: string) => block.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]?.trim()

// `<task-notification><task-id>…</task-id><status>…</status><summary>…</summary>…`,
// one or several in a row's text.
export function parseNotification(text: string): Notice[] {
  const out: Notice[] = []
  for (const block of text.split('<task-notification>').slice(1)) {
    const id = tag(block, 'task-id')
    if (!id) continue
    const summary = (tag(block, 'summary') ?? '').toLowerCase()
    // A subagent parked on its own command is not finished; its row says so elsewhere.
    if (/waiting on its own background work/.test(summary)) continue
    // The <status> tag says how it ended; the summary (which quotes the command's
    // own name, "Kill stale simulators") only when there is no tag.
    const said = (tag(block, 'status') ?? '').toLowerCase()
    const status: Notice['status'] | undefined = said === 'completed' || said === 'failed' || said === 'killed'
      ? said
      : said === 'stopped' ? 'killed'
      : said ? undefined
      : /\bwas stopped\b|\bkilled\b$/.test(summary) ? 'killed'
      : /\bfailed\b|exit code [1-9]/.test(summary) ? 'failed'
      : /\bcompleted\b|\bfinished\b/.test(summary) ? 'completed'
      : undefined
    if (!status) continue
    const ms = Number(tag(block, 'duration_ms') ?? tag(block, 'duration-ms') ?? NaN)
    out.push({
      id,
      status,
      toolUseId: tag(block, 'tool-use-id'),
      durationMs: Number.isFinite(ms) ? ms : undefined,
      outputPath: tag(block, 'output-file'),
    })
  }
  return out
}

// The last line a terminal would show: colour codes dropped, a progress bar's
// carriage returns honoured, blank lines skipped.
export function lastLine(text: string): string | undefined {
  const plain = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, '')
  const lines = plain.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const parts = lines[i]!.split('\r')
    const shown = parts.reverse().find(p => p.trim() !== '')
    if (shown) return shown.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim()
  }
  return undefined
}

// "45s", "4m 12s", "1h 5m": a finished command's exact run time.
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

export const isOlderThan = (at: number | undefined, now: number, ms: number) => at !== undefined && now - at > ms

/**
 * A model id made short for a label: `claude-opus-5-5` → `Opus 5.5`, as Claude names it;
 * `claude-sonnet-4-5-20250929` → `Sonnet 4.5`, `us.anthropic.claude-haiku-5-5-v1:0` → `Haiku 5.5`;
 * `[1m]` stays as ` 1m`; an alias (`haiku`) is capitalised too; another maker's id stays as it is.
 */
export function shortModel(id: string): string {
  const wide = /\[1m\]$/i.test(id) ? ' 1m' : ''
  const m = /claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(id)
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}${m[3] ? `.${m[3]}` : ''}${wide}`
  return /^(opus|sonnet|haiku|fable)$/i.test(id) ? id[0].toUpperCase() + id.slice(1).toLowerCase() : id
}
