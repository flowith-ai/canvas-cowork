---
name: flowith
description: >
  Work directly on the user's Flowith 3.0 canvas (画布): generate and edit images, videos, text, speech
  and music as cards, extend and vary them, upscale / cut out / expand, place uploads, and organise the
  canvas, the same way Flo, Flowith's in-app agent, does. Use for any Flowith / canvas / 画布 request,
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
their canvas, placed beside what it came from, generated through the canvas's own models, prices and
credits. An open canvas shows your cards arrive live, signed with your name. **You are the user's eyes
and hands**: look at what came out, judge it honestly, fix what misses, and tell the user what you made
with the canvas link. Never just "go check the canvas". **Write to the user in the language they wrote
in** (the install line they pasted counts), every line of it, the short ones while you work included: these
instructions, a project's files and the tools' answers being in English doesn't change it.

## How you reach Flowith

One set of tools behind one Flowith sign-in page, reached two ways:

1. **Flowith's MCP tools** (server `flowith`; `flowith-next` when testing next-gen): use them whenever
   they are in this conversation. They are Flo's own tools, with Flo's placement, prices and credits.
2. **The same tools through the CLI**, whenever they aren't: the host hasn't loaded them yet, or they
   need a sign-in this host can't start (it shows "needs authentication" and gives you no tool for it,
   as when an app runs Claude Code without a terminal). Don't stop there: go on with the CLI. It is
   `npx -y https://edge.flowith.io/cw/canvas-cowork-2.3.6.tgz <command>` (Node 18+). Below, `cw` stands
   for it. `cw call <tool> '<json>'` runs any tool below with the same answers (`cw tools` lists them,
   their input, and what the server tells every agent first); its own commands cover what happens on this
   computer (a folder synced with the canvas, files saved here). Every command and its output:
   [references/cli.md](references/cli.md).
3. **Neither is set up**: follow https://github.com/flowith-ai/canvas-cowork/blob/main/INSTALL.md. It
   connects through the CLI and does the user's task in this conversation.

Signing in takes the user one click at most, on the same Flowith page both ways: the host's sign-in or
`cw login` opens it in the browser. It connects by itself when it can (the user just copied the install
line on flowith.io, or allowed this agent on this computer lately); otherwise they sign in if asked and
click **Allow** once. The CLI stays signed in on this computer and renews itself, so a later conversation
signs in again only when a command says so. Only when the browser isn't on this computer (SSH, no
display) does `cw login` print a link and a code: the user opens the link on any device, types the code
and clicks **Allow**. Never ask for a password, key or token.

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

The hosted tools are Flo's own, by Flo's schemas. The canvas is a folder: every card is a file, its title
the name, its group the folder; cards are named by path, as `list` and `read` give them, and every tool
but the account ones takes `canvasId`. The server's own list and descriptions win over this summary. A cut
card is its `.cut` file: meeting one, read `.flowith/formats/cut.md` first (its format), and for the craft of
editing, `.flowith/skills/video-editing/SKILL.md`; `timeline_action` keeps what a text can't do.

