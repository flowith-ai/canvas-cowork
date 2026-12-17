/**
 * The canvas folder on this computer: a directory kept in step with the shared folder of a canvas (creater-agent
 * docs/futuristic-agents.md §2), so an agent here works on the canvas's files directly and what it changes
 * goes back as a version of the folder. Flo, the canvas's Claude Code / Codex cards and other agents read and write the
 * same folder; flo-workers merges edits made at the same time and keeps both copies of a real conflict.
 *
 * One round: what changed here since the last round goes up as one commit made on the version this directory was last
 * in step with (`base`), so the folder merges it with whatever changed there meanwhile; then the directory takes the
 * folder's latest version. A file changed here during the round is never overwritten: it goes up in the next one.
 * The directory's own record (`.flowith-folder.json`) says which canvas and version it is in step with, and each file's
 * hash as of then.
 */
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	type Stats,
	statSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { obj, str } from "./desk.ts";
import { CliError, type Api, sleep, worker, workerResponse } from "./http.ts";

export const STATE_FILE = ".flowith-folder.json";
/** Where this computer's copy of a held file that can't take conflict markers (a picture) waits. It never goes back. */
export const CONFLICTS_DIR = ".flowith-conflicts";

/** Flowith's own files in the directory, read only: the formats and the Skills an agent through the MCP reads too. */
export const FLOWITH_DIR = ".flowith";
/** What a hand-back leaves out, as runs' deliveries do (flo-workers src/helpers/canvas-folder/paths.ts). */
const SKIP_DIRS = new Set(["node_modules", ".venv", ".git", "__pycache__", ".cache", FLOWITH_DIR]);
const SKIP_FILES = new Set([".DS_Store", STATE_FILE]);
/**
 * Scratch files an editor or a browser keeps beside the real one, never a card: Vim's swap files and its `4913` write
 * probe, Emacs's `.#` locks and `~` backups, downloads still in progress.
 */
