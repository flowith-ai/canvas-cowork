/**
 * A stand-in canvas folder (flo-workers /canvas-folder) for the CLI tests: every file as it is now, with no versions, each
 * with a `rev` that is new whenever it changes, contents stored by sha256. A commit's change may name the rev it was made
 * on (`expect`; null: nothing may be there): the whole commit is refused (412 `{ error: "changed" | "exists", path,
 * current }`) when the folder has another. A request that names a version (`seq`, `base`, `clash`: a canvas-cowork before
 * 2.6.0) is refused with how to upgrade.
 *
 * Given the canvas's cards (`cards`), it is also the canvas as a folder (flo-workers writes.ts): every card a file
 * with its card's id, kept in step with the cards before each request, and a commit's changes made on them: a file moved
 * (`moveFrom`, or deleted and the same content added) is the same card renamed or put in a group, content written over
 * is a card's new text, a new text file a new card.
 */
import { createHash, randomUUID } from "node:crypto";

interface Entry {
	hash: string;
	size: number;
	rev: number;
	id: string;
}
type Expect = { expect?: number | null; free?: boolean };
type Change = Expect &
	({ path: string; hash: string; size: number } | { path: string; delete: true } | { path: string; moveFrom: string });

/** A card as a file of the folder. */
export interface CardFile {
	path: string;
	bytes: Uint8Array;
	id: string;
}
/** What a commit did to the cards. */
export type CardOp =
	| { op: "write"; id: string; path: string; bytes: Uint8Array }
	| { op: "move"; id: string; from: string; to: string }
	| { op: "delete"; id: string; path: string }
	| { op: "add"; path: string; bytes: Uint8Array };
/** The canvas's cards, as the folder sees and changes them. */
export interface Cards {
	files(): CardFile[];
	/** Groups as folders: their path and id. */
	dirs(): Array<{ path: string; id: string }>;
	apply(ops: CardOp[], agent: string | null): void;
}

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const bytesOf = (content: string | Uint8Array) =>
	typeof content === "string" ? new TextEncoder().encode(content) : content;

