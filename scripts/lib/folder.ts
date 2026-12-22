/**
 * The canvas folder on this computer: a directory kept in step with the files of a canvas, so an agent here works on
 * them directly. Flo, the canvas's Claude Code / Codex cards and other agents read and write the same files; the canvas
 * keeps each as it is now, with no versions (flo-workers /canvas-folder), and a `rev` that is new each time it changes.
 *
 * One round looks at three things for every path: the directory's record of it (`.flowith-folder.json`: its hash, and
 * the canvas's rev it was in step with), the file here, and the canvas's. Changed here alone, it goes up on that rev,
 * which the canvas refuses if it has another by then (a compare-and-swap). Changed there alone, it comes down. Changed on
 * both sides, the canvas's comes down to its path and the one here is set aside in `.flowith-conflicts/`: nothing is
 * merged, and nothing written on either side is lost.
 */
import { createHash } from "node:crypto";
import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	renameSync,
	rmSync,
	type Stats,
	statSync,
	unlinkSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { obj } from "./desk.ts";
import { type Api, CliError, sleep, worker, workerResponse } from "./http.ts";

export const STATE_FILE = ".flowith-folder.json";
/** Where this computer's copy of a file both sides changed waits for its person or agent. It never goes back. */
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
/**
 * The most one round hands back (flo-workers paths.ts: what the canvas takes from here), so a directory that isn't a
 * canvas's (a home directory) is refused before anything is sent. What comes down has no limit.
 */
export const FILES_MAX = 5_000;
export const BYTES_MAX = 500_000_000;
const COMMIT_CHANGES_MAX = 1_000;
/** Folder requests in flight at once for a round's uploads and downloads (each is about a second on the worker). */
const FOLDER_REQUESTS_AT_ONCE = 6;
/** A download that brings nothing for this long is given up; one that keeps coming takes as long as it takes. */
const DOWNLOAD_IDLE_MS = 60_000;
/** How often one round looks again when the canvas changed under it, before it leaves the rest to the next. */
const PASSES_MAX = 5;
const PATH_MAX = 1_024;

/** A file as it was here when this directory was last in step with the canvas's. */
export interface Known {
	hash: string;
	size: number;
	/** Its modification time then: the same size and time spare reading it again. */
	mtimeMs?: number;
	/** The canvas's rev of it then. None: only its content is known (a record from before revs, or not answered yet). */
	rev?: number;
}

export interface FolderState {
	v: 2;
	/** The Flowith it belongs to: the session's worker (a directory of next-gen is never handed to another). */
	workerURL: string;
	canvasId: string;
	files: Record<string, Known>;
	/** Copies set aside here (a file both sides changed), each by where it is, with the path it was at. */
	held: Record<string, string>;
	/** When a round last looked at both sides; null before the first. */
	syncedAt: string | null;
}

/** A copy set aside here, as a round reports it: the canvas's file is at `path`, this computer's at `yoursAt`. */
export interface Held {
	path: string;
	yoursAt: string;
}

export interface Round {
	/** Files added, changed, moved or deleted here that the canvas took. */
	handedBack: number;
	took: string[];
	removed: string[];
	/** Files still being written here: left as they are, on both sides, for the next round. */
	kept: string[];
	/** Every copy waiting in `.flowith-conflicts/`, this round's and earlier ones. */
	held: Held[];
	/** The canvas's rev as the round last looked. */
	rev: number | null;
}

