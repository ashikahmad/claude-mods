# progress-band

[← claude-mods](../README.md)

A two-line progress band above the prompt for long-running work: a title and summary, then up
to four bars.

- It reads three kinds of folder, and says which one at the end of the title line, dimmed:
  - **session**: `<config>/progress/sessions/<session id>/`, this session's own work, its subagents'
    and its background commands'. Claude and each agent are told the path; it goes when the session ends.
  - **a watched folder**, shown by its name: any folder a tool writes its own progress into.
    `/progress watch <folder>` adds one for this session; the **Always watch** setting, for every session.
  - **central**: `<config>/progress`, the account's, seen by every session.

  `<config>` is `$CLAUDE_CONFIG_DIR` when that is set, else `~/.claude`. With several live, it shows
  the session's first, then watched folders, then central (`session · +1` says one more is live).
- A file is either a **spec** (`title`, `summary`, `state`, `bars`, …), rewritten as the work moves
  on, or a **watcher** (`{"command": [argv]}`) whose output is the spec, run every second while shown.
- The summary is drawn muted beside the bold title. Each bar's passed part is green, or the colour
  its `color` names: `blue`, `purple`, `orange`, `teal`, `pink`, `green` or `yellow` (no red: red
  means failed). The failed part and ✗ stay red and ✓ green, so pink, close to that red, is best kept
  for bars that seldom fail. In the terminal, blue, purple, teal and yellow are the terminal's own
  colours and follow its theme. Stale and stopped runs draw every bar grey.
- Bars sit side by side. When the band is too narrow for them all, whole bars move to more rows,
  as few as fit and spread evenly in a grid: four with room for three draw two by two, and three
  with room for two draw two, then one at the same width. In a grid each column's labels are
  padded to its widest, so its bars start together, and every bar in the grid is the same length.
- A run ends when its writer says so: `finished: true` or a done/failed state shows the result for
  about 10 seconds, then hides it; deleting the file hides it at once. Until then:
  - **live** while updated within its `idleBuffer` (seconds; 5 minutes when absent), or while its
    `pid` runs, however quiet;
  - **stale** when quiet past that with no `pid`: dimmed, "no update for 12m", hidden 25 minutes later;
  - **stopped** when its `pid` exits without ending the run: dimmed, hidden 2 minutes later.

  A live run is shown before a stale or stopped one, whichever folder it is in.
- It learns of changes without asking: the session, central and **Always watch** folders are watched
  from session start, so a write there shows within a moment in every session, idle or not; only
  the changed file is read. A folder added mid-session with `/progress watch`, or every folder when
  the mod was installed or updated mid-session, is checked every 2 seconds instead. The watch
  sends nothing for a file rewritten in place until it stops changing, so a watched folder with a
  file changed in the last 30 minutes is checked every 10 seconds once quiet, and a file caught
  changing without an event is then checked every second; a `pid` is checked every 5 seconds; state changes come from a single timer. With nothing to show and
  every folder watched, it does no work at all. `/progress` lists each folder as watched or polled.
- A read that catches a file mid-write, or a watcher run that fails, keeps the last good spec. A
  watcher's spec without `updatedAt` counts as updated when its output last changed.
- `/progress` says what is shown and from where. `/progress show [session | central | <folder>]` pins
  a source for this session (no argument: automatic again); `/progress hide` hides the current run
  until a new one starts; `/progress watch <folder>` / `unwatch <folder>`.
- The desktop band has a muted ✕, and the terminal its [-]: both hide the current run, as
  `/progress hide` does.
- In the terminal the bars are block characters; in the desktop app, thin drawn bars with the passed
  and failed shares.
- Its skill tells Claude the file format, so Claude can drive the band for builds and test runs.

**A watcher runs a command.** Anything that can write a `.json` file into the progress folder can
make the band run a command every few seconds, as you. Keep those folders, and any you watch, yours alone.

## Privacy

- It runs on your machine, inside Claude Code, and sends nothing anywhere.
- It reads its progress folders. A **watcher** file in one of them makes it run a
  command every few seconds while it has a run, as you: keep those folders yours alone.

## Install

```
claude plugin install progress-band --marketplace ashikahmad/claude-mods
```

See [Install](../README.md#install) for the desktop app and for updating.