const SCRATCH = /^(?:\..*\.sw[a-p]|.*\.swp|4913|\.#.*|.*~|.*\.crdownload|.*\.part)$/;
/** Whether a file of this name stays here, never handed back. */
export const leftHere = (name: string) => SKIP_FILES.has(name) || name.endsWith(".flowith-tmp") || SCRATCH.test(name);
/**
 * How long a file must stay as it is before it goes up: a burst of writes (an editor's save, a tool writing several
 * files) is over by then, and a file still being written isn't handed back half done.
 */
export const SETTLE_MS = 300;
/** The folder's limits (flo-workers paths.ts) and the most changes one commit takes (its router). */
export const FILES_MAX = 5_000;
export const BYTES_MAX = 500_000_000;
const COMMIT_CHANGES_MAX = 1_000;
/** Folder requests in flight at once for a round's uploads and downloads (each is about a second on the worker). */
const FOLDER_REQUESTS_AT_ONCE = 6;
const PATH_MAX = 1_024;

/** A file as the folder lists it, and as this directory last saw it (its modification time spares re-reading it). */
export interface Known {
	hash: string;
	size: number;
	mtimeMs?: number;
}

export interface FolderState {
	v: 1;
	/** The Flowith it belongs to: the session's worker (a directory of next-gen is never handed to another). */
	workerURL: string;
	canvasId: string;
	/** The version this directory is in step with; null while the folder had none. */
	seq: number | null;
	files: Record<string, Known>;
	/**
	 * Files changed here while a round took the folder's latest, by the version they were changed from: they go up on
	 * that version, so the folder merges them with what changed since instead of taking them over it. Their entry in
	 * `files` is the file as of that version (none: it wasn't there).
	 */
	stale?: Record<string, number | null>;
	/** Files held here after a clash, until resolved: nothing of them reached the folder. */
	held?: Record<string, Held>;
	syncedAt: string;
}

/**
 * A file held here: the folder refused this computer's change because its own file changed the same lines (or is
 * another picture). Its record (`files`) is the folder's file, so once resolved it goes back on the folder's latest,
 * not on the version the clash came from (that would clash again).
 */
export interface Held {
	/** The folder's file at the path when the clash came back (null: none): what the markers were written against. */
	head: string | null;
	/** A text file holding the clash between conflict markers: not handed back while a marker line is left. */
	markers?: true;
	/** Where this computer's copy went, for a file that can't take markers: under `.flowith-conflicts/`. */
	yoursAt?: string;
}

/** A held file as a round reports it. */
export interface HeldReport {
	path: string;
	/** Whether it still has conflict markers to resolve. */
	markers: boolean;
	yoursAt?: string;
}

/** One file the folder refused to merge (409 `{ error: "clash", clashes }`). */
interface Clash {
	path: string;
	head: string | null;
	/** The three-way merge with git-style markers, for a text file. */
	text?: string;
}

interface Version {
	seq: number;
	agent: string | null;
	changes?: { counts?: Record<string, number> };
	createdAt: string;
}

export interface Pushed {
	seq: number | null;
	/** Changes handed back: added, changed or deleted files. */
	changed: number;
	merged: boolean;
	/** Real conflicts: the folder kept the newest at `path` and this one beside it as `keptAs`. */
	conflicts: { path: string; keptAs: string }[];
	unchanged: boolean;
}

export interface Pulled {
	written: string[];
	removed: string[];
	/** Files changed here while the folder changed them too: kept as they are here, handed back next round. */
	kept: string[];
}

export interface Round {
	base: number | null;
	seq: number | null;
	pushed: Pushed | null;
	pulled: Pulled;
	/** Files held here, waiting to be resolved (this round's clashes and earlier ones). */
	held: HeldReport[];
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Whether an error says a path isn't there any more: deleted (or its directory) while a round looked at it. */
const gone = (e: unknown) => ["ENOENT", "ENOTDIR"].includes(String((e as { code?: unknown } | null)?.code));

/** Whether a file is still as a look saw it (`seen`; none: it wasn't there): the same size and modification time. */
function asSeen(file: string, seen: Known | undefined): boolean {
	const now = statSync(file, { throwIfNoEntry: false });
	if (!now || !seen) return !now && !seen;
	return now.isFile() && now.size === seen.size && now.mtimeMs === seen.mtimeMs;
}

/** A folder path from a path under the directory: `/`-separated, checked as the folder checks it. */
function folderPath(dir: string, file: string): string | undefined {
	const path = relative(dir, file).split(sep).join("/");
	if (
		!path ||
		path.length > PATH_MAX ||
		path.includes("\u0000") ||
		path.split("/").some((part) => !part || part === "." || part === "..")
	)
		return undefined;
	return path;
}

/** The directory's record, when it was synced before. */
export function readState(dir: string): FolderState | undefined {
	const file = join(dir, STATE_FILE);
	if (!existsSync(file)) return undefined;
	try {
		const state = JSON.parse(readFileSync(file, "utf8")) as FolderState;
		return state?.v === 1 && typeof state.canvasId === "string" ? state : undefined;
	} catch {
		throw new CliError(
			`${file} isn't a canvas folder record. Move it away to start this directory afresh.`,
			"FOLDER_STATE_INVALID",
		);
	}
}

/** Written whole (a temp file renamed over it), so an interrupted round never leaves half a record. */
export function writeState(dir: string, state: FolderState) {
	const file = join(dir, STATE_FILE);
	const temp = `${file}.${process.pid}.tmp`;
	writeFileSync(temp, `${JSON.stringify(state, null, 1)}\n`);
	renameSync(temp, file);
}

/**
 * Every file of the directory with its hash, reading only files whose size or modification time moved since the
 * record (`known`). Leaves out what a hand-back leaves out, and refuses past the folder's limits.
 */
export function scanDirectory(dir: string, known: Record<string, Known> = {}): Map<string, Known> {
	const found = new Map<string, Known>();
	let bytes = 0;
	const walk = (at: string) => {
		for (const entry of readdirSync(at, { withFileTypes: true })) {
			const full = join(at, entry.name);
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name) && !(at === dir && entry.name === CONFLICTS_DIR)) {
					try {
						walk(full);
					} catch (e) {
						// Deleted after it was listed: what it held isn't here this time.
						if (!gone(e)) throw e;
					}
				}
				continue;
			}
			if (!entry.isFile() || leftHere(entry.name)) continue;
			const path = folderPath(dir, full);
			if (!path) continue;
			let stat: Stats;
			let hash: string;
			try {
				stat = statSync(full);
				const before = known[path];
				hash =
					before && before.size === stat.size && before.mtimeMs === stat.mtimeMs
						? before.hash
						: sha256(readFileSync(full));
			} catch (e) {
				// Deleted after it was listed (an editor's save, a tool's temp file): not here this time.
				if (gone(e)) continue;
				throw e;
			}
			found.set(path, { hash, size: stat.size, mtimeMs: stat.mtimeMs });
			bytes += stat.size;
			if (found.size > FILES_MAX || bytes > BYTES_MAX)
				throw new CliError(
					`The canvas folder holds at most ${FILES_MAX.toLocaleString("en")} files and ${BYTES_MAX / 1e6} MB; ${dir} has more.`,
					"TOO_LARGE",
				);
		}
	};
	walk(dir);
	return found;
}

