# Changelog

What changed in each version of the plugins, the skill and the CLI. Versions follow
[Semantic Versioning](https://semver.org); hosts update a plugin when its version changes.

## 2.6.4 — 2026-12-31

Flowith's MCP contract changed (creater-agent 30c323ee, sha256 79346279cad0…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.6.3 — 2026-12-28

Flowith's MCP contract changed (creater-agent 9041e324, sha256 64ca3bc07a51…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.6.2 — 2026-12-25

Flowith's MCP contract changed (creater-agent dd8cfa10, sha256 17dfc4d49f54…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.6.1 — 2026-12-22

Flowith's MCP contract changed (creater-agent baec14c5, sha256 5e267f943ccc…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.6.0 — 2026-12-22

`sync` follows the canvas folder, which keeps each file as it is now and no older versions. An older CLI can't sync any
more: it is told to run this one. A directory it kept in step carries on.

- **Changed:** a file changed both here and on the canvas is no longer merged. The canvas's is at its path, and yours is
  set aside whole in `.flowith-conflicts/` (`held`: `path`, `yoursAt`), text as pictures were. Before, a text file took
  `<<<<<<<` markers, or was merged when different lines had changed.
- **Changed:** `sync`'s answer has no `from`, `seq` and `merged` any more; `--dry-run` says `toTake` and `toRemove` as
  paths, and `toHandBack.moved`. `--message` is still taken and no longer shown anywhere.
- **Added:** large files come down as they arrive, not held in memory, and take as long as they keep coming; the 500 MB
  and 5,000 files a directory could hold are now what one round hands back.
- **Fixed:** a file renamed or moved here stays the same card even when the canvas has no hash of it, and isn't sent
  again. A file renamed on the canvas by its case alone, or named by a Mac app with a decomposed accent, no longer
  disappears here.

## 2.5.12 — 2026-12-17

New cards take the name the canvas folder gives them. `note`, `copy` and `add`, and the files `--ref` and `--pdf` upload, used to pick a free name from what they had just read, so of several cards made at the same moment under one name, all but one were refused. Each is now written with `free`: the folder names it as it writes it, its own name or the next free one there (`Brief (2).md`), and answers with the name it took. `note`, `copy` and `add` print that `path` and the new card's `card`, where they printed `ref`. Needs Flowith's Agent at creater-agent 80c9e711 or later (`write` with `free`), which next-gen and flowith.io serve.

## 2.5.11 — 2026-12-17

Flowith's MCP contract changed (creater-agent 9c3af012, sha256 9fd099a644a4…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.5.10 — 2026-12-17

Flowith's MCP contract changed (creater-agent 74ce2ed6, sha256 bc2a2d45d44d…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.5.9 — 2026-12-17

`rename` refuses a title with "/" in it. "/" separates folders, so such a title reads as a path; the card used to stay where it was, under a name with "／" in it. The refusal names the command that puts the card in a group (`group "<card>" --name "<group>"`); for a slash in the title itself, write "／". A canvas's title (`rename canvas`) may still hold one.

## 2.5.8 — 2026-12-16

Flowith's MCP contract changed (creater-agent 22083a77, sha256 f09a22d7180c…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.5.7 — 2026-12-16

Flowith's MCP contract changed (creater-agent 77fc21f6, sha256 2efd4fb98079…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.5.6 — 2026-12-15

Instrumental music defaults to Suno at the canvas price for both takes. Use `cw music --model seed-audio` for Seed Audio. A clip, a voice reference or a vocal mix also uses Seed Audio. Dry runs quote the same choice.

## 2.5.5 — 2026-12-15

Flowith's MCP contract changed (creater-agent a1ea2a55, sha256 f9b31e5ee901…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.5.4 — 2026-12-14

Flowith's MCP contract changed (creater-agent 494f77d5, sha256 ba81e4bc9791…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.5.3 — 2026-12-14

Flowith's MCP contract changed (creater-agent 223e2b04, sha256 beb881e93b71…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.5.2 — 2026-12-13

Flowith's MCP contract changed (creater-agent 33ce29ed, sha256 55abc821f94b…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.5.1 — 2026-12-11

Flowith's MCP contract changed (creater-agent 7a0c7cc4, sha256 4fd273c4b3d3…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.5.0 — 2026-12-11

Signing in with a code (SSH, a machine without a display, `login --code`) no longer goes through Supabase Realtime.
Flowith is about to refuse public Realtime channels (Koho 12-11), and the public topic `cli-login:<code>` was one.

- **Changed:** the connect page leaves the sealed session in a mailbox on Flowith's worker (`/cli-login`, flo-workers),
  and the CLI polls it over HTTPS every 1.5 s, asking less often while the worker is away. The login link carries
  `cli_relay=http` so the page knows. The crypto is the same: the session is sealed to the CLI's one-time P-256 key
  and bound to the code, and the page says the agent is connected only once the CLI proves it opened it. The code
  travels in request bodies, never in an address.
- **Changed:** an answer that can't be opened here (sealed to another key, or for another login) now ends the login
  with `LOGIN_DENIED` right away. The mailbox takes one answer per code, so waiting would never succeed.
  `LOGIN_UNAVAILABLE` now means Flowith's worker couldn't be reached, and is said before any link is shown.
- **Removed:** the CLI's Realtime client and its WebSocket for Node before 22. Nothing else used them.
- Needs a connect page that knows `cli_relay=http` (hypergpt-frontend, on flowith.io first). Older CLIs keep
  working until public Realtime channels are refused; then that page tells them to update to this version.

## 2.4.5 — 2026-12-11

Flowith's MCP contract changed (creater-agent 0bb6e95e, sha256 5c3bf3e8f3aa…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.4.4 — 2026-12-10

Flowith's MCP contract changed (creater-agent c43cedc0, sha256 ee339092944f…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.4.3 — 2026-12-10

Flowith's MCP contract changed (creater-agent 349502e2, sha256 260ff4ddeaa6…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.4.2 — 2026-12-10

Flowith's MCP contract changed (creater-agent eccda44a, sha256 f59ebb3443a1…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.

## 2.4.1 — 2026-12-09

The skill follows Flowith's server by itself (Koho 12-09, 「自动更新机制」): what the server tells an agent is no longer
repeated in it, what it still names comes from the server's published contract, and a contract change pins, checks
and releases without anyone remembering to.

- **Removed:** what the server's own instructions, tool descriptions and answers say: the hand-kept list of what to
  call, how each answer status reads (needs_canvas, needs_budget, generating…), how credits and budgets work, the
  inputs each picture model offers, each model's reference naming, a dubbing price, and the matching rows of the
  troubleshooting tables. The skill keeps what only this computer knows (reaching Flowith, opening pages on each host,
  the CLI) and the craft.
- **Added:** SKILL.md's list of Flowith's tools, with their titles, generated from the pinned contract (where a host
  loads tools on demand, they are found by these names). Claude Code's read-only rules are the tools the contract
  marks read-only (`list_models` joins them).
- **Added:** every name the skill, its references, INSTALL.md and README.md put in backticks must be the contract's (a
  tool, an input of that very tool, an answer's status or field), a CLI command or a listed host word: generation
  fails otherwise (hosts/contract-names.ts). It found `welcome` (get_started no longer answers with one) and
  `useWhen`/`avoidWhen`; both are gone from the words.
- **Added:** the contract sync (`contract.yml`, `scripts/contract-sync.ts`): creater-agent's deployments send an
  `mcp-contract` event; the sync pins what next-gen serves, regenerates and checks, and when flowith.io serves the same
  contract releases the next patch version through a pull request that merges once `check` passes. A contract the
  skill no longer matches leaves that pull request red and opens an issue. The hourly run only catches a missed event.

## 2.4.0 — 2026-12-09

Pictures that take more than words (DK 12-09: Flowith's cloud Claude Code and Codex should know Nano Banana 3 and use
it smoothly). Flowith's image tools gained inputs some models offer, and a layer split's layers can be read; the skill
says when each helps, and the CLI has them as flags and short commands.

- **Added:** `image` and `edit` take `--transparent` (or `--background auto|transparent|opaque`), `--format
  png|jpeg|webp|svg`, `--web-search`, `--video <clip>` and `--pdf <file>` (a clip or a document read as context), and
  `edit` takes `--mask <png>` (the picture's size, white where it may change). Each is sent only when asked: a
  server from before them still makes everything else, and `--transparent` there is `make_transparent_image` as
  before. A clip or mask on this computer is put on the canvas first, as `--ref` is; a PDF is put in the canvas
  folder (the tool reads it from there), as `sync` would. An SVG waits up to 10 minutes.
- **Added:** `upscale <card> --model <upscaler> --to 2k|4k|8k`: an upscale model and its size (`tier`), such as one
  that redraws detail.
- **Added:** `layers <card> [--count 3-6]` (拆图层: `card_tool layers`, one new card that keeps its layers).
- **Added:** `save <card> --layers` downloads a layered picture's layers beside its picture, bottom first, with
  `layers.json` (the picture's size, each layer's file, centre, scale, opacity, visibility), to recompose in code and
  `add` back. `read` gives the same layers through the hosted tools.
- **Changed:** the skill says what these are for, as facts: transparent assets instead of generating on white and
  cutting out, an editable SVG, a web search for current facts, a clip or PDF as context, a mask made in code, layers
  recomposed in code, an upscale that redraws detail. `list_models` says which model offers what (`models` shows it);
  with no model named, Flowith picks one that does.
- **Added:** `models` shows what each image model offers besides words, and an upscale model's sizes.
- **Fixed:** `<command> --help` keeps the lines that carry on from the command's own (image's `--transparent` was
  missing).
- **Changed:** the pinned MCP contract is next-gen's at creater-agent `PIN`.

## 2.3.7 — 2026-12-09

The skill says what is so, and the server's answers say the rest (drag audit C, items 5 and 6).

- **Changed:** the skill drops what the server no longer does (`approveCredits`, `confirm`/`quoteAlone`, a yes in
  chat before an approval page) and its hard-coded "ask first" rules. Paying is the facts the answers carry: a call
  within the user's own ask-above limit runs at once; one above it answers with the price and the Flowith page where
  the user approves it, once (creater-agent#629). One rule for opening pages: open `handoffUrl` yourself, share `url`.
  做同款 points at the server's make Skill instead of repeating it. Loading the skill in Claude Code costs about
  4,100 input tokens instead of 8,500.
- **Removed:** `references/models.md`, a hand-written model table from 2026-11; `list_models` gives each model's
  price, params and whether the user's credits pay for it.
- **Changed:** `tools` with no names lists every tool by name and title (about 7,000 characters on flowith.io's 48
  tools, from 214,000); `tools <name…>` gives those tools whole. INSTALL.md no longer has a new agent list every schema
  first.
- **Changed:** the pinned MCP contract is next-gen's at creater-agent `36c08d8b` (list_models' params, creater-agent#622).

## 2.3.6 — 2026-12-08

- **Changed:** `add` sends the file's sha256 with its upload. The upload is signed with it, so R2 checks the bytes as
  they arrive and keeps the hash, and Flowith takes the file onto the canvas without reading it again to hash it
  (creater-agent#591, flo-workers#1069). Hosts that upload with `write` say `sha256` in `upload` too (SKILL.md).

## 2.3.5 — 2026-12-08

- **Fixed:** `login --code` waits ten minutes for the answer, as the browser login does, instead of 2.5. Someone
  signing in on another device (open the link, sign in, type the code, click Allow) timed out twice at 2.5 minutes
  (qi Qi, 12-08). Flowith's page keeps the link good as long (hypergpt-frontend#2065).

## 2.3.4 — 2026-12-07

One list of models, the server's. Agents guessed model ids (`__catalog__` probes) and learned a model was beyond the
user's credits only after it said "generating" (agent health 12-07). Flowith's hosted tools now have `list_models`:
each model's id, tier, price and whether the user's credits pay for it now, the verdict a call of it gets. The CLI's
calls are checked against the tools' published contract, so a command and the tool it calls can't drift apart.

- **Changed:** `models [kind]` is `list_models` once you're signed in: each model's price, tier and `payable` (with
  `reason` when not); `--canvas` asks for a team's canvas, which its team pays for. `--json` prints the tool's answer
  (`{models, payer?, note}`). Signed out, or on a server from before `list_models`, it lists the catalogue as before,
  in the same shape with `payable: null`. `models <id>` is still one model's full limits from the catalogue.
- **Added:** creater-agent publishes its MCP contract (each tool's input schema for both audiences, `list_models`'
  answer, the commit) at `/creator/mcp-contract.json`; `scripts/__tests__/fixtures/mcp-contract.json` pins it, the
  tests refuse any call a command makes that its tool's pinned schema doesn't take, `bun run check` and CI check the
  pin is whole, and the `contract` workflow compares it with next-gen every six hours
  (`node scripts/mcp-contract.ts --pin next-gen` to pin again).

## 2.3.3 — 2026-12-03

One way to do each thing. The CLI made and changed cards with code of its own (the canvas's routes, its own placement,
prices, reference names and retry claims) beside Flowith's hosted tools, which Flo and every app's own Flowith
connection use: two answers to one ask, and a fix landing in only one of them. Now every command that makes or changes
something is a call of those tools, so its prices, refusals, placement and cards are theirs; what the tools lacked was
added to them (Koho, 12-03).

- **Changed:** `image`, `edit`, `vary`, `retry`, `video`, `text`, `speech`, `music`, `upscale`, `cutout`, `expand`,
  `wait`, `look`, `read`, `canvases`, `new`, `credits`, `add`, `note`, `write`, `rename`, `group`, `ungroup`, `link`,
  `unlink`, `copy`, `delete`, `move`, `arrange`, `tidy`, `selection`, `focus` and the canvas tools (`split`, `angles`,
  `relight`, `lipsync`, `motion`, `soundtrack`, `breakdown`, `character`, `cut`, `stage`, `shoot`, `do`) each run
  their hosted tool; references/cli.md names it beside each command. A making command prints
  `{canvas, url, tool, cards}`, each card the tool's own answer, and exits 1 when one made nothing.
- **Changed:** a card is named by its path in the canvas folder, its ref or its title. `look` and `read` print the
  tools' own text (paths, not refs) unless `--json`.
- **Changed:** work above the user's ask-above limit stops with `needs_budget` and its price; once they agree,
  `call open_budget` and run it again with the new `--budget <id>`. `--dry-run` shows the calls a command would make
  and their price (`quote_plan`).
- **Changed:** `speech` and `music` are Seed Audio 1.5 (`generate_audio`): `--voice` is a sound card to speak in, and
  `--model`, `--language` and ElevenLabs voice ids are gone.
- **Changed:** `retry` of a picture or text card makes it again beside the failed one; a clip is retried in place by
  the open canvas. `upscale --to` takes 2k, 4k or a scale such as `2x` for a picture.
- **Changed:** steps the open canvas runs (selection, focus, layout, card tools) go through the hosted tools from every
  sign-in, a code login's too, and answer `needs_canvas` with a link to open when no canvas is.
- **Added:** `--budget <id>` on every paid command. Flowith's tools gain `generate_video`'s `draft` and
  `rename_canvas` (creater-agent #474, #478); until a site's tools list them, `video --draft` and `rename canvas` keep
  their old way, as does extending or editing a clip with Gemini Omni, which no tool runs yet.
- **Changed:** `soundtrack <clip> "the music"` or `--voice "the words"`: the tool needs the words, and music runs as
  its plan, then the plan's run. `wait` takes the task ids canvas steps answer (`mcp_canvas_…`).
- **Removed:** `read --full`, `upscale --quality`, and the CLI's own retry claims and browser relay with their errors
  (`NOT_SENT`, `CANVAS_NOT_OPEN`, `REALTIME_UNAVAILABLE`).

## 2.3.2 — 2026-12-03

- **Fixed:** the CLI's address names its version: `npx -y https://edge.flowith.io/cw/canvas-cowork-2.3.2.tgz`.
  2.3.1 gave the latest release's address, and npx keeps what it installed from an address for good, so whoever ran it
  once would have stayed on that version. A version's own address is new each release, and npx installs it fresh;
  INSTALL.md, README, the plugins' skills, `help` and the canary all name the current one.

## 2.3.1 — 2026-12-03

The CLI from Flowith's own address. Agents ran it with `npx -y github:flowith-ai/canvas-cowork`, which clones the
repository with git: slow, and it fails where GitHub is out of reach or git isn't installed (Koho, 12-03).

- **Changed:** INSTALL.md, README, the plugins' skills and `help` run the CLI as
  `npx -y https://edge.flowith.io/cw/canvas-cowork.tgz` (Node 18+), the latest release's package, served from
  Flowith's domain and cached at the edge; npx takes the new one when a release replaces it. With Bun and no Node:
  `bunx -p https://edge.flowith.io/cw/canvas-cowork.tgz canvas-cowork`. `npx -y github:flowith-ai/canvas-cowork` still
  works.
- **Changed:** the daily canary runs the CLI from the same address.

## 2.3.0 — 2026-12-03

The CLI on the Node people have. It ran only on Node 22.18 or later (it ran its TypeScript as it is), so an agent on a
computer with Node 18 or 20 was refused and fell back to its app's own sign-in, which some apps can't start. And it
talks to Flowith's own addresses where it can (Koho, 12-03).

- **Changed:** the CLI is one built file, `dist/canvas-cowork.mjs`, with no dependencies, for Node 18 and later and
  Bun. `npx -y github:flowith-ai/canvas-cowork` runs it, and so does the skill (`node dist/canvas-cowork.mjs`). Node 18
  and 20 have no WebSocket of their own, so a login with a code and the open canvas's operations use the CLI's own.
  `sync --watch` on Linux needs Node 20 and says so; older than Node 18, the CLI says it needs 18.
- **Changed:** a browser sign-in renews at Flowith's OAuth server (`edge.flowith.io/oauth/token`, as the client it was
  issued to), no longer at Supabase. A login with a code renews at Supabase as before.
- **Added:** each version that reaches main is released on GitHub as `v<version>` with the CLI packed as
  `canvas-cowork.tgz` (`@flowith/canvas-cowork`: the built file, README, LICENSE and this changelog), so
  `npx -y https://github.com/flowith-ai/canvas-cowork/releases/latest/download/canvas-cowork.tgz <command>` runs the
  newest. INSTALL.md still runs it from GitHub's main.
- **Added:** `node scripts/build.ts` builds the file from `scripts/`. `bun run check` fails when it isn't what the
  sources build, and CI runs the CLI tests against it on Node 18, 20 and 22.18.

## 2.2.1 — 2026-12-03

- **Fixed:** `help` lists `tools` and `call`, and `login`'s `--agent` and `--code`: 2.2.0 shipped them without a line
  there, where an agent looks first. A test now fails when a command is missing from `help`.

## 2.2.0 — 2026-12-03

One way in for every agent. An app that runs Claude Code without a terminal (T3 Code, 12-03) installed the plugin and
stopped at "Needs authentication": it gives the agent no tool to sign in, and `claude mcp login` needs a terminal. The
other apps load Flowith's tools only after a reload or in a new chat. Now every agent's first use goes through the CLI,
which signs in on the same Flowith page as an app's own connection and runs the same tools (Koho, 12-03).

- **Changed:** `login` opens Flowith's sign-in page (OAuth with PKCE on edge.flowith.io, answered on 127.0.0.1): one
  click on **Allow**, none when the user just copied the install line or allowed this agent on this computer lately.
  Only when the browser isn't on this computer (SSH, no display), with `--code`, or where 127.0.0.1 can't be used, it
  prints a link and a code to type, as before. `--agent` names the agent on the page.
- **Added:** `tools` and `call <tool> '<json>'`: Flowith's hosted tools (agent.flowith.io/mcp) from the shell, with
  their own answers; pictures they show are saved as files. With a browser sign-in, the canvas commands that need the
  open canvas (selection, focus, split…) go through the same tools.
- **Changed:** INSTALL.md: connect with the CLI and do the task in this conversation, whatever the app, and in the same
  shell call add the app's own Flowith for next time. No `/reload-plugins`, new thread or pasted code on the way.
- **Changed:** the skill: when the app's own Flowith tools aren't there or need a sign-in it can't start, the agent goes
  on with `cw call` (still signed in) instead of stopping.

## 2.1.4 — 2026-12-03

The skill's words only. DK found agents in canvas cowork still making sound with Seed Audio 1.0, unaware of Seed Audio
1.5 (released 2026-12-02), which dubs a whole clip, up to 6 minutes, from its picture. Flowith's `generate_audio` now
runs Seed Audio 1.5 on flowith.io and takes the clip (`video`) and the characters' voices (`voices`); Seed Audio 1.0 is
retired everywhere (Koho, 2026-12-03).

- **Added:** the skill teaches sound for a clip the user has (配音, 配乐): `generate_audio` with `video` gives one track
  that follows the clip's picture and timing, with `voices` (up to 6 audio cards, 2–30 s each) for the characters'
  voices. Every spoken line goes in quotes or the call is refused; `[0.0s:2.0s]` pins a sound to a moment; the track
  lands beside the clip, not mixed into it.
- **Changed:** `references/models.md`'s Sound section leads with `generate_audio` (Seed Audio 1.5, about 23 credits a
  second with a clip, 3.8 without), then the CLI's voice and music models, which don't have Seed Audio yet.
- **Added:** `references/prompting.md` has a Sound section (quoted lines with speakers, time ranges, a short script for
  longer pieces, one track per call), and `references/workflows.md` a recipe, "Dub or score a clip".

## 2.1.3 — 2026-12-02

Cursor's and WorkBuddy's install steps. Both install only Flowith's MCP server (a link, a config entry), so their agents
never had the skill: how to look at a result, prompt, pick a model (the three-agent review, 2026-12-01).

- **Added:** right after the server, the agent puts the craft skill where the host reads skills, in one shell call that
  unpacks only the skill's folder from GitHub's archive of this repo: `~/.cursor/skills/flowith` for Cursor,
  `~/.workbuddy/skills/flowith` for WorkBuddy (5.9 watches that folder). No script runs and no Node is needed (the
  skills CLI needs Node 22.20 and has no WorkBuddy id); the same call again updates it, and an agent that can't write
  there skips it without a word.
- **Added:** `plugins/cursor/<channel>/skills/flowith` and a WorkBuddy package, `plugins/workbuddy/<channel>/` (its
  `mcp.json` entry and the skill), generated like the others; `hosts/install.json` gives each host's `skill` call.

## 2.1.2 — 2026-12-02

Claude Code's plugin and its install steps. Outside auto mode, Claude Code asks before each Flowith tool the first time,
and its "don't ask again" holds only in one folder: a template run asked 27 times (11-28), and the first install on
flowith.io with a real Claude Code asked again in each new folder (the three-agent review, item 19, 2026-12-02).
Claude Code has no command that adds a permission rule, and a plugin can't carry one (a skill's `allowed-tools` lasts
one turn).

- **Added:** once, with the connection check's starters (or the first result), the agent offers to stop Claude Code
  asking for the tools that only look: canvases and files, prices, waiting for work. On a yes it adds their rules to
  `permissions.allow` in the user's Claude Code settings with one Read and one Edit the user approves, and they hold
  from the next call (Claude Code 2.1.334: `list_canvases`, `list` and `read` then ran without asking). What spends,
  changes or deletes keeps asking, and the whole server is never allowed. The list is `readOnlyTools` in
  `hosts/manifest.json`: the tools Flowith's server marks read-only. In auto mode (the default Claude Code 2.1.318
  announced on a Team plan) nothing asks, so nothing is offered.

