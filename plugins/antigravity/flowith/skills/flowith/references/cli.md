# The canvas-cowork CLI

Flowith's tools from a shell: the door every agent uses the first time (INSTALL.md), and whenever its app
can't sign Flowith's own tools in. `cw call` runs the hosted tools themselves, with their answers; the
CLI's own commands add what happens on this computer (a folder synced with the canvas, files saved here).
Zero dependencies.

## Running it

| Installed as | Command |
|---|---|
| The skill (its folder has `dist/`), Node 18+ or Bun 1.1+ | `node dist/canvas-cowork.mjs <command>` (or `bun dist/canvas-cowork.mjs`) |
| A plugin (no `dist/`), Node 18+ | `npx -y https://edge.flowith.io/cw/canvas-cowork-<version>.tgz <command>`, as its SKILL.md gives it (Bun: `bunx -p <that address> canvas-cowork <command>`) |

Below, `cw` stands for the one SKILL.md gives you. `cw help` lists every command and `cw <command> --help`
its flags.

## First time

`cw login --agent <your app>` opens Flowith's sign-in page in the browser, the same page an app's own
Flowith connection uses, and waits (up to 10 minutes) for the answer on 127.0.0.1. It connects by itself
when the user just copied the install line on flowith.io or allowed this agent on this computer lately;
otherwise they sign in if asked and click **Allow** once. Run it in the background (or with a timeout of
11 minutes or more) and tell the user in one line meanwhile. `--agent` names you on that page and in
Flowith's list of connected agents (`claude-code`, `codex`, `cursor`, `antigravity`, `workbuddy`, `dsh`,
or your app's own name); without it the CLI guesses from its environment.

When the browser isn't on this computer (an SSH session, no display), or with `--code`, it prints a link
and a code instead: the user opens the link on any device, types the code and clicks **Allow**; pass both
on in one line. A sandbox that can't listen on 127.0.0.1 switches to the code by itself.

The session renews itself afterwards (`cw whoami`); a later conversation needs no sign-in until a command
says so. `login --site <host>` signs in to Flowith Next (`next-gen.flowith.io`), beta or a preview; an
existing session keeps its original site. `--no-open` prints the link instead of opening it (for a host's
own browser: open that link there). See [Live browser](live-browser.md) for live work in Codex.

Sessions live in `~/.flowith/canvas-session.json` (mode 600; never print or share it). `FLOWITH_HOME=/path`
keeps a separate session per account or environment.

## Flowith's tools

```bash
cw tools                       # what the server says first, and every tool by name and title
cw tools generate_image edit   # those tools whole: what each does, its input
cw call list_canvases '{"limit": 5}'
cw call generate_image - < args.json          # the arguments on stdin (or --input-file args.json)
```