/** What changed in the directory since the record: added or changed files, and files deleted. */
export function localChanges(state: FolderState, scanned: Map<string, Known>) {
	const changed: { path: string; hash: string; size: number }[] = [];
	const deleted: string[] = [];
	for (const [path, file] of scanned)
		if (state.files[path]?.hash !== file.hash) changed.push({ path, hash: file.hash, size: file.size });
	for (const path of Object.keys(state.files)) if (!scanned.has(path)) deleted.push(path);
	return { changed, deleted };
}

/** A conflict marker line as git writes them: seven `<`, `=` or `>`, then a space or the line's end. */
const MARKER_LINE = /^(?:<{7}|={7}|>{7})(?:[ \t]|\r?$)/m;

/** Whether a file still has a conflict marker line (a missing or unreadable file has none). */
export function hasMarkers(file: string): boolean {
	try {
		return MARKER_LINE.test(readFileSync(file, "utf8"));
	} catch {
		return false;
	}
}

const fileOf = (dir: string, path: string) => join(dir, ...path.split("/"));

/**
 * What a round would hand back: the changes since the record, less held files that still have conflict markers
 * (`waiting`): those stay here until resolved.
 */
export function handBack(dir: string, state: FolderState, scanned = scanDirectory(dir, state.files)) {
	const { changed, deleted } = localChanges(state, scanned);
	const waiting = changed
		.filter(({ path }) => state.held?.[path]?.markers && hasMarkers(fileOf(dir, path)))
		.map(({ path }) => path);
	return { changed: changed.filter(({ path }) => !waiting.includes(path)), deleted, waiting };
}

/** Whether a held file is resolved: its markers gone and nothing left to hand back, or a set-aside copy dealt with. */
function resolved(dir: string, state: FolderState, path: string, held: Held): boolean {
	if (held.yoursAt) return !existsSync(fileOf(dir, held.yoursAt));
	const file = fileOf(dir, path);
	if (!existsSync(file)) return !(path in state.files);
	return !hasMarkers(file) && sha256(readFileSync(file)) === state.files[path]?.hash;
}

/** The held files as a round reports them. */
export function heldReport(dir: string, state: FolderState): HeldReport[] {
	return Object.entries(state.held ?? {})
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([path, held]) => ({
			path,
			markers: Boolean(held.markers) && hasMarkers(fileOf(dir, path)),
			...(held.yoursAt ? { yoursAt: held.yoursAt } : {}),
		}));
}