/** A file as the canvas has it. Its hash is what the canvas knows of it: some (a large upload, a card's media) have none. */
export interface Listed {
	path: string;
	hash?: string;
	rev: number;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** A file's hash, read a part at a time: a canvas may hold a clip larger than can be read at once. */
function hashOf(file: string): string {
	const hash = createHash("sha256");
	const part = Buffer.allocUnsafe(4 * 1024 * 1024);
	const fd = openSync(file, "r");
	try {
		for (let read = readSync(fd, part); read > 0; read = readSync(fd, part)) hash.update(part.subarray(0, read));
	} finally {
		closeSync(fd);
	}
	return hash.digest("hex");
}

/** Whether an error says a path isn't there any more: deleted (or its directory) while a round looked at it. */
const gone = (e: unknown) => ["ENOENT", "ENOTDIR"].includes(String((e as { code?: unknown } | null)?.code));

/** Whether a file is still as a look saw it (`seen`; none: it wasn't there): the same size and modification time. */
function asSeen(file: string, seen: Known | undefined): boolean {
	const now = statSync(file, { throwIfNoEntry: false });
	if (!now || !seen) return !now && !seen;
	return now.isFile() && now.size === seen.size && now.mtimeMs === seen.mtimeMs;
}

/**
 * A folder path from a path under the directory: `/`-separated, checked as the folder checks it, and spelled as the
 * folder spells it (Unicode NFC; a Mac app may write "é" as two characters, which would be another file there).
 */
function folderPath(dir: string, file: string): string | undefined {
	const path = relative(dir, file).split(sep).join("/").normalize("NFC");
	if (
		!path ||
		path.length > PATH_MAX ||
		path.includes("\u0000") ||
		path.split("/").some((part) => !part || part === "." || part === "..")
	)
		return undefined;
	return path;
}

const fileOf = (dir: string, path: string) => join(dir, ...path.split("/"));

/** The directory's record, when it was synced before. */
export function readState(dir: string): FolderState | undefined {
	const file = join(dir, STATE_FILE);
	if (!existsSync(file)) return undefined;
	try {
		const state = JSON.parse(readFileSync(file, "utf8")) as FolderState | StateOfVersions;
		if (typeof state?.canvasId !== "string") return undefined;
		return state.v === 2 ? state : state.v === 1 ? carriedOver(state) : undefined;
	} catch {
		throw new CliError(
			`${file} isn't a canvas folder record. Move it away to start this directory afresh.`,
			"FOLDER_STATE_INVALID",
		);
	}
}

/** The record canvas-cowork kept before 2.6.0, when the folder had versions: which one the directory was in step with. */
interface StateOfVersions {
	v: 1;
	workerURL: string;
	canvasId: string;
	files: Record<string, Known>;
	held?: Record<string, { yoursAt?: string }>;
	syncedAt: string;
}

/**
 * Compatibility: a directory last synced before 2.6.0 carries on. Its files have hashes and no revs, so each is told
 * from the canvas's by its content once, and has its rev from then on. A file held with conflict markers in it loses its
 * record: the next round sets it aside like any file both sides changed, so its markers never reach the canvas.
 */
function carriedOver({ workerURL, canvasId, files, held = {}, syncedAt }: StateOfVersions): FolderState {
	const unmarked = Object.entries(files).filter(([path]) => !held[path] || held[path].yoursAt);
	const aside = Object.entries(held).flatMap(([path, { yoursAt }]) => (yoursAt ? [[yoursAt, path]] : []));
	return {
		v: 2,
		workerURL,
		canvasId,
		files: Object.fromEntries(unmarked),
		held: Object.fromEntries(aside) as Record<string, string>,
		syncedAt,
	};
}

/** Written whole (a temp file renamed over it), so an interrupted round never leaves half a record. */
export function writeState(dir: string, state: FolderState) {
	const file = join(dir, STATE_FILE);
	const temp = `${file}.${process.pid}.tmp`;
	writeFileSync(temp, `${JSON.stringify(state, null, 1)}\n`);
	renameSync(temp, file);
}

const tooMuch = (dir: string) =>
	new CliError(
		`A round hands back at most ${FILES_MAX.toLocaleString("en")} files and ${BYTES_MAX / 1e6} MB; ${dir} has more that the canvas hasn't.`,
		"TOO_LARGE",
	);

/** Every file of the directory by its folder path, less what a hand-back leaves out. */
function walkDirectory(dir: string, each: (path: string, file: string) => void) {
	const walk = (at: string) => {
		for (const entry of readdirSync(at, { withFileTypes: true })) {
			const full = join(at, entry.name);
			if (entry.isDirectory()) {
				if (SKIP_DIRS.has(entry.name) || (at === dir && entry.name === CONFLICTS_DIR)) continue;
				try {
					walk(full);
				} catch (e) {
					// Deleted after it was listed: what it held isn't here this time.
					if (!gone(e)) throw e;
				}
				continue;
			}
			if (!entry.isFile() || leftHere(entry.name)) continue;
			const path = folderPath(dir, full);
			if (path) each(path, full);
		}
	};
	walk(dir);
}

/**
 * Every file of the directory with its hash, reading only files whose size or modification time moved since the record
 * (`known`). Given what the canvas has (`there`), a directory with more new files than a round hands back is refused
 * before they are read.
 */
export function scanDirectory(
	dir: string,
	known: Record<string, Known> = {},
	there?: ReadonlyMap<string, Listed>,
): Map<string, Known> {
	const found = new Map<string, Known>();
	const added = { files: 0, bytes: 0 };
	walkDirectory(dir, (path, file) => {
		let stat: Stats;
		let hash: string;
		const before = known[path];
		try {
			stat = statSync(file);
			if (there && !before && !there.has(path)) {
				added.files++;
				added.bytes += stat.size;
				if (added.files > FILES_MAX || added.bytes > BYTES_MAX) throw tooMuch(dir);
			}
			hash = before && before.size === stat.size && before.mtimeMs === stat.mtimeMs ? before.hash : hashOf(file);
		} catch (e) {
			// Deleted after it was listed (an editor's save, a tool's temp file): not here this time.
			if (gone(e)) return;
			throw e;
		}
		found.set(path, { hash, size: stat.size, mtimeMs: stat.mtimeMs });
	});
	return found;
}

/** What a round does, path by path. */
export interface Plan {
	/** The same here and on the canvas: only the record is brought up to date. */
	inStep: Array<{ path: string; here: Known; rev: number }>;
	/** Changed here alone: goes up on the rev it was changed from (null: nothing was there). */
	send: Array<{ path: string; here: Known; expect: number | null }>;
	/** Renamed or moved here, its content the same: the same card, moved. */
	move: Array<{ path: string; here: Known; from: string; expect: number }>;
	/** Deleted here alone. */
	drop: Array<{ path: string; expect: number }>;
	/** Changed there: comes down; `clash` when it changed here too. */
	take: Array<{ listed: Listed; clash: boolean }>;
	/** Deleted there, unchanged here. */
	remove: string[];
}

/**
 * Tells what each side changed since the record. A deletion never swallows a change: deleted here and changed there, it
 * comes back; changed here and deleted there, it goes up as a new file.
 */
export function planRound(
	files: Record<string, Known>,
	scanned: ReadonlyMap<string, Known>,
	there: ReadonlyMap<string, Listed>,
): Plan {
	const plan: Plan = { inStep: [], send: [], move: [], drop: [], take: [], remove: [] };
	for (const path of new Set([...Object.keys(files), ...scanned.keys(), ...there.keys()])) {
		const [was, here, listed] = [files[path], scanned.get(path), there.get(path)];
		const changedHere = here?.hash !== was?.hash;
		// Another rev with the same content (or a record from before revs) is no change of it.
		const changedThere = listed ? !was || (was.rev !== listed.rev && was.hash !== listed.hash) : was !== undefined;
		if (here && listed && (here.hash === listed.hash || (!changedHere && !changedThere)))
			plan.inStep.push({ path, here, rev: listed.rev });
		else if (listed && changedThere) plan.take.push({ listed, clash: changedHere && here !== undefined });
		else if (here && changedHere) plan.send.push({ path, here, expect: listed?.rev ?? null });
		else if (here) plan.remove.push(path);
		else if (listed) plan.drop.push({ path, expect: listed.rev });
	}
	// A file gone from one path and new at another with the same content was moved: said so, it stays the same card and
	// isn't sent again.
	const added = new Map(plan.send.filter(({ expect }) => expect === null).map((one) => [one.here.hash, one]));
	plan.drop = plan.drop.filter(({ path: from, expect }) => {
		const hash = files[from]!.hash;
		const to = added.get(hash);
		if (!to) return true;
		added.delete(hash);
		plan.send.splice(plan.send.indexOf(to), 1);
		plan.move.push({ path: to.path, here: to.here, from, expect });
		return false;
	});
	return plan;
}

/**
 * Both sides as they are now, and what a round does about them. A directory with files of its own is never mixed with a
 * canvas's the first time.
 */
export async function look(api: Api, dir: string, state: FolderState) {
	const there = await folderFiles(api, state.canvasId);
	const looked = Date.now();
	const scanned = existsSync(dir) ? scanDirectory(dir, state.files, there.files) : new Map<string, Known>();
	if (state.syncedAt === null && scanned.size && there.files.size)
		throw new CliError(
			`${dir} has files and was never synced, and the canvas folder has files too: nothing is mixed blind. Sync into an empty directory, then copy yours in.`,
			"FOLDER_NOT_EMPTY",
		);
	return { there, looked, scanned, plan: planRound(state.files, scanned, there.files) };
}

/** Whether this directory has something for a round: a file changed here, or a copy set aside that was dealt with. */
export function dueHere(dir: string, state: FolderState): boolean {
	const scanned = scanDirectory(dir, state.files);
	return (
		scanned.size !== Object.keys(state.files).length ||
		[...scanned].some(([path, { hash }]) => state.files[path]?.hash !== hash) ||
		Object.keys(state.held).some((copy) => !existsSync(fileOf(dir, copy)))
	);
}

/** The copies set aside that are still there; one moved or deleted was dealt with. */
export function heldHere(dir: string, state: FolderState): Held[] {
	return Object.entries(state.held)
		.filter(([copy]) => existsSync(fileOf(dir, copy)))
		.map(([yoursAt, path]) => ({ path, yoursAt }))
		.sort((a, b) => a.yoursAt.localeCompare(b.yoursAt));
}

const base = (canvasId: string) => `/canvas-folder/${encodeURIComponent(canvasId)}`;

/** The canvas's rev, new with every change of any of its files; null while it has none. */
export async function folderRev(api: Api, canvasId: string): Promise<number | null> {
	return (await worker<{ rev: number | null }>(api, base(canvasId))).rev;
}

/** Every file of the canvas as it is now. */
async function folderFiles(api: Api, canvasId: string): Promise<{ rev: number | null; files: Map<string, Listed> }> {
	const listing = await worker<{ rev: number | null; files: Listed[]; truncated: boolean }>(
		api,
		`${base(canvasId)}/files`,
	);
	if (listing.truncated)
		throw new CliError("The canvas has more files than one listing gives, so it can't be kept in step.", "TOO_LARGE");
	return { rev: listing.rev, files: new Map(listing.files.map((file) => [file.path, file])) };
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

/** Writes a file whole, its directories made first: a reader never sees half of it. */
function writeWhole(file: string, bytes: Uint8Array) {
	mkdirSync(dirname(file), { recursive: true });
	const temp = `${file}.flowith-tmp`;
	writeFileSync(temp, bytes);
	renameSync(temp, file);
}

/**
 * Runs `work` over `items`, at most `limit` at a time, keeping their order: each folder request takes about a second.
 * After a failure nothing more is begun, and what is on its way ends before it is thrown: a round tried again never
 * writes beside the one before it.
 */
async function eachAtMost<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = new Array(items.length);
	const failures: unknown[] = [];
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, async () => {
			while (next < items.length && !failures.length) {
				const at = next++;
				try {
					results[at] = await work(items[at]!);
				} catch (e) {
					failures.push(e);
				}
			}
		}),
	);
	if (failures.length) throw failures[0];
	return results;
}