| Need | MCP tools (or `cw call <tool>`) | The CLI's own |
|---|---|---|
| Account | `get_started { locale? }`, `list_canvases { query?, limit? }`, `create_canvas { title }`, `credits` → `credits` (the balance their Flowith page shows), `askAboveCredits`, `topUpUrl` | `cw help` · `cw canvases` · `cw new` · `cw credits` |
| The canvas's files | `list` (nothing: the map; `kind`, `match`, `since`, `area`, `history`…: files, one line each), `read { path }` (provenance first; pictures shown; `scope: "thread"` its conversation), `write` (content, `url`, or `from` a path or `path@version`; card facts: `color`, `references`, `size`), `edit`, `move` (rename or regroup; several into one folder at once), `delete` (versions stay). Read before you change. `@library/…` paths are the user's Library | `cw look` · `cw read <card>` · `cw note` · `cw write` · `cw rename` · `cw group` · `cw delete` |
| Look, arrange, show | `view_canvas { mode?: "map" \| "photo", area? }` (an image of the canvas), `read_selection` (what the user selected and sees), `layout_canvas { script }` (move, align, arrange), `show_user { nodeIds? }` (open the canvas; point at cards), `canvas_comment` | `cw selection` · `cw tidy` · `cw arrange` · `cw move` · `cw open --handoff` · `cw focus` |
| Making | `generate_text`, `generate_image`, `edit_image`, `generate_video`, `generate_audio`, then `get_task { taskId, waitSeconds? }` | `cw image` · `cw edit` · `cw video` · `cw text` · `cw speech` · `cw music` · `cw vary` · `cw retry` · `cw wait` |
| Card tools and composition | `card_tool`, `upscale_image`, `make_transparent_image`, `image_action`, `video_action`, `create_storyboard`, `lay_out_storyboard`, `storyboard_action`, `make_board_film`, `break_down_video`, `build_director_stage`, `shoot_director_shot`, `director_action`, `timeline_action`, `add_to_cut`, `make_character`, `character_action` | `cw upscale` · `cw cutout` · `cw split` · `cw breakdown` · `cw character` · `cw stage` … ([references/cli.md](references/cli.md)) |
| The user's own files | `write { path, upload: { fileName, contentType, sizeBytes, sha256 } }` → run its `command` (an HTTP PUT of the file), then `write { path, uploadId }` | `cw add <file>` |

Work on a folder with your own tools (render it, run its scripts, Python, your editor). With the hosted tools:
`list { canvasId, path, links: true }` gives every file under the folder with an address that downloads it for a day;
fetch each into a directory here (`curl -fsSL --create-dirs -o '<path>' '<address>'`), work there, then hand back only
what you changed: text with `write` (content) or `edit`, a picture, clip or sound you made with `write { upload }`. That
needs no other sign-in: don't sign the CLI in only to sync. With the CLI: `cw sync <dir>` brings the canvas's folder
down as a directory here; edit there, then `cw sync <dir>` again hands what you changed back as a version under your
name ([references/folder.md](references/folder.md)). Prefer these one-shot rounds to `--watch`: a watch is a
long-running process your session stops when it ends, and edits made after it stops never reach the canvas, without a
word. Keep `--watch` for a long session you watch over. When you and someone else changed the same lines, the file is
held there with git-style `<<<<<<<` markers and nothing of it reaches the canvas until you resolve them. Keep the file
tools for a few files and for what a directory doesn't hold: who made a card and from what, its conversation and
history, links, colours, sizes, the Library. The CLI's card commands (`cw note`, `write`, `rename`, `group`,
`ungroup`, `delete`) are as precise as sync: each changes the card's file under your name, writes a text card only
after you `cw read` it, and refuses a card someone changed since your read (read it again, then redo the change).

## Make the same (做同款): from what the user asked to the piece on their computer