/**
 * Whether a round has something to do here: changes to hand back, files kept last round, or a held file resolved
 * meanwhile. Held files still waiting on their markers don't count: they stay here until resolved.
 */
export function dueHere(dir: string, state: FolderState): boolean {
	const local = handBack(dir, state);
	if (local.changed.length || local.deleted.length) return true;
	if (Object.keys(state.stale ?? {}).some((path) => !local.waiting.includes(path))) return true;
	return Object.entries(state.held ?? {}).some(([path, held]) => resolved(dir, state, path, held));
}

const base = (canvasId: string) => `/canvas-folder/${encodeURIComponent(canvasId)}`;

export async function folderHead(api: Api, canvasId: string): Promise<Version | null> {
	return (await worker<{ head: Version | null }>(api, base(canvasId))).head;
}

async function folderFiles(api: Api, canvasId: string, seq: number) {
	const listing = await worker<{
		seq: number;
		files: { path: string; size: number; hash: string }[];
		truncated: boolean;
	}>(api, `${base(canvasId)}/files?seq=${seq}`);
	if (listing.truncated)
		throw new CliError(
			`Version ${seq} of the canvas folder has more files than this computer can take in one listing.`,
			"TOO_LARGE",
		);
	return listing.files;
}

async function folderFile(api: Api, canvasId: string, seq: number, path: string): Promise<Uint8Array> {
	const resp = await workerResponse(api, `${base(canvasId)}/file?seq=${seq}&path=${encodeURIComponent(path)}`, {
		timeoutMs: 300_000,
	});
	return new Uint8Array(await resp.arrayBuffer());
}

/**
 * `.flowith/`'s files that are the same on every canvas (how to read and edit a `.cut`, the video-editing Skill), as a
 * cloud run's canvas/ has them and the MCP's read gives them: written where they differ, never handed back. The paths it
 * wrote; none when the folder doesn't give them (a backend before it did).
 */
export async function layFlowith(api: Api, dir: string, canvasId: string): Promise<string[]> {
	let files: Record<string, unknown>;
	try {
		files = (await worker<{ files?: Record<string, unknown> }>(api, `${base(canvasId)}/flowith`)).files ?? {};
	} catch {
		return [];
	}
	const laid: string[] = [];
	for (const [path, text] of Object.entries(files)) {
		const file = join(dir, ...path.split("/"));
		if (typeof text !== "string" || !path.startsWith(`${FLOWITH_DIR}/`) || folderPath(dir, file) !== path) continue;
		const bytes = new TextEncoder().encode(text);
		if (existsSync(file) && sha256(readFileSync(file)) === sha256(bytes)) continue;
		writeWhole(file, bytes);
		laid.push(path);
	}
	return laid;
}

/** Writes a file whole, its directories made first: a reader never sees half of it. Returns its modification time. */
function writeWhole(file: string, bytes: Uint8Array): number {
	mkdirSync(dirname(file), { recursive: true });
	const temp = `${file}.flowith-tmp`;
	writeFileSync(temp, bytes);
	// Taken before it lands, so a save made here right after is never recorded as this file.
	const { mtimeMs } = statSync(temp);
	renameSync(temp, file);
	return mtimeMs;
}

/**
 * Brings the directory to version `seq` (null: the folder is empty). A file left as the record has it takes the
 * version's; one changed here as well is kept as it is here (it goes up next round, merged there); one the version
 * deleted goes unless changed here. A held file stays as it is here, on the version's file when that is still the one
 * its clash was written against.
 */
