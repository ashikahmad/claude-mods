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
# TODO · app
<!-- todo-pane next-id: 7 -->

- [*] current item (one at a time) ^1
- [/] half-done item ^2
- [?] a question: needs a review, or an answer ^3
- [ ] to do #bug ^4
  notes, in markdown: **bold**, [links](https://example.com), lists, `- [ ]` checklists, quotes, code
- [x] done item ^5
- [-] skipped item (won't do) ^6
```

- Order is priority. `## Name` headings group the items under them. Lines indented under an item are its notes.
- To add a group, type `## Name` in the add field, or send `/todo add ## Name`: the file's own spelling, at the end
  of the list, any number of words (`## Release 1.0`). To rename one, `/todo edit @group` puts its title in the
  prompt box: change it and send it, or send `/todo edit @group <new title>`. A title is one line, and only its
  `## ` lines change, so its items, intro, place and fold stay. In the desktop app a group's title has ✎ Rename
  on hover, which does the same.
- Each item ends with its id, ` ^12` (Obsidian's block-id spelling; a non-numeric one such as `^abc` stays part of
  the title). The pane draws it muted after the title, `Fix login ^12`, and commands take `12` or `^12`. An id stays
  with its item as items move, are added or removed, so "todo 12" in a chat or a note keeps meaning the same item.
  The line `<!-- todo-pane next-id: N -->`, under the title, holds the next id; ids are never given twice, and
  clearing items never resets it. A copy is kept in the mod's store, and the higher of the two wins, so a lost
  comment never brings old ids back (a toast says when it was rebuilt). An id typed by hand at or past the
  counter moves it on.
- Items the pane or `/todo` adds get their id in the same write. Claude writes ` ^N` and raises the counter
  when it adds one; any item still without an id (an editor, a forgotten one) gets one at the end of Claude's
  turn, or at the next change made from the pane, never in the middle of a turn. Until then its row shows a
  muted `^·`. Two items with one id (a copied line): the one the pane showed keeps it, the other gets the next
  one, and a toast says so. The first write in 0.11 gives today's numbers as ids.
- `/todo renumber` gives the items 1, 2, 3… in file order and starts the counter again. It asks first, as ids
  in notes and chats will then point at other items: `/todo renumber yes` goes ahead.
- Each group's title has its count at the right, `3/8` done (skipped items are out of the count), or **Empty**,
  and a rule under it: a hairline in the desktop app, a dim ─ line in the terminal.
- ▽ before a group's title folds the group to its title (▷ opens it again). Folds are
  kept per list, across sessions, in the mod's own store; the file doesn't change. Searching, filtering
  and sorting open every group while on.
- `#tag` anywhere in an item's title or notes tags it (`#123` and text in backticks don't). Tags that end a
  title are left out of the title as drawn (`Fix login #bug` shows `Fix login`), unless the sentence leads into
  them (`Test on #ios`); other tags stay in the text, uncoloured. The file keeps them all. Each tag shows as a
  button after the note's line under the title: dim in the desktop
  app (which draws a button's label uncoloured), blue `#tag` in the terminal, where blue means a tag.
- An item's notes show as one line under it, as plain text, cut to fit, with ▷ at its start: pressing it shows
  them all as markdown (▽ folds them again), in the list and in the NOW card alike: inline formatting, links
  (clickable), bulleted and numbered lists, read-only checkboxes, quotes and code blocks. A heading in a note
  shows as a bold line, a table as its text, an image as its link; the file keeps what was written. Titles
  stay plain text: links go in the notes. **Expand notes**, in ⋯, opens every one in the list (**Collapse
  notes** folds them), up to a size the pane can draw at once; the NOW card keeps its own.
- The header shows the folder and how many items are open, then **⌕** and **⋯** (in the terminal, the
  buttons `[ 🔎 ]` and `[ Options ]`), and the progress bar with `n of m done` on one line under it.
- **⌕** (or `/` while the pane has the keyboard) opens a search field under the header. It matches titles and
  notes (tags included), in any case. Under the field, **Filter:** offers the list's tags; pressing one, there
  or on a row, filters the list by it, and more tags narrow it further. The others are grey; an active tag
  ends in ✕ (blue and bold in the terminal, outlined in blue in the desktop app): tap it to remove it. While anything narrows the list, a line
  says how many tasks match, with **Clear all**: it empties the field and drops every tag, and the panel stays
  open. The panel has a title row with ✕; ✕, or ⌕ pressed again, closes it and ends the search and the filter.
  While it shows, ⌕ is drawn as selected (filled in the desktop app, the accent in the terminal). Each group's count says how many of its items match (`3 of 8`), or `No match`. Typing an
  id, as `12` or `^12`, finds that item too. Ids stay as they are, so `/todo done 7` means the same item
  filtered or not. Reordering is off while searching or filtering, and the NOW card always shows. Adding an
  item the search or filter would hide clears them, so the new item shows.
- Each state has a one-cell glyph: ○ to do, ▶ current, ◐ half-done, ? question, ✓ done, ⊖ skipped. Click an
  item's glyph to tick it done (or back to to do). **⋯** at a row's end opens a strip under it with every
  state but the item's own (▶ Start, ◐ Half, ? Ask, ✓ Done, ⊖ Skip, ○ Reset) and ✎ Edit; ⋯ again closes it,
  and a state or ✎ Edit does too. One row's at a time. In the desktop app ▶ and ⋯ show when the row is
  hovered, ▶ making it current in one click; in the terminal, VS Code and the mobile app (no hover there) ⋯
  stays on every row, and Start is in its strip. The `/todo` commands set states too: a state's character
  works as its command (`/todo x 12`, `/todo ? 12`, `/todo * 12`, `/todo / 12`, `/todo - 12`, `/todo o 12`
  for to do), on several items at once (`/todo x 3 7 9`).
- Skipped (`[-]`) shows ⊖ with its title crossed out, and leaves the progress count. A question (`[?]`) is marked
  by its ? glyph alone; it is open: it counts with what is left, and Hide done and Clear done leave it.
  The current item (`[*]`) keeps its place in the list in the accent colour, and shows in the NOW card at the
  top, with its group beside NOW (as `NOW · Release`), its id, and **Done**. Starting an item makes the one
  that was current half-done. Current and question are exclusive: starting a question makes it current;
  asking about the current item empties NOW. With nothing current, the pane says `Nothing in progress`
  (`· todo 12 has a question` where one waits) and offers **Start next**, which starts the first open item.
- **⋯** in the header holds what acts on the list as a whole: Reorder…, Expand notes, Hide done, Clear done…,
  Open file and Help & shortcuts. Each closes the menu.
- **Reorder…** turns on reordering. Its bar chooses what moves, **Tasks** or **Groups** (with two groups or
  more), and has **Done**. Tasks: ▲ ▼ move a task one place, and at a group's edge into the next group (empty
  ones too). Groups: each group shows as its heading alone, with ▲ ▼ that move it whole; Ungrouped, the items
  above the first heading, stays first. Keys: ↑ ↓ select a task or a group, Shift+↑ ↓ move it; a press on its
  ▲ ▼, or the focus landing on its buttons, selects it too, and the selected one is tinted. The terminal hears
  the keys in the pane; the desktop app only in a key area on the bar, once it is clicked (until Escape or a
  click elsewhere). While reordering each task is one line: the NOW card, notes and tags are hidden,
  search and Help close, and done items show even with Hide done on, as a move steps past them. **Done** on the
  bar turns it off; so does opening search or Help.
- **Hide done** hides done and skipped items; each group shows `✓ n done · show` in their place, which shows
  them again. **Clear done…** asks before it removes them: **Clear all**, or **Keep last 5** once more than five
  are done. Then **Undo** puts them back, as long as the file is as the clear left it (a later change is never
  overwritten). In the desktop app a group's title has its own Clear done on hover. A group that clearing
  empties goes too.
- The list and its folder are watched from the session's start, so an edit made anywhere (Claude, your
  editor, another session) shows at once, with no refresh button. The pane also looks again at the end of
  each turn and when it takes the keyboard. Where todo-pane was installed, updated or reloaded after the
  session started, nothing is watched yet: until a new session, the pane looks at the file every 2
  seconds while it is open (one check of the file's modified time; it reads the file only when that changed).
- Ticking, starting, skipping and the `/todo` state commands change only the state between the brackets, on
  that item's line (and the line of an item that was current), so the rest of the file stays as you wrote it.
  `/todo note` and `/todo edit` likewise change only that item's lines, and giving ids only adds ` ^n` to
  a line and sets the counter's. Adding, moving, removing and clearing write the list back in the pane's own format: one blank line before
  each heading, a heading used twice merged into one.
- The file can change while you look at it (Claude, your editor, another session). A press means the item
  the pane showed, found by its id (one drawn before it had an id, by its text), wherever it is in the file
  now; an id in `/todo` means the item with that id. If it's gone, nothing changes and the pane says why.
- `/todo edit 12` puts the whole item in the prompt box, when the box is empty: `/todo edit 12 <title>` on
  the first line, then its notes, one line each, their shared indent removed. Change any part and send it:
  the first line is the title (a `^n` at its end is refused: an id can't be edited), every later line a note,
  indented again in the file. A message with no line break is all title, and the notes go. The reply says
  what changed (`todo 12: title, 3 notes, 1 removed`). ✎ Edit in a row's ⋯ strip does the same.
- **Help & shortcuts**, in ⋯, opens a short panel: the states, what to do in the pane, and six common
  commands. ✕ closes it (as does Help & shortcuts again). `/todo help` prints the whole reference: each
  state's character and command, how items are named, and every command.
- Claude is told where the list is, reads it when asked about progress, edits it when asked, and keeps it
  current while it works on items from it. It is told to write ` ^N` on items it adds, keep ids when it
  edits, and name items as todo 12 (never #12, which spells a tag).
- **Ungrouped**: items above the first `## heading`. A new item lands at their end unless you say where, so
  capturing comes first and filing it in a group later (`/todo mv 12 @Ids`). Beside named groups they show as
  a group titled Ungrouped, with the same summary, fold and Clear Done; with no groups, untitled as before.
  `@-` names it wherever `@group` goes: `mv 12 @-`, `@-!` for its top, `clear @-`.
- The field to add an item sits at the top, under the header: start it with `@group`, `@-`, `<4` or `>4` to say
  where, as `/todo add` does (only the first word says where; Ungrouped otherwise), or type `## Name` for a group.
  The field is two lines tall and fills the pane's width up to ⓘ, so a long title wraps instead of scrolling.
  Shift+Enter starts a new line, and each line after the first is a note on the task. A terminal may send
  Shift+Enter as plain Enter (until `/terminal-setup`); `\` then Enter starts a new line in any, as in the prompt box.
  **ⓘ** beside it opens Help, whose first section lists what the field takes; it is drawn as selected while Help
  shows, and closes it again. An add that is refused (a group that doesn't exist yet, a typo) keeps what you typed,
  and the message says how to make the group: fix it, or add `## Name`, and send it again. In the terminal the field is
  labelled Add Task and the search field is framed, as an empty field there is dim text alone. **Open file**, in
  ⋯, opens the list in the app that opens `.md` files.
- **Other lists…**, in ⋯, opens a panel of every other list in the lists folder: its title, its folder (a worktree by
  its repo), when it changed and how many tasks are open. Lists whose folder is gone (a removed worktree) come first,
  marked *folder gone*, and ⋯ says how many of them have open tasks (`1 to review`). Pressing one shows it
  read-only: the pane is for this folder's list, so another list is looked at, never worked in, here. Each task and
  each group has ⋯ with **Move here** and **Copy here**, done ones too; the list's own ⋯ has **Move open here**,
  **Copy open here**, **Open file** and **Delete list…**. A list whose folder is gone also shows **Move N open here**
  under its tasks. Done tasks start folded and groups after the first start closed, so a long list stays short.
- Tasks taken from another list get this list's next ids and keep their state (a current one arrives half-done),
  notes and tags. Each goes to the end of the group with the same name here (any case; no near match), or a new
  group made at the end, or Ungrouped. A move takes them out of the other list, and a group it leaves empty goes too.
  A bar under the field says what came (`Moved todo 12–14 into UX Concerns`), with **Undo**, which puts both lists
  back only while neither has changed since. Copying the same task twice makes two copies.
- **Delete list…** asks first, counting what goes, and moves the file to the Trash; where the folder still exists it
  says the next session there starts an empty list. A line under the field names lists from removed folders that
  still have open tasks, with **Review**; ✕ hides it until what waits there changes.
- In the Claude desktop app, minimize the pane to a widget: it shows the current item (▶ and its title in the
  accent colour, then its id), the next one and the progress at a glance.

Commands: `/todo` (open the pane), `/todo add [<id|>id|@group] <text> [^n]` (where it goes, as `mv` says it:
`<4` just before todo 4, `>4` just after it, taking its group; `@group` the group's end, `@group!` its top; the
end of Ungrouped by default; `^n` picks a free id up to the next one; each line after the first is a note),
`/todo add ## <name>` (a new group),
`/todo start|half|ask|done|skip|reset <id> [<id>…]` (or `* / ? x - o`), `/todo mv <id> <id|>id|@group`
(`<4` just before todo 4, `>4` just after it, taking its group; `@group` the group's end, `@group!` or `mv!`
its top), `/todo mv @group <@other|>@other` (a whole group, just before or after another), `/todo edit <id>`, `/todo edit @group [<title>]` (rename it), `/todo note <id> <text>` (add a line to its description, after its last one),
`/todo rm <id>`, `/todo rm @group` (its done and skipped items go, the rest move to the end of Ungrouped, then
the heading and its intro; `rm @-` is `clear @-`), `/todo clear [@group] [keep <n>]` (remove done and skipped items), `/todo renumber`,
`/todo open`, `/todo path`, `/todo help`, `/todo lists` (the other lists, numbered, gone folders first),
`/todo take <list> <ids|@group|open> [copy]` (move tasks here from another list, named by its number in
`/todo lists` or a word of its name; `copy` leaves them there too). `@word` names the group it names exactly, else the first whose name
starts with it, else the first that contains it, in any case (so `@ui` is UI, past UI polish); `@-` is Ungrouped, and a bare `@` is refused. `note` leaves out a `#tag` the item has already (in its title or
description, in any case), so `/todo note 3 #ux` tags todo 3 without touching its title.

## Next

- **Other lists…** in ⋯: look at the other folders' lists, and move or copy their tasks here, a task, a group or
  every open one at a time, with Undo. Lists from removed worktrees come first, with a notice under the field.
- `/todo lists` and `/todo take <list> <ids|@group|open> [copy]`.

## From 0.13

- `/todo group <name>` is gone: write `/todo add ## <name>`, or type `## <name>` in the add field.
- `/todo edit @group` renames a group; ✎ Rename on a group's title on hover in the desktop app.
- A refused add keeps the field's text, and a missing group's message says how to make it.
- An exact group name wins over one it starts or is part of.
- ⓘ beside the add field opens Help, which now starts with what the field takes; ⋯'s Help & shortcuts ends in ⓘ.
- `/todo add` takes notes: each line after the first. The add field is two lines tall, Shift+Enter (or `\` then Enter) for a new line.
- Typing in search no longer puts the text back and moves the cursor after each key.

## From 0.12

- Help is a short panel with ✕ to close it, in the ⋯ menu's border; the full reference is `/todo help`.
- Search is a panel too: a title row with ✕, and while anything narrows the list, how many match and
  Clear all (the field and every tag). The ✕ inside the field is gone. ⌕ and ⋯ fill in while open.
- Reordering hides the NOW card, notes and tags, and closes search and Help. It moves Tasks or Groups (each group
  folded to its heading), as `/todo mv @group <@other|>@other` does too. ↑ ↓ select and Shift+↑ ↓ move; on the
  desktop in a key area on the bar.
- A task's ⋯ strip has a dim round border in the terminal too, as the ⋯ menu has.
- The NOW card has ⋯ beside Done: Half, Ask, Skip, Reset and ✎ Edit, as a row's strip has.
- Skipped shows ⊖ (it was ⊘): the circle the other states share, with the minus of `[-]`.

## From 0.11

0.12 changes how the pane looks; the file and the commands are the same.

- Glyphs in place of emoji: ○ ▶ ◐ ? ✓ ⊖, one cell wide, so they line up on every surface.
- The id moved after the title, `Fix login ^12`, where it reads as an id and not a count.
- Tags that end a title are drawn only as its tag buttons, not twice.
- The add field moved to the top. Sort, Expand All, Hide Done, Clear Done, Open File and Help moved into the
  header's ⋯ menu, under their new names: Reorder…, Expand notes, Hide done, Clear done…, Open file, Help & shortcuts.
- Row actions: ▶ and ⋯ on hover in the desktop app; ⋯ on every row elsewhere, so the terminal has row actions
  too. The strip leaves out the item's own state and has no ✕: ⋯ again closes it.
- Groups show their count at the right with a rule under the title; the longer summary line is gone.
- New: Undo after Clear done, Start next when nothing is current, the list's tags offered under the search field,
  and `/` for search while the pane has the keyboard.
- In the terminal the header has buttons, `[ 🔎 ]` and `[ Options ]`; a row's ○ and ⋯ are two cells to press.
- In the desktop app a row tints under the pointer, and the ⋯ menu sits under ⋯, as wide as its entries.
- A `NOTE:` line under the list says how to act on a row.

## From 0.10

- Numbers are ids now: `/todo done 7` means the item with id 7, not the seventh item. The first write gives
  each item its place number as its id, so nothing moves at first.
- `/todo mv 3 4` is refused: write `/todo mv 3 <4` (just before todo 4) or `>4` (just after it).
- `/todo append` is gone: `/todo edit <id>` changes any part of an item.
- `/todo add!` is gone: write `/todo add @group! <text>`, or `<4` / `>4` to put it next to todo 4.
- A new item with no place named lands in Ungrouped (above the first heading), not in the last group:
  write `@group` to file it at once.
- A bare `@` (`mv 3 @`) is refused; it used to pick the first group.
- ▶ Start and ⏭ Skip on hover are one ⋯ toolbar of every state in the desktop app.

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
- It keeps which groups are folded, and a copy of each list's id counter, in its own store in your Claude config folder.
- It runs `mkdir -p` for the lists folder, `mv` to move an old list, `open` for Open file, and
  `printenv HOME` to find your home folder.

## Install

```
claude plugin install todo-pane --marketplace ashikahmad/claude-mods
```

See [Install](../README.md#install) for the desktop app and for updating.
