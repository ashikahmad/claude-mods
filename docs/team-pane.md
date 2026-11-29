# team-pane

[← claude-mods](../README.md)

A Team pane that shows who is working in the session, as small pixel characters: the lead (the
main chat), each subagent and teammate, and the background commands each of them started.

- **Lead** is always on top, with a crown: ▶ and how long the current turn has run, or ☾ and when
  the last one ended. Its task line is the step in progress in Claude's own task list, else the
  last thing asked.
- Each card shows the model it runs on, muted, beside its name (Opus 5.5, Haiku 5.5).
- Each agent wears a hat for the kind of work it does:

  | Looks | Role | Picked when the brief is about… |
  |---|---|---|
  | <img src="screenshots/faces/lead.png" height="36" alt="Lead"> | Lead | never: it is the main chat, always on top |
  | <img src="screenshots/faces/general.png" height="36" alt="General"> | General | nothing more specific |
  | <img src="screenshots/faces/explorer.png" height="36" alt="Explorer"> | Explorer | finding things (`Explore` agents) |
  | <img src="screenshots/faces/planner.png" height="36" alt="Planner"> | Planner | plans, approaches, trade-offs (`Plan` agents) |
  | <img src="screenshots/faces/code-reviewer.png" height="36" alt="Code reviewer"> | Code reviewer | reviewing a change or a PR |
  | <img src="screenshots/faces/qa.png" height="36" alt="QA"> | QA | tests, coverage, verifying |
  | <img src="screenshots/faces/debugger.png" height="36" alt="Debugger"> | Debugger | crashes, failures, root causes |
  | <img src="screenshots/faces/developer.png" height="36" alt="Developer"> | Developer | building, adding, refactoring |
  | <img src="screenshots/faces/prototyper.png" height="36" alt="Prototyper"> | Prototyper | spikes, proofs of concept, experiments |
  | <img src="screenshots/faces/devops.png" height="36" alt="DevOps"> | DevOps | CI, deploys, releases, infra |
  | <img src="screenshots/faces/ux-designer.png" height="36" alt="UX designer"> | UX designer | UI, flows, mockups, accessibility |
  | <img src="screenshots/faces/mobile.png" height="36" alt="Mobile"> | Mobile | iOS, Android |
  | <img src="screenshots/faces/backend.png" height="36" alt="Backend"> | Backend | servers, APIs, databases |
  | <img src="screenshots/faces/security.png" height="36" alt="Security"> | Security | vulnerabilities, secrets, audits |
  | <img src="screenshots/faces/data.png" height="36" alt="Data"> | Data | queries, analytics, analysis |
  | <img src="screenshots/faces/writer.png" height="36" alt="Writer"> | Writer | docs, READMEs, release notes |
  | <img src="screenshots/faces/guide.png" height="36" alt="Guide"> | Guide | Claude Code questions (`claude-code-guide` agents) |

  The role comes from the agent's type or name, then from a role line its brief opens with
  ("You are a senior iOS engineer…", "Act as a security auditor"; that role is also its title),
  then from keywords in its short description and the brief's first sentences.
  `/team classify-by model` asks a small model instead, once per agent (useful for briefs in
  other languages); `/team classify-by guess` goes back to keywords. It is also the
  **Classify roles by** setting.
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
- The pane opens when a session starts; `/team` opens it again, and `/team help` lists its commands.

The output line reads the file Claude Code writes each background command's output to. That file
is not part of the mod API, so a later Claude Code version may leave the line out.

## What it reads and sends

- It runs on your machine, inside Claude Code, and sends nothing anywhere, except with
  `classify-by model`: then the start of each agent's brief goes to a small Claude model, through
  the same account the session uses.
- It reads the session's own agents and messages, and the output files of the session's
  background commands.

## Install

```
claude plugin install team-pane --marketplace ashikahmad/claude-mods
```

See [Install](../README.md#install) for the desktop app and for updating.
