# The canvas folder on this computer

Each canvas has a shared, versioned folder of files: Flo, the canvas's Claude Code / Codex cards and
the user's own agents all read and write it, and every change is a new version. `sync` keeps a directory on this
computer in step with it, so you work on the canvas's files with your own tools, and what you change goes back as a
version under your name.

Sign in once (`cw login`) and pick the canvas (`cw use <canvas>`, or `--canvas` on each command).

## Commands

| Need | Command |
|---|---|
| Bring the folder here, or hand back what you changed and take others' | `sync <dir>` (one round; `<dir>` is made when missing) |
| Keep it in step through a long session you watch over | `sync <dir> --watch [--every 2]`: what changes here goes back about a second later, others' versions come down within `--every` seconds (2 by default, so you edit what the canvas has). A network blip doesn't end it: it tries again after 2 s, then 4, 8… up to 30. Ctrl-C (or SIGTERM) hands back what changed here, then stops; a second one stops at once |
| See what a round would do | `sync <dir> --dry-run`: what would go back, whether there is a newer version; sends nothing |
| Say why, on the version | `--message "…"` (the folder's history shows it) |

For bulk work, run one-shot rounds: `sync <dir>` to bring the folder down, edit, then `sync <dir>` again to hand it
back (and once more after resolving anything held). `--watch` is a long-running process: the session that started it
stops it when it ends, and edits made after that never reach the canvas, without a word.

A round hands what changed here back as one version, made on the version the directory was last in step with, then
takes the folder's latest. The answer says `from` (that version), `seq` (the one it is in step with now),
`handedBack` (files added, changed or deleted here), `took` and `removed` (files that came down or went), and `held`
(conflicts waiting here, below).

## When others changed the same files

- Different files, or different lines of one text file: the folder merges them (`merged: true`); the merged file comes
  down at once.
- The same lines of one file (a real conflict): held here, as git does, and nothing of it reaches the canvas until you
  resolve it. The file takes conflict markers: your lines between `<<<<<<< yours` and `=======`, the canvas's between
  `=======` and `>>>>>>> canvas`. The answer lists it in `held` (`markers: true`), and the rest of the round still
  lands. Edit the file to what should stay and delete the marker lines; the next round (at once with `--watch`) hands
  it back on the canvas's latest. While a marker line is left, it stays here.
- A picture (or another file that isn't text) both sides changed: the canvas's stays at its path, yours moves to
  `.flowith-conflicts/<path>` (`held` with `yoursAt`). Keep one: move yours back over the path to hand it back, or
  delete it to keep the canvas's.
- A file you changed since the last round is never overwritten by the folder's latest (`keptHere`): it goes back next
  round, merged with what changed meanwhile.

## What stays here

`node_modules`, `.venv`, `.git`, `__pycache__`, `.cache` and `.DS_Store` never go back (as with the canvas's own
runs), nor does `.flowith-conflicts/` (your copies of held pictures), nor editors' scratch files (Vim's `.swp` / `.swo`
and `4913`, Emacs's `.#` locks and `~` backups) or downloads still in progress (`.crdownload`, `.part`). A file still
being written goes back once it has stayed the same for 0.3 s. `.flowith/` is Flowith's, read only, and never goes
back: `formats/cut.md` says how to read and edit a `.cut` (a cut card's file; read it before you change one), and
`skills/video-editing/SKILL.md` is the editing craft. `.flowith-folder.json` is the directory's record
of which canvas and version it is in step with, and of the files held: leave it. The folder holds at most 5,000 files
and 500 MB.

A directory is kept in step with one canvas. A directory that has files and was never synced is not merged into a
folder that has files too (`FOLDER_NOT_EMPTY`): sync into an empty directory, then copy yours in. Into an empty folder,
its files go up as the first version.
