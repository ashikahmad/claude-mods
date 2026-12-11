# Mod development: findings and workarounds

These notes come from building todo-pane 0.12 and 0.13 in this repository. They cover what the mod engine does that its
types don't say, what works around it, and how to check a change on screen before it ships. Read this before you start
a new mod or a large change to one.

Engine behaviour changes between Claude Code builds. Each finding below was true on Claude Code 2.1.335–2.1.345 in December 2026. If one
seems wrong, check it again on your build and update this page.

## Working on a branch

### Dev install from a worktree

To run a branch in your own sessions before it's merged:

1. Put a `.claude-plugin/marketplace.json` in the mod's folder in the worktree, with the plugin source `"./"`:

   ```json
   { "name": "mods-dev", "owner": { "name": "dev" }, "plugins": [{ "name": "todo-pane", "source": "./" }] }
   ```

   Keep it out of commits: list it in `.git/info/exclude`.
2. Add it, turn off the released copy, and install the dev one:

   ```bash
   claude plugin marketplace add <worktree>/todo-pane
   claude plugin disable todo-pane@claude-mods
   claude plugin install todo-pane@mods-dev
   ```

   A symlinked plugin folder is refused, so add the real folder.
3. After each change, run `/reload-plugins` in the session. It re-reads the plugin from the worktree.

To go back once the branch is merged:

```bash
claude plugin uninstall todo-pane@mods-dev
claude plugin marketplace remove mods-dev
claude plugin marketplace update claude-mods
claude plugin update todo-pane@claude-mods
claude plugin enable todo-pane@claude-mods
```

Then delete the worktree's `marketplace.json` and its exclude line.

### Tests and validation

- Run them from the repository root: `claude plugin test <mod>` and `claude plugin validate <mod>`.
- `validate` reports TypeScript errors from the test harness's own types, for example `$.command.run` called without
  `origin`. Note the count on `main` before you start. A change should add no new kind of error, so compare the kinds,
  not only the total.
- Bump the version in the mod's `.claude-plugin/plugin.json`: a patch for fixes, a minor for new features or commands.

### Checking the terminal by hand, with `screen`

A session driven through GNU `screen` shows the pane as a person sees it, and lets you send keys that a test can't. tmux
works too where it's installed.

```bash
cd <throwaway folder>    # trusted once by hand, so no trust prompt
screen -U -dmS rd -h 0
screen -S rd -p 0 -X width -w 150 48
screen -S rd -p 0 -X height -w 48
screen -S rd -p 0 -X stuff "$(printf 'COLORTERM=truecolor TERM=xterm-256color LANG=en_US.UTF-8 claude\r')"
```

- **Send keys** with `screen -S rd -p 0 -X stuff "$(printf '<keys>')"`. Pane focus is `\x18\t` (ctrl+x, then Tab).
  Tab is `\t`, Shift+Tab is `\e[Z`, Shift+↑ is `\e[1;2A`, Escape is `\e`.
- **See the screen** with `screen -S rd -p 0 -X hardcopy <file>`. The dump loses colour and some glyphs.
- **See colour and focus** in a raw log: `-X logfile <file>`, `-X logfile flush 0`, `-X log on`. Focus is reverse video
  (`ESC[7m`); backgrounds show as `ESC[48;…m`.
- **Find what has focus before you press Enter.** Tabbing blind once pressed a NOW card's Done and switched a tab. Read the
  last `[7m` in the log first.
- **Letters always go to the prompt**, so typing text doesn't tell you whether the pane has focus.
- **Use a throwaway folder and list.** Delete the list from `~/ClaudeToDos/` afterwards.
- **To stop:** send `/exit\r`, then run `screen -S rd -X quit`.

### Checking the desktop

The desktop app can't be driven from a script. Ask the person to `/reload-plugins` and look, and say exactly what to
check. Record what they confirmed in the PR's Testing section.

## Elements and layout

### Both surfaces

- **A Button holds only strings and `Text`**, and draws on one line. A Button can't sit inside `Text`.
- **JSX fragments (`<>…</>`) aren't supported.** Return an array of keyed elements.
- **A `//` comment among JSX children is drawn as text.** Use `{/* … */}`, and add a test that looks for stray text.
- **`borderColor`** takes a theme key or any colour string. Theme keys follow light and dark.
- **Hover can only reveal or restyle, and only under a keyed Box.** VS Code and the mobile app have no hover, so every
  hover-only control needs a visible path somewhere else.
- **One strip, used everywhere.** When the same actions appear in two places, such as a row's ⋯ and the NOW card's ⋯,
  render one function in both. A variant for one surface cost more than it gave.

### Desktop

- **A Button drops `Text` colour.** Put colour outside the button or in a border, or use monochrome glyphs.
- **A button pads its label.** Plain text next to a button needs vertical centring plus a small nudge to sit level.
- **`Input` has a fixed width.** A growing wrapper doesn't change it, so keep placeholders short.
- **A border always adds padding, even a clear one.** A Box has no corner radius, so a round border can't fake rounded
  hover corners.
