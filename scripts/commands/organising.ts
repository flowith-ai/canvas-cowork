/**
 * Putting things on a canvas and keeping it in order, through Flowith's hosted tools: the canvas is a folder (each
 * card a file, each group a folder), so adding, writing, renaming, grouping, linking, copying and deleting are its
 * file tools (write, move, delete) in this agent's name; moving cards about is a layout_canvas script, run by the
 * user's open canvas.
 */

import { readFileSync } from "node:fs";
import { type Args, flag, num } from "../cli/args.ts";
import { log, mode, out } from "../cli/output.ts";
import { readCanvas } from "../lib/desk.ts";
import { CliError, rest } from "../lib/http.ts";
import { freeName, moveInto, nameFromTitle, nameOf, renamed } from "../lib/folder-cards.ts";
import {
	addFile,
	type Canvas,
	canvasFor,
	entryOf,
	hosted,
	messageOf,
	report,
	stopped,
	takes,
	titleFrom,
} from "./hosted.ts";
import { cardIds, layoutScript, LAYOUTS } from "./on-canvas.ts";

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const inDir = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** A dry run's answer: the calls a command would make. */
function dryRun(c: Canvas, calls: Array<{ tool: string; args: Record<string, unknown> }>) {
	out({
		dryRun: true,
		canvas: c.created ? null : c.id,
		calls: calls.map(({ tool, args }) => ({ tool, args: { canvasId: c.created ? "(new)" : c.id, ...args } })),
		note: "Nothing was sent.",
	});
}

/** The folder --into (a group) or --group (a new or existing group by name) puts new cards in; "" for the top. */
async function dirOf(a: Args, c: Canvas) {
	if (flag(a, "into")) return c.folder(flag(a, "into")!);
	return flag(a, "group") ? nameFromTitle(flag(a, "group")!) : "";
}

/** `add <file|url…>`: pictures, clips and sounds from here or the web put on the canvas (write: upload, or url). */
export async function cmdAdd(a: Args) {
	if (!a.pos.length) throw new CliError("add <file|url> […]", "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a, "Imports");
		const dir = await dirOf(a, c);
		const title = a.pos.length === 1 ? flag(a, "title") : undefined;
		const paths: string[] = [];
		for (const input of a.pos) paths.push(await addFile(c, input, dir, title ? nameFromTitle(title) : undefined));
		if (mode.dryRun)
			return dryRun(
				c,
				paths.map((path, i) => ({
					tool: "write",
					args: { path, [/^https?:/i.test(a.pos[i]!) ? "url" : "upload"]: a.pos[i] },
				})),
			);
		const now = await c.now(true);
		out({
			canvas: c.id,
			url: c.url,
			added: paths.map((path) => ({
				path,
				ref: now.files.find((file) => file.path === path)?.id?.slice(0, 8) ?? null,
			})),
		});
	});
}

/** `note "text"`: a text card holding these words (write: a new .md file), in --into's group. */
export async function cmdNote(a: Args) {
	const text = a.pos.join(" ").trim() || (flag(a, "file") ? readFileSync(flag(a, "file")!, "utf8") : "");
	if (!text.trim()) throw new CliError('note "text" (or --file notes.md)', "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a, titleFrom(text, 24));
		const dir = await dirOf(a, c);
		const path = freeName(await c.now(), dir, `${nameFromTitle(flag(a, "title") ?? titleFrom(text))}.md`);
		const args = { path, content: text, expect: "none" };
		if (mode.dryRun) return dryRun(c, [{ tool: "write", args: { ...args, content: `${text.slice(0, 200)}…` } }]);
		const answer = await h.call("write", { canvasId: c.id, ...args });
		const now = await c.now(true);
		report(answer, {
			canvas: c.id,
			url: c.url,
			tool: "write",
			path,
			ref: now.files.find((f) => f.path === path)?.id?.slice(0, 8) ?? null,
		});
	});
}

/** `write <text card> "text"`: its words replaced (write). Refused unless this agent read it, and as it is now. */
export async function cmdWrite(a: Args) {
	const text = a.pos.slice(1).join(" ").trim() || (flag(a, "file") ? readFileSync(flag(a, "file")!, "utf8") : "");
	if (!a.pos[0] || !text) throw new CliError('write <text card> "new text" (or --file)', "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const path = await c.path(a.pos[0]!);
		report(await h.call("write", { canvasId: c.id, path, content: text }), {
			canvas: c.id,
			url: c.url,
			tool: "write",
			path,
		});
	});
}

