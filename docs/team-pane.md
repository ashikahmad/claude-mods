# team-pane

[← claude-mods](../README.md)

A Team pane that shows who is working in the session, as small pixel characters: the lead (the
main chat), each subagent and teammate, and the background commands each of them started.

- **Lead** is always on top, with a crown: ▶ and how long the current turn has run, or ☾ and when
  the last one ended. Its task line is the step in progress in Claude's own task list, else the
  last thing asked.
- Each agent shows the engine's own status. **AT WORK**: ▶ running (how long), ⋯ pending,
  ⏳ waiting on something of its own (asleep, for how long). **IDLE**: ☾ a teammate between
  messages. **CLOSED**, most recent first: ✓ completed, ✕ failed (⌃ ⌃ eyes) or killed (× × eyes);
  a message may still revive one.
- **Background commands** sit under the agent that started them as little helpers
  (🤡 👻 👽 👾 🤖 🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮), each with a timer and the last line of its
  output, or how long it has been quiet. A finished one leaves at once.
- Press an agent's name: in the terminal a name marked ↗ opens the agent's thread in the main view
  (marked `viewing`; press **Lead** to go back). Where there is no thread to open (the desktop app has no
  main view to switch; an agent the app no longer lists has none) it opens a peek in the card
  (▷ / ▽): the agent's last 10 replies (💬) and actions (↳), kept fresh while open.
- Press a section's title (▽ AT WORK, ▽ IDLE, ▽ CLOSED; ▷ when folded) to fold it away; press it again to open it.
- **Hide closed after** (1 hour by default, up to 24 hours) hides closed agents older than that,
  except those with a command still running. Anything idle for a day is forgotten.
- The pane opens when a session starts; `/team` opens it again.

The output line reads the file Claude Code writes each background command's output to. That file
is not part of the mod API, so a later Claude Code version may leave the line out.

## What it reads

- It runs on your machine, inside Claude Code, and sends nothing anywhere.
- It reads the session's own agents and messages, and the output files of the session's
  background commands.

## Install

```
claude plugin install team-pane --marketplace ashikahmad/claude-mods
```

See [Install](../README.md#install) for the desktop app and for updating.