- **The colour word `transparent` draws a default border.** Use an rgba value instead.
- **`variant="primary"` on a toggle** shows it as on, for example ⌕ while search is open.
- **A light border for menus and strips:** the theme key `subtle`, between the faint default and `inactive`.
- **A hover tint:** `rgba(128,128,128,0.08)` for a row, `0.18` for a picked row.

### Terminal

- **Make small buttons two cells wide** (`' ⋯'`, `' ▲'`). One cell is too narrow to press.
- **Buttons look like buttons with chrome:** `[ Options ]`. Use the accent colour while a button's panel is open.
- **Size a menu in cells to its longest possible entry**, so a rule inside it never ends in "…".
- **Use theme keys for backgrounds.** A fixed `rgb(60,60,60)` drew black in a 16-colour terminal; `'subtle'` gives the
  same grey in truecolor and degrades well.
- **Draw a panel's border dim and round:** `borderStyle: 'round'`, `borderDimColor: true`.
- **A button can't be drawn on a border line**, so a ✕ that closes a panel goes at the right end of its title row.
- **Space out wrapping tags** with `columnGap: 2, rowGap: 0`, so wrapped lines don't leave blank lines.

## Hooks, keys and focus

- **A hook named in `hooks.json` must be a top-level `function` declaration** in its file, not a const declared inside
  another function. `validate` reports it otherwise.
- **`ui.key` (terminal only) must answer within 50 ms**, counting its `$` calls. Past that, the key also goes on to the
  engine, and focus left the pane. Answer at once, and do slow work, such as a file write, in
  `$.clock.after(0, …)`. Returning `{}` without calling `next` takes the key.
- **`ui.focus` with `{ requestId }`** gives `e.element`, the key of the element taking focus.
  `$.ui.focus({ requestId, key })` moves focus. Use them together to keep focus on whatever the keys select, so that
  Enter presses the right button.
- **On the desktop, only a `Client` region gets keys.** The pane's own elements get none. A `Client` with a module
  receives keys through `surface.onKey` after a click, until Escape or a click elsewhere. It passes them on with
  `surface.post`, which reaches a `ui.message` hook matched on the Client's key. Label the area so people know to click
  it.
- **Keep every key action on a button too.** Key handling differs by surface, and VS Code and the mobile app have neither
  hover nor these keys.

## Command output

- **`command.run` returns `{ text }`, and both surfaces get the same text.** Nothing tells you which surface is drawing it.
- **The desktop collapses runs of spaces.** Use no-break spaces (U+00A0) for indents and column gaps. The terminal draws
  them as ordinary spaces.
- **The desktop uses a proportional font**, so columns line up exactly only in the terminal. Mixing space widths (en,
  figure, thin) could line them up on the desktop while keeping the terminal's cell count. It wasn't worth the code for
  a help screen.
- **The terminal transcript beside a docked pane is about 75 columns wide.** Keep lines to 72 characters.
- **Don't wrap lines by hand.** It reads badly on the wider desktop. Shorten rows, or give each option a row of its own.

## Test harness

- **There is no `$.ui.key`.** Test key logic through the desktop `Client`: `ui.key({ key, in: '<client key>', shift })`
  on the mounted handle drives its `onKey`. Check terminal keys by hand in `screen`.
- **`$.ui.focus` needs a stand-in hook** registered before the first `$` call:
  `on('ui.focus', { plugin: '*' }, () => ({}))`. Then raise focus with
  `$.ui.focus({ component: 'Pane', requestId, plugin, element, origin: { kind: 'person' } })`.
- **A `$` call with no implementation fails** with "nothing beneath the plugins answers …". Answer it in the test with
  `on('<event>', …)`, returning `{ value: … }` for a `$` call. Name `{ plugin: '*' }` where the event carries another
  plugin's name.
- **Hover props aren't carried**, so check hover styles on screen.
- **Avoid an apostrophe in a test name**; it broke parsing. Use ’ instead.
- **Find elements by key** (`ui.find({ key })`). When an element has no key, such as a rule, match its text with
  `findAll({ type: 'Text', text: /…/ })`.

## Working with the person

- **Mock it up first** on the design canvas: both surfaces, real copy. Build only after they choose.
- **Test on your own first**, in a real terminal, then ask them to check the desktop.
- **Keep the pinned TODO list current:** one test item per feature, ticked when they confirm it.
- **Prefer simple when a polish step needs special cases.** Several dropped ideas (rounded hover corners, aligned help
  columns on the desktop, a terminal-only NOW strip) cost more code than they were worth.
- **Push and open a PR only when asked.** The PR body lists what changed, what testing turned up, and how it was tested.
