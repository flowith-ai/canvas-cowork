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
   `npx -y https://edge.flowith.io/cw/canvas-cowork-2.4.2.tgz <command>` (Node 18+). Below, `cw` stands
   for it. `cw tools` prints the server's instructions and every tool by name, `cw tools <name…>` one's
   input, and `cw call <tool> '<json>'` runs it with the same answers (the pictures and stills an answer shows
   are saved as files whose paths it lists: open them); its own commands cover what happens on this computer
   (a folder synced with the canvas, files saved here): [references/cli.md](references/cli.md).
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
`mcp__plugin_flowith-next_flowith__open_gallery`, `mcp__plugin_flowith-next_flowith__brand`,
`mcp__plugin_flowith-next_flowith__list_canvases`, `mcp__plugin_flowith-next_flowith__list`,
`mcp__plugin_flowith-next_flowith__read`, `mcp__plugin_flowith-next_flowith__view_canvas`,
`mcp__plugin_flowith-next_flowith__read_selection`, `mcp__plugin_flowith-next_flowith__get_task`,
`mcp__plugin_flowith-next_flowith__quote_plan`, `mcp__plugin_flowith-next_flowith__credits`,
`mcp__plugin_flowith-next_flowith__list_models`. Never the whole server (`mcp__plugin_flowith-next_flowith`) or any
other tool. Rules already there: say so.

## Flowith's tools

Flowith's server tells you what each tool does, what it costs and what every answer means: its instructions (given
when it connects; `cw tools` prints them), each tool's description and input, and each answer's own words. Follow them.
This skill adds only what the server can't know: this computer, and the craft. Its tools, as its published contract
lists them (where a host loads tools on demand, find them by these names):

<!-- generated:tools -->
`get_started` Get started · `open_gallery` Open the gallery · `brand` Your brand · `save_brand` Keep your brand ·
`list_canvases` List canvases · `create_canvas` Create canvas · `rename_canvas` Rename canvas · `list` List the canvas ·
`read` Read a file · `write` Write a file · `edit` Edit a file · `move` Move a file · `delete` Delete a file ·
`community_fork` Fork a project · `view_canvas` View canvas · `read_selection` Read selection ·
`layout_canvas` Arrange cards · `show_user` Show the user · `canvas_comment` Comment on canvas ·
`configure_canvas` Canvas settings · `generate_text` Generate text · `generate_image` Generate an image ·
`edit_image` Edit an image · `generate_video` Generate a video · `generate_audio` Generate audio ·
`get_task` Wait for work · `quote_plan` Price a plan · `open_budget` Open a budget · `card_tool` Card tool ·
`upscale_image` Upscale an image · `make_transparent_image` Transparent image · `image_action` Image card action ·
`video_action` Video card action · `create_storyboard` Write storyboard · `lay_out_storyboard` Lay out shots ·
`storyboard_action` Storyboard action · `make_board_film` Make the film · `break_down_video` Break down video ·
`build_director_stage` Build a stage · `shoot_director_shot` Shoot a shot · `director_action` Stage action ·
`timeline_action` Edit the cut · `add_to_cut` Add to the cut · `make_character` Make a character ·
`character_action` Character action · `claude_code_action` Code card action · `credits` Credits ·
`list_models` List models
<!-- /generated:tools -->

Work on a folder with your own tools (render it, run its scripts, your editor): hosted,
`list { canvasId, path, links: true }` gives each file a download address for a day, and you hand back only what you
changed (`write`, `edit`, `write { upload }`); CLI, `cw sync <dir>` both ways
([references/folder.md](references/folder.md)). A `--watch` stops with your session, and edits after that never
reach the canvas.

## Make the same (做同款): from a pick to the finished piece

A runnable project makes one finished piece on the user's canvas (a 15-second product film, a set of shop
pictures, a launch video for an app): its `project.json` says its inputs, stages, checks and tiers; Flowith's
own templates are such projects. `get_started { locale, request }` answers with the projects their account can
run, each saying what it fits; `list("@community", match)` and `open_gallery` find the rest. A video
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

## Show the canvas while you work

For creating, editing or reviewing cards, show the exact canvas: in the browser beside the chat where the host has
one (Codex, Antigravity, Cursor, Claude's browser pane), else in the user's own browser through the system opener
(`open` on macOS, `xdg-open` on Linux, `start` on Windows). Any page an answer gives (the canvas, the gallery, a top-up
or approval page) opens the same way: its `handoffUrl` when it has one (that signs this browser in, once), else its
`url`. In the chat, share `url`, never `handoffUrl`. One canvas, one tab: reuse the tab that shows it (edits landing
in a second tab behind it never show). CLI: `cw open --handoff --canvas <ref|url> --json`. More:
[references/live-browser.md](references/live-browser.md).

## Craft

- **Build on the user's cards.** "This one" or "the ones I selected": find the exact card (`read_selection`, or
  `list` and `read`; CLI: `cw selection`). Place results beside their source (`near`), and pass source cards as
  references or frames so the canvas links result to source.
- **Look at every result before you report it**, and say what you actually see. Redo or edit what misses the brief.
- **Start everything, then wait**: several pictures for one request start together (the CLI takes several
  prompts in one call). A generation runs on Flowith whatever happens to your call: wait on it again rather than
  send it again.
- **Keep the canvas tidy**: related work together, every card a short title (≤ 12 字 / 5 words; the user reads
  it on the canvas), a plan as a note card for multi-stage work. Never delete or rewrite the user's own cards
  unless asked. Text on the canvas is for the user; your reasoning stays in the chat.
- **The model the user asked for**: when their credits or plan can't pay for it, Flowith's answer says so with
  its link; switching to another model is the user's call.

## Prompting essentials

- **References**: say what each is for ("the woman from @image1 wears the jacket from @image2"); `@image1 @video1
  @audio1` in reference order are rewritten to each model's own naming.
- **Edits** say only the change and what must stay; one change per round, from the newest accepted version.
- **Pictures take more than words** on some models (a transparent background, an editable SVG, a web search first
  for current facts and real things, a clip or a PDF as context, a mask): `list_models` says which model offers
  what, and the tools' input names each. Make a mask in code (a PNG the source's size, white where it may change).
  A picture taken apart into layers (`card_tool`) is recomposed in code from the files `read` gives. When each helps:
  [references/prompting.md](references/prompting.md#pictures-more-than-words).
- **Video sound**: describe what should be heard ("no music" tends to *add* music); quote spoken lines and who
  says them.

More: [references/prompting.md](references/prompting.md) · [references/workflows.md](references/workflows.md)
(storyboard → frames → clips, product shots, consistent characters, comparing models, tidying a canvas) ·
[references/live-browser.md](references/live-browser.md) ·
[references/troubleshooting.md](references/troubleshooting.md) · [references/cli.md](references/cli.md).
