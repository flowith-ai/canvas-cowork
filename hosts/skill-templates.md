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