/**
 * Brings one of the canvas's files here, beside where it goes (`temp`), a part at a time. Its rev is the answer's own:
 * the file may have changed since it was listed. Undefined when it is no longer there.
 */
async function download(
	api: Api,
	canvasId: string,
	{ path, rev }: Listed,
	temp: string,
): Promise<(Known & { rev: number }) | undefined> {
	const idle = new AbortController();
	const wait = () => setTimeout(() => idle.abort(new Error(`${path} stopped arriving.`)), DOWNLOAD_IDLE_MS);
	let timer = wait();
	mkdirSync(dirname(temp), { recursive: true });
	const fd = openSync(temp, "w");
	try {
		const resp = await workerResponse(api, `${base(canvasId)}/file?path=${encodeURIComponent(path)}`, {
			signal: idle.signal,
		});
		const hash = createHash("sha256");
		let size = 0;
		// The web stream's own reader: Node 18 and Bun both have it, whatever their types say of iterating one.
		const reader = resp.body?.getReader();
		for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
			clearTimeout(timer);
			timer = wait();
			hash.update(part.value);
			for (let at = 0; at < part.value.byteLength; ) at += writeSync(fd, part.value, at);
			size += part.value.byteLength;
		}
		const got = hash.digest("hex");
		const told = resp.headers.get("X-Folder-Hash");
		if (told && told !== got)
			throw new CliError(`${path} arrived damaged; nothing was overwritten. Try again.`, "FOLDER_DOWNLOAD_DAMAGED");
		return { hash: got, size, rev: Number(/\d+/.exec(resp.headers.get("ETag") ?? "")?.[0] ?? rev) };
	} catch (e) {
		if (e instanceof CliError && e.status === 404) return undefined;
		throw e;
	} finally {
		clearTimeout(timer);
		closeSync(fd);
	}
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
 * The paths still being written: changed less than SETTLE_MS before the scan (by their modification time) and changed
 * again by a second look that long after it. An agent streaming a file, or a download, waits for a later round.
 */
