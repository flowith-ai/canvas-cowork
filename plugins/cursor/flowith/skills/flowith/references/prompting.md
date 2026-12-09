# Prompting on the canvas

The canvas sends your words as written. How references are named is the one mechanical part: with Flowith's
MCP tools and the CLI alike, write `@image1`-style names (or follow each tool's description): Flowith rewrites
them to each model's own naming, so every item sent is named once. Everything else, the craft, is
yours. Commands below are the CLI's (`cw`, see [cli](cli.md)); the hosted tools take the same prompts.

## References

- Number them per kind in `--ref` order: `@image1`, `@image2`, `@video1`, `@audio1`. A `--ref` can be a
  card on the canvas (its path, ref or title), a local file (uploaded) or a URL.
- What each becomes: Seedance / Muse `图片1 视频1 音频1` · Kling 4.0 `@image_1` (its first/last frames
  count first) · Gemini Omni `<IMAGE_REF_0>` · MiniMax H3 `<Picture 1>` · picture models `图1` / `image 1`
  (Chinese prompt → 图N).
- Say each reference's job: "the woman from @image1 wears the jacket from @image2, in the lighting of
  @image3". Unexplained references dilute the result.
- Cards you pass as `--ref`, `--first` or `--extend` are linked on the canvas (a line from the source).

## Pictures

- Lead with subject and action, then setting, light, lens/medium, mood. Specific beats adjectives.
- **Edits** (`cw edit <ref> "…"`): only the delta plus what must stay — "Change the jacket to red
  leather; keep her face, pose, background and framing." One change per round; chain from the newest
  accepted card. For a re-framing ("close-up of her hands") don't add a keep-line, it blocks the change.
- **Lettering**: exact words in quotes — `招牌写着「橘猫咖啡」` / `a sign reading "ORANGE CAT CAFE"`.
  Seedream 5.5 and GPT Image 2.6 render it verbatim; keep it short.
- **Consistency across a set**: make one hero picture first, then pass it as `--ref` to every other shot
  ("same girl as @image1, same outfit"). For a character used across many shots, keep a front + side
  reference sheet card and always pass it.

## Pictures: more than words

Image models differ in what they take besides a prompt. `list_models` says what each offers (output formats,
backgrounds, web search, a mask, a clip or a PDF as context, how many references). Leave the model out and Flowith
picks one that offers what you asked for (its answer says which); a model you name that doesn't offer it is refused,
and the answer says which ones do.

- **Transparent assets** (stickers, icons, a product to place, overlays): `background: "transparent"` (`--transparent`)
  makes a PNG with no background, cleaner than generating on white and cutting it out: glass, hair and smoke keep
  their edges. Describe only the subject.
- **An editable SVG** (logos, icons, posters, flat illustrations): `outputFormat: "svg"` (`--format svg`). The card's
  file is the SVG, its shapes and lettering editable in any vector tool. It is drawn from the words and reference
  pictures alone (no web search, context, mask or background with it; some models take words only), and takes
  minutes when it starts from references. An existing picture: `card_tool vectorize` (`cw vectorize`; a photo keeps
  parts as images).
- **Current facts and real things** (infographics, news, a product's specs, a landmark as it is now):
  `webSearch: true` (`--web-search`) lets the model look them up and find pictures before it draws. Name what to
  look up.
- **A clip or a document as context**: `videoContext` (a video card, `--video <clip>`) for a poster, thumbnail or key
  art from a clip; `pdfContext` (a PDF in the canvas folder, `--pdf <file>`) for a one-pager, cover or infographic from
  a document. Say what to take from it.
- **A precise edit**: `edit_image` with `mask` (`cw edit <card> "…" --mask mask.png`): a PNG of the first source's
  pixel size, white where it may change, black where it must stay. Make the mask in code (a box, an ellipse, a shape
  from a layer's alpha) instead of describing where; the prompt says only what goes in the white.
- **Layers**: `card_tool layers` (`cw layers <card>`) splits a picture into 3–6 transparent layers, kept on one new
  card whose picture is them flattened (the user can move, hide and reorder them on the canvas). Its layers are files
  you can fetch (`read` gives each one's address and placement; CLI: `cw save <card> --layers`): move, swap or restyle
  one, recompose in code and add the result, or make a replacement layer with `--transparent`.
- **Cut out named things**: `card_tool segment` with `objects` (`cw cutout <card> "the cat" "the hat"`), one
  transparent card per thing, up to 4. `remove-background` (`cw cutout <card>`) keeps the main subject.
- **Upscale that redraws detail**: `upscale_image` with an upscale `model` (`cw upscale <card> --model … --to 4k`),
  such as `nano-banana-3-upsample` at 2K, 4K or 8K (8K from a picture of 2K or more): it keeps the composition and
  redraws fine detail, where a plain upscaler only enlarges. `list_models` lists the upscale models and their sizes.

## Clips

- Structure: subject + action over time, camera move, setting, light, sound. One shot per clip unless the
  model handles multi-shot (Seedance 2.5, Kling 4.0): "Shot 1: … Shot 2: …".
- **Camera**: name one move — slow push-in, dolly left, handheld follow, static wide, orbit.
- **Sound**: describe what is heard ("rain on the window, a kettle whistling, she says: 「我回来了」").
  Writing "no music" tends to add music; describing only diegetic sound keeps it quiet. Chinese prompts on
  Seedance respect 「不要背景音乐」.
- **Dialogue**: quote the exact line and the speaker; keep lines short enough for the duration.
- **Image → clip**: `--first <picture>` fixes the opening frame; describe the motion, not the picture.
  `--first` + `--last` interpolates between two pictures.
- **Continue a clip**: `cw video "what happens next" --extend <clip>` (Seedance: same continuous shot from
  the last frame; Omni: returns source + new seconds).
- Real people: Seedance refuses some realistic faces as references; use the canvas's character tools or
  stylised references if a request fails with a content error.

## Sound (Seed Audio 1.5)

`generate_audio`'s prompt is the whole sound, said plainly.

- **Write every line out in quotes, with its speaker.** "Speech here" without the words is refused (and not
  charged): `老人低声说：「回家吧。」` / `A tired man says: "Let's go home."`.
- **Timing**: `[0.0s:2.0s]` puts a sound in that range; on a clip, take the ranges from its frames (the lips
  moving, the door slamming). Without ranges the model places lines where the picture suggests.
- **Longer pieces** read best as a short script:

  ```text
  [Overall] Follow the picture and rhythm of the clip. A quiet night market, warm and nostalgic.
  [Speakers] Old man: low, slow, raspy. Girl (@audio1): bright, quick.
  [Timeline]
  [0.0s:3.0s] Sizzling woks, distant chatter. Soft erhu enters.
  [3.0s:6.5s] Girl: "爷爷，这家还开着！"
  [6.5s:9.0s] Old man: "开了四十年了。"
  ```

- **Voices** (`voices`, in order @audio1, @audio2…): say whose each one is; one character per voice.
- **One track per call**: ask for the mix, not separate tracks (the card holds one).
- A clip's own sound is ignored: everything heard comes from the prompt, so describe the room and the
  music too, not only the lines.

## Text cards

`cw text` sends your prompt plus the text of every `--ref` text card (and pictures as images) to each
model. Give the format you want ("three bullet points, under 60 characters each").