## 2.1.1 — 2026-12-02

The skill's words only. Koho asked for make-the-same from a work page to take one sign-in: in the next-gen test, an
agent with the hosted tools forked a project to render it on the user's computer and, with no way to get its files,
signed the CLI in to sync them, a second sign-in with a code (2026-12-01).

- **Changed:** to work on a folder with its own tools (render it, run its scripts), an agent with the hosted tools
  brings it down with `list`'s `links` (every file with an address that downloads it for a day, creater-agent#425) and
  hands back only what it changed with `write` (content, or `upload` for media). It doesn't sign the CLI in only to sync;
  `cw sync` stays the CLI's way.
- **Changed:** the agent writes to the user in the language they wrote in, the short lines while it works included. In
  the same test, a request written in Chinese got its progress lines and its summary in English, the language of the
  skill, the project's README and the tools' answers.

## 2.1.0 — 2026-12-02

Making something the same way (做同款) now goes through the community's projects; Flowith's own templates are such
projects (the unified base, P6, `docs/specs/projects.md` §7). Tool names changed, so the minor version moves: a plugin
before 2.1.0 is told by `get_started` to update.

- **Changed:** `get_template` and `browse_templates` are gone from Flowith's server. Find a project with
  `list("@community", match)` (`output:video` and the like for one kind of piece), read it with
  `read("@community/<slug>/project.json")`, and get what is missing and each tier's price on the canvas with
  `quote_plan { canvasId, project, given }`.