/** A layout script run by the open canvas (layout_canvas), printed as it answers. */
async function layout(c: Canvas, script: string) {
	report(await c.h.call("layout_canvas", { canvasId: c.id, script }), {
		canvas: c.id,
		url: c.url,
		tool: "layout_canvas",
	});
}

/** `move <card> --to x,y | --right-of c | --left-of c | --below c | --above c [--gap 48]`: a layout_canvas script. */
export async function cmdMove(a: Args) {
	const rel = (["right-of", "left-of", "below", "above"] as const).find((k) => flag(a, k));
	const to = flag(a, "to");
	if (!a.pos[0] || (!rel && !to))
		throw new CliError("move <card> --to x,y | --right-of c | --left-of c | --below c | --above c", "INVALID_PARAM");
	const at = to ? /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(to) : undefined;
	if (to && !at) throw new CliError("--to x,y (top-left, canvas units)", "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const [id] = await cardIds(c, [a.pos[0]!]);
		const card = `node({ ids: ${JSON.stringify(id)} })`;
		if (at) return layout(c, `${card}.at(${Number(at[1])}, ${Number(at[2])})`);
		const [target] = await cardIds(c, [flag(a, rel!)!]);
		const method = { "right-of": "rightOf", "left-of": "leftOf", below: "below", above: "above" }[rel!];
		await layout(c, `${card}.${method}(node({ ids: ${JSON.stringify(target)} }), ${num(a, "gap") ?? 48})`);
	});
}

/** `arrange <cards…> --as row|column|grid [--cols n] [--gap 48]`, or `arrange <group>`: its cards laid out again. */
export async function cmdArrange(a: Args) {
	if (!a.pos.length)
		throw new CliError("arrange <card> <card> … --as row|column|grid  (or arrange <group>)", "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		if (a.pos.length === 1 && !flag(a, "as")) {
			// A group: its folder set to arrange its cards itself.
			const folder = await c.folder(a.pos[0]!);
			return report(await h.call("write", { canvasId: c.id, path: folder, layout: "auto" }), {
				canvas: c.id,
				url: c.url,
				tool: "write",
				path: folder,
			});
		}
		const as = flag(a, "as") ?? "row";
		if (!LAYOUTS[as]) throw new CliError(`--as takes ${Object.keys(LAYOUTS).join(", ")}.`, "INVALID_PARAM");
		await layout(c, layoutScript(await cardIds(c, a.pos), as, { gap: num(a, "gap"), columns: num(a, "cols") }));
	});
}

/** `group <cards…> --name "name"`: the cards moved into one folder (a group, made if new), in one move. */
export async function cmdGroup(a: Args) {
	if (!a.pos.length) throw new CliError('group <card> <card> … --name "name"', "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const from = await Promise.all(a.pos.map((name) => c.path(name)));
		const to = nameFromTitle(flag(a, "name") ?? "Group");
		report(await h.call("move", { canvasId: c.id, ...moveInto([...new Set(from)], to) }), {
			canvas: c.id,
			url: c.url,
			tool: "move",
			group: to,
		});
	});
}

/** `ungroup <group>`: its cards moved out to where the group is, in one move (the emptied group goes). */
export async function cmdUngroup(a: Args) {
	if (!a.pos[0]) throw new CliError("ungroup <group>", "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const folder = await c.folder(a.pos[0]!);
		const from = (await c.now()).files.filter((file) => parentOf(file.path) === folder).map((file) => file.path);
		if (!from.length) throw new CliError(`${folder} has no cards of its own to move out.`, "INVALID_PARAM");
		report(await h.call("move", { canvasId: c.id, ...moveInto(from, parentOf(folder)) }), {
			canvas: c.id,
			url: c.url,
			tool: "move",
			ungrouped: folder,
		});
	});
}

/**
 * A title with "/" in it, refused: "/" separates folders, so it reads as a path, and a card renamed to one stayed where it
 * was under a name with "／" in it (12-17: `rename "Shot 4.mp4" "Stage 3 · shots/Shot 4.mp4"` meant the group).
 * What to run instead is said, never guessed.
 */
function slashInTitle(ref: string, title: string): CliError {
	const group = title.slice(0, title.lastIndexOf("/")).trim();
	const into = `group "${ref}" --name "${group && !group.includes("/") ? group : "<group>"}"`;
	return new CliError(
		`A title can't hold "/": it separates folders, so "${title}" reads as a path. To put ${ref} in a group: ${into}. For a slash in the title itself, write "／".`,
		"INVALID_PARAM",
	);
}

