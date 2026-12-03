/**
 * Cards by the names a person or agent gives them, as the canvas's folder has them (flo-workers /canvas-folder): the
 * hosted tools take a card as its path in that folder (and card fields also by its 8-character ref), so a command
 * turns a ref, an id prefix, a title or a path into the path. A group is a folder of the cards in it.
 */
import { type Api, CliError, worker } from "./http.ts";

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

const base = (canvasId: string) => `/canvas-folder/${encodeURIComponent(canvasId)}`;

/** The folder as the canvas is now (the worker brings it up to date first): every file with its hash and card. */
export async function folderNow(api: Api, canvasId: string): Promise<FolderNow> {
	const listing = await worker<{ seq: number | null; files: FolderFile[]; truncated?: boolean }>(
		api,
		`${base(canvasId)}/files`,
	);
	return { seq: listing.seq ?? null, files: listing.files ?? [] };
}

export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const stemOf = (name: string) => name.replace(/(\.(?:agent|slides|character|stage|chat)\.md|\.[^./]+)$/iu, "");

/** The folders of the canvas (its groups), from the paths of the files in them. */
export function foldersOf(now: FolderNow): string[] {
	const dirs = new Set<string>();
	for (const file of now.files) {
		const parts = file.path.split("/");
		for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
	}
	return [...dirs];
}

const listed = (paths: string[]) =>
	`${paths.slice(0, 6).join(", ")}${paths.length > 6 ? `, and ${paths.length - 6} more` : ""}`;

/**
 * A card's path from how it is named: its path, its ref or a longer id prefix (`look` shows refs, `read` and `list`
 * paths), or its title (the file's name, with or without its extension). A name that fits several is refused with
 * them; a folder (a group) is named the same ways, by its path or its name.
 */
export function pathOf(now: FolderNow, name: string, opts: { folder?: boolean } = {}): string {
	const q = name.trim().replace(/^\/+|\/+$/g, "");
	if (!q) throw new CliError("Name the card.", "INVALID_PARAM");
	const lower = q.toLowerCase();
	const folders = foldersOf(now);
	if (opts.folder) {
		const exact = folders.find((dir) => dir === q) ?? folders.find((dir) => dir.toLowerCase() === lower);
		if (exact) return exact;
		const named = folders.filter((dir) => nameOf(dir).toLowerCase() === lower);
		if (named.length === 1) return named[0]!;
		if (named.length > 1)
			throw new CliError(`"${name}" names several groups: ${listed(named)}. Give its path.`, "AMBIGUOUS");
		throw new CliError(`No group "${name}" on this canvas. \`look\` lists its groups (folders).`, "NOT_FOUND");
	}
	const exact = now.files.find((file) => file.path === q) ?? now.files.find((f) => f.path.toLowerCase() === lower);
	if (exact) return exact.path;
	if (/^[0-9a-f-]{4,36}$/i.test(q)) {
		const byId = now.files.filter((file) => file.id?.toLowerCase().startsWith(lower));
		if (byId.length === 1) return byId[0]!.path;
		if (byId.length > 1)
			throw new CliError(
				`"${name}" fits several cards: ${listed(byId.map((f) => f.path))}. Give more of its id.`,
				"AMBIGUOUS",
			);
	}
	const named = now.files.filter((file) => {
		const own = nameOf(file.path).toLowerCase();
		return own === lower || stemOf(own) === lower;
	});
	if (named.length === 1) return named[0]!.path;
	if (named.length > 1)
		throw new CliError(
			`"${name}" names several cards: ${listed(named.map((f) => f.path))}. Give its path.`,
			"AMBIGUOUS",
		);
	throw new CliError(
		`No card "${name}" on this canvas. \`look\` lists its cards (\`look "words"\` finds them); name one by its path, ref or title.`,
		"NOT_FOUND",
	);
}

const join2 = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** Whether a path is taken: a file there, or a folder of that name (the folder compares names without case). */
function taken(now: FolderNow, path: string) {
	const lower = path.toLowerCase();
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
 * The `move` that puts files in a folder (a group). The tool takes several at once into `to` as a folder, but one
 * `from` alone is renamed to `to`: so one file goes to its own name inside the folder ("/" is the top).
 */
export function moveInto(paths: string[], folder: string): { from: string | string[]; to: string } {
	const top = !folder || folder === "/";
	if (paths.length !== 1) return { from: paths, to: top ? "/" : folder };
	const name = nameOf(paths[0]!);
	return { from: paths[0]!, to: top ? name : `${folder}/${name}` };
}

/** A free name in a folder for a new file: its own, or `<stem> (2)<ext>`, `<stem> (3)<ext>`… */
export function freeName(now: FolderNow, dir: string, name: string): string {
	const own = nameFromTitle(name);
	const dot = own.lastIndexOf(".");
	const [stem, ext] = dot > 0 ? [own.slice(0, dot), own.slice(dot)] : [own, ""];
	for (let n = 1; ; n++) {
		const candidate = join2(dir, n > 1 ? `${stem} (${n})${ext}` : own);
		if (!taken(now, candidate)) return candidate;
	}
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