export async function pull(
	api: Api,
	dir: string,
	state: FolderState,
	seq: number | null,
	start: FolderState = state,
): Promise<{ state: FolderState; pulled: Pulled }> {
	const pulled: Pulled = { written: [], removed: [], kept: [] };
	const remote = seq === null ? [] : await folderFiles(api, state.canvasId, seq);
	const local = scanDirectory(dir, state.files);
	const files: Record<string, Known> = {};
	const stale: Record<string, number | null> = { ...state.stale };
	const unchangedHere = (path: string) => local.get(path)?.hash === state.files[path]?.hash && !(path in stale);
	/** Kept as it is here: it goes up next round on the version it was changed from (the round's start, or earlier). */
	const keep = (path: string) => {
		// A held file is reported as held, not as kept.
		if (!state.held?.[path]) pulled.kept.push(path);
		if (!(path in stale)) stale[path] = start.stale?.[path] ?? start.seq;
		const before = start.files[path];
		if (before) files[path] = before;
		else delete files[path];
	};
	const toWrite: typeof remote = [];
	for (const file of remote) {
		files[file.path] = { hash: file.hash, size: file.size };
		const here = local.get(file.path);
		if (here?.hash === file.hash) {
			files[file.path] = here;
			delete stale[file.path];
			continue;
		}
		// Held here against the folder's file that this version still has: that file is its record, so once resolved it
		// goes up on this version. (Changed there since, it is kept like any file changed on both sides: it goes up on
		// the version it was changed from, and the folder merges it, or refuses it again, with what changed meanwhile.)
		if (here && state.held?.[file.path]?.head === file.hash) {
			delete stale[file.path];
			continue;
		}
		// Changed here since the last round (or made here under a path the folder now has too): not overwritten.
		if (here && !unchangedHere(file.path)) {
			keep(file.path);
			continue;
		}
		toWrite.push(file);
	}
	// Every file to write is downloaded (several at a time) and checked before any is written.
	const downloaded = await eachAtMost(toWrite, FOLDER_REQUESTS_AT_ONCE, async (file) => {
		const bytes = await folderFile(api, state.canvasId, seq!, file.path);
		if (sha256(bytes) !== file.hash)
			throw new CliError(
				`${file.path} arrived damaged; nothing was overwritten. Try again.`,
				"FOLDER_DOWNLOAD_DAMAGED",
			);
		return bytes;
	});
	toWrite.forEach((file, at) => {
		files[file.path] = {
			hash: file.hash,
			size: file.size,
			mtimeMs: writeWhole(fileOf(dir, file.path), downloaded[at]!),
		};
		delete stale[file.path];
		pulled.written.push(file.path);
	});
	const inVersion = new Set(remote.map((file) => file.path));
	for (const path of new Set([...Object.keys(state.files), ...Object.keys(stale)])) {
		if (inVersion.has(path) || !local.has(path)) continue;
		if (!unchangedHere(path)) {
			keep(path);
			continue;
		}
		unlinkSync(join(dir, ...path.split("/")));
		delete stale[path];
		pulled.removed.push(path);
	}
	for (const path of Object.keys(stale)) if (!local.has(path) && !(path in files)) delete stale[path];
	const next: FolderState = { ...state, seq, files, syncedAt: new Date().toISOString() };
	if (Object.keys(stale).length) next.stale = stale;
	else delete next.stale;
	return { state: next, pulled };
}

/** Runs `work` over `items`, at most `limit` at a time, keeping their order: each folder request takes about a second. */
async function eachAtMost<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, async () => {
			while (next < items.length) {
				const at = next++;
				results[at] = await work(items[at]!);
			}
		}),
	);
	return results;
}

/**
 * The changed files that are whole: unchanged for SETTLE_MS before the scan (by their modification time), or, for one
 * written just then, found the same by a second look that long after it. One still being written (an agent streaming
 * it, a download) waits for a later round.
 */
