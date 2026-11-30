/**
 * A stand-in canvas folder (flo-workers /canvas-folder, creater-agent docs/futuristic-agents.md §2) for the CLI tests:
 * versions of a file tree, contents stored by sha256, commits made on a base version and merged onto the head per path
 * (flo-workers merge.ts): a text file both sides changed is merged by lines. Where both changed the same lines, or a
 * picture both changed, a commit with `clash: "refuse"` is refused whole (409 `{ error: "clash", clashes }`, a text
 * file's merge between git-style markers); without it, or with `options.clash` off (the worker before it knew the
 * field), the head's copy stays at the path and the committer's is kept beside it as `<stem> (<Agent>).<ext>`.
 */
import { createHash } from "node:crypto";

type Ref = { hash: string; size: number };
interface Version {
	seq: number;
	parents: number[];
	files: Map<string, Ref>;
	agent: string | null;
	createdAt: string;
}
type Change = { path: string; hash: string; size: number } | { path: string; delete: true };
type Clash = { path: string; head: string | null; text?: string };

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** UTF-8 text without NUL, or null for anything else (a picture). */
const textOf = (bytes: Uint8Array | undefined) => {
	if (!bytes) return null;
	try {
		const text = decoder.decode(bytes);
		return text.includes("\0") ? null : text;
	} catch {
		return null;
	}
};
const linesOf = (text: string) => (text === "" ? [] : text.split(/(?<=\n)/u));

/** The lines a and b have in common, in order (a longest common subsequence), as pairs of their indexes. */
function common(a: string[], b: string[]): Map<number, number> {
	const len = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
	for (let i = a.length - 1; i >= 0; i--)
		for (let j = b.length - 1; j >= 0; j--)
			len[i]![j] = a[i] === b[j] ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!);
	const pairs = new Map<number, number>();
	for (let i = 0, j = 0; i < a.length && j < b.length; ) {
		if (a[i] === b[j]) pairs.set(i++, j++);
		else if (len[i + 1]![j]! >= len[i]![j + 1]!) i++;
		else j++;
	}
	return pairs;
}

/**
 * A three-way merge by lines, as diff3 makes it: between the base lines both sides kept, what one side changed is
 * taken, the same change on both once, and lines both changed differently are a clash between git-style markers.
 */
function mergeLines(base: string, ours: string, head: string): { text: string; clean: boolean } {
	const [b, o, h] = [linesOf(base), linesOf(ours), linesOf(head)];
	const [bo, bh] = [common(b, o), common(b, h)];
	const kept: Array<[number, number, number]> = [];
	for (let i = 0; i < b.length; i++) if (bo.has(i) && bh.has(i)) kept.push([i, bo.get(i)!, bh.get(i)!]);
	kept.push([b.length, o.length, h.length]);
	const same = (x: string[], y: string[]) => x.length === y.length && x.every((line, k) => line === y[k]);
	const ended = (lines: string[]) =>
		lines.map((line, k) => (k === lines.length - 1 && !line.endsWith("\n") ? `${line}\n` : line));
	const out: string[] = [];
	let clean = true;
	let [bi, oi, hi] = [0, 0, 0];
	for (const [bj, oj, hj] of kept) {
		const [bs, os, hs] = [b.slice(bi, bj), o.slice(oi, oj), h.slice(hi, hj)];
		if (same(os, bs)) out.push(...hs);
		else if (same(hs, bs) || same(os, hs)) out.push(...os);
		else {
			clean = false;
			out.push("<<<<<<< yours\n", ...ended(os), "=======\n", ...ended(hs), ">>>>>>> canvas\n");
		}
		if (bj < b.length) out.push(b[bj]!);
		[bi, oi, hi] = [bj + 1, oj + 1, hj + 1];
	}
	return { text: out.join(""), clean };
}
/** flo-workers paths.ts labelOf: claude-code → Claude Code; a person's own copy → copy. */
const labelOf = (agent: string | null) =>
	agent
		? agent
				.split("-")
				.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
				.join(" ")
		: "copy";