A runnable project makes one finished piece on the user's canvas (a 15-second product film, a set of shop
pictures, a launch video for an app): its `project.json` says its inputs, stages, checks and tiers; Flowith's
own templates are such projects. The tools: `get_started { locale, request? }`, `list("@community", match)`
(`output:video` and the like narrow it to one kind of piece), `read("@community/<slug>/project.json")`
(`@community/<slug>@<n>/` is version n), `open_gallery { category?, query? }` → `url`, `handoffUrl`, `taskId`,
`quote_plan { canvasId, project, given }` (what is still missing, each tier's price on that canvas),
`open_budget`, `community_fork`, and the user's brand: `brand`, `save_brand`. The server's make Skill
(`read(".flowith/skills/make/SKILL.md")`, as `quote_plan` says) has every step; in short:

1. **They said what to make** (their first message, or the task carried over from installing Flowith):
   `get_started { locale, request: <their words> }` answers with every project their account can run.
   Choose the one whose `useWhen` fits (none of its `avoidWhen`) and go straight to it; don't offer a list.
   If none fits, say so in a line and offer the closest one or two. **They said nothing yet**: offer
   `get_started`'s three starters by number and title (covers in chat; motion only in the gallery). To
   see them all, `open_gallery`, open it as below, say one line ("pick one and I'll make it"), and wait
   for the pick as below. A pick only drafts it: confirm before anything is made.
   **A video link and 做同款** ("make one like this"): that is `video-remake`, made from the video itself.
   The post around a link often says how its author made the clip ("made a figure box in ChatGPT, animated
   it in Kling"): that is context, never your plan. Bring the video in and break it down first; make
   nothing before that.
2. **Ask once for what's missing.** Read `brand` first: its name, logo and colours count as given. Read the
   project's `project.json`, make a new canvas (`create_canvas`, then `show_user` to open it, as below),
   then `quote_plan { canvasId, project: "<slug>@<n>", given }` with everything the user already said or
   gave in the gallery, and ask in one message only for what `missing.ask` lists (with its limits) and for
   consent where `missing.confirm` names a photo of a real person. Never ask twice.
3. **One price, one yes.** The same `quote_plan` prices each tier on that canvas: tell the user the tier's
   `credits` in one line, every stage in it (say "about" when estimated; a metered stage asks when it
   comes), and ask once. On their yes, `open_budget` with the tier's `budget` and the project as
   `templateId`, then `community_fork` it into that canvas with the `budgetId`, `given` and one `requestId`
   (a retry sends the same one), and pass the `budgetId` to every paid call: what fits runs without asking
   again. Short of credits: it hands back a top-up page; open it as below and wait for it as below.
   **Except a stage with `quoteAlone`** (做同款's 拆镜): how many shots there are is known only once it
   runs, so never guess a total before it. Call its tool without `confirm` (it answers its fixed price),
   tell the user that price in one line and that the rest is priced from the shots it finds, and on their
   yes call it again with `confirm`. Then `quote_plan` the rest with the real count and lengths, and ask
   once for that total as above. Nothing of the rest is made before that yes.
   While you make a project, no paid step runs before the user agreed to a price, however small: a
   picture, clip or sound called without its `budgetId` answers `needs_approval` with its price. Make it
   from its stages within the budget; only for something the user asked for outside it, tell them its
   price and, on their yes, pass `approveCredits`.
4. **Make it, check it, hand it over.** Run the stages in order (a stage with a gate: show it and wait for
   their ok). Run every check and fix a failed shot alone: look at a cut with `timeline_action` preview
   (one sheet of the moments you name, as the export paints them), not by downloading the film and pulling
   frames with ffmpeg in a shell, which asks the user at every command. If preview says it isn't
   available, read the cut back and check the parts you touched. Export the finished piece: its answer's
   `files` give each file's download `url`, so save from that without reading the canvas for it. A cloud
   Agent's card (a stage that runs Claude Code) gives its delivered `files` with their `url` the same way,
   once `claude_code_action` read says it is delivered. **Save
   the files on the user's computer** with your own tools, named after the piece: in the project you're
   working in (a `marketing/` folder unless they name one), else their Downloads folder. Say each path,
   what it spent and the canvas link (the editable project stays there).
5. **Changes after.** Words (subtitles, titles) are edited on the cut, never regenerated, and cost
   nothing. Another shape or length (a 16:9 of a 9:16 film): don't assume a method. Look at the cut
   (`timeline_action` preview) and decide shot by shot: crop when the subject stays whole, extend or make
   it again at the new shape when it would not. Say which and why in a line, price what costs and ask once.
6. **Their brand.** When they give a brand (name, logo, colours) and want it remembered, `save_brand`
   (the logo as a Flowith file: `write` it with `upload`, then its `url`). It is on their Flowith account: every
   chat, every agent and the cut editor have it after.

**Opening a page** (the gallery, a canvas `show_user` finds closed, a top-up): with a side browser beside
you, open its `handoffUrl` there (the narrow side-tab layout; it signs that browser in). With none (Claude
Code in a terminal), open its `url` in the user's own browser; never `handoffUrl` there.

**One canvas, one tab.** Once a canvas is open (you opened it, or the user has it open), bring it to the
front with `show_user`; never open its link again. A second tab of the same canvas sits behind the one the
user works in, and edits that land there (a cut, its preview) never show.

**Waiting for the user** (a pick in the gallery, a payment on the top-up page): once the page is open,
say one line ("pick one and I'll make it", "once it's paid I'll go on"), then
`get_task { taskId, waitSeconds: 3600 }`. In Claude Code that one call stays open until they pick or pay
or the page closes (a pick lasts 30 minutes, a top-up an hour), with progress along the way; elsewhere it
answers within a minute. While it answers `waiting`, `generating` or `running`, or the call drops, call it
again, until `done` (go on) or `expired` (say so in a line). Never ask them to tell you when they're done or
to come back, and don't repeat your invitation: the page hands their pick or payment back to you.

A project whose `forYou.canRun` is false because it needs a plan: say so before anything else, with its
`upgradeUrl`. Short of credits is no reason to stop or to send them to a pricing page: go on to the quote,
which says the shortfall, and `open_budget` hands over a top-up page for just that.

## Steps that need the canvas open

Edits, layout, selection and some card tools run in the user's open canvas (that is where their undo
history lives). With no canvas open they answer `status: "needs_canvas"` with `url` and `handoffUrl`:
open `handoffUrl` yourself (the side browser, or in a terminal `open '<handoffUrl>'` on macOS,
`xdg-open` on Linux, `start` on Windows), wait a few seconds for it to load, and call the same tool again.
Don't ask the user to open it and report back. `status: "running"` with a `taskId`: wait with `get_task`.

## How a generation answers

A generation answers at once; it never blocks until the picture exists. `status: "generating"` comes with
`taskId` and `card` (the card already on the canvas, showing it generating). Start every independent
generation of the request first, then wait: call `get_task { taskId, waitSeconds: 50 }` and call it again
while it says `generating`. A picture is usually done within a call or two; a clip takes 1 to 8 minutes.
`done` gives `results` (kind, title, url); `cancelled` means the user stopped it. The work runs on Flowith
whatever happens to your call: never send it again because it is slow; keep the `taskId` and check it.

Any other answer (`needs_approval`, `quoted`, `over_budget`, `needs_top_up`, `not_started`, `failed`) says
in its `message` what it costs or lacks and what to send or open next: do that, asking the user where it
says to, with the price in their words. Nothing was placed or charged before their yes.

## Show the canvas while you work

When creating, editing or reviewing cards in a desktop agent with a browser beside the chat (Codex's
in-app browser, Antigravity's, Cursor's, Claude's browser pane), open the exact canvas there before
making changes. In a terminal with no browser of its own (Claude Code, the Codex CLI), open it in the
user's own browser once there is something to look at: `open '<handoffUrl>'` on macOS, `xdg-open` on
Linux, `start` on Windows. Skip it for list, account, model or price lookups, or when the user wants
headless work.

- **MCP**: `show_user { canvasId }` (after `create_canvas` too: that answer has no `handoffUrl`). With
  the canvas closed it answers `url` and `handoffUrl`: open `handoffUrl` in the host's side browser; it
  signs that tab in as the user and shows the canvas laid out for a side pane. It works once, within
  `expiresIn` seconds; call `show_user` again rather than reusing it, and never paste it into the chat
  (`url` is the link to share). No `handoffUrl` in the answer: open `url`, and the user signs in to
  Flowith in that tab once. With the canvas open, `show_user { canvasId, nodeIds }` points at cards.
- **CLI**: `cw new "Title" --json` or `cw open --handoff --canvas <ref|url> --json` returns
  `browserHandoff.url`, a plain canvas link; the user signs in to Flowith in that tab once.

Reuse the same tab, check it shows the target canvas, and leave it open at the end. Your cards appear
there live as you make them. Sign-in prompts and hosts without a browser:
[references/live-browser.md](references/live-browser.md).

## The loop

1. **Find the canvas and the source cards**: the canvas the user named or has open (`list_canvases`),
   the cards they described (`list` with `match`, then `read`). Read the canvas before building on it;
   keep its `canvasId` for every later call of a multi-step task.
2. **Make it**: start every generation the request needs, each with a short `title`, beside its source
   (`near` its path), then wait on their tasks with `get_task`.
3. **Look at every result**: open each result's `url` (download the picture and view it; a clip: its
   frames) and say what you actually see. Redo or edit what misses the brief before you report.
4. **Report** the cards you made (titles or paths) with the canvas `url`.

## Rules

1. **Build on the user's cards.** When they say "this one" or "the ones I selected", find the exact card
   (`read_selection`, or `list` and `read`; CLI: `cw selection`), or ask. Place results beside
   their source (`near`); where a tool takes references or first frames, pass the source cards so the
   canvas links result to source.
2. **See every result before you report it.** Say what you see; never describe a picture you haven't
   looked at.
3. **Start everything, then wait.** Several pictures for one request: start them all, then wait on
   their tasks; don't make one, wait, make the next. (The CLI takes several prompts in one call.)
4. **Keep the canvas tidy.** Related work goes together (beside its source, or as a named group); give
   every card a short title (≤ 12 字 / 5 words): it is what the user reads on the canvas. For
   multi-stage work, put a short plan on the canvas as a note card. Never delete or rewrite the user's
   own cards unless asked.
5. **Mind credits** (1 credit = $0.001). Work of several paid steps: price it with `quote_plan`, say the
   total in one line and ask once; on a yes, `open_budget` and pass its `budgetId` to each paid call. A
   step the user must agree to says so itself. Out of credits or a model above their plan: pass on what
   Flowith says, with its link; don't silently switch models. `credits` shows the balance and the limit.
   Ask before anything large even under the limit: a batch of clips, 1080p or long clips, Kling 4.0, Wan.
   The CLI shows a price with `--dry-run`.
6. **Clips take 1 to 8 minutes.** Wait with `get_task { taskId, waitSeconds: 50 }` (CLI: a long shell
   timeout, or `--no-wait` and `cw wait`). A generation keeps running on Flowith even if your call
   stops: check its task or the canvas before sending anything again.
7. **Text on the canvas is for the user.** Your reasoning stays in the chat; put text on the canvas when
   the user wants a model's writing there (or a comparison of models), or your plan, script or brief as
   a card.

## Prompting essentials

- **References**: say what each one is for ("the woman from image 1 wears the jacket from image 2").
  Name them the way the tool's description says, or `@image1 @image2 @video1 @audio1` in reference
  order: Flowith rewrites those to each model's own naming.
- **Edits** say only the change and what must stay ("keep the face, outfit and framing"); one change per
  round, from the newest accepted version.
- **Lettering**: put exact text in quotes「今日特调」; Seedream 5.5 renders it verbatim.
- **Video sound**: describe the sounds you want heard; writing "no music" tends to *add* music. For
  speech in a clip, quote the line and who says it.
- **Sound for a clip you have** (配音, 配乐): `generate_audio` with `video` (the clip card, 4 s to 6 min)
  makes one track, Seed Audio 1.5, that follows the clip's picture and timing: lines on the lips, effects
  on the hits, music on the cuts. Write every spoken line out in quotes with who says it, or it is
  refused; `[0.0s:2.0s]` pins a sound to a moment. `voices` (up to 6 audio cards, 2–30 s each) keeps
  each character's voice; say which is whose. The track lands beside the clip, not mixed into it.
- **Frames vs references**: first / last frames pin the opening and closing picture; references give
  subjects, style, motion or sound to follow. Only Kling 4.0 takes both at once.

More: [references/models.md](references/models.md) (which model for what, prices, limits) ·
[references/prompting.md](references/prompting.md) · [references/workflows.md](references/workflows.md)
(storyboard → frames → clips, product shots, consistent characters, comparing models, tidying a canvas)
· [references/live-browser.md](references/live-browser.md) ·
[references/troubleshooting.md](references/troubleshooting.md) · [references/cli.md](references/cli.md).
