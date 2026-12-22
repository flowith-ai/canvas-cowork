# The canvas folder on this computer

Each canvas has a shared folder of files: Flo, the canvas's Claude Code / Codex cards and the user's own agents all read
and write it. It keeps every file as it is now, not older versions of it. `sync` keeps a directory on this computer in
step with it, so you work on the canvas's files with your own tools, and what you change goes back under your name.

Sign in once (`cw login`) and pick the canvas (`cw use <canvas>`, or `--canvas` on each command).

## Commands

| Need | Command |
|---|---|
| Bring the folder here, or hand back what you changed and take others' changes | `sync <dir>` (one round; `<dir>` is made when missing) |
| Keep it in step through a long session you watch over | `sync <dir> --watch [--every 2]`: what changes here goes back about a second later, others' changes come down within `--every` seconds (2 by default, so you edit what the canvas has). A network blip doesn't end it: it tries again after 2 s, then 4, 8… up to 30. Ctrl-C (or SIGTERM) hands back what changed here, then stops; a second one stops at once |
| See what a round would do | `sync <dir> --dry-run`: the files that would go back, come down or be removed here; sends nothing |

For bulk work, run one-shot rounds: `sync <dir>` to bring the folder down, edit, then `sync <dir>` again to hand it
back (and once more after resolving anything held). `--watch` is a long-running process: the session that started it
stops it when it ends, and edits made after that never reach the canvas, without a word.

A round hands back what changed here and takes what changed on the canvas. The answer says `handedBack` (how many files
added, changed, moved or deleted here), `took` and `removed` (files that came down or went), and `held` (conflicts
waiting here, below). A file you rename or move here stays the same card.

## When others changed the same files

- Different files: both changes land.
- The same file, changed here and on the canvas since the last round: nothing is merged, and neither is lost. The
  canvas's file is at its path; yours, whole, is set aside at `.flowith-conflicts/<path>`. The answer lists it in `held`
  (`path`, `yoursAt`), and the rest of the round still lands. Compare the two, bring what should stay of yours into
  `path` (or move yours there, to keep it instead), then delete the copy; the next round (at once with `--watch`) hands
  `path` back.
- A deletion never wins over a change: a file you deleted and someone changed comes back; one you changed and someone
  deleted goes up again.
- A file still being written here is left as it is on both sides (`keptHere`) for the next round.

## What stays here

`node_modules`, `.venv`, `.git`, `__pycache__`, `.cache` and `.DS_Store` never go back (as with the canvas's own
runs), nor does `.flowith-conflicts/` (your copies of held files), nor editors' scratch files (Vim's `.swp` / `.swo`
and `4913`, Emacs's `.#` locks and `~` backups) or downloads still in progress (`.crdownload`, `.part`). A file still
being written goes back once it has stayed the same for 0.3 s. `.flowith/` is Flowith's, read only, and never goes
back: `formats/cut.md` says how to read and edit a `.cut` (a cut card's file; read it before you change one), and
`skills/video-editing/SKILL.md` is the editing craft. `.flowith-folder.json` is the directory's record
of which canvas it is in step with, and of the files held: leave it. A round hands back at most 5,000 files and 500 MB;
what comes down has no such limit.

A directory is kept in step with one canvas. A directory that has files and was never synced is not mixed with a
folder that has files too (`FOLDER_NOT_EMPTY`): sync into an empty directory, then copy yours in. Into an empty folder,
its files go up as they are.
