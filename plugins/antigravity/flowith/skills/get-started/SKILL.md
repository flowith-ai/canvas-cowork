---
name: get-started
description: Welcome someone who just installed Flowith, with things to try. Use right after Flowith is installed, when the user picks Set up, or asks how to start with Flowith or what to try first.
---

# Get started with Flowith

If Flowith was installed in the middle of a task (the user asked for something besides installing it), check
the connection as in step 1, then do that task with the `flowith` skill in this conversation.

1. Check the connection with a real read: `list_canvases { limit: 5 }`. The first call may open Flowith in the
   browser; it connects by itself or the user signs in if asked and clicks **Allow** once. It works once that read
   answers. If the tools aren't here, or they need a sign-in you can't start, make the same calls with the CLI, which
   stays signed in on this computer: `npx -y https://edge.flowith.io/cw/canvas-cowork-2.3.6.tgz call list_canvases '{"limit": 5}'` (when it says to,
   `login --agent <your app>` first; the skill says how). Neither works: follow
   https://github.com/flowith-ai/canvas-cowork/blob/main/INSTALL.md.
2. `get_started { locale }` (the user's language: `en`, `zh`…) answers with a welcome, three `starters` (each a title and the `prompt` or `project` it makes) and, with `request`, the projects their account can run for it (`open_gallery` shows them all): what Flowith can
   make for them, on their own canvas, as cards. The welcome is yours to write, in your own words.
3. When they answer, do it with the `flowith` skill.

How Flowith was installed or configured is done: the user's next step is what they make.