async function stillMoving(
	dir: string,
	paths: string[],
	scanned: ReadonlyMap<string, Known>,
	looked: number,
): Promise<Set<string>> {
	const recent = paths.filter((path) => looked - (scanned.get(path)?.mtimeMs ?? 0) < SETTLE_MS);
	if (recent.length) await sleep(SETTLE_MS);
	return new Set(recent.filter((path) => !asSeen(fileOf(dir, path), scanned.get(path))));
}

/** What a commit answers (flo-workers POST /canvas-folder/:id/commit). */
interface Committed {
	/** Each file written, at its path. */
	files?: Record<string, { rev: number }>;
	/** Files the canvas keeps with other content than it was given (a card's text, made its own way). */
	kept?: Record<string, unknown>;
	named?: Array<{ asked: string; path: string }>;
}

const commit = (api: Api, canvasId: string, changes: unknown[], opts: { agent: string; message?: string }) =>
	worker<Committed>(api, `${base(canvasId)}/commit`, {
		json: { agent: opts.agent, ...(opts.message ? { message: opts.message.slice(0, 2_000) } : {}), changes },
		timeoutMs: 120_000,
	});

const storeBlob = (api: Api, canvasId: string, hash: string, bytes: Uint8Array) =>
	worker(api, `${base(canvasId)}/blobs/${hash}`, { method: "PUT", body: bytes, timeoutMs: 300_000 });

