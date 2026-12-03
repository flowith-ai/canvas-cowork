# The CLI

Where an agent can't add Flowith's hosted MCP server, the `canvas-cowork` skill drives Flowith through this CLI. It
has no dependencies and runs on Node 18+ or Bun 1.1+ (one built file, `dist/canvas-cowork.mjs`). People can use it
too: every command prints JSON, with progress on stderr.

```bash
node dist/canvas-cowork.mjs login                    # from the skill's folder; or: bun dist/canvas-cowork.mjs login
npx -y https://edge.flowith.io/cw/canvas-cowork-<version>.tgz login   # from anywhere, nothing installed (package.json's version)
```

`login` opens Flowith and prints a code: type it on the page and click **Allow**, once. In Codex, the skill opens
the working canvas in the app's browser beside the chat ([Live browser](../references/live-browser.md)).

```bash
cw() { node dist/canvas-cowork.mjs "$@"; }

cw new "Orange Cat Café"                                  # a canvas (or: cw use <canvas>)
cw image "an orange cat asleep on a café windowsill, morning light" --ratio 4:3 --title "Window cat"
cw edit <ref> "give the cat a small red beret, keep everything else"   # a new card beside it
cw image "latte with paw-print art" "chalkboard menu reading 「猫咪拿铁」" --group "Café set"
cw image "café logo" --model dola-seedream-5-5-261028,gpt-image-2.6-flare   # compare models
cw video "the cat lifts its head and blinks" --first <ref> --duration 5
cw video "pull back to reveal the whole bar" --extend <clip>
cw text "a 10-word slogan for this café" --model claude-opus-5-5,gemini-3.8-flash --ref <ref>
cw speech "Welcome to the Orange Cat Café." --for <clip>
cw upscale <ref> --to 4k · cw cutout <ref> · cw expand <ref> --ratio 9:16
cw look --canvas <canvas-url>                             # inspect this canvas even if the active one changes
cw selection                                              # see what the user selected in the open canvas
cw shots <ref…>                                           # previews to look at
cw group <refs…> --name "Finals" · cw arrange <group> · cw move <ref> --right-of <ref>
cw models video · cw credits
```

`cw help` lists every command, and `cw <command> --help` one of them. Add `--dry-run` to see what a command would
send, create or charge without doing it. [references/cli.md](../references/cli.md) is the full reference.

## How it works

- **Sign-in.** After you type the CLI's code on Flowith's connect page and allow it, the page gives the CLI a
  sign-in of its own, seals it to the CLI's one-time key and hands it over Flowith's realtime service, so no local
  port is opened and it works in every browser. It is kept in `~/.flowith/canvas-session.json`, readable only by
  you. It renews itself, and checks every 2 minutes, also during a long command, that it hasn't been disconnected.
- **Canvas tools that live in the page** (split, angles, relight, lip-sync, breakdown, characters, the 3D Director
  Stage, Organize) are handed to your open canvas, sealed with a key that page gave the agent at sign-in.
  Disconnecting the agent in Flowith revokes it.
- **Cards** are written to your canvas with your sign-in and labelled with the agent's name. Flowith's change feed
  shows them in any open tab and brings them into view.
- **Placement** follows Flo's rules: beside the card a result came from, else in free space; several results of one
  request form a group.
- **Generation** goes through the canvas's own routes, so models, limits, prices and credits are exactly the
  canvas's. Models come live from its catalogue, and every parameter is checked against it.

## Retrying safely

`retry` runs failed cards again in place, and never sends one twice:

- It checks each card again once it holds it on this machine, then claims it in Flowith with one conditional
  database update: only if the card is still exactly as read (its type and data). Of two `retry` commands on one
  card, even on different machines, only one claims it; the other sends nothing and says `BUSY`. A card that changed
  or was removed is left out, and the rest of a batch still goes.
- If the claim's answer is lost, the card is read back. If it carries this command's claim, it is sent; otherwise
  nothing is sent, and the next `retry` tells from the card whether the claim took.
- This holds between copies of this CLI. A retry clicked on the canvas page doesn't take part: don't retry a card
  from the page and from an agent at the same moment.
- A send whose answer was lost (`SENT_UNKNOWN`) is sent again only once the canvas's charges show it never arrived.

## Signing out

`logout` ends this CLI's sign-in at Flowith and deletes it here. Disconnecting the agent in Flowith (Settings ›
Connected agents, or the canvas's agent menu) ends it too.

What ending it does, and what it doesn't:

- **At once:** the sign-in can't be renewed or used to open another; Flowith's sign-in service refuses its token;
  operations handed to the open canvas stop.
- **Within about 2 minutes:** this CLI stops. A command asks Flowith whether the sign-in is still on when it starts
  (unless another command did in the last 2 minutes) and every 2 minutes while it runs (a long `wait` included), then
  says `NOT_LOGGED_IN` and deletes the sign-in here.
- **Not at once:** the access token already issued (it lasts up to an hour) is still accepted by Flowith's data and
  generation APIs until it expires. Anyone holding a copy could use it until then; nothing else of the sign-in (no
  renewal) is left.
- Ending a sign-in doesn't cancel a generation Flowith has already taken.
- A sign-in approved by an older version of the connect page is unknown to Disconnect: `logout`, then `login` again,
  so a later Disconnect can end it.

The login link and code are for you alone: never forward them.

## Environments

`login --site <site>` signs in to another Flowith environment; the sign-in keeps its site and worker, and
`FLOWITH_HOME` keeps one sign-in per directory, so use a separate one for each account or environment you use in
parallel. A preview on another Supabase project also needs that project's relay URL and publishable key
(`scripts/lib/session.ts`).

## Upgrading

### From the Flowith 3.0 skill (before 2.0)

Nothing to redo: the same commands, the same sign-in (`~/.flowith/canvas-session.json`) and `bun scripts/index.ts`
keep working. 2.0 adds Node 22.18+ (`node scripts/index.ts`, or `npx -y github:flowith-ai/canvas-cowork` with nothing
installed), the hosted MCP tools when your agent has them, and a `login` that opens no local port. Update the skill
with `npx skills update`.

### From the original canvas-cowork (Flowith 2.x)

The 3.0 skill replaced it: commands, output and sign-in all changed.

- **Log in again** (`login`). The new sign-in is its own, separate from your browser's. The old
  `~/.flowith/bot-session.json`, a copy of your browser's session, is no longer read; `login` and `logout` delete it
  without signing it out, since that would sign your browser out too.
- **Default site** is https://flowith.io; `login --site <site>` signs in to another.
- **Commands:** `gen` / `submit` → `image` · `video` · `text`; `submit-batch` → one `image "a" "b" …`;
  `create-canvas` → `new`; `read-db` → `look` / `read`; `list-models` → `models`; `upload` → `add`, or `--ref <file>`;
  `delete-many` / `clean-failed` → `delete <refs…>`; `recall` → `canvases <words>` + `look`. The old names print their
  replacement.
- **Gone:** Neo, `set-mode`, `comment`, batch audit, creative-dream, `best` / `fast` presets, `defaults.json`,
  `--follow` history and `--out` on generation (use `save <refs> --out dir`).
- **Defaults:** pictures Seedream 5.5 (1K), clips Seedance 2.5 Flash (5 s, 720p), text Gemini 3.8 Flash. Results are
  JSON with card refs; prices come from the live catalogue.
