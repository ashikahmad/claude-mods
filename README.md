# claude-mods

Personal Claude Code mods.

## todo-pane

A ToDo checklist for each repo and branch, shown in a pane beside the chat. The list is plain
markdown kept outside the repo, at `~/Documents/ClaudeToDos/<repo>/<branch>.md` (`/` in a branch
name becomes `__`; every worktree of a repo shares its folder).

```
- [*] current item (one at a time)  `abc1234..`
- [/] half-done item
- [ ] to do
- [x] done item  `abc1234..def5678`
```

- Order is priority. `## Name` headings group the items under them. Lines indented under an item are its notes.
- Starting an item records HEAD; finishing it records the commit range it covers.
- Press an item's box in the pane: to do → current → done. The pane follows edits made anywhere and
  follows branch switches.
- Claude is told where the list is, reads it when asked about progress and edits it when asked.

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

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins,
Add marketplace with `ashikahmad/claude-mods`, then Add plugin.

This repository is private: the machine needs a git credential for github.com first (an SSH key,
or `gh auth login` then `gh auth setup-git`); the install never prompts for one.
