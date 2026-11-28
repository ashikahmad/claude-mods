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
  "bars": [
    { "label": "S1", "done": 100, "total": 100, "failed": 0, "state": "done" },
    { "label": "S2", "done": 40, "total": 97, "failed": 1, "state": "running" }
  ]
}
```

- Only `title` is required. With no `bars`, only line 1 shows. The band draws at most 4 bars.
- `state` sets the summary colour: `running`/`pending` blue, `done` green, `failed` red, `warning` amber.
- `bars[].state`: `pending` (dim label), `running`, `done` (✓), `failed`. A bar with `failed > 0` shows ✗N and a red segment. `text` replaces the `done/total` count.
- `updatedAt` is in ms since the epoch, the time of the last real change. Without it, the file's mtime is used. A watcher's parser should set it to its log's mtime, not the current time, or the band never goes idle.
- `id` names one run. `/progress hide` hides that run until a file with a different id appears.

**Watcher**: `{"command": ["python3", "/abs/path/parser.py", "/abs/path/log"]}`. The mod runs the command on every tick, and its stdout must be a spec. Use this when a log already holds the progress: nothing has to keep running, and the band stays live after your turn ends. The command gets 10 s per tick and must exit 0.

## Lifetime

- Asleep, the mod doesn't poll. It looks once at session start, at each prompt, after each tool call, at each turn's end and on `/progress`, so writing the file in a tool call shows the band at once.
- While a spec's `updatedAt` is under 5 min old, it checks every 1 s and the band stays live after your turn ends.
- 5 min after the last update, finished or not, the band hides and the mod sleeps again. A later update shows it at the next look.
- Remove the file once the user no longer needs it.

`/progress` says what is shown and from where. `/progress show [session | central | <folder>]` pins a source for this session (no argument: back to automatic); `/progress hide` hides the current run; `/progress watch <folder>` and `unwatch <folder>` add and remove a folder.