export function fakeFolder(cards?: Cards) {
	/** `.flowith/`'s shared files, as the folder gives a sync directory (GET /canvas-folder/:id/flowith). */
	const flowith: Record<string, string> = {};
	const blobs = new Map<string, Uint8Array>();
	/** Every file as it is now. */
	const files = new Map<string, Entry>();
	/** Every commit asked for, as sent. */
	const commits: Array<{ agent?: string; message?: string; changes: Change[] }> = [];
	const options = {
		/** Files listed and answered without their hash, as a large upload's or a card's media is. */
		unhashed: new Set<string>(),
		/** What the folder keeps in place of what it is given (a card's text made its own way), by path. */
		keeps: new Map<string, string>(),
		/** Run as a commit arrives, before it is checked: someone else writing at that moment. */
		meanwhile: undefined as (() => void) | undefined,
	};
	let lastRev = 0;

	const store = (content: string | Uint8Array) => {
		const bytes = bytesOf(content);
		blobs.set(sha256(bytes), bytes);
		return { hash: sha256(bytes), size: bytes.byteLength };
	};
	const put = (path: string, ref: { hash: string; size: number }, id = files.get(path)?.id ?? randomUUID()) =>
		void files.set(path, { hash: ref.hash, size: ref.size, rev: ++lastRev, id });
	const remove = (path: string) => {
		if (files.delete(path)) lastRev++;
	};

	/** Another writer (Flo, a run, the browser) changes files: text or bytes by path, null deletes. */
	function write(changes: Record<string, string | Uint8Array | null>) {
		for (const [path, content] of Object.entries(changes))
			if (content === null) remove(path);
			else put(path, store(content));
	}
	/** Another rev of a file with the same content. */
	const touch = (path: string) => put(path, files.get(path)!);
	/** A file as bytes, or undefined. */
	const bytes = (path: string) => blobs.get(files.get(path)?.hash ?? "");
	/** A file as text, or undefined. */
	const text = (path: string) => {
		const found = bytes(path);
		return found ? new TextDecoder().decode(found) : undefined;
	};

	/** The files that are cards; any other is kept only in the folder (a PDF put there for a tool). */
	let ofCards = new Set<string>();
	/** Brings the files in step with the cards, as they were changed on the canvas or by a commit. */
	function follow() {
		if (!cards) return;
		const now = new Map(cards.files().map((card) => [card.path, card]));
		for (const path of ofCards) if (!now.has(path)) remove(path);
		ofCards = new Set(now.keys());
		for (const [path, card] of now) {
			const ref = store(card.bytes);
			const was = files.get(path);
			if (was?.hash !== ref.hash || was.id !== card.id) put(path, ref, card.id);
		}
	}
	/** What a commit's changes did to the cards (writes.ts): moves, new text, deletions and new cards. */
	function cardOps(before: ReadonlyMap<string, Entry>, changes: Change[]): CardOp[] {
		const ops: CardOp[] = [];
		const adds = changes.filter((c): c is Extract<Change, { hash: string }> => "hash" in c);
		const paired = new Set<string>();
		for (const change of changes) {
			if ("moveFrom" in change)
				ops.push({ op: "move", id: before.get(change.moveFrom)!.id, from: change.moveFrom, to: change.path });
			if (!("delete" in change)) continue;
			const was = before.get(change.path);
			if (!was) continue;
			const to = adds.find((add) => !paired.has(add.path) && add.hash === was.hash && !before.has(add.path));
			if (to) {
				paired.add(to.path);
				ops.push({ op: "move", id: was.id, from: change.path, to: to.path });
			} else ops.push({ op: "delete", id: was.id, path: change.path });
		}
		for (const add of adds) {
			if (paired.has(add.path)) continue;
			const id = before.get(add.path)?.id;
			const bytes = blobs.get(add.hash)!;
			ops.push(id ? { op: "write", id, path: add.path, bytes } : { op: "add", path: add.path, bytes });
		}
		return ops;
	}

	function commit(input: { agent?: string; message?: string; changes: Change[] }): Response {
		commits.push(structuredClone(input));
		options.meanwhile?.();
		const refused = (status: number, body: Record<string, unknown>) => Response.json(body, { status });
		if (input.agent !== undefined && !/^[a-z0-9][a-z0-9-]{0,39}$/.test(input.agent))
			return refused(400, { error: "bad agent" });
		for (const change of input.changes)
			if ("hash" in change && !blobs.has(change.hash))
				return refused(400, { error: `Upload content ${change.hash} first.`, hash: change.hash });
		// A new file with `free` (flo-workers store.ts): its own name, or the first free " (2)"… there (names compared
		// without case, a folder of that name taking it too), given as it lands; the answer says which.
		const named: Array<{ asked: string; path: string }> = [];
		const paths = [...files.keys()].map((path) => path.toLowerCase());
		const taken = (path: string) =>
			paths.some((at) => at === path.toLowerCase() || at.startsWith(`${path.toLowerCase()}/`));
		for (const change of input.changes) {
			if (!change.free) continue;
			if ("delete" in change || change.expect !== undefined)
				return refused(400, { error: "a free file is new where it goes, so it expects nothing.", path: change.path });
			const slash = change.path.lastIndexOf("/") + 1;
			const name = change.path.slice(slash);
			const dot = name.lastIndexOf(".");
			const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
			let path = change.path;
			for (let n = 2; taken(path); n++) path = `${change.path.slice(0, slash)}${stem} (${n})${ext}`;
			named.push({ asked: change.path, path });
			paths.push(path.toLowerCase());
			change.path = path;
		}
		for (const change of input.changes) {
			const there = files.get(change.path)?.rev ?? null;
			if ("moveFrom" in change) {
				const from = files.get(change.moveFrom)?.rev ?? null;
				if (from === null || (typeof change.expect === "number" && from !== change.expect))
					return refused(412, { error: "changed", path: change.moveFrom, current: from });
				if (there !== null) return refused(412, { error: "exists", path: change.path, current: there });
			} else if (change.expect !== undefined && there !== change.expect)
				return refused(412, {
					error: change.expect === null ? "exists" : "changed",
					path: change.path,
					current: there,
				});
		}
		const before = new Map(files);
		const kept: Record<string, { sha256: string; size: number }> = {};
		for (const change of input.changes) {
			if ("delete" in change) remove(change.path);
			else if ("moveFrom" in change) {
				const moved = files.get(change.moveFrom)!;
				remove(change.moveFrom);
				put(change.path, moved, moved.id);
			} else if (files.get(change.path)?.hash !== change.hash) {
				const instead = options.keeps.get(change.path);
				const ref = instead === undefined ? change : store(instead);
				put(change.path, ref);
				if (ref.hash !== change.hash) kept[change.path] = { sha256: ref.hash, size: ref.size };
			}
		}
		if (cards) {
			cards.apply(cardOps(before, input.changes), input.agent ?? null);
			follow();
		}
		const written = input.changes.flatMap(({ path }) => {
			const entry = files.get(path);
			return entry ? [[path, { id: entry.id, rev: entry.rev }] as const] : [];
		});
		return Response.json({
			rev: lastRev,
			files: Object.fromEntries(written),
			unchanged: [...files].every(([path, { rev }]) => before.get(path)?.rev === rev) && files.size === before.size,
			...(named.length ? { named } : {}),
			...(Object.keys(kept).length ? { kept } : {}),
		});
	}

	function handle(req: Request, url: URL, body: unknown): Response {
		const route = /^\/canvas-folder\/[^/]+(\/.*)?$/.exec(url.pathname)?.[1] ?? "";
		const names = (body ?? {}) as Record<string, unknown>;
		if (url.searchParams.has("seq") || (route === "/commit" && ("base" in names || "clash" in names)))
			return Response.json({ error: "The canvas folder keeps no versions." }, { status: 400 });
		follow();
		const rev = lastRev || null;
		if (req.method === "GET" && route === "") return Response.json({ rev, head: rev === null ? null : { seq: rev } });
		if (req.method === "GET" && route === "/files")
			return Response.json({
				rev,
				files: [...files].map(([path, { hash, ...entry }]) => ({
					path,
					kind: "file",
					...entry,
					...(options.unhashed.has(path) ? {} : { hash }),
				})),
				truncated: false,
			});
		if (req.method === "GET" && route === "/file") {
			const path = url.searchParams.get("path") ?? "";
			const entry = files.get(path);
			if (!entry) return Response.json({ error: "not_found" }, { status: 404 });
			return new Response(blobs.get(entry.hash), {
				headers: {
					"Content-Type": "application/octet-stream",
					ETag: `"${entry.rev}"`,
					...(options.unhashed.has(path) ? {} : { "X-Folder-Hash": entry.hash }),
				},
			});
		}
		if (req.method === "GET" && route === "/flowith") return Response.json({ files: flowith });
		if (req.method === "GET" && route === "/query") {
			const asked = new Set((url.searchParams.get("ids") ?? "").split(",").filter(Boolean));
			const entries = [...[...files].map(([path, { id }]) => ({ id, path })), ...(cards?.dirs() ?? [])].filter(
				(entry) => asked.has(entry.id),
			);
			return Response.json({ total: entries.length, entries, nextCursor: null });
		}
		const blob = /^\/blobs\/([0-9a-f]{64})$/.exec(route);
		if (req.method === "PUT" && blob) {
			const bytes = body as Uint8Array;
			if (sha256(bytes) !== blob[1])
				return Response.json({ error: "The content doesn't match its sha256." }, { status: 400 });
			blobs.set(blob[1]!, bytes);
			return Response.json({ hash: blob[1], size: bytes.byteLength });
		}
		if (req.method === "POST" && route === "/commit") return commit(body as Parameters<typeof commit>[0]);
		return Response.json({ error: "not_found" }, { status: 404 });
	}

	return { handle, write, touch, text, bytes, commits, files, options, sha256, flowith };
}