/** Whether a commit was refused because the canvas's file at a path is no longer the one it was made on. */
const overtaken = (e: unknown) =>
	e instanceof CliError && e.status === 412 && ["changed", "exists"].includes(String(obj(e.data)?.error));

/**
 * Hands what changed here back: contents first, then commits of at most a thousand changes, each naming the rev it was
 * made on. Returns false when the round should look again: the canvas had something else at one of the paths by then, and
 * nothing of that commit landed; or it keeps a file otherwise than it was given. The record follows each commit.
 */
async function handBack(
	api: Api,
	dir: string,
	state: FolderState,
	plan: Plan,
	round: Round,
	opts: { agent: string; message?: string },
): Promise<boolean> {
	const bytesToSend = plan.send.reduce((sum, { here }) => sum + here.size, 0);
	if (plan.send.length > FILES_MAX || bytesToSend > BYTES_MAX) throw tooMuch(dir);
	const unsent = new Set<string>();
	await eachAtMost(plan.send, FOLDER_REQUESTS_AT_ONCE, async ({ path, here }) => {
		let bytes: Uint8Array | undefined;
		try {
			bytes = new Uint8Array(readFileSync(fileOf(dir, path)));
		} catch (e) {
			if (!gone(e)) throw e;
		}
		// Changed or deleted since the look at it: the next round sees it as it is then.
		if (!bytes || sha256(bytes) !== here.hash) unsent.add(path);
		else await storeBlob(api, state.canvasId, here.hash, bytes);
	});
	round.kept.push(...unsent);
	let whole = true;
	const landed = (path: string, here: Known, answer: Committed) => {
		// What the canvas keeps otherwise has no rev here yet: the next look takes the canvas's.
		const rev = answer.kept?.[path] === undefined ? answer.files?.[path]?.rev : undefined;
		state.files[path] = { ...here, ...(rev === undefined ? {} : { rev }) };
		whole &&= rev !== undefined;
	};
	const changes = [
		...plan.move.map(({ path, here, from, expect }) => ({
			change: { path, moveFrom: from, expect },
			record: (answer: Committed) => {
				delete state.files[from];
				landed(path, here, answer);
			},
		})),
		...plan.send
			.filter(({ path }) => !unsent.has(path))
			.map(({ path, here, expect }) => ({
				change: { path, hash: here.hash, size: here.size, expect },
				record: (answer: Committed) => landed(path, here, answer),
			})),
		...plan.drop.map(({ path, expect }) => ({
			change: { path, delete: true, expect },
			record: () => {
				delete state.files[path];
			},
		})),
	];
	for (let at = 0; at < changes.length; at += COMMIT_CHANGES_MAX) {
		const batch = changes.slice(at, at + COMMIT_CHANGES_MAX);
		let answer: Committed;
		try {
			answer = await commit(
				api,
				state.canvasId,
				batch.map(({ change }) => change),
				opts,
			);
		} catch (e) {
			if (overtaken(e)) return false;
			throw e;
		}
		for (const { record } of batch) record(answer);
		round.handedBack += batch.length;
	}
	return whole;
}

