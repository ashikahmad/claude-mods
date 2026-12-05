# todo-pane

[← claude-mods](../README.md)

A TODO checklist for each folder, shown in a pane beside the chat. The list is plain markdown kept
outside the folder, at `~/ClaudeToDos/<slug>.md`, where the slug is the folder the session
started in, with each character but a letter or digit turned into `-`, as Claude Code names its
projects (`/Users/me/WORK/app` → `-Users-me-WORK-app.md`). A `cd` during the session doesn't change
the list, and neither does switching git branches. Each worktree is its own folder, so it has its
own list, and a repo's worktree lists sort next to the repo's own.

The pane keeps to this one file, for the tasks at hand. To work on tasks kept elsewhere (a `TODO.md`
in the repo, a note in your notes app), ask Claude to copy them into this list.

```
- [*] current item (one at a time)
- [/] half-done item
- [ ] to do #bug
- [x] done item
- [-] skipped item (won't do)
```

- Order is priority. `## Name` headings group the items under them. Lines indented under an item are its notes.
- Each group's title has a muted line under it that sums the group up: `3/8 done · 1 half-done · 1 skipped`
  (skipped items are out of the count), and `n done hidden` while Hide Done is on, or **Empty**.
- ▽ before a group's title folds the group to its title and that line (▷ opens it again). Folds are
  kept per list, across sessions, in the mod's own store; the file doesn't change. Searching, filtering
  and sorting open every group while on.
- `#tag` anywhere in an item's title or notes tags it (`#123` and text in backticks don't). Tags stay in the
  text as written, uncoloured, and show as buttons on a line under the title: outlined in blue in the
  desktop app, blue `#tag` in the terminal. In the pane, blue means a tag.
- An item's notes show as one line under it, cut to fit, with ▷ at its start: pressing it shows them all,
  wrapped to the pane's width (▽ folds them again), in the list and in the NOW card alike. **Expand All**
  opens every one in the list (**Collapse All** folds them); the NOW card keeps its own.
- **⌕ Search**, in the header before ↗ Open File, opens a search field just below the header. It matches titles and notes
  (tags included), in any case. Pressing a tag filters the list by it, and shows the field with a filter
  row under it; more tags narrow it further. Each tag in the filter row ends in ✕: tap it to remove that tag. ✕ beside the field clears the typed
  text. While the field shows, ⌕ Search stays, selected; pressing it again closes the field and ends the
  search and the filter with it. Each group's line says how many of its items match, with the matches'
  states in brackets (`3 of 8 match (1 done · 1 half-done)`), or `No match here · 8 items`. Item numbers stay the file's, so `/todo done 7` means the same item filtered or
  not. Sorting is off while searching or filtering, and the NOW card always shows. Adding an item the
  search or filter would hide clears them, so the new item shows.
- Click an item's box to tick it done (or back to to do). `/todo skip <n>` (or ⏭ Skip on hover in the
  desktop app) marks an item won't do: it shows ⏭️ crossed out and leaves the progress count. In the
  desktop app, hover a row for ▶ Start to make it current; the NOW card at the top shows its number, its
  group beside NOW (as `NOW • Release`), and ✓ Mark Done. Starting an item makes the one that was current half-done.
- **Sort** turns on sort mode: ▲ ▼ move a task one place, and at a group's edge into the next group (empty ones
  too). **Done** turns it off.
- **Hide Done** hides done and skipped items (**Show Done** brings them back). **Clear Done…** asks
  before it removes them: **All**, or **Keep Last 5**. In the desktop app a group's heading has its own
  Clear Done on hover. A group that clearing empties goes too.
- The list and its folder are watched from the session's start, so an edit made anywhere (Claude, your
  editor, another session) shows at once, with no refresh button. The pane also looks again at the end of
  each turn and when it takes the keyboard. Where todo-pane was installed, updated or reloaded after the
  session started, nothing is watched yet: until a new session, the pane looks at the file every 2
  seconds while it is open (one check of the file's modified time; it reads the file only when that changed).
- Ticking, starting, skipping and the `/todo` state commands change only the state between the brackets, on
  that item's line (and the line of an item that was current), so the rest of the file stays as you wrote it.
  `/todo append` and `/todo note` likewise change or add only their one line. Adding, moving, removing and clearing write the list back in the pane's own format: one blank line before
  each heading, a heading used twice merged into one.
- The file can change while you look at it (Claude, your editor, another session). A press, or a number in
  `/todo`, means the item the pane showed, wherever that item is in the file now. If it's gone, or now
  there twice, nothing changes and the pane says why.
- Claude is told where the list is, reads it when asked about progress, edits it when asked, and keeps it
  current while it works on items from it.
- The pane has a field to add an item (start it with `@group` to pick a group; the last group otherwise)
  and a progress bar. In the terminal the field is labelled Add and the search field is framed, as an empty field there
  is dim text alone. **↗ Open File** opens the list in the app that opens `.md` files.
- In the Claude desktop app, minimize the pane to a widget: it shows the current item, the next one
  and the progress at a glance.

Commands: `/todo` (open the pane), `/todo add [@group] <text>` (`add!` for the top; the last group
by default), `/todo group <name>`, `/todo start|half|done|skip|reset <n>`, `/todo mv <n> <to>|@group`,
`/todo edit <n> <text>`, `/todo append <n> <text>` (add to the end of its title), `/todo note <n> <text>` (add a
line to its description, after its last one), `/todo rm <n>`, `/todo clear [@group] [keep <n>]` (remove done and skipped
items), `/todo open`, `/todo path`, `/todo help`. `@word` names the first group whose name starts with it,
else the first that contains it, in any case. `append` and `note` leave out a `#tag` the item has already
(in its title or description, in any case), so `/todo note 3 #ux` tags item 3 without touching its title.

## Settings

**Lists folder** (`listsFolder`, in the config menu): where each folder's list is kept, `~/ClaudeToDos`
by default; it is made if it isn't there. Avoid `~/Documents`, `~/Desktop` and `~/Downloads`: macOS keeps
Claude's file tools out of them, so Claude couldn't edit the list there. Changing it doesn't move lists
already kept.

## From 0.7

0.7 kept one list per repo and branch, at `~/Documents/ClaudeToDos/<repo>/<branch>.md`. While a folder has no
list of its own, the pane offers up to five of its repo's old lists (for a worktree in
`<repo>/.claude/worktrees/`, the repo it belongs to); pressing one moves it here. Once the folder has a list,
the offer is gone. Commit ranges such as `` `abc1234..def5678` `` are no longer added; ones already written stay
as plain text.

## Privacy

- It runs on your machine, inside Claude Code, and sends nothing anywhere.
- It reads and writes only its lists in the lists folder, and reads 0.7's old lists to offer moving them.
- It keeps which groups are folded in its own store in your Claude config folder.
- It runs `mkdir -p` for the lists folder, `mv` to move an old list, `open` for ↗ Open File, and
  `printenv HOME` to find your home folder.

## Install

```
claude plugin install todo-pane --marketplace ashikahmad/claude-mods
```

See [Install](../README.md#install) for the desktop app and for updating.
