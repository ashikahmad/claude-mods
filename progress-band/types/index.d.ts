export type BarState = 'pending' | 'running' | 'done' | 'failed'

/** The colours a bar may name. Red is left out: it means failed. */
export type BarColor = 'blue' | 'purple' | 'orange' | 'teal' | 'pink' | 'green' | 'yellow'

export type Bar = {
  label: string
  done: number
  total: number
  failed?: number
  state?: BarState
  /** Replaces the `done/total` count text. */
  text?: string
  /** The passed part's colour; green when absent or not one of BarColor. The failed part
   *  stays red, ✓ and ✗ keep theirs, and a stale or stopped run draws every bar grey. */
  color?: BarColor
}

export type Spec = {
  /** Names one run; `/progress hide` lasts until it changes. The title when absent. */
  id?: string
  icon?: string
  title: string
  /** Drawn muted, beside the title. */
  summary?: string
  /** A done or failed state ends the run; the others say nothing the band draws. */
  state?: 'pending' | 'running' | 'done' | 'failed' | 'warning'
  /** The run is over: the band shows it briefly, then hides. A done or failed state says the same. */
  finished?: boolean
  /** The process doing the work: while it runs the run stays live, however quiet; once it
   *  exits without the run ending, the band says stopped. */
  pid?: number
  /** Milliseconds since the epoch (seconds are read as seconds); the file's mtime when
   *  absent, or for a watcher, when its output last changed. */
  updatedAt?: number
  /** Seconds the spec stays live after its last update (then it is stale): the writer's
   *  estimate of its longest quiet stretch. 300 when absent; held to 10 s – 24 h. */
  idleBuffer?: number
  bars?: Bar[]
}

/** What the band makes of a run: updated lately (or its pid running), just ended, quiet
 *  past its idle buffer, or its pid gone without ending. */
export type RunStatus = 'live' | 'ended' | 'stale' | 'stopped'

/** Where a spec was found: this session's folder, a watched folder, or the account's. */
export type SourceKind = 'session' | 'folder' | 'central'

export type Shown = {
  file: string
  spec: Spec
  source: SourceKind
  /** The folder the spec is in. */
  dir: string
  /** What the band calls the source: `session`, `central`, or the folder's last part. */
  label: string
  /** Other sources with a live spec, not shown. */
  others: number
  status: RunStatus
  /** Milliseconds since its last update. */
  quietMs: number
}

/** What `/progress show` pinned the band to; absent, it picks. */
export type Pin = 'session' | 'central' | { folder: string }

declare module 'claude-code' {
  interface PluginState {
    'progress-band': { shown: Shown | null; hiddenKey: string | null; pin: Pin | null; watched: string[] }
  }
}
