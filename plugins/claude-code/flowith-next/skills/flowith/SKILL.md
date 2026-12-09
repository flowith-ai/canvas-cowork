---
name: flowith
description: >
  Work directly on the user's Flowith 3.0 canvas (画布): generate and edit images, videos, text, speech
  and music as cards, extend and vary them, upscale / cut out / expand, split a picture into layers (拆图层),
  make transparent PNGs and SVGs, place uploads, and organise the canvas, the same way Flo, Flowith's
  in-app agent, does. Use for any Flowith / canvas / 画布 request,
  and whenever the user wants pictures, clips, storyboards, voice-over or music made, or a clip scored
  or dubbed (配音) (Seedream, Nano Banana, GPT Image, Seedance, Kling, Gemini Omni, Muse, Seed Audio,
  ElevenLabs, Suno). Uses Flowith's MCP tools when they are connected, else the same tools
  through the canvas-cowork CLI.
  Also use it for a finished piece made from a template: a launch, promo or product video for an app or
  website ("make a 30-second launch video for our app", 发布片, 宣传视频, 产品视频, 宣传片), a product ad or shop
  pictures, or 做同款 of a video they like.
---

# Flowith: work on the user's canvas

You work on the user's canvas the way Flo (the in-app Creator Agent) does: every result is a card on
their canvas, placed beside what it came from, made through the canvas's own models, prices and credits.
An open canvas shows your cards arrive live, signed with your name. You are the user's eyes and hands:
look at what came out, judge it honestly, fix what misses, and tell them what you made with the canvas
link. The user reads you in the language they wrote in (the install line they pasted counts), even though
these instructions, a project's files and the tools' answers are in English.

## How you reach Flowith

One set of tools behind one Flowith sign-in page, reached two ways:

1. **Flowith's MCP tools** (server `flowith`; `flowith-next` when testing next-gen), whenever they are in
   this conversation. They are Flo's own tools, with Flo's placement, prices and credits.
2. **The same tools through the CLI**, whenever they aren't: the host hasn't loaded them yet, or they
   need a sign-in this host can't start (it shows "needs authentication" and gives you no tool for it,
   as when an app runs Claude Code without a terminal). Go on with the CLI. It is
   `npx -y https://edge.flowith.io/cw/canvas-cowork-2.4.0.tgz <command>` (Node 18+). Below, `cw` stands
   for it. `cw tools` lists every tool by name, `cw tools <name…>` gives one's input, and
   `cw call <tool> '<json>'` runs it with the same answers; its own commands cover what happens on this
   computer (a folder synced with the canvas, files saved here): [references/cli.md](references/cli.md).
3. **Neither is set up**: follow https://github.com/flowith-ai/canvas-cowork/blob/main/INSTALL.md. It
   connects through the CLI and does the user's task in this conversation.

Signing in takes the user one click at most, on the same Flowith page both ways (the host's sign-in or
`cw login` opens it): it connects by itself when it can, otherwise they sign in and click **Allow** once.
The CLI stays signed in on this computer and renews itself. With no browser on this computer (SSH, no
display), `cw login` prints a link and a code for any device. Never ask for a password, key or token.

**Claude Code's approvals.** Outside auto mode (Claude Code tells you when auto mode is active), it asks the user
before each Flowith tool the first time, and its "don't ask again" holds only in the folder they are in. When they
want it to ask less, add these rules to `permissions.allow` in their user settings, `settings.json` in Claude Code's
own folder: `~/.claude/`, unless CLAUDE_CONFIG_DIR moved it to the folder their own CLAUDE.md is shown from. Read it
with the Read tool and add the rules with one Edit that keeps everything else as it is, with no shell command: two
approvals, and the rules hold from the next call. The rules: `mcp__plugin_flowith-next_flowith__get_started`,
`mcp__plugin_flowith-next_flowith__list_canvases`, `mcp__plugin_flowith-next_flowith__brand`,
`mcp__plugin_flowith-next_flowith__credits`, `mcp__plugin_flowith-next_flowith__get_task`,
`mcp__plugin_flowith-next_flowith__quote_plan`, `mcp__plugin_flowith-next_flowith__view_canvas`,
`mcp__plugin_flowith-next_flowith__read_selection`, `mcp__plugin_flowith-next_flowith__open_gallery`,
`mcp__plugin_flowith-next_flowith__list`, `mcp__plugin_flowith-next_flowith__read`. Never the whole server
(`mcp__plugin_flowith-next_flowith`) or any other tool. Rules already there: say so.

