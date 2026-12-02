---
name: progress-band
description: "Show live progress of long-running work (tests, builds, migrations, batch jobs) in the two-line band above the prompt, via a JSON file in this session's progress folder."
---
# Progress band

TRIGGER when: you start or watch work that runs for minutes and has countable progress (a test run, a multi-step build, a batch), or the user asks to see progress above the prompt.
DO NOT TRIGGER when: the work finishes in under a minute, or a more specific skill already drives the band.

The `progress-band` mod draws one spec at a time above the prompt, from three kinds of folder:

- **This session's folder** (the default): its path is in your system prompt, and in every agent's brief, as "Progress band: this session's progress folder is …". Write there for work done in or for this session: your own, a subagent's, a background command's. Only this session shows it, and the folder goes when the session ends.
- **The account's central folder**, `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/progress`: seen by every session of the account. Use it only when the user wants the progress everywhere.
- **A watched folder**: one a tool writes its own progress into, which the user adds with `/progress watch <folder>`. Leave those to the tool.

When several have a live spec, the band shows this session's first, then watched folders, then central, and says which at the end of its title line. Create the folder if it is missing. The band shows:

```
🧪 UI tests · feature/x  (2/4 done · 412 passed · 3 failed · 18m)
S1 ██████████ 100/100 ✓   S2 ██████████ 98/98 ✓   S3 ██████▌░░░ 61/94 ✗2   S4 ████░░░░░░ 40/97 ✗1
```

## Two kinds of file

**Spec**: the band itself. Rewrite it (Write tool) as the work moves on:

```json
{
  "id": "run-20261019-0244",
  "icon": "🧪",
  "title": "UI tests · feature/x",
  "summary": "2/4 done · 412 passed · 3 failed · 18m",
  "state": "running",
  "finished": false,
  "updatedAt": 1792358077694,
  "idleBuffer": 600,
  "pid": 48213,
  "bars": [
    { "label": "S1", "done": 100, "total": 100, "failed": 0, "state": "done" },
    { "label": "S2", "done": 40, "total": 97, "failed": 1, "state": "running" }
  ]
}
```

- Only `title` is required. With no `bars`, only line 1 shows. The band draws at most 4 bars, in a grid of rows when the band is too narrow for one; short labels keep them on one row.
- The summary is drawn muted, in no colour; `state` `done` or `failed` ends the run (below).
- `bars[].state`: `pending` (dim label), `running`, `done` (✓), `failed`. A bar with `failed > 0` shows ✗N and a red segment. `text` replaces the `done/total` count.
- `bars[].color` colours a bar's passed part: `blue`, `purple`, `orange`, `teal`, `pink`, `green` or `yellow`; green when absent. Give colours when the bars are different things (platforms, stages, devices), the same colour for the same thing across runs, and none for bars of one kind (test shards). Red is not offered, and pink sits close to it, so keep pink for bars that seldom fail.
- `updatedAt` is in ms since the epoch, the time of the last real change. Without it, the file's mtime is used; for a watcher, the time its output last changed. A watcher's parser may set it to its log's mtime, never the current time, or the band never goes idle.
- `finished: true` (or `state` `done`/`failed`) ends the run: the band shows the result for about 10 s, then hides. Always end a run this way, or delete the file; that is the normal way the band goes away.
- `pid` is the process doing the work (a test runner, a build script). While it runs, the run stays live however long it is quiet. If it exits without the run ending, the band says **stopped** for 2 min, then hides. Give it whenever one process of its own does the work; leave it out when you write the spec yourself between tool calls.
- `idleBuffer` is in seconds: your estimate of the longest quiet stretch the work can have between updates, such as one slow test case or a long link step (default 300, held to 10 s – 24 h). Past it, with no `pid`, the run goes **stale**: drawn dimmed with "no update for 12m", and hidden 25 min later. Set it a little above the longest gap you expect; too short and a healthy run looks stale, too long and a dead one looks live.
- From a script, write the spec to `<name>.json.tmp` and rename it over `<name>.json`. The band then sees each write at once; a file rewritten in place gets no file events until it stops changing, so the band only catches it on a slower check (within about 10 s, then every second). It keeps the last good read if it catches a half-written file.
- `id` names one run. `/progress hide` hides that run until a file with a different id appears.

**Watcher**: `{"command": ["python3", "/abs/path/parser.py", "/abs/path/log"]}`. The mod runs the command every second while its run is shown (every 5 s while not), and its stdout must be a spec. Use this when a log already holds the progress: nothing has to keep running, and the band stays live after your turn ends. The command gets 10 s per tick and must exit 0.

## Lifetime

- The session's folder and the central folder are watched from session start: a write there shows within a moment, in every session, idle or not, and the band stays up after your turn ends. A folder added with `/progress watch` is checked every 2 s.
- A `pid` is checked every 5 s; a watcher command runs every second while its run is shown, every 5 s while not.
- A run is **live** while updated within its `idleBuffer`, or while its `pid` runs. It **ends** when you say so (`finished`, a done/failed state, or deleting the file). It goes **stale** when quiet past `idleBuffer` with no `pid`, and **stopped** when its `pid` exits first. Stale and stopped runs are dimmed, and a live run anywhere is shown before them.
- An ended run whose last update is older than its `idleBuffer` is not shown at all.
- Remove the file once the user no longer needs it.

`/progress` says what is shown and from where. `/progress show [session | central | <folder>]` pins a source for this session (no argument: back to automatic); `/progress hide` hides the current run; `/progress watch <folder>` and `unwatch <folder>` add and remove a folder.
