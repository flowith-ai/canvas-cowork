/**
 * Cards changed through the canvas's folder (flo-workers /canvas-folder), the way Flo and every MCP agent change them
 * (creater-agent canvas-folder.ts and canvas-folder-filesystem.ts): a text card's words written, a card renamed or put
 * into or out of a group (a move: the same card), a card or group deleted, a text card made. Each is one commit in the
 * agent's own name, so the folder's history says who did it, and each change expects the file as the agent read it:
 *   - write expects what `read` (or this CLI's own last write) saw; a text card never read here is not overwritten.
 *   - rename, group, ungroup and delete expect what was read, or the file as it is now when it wasn't read.
 *   - a card someone changed since is refused (409), never written over: read it again and redo the change.
 * Positions, sizes, colours and lines stay changes to the cards themselves (write.ts): the folder doesn't hold them.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "./desk.ts";
import { obj, str } from "./desk.ts";
import { type Api, CliError, worker } from "./http.ts";
import { home, jwtClaims } from "./session.ts";

/** A file of the folder as it is now; `id` is its card's (a file kept only in the folder has none). */
export interface FolderFile {
	path: string;
	hash: string;
	size: number;
	id?: string;
}

export interface FolderNow {
	/** The version the canvas is now (null: the folder has none yet). */
	seq: number | null;
	files: FolderFile[];
}

/** A change one commit makes: content at a path, or a path deleted; `expect` is the file there as read (null: none). */
export type FolderChange =
	| { path: string; hash: string; size: number; expect: string | null }
	| { path: string; delete: true; expect: string };

export const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

const base = (canvasId: string) => `/canvas-folder/${encodeURIComponent(canvasId)}`;

/** The folder as the canvas is now (the worker brings it up to date first): every file with its hash and card. */
export async function folderNow(api: Api, canvasId: string): Promise<FolderNow> {
	const listing = await worker<{ seq: number | null; files: FolderFile[]; truncated?: boolean }>(
		api,
		`${base(canvasId)}/files`,
	);
	if (listing.truncated)
		throw new CliError(
			"This canvas has more files than one listing gives: work on it through `sync <dir>` instead.",
			"TOO_LARGE",
		);
	return { seq: listing.seq ?? null, files: listing.files ?? [] };
}

/** A card's file, by its id. */
export const fileOfCard = (now: FolderNow, id: string) => now.files.find((file) => file.id === id);

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const join2 = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/**
 * A group's folder: where its cards' files are (a folded group's files have no cards of their own, so its path is
 * asked of the folder by the group's id). Undefined for a group with nothing in it.
 */
export async function folderOfGroup(api: Api, canvasId: string, now: FolderNow, cards: Card[], group: Card) {
	const member = cards
		.filter((card) => card.groupId === group.id)
		.map((card) => fileOfCard(now, card.id))
		.find(Boolean);
	if (member) return parentOf(member.path) || undefined;
	const asked = await worker<{ entries?: Array<{ id?: string; path?: string }> }>(
		api,
		`${base(canvasId)}/query?ids=${group.id}&limit=1`,
	).catch(() => undefined);
	const path = asked?.entries?.find((entry) => entry.id === group.id)?.path;
	return path && now.files.some((file) => file.path.startsWith(`${path}/`)) ? path : undefined;
}

/** The files under a folder, at any depth. */
export const filesUnder = (now: FolderNow, dir: string) => now.files.filter((file) => file.path.startsWith(`${dir}/`));

/** Whether a path is taken: a file there, or a folder of that name (the folder compares names without case). */
export function taken(now: FolderNow, path: string, also: Iterable<string> = []) {
	const lower = path.toLowerCase();
	for (const other of also) if (other.toLowerCase() === lower) return true;
	return now.files.some((file) => {
		const at = file.path.toLowerCase();
		return at === lower || at.startsWith(`${lower}/`) || lower.startsWith(`${at}/`);
	});
}

