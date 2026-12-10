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
- Each item ends with its id, ` ^12` (Obsidian's block-id spelling; a non-numeric one such as `^abc` stays part of
  the title). The pane draws it muted before the title, `12 Fix login`, and commands take `12` or `^12`. An id stays
  with its item as items move, are added or removed, so "todo 12" in a chat or a note keeps meaning the same item.
  The line `<!-- todo-pane next-id: N -->`, under the title, holds the next id; ids are never given twice, and
  clearing items never resets it. A copy is kept in the mod's store, and the higher of the two wins, so a lost
  comment never brings old ids back (a toast says when it was rebuilt). An id typed by hand at or past the
  counter moves it on.
- Items the pane or `/todo` adds get their id in the same write. Claude writes ` ^N` and raises the counter
  when it adds one; any item still without an id (an editor, a forgotten one) gets one at the end of Claude's
  turn, or at the next change made from the pane, never in the middle of a turn. Until then its row shows a
  muted `·`. Two items with one id (a copied line): the one the pane showed keeps it, the other gets the next
  one, and a toast says so. The first write in 0.11 gives today's numbers as ids.
- `/todo renumber` gives the items 1, 2, 3… in file order and starts the counter again. It asks first, as ids
  in notes and chats will then point at other items: `/todo renumber yes` goes ahead.
- Each group's title has a muted line under it that sums the group up: `3/8 done · 1 half-done · 2 questions · 1 skipped`
  (skipped items are out of the count), and `n done hidden` while Hide Done is on, or **Empty**.
- ▽ before a group's title folds the group to its title and that line (▷ opens it again). Folds are
  kept per list, across sessions, in the mod's own store; the file doesn't change. Searching, filtering
  and sorting open every group while on.
- `#tag` anywhere in an item's title or notes tags it (`#123` and text in backticks don't). Tags stay in the
  text as written, uncoloured, and show as buttons on a line under the title: outlined in blue in the
  desktop app, blue `#tag` in the terminal. In the pane, blue means a tag.
- An item's notes show as one line under it, as plain text, cut to fit, with ▷ at its start: pressing it shows
  them all as markdown (▽ folds them again), in the list and in the NOW card alike: inline formatting, links
  (clickable), bulleted and numbered lists, read-only checkboxes, quotes and code blocks. A heading in a note
  shows as a bold line, a table as its text, an image as its link; the file keeps what was written. Titles
  stay plain text: links go in the notes. **Expand All** opens every one in the list (**Collapse All** folds
  them), up to a size the pane can draw at once; the NOW card keeps its own.
- **⌕ Search**, in the header before ↗ Open File, opens a search field just below the header. It matches titles and notes
  (tags included), in any case. Pressing a tag filters the list by it, and shows the field with a filter
  row under it; more tags narrow it further. Each tag in the filter row ends in ✕: tap it to remove that tag. ✕ beside the field clears the typed
  text. While the field shows, ⌕ Search stays, selected; pressing it again closes the field and ends the
  search and the filter with it. Each group's line says how many of its items match, with the matches'
  states in brackets (`3 of 8 match (1 done · 1 half-done)`), or `No match here · 8 items`. Typing an id, as
  `12` or `^12`, finds that item too. Ids stay as they are, so `/todo done 7` means the same item filtered or
  not. Sorting is off while searching or filtering, and the NOW card always shows. Adding an item the
  search or filter would hide clears them, so the new item shows.
- Click an item's box to tick it done (or back to to do). In the desktop app, hover a row for **⋯**: it
  opens a toolbar under the title with every state (▶️ Start, ⏸️ Half, ❓ Ask, ✅ Done, ⏭️ Skip, ⬜ Reset; the
  item's own dimmed), ✎ Edit and ✕. One row's at a time; a state or ✎ Edit closes it. In the terminal, the `/todo` commands set states: a
  state's character works as its command (`/todo x 12`, `/todo ? 12`, `/todo * 12`, `/todo / 12`,
  `/todo - 12`, `/todo o 12` for to do), on several items at once (`/todo x 3 7 9`).
- Skipped (`[-]`) shows ⏭️ crossed out and leaves the progress count. A question (`[?]`, ❓) is open: it
  counts with what is left, and Hide Done and Clear Done leave it. The current item (`[*]`) shows in the NOW
  card at the top, with its id, its group beside NOW (as `NOW • Release`), and ✓ Mark Done. Starting an item
  makes the one that was current half-done. Current and question are exclusive: starting a question makes it
  current; asking about the current item empties NOW, which then says `Nothing current · todo 12 has a question`.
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
  what changed (`todo 12: title, 3 notes, 1 removed`). ✎ Edit in a row's ⋯ toolbar in the desktop app does the same.
- **ⓘ Help**, in the header, shows each state (its box, its character, its command), how items are named,
  and the commands; `/todo help` prints the same.
- Claude is told where the list is, reads it when asked about progress, edits it when asked, and keeps it
  current while it works on items from it. It is told to write ` ^N` on items it adds, keep ids when it
  edits, and name items as todo 12 (never #12, which spells a tag).
- **Ungrouped**: items above the first `## heading`. A new item lands at their end unless you say where, so
  capturing comes first and filing it in a group later (`/todo mv 12 @Ids`). Beside named groups they show as
  a group titled Ungrouped, with the same summary, fold and Clear Done; with no groups, untitled as before.
  `@-` names it wherever `@group` goes: `mv 12 @-`, `@-!` for its top, `clear @-`.
- The pane has a field to add an item (start it with `@group`, `@-`, `<4` or `>4` to say where, as `/todo add` does; Ungrouped otherwise)
  and a progress bar. In the terminal the field is labelled Add and the search field is framed, as an empty field there
  is dim text alone. **↗ Open File** opens the list in the app that opens `.md` files.
- In the Claude desktop app, minimize the pane to a widget: it shows the current item, the next one
  and the progress at a glance.

Commands: `/todo` (open the pane), `/todo add [<id|>id|@group] <text> [^n]` (where it goes, as `mv` says it:
`<4` just before todo 4, `>4` just after it, taking its group; `@group` the group's end, `@group!` its top; the
end of Ungrouped by default; `^n` picks a free id up to the next one), `/todo group <name>`,
`/todo start|half|ask|done|skip|reset <id> [<id>…]` (or `* / ? x - o`), `/todo mv <id> <id|>id|@group`
(`<4` just before todo 4, `>4` just after it, taking its group; `@group` the group's end, `@group!` or `mv!`
its top), `/todo edit <id>`, `/todo note <id> <text>` (add a line to its description, after its last one),
`/todo rm <id>`, `/todo rm @group` (its done and skipped items go, the rest move to the end of Ungrouped, then
the heading and its intro; `rm @-` is `clear @-`), `/todo clear [@group] [keep <n>]` (remove done and skipped items), `/todo renumber`,
`/todo open`, `/todo path`, `/todo help`. `@word` names the first group whose name starts with it, else the
first that contains it, in any case; `@-` is Ungrouped, and a bare `@` is refused. `note` leaves out a `#tag` the item has already (in its title or
description, in any case), so `/todo note 3 #ux` tags todo 3 without touching its title.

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
- It runs `mkdir -p` for the lists folder, `mv` to move an old list, `open` for ↗ Open File, and
  `printenv HOME` to find your home folder.

## Install

```
claude plugin install todo-pane --marketplace ashikahmad/claude-mods
```

See [Install](../README.md#install) for the desktop app and for updating.
