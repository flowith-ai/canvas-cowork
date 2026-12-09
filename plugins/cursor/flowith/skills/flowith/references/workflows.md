# Workflows

Steps are written as CLI commands (`cw`, run as SKILL.md says; see [cli](cli.md)). With Flowith's MCP
tools, call the matching tool (the table in SKILL.md) with the same prompt and title, `near` its source,
then wait with `get_task`; steps marked *(CLI)* need the CLI today. Each recipe ends the same way: look at the results, fix what misses,
then tell the user what is on the canvas (titles or refs + the canvas link).

## A short film: idea → shots → frames → clips

Use `cw new "Working title" --json` for a fresh canvas, or take the user's canvas URL. Set up the
[live browser](live-browser.md) when the user can follow along. Pin the URL with
`--canvas <url>` on each step. If the brief refers to the user's current selection, start with
`cw selection --canvas <url>` in the browser that approved your sign-in.

1. Write the plan as a card so the user can follow and edit it:
   `cw note "$(cat plan.md)" --title "分镜"` (one line per shot: what we see, camera, sound, seconds).
2. Fix the look once: make the hero frame or character sheet first and judge it.
   `cw image "…hero frame…" --ratio 16:9 --title "主角定妆"`
3. All frames in one call, each naming the hero as a reference, as one group:
   `cw image "镜头1：…" "镜头2：…" "镜头3：…" --ref <hero> --ratio 16:9 --group "分镜画面"`
4. Review the frames (`cw shots`), redo the weak ones with `cw edit <ref> "…"`. For a review together,
   use `cw focus <group-ref>` to show the storyboard, then `cw selection` to read the user's picks.
5. One clip per frame, beside its frame (background / long timeout):
   `cw video "镜头1 的动作和声音…" --first <frame1> --duration 5 --title "镜头1"` …
   For a short preview, price `--model muse-video --resolution 720p` or `--model seedance-2.5-flash --resolution 480p` with
   `--dry-run`. `--model seedance-2.5 --draft` makes Seedance's cheap 480p draft.
