---
"open-effort": minor
---

A task another Claude session sends with SendMessage is now read like one you type: Haiku reads the message's own words, without its wrapper and notices, the band shows the reading, and the task starts at its effort instead of the session's. Several messages in one row are read together. Inside a flow stage a sent task is read too: new work ends the flow and tells Claude to leave it, while a reply, or a message Haiku could not read, keeps the stage. System reminders, tool results, notices, task notifications, a sub-agent's report and a teammate's message are still not read, even when they quote a sent message, and a short go-on still keeps the task.
