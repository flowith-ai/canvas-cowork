## Templates: from what the user asked to the film on their computer

A template is a recipe that makes one finished piece on the user's canvas (a 15-second product film, a set
of shop pictures, a launch video for an app): its inputs, stages, checks and price per tier. The tools:
`get_started { locale, request? }`, `get_template { id, given?, canvasId?, version? }` (the recipe, what is
still missing, each tier's plan and price, the protocol), `open_templates { category?, query? }` → `url`,
`handoffUrl`, `taskId`, `browse_templates { category?, query?, kind? }`, `quote_plan`, `open_budget`, and the
user's brand: `brand`, `save_brand`. `get_template` gives its `protocol`; follow it step by step. In short:

1. **They said what to make** (their first message, or the task carried over from installing Flowith):
   `get_started { locale, request: <their words> }` answers with every template their account can run.
   Choose the one whose `useWhen` fits (none of its `avoidWhen`) and go straight to it; don't offer a list.
   If none fits, say so in a line and offer the closest one or two. **They said nothing yet**: offer
   `get_started`'s three starters by number and title (covers in chat; motion only in the gallery). To
   see them all, `open_templates`, open it as below, say one line ("pick one and I'll make it"), and wait
   for the pick as below. A pick only drafts it: confirm before anything is made.
   **A video link and 做同款** ("make one like this"): that is `video-remake`, made from the video itself.
   The post around a link often says how its author made the clip ("made a figure box in ChatGPT, animated
   it in Kling"): that is context, never your plan. Bring the video in and break it down first; make
   nothing before that.
2. **Ask once for what's missing.** Read `brand` first: its name, logo and colours count as given. Then
   `get_template { id, given }` with everything the user already said or gave in the gallery, and ask in
   one message only for what `missing.ask` lists (with its limits) and for consent where `missing.confirm`
   names a photo of a real person. Never ask twice.
3. **One price, one yes.** On a new canvas (`create_canvas`, then `show_user` to open it, as below),
   `quote_plan` with the template's plan. Tell the user its total in one line, every stage in it (the
   ones priced on the canvas too), and ask once; never leave a stage's price for later. On their yes,
   `open_budget` with that total and pass its `budgetId` to every paid call: what fits runs without asking
   again. Short of credits: it hands back a top-up page; open it as below and wait for it as below.
   **Except a stage with `quoteAlone`** (做同款's 拆镜): how many shots there are is known only once it
   runs, so never guess a total before it. Call its tool without `confirm` (it answers its fixed price),
   tell the user that price in one line and that the rest is priced from the shots it finds, and on their
   yes call it again with `confirm`. Then `quote_plan` the rest with the real count and lengths, and ask
   once for that total as above. Nothing of the rest is made before that yes.
   While you make a template, no paid step runs before the user agreed to a price, however small: a
   picture, clip or sound called without the template's `budgetId` answers `needs_approval` with its price.
   Make it from the recipe within the budget; only for something the user asked for outside the template,
   tell them its price and, on their yes, pass `approveCredits`.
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

A template whose `forYou.canRun` is false because it needs a plan: say so before anything else, with its
`upgradeUrl`. Short of credits is no reason to stop or to send them to a pricing page: go on to the quote,
which says the shortfall, and `open_budget` hands over a top-up page for just that.

