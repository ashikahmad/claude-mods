# todo-pane: stable ids, markdown notes, [?], the row toolbar

Status: built in 0.11.0, 2026-12-06, after a UX and a technical review of the plan. This page records
what was decided and what changed on the way; [docs/todo-pane.md](../todo-pane.md) describes how it works.

## Why

- **Numbers moved.** An item's number was its place in the file, so sorting, adding to a group or
  removing an item renumbered the rest. "Item 7" in a chat or a note went stale.
- **Notes were plain text.** Links in them couldn't be clicked; a checklist or code read as raw markers.
- **No state for "stuck".** An item waiting on a question was either to do or half-done.
- **Changing state was scattered.** A click ticked, ▶ Start and ⏭ Skip sat on hover, the rest were commands.

## Out of scope

- **Subtasks.** A `- [ ] step` list in the notes draws as a read-only checklist.
- **Markdown in titles.** The title holds the task; links go in the notes.
- **Cycling states with a modifier-click.** A button press carries no modifier keys in the plugin API.
- **State keys in the terminal.** `ui.key` carries no element and must answer within 50 ms; the
  `/todo x 12` shorthands are quick enough there.
- **`/todo append`.** Removed: `/todo edit` changes any part of an item. `/todo note` stays.

## Decisions

| Area | Decision |
|---|---|
| Id in the file | A trailing ` ^n` on the item's line, Obsidian's block-id spelling, numeric only (`^abc` stays in the title). Drawn muted, without a period (`12 Fix login`), in the list, NOW card, widget, search and toasts. |
| Next id | `<!-- todo-pane next-id: N -->` under the `# ` title (after front matter, if any), read from anywhere above the first item. A copy in the mod's store (`next-id <path>`); the higher wins, with a toast when the file's was missing or behind. An id typed by hand at or past it moves it on. A file with no items gets none. |
| Giving ids | Pane and `/todo` adds in the same write. Missing ids at `classic.Stop` or the next pane action, never mid-turn, as Claude's Edit fails on a file changed under it. In file order from the counter, re-reading the file first, changing only those lines and the counter's. Until then the row shows `·`. |
| Duplicates | The id stays with the item the pane last showed under it (same title), else the first; the copy gets the next id, with a toast. |
| Migration | The first fill numbers every item in file order, so 0.10's numbers become the ids. |
| Renumbering | `/todo renumber` warns; `/todo renumber yes` gives 1, 2, 3… in file order and resets the counter and its store copy. Clearing never resets anything. |
| Commands | Ids, as `12` or `^12`; an unknown id fails, never falls back to a place. `add [<id\|>id\|@group\|@group!] … ^n`: placed as `mv` places, `^n` allowed up to the next id when free; `add!` is refused with a hint. `mv <id> <id\|>id\|@group\|@group!`, `!` on the command or the target. A bare `mv 3 4` is refused with a hint: a breaking change. |
| State shorthands | `x / * ? - o` work as commands, with the words (`ask` new). Several ids at once; `*` takes one. |
| Pressed item | By id; button keys use ids (`todo-12`, `n3` while an item has none). |
| Editing | `/todo edit 12` fills an empty prompt box with the item (notes dedented); sending it back replaces the title and notes, re-indented with two spaces. A trailing `^n` on the title is refused. No line break: all title, notes removed. The reply sums up the change. ✎ Edit on desktop hover. |
| Notes as markdown | Open notes draw as one `Markdown` element; folded, a plain first line. Headings drawn bold, a table's divider row escaped, images as links; fences left alone. Expand All stops at 60,000 characters of notes. |
| `[?]` Question | Open, exclusive with current, ❓. `/todo ask` or `/todo ?`. Group line `2 questions`. With nothing current, NOW's place says `Nothing current · todo 12 has a question`. |
| State changes | Desktop: ⋯ on hover on every row, done ones included, opens a toolbar under the title: every state as a button (the item's own dimmed), ✎ Edit, ✕. One at a time; an action closes it. Terminal: commands only. (Built first as a `Select` on hover: see below.) |
| Help | `ⓘ Help` in the header toggles a section; `/todo help` prints the same text. Footers point to it. |

## What changed on the way

- `changeStates` became a case of `changeLines`, so every line-keeping write gives ids and sets the
  counter the same way.
- ✎ Edit on an item without an id gives ids first, so the prompt box names it by one.
- The renumber confirm is a second command, `/todo renumber yes`: it works in the terminal, where the
  pane may not be in view.
- Images in notes are rewritten as links before drawing, so how `Markdown` draws an image never came up.
- `add` takes the same places as `mv` (`<4`, `>4`, `@group[!]`), so one way of saying where works for both;
  `add!` went, as `@group!` says the same with the group named. The pane field takes them too.
- New items land at the end of Ungrouped (above the first heading), not the last group: capture, then file.
  Beside named groups Ungrouped has a title, a summary, a fold and Clear Done like any group; `@-` names it,
  `@-!` its top, and its top is also `<n`. A bare `@` is refused: as an empty name it matched the first group.
- `rm @group` removes a group: its done and skipped items go as Clear Done takes them, the open ones move to
  the end of Ungrouped, and the heading and its intro go. Items are never lost to a heading; `rm @-` is `clear @-`.

## Not yet checked in a live session

- Whether a slash command keeps the line breaks typed in the prompt box. The tests pass them; if a real
  prompt box flattens them, a multi-line `/todo edit` saves as one title and the notes go, as decided.

## Found in a live session

- The desktop app (Claude.app 18.57950) draws a hover reveal under a hovered keyed Box, and restyles a Box,
  a Text and a border on hover, but reveals nothing by a hover `scope`. The rows and headings revealed ✎ Edit,
  the picker and ✕ Clear Done by scope, so nothing showed; they now hang on the row's and the heading's own
  keyed Box. Checked with a pane of six hover cases.
- A dropdown can't live in a hover reveal there: opening it hands the pointer to the app's popup, the row's
  hover ends, the reveal hides and the popup closes with it. The `Select` became ⋯, a hover-revealed button
  that opens a toolbar kept in `$.state`, which no pointer move closes. The reveal is one line tall, so a
  one-line row doesn't grow while hovered.