- **Changed:** `open_templates` is `open_gallery`; picking in it and waiting with `get_task` work as before.
- **Changed:** `community_fork` brings the project into the canvas under the user's budget, with `given` (written to
  its `inputs.json`) and a `requestId` (a retry makes no second copy).
- **Changed:** the skill's templates section is now "Make the same (做同款)", and the get-started skill names
  `open_gallery` and a starter's `project`.

## 2.0.15 — 2026-12-01

The skill's words and the CLI's stderr; nothing in what the tools do changes. Koho asked for each agent to read only
what holds for it, and for the skill to teach craft, not a copy of the server's protocol (the three-agent review,
2026-12-01).

- **Changed:** the skill no longer copies how a paid call is agreed (`needs_approval`, `quoted`, `approveCredits`,
  `confirm`): every such answer says in its `message` what to send, and the server's instructions teach budgets. Work
  of several paid steps is priced once with `quote_plan` and run under `open_budget`'s `budgetId`.
- **Changed:** the folder reference says what `sync` lays in `.flowith/` (read only, never handed back): `formats/cut.md`,
  how to read and edit a `.cut`, and `skills/video-editing/SKILL.md`, the editing craft.
- **Changed:** one way to run the CLI in each package: a plugin, which carries no `scripts/`, runs the published
  package (`npx -y github:flowith-ai/canvas-cowork`); the skill runs its own `scripts/index.ts`.
