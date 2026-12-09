/** Looking at a canvas: its cards (list) and one card in full (read) through the hosted tools; previews and downloads here. */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Args, flag, has, num } from "../cli/args.ts";
import { canvasOf, context } from "../cli/context.ts";
import { mode, out } from "../cli/output.ts";
import { findCard, readCanvas } from "../lib/desk.ts";
import { CliError } from "../lib/http.ts";
import { layersOf, saveLayers } from "../lib/layers.ts";
import { download, fileFor } from "../lib/media.ts";
import { canvasFor, entryOf, hosted, report, stopped } from "./hosted.ts";

/** --status as list's state: still generating, or failed. */
const STATES: Record<string, string> = { running: "generating", generating: "generating", failed: "failed" };

/** `look [words] [--kind image] [--status running|failed] [--by codex]`: the canvas map, or the cards that match (list). */
export async function cmdLook(a: Args) {
	const status = flag(a, "status");
	if (status && !STATES[status]) throw new CliError("--status takes running or failed.", "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const words = a.pos.join(" ").trim();
		const args = {
			canvasId: c.id,
			...(words ? { match: words } : {}),
			...(flag(a, "kind") ? { kind: flag(a, "kind") } : {}),
			...(status ? { state: STATES[status] } : {}),
			...(flag(a, "by") ? { by: flag(a, "by") } : {}),
		};
		report(await h.call("list", args), { canvas: c.id, title: c.title, url: c.url, tool: "list" });
	});
}

/** `read <card…>`: each card in full (read): its provenance, text or media, and pictures saved to look at. */
export async function cmdRead(a: Args) {
	if (!a.pos.length) throw new CliError("read <card> [card…]", "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const paths: string[] = [];
		for (const name of a.pos) paths.push(await c.path(name));
		const answers = [];
		for (const path of paths) answers.push(await h.call("read", { canvasId: c.id, path }));
		if (answers.length === 1) return report(answers[0]!, { canvas: c.id, url: c.url, tool: "read", path: paths[0] });
		if (!mode.json && answers.every((x) => typeof x.answer === "string" && !x.isError))
			return void process.stdout.write(
				`${answers.map((x) => `${x.answer}${x.pictures ? `\nPictures: ${x.pictures.join(" ")}` : ""}`).join("\n\n---\n\n")}\n`,
			);
		out({ canvas: c.id, url: c.url, tool: "read", cards: answers.map((x, i) => ({ path: paths[i], ...entryOf(x) })) });
		if (answers.some(stopped)) process.exitCode = 1;
	});
}

/** Downloads previews (or originals with --full) so the agent can look at them. */
export async function cmdShots(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const chosen = a.pos.length
		? a.pos.map((r) => findCard(cards, r))
		: cards.filter((c) => (c.kind === "image" || c.kind === "video") && c.url).slice(-(num(a, "last") ?? 12));
	const dir = flag(a, "out") ?? join(tmpdir(), "flowith-shots", canvas.id.slice(0, 8));
	mkdirSync(dir, { recursive: true });
	const files = await Promise.all(
		chosen.map(async (c) => {
			const src = has(a, "full") ? c.url : (c.preview ?? (c.kind === "image" ? c.url : undefined));
			if (!src) {
				return {
					ref: c.ref,
					kind: c.kind,
					skipped: c.kind === "video" ? "no preview frame yet; use --full for the clip" : "no media",
				};
			}
			const path = fileFor(
				dir,
				c.ref,
				c.title,
				src,
				c.kind === "video" && !has(a, "full") ? "jpg" : c.kind === "video" ? "mp4" : "png",
			);
			try {
				await download(src, path);
				// A cut-out keeps its background colours under full transparency; most viewers draw them anyway.
				const head = readFileSync(path).subarray(0, 26);
				const alpha = head.length > 25 && head.readUInt32BE(0) === 0x89504e47 && (head[25] === 6 || head[25] === 4);
				return {
					ref: c.ref,
					kind: c.kind,
					title: c.title,
					file: path,
					...(alpha ? { note: "PNG with transparency: transparent areas may still show colour in a viewer" } : {}),
				};
			} catch (e) {
				return { ref: c.ref, kind: c.kind, error: (e as Error).message };
			}
		}),
	);
	out({ dir, files, hint: "Open each file to see it (your Read tool shows images)." });
}

/**
 * `save <card…> [--out dir] [--layers]`: each card's original (or text) downloaded; with --layers, a layered picture's
 * layers too, into a folder beside it with layers.json (where each sits), to recompose in code.
 */
export async function cmdSave(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	if (!a.pos.length) throw new CliError("save <card…> [--out dir] [--layers]", "INVALID_PARAM");
	const dir = flag(a, "out") ?? ".";
	const saved: Array<Record<string, unknown>> = [];
	for (const r of a.pos) {
		const c = findCard(cards, r);
		if (c.text && !c.url) {
			const path = fileFor(dir, c.ref, c.title, "x.md", "md");
			mkdirSync(dir, { recursive: true });
			writeFileSync(path, c.text);
			saved.push({ ref: c.ref, file: path });
		} else if (c.url) {
			const path = fileFor(dir, c.ref, c.title, c.url, c.kind === "video" ? "mp4" : c.kind === "audio" ? "mp3" : "png");
			const file = await download(c.url, path);
			const doc = c.kind === "image" ? layersOf(c.data) : undefined;
			if (has(a, "layers") && doc) {
				const layers = await saveLayers(doc, path.replace(/\.[^.]+$/, "-layers"), {
					ref: c.ref,
					title: c.title,
					picture: path,
				});
				saved.push({ ref: c.ref, ...file, layers });
			} else if (has(a, "layers")) {
				process.exitCode = 1;
				saved.push({
					ref: c.ref,
					...file,
					layers: null,
					note: `${c.ref} keeps no layers: \`layers ${c.ref}\` splits a picture into them, as one new card that keeps them (wait for it, then save that card).`,
				});
			} else
				saved.push({
					ref: c.ref,
					...file,
					...(doc ? { note: `It keeps ${doc.layers.length} layers: --layers downloads them.` } : {}),
				});
		} else saved.push({ ref: c.ref, skipped: "nothing to save yet" });
	}
	out({ saved });
}
