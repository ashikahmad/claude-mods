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
  on, or a **watcher** (`{"command": [argv]}`) whose output is the spec, run every second while live.
- Asleep, it does not poll: it looks at session start, each prompt, after each tool call and at each
  turn's end. A spec updated in the last 5 minutes keeps it live; after that it hides again.
- `/progress` says what is shown and from where. `/progress show [session | central | <folder>]` pins
  a source for this session (no argument: automatic again); `/progress hide` hides the current run
  until a new one starts; `/progress watch <folder>` / `unwatch <folder>`.
- The desktop band has a muted ✕, and the terminal its [-]: both hide the current run, as
  `/progress hide` does.
- In the terminal the bars are block characters; in the desktop app, thin drawn bars with the passed
  and failed shares.
- Its skill tells Claude the file format, so Claude can drive the band for builds and test runs.

**A watcher runs a command.** Anything that can write a `.json` file into the progress folder can
make the band run a command every second, as you. Keep those folders, and any you watch, yours alone.

## What it reads and sends

- It runs on your machine, inside Claude Code, and sends nothing anywhere.
- It reads its progress folders. A **watcher** file in one of them makes it run a
  command every second while live, as you: keep those folders yours alone.

## Install

```
claude plugin install progress-band --marketplace ashikahmad/claude-mods
```

See [Install](../README.md#install) for the desktop app and for updating.
