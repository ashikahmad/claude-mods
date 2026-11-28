export type Action = { id: string; text: string; at: number; isDone: boolean; isError?: boolean }
export type AgentActivity = { firstAt: number; lastAt: number; calls: number; actions: Action[] }
export type Activity = Record<string, AgentActivity>
export type Member = { role: string; kind?: string; task?: string; description?: string; type?: string; at?: number; model?: string }
export type Roster = Record<string, Member>
export type HistoryEntry = { order: number; description: string; role?: string; kind?: string; task?: string; type: string; state: 'running' | 'waiting' | 'done' | 'failed' }
export type History = Record<string, HistoryEntry>
/** A background command: started by an agent, or by the lead (`owner` LEAD). */
export type Task = {
  id: string
  owner: string
  /** Its description, else the command's first line. */
  label: string
  emoji: string
  status: 'running' | 'completed' | 'failed' | 'killed'
  /** When it started; absent when it was already running as the pane loaded. */
  startedAt?: number
  endedAt?: number
  /** How long it ran, from the completion notice or the start and end seen. */
  durationMs?: number
  /** The file its output goes to, as the Bash result told Claude. */
  outputPath?: string
  /** Its agent is parked until it ends. */
  wakesOwner?: boolean
  /** It is stopped when its agent's turn ends, with no notice after. */
  endsWithTurn?: boolean
  /** Rebuilt from the session history, start unknown; when it was rebuilt. */
  recoveredAt?: number
  toolUseId?: string
}
export type Tasks = Record<string, Task>
/** The main chat: whether a turn runs, since when, and what it was asked last. */
export type Lead = { isTurnRunning: boolean; turnStartedAt?: number; lastEndedAt?: number; lastPrompt?: string }
/** Which sections the person folded away. */
export type Collapsed = { atWork?: boolean; idle?: boolean; closed?: boolean }
/** The open peek on a non-terminal surface: whose, and its latest lines. */
export type Peek = { id: string; lines: string[]; error?: string }
export type Seen = Record<string, { description: string; type: string; status: string; firstAt: number; idleSince?: number; model?: string }>

declare module 'claude-code' {
  interface PluginState {
    'team-pane': { activity: Shaped<Activity>; roster: Shaped<Roster>; seen: Shaped<Seen>; history: Shaped<History>; tick: number; idleHours: number; tasks: Shaped<Tasks>; lead: Lead; collapsed: Collapsed; settled: string[]; peek: Peek | null; modelKinds: Record<string, string> }
  }
}