async function settled<T extends { path: string }>(
	dir: string,
	changed: T[],
	scanned: Map<string, Known>,
	looked: number,
): Promise<T[]> {
	const recent = changed.filter(({ path }) => looked - (scanned.get(path)?.mtimeMs ?? 0) < SETTLE_MS);
	if (!recent.length) return changed;
	await sleep(SETTLE_MS);
	const moving = new Set(
		recent.filter(({ path }) => !asSeen(fileOf(dir, path), scanned.get(path))).map(({ path }) => path),
	);
	return changed.filter(({ path }) => !moving.has(path));
}

/** The clashes of a commit the folder refused (409 `{ error: "clash", clashes }`), or undefined for any other failure. */
function clashesOf(e: unknown): Clash[] | undefined {
	if (!(e instanceof CliError) || e.status !== 409) return undefined;
	const body = obj(e.data);
	if (body?.error !== "clash" || !Array.isArray(body.clashes)) return undefined;
	return body.clashes.flatMap((item: unknown): Clash[] => {
		const path = str(obj(item)?.path);
		if (!path) return [];
		const text = str(obj(item)?.text);
		return [{ path, head: str(obj(item)?.head) ?? null, ...(text !== undefined ? { text } : {}) }];
	});
}

/** A free place under `.flowith-conflicts/` for this computer's copy of a file: its own path, or `<stem> (2)<ext>`… */
function conflictCopyPath(dir: string, path: string): string {
	const slash = path.lastIndexOf("/");
	const dot = path.lastIndexOf(".");
	const [stem, ext] = dot > slash + 1 ? [path.slice(0, dot), path.slice(dot)] : [path, ""];
	for (let n = 1; ; n++) {
		const copy = `${CONFLICTS_DIR}/${n > 1 ? `${stem} (${n})${ext}` : path}`;
		if (!existsSync(fileOf(dir, copy))) return copy;
	}
}

/**
 * Hands what changed here back as one version made on the record's version (several commits of at most a thousand
 * changes for a very large change, each on the one before). Returns null when nothing changed here.
 *
 * Every commit asks the folder to refuse a clash (`clash: "refuse"`): when a change would clash with the folder's own,
 * nothing of that commit lands and the clashing files are held here. A text file takes the merge with conflict markers
 * the folder sends; any other file (a picture) goes to `.flowith-conflicts/<path>`, leaving its path to the folder's
 * file (the round's pull brings it). The rest of the commit is sent again at once, so it still lands. A folder that
 * doesn't know `clash` answers as before: it keeps both copies of a conflict (`conflicts`, `keptAs`).
 */
