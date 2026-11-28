import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Bar, Pin, Shown, SourceKind, Spec } from '../types'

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
// ({ "command": [argv] }) whose stdout is the spec, run on every tick. Picking: the
// newest live spec in the first of session, folder, central that has one, unless
// `/progress show <source>` pinned one for this session.
//
// Asleep, nothing polls: session start, each prompt, each tool call, each turn's end and
// /progress look once. A spec updated within IDLE_MS wakes the band, which then checks
// every LIVE_TICK_MS; once none is, the band hides and the timer stops.
const LIVE_TICK_MS = 1000
const IDLE_MS = 5 * 60 * 1000
const MAX_BARS = 4

const shown = atom({ plugin: 'progress-band', key: 'shown' } as const, null)
const hiddenKey = atom({ plugin: 'progress-band', key: 'hiddenKey' } as const, null)
const pin = atom({ plugin: 'progress-band', key: 'pin' } as const, null as Pin | null)
const watched = atom({ plugin: 'progress-band', key: 'watched' } as const, [] as string[])

const keyOf = (s: Shown) => `${s.dir}/${s.file}#${s.spec.id ?? s.spec.title}`

// Last spec written to `shown`, so an unchanged tick does not redraw.
let lastJson = ''

async function load($: EngineInterface, dir: string, file: string) {
  const path = `${dir}/${file}`
  const [text, stat] = await Promise.all([$.fs.read(path), $.fs.stat(path)])
  const raw = JSON.parse(text)
  if (Array.isArray(raw.command)) {
    const ran = await $.process.run(raw.command, { timeoutMs: 10_000 })
    if (ran.exitCode !== 0) return null
    const spec: Spec = JSON.parse(ran.stdout)
    return spec
  }
  const spec: Spec = { updatedAt: stat.mtimeMs, ...raw }
  return spec
}

// The newest live spec in one folder (its files only, not its subfolders).
async function newestIn($: EngineInterface, dir: string, now: number) {
  const entries = (await $.fs.exists(dir).catch(() => false)) ? await $.fs.list(dir).catch(() => []) : []
  let best: { file: string; spec: Spec } | null = null
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
    const spec = await load($, dir, entry.name).catch(() => null)
    if (!spec?.title) continue
    if (now - (spec.updatedAt ?? entry.mtimeMs) > IDLE_MS) continue
    if (!best || (spec.updatedAt ?? 0) > (best.spec.updatedAt ?? 0)) best = { file: entry.name, spec }
  }
  return best
}

let central = ''
let sessionDir = ''
let home = ''
let cwd = ''
// Folders the `folders` setting names, watched in every session.
let configured: string[] = []

type Source = { kind: SourceKind; dir: string; label: string }

const lastPart = (dir: string) => dir.replace(/\/+$/, '').split('/').pop() || dir

