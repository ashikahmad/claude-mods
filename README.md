# claude-mods

Personal Claude Code mods.

## todo-pane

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
  ▶ Start to make it current; the NOW card at the top has ✓ Done. The pane follows edits made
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
- Press a section's title (▽ AT WORK, ▽ IDLE, ▽ CLOSED; ▷ when folded) to fold it away; press it again to open it.
- **Hide closed after** (1 hour by default, up to 24 hours) hides closed agents older than that,
  except those with a command still running. Anything idle for a day is forgotten.
- The pane opens when a session starts; `/team` opens it again.

The output line reads the file Claude Code writes each background command's output to. That file
is not part of the mod API, so a later Claude Code version may leave the line out.

## Install

At the prompt of a terminal session:

```
/plugin install todo-pane --marketplace ashikahmad/claude-mods
/plugin install team-pane --marketplace ashikahmad/claude-mods
```

From a shell:

```
claude plugin install todo-pane --marketplace ashikahmad/claude-mods
claude plugin install team-pane --marketplace ashikahmad/claude-mods
```

A mod installed from a terminal at the user scope also loads in the desktop app's Code tab sessions.
In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins,
Add marketplace with `ashikahmad/claude-mods`, then Add plugin.

This repository is private: the machine needs a git credential for github.com first (an SSH key,
or `gh auth login` then `gh auth setup-git`); the install never prompts for one.
