# Changelog

## 0.7.0

### Minor Changes

- 7d6ae91: A task another Claude session sends with SendMessage is now read like one you type: Haiku reads the message's own words, without its wrapper and notices, the band shows the reading, and the task starts at its effort instead of the session's. Several messages in one row are read together. Inside a flow stage a sent task is read too: new work ends the flow and tells Claude to leave it, while a reply, or a message Haiku could not read, keeps the stage. System reminders, tool results, notices, task notifications, a sub-agent's report and a teammate's message are still not read, even when they quote a sent message, and a short go-on still keeps the task.

## 0.6.0

### Minor Changes

- 17c2e96: Fable 5.2 is now the model a stuck task moves up to past Opus, and a Main Flow set to Fable runs on it; a session you run on Fable 5.1 or Fable 5 keeps its own. Every model is named from its id, so Fable 5.2, Fable 5 and ids with a date or a platform prefix show their real names. The mod also learns from your own requests whether changing the effort keeps a model's prompt cache: one loss holds the effort on that model, two keeps in a row free one not yet measured, and the pane says which applies to your model and how much of the session's prompts the cache served. A model the task moved to that does not answer its first request is given up for the session, with a toast. Checks that run at the same time all count, a prompt reads nothing for rows you did not type, the flow file is read while Haiku reads the request, and after a reading that ran out of time the next prompts wait 5 seconds instead of 15 until Haiku answers again.

## 0.5.0

### Minor Changes

- c9206bf: On models where changing the effort restarts the prompt cache, and on any not yet measured, the mod now holds the effort: it changes only for a new task, for a first stage, when work is stuck, or when the cache is already gone. The band says when it holds, and a switch in the pane turns this off.

## 0.4.4

### Patch Changes

- dafbe67: Update now works where the desktop app puts no `claude` on the PATH: the mod looks for Claude Code through a shell, and if it still cannot run it, asks Claude to run the update in the chat, and gives a terminal command in case that is refused.

## 0.4.3

### Patch Changes

- 6145ac9: Update now also sits beside Check now in the pane's Updates section, so a check that finds a new version needs no scrolling. When Claude Code cannot be run from the pane, the pane shows the real error, and the command to run names Claude Code by its full path.

## 0.4.2

### Patch Changes

- 872716c: A new version is now plain to see: the band shows a highlighted Update button that opens the pane, in place of the dot on ≡, and Reload once updated. The update card has more room, and the band and the card wrap on narrow screens. Sessions already open now learn of a new version by themselves, without pressing Check: each looks every 30 minutes at what the machine read, and GitHub is still read at most once a day per machine, so a release can take up to about a day to show.

## 0.4.1

### Patch Changes

- af0144c: The mod's notes to Claude no longer add messages to the conversation, which broke the prompt cache. They now go with your prompt or with a tool's result. A new request waits for Haiku's reading, up to 15 seconds, so its first request goes out at the right effort and Claude asks about the flow or a stronger model before it starts. The band says when Haiku is reading.

## 0.4.0

### Minor Changes

- 537263b: open-effort now tells you when a new version is out. Once a day (switch it off in the pane) and whenever you press Check now, it reads the newest version number from GitHub; when one is out, the band's ≡ shows a dot and the top of the pane shows Update now, which runs Claude Code's own plugin update, then Reload now. Where the update cannot run, the pane gives the command.

## 0.3.0

### Minor Changes

- f905caa: Climbing past the top effort no longer jumps to Fable 5.1 by itself. Claude stops and asks before moving the task up one model (Sonnet → Opus → Fable 5.1), and with a yes the task carries on there from high. Keeping the model means three more failing checks stop the work. A ticket's sub-agent climbs no further than Opus 5.5.

## 0.2.0

- A project can use its own flow instead of Matt Pocock's Main Flow: `.claude/open-effort.json` names its stages, the
  skills that run each, the effort each starts at, and where its tickets are written, worked and kept. `/open-effort
flow` has Claude ask you about your flow and write the file. A file with a problem keeps the flow off, and the pane
  says why.
- The pane's Main Flow section is now **Flow**, and says which flow the project uses.
- Meets the plugin directory's checks: the Haiku call lives in the hooks module's main file, and a ticket's sub-agent
  is linked at its first turn's start or from the Agent call's answer, with no `agent.spawn` hook.
- The README says what each hook does and changes, and what the mod sends where.
- The README shows how to install: one shell line, inside Claude Code in the terminal, or step by step in the desktop
  app, with a picture of all three; and a Try it section with example prompts.
- plugin.json links to the documentation, support and privacy sections.
- A code of conduct.

## 0.1.0

The first release.

- Haiku reads each new request and sets a starting effort; three failing checks in a row raise it one level, then move
  to Fable 5.1, then Claude stops and asks you.
- Asks before moving a task to a more capable model.
- Matt Pocock's Main Flow: an effort per stage, tickets with their own `Model:` and `Effort:`, sub-agents per ticket.
- Sub-agents by type: Explore on Haiku at low, Plan and general-purpose on the task's model.
- A band above the prompt and a pane with switches, the Main Flow's model, language, four themes and a history chart.
- English and Thai.
- Measured results in the README: cost with the mod on and off, sub-agents, the Main Flow.