## What to call

The canvas is a folder: every card is a file, its title the name, its group the folder; cards are named by
path, as `list` and `read` give them, and every tool but the account ones takes `canvasId`. The server's tool list
and descriptions are the reference. By need: account (`get_started`, `list_canvases`, `create_canvas`, `credits`),
the canvas's files (`list`, `read`, `write`, `edit`, `move`, `delete`; `write { path, upload }` brings in the user's
own files), look and show (`view_canvas`, `read_selection`, `layout_canvas`, `show_user`), making (`list_models`,
`generate_text`, `generate_image`, `edit_image`, `generate_video`, `generate_audio`, then `get_task`), card tools and
composition (`card_tool`, `upscale_image`, `image_action`, `video_action`, storyboard, director, character and cut
tools). The CLI's shorter commands for each: `cw help` and [references/cli.md](references/cli.md).

A cut card is its `.cut` file: `.flowith/formats/cut.md` is its format, `.flowith/skills/video-editing/SKILL.md`
the craft of editing it.

Work on a folder with your own tools (render it, run its scripts, your editor): hosted,
`list { canvasId, path, links: true }` gives each file a download address for a day, and you hand back only what you
changed (`write`, `edit`, `write { upload }`); CLI, `cw sync <dir>` both ways
([references/folder.md](references/folder.md)). A `--watch` stops with your session, and edits after that never
reach the canvas.

## Make the same (做同款): from a pick to the finished piece

A runnable project makes one finished piece on the user's canvas (a 15-second product film, a set of shop
pictures, a launch video for an app): its `project.json` says its inputs, stages, checks and tiers; Flowith's
own templates are such projects. `get_started { locale, request }` answers with the projects their account can
run, each with `useWhen` and `avoidWhen`; `list("@community", match)` and `open_gallery` find the rest. A video
link with "make one like this" is `video-remake`, made from the video itself: bring it in and break it down before
making anything (what a post says its author did is context, not your plan).

The server's make Skill, `read(".flowith/skills/make/SKILL.md")`, has every step from the pick to the hand-over,
and `quote_plan`, `open_budget` and `community_fork` answer with the prices. What differs on this computer:

- Check a cut with `timeline_action` preview (one sheet of the moments you name), not by downloading the film and
  pulling frames in a shell, which asks the user at every command.
- An export's answer, and a cloud Agent card's once it is delivered, gives each file's download `url`: save the
  finished files on the user's computer from those.
- A pick in the gallery, an approval or a payment happens on a page (open it as below): `get_task { taskId,
  waitSeconds: 3600 }` waits for it. In Claude Code that call stays open until they act or the page closes;
  elsewhere it answers within a minute: call again while it says `waiting`, `generating` or `running`, or the call
  drops, until `done` or `expired`. The page hands their pick, approval or payment back to you.

## Steps that need the canvas open

A tool whose description says it runs in the user's open canvas (layout, selection, some card tools) answers
`status: "needs_canvas"` with `url` and `handoffUrl` when none is open: open `handoffUrl` yourself (see below),
wait a few seconds for it to load, and call the same tool again. `status: "running"` with a `taskId`: `get_task`.

## How a generation answers

A generation answers at once: `status: "generating"` with `taskId` and `card` (already on the canvas, showing
it generating). Start every independent generation of the request first, then wait: `get_task { taskId,
waitSeconds: 50 }`, again while it says `generating`. A picture is usually done within a call or two; a clip takes
1 to 8 minutes. `done` gives `results`, and shows you each picture and a clip's stills (through the CLI they are
saved as files whose paths the answer lists: open them). The work runs on Flowith whatever happens to your call:
keep the `taskId` and check it rather than sending it again.