export async function push(
	api: Api,
	dir: string,
	state: FolderState,
	opts: { agent: string; message?: string },
): Promise<{ pushed: Pushed; sent: Record<string, Known | null>; held: Record<string, Held> } | null> {
	const looked = Date.now();
	const scanned = scanDirectory(dir, state.files);
	const { changed: all, deleted } = handBack(dir, state, scanned);
	const changed = await settled(dir, all, scanned, looked);
	if (!changed.length && !deleted.length) return null;
	/** Each change as it went up: the file's hash and size, or null for a deletion. */
	const uploaded: Record<string, Known | null> = {};
	await eachAtMost(changed, FOLDER_REQUESTS_AT_ONCE, async (file) => {
		const bytes = readFileSync(fileOf(dir, file.path));
		// Read again: a file being written now goes up as it is when sent, and is checked again next round.
		const hash = sha256(bytes);
		file.hash = hash;
		file.size = bytes.byteLength;
		await worker(api, `${base(state.canvasId)}/blobs/${hash}`, {
			method: "PUT",
			body: new Uint8Array(bytes),
			timeoutMs: 300_000,
		});
		uploaded[file.path] = { hash, size: bytes.byteLength };
	});
	for (const path of deleted) uploaded[path] = null;
	type Change = { path: string; hash: string; size: number } | { path: string; delete: true };
	// Each change goes up on the version it was made from: the record's, or an older one for a file kept last round.
	const byBase = new Map<number | null, Change[]>();
	const add = (path: string, change: Change) => {
		const from = state.stale && path in state.stale ? state.stale[path]! : state.seq;
		byBase.set(from, [...(byBase.get(from) ?? []), change]);
	};
	for (const { path, hash, size } of changed) add(path, { path, hash, size });
	for (const path of deleted) add(path, { path, delete: true });
	const pushed: Pushed = { seq: state.seq, changed: 0, merged: false, conflicts: [], unchanged: true };
	const sent: Record<string, Known | null> = {};
	const held: Record<string, Held> = {};
	/** Holds a clash here. A file changed here again since it went up is left as it is: it goes up again next round. */
	const hold = (clash: Clash) => {
		const file = fileOf(dir, clash.path);
		const now = existsSync(file) ? sha256(readFileSync(file)) : null;
		if (now !== (uploaded[clash.path]?.hash ?? null)) return;
		if (clash.text !== undefined) {
			writeWhole(file, new TextEncoder().encode(clash.text));
			held[clash.path] = { head: clash.head, markers: true };
			return;
		}
		if (now === null) return;
		const yoursAt = conflictCopyPath(dir, clash.path);
		mkdirSync(dirname(fileOf(dir, yoursAt)), { recursive: true });
		renameSync(file, fileOf(dir, yoursAt));
		held[clash.path] = { head: clash.head, yoursAt };
	};
	for (const [from, changes] of [...byBase].sort(([a], [b]) => (a ?? 0) - (b ?? 0))) {
		// A very large change goes as several commits, each made on the version the one before it made.
		let on = from;
		for (let at = 0; at < changes.length; at += COMMIT_CHANGES_MAX) {
			let batch = changes.slice(at, at + COMMIT_CHANGES_MAX);
			while (batch.length) {
				let answer: {
					seq: number | null;
					merged: boolean;
					conflicts: { path: string; keptAs: string }[];
					unchanged?: boolean;
				};
				try {
					answer = await worker(api, `${base(state.canvasId)}/commit`, {
						json: {
							base: on,
							agent: opts.agent,
							...(opts.message ? { message: opts.message.slice(0, 2_000) } : {}),
							clash: "refuse",
							changes: batch,
						},
						timeoutMs: 120_000,
					});
				} catch (e) {
					const clashes = clashesOf(e);
					const clashed = new Set(clashes?.map(({ path }) => path));
					const rest = batch.filter(({ path }) => !clashed.has(path));
					// Refused for something this commit didn't send: not a clash it can hold.
					if (!clashes || rest.length === batch.length) throw e;
					for (const clash of clashes) if (batch.some(({ path }) => path === clash.path)) hold(clash);
					batch = rest;
					continue;
				}
				on = answer.seq ?? on;
				pushed.seq = answer.seq ?? pushed.seq;
				pushed.merged ||= answer.merged;
				pushed.conflicts.push(...answer.conflicts);
				pushed.unchanged &&= Boolean(answer.unchanged);
				pushed.changed += batch.length;
				for (const { path } of batch) sent[path] = uploaded[path] ?? null;
				break;
			}
		}
	}
	return { pushed, sent, held };
}

/**
 * One file from this computer put in the canvas folder as a new file, as a `sync` round hands one back: its bytes
 * stored, then one commit on the folder's latest version, its name left to the folder (`free`: `path`'s own name, or
 * the next free " (2)" there, given as it commits). For files the hosted `write { upload }` doesn't take (a PDF a tool
 * reads from the folder); the version it made and the path the folder gave it.
 */
