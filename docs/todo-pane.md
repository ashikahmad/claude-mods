# todo-pane

[← claude-mods](../README.md)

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
- [-] skipped item (won't do)
```

- Order is priority. `## Name` headings group the items under them. Lines indented under an item are its notes.
- An item's notes show as one line under it, cut to fit. The ▷ after its title shows them all, wrapped to the
  pane's width (▽ folds them again); in the list and in the NOW card alike. **Expand All** in the pane's header
  opens every one in the list (**Collapse All** folds them); the NOW card keeps its own.
- Starting an item records HEAD; finishing it records the commit range it covers.
- Click an item's box to tick it done (or back to to do). `/todo skip <n>` (or ⏭ Skip on hover in the
  desktop app) marks an item won't do: it shows ⏭️ crossed out and leaves the progress count. In the desktop app, hover a row for
  ▶ Start to make it current; the NOW card at the top shows its number and has ✓ Done. The pane follows edits made
  anywhere and follows branch switches.
- **Sort** in the pane's header turns on sort mode: ▲ ▼ move a task one place, and at a group's
  edge into the next group (empty ones too). **Done** turns it off.
- **Hide Done** hides done and skipped items (**Show Done** brings them back). **Clear Done…** asks
  before it removes them: **All**, or **Keep Last 5**. In the desktop app a group's heading has its own
  Clear Done on hover.
- Claude is told where the list is, reads it when asked about progress and edits it when asked.

- The pane has a field to add an item (start it with `#group` to pick a group) and a progress bar.
- In the Claude desktop app, minimize the pane to a widget: it shows the current item, the next one
  and the progress at a glance.

Commands: `/todo` (open the pane), `/todo add [#group] <text>` (`add!` for the top; the last group
by default), `/todo group <name>`, `/todo start|half|done|skip|reset <n>`, `/todo mv <n> <to>|#group`,
`/todo edit <n> <text>`, `/todo rm <n>`, `/todo clear [#group] [keep <n>]` (remove done and skipped
items), `/todo open`, `/todo path`, `/todo help`.

## Privacy

- It runs on your machine, inside Claude Code, and sends nothing anywhere.
- It reads and writes only its lists under `~/Documents/ClaudeToDos/`, and runs `git` in
  the session's folder to find the repo and branch.

## Install

```
claude plugin install todo-pane --marketplace ashikahmad/claude-mods
```

See [Install](../README.md#install) for the desktop app and for updating.