/** A name the folder takes from a title: one path part (a slash would make a folder), never empty. */
export function nameFromTitle(title: string): string {
	const name = title
		.replace(/[\r\n\t]+/g, " ")
		.replace(/\//g, "／")
		.split("\u0000")
		.join("")
		.trim()
		.slice(0, 200);
	return !name || name === "." || name === ".." ? "Untitled" : name;
}

/**
 * A file's new name for a title, keeping what its kind is named by (flo-workers content.ts titleOf): a text, picture,
 * clip, sound or link file keeps its extension (`.md`, `.agent.md`…); any other file is named by its title whole.
 */
export function renamed(name: string, title: string): string {
	const media = /\.(md|markdown|txt|png|jpe?g|webp|gif|avif|mp4|webm|mov|m4v|mp3|wav|m4a|ogg|aac|flac|opus|url)$/i;
	if (!media.test(name)) return nameFromTitle(title);
	const suffix = /^.+?(\.(?:agent|slides|character|stage|chat)\.md|\.[^.]+)$/u.exec(name)?.[1] ?? "";
	const stem = nameFromTitle(title);
	return stem.toLowerCase().endsWith(suffix.toLowerCase()) ? stem : `${stem}${suffix}`;
}

/** A free name in a folder for a new file: its own, or `<stem> (2)<ext>`, `<stem> (3)<ext>`… */
export function freeName(now: FolderNow, dir: string, name: string): string {
	const dot = name.lastIndexOf(".");
	const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
	for (let n = 1; ; n++) {
		const candidate = join2(dir, n > 1 ? `${stem} (${n})${ext}` : name);
		if (!taken(now, candidate)) return candidate;
	}
}

/** Moves of files from one place to another: each the same card, its content added at the new path and its old path deleted. */
export function moveChanges(pairs: Array<{ file: FolderFile; to: string }>, seen: Seen): FolderChange[] {
	return pairs.flatMap(({ file, to }) => [
		{ path: to, hash: file.hash, size: file.size, expect: null },
		{ path: file.path, delete: true as const, expect: seenOr(seen, file) },
	]);
}

/** What a change of a file expects: the file as this agent read it, or as it is now when it wasn't read here. */
export const seenOr = (seen: Seen, file: FolderFile) => (file.id ? seen[file.id] : undefined) ?? file.hash;

/** Uploads a file's content to the folder's store (a commit names it by its hash). */
export async function putContent(api: Api, canvasId: string, bytes: Uint8Array) {
	const hash = sha256(bytes);
	await worker(api, `${base(canvasId)}/blobs/${hash}`, { method: "PUT", body: bytes, timeoutMs: 300_000 });
	return { hash, size: bytes.byteLength };
}

/** The commit's refusal, as the agent should read it. */
export class FolderRefusal extends CliError {}

const CHANGED =
	"changed on the canvas after you read it: someone else saved a newer version. Read it again (`read`), then make your change on what it says now.";

/**
 * One commit of changes, in the agent's name. A change whose file isn't as expected refuses the whole commit
 * (CHANGED_SINCE_READ); a file Flowith makes from its card (a run's record, a sheet) refuses it with READ_ONLY.
 */
export async function commitChanges(
	api: Api,
	canvasId: string,
	opts: { seq: number | null; agent: string; message: string; changes: FolderChange[] },
): Promise<{ seq: number | null; ids: Record<string, string> }> {
	try {
		const answer = await worker<{ seq: number | null; ids?: Record<string, string> }>(api, `${base(canvasId)}/commit`, {
			json: { base: opts.seq, agent: opts.agent, message: opts.message.slice(0, 2_000), changes: opts.changes },
			timeoutMs: 120_000,
		});
		return { seq: answer.seq ?? null, ids: answer.ids ?? {} };
	} catch (e) {
		if (!(e instanceof CliError)) throw e;
		const body = obj(e.data);
		const path = str(body?.path);
		if (e.status === 409 && (body?.error === "conflict" || body?.error === "Changed since"))
			throw new FolderRefusal(`${path ?? "A file"} ${CHANGED}`, "CHANGED_SINCE_READ", { path }, 409);
		const message = str(body?.error);
		if (e.status === 400 && path && message?.includes("made by Flowith from its card"))
			throw new FolderRefusal(message, "READ_ONLY", { path }, 400);
		throw e;
	}
}

/** What the agent read of a canvas: each card's file hash as `read` showed it (or its own last write left it). */
export type Seen = Record<string, string>;

/** Kept a day, at most this many cards a canvas (the latest), as Flo's own record of what it read is. */
const SEEN_MS = 24 * 3_600_000;
const SEEN_CARDS = 1_000;

const seenFile = (api: Api, canvasId: string) => {
	const who = (jwtClaims(api.accessToken).sub ?? "anyone").replace(/[^0-9a-f-]/gi, "").slice(0, 36);
	return join(home(), "seen", `${canvasId.replace(/[^0-9a-f-]/gi, "")}-${who}.json`);
};

type SeenRecord = Record<string, { hash: string; at: number }>;
function readRecord(file: string): SeenRecord {
	try {
		const parsed = JSON.parse(readFileSync(file, "utf8"));
		return parsed && typeof parsed === "object" ? (parsed as SeenRecord) : {};
	} catch {
		return {};
	}
}

/** What this agent read of the canvas in the last day. */
export function seenOf(api: Api, canvasId: string): Seen {
	const now = Date.now();
	return Object.fromEntries(
		Object.entries(readRecord(seenFile(api, canvasId)))
			.filter(([, entry]) => typeof entry?.hash === "string" && now - entry.at < SEEN_MS)
			.map(([id, entry]) => [id, entry.hash]),
	);
}

/** Notes what the agent now has of cards (null: the card is gone). Written whole, so commands at once never half-write it. */
export function remember(api: Api, canvasId: string, cards: Record<string, string | null>) {
	if (!Object.keys(cards).length) return;
	const file = seenFile(api, canvasId);
	const now = Date.now();
	const record = readRecord(file);
	for (const [id, hash] of Object.entries(cards)) {
		if (hash === null) delete record[id];
		else record[id] = { hash, at: now };
	}
	const kept = Object.entries(record)
		.filter(([, entry]) => now - entry.at < SEEN_MS)
		.sort(([, a], [, b]) => b.at - a.at)
		.slice(0, SEEN_CARDS);
	mkdirSync(join(home(), "seen"), { recursive: true });
	const temp = `${file}.${process.pid}.tmp`;
	writeFileSync(temp, JSON.stringify(Object.fromEntries(kept)), { mode: 0o600 });
	renameSync(temp, file);
}

/** Notes the cards a command showed in full: their files as the folder has them now (best effort: a read never fails on it). */
export async function rememberRead(api: Api, canvasId: string, ids: string[], now?: FolderNow) {
	try {
		const folder = now ?? (await folderNow(api, canvasId));
		const read: Record<string, string> = {};
		for (const id of ids) {
			const file = fileOfCard(folder, id);
			if (file) read[id] = file.hash;
		}
		remember(api, canvasId, read);
	} catch {}
}
