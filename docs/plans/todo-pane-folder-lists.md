# todo-pane: folder lists, tags and search

Status: built in 0.8.0, 2026-11-30; the unwatched look added in 0.8.1; search behind a button and one spelling, TODO, in 0.9.0. Replaces the git-keyed lists of 0.7.x. This page records what was
decided and what changed on the way; [docs/todo-pane.md](../todo-pane.md) describes how it works.

## Why

Keying lists by repo and branch pulled in git everywhere: two `git rev-parse` calls per refresh,
a HEAD watch, branch-name encoding, and edge cases (detached HEAD, unborn repos, renamed
branches, lists of the same name in two repos). A list per start folder removes all of that and
leaves room for tags and search.

## Decisions

| Area | Decision |
|---|---|
| Which list | The session's start folder (`CLAUDE_PROJECT_DIR`), not the current directory. No git: a branch switch doesn't change the list. Worktrees are folders, so each still has its own. |
| Where lists live | `listsFolder` setting (`userConfig`), default `~/ClaudeToDos` (macOS keeps Claude’s file tools out of `~/Documents`), `~` expanded, made at the session's start if missing. Changing it doesn't move existing lists; its description says so. |
| File name | Claude-style slug of the full path: `/Users/me/WORK/app` → `-Users-me-WORK-app.md` (each character but a letter or digit → `-`), as in `~/.claude/projects`. A repo's worktree lists sort next to its own. |
| Another file | Dropped. Planned as `/todo use <path>` and a `use_list` tool; built, then removed. Other todo formats (Obsidian and the like) wouldn't draw the same in both places, and the pane is for the tasks at hand, not documentation. Claude copies tasks in when asked. |
| Refreshing | Watched. `classic.SessionStart` makes the lists folder and names it and the list as `watchPaths`; `classic.FileChanged` refreshes. Also one look at `classic.Stop` and when the pane takes the keyboard. A module that never saw SessionStart (installed, updated or reloaded mid-session) has no watch: from `session.start`, which runs on every load, it looks every 2 s on `$.clock.every` while its pane is open, and stops once a SessionStart names the watch. Each look is one `fs.stat`, and a read only when the modified time changed. No refresh button. |
| Groups | `@group` in add, mv and clear. `#` always means a tag. |
| Tags | `#tag` in the title or notes, left in the text as written, uncoloured (coloured there until 0.9.2; the buttons show them already). The buttons are blue (the `ide` theme key), and nothing else in the pane is blue. Drawn as buttons on a line under the title: a thin blue `single` border on the desktop (which draws its native button label uncoloured), blue `#tag` in the terminal. `#123` and text in backticks are not tags. |
| Filter | Pressing a tag adds it to the filter; several tags narrow (an item must have all). Pressing a tag in the filter row removes it. |
| Search | Case-insensitive match on the title and notes (which covers tags). Combined with the filter, both must match. Behind a ⌕ Search button in the header (0.9.0), so the field takes no room until wanted; a filter shows it too. The button is a toggle, selected while the field shows; closing ends the search and the filter, so nothing filters out of sight. ✕ clears the text. |
| Descriptions | ▷ / ▽ starts the description line, in one place on every row. A Button can't sit inside a Text, so beside a wrapped title it couldn't follow the last word. On the desktop it is pulled back half a cell (`DESKTOP_BUTTON_INSET`, as in team-pane). |
| Commit ranges | Dropped. Dates, links and ranges go in an item's notes as plain text. |
| Old lists | While the folder has no list yet, offer its repo's old `<repo>/<branch>.md` lists; pressing one moves it over. |

## Pane layout, top to bottom

1. Header: `TODO: <folder name>`, then ⌕ Search (selected while the field shows) and ↗ Open File.
2. Search section, while ⌕ Search opened it or a search or filter is on: the search field, ✕ beside it while it has text;
   while a filter is on, `Filter:` with the active tags and the muted line "Tap a tag to remove it from
   the filter".
3. NOW card (unaffected by search and filter): `NOW • <group>` (the group cut before the title is),
   ✓ Mark Done, the title, ▷ on its description line.
4. Progress section: the bar, then Sort, Expand All, Hide Done, Clear Done. Expand All leaves the NOW
   card's description as it is.
5. Groups. While searching or filtering: rows that don't match are hidden, a group with none shows
   "No match here", the counts follow what is shown, and sort mode is off. Item numbers stay the
   file's, so `/todo done 7` means the same item filtered or not.
6. Add field (`[@group] New task`). Adding clears the search and filter unless the new item matches them.

## Fixed on the way

- Hide and Clear Done count skipped items too (`isClosed`).
- Lines split on `/\r?\n/`, so files with Windows line endings parse.
- `lastPath`/`lastMtime` are set after the read, so a failed read is tried again.
- `/todo open` creates the file only when missing; an existing file opens as it is.
- `rm` replies with the item's title.
- The row's text column has `minWidth={0}`, so long titles wrap and descriptions are cut at the pane's edge.
- A group heading's hover scope is named by its place, not its name: a heading over 54 characters made the
  scope pass the engine's 64-character limit, and the desktop refused to draw the pane.
- Moving an old list makes the lists folder first (`mv` makes none).
- The look when the pane takes the keyboard runs just after that draw: a draw can't write state, and the
  write only ever landed after the draw by luck of timing (0.9.0).
- A press or a typed number means the item the pane drew, found in the file as it is now by its text
  (in its group, then anywhere); gone or there twice, nothing changes and a toast says why (0.9.1).

## Later (not in this change)

- Adding, moving, removing and clearing re-format the whole file (merge repeated headings, drop blank
  lines between items, read `##` in a top-level code block as a group). Patch only changed lines. State
  changes already do (0.9.2): they rewrite one character on each changed line; `append` and `note` change
  or add one line.
- Two items with the same title in one group open and close their notes together (the key is group and title).
- The README's screenshots still show 0.7 (branch in the header, commit ranges).

## Checked while building

- The terminal pane handles the search and add fields side by side (in the test kit; Tab between them in a
  real terminal is still to check).
- The pane is redrawn when it gains focus (`isFocused`), so it looks at the file then.
- Only SessionStart can name what the engine watches, so the watch starts with a session, not a reload. Lists
  migrated into `~/ClaudeToDos` didn't show live in sessions started before the watch; 0.8.1's timed look
  covers that until those sessions restart.