6. Continue a shot: `cw video "接着…" --extend <clip>`. Sound that follows a finished clip (its lines,
   effects and music): `generate_audio` with `video`, as in [Dub or score a clip](#dub-or-score-a-clip-配音).
   Voice-over / music from words: `cw speech "旁白…" --for <clip>` · `cw music "warm acoustic, 90 bpm" --for <clip> --duration 30`.
7. Put the clips in order *(CLI)*: `cw group <clip refs…> --name "成片"` then `cw arrange <group>`; with
   the canvas open, `cw cut <clip refs…>` lays them on a track in the canvas's editor (加入剪辑).
8. Learning from a reference film *(CLI)*: `cw add ref.mp4` then `cw breakdown <clip>` (拉片) lays out its
   shots, frames and prompts as cards you can reuse.

## Dub or score a clip (配音)

With Flowith's MCP tools (Seed Audio 1.5; the CLI has no command for it yet). It works on a clip of 4 s to
6 minutes, a silent one or one whose sound you want replaced, in one call.

1. Find the clip and read it (`read`): its length and what happens when. Look at its frames, and note the
   times of what must be heard: who speaks when, the hits, the cuts.
2. Write the sound as a script ([prompting](prompting.md#sound-seed-audio-15)): every line in quotes
   with its speaker and a `[start:end]` range, then effects and music. Put it on the canvas as a note card
   beside the clip when the user will want to edit it.
3. Voices to keep: the characters' audio cards (2–30 s each) as `voices`, in the order the script names
   them (@audio1…).
4. Price: about 23 credits a second of clip (a 2-minute clip ~2,750); the call's answer has the exact one.
5. `generate_audio { canvasId, title: "配音", prompt: <script>, video: <clip path>, voices: [<voice paths>], near: <clip path> }`,
   then `get_task`.
6. Check the result: its length against the clip's (`get_task` gives the seconds made), and, where you can
   transcribe audio, every line said as written and near its range. Redo what drifts with a tighter range.
7. Tell the user it is a separate track beside the clip, not mixed in: they lay it under the clip in the
   editor (剪辑).

## Product shots for every channel

1. `cw add product.png --title "产品原图"` (or use the user's card).
2. Scenes from the product, product kept exact:
   `cw image "@image1 放在大理石台面上，晨光，留白在左侧" "@image1 被一只手拿着，户外逆光" --ref <product> --group "产品场景"`
3. Formats *(CLI)*: `cw expand <ref> --ratio 9:16`, `--ratio 4:5`, `--ratio 16:9`.
4. Cut-out for the store *(CLI)*: `cw cutout <ref>` (or the product made transparent from the start: `--transparent`);
   sharper print: `cw upscale <ref> --to 4k`.
5. A 5-second product clip: `cw video "镜头缓慢环绕 @image1，柔和反光" --ref <best scene> --duration 5`.

## Design assets you can take apart

Which model offers what is `list_models`' answer ([prompting](prompting.md#pictures-more-than-words)); without
`--model`, Flowith picks one that offers what the command asks for.

1. A logo or icon as an editable vector: `cw image "flat logo: an orange cat in a circle, two colours" --format svg`.
   An existing picture: `cw vectorize <card>`.
2. Stickers and assets with no background, made that way: `cw image "the cat waving" "the cat asleep" --transparent
   --ref <logo> --group "贴纸"`.
3. A poster or infographic on current facts: `cw image "an infographic of …, with the latest figures" --web-search
   --ratio 3:4`; from a clip or a document: `--video <clip>` (key art, a thumbnail) or `--pdf report.pdf` (a one-pager).
4. Change one region only: draw `mask.png` in code (the poster's pixel size; white where it changes, black elsewhere),
   then `cw edit <poster> "a red SALE badge" --mask mask.png`.
5. Rework the layout: `cw layers <poster>` makes one card that keeps its layers; `cw save <it> --layers --out ./poster`
   downloads them with `layers.json` (where each sits). Move, swap or restyle layers in code (a new one with
   `--transparent`), composite them in order, then `cw add ./poster/final.png --title "海报 v2"`.
6. Pieces of a photo: `cw cutout <card> "the bottle" "the glass"` (one transparent card each); sharper print with a
   detail-redraw model: `cw upscale <card> --model nano-banana-3-upsample --to 4k`.

## The same character everywhere

1. Reference sheet: `cw image "角色设定：同一个女孩的正面、侧面、背面全身，白底" --ratio 16:9 --title "角色设定"`,
   or, with the canvas open, `cw character <best portrait> --name "Mia"` makes a canvas character card
   (its own reference boards, used by the storyboard and Flo).
2. Every later picture or clip passes it: `--ref <sheet>` and says "same girl as @image1".
3. For clips with dialogue keep one speaker per shot and quote the line.

## Compare models

- Pictures: `cw image "…" --model dola-seedream-5-5-261028,gpt-image-2.6-flare,gemini-3-pro-image --title "对比"`
  — one card per model in one group, each titled with its model.
- Text: `cw text "…" --model claude-opus-5-5,gpt-6.1-sol,gemini-4-argon` — one card per model.
- Clips: run one `cw video … --model X` per model with the same prompt and `--into <group>` (each clip is
  priced as its own call).

## Tidy a canvas *(CLI)*

1. `cw look` — read groups, loose cards, their links, and which cards overlap. If only overlaps bother
   the user and the canvas is open, `cw tidy` runs the canvas's own Organize.
2. Decide groups by meaning (characters, scenes, drafts, finals), then
   `cw group <refs…> --name "…"` per set; `cw arrange <group>` lays a group out on Flo's grid.
3. Line up loose cards: `cw arrange <refs…> --as row|column|grid` (the block moves to free space if it
   would cover something). Place one card exactly: `cw move <ref> --right-of <other>`.
4. Rename unclear cards (`cw rename <ref> "…"`); link sources the canvas doesn't show yet
   (`cw link <source> <result>`). Delete only what the user agreed to.

## Work with what the user already has

- "Make this into a video" with a card selected on screen: run `cw selection`, then run
  `cw video "…" --first <ref>` with the selected image. If selection is unavailable, use `cw look` to
  find a unique match, or ask which card the user means.
- "Use the logo from my desktop": `cw add ~/Desktop/logo.png` then pass its ref, or `--ref ~/Desktop/logo.png`.
- "Download everything": `cw save <refs…> --out ./export/`.