/**
 * Brings one file down. The one here is only replaced if it is still as the round saw it; when it was changed here too,
 * it is set aside first, unless both are the same. Returns false when the round should look again.
 */
async function bringDown(
	api: Api,
	dir: string,
	state: FolderState,
	{ listed }: Plan["take"][number],
	scanned: ReadonlyMap<string, Known>,
	round: Round,
): Promise<boolean> {
	const { path } = listed;
	const file = fileOf(dir, path);
	const temp = `${file}.flowith-tmp`;
	try {
		const got = await download(api, state.canvasId, listed, temp);
		if (!got) return false;
		const [was, here] = [state.files[path], scanned.get(path)];
		if (here?.hash === got.hash) {
			state.files[path] = { ...here, rev: got.rev };
			return true;
		}
		const changedHere = here?.hash !== was?.hash;
		// The canvas has what the record has (its hash wasn't known until now): only this side changed, and it goes up.
		if (was && changedHere && was.hash === got.hash) {
			state.files[path] = { ...was, rev: got.rev };
			return false;
		}
		if (!asSeen(file, here)) {
			round.kept.push(path);
			return true;
		}
		if (here && changedHere) {
			const copy = conflictCopyPath(dir, path);
			mkdirSync(dirname(fileOf(dir, copy)), { recursive: true });
			renameSync(file, fileOf(dir, copy));
			state.held[copy] = path;
		}
		// Taken before it lands, so a save made here right after is never recorded as this file.
		const { mtimeMs } = statSync(temp);
		renameSync(temp, file);
		state.files[path] = { ...got, mtimeMs };
		round.took.push(path);
		return true;
	} finally {
		rmSync(temp, { force: true });
	}
}