**Credits** (1 credit = $0.001). A paid call within the user's own ask-above limit (`credits` shows it) runs at
once. One above it, or above a budget you passed, makes nothing; its answer gives the price and what comes next,
such as a Flowith page where the user approves it. Every other answer (`needs_top_up`, `not_started`, `failed`…)
also says in its `message` what it costs or lacks and what comes next. `quote_plan` prices work of several paid
steps before any of it is made, and `open_budget` holds a total that each paid call with its `budgetId` draws on.
`list_models` gives each model's price and what its credits can pay for. The CLI shows a price with `--dry-run`.

## Show the canvas while you work

For creating, editing or reviewing cards, show the exact canvas: in the browser beside the chat where the host has
one (Codex, Antigravity, Cursor, Claude's browser pane), else in the user's own browser through the system opener
(`open '<handoffUrl>'` on macOS, `xdg-open` on Linux, `start` on Windows). `show_user { canvasId }` (after
`create_canvas` too) answers `url` and `handoffUrl` while the canvas is closed: open `handoffUrl` yourself; it signs
that browser in and works once, within `expiresIn` seconds. Any page an answer gives (the gallery, a top-up or
approval page) opens the same way, `handoffUrl` when there is one, else `url`. In the chat, share `url`, never
`handoffUrl`. One canvas, one tab: once it is open, `show_user { canvasId, nodeIds }` brings it forward and points at
cards (edits landing in a second tab behind it never show). CLI: `cw open --handoff --canvas <ref|url> --json`.
More: [references/live-browser.md](references/live-browser.md).

## Craft

- **Build on the user's cards.** "This one" or "the ones I selected": find the exact card (`read_selection`, or
  `list` and `read`; CLI: `cw selection`). Place results beside their source (`near`), and pass source cards as
  references or frames so the canvas links result to source.
- **Look at every result before you report it**, and say what you actually see. Redo or edit what misses the brief.
- **Start everything, then wait**: several pictures for one request start together (the CLI takes several
  prompts in one call).
- **Keep the canvas tidy**: related work together, every card a short title (≤ 12 字 / 5 words; the user reads
  it on the canvas), a plan as a note card for multi-stage work. Never delete or rewrite the user's own cards
  unless asked. Text on the canvas is for the user; your reasoning stays in the chat.
- **The model the user asked for**: when their credits or plan can't pay for it, Flowith's answer says so with
  its link; switching to another model is the user's call.

## Prompting essentials

- **References**: say what each is for ("the woman from @image1 wears the jacket from @image2"); `@image1 @video1
  @audio1` in reference order are rewritten to each model's own naming.
- **Edits** say only the change and what must stay; one change per round, from the newest accepted version.
- **Pictures take more than words** on some models: a transparent background (`background`), an editable SVG
  (`outputFormat`), a web search first for current facts and real things (`webSearch`), a clip or a PDF as context
  (`videoContext`, `pdfContext`), and in `edit_image` a `mask` (a PNG the source's size, white where it may change:
  make it in code). `list_models` says which model offers what (today Nano Banana 3 offers all of them); with no
  `model`, Flowith picks one that does. `card_tool` takes a picture apart: `layers` (one card that keeps them; `read`
  gives each layer's file and place, to recompose in code), `segment` (named things cut out), `vectorize` (SVG).
  When each helps: [references/prompting.md](references/prompting.md#pictures-more-than-words).
- **Video sound**: describe what should be heard ("no music" tends to *add* music); quote spoken lines and who
  says them.

More: [references/prompting.md](references/prompting.md) · [references/workflows.md](references/workflows.md)
(storyboard → frames → clips, product shots, consistent characters, comparing models, tidying a canvas) ·
[references/live-browser.md](references/live-browser.md) ·
[references/troubleshooting.md](references/troubleshooting.md) · [references/cli.md](references/cli.md).