- **Changed:** cards are named by path on the MCP side (`near` its path, report titles or paths).
- **Added:** a cut card is its `.cut` file: meeting one, read `.flowith/formats/cut.md` first, and
  `.flowith/skills/video-editing/SKILL.md` for the craft.
- **Fixed:** the CLI no longer prints Node's "stripTypeScriptTypes is an experimental feature" warning on every
  command (agents took it for an error); other warnings still show.

## 2.0.14 — 2026-12-01

The `flowith` plugins (flowith.io). The work templates are on flowith.io's server (creater-agent #370, hypergpt-frontend
#1336), so its Claude Code, Codex and Antigravity plugins get what `flowith-next` has had since 2.0.2.

- **Added:** the recipe-template flow in the `flowith` skill: what the user asked goes to `get_started`, a template is
  quoted whole before anything is made, a short balance opens the top-up page and the work goes on once credits land,
  and the film is delivered by its download link.
- **Added:** the skill also loads for a launch, promo or product video for an app or website, a product ad or shop
  pictures, and 做同款 of a video.
- **Changed:** the `flowith` onboarding lists the server's starters and offers the whole gallery (`open_templates`).
- The repo's own `SKILL.md`, which the skills CLI installs, is unchanged: the server's instructions name the template
  tools wherever it has them.

