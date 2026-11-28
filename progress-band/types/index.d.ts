export type BarState = 'pending' | 'running' | 'done' | 'failed'

export type Bar = {
  label: string
  done: number
  total: number
  failed?: number
  state?: BarState
  /** Replaces the `done/total` count text. */
  text?: string
}

export type Spec = {
  /** Names one run; `/progress hide` lasts until it changes. The title when absent. */
  id?: string
  icon?: string
  title: string
  summary?: string
  state?: 'pending' | 'running' | 'done' | 'failed' | 'warning'
  finished?: boolean
  /** Milliseconds since the epoch; the file's mtime when absent. */
  updatedAt?: number
  bars?: Bar[]
}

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
}

/** What `/progress show` pinned the band to; absent, it picks. */
export type Pin = 'session' | 'central' | { folder: string }

declare module 'claude-code' {
  interface PluginState {
    'progress-band': { shown: Shown | null; hiddenKey: string | null; pin: Pin | null; watched: string[] }
  }
}