export function fakeFolder() {
	const blobs = new Map<string, Uint8Array>();
	const versions: Version[] = [];
	/** Every commit asked for, as sent. */
	const commits: Array<{ base: number | null; agent?: string; message?: string; clash?: string; changes: Change[] }> =
		[];
	/** `clash`: whether it answers `clash: "refuse"`; off, it ignores the field, as the worker did before it. */
	const options = { clash: true };
	const store = (bytes: Uint8Array): Ref => {
		blobs.set(sha256(bytes), bytes);
		return { hash: sha256(bytes), size: bytes.byteLength };
	};
	const head = () => versions.at(-1);
	const at = (seq: number) => versions.find((v) => v.seq === seq);

	const conflictPath = (path: string, agent: string | null, taken: Map<string, Ref>) => {
		const slash = path.lastIndexOf("/");
		const dot = path.lastIndexOf(".");
		const [stem, ext] = dot > slash + 1 ? [path.slice(0, dot), path.slice(dot)] : [path, ""];
		for (let n = 1; ; n++) {
			const name = `${stem} (${labelOf(agent)}${n > 1 ? ` ${n}` : ""})${ext}`;
			if (!taken.has(name)) return name;
		}
	};

	function commit(input: { base: number | null; agent?: string; clash?: string; changes: Change[] }) {
		const current = head();
		const headFiles = current?.files ?? new Map<string, Ref>();
		const baseFiles = input.base === null ? new Map<string, Ref>() : at(input.base)!.files;
		const files = new Map(headFiles);
		const conflicts: { path: string; keptAs: string }[] = [];
		const clashes: Clash[] = [];
		const refuse = options.clash && input.clash === "refuse";
		for (const change of input.changes) {
			const ours = "delete" in change ? null : { hash: change.hash, size: change.size };
			const before = baseFiles.get(change.path) ?? null;
			const theirs = headFiles.get(change.path) ?? null;
			// merge.ts decide: unchanged on one side takes the other's; a deletion never swallows a change.
			if (theirs?.hash === ours?.hash || before?.hash === ours?.hash) continue;
			if (theirs?.hash === before?.hash) {
				if (ours) files.set(change.path, ours);
				else files.delete(change.path);
				continue;
			}
			if (!ours) continue;
			if (!theirs) {
				files.set(change.path, ours);
				continue;
			}
			const texts = before ? [before, ours, theirs].map((ref) => textOf(blobs.get(ref.hash))) : [];
			const merge =
				texts.length && texts.every((text) => text !== null) ? mergeLines(texts[0]!, texts[1]!, texts[2]!) : undefined;
			if (merge?.clean) files.set(change.path, store(new TextEncoder().encode(merge.text)));
			else if (refuse) clashes.push({ path: change.path, head: theirs.hash, ...(merge ? { text: merge.text } : {}) });
			else {
				const keptAs = conflictPath(change.path, input.agent ?? null, files);
				files.set(keptAs, ours);
				conflicts.push({ path: change.path, keptAs });
			}
		}
		if (clashes.length) return { clashes };
		const same =
			files.size === headFiles.size && [...files].every(([path, ref]) => headFiles.get(path)?.hash === ref.hash);
		if (same) return { seq: current?.seq ?? null, root: "root", merged: false, conflicts: [], unchanged: true };
		const merged = current !== undefined && input.base !== current.seq;
		const seq = (current?.seq ?? 0) + 1;
		versions.push({
			seq,
			parents: !current ? [] : merged && input.base !== null ? [current.seq, input.base] : [current.seq],
			files,
			agent: input.agent ?? null,
			createdAt: new Date().toISOString(),
		});
		return { seq, root: `root-${seq}`, merged, conflicts, unchanged: false };
	}

	/** Another writer (Flo, a run, the browser) changes files on the head: text or bytes by path, null deletes. */
	function write(changes: Record<string, string | Uint8Array | null>, agent: string | null = "flo") {
		return commit({
			base: head()?.seq ?? null,
			agent: agent ?? undefined,
			changes: Object.entries(changes).map(([path, content]) =>
				content === null
					? { path, delete: true as const }
					: { path, ...store(typeof content === "string" ? new TextEncoder().encode(content) : content) },
			),
		});
	}

	/** A file of the head as bytes, or undefined. */
	const bytes = (path: string, seq = head()?.seq) => {
		const ref = seq === undefined ? undefined : at(seq)?.files.get(path);
		return ref ? blobs.get(ref.hash) : undefined;
	};
	/** A file of the head as text, or undefined. */
	const text = (path: string, seq = head()?.seq) => {
		const found = bytes(path, seq);
		return found ? new TextDecoder().decode(found) : undefined;
	};

	function handle(req: Request, url: URL, body: unknown): Response {
		const route = /^\/canvas-folder\/[^/]+(\/.*)?$/.exec(url.pathname)?.[1] ?? "";
		const version = (seq: string | null) => (seq ? at(Number(seq)) : head());
		if (req.method === "GET" && route === "") {
			const h = head();
			return Response.json({
				head: h
					? { seq: h.seq, parents: h.parents, agent: h.agent, createdAt: h.createdAt, changes: { counts: {} } }
					: null,
			});
		}
		if (req.method === "GET" && route === "/files") {
			const v = version(url.searchParams.get("seq"));
			if (!v) return Response.json({ error: "not_found" }, { status: 404 });
			return Response.json({
				seq: v.seq,
				files: [...v.files].map(([path, ref]) => ({ path, ...ref })),
				truncated: false,
			});
		}
		if (req.method === "GET" && route === "/file") {
			const v = version(url.searchParams.get("seq"));
			const ref = v?.files.get(url.searchParams.get("path") ?? "");
			if (!v || !ref) return Response.json({ error: "not_found" }, { status: 404 });
			return new Response(blobs.get(ref.hash), {
				headers: {
					"Content-Type": "application/octet-stream",
					"X-Content-Sha256": ref.hash,
					"X-Folder-Seq": String(v.seq),
				},
			});
		}
		const blob = /^\/blobs\/([0-9a-f]{64})$/.exec(route);
		if (req.method === "PUT" && blob) {
			const bytes = body as Uint8Array;
			if (sha256(bytes) !== blob[1])
				return Response.json({ error: "The content doesn't match its sha256." }, { status: 400 });
			blobs.set(blob[1]!, bytes);
			return Response.json({ hash: blob[1], size: bytes.byteLength });
		}
		if (req.method === "POST" && route === "/commit") {
			const input = body as {
				base: number | null;
				agent?: string;
				message?: string;
				clash?: string;
				changes: Change[];
			};
			commits.push(structuredClone(input));
			if (input.agent !== undefined && !/^[a-z0-9][a-z0-9-]{0,39}$/.test(input.agent))
				return Response.json({ error: "bad agent" }, { status: 400 });
			for (const change of input.changes)
				if ("hash" in change && !blobs.has(change.hash))
					return Response.json({ error: `Upload content ${change.hash} first.`, hash: change.hash }, { status: 400 });
			if (input.base !== null && !at(input.base))
				return Response.json({ error: `Version ${input.base} isn't in this folder.` }, { status: 400 });
			const answer = commit(input);
			if ("clashes" in answer) return Response.json({ error: "clash", clashes: answer.clashes }, { status: 409 });
			return Response.json(answer);
		}
		return Response.json({ error: "not_found" }, { status: 404 });
	}

	return { handle, write, text, bytes, commits, versions, head, options, sha256 };
}