// A folder as typed: `~` is home, a relative one is from the session's folder.
function absolute(dir: string) {
  const t = dir.trim().replace(/\/+$/, '')
  if (t === '~' || t.startsWith('~/')) return home + t.slice(1)
  return t.startsWith('/') ? t : `${cwd.replace(/\/+$/, '')}/${t}`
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

// Every live spec, by source, in the order the band ranks them.
async function liveSpecs($: EngineInterface) {
  const now = await $.clock.now()
  const found: Shown[] = []
  for (const s of await sources($)) {
    const best = await newestIn($, s.dir, now)
    if (best) found.push({ ...best, source: s.kind, dir: s.dir, label: s.label, others: 0 })
  }
  return found
}

async function scan($: EngineInterface) {
  const found = await liveSpecs($)
  const rank = { session: 0, folder: 1, central: 2 } as const
  // The first kind with a live spec; within it, the newest.
  const top = found.reduce<Shown | null>((best, s) => {
    if (!best) return s
    if (rank[s.source] !== rank[best.source]) return rank[s.source] < rank[best.source] ? s : best
    return (s.spec.updatedAt ?? 0) > (best.spec.updatedAt ?? 0) ? s : best
  }, null)
  const best = top ? { ...top, others: found.length - 1 } : null
  const json = JSON.stringify(best)
  if (json !== lastJson) {
    lastJson = json
    await update($, shown, () => best)
  }
  return best
}

let live: Timer | null = null
let busy = false

// Runs with the `$` of the hook that woke the band; the timer it starts keeps that `$`.
async function tick($: EngineInterface) {
  if (!central || busy) return
  busy = true
  try {
    const best = await scan($)
    if (best && !live) live = $.clock.every(LIVE_TICK_MS, () => void tick($))
    if (!best && live) {
      live.cancel()
      live = null
    }
  } finally {
    busy = false
  }
}

function wake($: EngineInterface) {
  if (!live) void tick($)
}

// What Claude and each agent are told: where this session's progress goes.
const folderNote = () =>
  `Progress band: this session's progress folder is ${sessionDir}. ` +
  `Only when work runs for minutes and has countable progress (a test run, a build, a batch) ` +
  `write a spec there, as the progress-band skill describes; skip it for short tasks. ` +
  `Use ${central} only when every session should see it.`

export const register: Register = (on, options) => {
  configured = String((options as { folders?: unknown } | undefined)?.folders ?? '')
    .split(',').map(f => f.trim()).filter(Boolean)

  on('session.start', async ($, e, next) => {
    home = String(await $.env.get('HOME'))
    cwd = String(await $.session.cwd().catch(() => home))
    configured = configured.map(absolute)
    // The account's own config folder: CLAUDE_CONFIG_DIR when set, else ~/.claude.
    const config = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${home}/.claude`
    central = `${String(config).replace(/\/+$/, '')}/progress`
    const id = String(await $.session.id().catch(() => '')).replace(/[^A-Za-z0-9_-]/g, '')
    sessionDir = id ? `${central}/sessions/${id}` : ''
    await $.command.register({
      name: 'progress',
      description: 'Progress band: what it shows and from where; show a source, hide a run, watch a folder',
      argumentHint: 'show [session | central | <folder>] | hide | watch <folder> | unwatch <folder>',
    })
    await tick($)

    return next(e)
  })

  // Claude learns this session's folder from its system prompt; each agent from its brief.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    if (!sessionDir) return r
    return { sections: [...r.sections, { id: 'progress-band:folder', text: folderNote(), scope: 'session' as const }] }
  })

  on('agent.spawn', ($, e, next) => (sessionDir ? next({ ...e, prompt: `${e.prompt}\n\n${folderNote()}` }) : next(e)))

  // The session's folder goes with the session.
  on('session.end', async ($, e, next) => {
    if (sessionDir.includes('/progress/sessions/')) {
      await $.process.run(['rm', '-rf', sessionDir], { timeoutMs: 2_000 }).catch(() => undefined)
    }
    return next(e)
  })

  on('prompt.submit', ($, e, next) => {
    wake($)
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    wake($)
    return result
  })

  on('turn.complete', ($, e, next) => {
    wake($)
    return next(e)
  })

  on('command.run', { command: 'progress' }, async ($, e) => {
    const args = e.args.trim()
    const [verb = ''] = args.split(/\s+/)
    const rest = args.slice(verb.length).trim()
    const say = (text: string) => ({ text })

    if (verb === 'hide') {
      if (!live) await tick($)
      const current = await read($, shown)
      if (!current) return say('Nothing is showing.')
      await update($, hiddenKey, () => keyOf(current))
      return say(`Hidden until a new run: ${current.spec.title}`)
    }
    if (verb === 'show') {
      await update($, hiddenKey, () => null)
      const to: Pin | null = !rest ? null : rest === 'session' || rest === 'central' ? rest : { folder: absolute(rest) }
      await update($, pin, () => to)
      lastJson = ''
      await tick($)
      const current = await read($, shown)
      const from = !to ? 'whichever source has a live run (session, then watched folders, then central)' : typeof to === 'string' ? to : to.folder
      return say(`${to ? 'Pinned to' : 'Showing'} ${from}. ${current ? `Now: ${current.spec.title}` : 'Nothing live there right now.'}`)
    }
    if (verb === 'watch' || verb === 'unwatch') {
      if (!rest) return say(`Usage: /progress ${verb} <folder>`)
      const dir = absolute(rest)
      await update($, watched, list => (verb === 'watch' ? (list.includes(dir) ? list : [...list, dir]) : list.filter(d => d !== dir)))
      lastJson = ''
      await tick($)
      return say(verb === 'watch' ? `Watching ${dir} for this session.` : `No longer watching ${dir}.`)
    }

    // No verb: what is shown, from where, and every source with what is live in it.
    if (!live) await tick($)
    const current = await read($, shown)
    const p = await read($, pin)
    const all = await liveSpecs($).catch(() => [] as Shown[])
    const lines = [
      current
        ? `Showing ${current.spec.title} (${current.spec.summary ?? ''}) from ${current.label}: ${current.dir}/${current.file}`
        : `Nothing updated in the last ${IDLE_MS / 60_000} min; asleep.`,
      `Source: ${!p ? 'auto (session, then watched folders, then central)' : typeof p === 'string' ? `pinned to ${p}` : `pinned to ${p.folder}`}`,
      `Folders: session ${sessionDir || '(none)'} · central ${central}${configured.length ? ` · always ${configured.join(', ')}` : ''}${(await read($, watched)).length ? ` · watched ${(await read($, watched)).join(', ')}` : ''}`,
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
    const bars = (spec.bars ?? []).slice(0, MAX_BARS)
    const tone =
      spec.state === 'failed' ? 'error'
      : spec.state === 'done' ? 'success'
      : spec.state === 'warning' ? 'warning'
      : 'suggestion'

    const countOf = (bar: Bar) => bar.text ?? `${bar.done}/${bar.total}`
    const markOf = (bar: Bar) =>
      bar.failed ? `✗${bar.failed}` : bar.state === 'done' ? '✓' : ''
    const gap = 3
    const slot = bars.length ? Math.floor((e.props.bodyColumns - gap * (bars.length - 1)) / bars.length) : 0
    const fixed = Math.max(0, ...bars.map(b => b.label.length + countOf(b).length + markOf(b).length + 3))
    const cells = Math.max(6, Math.min(30, slot - fixed))

    // Off the terminal: a thin bar of its own, drawn as SVG so the passed part (green),
    // the failed part (red) and what is left (a dim track) keep their shares; a native
    // progress bar has one fill and a label of its own.
    const svgBar = (bar: Bar) => {
      const total = Math.max(bar.total, bar.done, 1)
      const done = Math.min(100, (bar.done / total) * 100)
      const failed = bar.failed ? Math.min(done, Math.max(2, (bar.failed / total) * 100)) : 0
      const passed = Math.max(0, done - failed)
      // Percent widths, no stretched viewBox: the whole bar's ends are rounded (a 3 px
      // clip), the parts inside it are square.
      return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="6">`
        + `<defs><clipPath id="bar"><rect width="100%" height="6" rx="3" ry="3"/></clipPath></defs>`
        + `<g clip-path="url(#bar)">`
        + `<rect width="100%" height="6" fill="#8E8E93" fill-opacity="0.25"/>`
        + `<rect width="${passed.toFixed(2)}%" height="6" fill="#34C759"/>`
        + `<rect x="${passed.toFixed(2)}%" width="${failed.toFixed(2)}%" height="6" fill="#FF453A"/>`
        + `</g></svg>`
    }

    const drawDrawn = (bar: Bar, i: number) => {
      const mark = markOf(bar)
      return (
        <Box key={`bar-${i}`} flexDirection="row" alignItems="center" gap={1} flexGrow={1} minWidth={0}>
          <Box flexShrink={0}><Text dimColor={bar.state === 'pending'}>{bar.label}</Text></Box>
          <Box flexGrow={1} minWidth={4}>
            {Svg && <Svg source={svgBar(bar)} alt={`${bar.label} ${countOf(bar)}${bar.failed ? `, ${bar.failed} failed` : ''}`} height={6} />}
          </Box>
          <Box flexShrink={0}><Text>{countOf(bar)}</Text></Box>
          {mark && <Box flexShrink={0}><Text color={bar.failed ? 'error' : 'success'}>{mark}</Text></Box>}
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

      return (
        <Box key={`bar-${i}`} flexDirection="row">
          <Text dimColor={bar.state === 'pending'}>{bar.label} </Text>
          <Text color="success">{'█'.repeat(passed)}</Text>
          <Text color="error">{'█'.repeat(failed)}</Text>
          <Text dimColor>{'░'.repeat(rest)}</Text>
          <Text> {countOf(bar)}</Text>
          {mark && <Text color={bar.failed ? 'error' : 'success'}> {mark}</Text>}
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
              <Text bold>{spec.title}</Text>
              {spec.summary ? <Text color={tone}>{`  (${spec.summary})`}</Text> : ''}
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
        {bars.length > 0 && (
          <Box flexDirection="row" gap={gap}>
            {bars.map(isTerminal || !Svg ? drawBar : drawDrawn)}
          </Box>
        )}
      </Box>
    )
  })
}