/**
 * One round: hands back what changed here, then takes what changed on the canvas, and looks again while the canvas
 * changes under it. `state` is brought up to date and written as it goes, so a round cut short carries on from there.
 */
export async function syncRound(
	api: Api,
	dir: string,
	state: FolderState,
	opts: { agent: string; message?: string },
): Promise<Round> {
	const round: Round = { handedBack: 0, took: [], removed: [], kept: [], held: [], rev: null };
	for (let pass = 1, again = true; again; pass++) {
		if (pass > PASSES_MAX)
			throw new CliError(
				"The canvas kept changing the same files during this round; what is left goes on the next one.",
				"FOLDER_BUSY",
			);
		const { there, looked, scanned, plan } = await look(api, dir, state);
		round.rev = there.rev;
		round.kept = [];
		// From here on it is this canvas's directory, though the round be cut short before its record says more.
		state.syncedAt = new Date().toISOString();
		writeState(dir, state);
		const changedHere = [
			...[...plan.send, ...plan.move].map(({ path }) => path),
			...plan.take.flatMap(({ listed, clash }) => (clash ? [listed.path] : [])),
		];
		const moving = await stillMoving(dir, changedHere, scanned, looked);
		round.kept.push(...moving);
		plan.send = plan.send.filter(({ path }) => !moving.has(path));
		plan.move = plan.move.filter(({ path }) => !moving.has(path));
		plan.take = plan.take.filter(({ listed }) => !moving.has(listed.path));
		try {
			for (const { path, here, rev } of plan.inStep) state.files[path] = { ...here, rev };
			for (const path of Object.keys(state.files))
				if (!scanned.has(path) && !there.files.has(path)) delete state.files[path];
			again = !(await handBack(api, dir, state, plan, round, opts));
			// Before anything comes down: a file renamed there only by its case is one file on a Mac.
			for (const path of plan.remove) {
				if (!asSeen(fileOf(dir, path), scanned.get(path))) {
					round.kept.push(path);
					continue;
				}
				unlinkSync(fileOf(dir, path));
				delete state.files[path];
				round.removed.push(path);
			}
			const down = await eachAtMost(plan.take, FOLDER_REQUESTS_AT_ONCE, (one) =>
				bringDown(api, dir, state, one, scanned, round),
			);
			again ||= down.includes(false);
		} finally {
			round.held = heldHere(dir, state);
			state.held = Object.fromEntries(round.held.map(({ yoursAt, path }) => [yoursAt, path]));
			writeState(dir, state);
		}
	}
	return round;
}

/**
 * One file from this computer put on the canvas as a new file, its name left to the folder (`free`: `path`'s own name,
 * or the next free " (2)" there, given as it commits). For files the hosted `write { upload }` doesn't take (a PDF a
 * tool reads from the folder); the path the folder gave it.
 */
export async function putFile(
	api: Api,
	canvasId: string,
	path: string,
	bytes: Uint8Array,
	opts: { agent: string; message?: string },
): Promise<string> {
	const hash = sha256(bytes);
	await storeBlob(api, canvasId, hash, bytes);
	const answer = await commit(api, canvasId, [{ path, hash, size: bytes.byteLength, free: true }], opts);
	return answer.named?.find((named) => named.asked === path)?.path ?? path;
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

/** A new record for a directory not yet in step with this canvas's folder. */
export function freshState(workerURL: string, canvasId: string): FolderState {
	return { v: 2, workerURL, canvasId, files: {}, held: {}, syncedAt: null };
}