export async function putFile(
	api: Api,
	canvasId: string,
	path: string,
	bytes: Uint8Array,
	opts: { agent: string; message?: string },
): Promise<{ seq: number | null; path: string }> {
	const hash = sha256(bytes);
	await worker(api, `${base(canvasId)}/blobs/${hash}`, { method: "PUT", body: bytes, timeoutMs: 300_000 });
	const head = await folderHead(api, canvasId);
	const answer = await worker<{ seq: number | null; named?: Array<{ asked: string; path: string }> }>(
		api,
		`${base(canvasId)}/commit`,
		{
			json: {
				base: head?.seq ?? null,
				agent: opts.agent,
				...(opts.message ? { message: opts.message.slice(0, 2_000) } : {}),
				clash: "refuse",
				changes: [{ path, hash, size: bytes.byteLength, free: true }],
			},
			timeoutMs: 120_000,
		},
	);
	return { seq: answer.seq ?? null, path: answer.named?.find((named) => named.asked === path)?.path ?? path };
}

/** The agent name the folder takes (`^[a-z0-9][a-z0-9-]{0,39}$`): what this computer's agent is called, made to fit. */
export function folderAgent(name: string): string {
	const fitted = name
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40);
	return /^[a-z0-9]/.test(fitted) ? fitted : "local";
}

/** A new record for a directory not yet in step with any version of this canvas's folder. */
export function freshState(workerURL: string, canvasId: string): FolderState {
	return { v: 1, workerURL, canvasId, seq: null, files: {}, syncedAt: new Date().toISOString() };
}

/** Whether a directory has nothing that would be handed back (missing, empty, or only what a hand-back leaves out). */
export function isEmptyDirectory(dir: string): boolean {
	if (!existsSync(dir)) return true;
	return scanDirectory(dir).size === 0;
}

/** One round: hand back what changed here, then take the folder's latest. */
export async function syncRound(
	api: Api,
	dir: string,
	state: FolderState,
	opts: { agent: string; message?: string },
): Promise<{ state: FolderState; round: Round }> {
	const handed = await push(api, dir, state, opts);
	// What went up is what this directory now holds as of the folder: the folder's version of it (merged, or the newest
	// beside a conflict copy) replaces it below, unless it changes here again meanwhile. A file that didn't go up (held
	// here, or changed again as it went) keeps the record it had, and the pull keeps it as it is here, on the version it
	// was changed from (`start`); a file held this round gets the folder's file as its record there instead.
	let after = state;
	if (handed) {
		const files = { ...state.files };
		const held = { ...state.held };
		for (const [path, known] of Object.entries(handed.sent)) {
			if (known) files[path] = known;
			else delete files[path];
			delete held[path];
		}
		Object.assign(held, handed.held);
		after = { ...state, files };
		delete after.stale;
		delete after.held;
		if (Object.keys(held).length) after.held = held;
	}
	// Handed back as a fast-forward of the version this directory was on, and nothing held or kept: the folder is now
	// exactly this directory, so the head check and the pull are skipped (someone's change after it comes next round).
	const fastForward =
		handed &&
		handed.pushed.seq !== null &&
		!handed.pushed.merged &&
		!handed.pushed.conflicts.length &&
		!Object.keys(handed.held ?? {}).length &&
		!state.stale &&
		Object.keys(handed.sent).length === handed.pushed.changed;
	const pulled = fastForward
		? {
				state: { ...after, seq: handed.pushed.seq, syncedAt: new Date().toISOString() },
				pulled: { written: [], removed: [], kept: [] },
			}
		: await pull(api, dir, after, (await folderHead(api, state.canvasId))?.seq ?? handed?.pushed.seq ?? null, state);
	const next = pulled.state;
	// A held file resolved without anything to hand back (its markers removed to the folder's text, or the copy set
	// aside deleted to keep the folder's) is no longer held.
	const held = Object.entries(next.held ?? {}).filter(([path, entry]) => !resolved(dir, next, path, entry));
	delete next.held;
	if (held.length) next.held = Object.fromEntries(held);
	writeState(dir, next);
	return {
		state: next,
		round: {
			base: state.seq,
			seq: next.seq,
			pushed: handed?.pushed ?? null,
			pulled: pulled.pulled,
			held: heldReport(dir, next),
		},
	};
}