`call` runs one of Flowith's hosted tools, the ones an app's own Flowith connection has, with the same
schemas, answers and prices, and prints `{tool, answer}`; a tool's error adds `isError: true` and exits 1.
Pictures a tool shows (a look at a canvas, a result's previews) are saved under
`~/.flowith/tool-pictures/` and listed in `pictures`: open them to see. The tools' own descriptions win
over anything here.

The commands below are the same tools with shorter words: each is one or more of their calls (the
command and the tool are named side by side in the table), so its prices, refusals and results are the
tool's. What only happens on this computer stays the CLI's own: signing in, `use`, `open`, `shots`,
`save`, `sync` and `spent`.

## The loop

```bash
cw canvases [words]            # find a canvas;  cw use <ref|title|URL>  ·  cw new "Title"
cw look                        # the canvas map; cw look "words" --kind image: the cards that match, one line each
cw selection                   # what the user selected in the open canvas
cw image "prompt" --title "短标题"            # → its card and url; waits for the result
cw shots <card…>               # downloads previews; then Read the files to SEE them
cw edit <card> "what to change"  # a new picture made from that one, beside it (延伸 / 改图)
cw video "prompt" --first <picture> --title "…"  # picture → clip, beside the picture
```

Cards are named by their **path** in the canvas folder (`Board/Hero.png`, as `look` and `read` show
them), their **ref** (the first 8 characters of the card's id, as a making command's `card` gives it),
a longer id prefix, or their title. Commands print JSON (`--json` for one line); `look` and `read` print
the tool's own text unless `--json`. Errors exit 1 with `{"error": CODE, "message": …}`
([troubleshooting](troubleshooting.md)).

A making command prints `{canvas, url, tool, cards: […]}`, each entry the tool's answer for one result
(`status`, `taskId`, `card`, `results` with each `url`, `credits`, `message`). It exits 1 when anything
made nothing: `needs_budget` (a price to agree to), `needs_top_up`, `needs_canvas`, `failed`, or a
refusal (`status: "refused"` with the tool's message).

`note`, `copy` and `add` print each new card's `path` and `card`. The folder names it: its own name, or the
next free one there (`Brief (2).md`) when a card has that name, even one made at the same moment. Use the
`path` it prints.

## CLI specifics of the rules

- **Pin the canvas**: for a multi-step task, pass `--canvas <url>` on each command, so another agent
  changing the active canvas can't redirect your work. `--near <card>` places a picture or clip beside a
  card without using it.
- **See results**: `cw shots <cards>` then Read each file (a clip gives its first frame; `--full`
  downloads the clip).
- **One call**: `cw image "a" "b" "c"`, `--n 4` for variations, `cw text … --model a,b,c`: each starts at
  once and they are waited for together; `--group "name"` puts the results in one group once made.
- **Tidy**: `--group "name"`, `--into <group>`; `--title` on every card; `cw note` for a plan;
  `cw focus <cards…>` to show a review point (it changes the browser's selection: leave it alone while
  the user is editing).
- **Credits**: work within the user's ask-above limit runs at once; above it the command exits 1 with
  `needs_budget`, the price and what comes next (its `message`); `--budget <budgetId>` runs a command on a
  budget `cw call open_budget` opened. `--dry-run` shows the calls a
  command would make and their price (`quote_plan`) without making anything (commands that only change
  the canvas have no dry run and say so). `cw credits` is the balance and open budgets; `cw spent`
  totals what a canvas was charged.
- **Long jobs**: run video commands with a long shell timeout (≥ 600 s) or in the background, or pass
  `--no-wait` and later `cw wait <taskId…>` (or `cw wait <card…>` for cards still generating).
- **Text**: `cw text` for a model's writing on the canvas, `cw note` for your plan, script or brief.

## Commands

| Need | Command | Hosted tool |
|---|---|---|
| Pictures | `image "p" ["p2"…] [--model a,b] [--ratio 16:9] [--size 2K] [--quality high] [--n 4] [--ref card\|file\|url]…` | `generate_image`; with `--ref`, `edit_image` |
| What some models take besides words ([prompting](prompting.md#pictures-more-than-words); `list_models` says which) | on `image` and `edit`: `--transparent` (or `--background auto\|transparent\|opaque`) · `--format png\|jpeg\|webp\|svg` · `--web-search` · `--video <clip\|file>` · `--pdf <file>` (a local PDF is put in the canvas folder first); on `edit`: `--mask <png>` (the picture's size; white may change, black stays) | `background`, `outputFormat`, `webSearch`, `videoContext`, `pdfContext`, `mask` (a server from before `background`: `--transparent` is `make_transparent_image`) |
| Change a picture | `edit <card> "change" ["change2"…] [--model] [--ratio] [--size] [--title] [--ref more…] [--mask mask.png]` (one new card per change) | `edit_image` |
| Another take | `vary <card> [--n 3] [--model] [--ratio]`: the card's prompt, model and sources again, beside it (pictures, clips, text) | `generate_image` / `edit_image` / `generate_video` / `generate_text` |
| Failed card | `retry [cards]` (none: every failed card): a clip is retried in place by the canvas; a picture or text card is made again beside it from its prompt, model and sources (the failed card stays: `delete` it) | `video_action` retry; `generate_image` / `edit_image` / `generate_text` |
| Clips | `video "p" [--model] [--first card] [--last card] [--ref …]… [--duration 5] [--resolution 720p] [--ratio] [--no-audio] [--draft]` | `generate_video` |
| Continue / edit a clip | `video "what happens next" --extend <clip>` · `video "change" --edit-video <clip>` (Seedance 2.5 unless `--model`; the clip is `@video1`) | `generate_video` with the clip as a reference |
| Text from models | `text "p" [--model a,b,c] [--ref card…] [--system "…"]` | `generate_text` |
| Voice / music | `speech "words" [--for clip] [--voice <sound card>]` · `music "style, mood" [--lyrics "…"] [--duration 30] [--for clip] [--model seed-audio]` (Suno for instrumentals. Seed Audio for explicit selection, clip or audio references, vocal mixes and speech.) | `generate_audio` (`voiceover`, `music`, mixed) |
| Card tools | `upscale <card> [--to 4k] [--model <upscaler>]` (picture: 2k/4k or a scale such as 2x, or with `--model` that model's sizes, such as 8k; clip: 2k/4k) · `cutout <card>` · `expand <card> --ratio 16:9` | `upscale_image` (`model`, `tier`, `scale`); `card_tool` (`upscale-video`, `remove-background`, `expand`) |
| Your files | `add <file\|url…> [--into group]` (pictures, clips, sounds become cards) · `note "text" [--title]` · `write <text card> "new text"` | `write` (upload or url; content) |
| Organise | `rename <card\|group> "title"` · `group <cards…> --name "…"` · `ungroup <group>` · `link <from> <to>` / `unlink` · `copy <card>` · `delete <cards…>` | `move`; `write` (references; from); `delete` |
| Lay out | `move <card> --to x,y \| --right-of c \| --below c` · `arrange <cards…> --as row\|column\|grid` · `arrange <group>` | `layout_canvas` (a script); `write` (a group's layout) |
| Read | `look [words] [--kind image] [--status running\|failed] [--by codex]` · `read <card…>` · `wait [taskId\|card…]` | `list`, `read`, `get_task` |
| Models | `models [kind] [--canvas c]`: each model's price and whether your credits pay for it (on a team's canvas, the team's) · `models <id>`: one model's full limits | `list_models`; the catalogue |
| On this computer | `shots [cards] [--full]` · `save <cards…> --out dir [--layers]` (a layered picture's layers too, [below](#layers)) · `sync <dir> [--watch]` ([folder](folder.md)) · `spent [--since 30m]` · `use` · `open` | — |
| Account | `credits` · `canvases [words]` · `new "title"` · `rename canvas "title"` · `whoami` · `logout` · `<command> --help` | `credits`, `list_canvases`, `create_canvas`, `rename_canvas` |

`note`, `write`, `rename`, `group`, `ungroup`, `link`, `copy` and `delete` are the canvas folder's own tools, as
`sync` is: each is a version under your name, a text card is written only after you `read` it, and a card someone
changed since you read it is refused (read it again, redo the change).

**Run by the open canvas**: the canvas's own tools, exactly as Flo uses them. With no canvas open they answer
`needs_canvas` with the canvas's `url` and a `handoffUrl` that signs a side browser in: open one, then run the
command again. See [canvas controls](live-browser.md#sign-in-and-canvas-controls).

| Need | Command | Hosted tool |
|---|---|---|
| Exchange context | `selection` reads the current selection · `focus <cards…>` selects and centres cards in the browser | `read_selection`, `show_user` |
| Lay out | `move`, `arrange` (above) · `tidy` (the canvas's Organize: removes overlaps) · `tidy <cards…> --as row\|column\|grid\|left\|top\|hdistribute\|vdistribute` | `layout_canvas` |
| Picture tools | `layers <card> [--count 3-6]` (拆图层: one new card that keeps its layers) · `split <card> --rows 2 --cols 2` (grid → cells) · `angles <card> [--angles low,closeUp,wide,side,back,high,overShoulder]` · `relight <card> --preset window\|golden\|blueHour\|neon\|rim\|noir\|studio\|candle` | `card_tool` |
| Clip tools | `lipsync <clip> --with <sound>` · `motion <clip> --with <character picture>` · `soundtrack <clip> "the music"` or `--voice "the words"` (mixed into the clip) | `card_tool` |
| Film tools | `breakdown <clip>` (拉片: shots, frames, prompts) · `character <picture> --name "Mia" [--subject human\|animal\|anthro\|creature] [--style …]` (角色卡) · `cut <cards…> [--into <cut>]` (加入剪辑) · `stage "scene, cast, cameras" [--cast cards]` (导演台 previs) · `shoot <stage> [--shots all]` | `break_down_video`, `make_character`, `add_to_cut`, `build_director_stage`, `shoot_director_shot` |
| Anything else Flo can do on the canvas | `do <operation\|tool> --input '{…}'` (or `call <tool> '{…}'`) | the tool of that name |

Most commands wait for their result (`get_task`, 50 s a call, until it is done or `--timeout`). Placement:
new pictures and clips sit beside `--near <card>`, else beside what they are made from.

## Layers

`layers <card>` splits a picture into 3–6 transparent layers (4 unless `--count`): one new card, its picture the
layers flattened, that keeps them (the user can move, hide and reorder them on the canvas). `save <it> --layers --out
dir` downloads its picture and, in `<picture>-layers/`, each layer (`01-…png`, bottom first) with `layers.json`: the
picture's `width` × `height` and each layer's `file`, centre `x`, `y`, `scale` (picture pixels per layer pixel),
`opacity`, `visible`. A split's layers each cover the whole picture, so drawing them in order makes it again. Move,
replace or restyle a layer in code (or make a new one with `image … --transparent`), composite them, then
`add <result.png>` puts it on the canvas.

## References in prompts

`@image1 @image2 @video1 @audio1`, numbered per kind in `--ref` order (with `--first`, the start frame
isn't one of them). Flowith gives each model its own naming (Seedance 图片1/视频1/音频1, Kling `@image_1`,
MiniMax H3 `<Picture 1>`, image models 图1 / image 1) and refuses a name that isn't sent. See
[prompting](prompting.md).
