# claude-mods

Small mods for [Claude Code](https://code.claude.com) that keep what matters in view beside the
chat: what you are working on, who is working on it, and how far along it is. They work in the
terminal and in the Claude desktop app's Code tab.

The screenshots show a made-up demo project.

## todo-pane

A TODO checklist for each folder, beside the chat, with stable ids, markdown notes, tags and search. The list is plain
markdown kept outside the folder; Claude can read and update it too. [More about todo-pane →](docs/todo-pane.md)

<table>
  <tr>
    <td align="center"><img height="420" src="docs/screenshots/todo-pane-desktop.png" alt="todo-pane in the Claude desktop app"></td>
    <td align="center"><img height="420" src="docs/screenshots/todo-pane-terminal.png" alt="todo-pane in the terminal"></td>
  </tr>
  <tr><td align="center">Desktop app</td><td align="center">Terminal</td></tr>
</table>

## team-pane

Who is working in the session: the main chat, each subagent and teammate, and the background
commands they started, with what each is doing now. [More about team-pane →](docs/team-pane.md)

<table>
  <tr>
    <td align="center"><img height="360" src="docs/screenshots/team-pane-desktop.png" alt="team-pane in the Claude desktop app"></td>
    <td align="center"><img height="360" src="docs/screenshots/team-pane-terminal.png" alt="team-pane in the terminal"></td>
  </tr>
  <tr><td align="center">Desktop app</td><td align="center">Terminal</td></tr>
</table>

## progress-band

A two-line progress band above the prompt for builds, test runs and other long work, fed by a
small JSON file that Claude or any tool can write. [More about progress-band →](docs/progress-band.md)

<p><img width="100%" src="docs/screenshots/progress-band-desktop.png" alt="progress-band in the Claude desktop app"></p>
<p><img width="100%" src="docs/screenshots/progress-band-terminal.png" alt="progress-band in the terminal"></p>

## Install

Needs a recent Claude Code (2.1.330 or later). From a shell, install the ones you want:

```
claude plugin install todo-pane --marketplace ashikahmad/claude-mods
claude plugin install team-pane --marketplace ashikahmad/claude-mods
claude plugin install progress-band --marketplace ashikahmad/claude-mods
```

They also load in the desktop app's Code tab. To update: `claude plugin marketplace update claude-mods`,
then `claude plugin update <mod>@claude-mods`. To remove: `claude plugin uninstall <mod>@claude-mods`.

The mods run on your machine and send nothing anywhere, except team-pane when you turn on its
optional model classifier; each doc says what its mod reads and sends.

## Developing a mod

[docs/mod-development.md](docs/mod-development.md) collects what building these mods taught: engine behaviour the
types don't mention, the workarounds, and how to check a change in a real terminal and the desktop app before it ships.

## License

[MIT](LICENSE)
