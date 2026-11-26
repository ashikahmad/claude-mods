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

## Install

At the prompt of a terminal session:

```
/plugin install todo-pane --marketplace ashikahmad/claude-mods
```

From a shell:

```
claude plugin install todo-pane --marketplace ashikahmad/claude-mods
```

A mod installed from a terminal at the user scope also loads in the desktop app's Code tab sessions.
In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins,
Add marketplace with `ashikahmad/claude-mods`, then Add plugin.

This repository is private: the machine needs a git credential for github.com first (an SSH key,
or `gh auth login` then `gh auth setup-git`); the install never prompts for one.
