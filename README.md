# claude-mods

Small mods for [Claude Code](https://code.claude.com): panes and bands that sit beside the chat and
show what is going on. They run in the terminal and in the Claude desktop app's Code tab.

| Mod | What it adds |
| --- | --- |
| [**todo-pane**](#todo-pane) | A ToDo checklist for each repo and branch, kept as plain markdown outside the repo. |
| [**team-pane**](#team-pane) | Who is working in the session: the main chat, each subagent and teammate, and their background commands. |
| [**progress-band**](#progress-band) | A two-line progress band above the prompt for builds, test runs and other long work. |

The screenshots show a made-up demo project.

Each mod is a Claude Code plugin with a hooks module (a "mod"): it draws with Claude Code's own
UI elements and reads only what it needs, as the notes under each one say.

## Install

The mods need a recent Claude Code (2.1.330 or later). At the prompt of a terminal session:

```
/plugin install todo-pane --marketplace ashikahmad/claude-mods
/plugin install team-pane --marketplace ashikahmad/claude-mods
/plugin install progress-band --marketplace ashikahmad/claude-mods
```

Or from a shell:

```
claude plugin install todo-pane --marketplace ashikahmad/claude-mods
```

Install only the ones you want. A mod installed at the user scope from a terminal also loads in the
desktop app's Code tab. In the desktop app itself, where `/plugin` does not run: click **+** next to
the prompt box, then **Plugins**, **Add marketplace** with `ashikahmad/claude-mods`, then **Add plugin**.

To update: `claude plugin marketplace update claude-mods`, then `claude plugin update <mod>@claude-mods`,
and restart the session (or run `/reload-plugins`). To remove one: `claude plugin uninstall <mod>@claude-mods`.

## todo-pane

<table>
  <tr>
    <td><img src="docs/screenshots/todo-pane-desktop.png" alt="todo-pane in the Claude desktop app"></td>
    <td><img src="docs/screenshots/todo-pane-terminal.png" alt="todo-pane in the terminal"></td>
  </tr>
  <tr><td align="center">Desktop app</td><td align="center">Terminal</td></tr>
</table>

A ToDo checklist for each repo and branch, shown in a pane beside the chat. The list is plain
markdown kept outside the repo, at `~/Documents/ClaudeToDos/<repo>/<branch>.md` (`/` in a branch
name becomes `__`; every worktree of a repo shares its folder).
Outside a git repository the folder names the list instead: `~/Documents/ClaudeToDos/<folder>/todo.md`,
with no branch and no commit ranges.

```
- [*] current item (one at a time)  `abc1234..`
- [/] half-done item
- [ ] to do
- [x] done item  `abc1234..def5678`
```

- Order is priority. `## Name` headings group the items under them. Lines indented under an item are its notes.
- Starting an item records HEAD; finishing it records the commit range it covers.
- Click an item's box to tick it done (or back to to do). In the desktop app, hover a row for
  ▶ Start to make it current; the NOW card at the top shows its number and has ✓ Done. The pane follows edits made
  anywhere and follows branch switches.
- **Sort** in the pane's header turns on sort mode: ▲ ▼ move a task one place, and at a group's
  edge into the next group (empty ones too). **Done** turns it off.
- Claude is told where the list is, reads it when asked about progress and edits it when asked.

- The pane has a field to add an item (start it with `#group` to pick a group) and a progress bar.
- In the Claude desktop app, minimize the pane to a widget: it shows the current item, the next one
  and the progress at a glance.

Commands: `/todo` (open the pane), `/todo add [#group] <text>` (`add!` for the top; the last group
by default), `/todo group <name>`, `/todo start|half|done|reset <n>`, `/todo mv <n> <to>|#group`,
`/todo edit <n> <text>`,
`/todo rm <n>`, `/todo open`, `/todo path`.

## team-pane

<table>
  <tr>
    <td><img src="docs/screenshots/team-pane-desktop.png" alt="team-pane in the Claude desktop app"></td>
    <td><img src="docs/screenshots/team-pane-terminal.png" alt="team-pane in the terminal"></td>
  </tr>
  <tr><td align="center">Desktop app</td><td align="center">Terminal</td></tr>
</table>

A Team pane that shows who is working in the session, as small pixel characters: the lead (the
main chat), each subagent and teammate, and the background commands each of them started.

- **Lead** is always on top, with a crown: ▶ and how long the current turn has run, or ☾ and when
  the last one ended. Its task line is the step in progress in Claude's own task list, else the
  last thing asked.
- Each agent shows the engine's own status. **AT WORK**: ▶ running (how long), ⋯ pending,
  ⏳ waiting on something of its own (asleep, for how long). **IDLE**: ☾ a teammate between
  messages. **CLOSED**, most recent first: ✓ completed, ✕ failed (⌃ ⌃ eyes) or killed (× × eyes);
  a message may still revive one.
- **Background commands** sit under the agent that started them as little helpers
  (🤡 👻 👽 👾 🤖 🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮), each with a timer and the last line of its
  output, or how long it has been quiet. A finished one leaves at once.
- Press an agent's name: in the terminal a name marked ↗ opens the agent's thread in the main view
  (marked `viewing`; press **Lead** to go back). Where there is no thread to open (the desktop app has no
  main view to switch; an agent the app no longer lists has none) it opens a peek in the card
  (▷ / ▽): the agent's last 10 replies (💬) and actions (↳), kept fresh while open.
- Press a section's title (▽ AT WORK, ▽ IDLE, ▽ CLOSED; ▷ when folded) to fold it away; press it again to open it.
- **Hide closed after** (1 hour by default, up to 24 hours) hides closed agents older than that,
  except those with a command still running. Anything idle for a day is forgotten.
- The pane opens when a session starts; `/team` opens it again.

The output line reads the file Claude Code writes each background command's output to. That file
is not part of the mod API, so a later Claude Code version may leave the line out.

## progress-band

<p><img src="docs/screenshots/progress-band-desktop.png" alt="progress-band in the Claude desktop app"></p>
<p><img src="docs/screenshots/progress-band-terminal.png" alt="progress-band in the terminal"></p>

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

## Privacy and safety

- The mods run on your machine, inside Claude Code, and send nothing anywhere.
- **todo-pane** reads and writes only its lists under `~/Documents/ClaudeToDos/`, and runs `git` in
  the session's folder to find the repo and branch.
- **team-pane** reads the session's own agents and messages, and the output files of the session's
  background commands.
- **progress-band** reads its progress folders. A **watcher** file in one of them makes it run a
  command every second while live, as you: keep those folders yours alone.

## License

[MIT](LICENSE)
