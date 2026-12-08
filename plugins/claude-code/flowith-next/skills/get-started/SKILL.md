---
name: get-started
description: Welcome someone who just installed Flowith in one short message, with three things to try. Use right after Flowith is installed, when the user picks Set up, or asks how to start with Flowith or what to try first.
---

# Get started with Flowith

If Flowith was installed in the middle of a task (the user asked for something besides installing it), skip the
welcome: check the connection as in step 1, then do that task with the `flowith` skill in this conversation.

1. Check the connection with a real read: `list_canvases { limit: 5 }`. The first call may open Flowith in the
   browser; it connects by itself or the user signs in if asked and clicks **Allow** once. Don't say it works before
   that read answers. If the tools aren't here, or they need a sign-in you can't start, make the same calls with the
   CLI, which stays signed in on this computer: `npx -y https://edge.flowith.io/cw/canvas-cowork-2.3.6.tgz call list_canvases '{"limit": 5}'` (when it
   says to, `login --agent <your app>` first; the skill says how). Neither works: follow
   https://github.com/flowith-ai/canvas-cowork/blob/main/INSTALL.md.
2. Call `get_started { locale }` with the user's language (`en`, `zh`; for another language take `en` and
   translate faithfully). Write one short message from it, and call no other tools for it:
   - its `welcome`, in one or two sentences;
   - its `starters` as a numbered list (each starter's `title` and one line);
   - one closing line: reply with a number, say what to make, or ask to see them all (then `open_gallery`, as the
     skill says).

   If `get_started` isn't in your tools, say in one or two sentences that Flowith makes pictures, clips,
   voice and music as cards on their own canvas, and offer these, word for word (in Chinese, the second list):

   1. Make three poster designs for an autumn latte, each in a different style
   2. Storyboard a 15-second ad for a coffee brand: four frames, then animate the best one
   3. Turn my product photo into a 5-second clip with sound

   1. 为一款秋季拿铁做三张海报，每张风格不同
   2. 给一个咖啡品牌做 15 秒广告分镜：四个画面，再把最好的一张做成视频
   3. 把我的产品图做成一段 5 秒、带声音的短视频
3. When they answer, do it with the `flowith` skill: a number is that project (its `project`, made the
   same way as the skill says); words are `get_started { locale, request }` with them. A fixed starter from the list
   above: its `prompt`, asking first for a file it needs (a product photo).
4. In Claude Code outside auto mode (it tells you when auto mode is active), end that first message with one more
   line, in the user's language: "Claude Code asks before each Flowith tool the first time. Want me to stop it asking
   for the ones that only look (your canvases and files, prices, waiting for work)? Anything that spends, changes or
   deletes still asks." On their yes, add these rules to `permissions.allow` in their user settings, `settings.json`
   in Claude Code's own folder: `~/.claude/`, unless CLAUDE_CONFIG_DIR moved it to the folder their own CLAUDE.md is
   shown from. Read it with the Read tool and add the rules with one Edit that keeps everything else as it is, with no
   shell command: two approvals, and the rules hold from the next call. The rules:
   `mcp__plugin_flowith-next_flowith__get_started`, `mcp__plugin_flowith-next_flowith__list_canvases`,
   `mcp__plugin_flowith-next_flowith__brand`, `mcp__plugin_flowith-next_flowith__credits`,
   `mcp__plugin_flowith-next_flowith__get_task`, `mcp__plugin_flowith-next_flowith__quote_plan`,
   `mcp__plugin_flowith-next_flowith__view_canvas`, `mcp__plugin_flowith-next_flowith__read_selection`,
   `mcp__plugin_flowith-next_flowith__open_gallery`, `mcp__plugin_flowith-next_flowith__list`,
   `mcp__plugin_flowith-next_flowith__read`. Never the whole server (`mcp__plugin_flowith-next_flowith`) or any other
   tool. Rules already there: say so.

Never explain how Flowith was installed or configured, and don't mention models, plans or credits here.