/** `rename <card|group> "title"` (move: the same card, a new name), or `rename canvas "title"` (rename_canvas). */
export async function cmdRename(a: Args) {
	const title = a.pos.slice(1).join(" ").trim();
	if (!a.pos[0] || !title) throw new CliError('rename <card|group|canvas> "new title"', "INVALID_PARAM");
	if (a.pos[0] !== "canvas" && title.includes("/")) throw slashInTitle(a.pos[0], title);
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		if (a.pos[0] === "canvas") {
			if (await takes(h, "rename_canvas"))
				return report(await h.call("rename_canvas", { canvasId: c.id, title }), { tool: "rename_canvas" });
			// A server without rename_canvas yet (flowith.io until creater-agent's release with #474): the canvas's own row.
			await rest(h.ctx.api, `conversation?id=eq.${c.id}`, {
				method: "PATCH",
				json: { title },
				prefer: "return=minimal",
			});
			return out({ canvasId: c.id, title, url: c.url });
		}
		let from: string;
		let group = false;
		try {
			from = await c.path(a.pos[0]!);
		} catch (e) {
			if (!(e instanceof CliError && e.code === "NOT_FOUND")) throw e;
			from = await c.folder(a.pos[0]!).catch(() => {
				throw e;
			});
			group = true;
		}
		const to = inDir(parentOf(from), group ? nameFromTitle(title) : renamed(nameOf(from), title));
		if (to === from) return out({ canvas: c.id, path: to, unchanged: true });
		report(await h.call("move", { canvasId: c.id, from, to }), { canvas: c.id, url: c.url, tool: "move", path: to });
	});
}

/** `link <from> <to>` / `unlink <from> <to>`: `to` takes `from` as an input (write: its references), or no longer. */
export async function cmdLink(a: Args, remove: boolean) {
	if (!a.pos[0] || !a.pos[1])
		throw new CliError(`${remove ? "unlink" : "link"} <from card> <to card>`, "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const [from, to] = [await c.path(a.pos[0]!), await c.path(a.pos[1]!)];
		const now = await c.now();
		const toId = now.files.find((file) => file.path === to)?.id;
		const card = toId ? (await readCanvas(h.ctx.api, c.id)).find((x) => x.id === toId) : undefined;
		// The references it has now, as paths: the list is written whole.
		const has = (card?.references ?? [])
			.map((id) => now.files.find((file) => file.id === id)?.path)
			.filter((path): path is string => !!path);
		const references = remove ? has.filter((path) => path !== from) : [...new Set([...has, from])];
		if (remove && references.length === has.length)
			return out({ canvas: c.id, unchanged: true, note: `${to} doesn't take ${from}.` });
		report(await h.call("write", { canvasId: c.id, path: to, references }), {
			canvas: c.id,
			url: c.url,
			tool: "write",
			[remove ? "unlinked" : "linked"]: `${from} → ${to}`,
		});
	});
}

/** `copy <card>`: a copy of the card beside it (write: from). */
export async function cmdCopy(a: Args) {
	if (!a.pos[0]) throw new CliError("copy <card>", "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const from = await c.path(a.pos[0]!);
		const path = freeName(await c.now(), parentOf(from), nameOf(from));
		report(await h.call("write", { canvasId: c.id, path, from, expect: "none" }), {
			canvas: c.id,
			url: c.url,
			tool: "write",
			path,
			from,
		});
	});
}

/** `delete <card|group…>`: each deleted (delete), its versions kept: `call write '{"path": …, "from": "path@version"}'` brings it back. */
export async function cmdDelete(a: Args) {
	if (!a.pos.length) throw new CliError("delete <card|group> […]", "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const paths: string[] = [];
		for (const name of a.pos)
			paths.push(
				await c.path(name).catch(async (e) => {
					if (!(e instanceof CliError && e.code === "NOT_FOUND")) throw e;
					return c.folder(name).catch(() => {
						throw e;
					});
				}),
			);
		if (mode.dryRun)
			return dryRun(
				c,
				paths.map((path) => ({ tool: "delete", args: { path } })),
			);
		const deleted: Array<Record<string, unknown>> = [];
		for (const path of paths) {
			log(`Deleting ${path}…`);
			const answer = await h.call("delete", { canvasId: c.id, path });
			deleted.push({ path, ...entryOf(answer) });
			if (stopped(answer)) {
				process.exitCode = 1;
				if (answer.isError) log(messageOf(answer.answer) ?? "");
			}
		}
		out({ canvas: c.id, url: c.url, tool: "delete", deleted });
	});
}