## 2.0.13 — 2026-12-01

The CLI's `sync` and `references/folder.md`; the plugins change nothing else but their version. Koho asked for
`sync <dir> --watch` to be safe beside an agent editing the same directory: what the user sees on the canvas is precise
and real time, and nobody's work is silently lost. Checked on Flowith Next beside a second agent: a file written over
4 s was only ever on the canvas whole, and a stop right after a save put it on the canvas before exiting, 3.3 s later.
Not yet: a file saved in the second or two a round writes the folder's latest is still overwritten by it; that needs
the folder to merge a change against the version it was made from (flo-workers#553), on flowith.io first.

- **Fixed:** `--watch` ended on one failed request: its idle check of the folder sat outside the round's retry, and its
  first look had none. A network blip, a timeout, a busy worker (5xx, 429) or a file gone mid-look is tried again after
  2 s, then 4, 8, 16, up to 30 s, and the wait is back to normal after a success; signing out, a refusal or the
  folder's limits still end it. A one-off `sync` still fails at once.
- **Fixed:** a file deleted while a round listed the directory (an editor's temp file) failed the round. It is simply
  not there this time.
- **Fixed:** stopping `--watch` (Ctrl-C, or SIGTERM when the agent's session ends) dropped what was saved since the
  last round. The running round now finishes, one last round hands back what changed here, and it prints
  `{"stopped": true, …}` (with `--json` too) and exits 0. A second signal stops at once.
- **Fixed:** editors' scratch files went to the canvas as cards: Vim's swap files (`.x.swp`, `.x.swo`, `x.swp`) and
  its `4913` probe, Emacs's `.#` locks and `~` backups, and downloads in progress (`.crdownload`, `.part`). They stay
  here.
- **Fixed:** a file went up the moment a round saw it, even half written. A changed file now goes up once it has
  stayed the same for 0.3 s: by its modification time, or, when written just then, by a second look 0.3 s later. One
  still being written waits for a later round; the rest of the round goes now.

## 2.0.12 — 2026-12-01

The CLI and both plugins' skill. A local agent changing cards through the CLI is now as precise as one working in a
synced directory, or as Flo and an MCP agent with the file tools: the canvas folder's history names it, a rename or
regroup is a move of the same card, and nobody's change is written over.

- **Changed:** `note`, `write`, `rename`, `group`, `ungroup` and `delete` change the cards' files in the canvas folder
  (one commit each, under the agent's name, as `sync` does) instead of the cards directly. Before, the folder's history
  credited these changes to Flo, a rename or regroup showed as a file deleted and another made, and `write` replaced a
  card's text with whatever the agent had, even if someone had changed it since.
- **Changed:** `write` writes a text card only after `read` (or the agent's own last write of it): `NOT_READ`
  otherwise. Every change expects the card's file as the agent read it (or as it is now, for a rename, regroup or
  delete of a card it didn't read): a card someone changed since is refused with `CHANGED_SINCE_READ`, and stays as
  they left it. `read` and `save` note what the agent read (a day, per canvas and account, under `~/.flowith/seen/`).
- **Changed:** `group` puts cards into the folder of that name (made if new, joined if there), cards already in
  another group included; `note --into` writes into that group's folder. A card Flowith makes from its own state (a
  run's record) is still renamed and deleted as a card. `move`, `arrange`, `link` and `copy` are unchanged.
- **Changed:** the skill and `references/folder.md` recommend one-shot `sync <dir>` rounds for bulk work (bring the
  folder down, edit, hand it back) over `--watch`, which the agent's session stops when it ends, so edits made after
  that never reached the canvas. `--watch` stays for a long session someone watches over.

## 2.0.11 — 2026-11-30

The CLI and both plugins' skill. The canvas folder is open on flowith.io too (creater-agent #346, flo-workers #503), and
production's worker now holds a live agent's clash instead of keeping a conflicting copy (flo-workers #518).

- **Changed:** `sync` works on flowith.io as on Flowith Next: the `NEXT_GEN_ONLY` refusal and its host check are gone.
- **Changed:** `references/folder.md`, `references/cli.md`, `references/troubleshooting.md` and the skill no longer say
  the folder is Flowith Next's only; signing in is the usual `cw login`.

## 2.0.10 — 2026-11-30

The CLI only (`sync`); the plugins change nothing but their version. Measured on Flowith Next: a change to a card here
reaches the canvas in about 3.3 s (was 5.5 s), and a one-off `sync` round takes about 4.1 s (was 6.0 s). Each folder
request takes about a second on the worker, so a round now makes fewer of them, several at a time.

- **Changed:** `--watch` hands a burst of writes back 0.3 s after the last one (was 1 s).
- **Changed:** a hand-back that lands as a fast-forward of the version this directory was on (nobody else changed the
  folder meanwhile, nothing held or kept) skips the head check and the pull: the folder is this directory.
- **Changed:** a round's uploads and downloads go six at a time; every download is still checked before any file is
  written.

## 2.0.9 — 2026-12-01

Both plugins, the root `SKILL.md` and the CLI's `sync` (Flowith Next only, as `sync` is). Koho asked for the canvas
users see to be precise and real-time when an agent works on its files with `cw sync <dir> --watch`.

- **Changed:** a real conflict is held in the directory, never put on the canvas. When this computer and someone else
  changed the same lines of a file, the round's commit is refused (`clash: "refuse"`) instead of leaving a second card
  such as "卖点 (Claude Code)" on the canvas: the file takes git-style markers (`<<<<<<< yours` / `=======` /
  `>>>>>>> canvas`), the round's answer lists it in `held`, and it goes back on the canvas's latest once the markers
  are gone. A picture both changed keeps the canvas's at its path and moves yours to `.flowith-conflicts/<path>`,
  which never goes back. The rest of the round still lands. A Flowith whose folder doesn't refuse clashes yet keeps
  both copies as before (`conflicts`, `keptAs`).
- **Changed:** `sync --watch` asks for others' changes every 2 seconds by default (was 10), so the directory has what
  the canvas has before the agent edits it. Each tick is the folder's small head check; a round runs only when
  something changed.

## 2.0.8 — 2026-12-01

Flowith Next only (the `flowith-next` plugins); the `flowith` plugins and the root `SKILL.md` change nothing but their
version. From the 11-30 end-to-end retest, which Koho asked to fix on 12-01.

- **Changed:** a video link with 做同款 is `video-remake`, made from the video itself: a post's text about how its
  author made the clip is context, never the plan, and nothing is made before the breakdown. An agent had followed such
  a caption and made two pictures, unasked.
- **Changed:** while a template is made, every paid step waits for a price the user agreed to, however small: without
  the template's `budgetId` a picture, clip or sound answers `needs_approval` (creater-agent#354).
- **Changed:** a cloud Agent's card, once delivered, gives its files with their download `url` on read, as an export
  does (creater-agent#355).

## 2.0.7 — 2026-11-30

Both plugins and the root `SKILL.md`. The canvas is a folder on flowith.io too since tonight's release, and the hosted
MCP serves the six file tools and `show_user` in place of the card tools; the skill still named the old ones.

- **Changed:** "What to call" names the tools the server has: the canvas's files (`list`, `read`, `write`, `edit`,
  `move`, `delete`; cards named by path, the Library on `@library/…`), `view_canvas`, `read_selection`,
  `layout_canvas`, `show_user`, `canvas_comment`, `generate_text`; the user's own files go in with `write`'s `upload`.
  Gone from it: `open_canvas`, `read_canvas`, `find_canvas_nodes`, `edit_canvas`, the `*_canvas_node` tools,
  `focus_canvas_nodes`, `prepare_upload`, `import_media`, `find_elements`, `save_element`, `library_element`.
- **Added:** when to work in a synced directory instead: many files or your own tools (a script, Python, your editor)
  go through `cw sync <dir> --watch` (Flowith Next for now); the file tools stay for a few files and for what a
  directory doesn't hold (who made a card and from what, its conversation and history, links, colours, sizes, the
  Library).
- **Changed:** showing the canvas is `show_user` (with the canvas closed it answers `url` and `handoffUrl`, with
  `nodeIds` it points at cards), in the skill, `references/live-browser.md` and `references/troubleshooting.md`;
  the templates flow's logo goes in with `write`'s `upload`.

## 2.0.6 — 2026-11-30

Flowith Next only (the `flowith-next` plugins); the `flowith` plugins and the root `SKILL.md` change nothing but
their version. From the 11-29 end-to-end check, which Koho asked to fix on 11-30.

- **Changed:** the skill's description also names a launch, promo or product video for an app or website, so an agent
  asked for one in an app's repo loads it. Asked "make a 30-second launch video for our app", Claude Code wrote its
  own animation instead.
- **Changed:** a template stage with `quoteAlone` (做同款's 拆镜) is priced and run on its own before the rest is
  quoted from the shots it finds. The agent no longer guesses a total before the breakdown.
- **Changed:** a canvas already open is brought forward with `show_user`, never opened again: a second tab of it took
  the cut's edits where the user couldn't see them.
- **Changed:** the agent checks a cut with `timeline_action` preview, not with downloads and ffmpeg in a shell, and
  saves the export from its answer's download `url`.

## 2.0.5 — 2026-11-30

Two fixes by Jay, from #9 and #26, carried onto the CLI's modules.

- **Fixed:** a picture's quote (`--dry-run`, and the `~credits` a run reports) is what the payer pays. It is priced
  by the size asked for and the reference pictures, as the catalogue publishes them, at the user's member rate on
  their own canvas or the team's on a team canvas. A Pro member on Nano Banana 2 is quoted their price, and a 4K
  picture its 4K price. If the rates can't be read, the quote says it may be high.
- **Fixed:** DeepSeek Harness names itself (`dsh`) when it signs in and on the cards it makes, even when started from
  a Claude Code terminal.

## 2.0.4 — 2026-11-30

**flowith.io is live.** The `flowith` plugins and the docs lead with Flowith's hosted MCP at
`https://agent.flowith.io/mcp`, and every prompt names https://flowith.io/agent. Copied from there, the install line
connects your account without a click.

- **Fixed:** on Windows, `login` opened the sign-in link with `cmd /c start`, which cut it at the first `&`. The
  whole link now reaches the browser, with no shell in between.
- **Changed:** the CLI is one module per group of commands (`scripts/commands/`), with what they share in
  `scripts/cli/`. Behaviour is unchanged.
- **Changed:** what comes over the wire is read as `unknown` and narrowed, instead of `any`.
- **Added:** `bun run check` (types, lint and format, generated files, tests on Bun and Node); Biome; pinned dev tools
  and Dependabot. The CLI still has no runtime dependencies.
- **Docs:** a new README, [docs/cli.md](./docs/cli.md) for people using the CLI, [SECURITY.md](./SECURITY.md) and
  [CONTRIBUTING.md](./CONTRIBUTING.md).

## 2.0.3 — 2026-11-28

- **Fixed:** Flowith Next's template flow opens the canvas with `show_user`.

## 2.0.2 — 2026-11-28

- **Added:** `sync <dir>` keeps a directory in step with a canvas's shared folder (Flowith Next).
- **Added:** the recipe-template flow, for Flowith Next only.
- **Fixed:** the skill waits the way `get_task` now holds, and a step short of credits goes on to the quote.
- **Fixed:** "tell me when it's ready to use" is not a task.

## 2.0.1 — 2026-11-27

- **Changed:** the Claude Code plugin's MCP server is named `flowith`, so Flowith's tools can be allowed for good.
  Installed copies sign in once more after updating.
- **Added:** one approval per host where the host allows it; WorkBuddy and DeepSeek Harness get their own way in.
- **Fixed:** install steps that survive a summarizing fetch, name the sign-in addresses and wake sooner after
  `/reload-plugins`.

## 2.0.0 — 2026-11-26

Flowith for every agent host, from one manifest.

- **Added:** plugins for Claude Code, Codex, Cursor and Antigravity, for Flowith's hosted MCP server; INSTALL.md
  written for agents; `hosts/install.json` with every prompt, command and link.
- **Changed:** the skill uses the hosted MCP tools when the agent has them, and the CLI otherwise.
- **Added:** the CLI runs on Node 22.18+ as well as Bun, and from anywhere with `npx github:flowith-ai/canvas-cowork`.
- **Changed:** `login` hands the sign-in over Flowith's realtime service and opens no local port.

## Before 2.0

- **November 2026:** the skill was rewritten for Flowith 3.0, with new commands, its own sign-in, card placement as Flo
  does it, and retries that never send twice. See [Upgrading](./docs/cli.md#upgrading).
- **March to October 2026:** the original canvas-cowork, for Flowith 2.x.
