# Troubleshooting

## Flowith's MCP tools

| What happens | What to do |
|---|---|
| The tools aren't there right after installing | A host loads a new server only in a new session or after a reload: Claude Code after the user types `/reload-plugins` (then sign in with the server's `authenticate` tool), Codex in a new thread (start it with `create_thread`), Antigravity / Cursor in a new conversation. Carry the user's task into it |
| Sign-in didn't happen, or the server says it isn't authorised | Where your app gives you a tool that signs it in (Claude Code's `authenticate`, Codex `codex mcp login flowith` escalated), use it once. Where it doesn't (an app that runs Claude Code without a terminal, a reload it needs), don't wait for it: do the work with the CLI, `cw call <tool> '<json>'` (`cw login --agent <your app>` first if it says so). The user clicks **Allow** on flowith.io at most once |
| It worked, then every call is refused | The user disconnected this agent in Flowith (Connections), or the sign-in expired: sign in again as above |
| `status: "needs_budget"` / `"needs_approval"` | Above the user's ask-above limit; nothing was placed. Its `message` gives the price and the Flowith page where the user approves it: open the page, then `get_task` waits for their answer |
| `status: "not_started"` | Their credits can't pay for it; nothing was placed or charged. Pass on the `message` with its `topUpUrl`; don't switch models silently |
| `get_task` keeps saying `generating` | Clips take 1 to 8 minutes: keep calling it (`waitSeconds: 50`). Don't send the generation again; it is running on Flowith |
| `get_task` says `failed` | Read its `message`: rephrase or pick another model for a refusal, top up for credits (`topUpUrl`) |
| The hosted server answers 404 | It isn't live for that site yet: use the CLI ([cli](cli.md)) |
| `handoffUrl` shows "link expired" | It works once, within `expiresIn` seconds: call `show_user` again |

## CLI errors

Errors print one JSON line `{"error": CODE, "message": …}` and exit 1.

| Code | Meaning | What to do |
|---|---|---|
| `NOT_LOGGED_IN` | No session, it expired and couldn't renew, or it was ended (Disconnect in Flowith, `logout`) | `cw login --agent <your app>` (it opens Flowith; the user clicks Allow if asked) |
| `LOGIN_TIMEOUT` | Nobody answered on the Flowith page in time (10 minutes) | Run `login` again and send your one line again |
| `LOGIN_UNAVAILABLE` | A sign-in with a code: Flowith's realtime service, which carries it back to the CLI, can't be reached | Check network access to Flowith Realtime (`*.supabase.co`), then run `login` again |
| `status: "needs_canvas"` | A step the open canvas runs (selection, focus, layout, card tools), and no canvas open | Open the answer's `handoffUrl` (or `url`) in a browser, wait a few seconds, run the command again |
| `status: "needs_budget"` / `"over_budget"` | Above the user's ask-above limit, or above the budget passed; nothing was made | Its `message` says the price and what comes next (a page where the user approves it); `--budget <budgetId>` runs a command on an open budget |
| `status: "needs_top_up"` / `"not_started"` | Their credits or plan can't pay for it; nothing was placed or charged | Pass on the `message` with its link; don't switch models silently |
| `status: "refused"` | The tool refused the call (wrong card kind, a reference name it wasn't sent, a value the model doesn't offer…) | Its `message` says why; `cw look`, `cw models <id>` |
| `CANVAS_SITE_MISMATCH` | A canvas URL belongs to a different site than the active sign-in | Use the session for that site, for example with its own `FLOWITH_HOME` |
| `LOGIN_DENIED` | The user clicked Deny | Ask before trying again |
| `NO_CANVAS` | No canvas chosen | `cw use <ref|title|url>` or `cw new "title"` (generation commands create one when none is active) |
| `NOT_FOUND` / `AMBIGUOUS` | A card or canvas name didn't match exactly one | `cw look` / `cw canvases`, and name it by its path (or the 8-hex ref) |
| `INVALID_PARAM` | A value the model doesn't offer (ratio, size, duration, frames + refs…) | The message lists what is allowed; `cw models <id>` |
| `INVALID_MODEL` | Not a model of that kind | `cw models image|video|text|audio` |
| `NO_CREDITS` | Not enough credits, or the plan's credits don't cover that model tier | Tell the user (https://flowith.io/pricing); don't switch models silently |
| `MODEL_LOCKED` | The model needs a higher plan | Tell the user; offer a standard model |
| `RATE_LIMITED` | Too many requests | Wait a minute; batch prompts in one call |
| `status: "failed"` | The provider refused or failed (credits are refunded) | Its `message` says why (`cw read <card>` too). Transient ("Workflow delivery failed", timeouts): `cw retry <card>`. Refusals: rephrase, another reference, or another model |
| `TIMEOUT` | The wait ran out (`--timeout`) before the result; it keeps running on Flowith | `cw wait <taskId>` (or `cw wait <card>`); don't send it again |
| `SENT_UNKNOWN` / `BUSY` | Only `video --draft` while Flowith's hosted tools lack draft mode, which the CLI still sends itself: the send got no answer, or the card is still on its way | `cw wait <card>`; don't send it again |
| `FOLDER_NOT_EMPTY` | `sync`: the directory has files and was never synced, and the canvas folder has files too | Sync into an empty directory, then copy yours in |
| `FOLDER_CANVAS_MISMATCH` | `sync`: the directory is kept in step with another canvas's folder | Use another directory, or `--canvas` that canvas |
| `FOLDER_STATE_INVALID` | `sync`: the directory's `.flowith-folder.json` is damaged | Move it away and sync into an empty directory |
| `FOLDER_DOWNLOAD_DAMAGED` | `sync`: a file arrived not matching its hash; nothing was overwritten | Run `sync` again |
| `TOO_LARGE` | `sync`: more than the folder's 5,000 files or 500 MB | Leave build output and caches out of the directory |
| `DRY_RUN` | Internal guard: a dry run was about to change something and stopped | Report it: a preview should never reach this |

Other things worth knowing:

- **A card shows "…" for a long time**: video providers queue; Muse Video can take 5–10 minutes. `cw wait`.
- **`shots`** downloads each card's preview when the canvas made one (clips: a frame), else the original
  picture; `--full` always downloads originals.
- **A cut-out looks like it still has a background**: transparent PNGs keep their colours under zero
  alpha and some viewers draw them; on the canvas it is transparent.
- **The user doesn't see new cards**: they appear live in an open canvas tab of the same account. Reuse the tab
  if it is already open. See [Live browser](live-browser.md) for opening the result in the host and checking access.
- **Focus or selection is acknowledged and times out**: on older canvases a duplicate background tab can
  take the command and block the canvas while its camera animation is paused. Bring the original tab forward
  once to release it and keep only one copy of the canvas open. Check the visible selection before retrying.
  Direct commands such as `look`, `image` and `wait` can continue during this.
- **Several machines / accounts**: `FLOWITH_HOME=/path` keeps a separate session. `login --site <host>`
  (e.g. `next-gen.flowith.io`) signs in to another Flowith site and every later command follows that
  session (default https://flowith.io; `FLOWITH_URL` can select the site per shell).
- Session and caches live in `~/.flowith/` (`canvas-session.json`, mode 600, holds the login token —
  never print or share it). The CLI gets a sign-in of its own (it never shares the browser's), so it can
  renew itself without signing the browser out. `logout` ends that sign-in and forgets it here;
  "Disconnect" in Flowith ends it too: it can't renew, canvas operations stop at once, and the CLI says
  `NOT_LOGGED_IN` within about 2 minutes (it checks when a command starts and every 2 minutes while one
  runs). The access token already issued stays usable by the APIs until it expires (up to 1 hour), and a
  generation Flowith already took isn't cancelled. Beta has the Disconnect update since
  hypergpt-frontend #753; a login approved before it is unknown to the page: `logout` and `login` again.
