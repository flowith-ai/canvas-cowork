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
   stays signed in on this computer: `npx -y https://edge.flowith.io/cw/canvas-cowork-2.5.11.tgz call list_canvases '{"limit": 5}'` (when it says to,
   `login --agent <your app>` first; the skill says how). Neither works: follow
   https://github.com/flowith-ai/canvas-cowork/blob/main/INSTALL.md.
2. `get_started { locale }` (the user's language: `en`, `zh`…) answers with three of Flowith's templates that run on their account (`starters`) and, with `request`, every one that fits it (`templates`; `open_gallery` shows them all): what Flowith can
   make for them, on their own canvas, as cards. What you say about them is yours to write, in your own words.
3. When they answer, do it with the `flowith` skill.
4. In Claude Code outside auto mode (it tells you when auto mode is active): Claude Code asks before each Flowith tool
   the first time. It can stop asking for the ones that only look (their canvases and files, prices, waiting for work)
   if the user wants; anything that spends, changes or deletes still asks. On their yes, add these rules to
   `permissions.allow` in their user settings, `settings.json` in Claude Code's own folder: `~/.claude/`, unless
   CLAUDE_CONFIG_DIR moved it to the folder their own CLAUDE.md is shown from. Read it with the Read tool and add the
   rules with one Edit that keeps everything else as it is, with no shell command: two approvals, and the rules hold
   from the next call. The rules: `mcp__plugin_flowith-next_flowith__get_started`,
   `mcp__plugin_flowith-next_flowith__open_gallery`, `mcp__plugin_flowith-next_flowith__brand`,
   `mcp__plugin_flowith-next_flowith__list_canvases`, `mcp__plugin_flowith-next_flowith__list`,
   `mcp__plugin_flowith-next_flowith__read`, `mcp__plugin_flowith-next_flowith__view_canvas`,
   `mcp__plugin_flowith-next_flowith__read_selection`, `mcp__plugin_flowith-next_flowith__get_task`,
   `mcp__plugin_flowith-next_flowith__quote_plan`, `mcp__plugin_flowith-next_flowith__credits`,
   `mcp__plugin_flowith-next_flowith__list_models`. Never the whole server (`mcp__plugin_flowith-next_flowith`) or any
   other tool. Rules already there: say so.

How Flowith was installed or configured is done: the user's next step is what they make.
