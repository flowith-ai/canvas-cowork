/** Looking at a canvas: its cards as a list, one card in full, previews and downloads. */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Args, flag, has, num } from "../cli/args.ts";
import { canvasOf, context } from "../cli/context.ts";
import { mode, out } from "../cli/output.ts";
import { canvasUrl, type Card, findCard, readCanvas } from "../lib/desk.ts";
import { CliError } from "../lib/http.ts";
import { folderNow, rememberRead } from "../lib/folder-cards.ts";
import { download, fileFor } from "../lib/media.ts";

const STATUS_MARK: Record<string, string> = { finished: "✓", failed: "✗", running: "…", init: "…" };

function cardLine(c: Card, byId: Map<string, Card>, indent: string): string {
	const short = (id: string) => byId.get(id)?.ref ?? id.slice(0, 8);
	const bits: string[] = [`${indent}${c.kind.padEnd(6)} ${c.ref}`];
	if (c.title) bits.push(`"${c.title.length > 40 ? `${c.title.slice(0, 39)}…` : c.title}"`);
	if (c.model) bits.push(c.model);
	if (c.ratio && (c.kind === "image" || c.kind === "video")) bits.push(c.ratio);
	if (c.type === "22") bits.push("✗ no credits");
	else if (c.type === "25") bits.push("✗ needs a higher plan");
	else if (c.status && c.kind !== "group") bits.push(STATUS_MARK[c.status] ?? c.status);
	bits.push(`@${c.rect.x},${c.rect.y} ${c.rect.width}×${c.rect.height}`);
	const from = [...(c.madeFrom ?? []), ...(c.references ?? []), ...(c.follows ? [c.follows] : [])];
	if (from.length) bits.push(`← ${[...new Set(from)].map(short).join(",")}`);
	if (c.placedBy !== "you") bits.push(`(${c.placedBy === "flo" ? "Flo" : c.placedBy})`);
	const gist = (c.kind === "image" || c.kind === "video" || c.kind === "audio" ? c.prompt : c.text)
		?.replace(/\s+/g, " ")
		.trim();
	return `${bits.join("  ")}${gist ? `\n${indent}       ${gist.length > 110 ? `${gist.slice(0, 109)}…` : gist}` : ""}${c.status === "failed" && c.error ? `\n${indent}       error: ${c.error.slice(0, 160)}` : ""}`;
}

export async function cmdLook(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const all = await readCanvas(ctx.api, canvas.id);
	// look [words] [--kind image]: only the matching cards (and the groups holding them).
	const words = a.pos.join(" ").trim().toLowerCase();
	const kind = flag(a, "kind");
	const status = flag(a, "status");
	const by = flag(a, "by")?.toLowerCase();
	const matches = (c: Card) =>
		(!kind || c.kind === kind) &&
		(!status || (c.status === "init" ? "running" : c.status) === status) &&
		(!by || c.placedBy.toLowerCase() === by) &&
		(!words || [c.title, c.prompt, c.text, c.model, c.ref].some((v) => v?.toLowerCase().includes(words)));
	const hits = all.filter(matches);
	const hitIds = new Set(hits.map((c) => c.id));
	const parentIds = new Set(hits.map((c) => c.groupId));
	const included = all.filter(
		(c) => hitIds.has(c.id) || parentIds.has(c.id) || (!kind && !status && !by && c.groupId && hitIds.has(c.groupId)),
	);
	const byPosition = (a: Card, b: Card) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || a.id.localeCompare(b.id);
	const groupIds = new Set(included.filter((card) => card.kind === "group").map((card) => card.id));
	const membersByGroup = new Map<string, Card[]>();
	const top = included
		.filter((card) => {
			if (card.kind === "group" || !card.groupId || !groupIds.has(card.groupId)) return true;
			const members = membersByGroup.get(card.groupId) ?? [];
			members.push(card);
			membersByGroup.set(card.groupId, members);
			return false;
		})
		.sort(byPosition);
	const cards = top.flatMap((card) => [card, ...(membersByGroup.get(card.id) ?? []).sort(byPosition)]);
	if (mode.json) {
		return out({
			canvas: canvas.id,
			title: canvas.title,
			url: canvasUrl(ctx.site, canvas.id),
			cards: cards.map(({ row: _r, data: _d, ...c }) => ({
				...c,
				prompt: c.prompt?.slice(0, 400),
				text: c.text?.slice(0, 400),
			})),
		});
	}
	const byId = new Map(all.map((c) => [c.id, c]));
	const groups = cards.filter((c) => c.kind === "group");
	const perKind = new Map<string, number>();
	for (const c of cards) if (c.kind !== "group") perKind.set(c.kind, (perKind.get(c.kind) ?? 0) + 1);
	const counts = [...perKind].map(([kind, n]) => `${n} ${kind}`).join(", ");
	console.log(
		`Canvas "${canvas.title ?? "(untitled)"}" ${canvas.id}\n${canvasUrl(ctx.site, canvas.id)}\n${counts || "empty"}${groups.length ? `, ${groups.length} group${groups.length > 1 ? "s" : ""}` : ""}  (@x,y = top-left; ← = made from / uses)\n`,
	);
	// What a tidy-up should fix: top-level boxes that cover each other.
	const overlaps: string[] = [];
	for (let i = 0; i < top.length; i++)
		for (let j = i + 1; j < top.length; j++) {
			const [p, q] = [top[i]!.rect, top[j]!.rect];
			if (p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height)
				overlaps.push(`${top[i]!.ref}×${top[j]!.ref}`);
		}
	if (overlaps.length)
		console.log(
			`Overlapping: ${overlaps.slice(0, 12).join(", ")}${overlaps.length > 12 ? " …" : ""}  (tidy, arrange or move fixes it)\n`,
		);
	for (const c of top) {
		if (c.kind === "group") {
			const members = membersByGroup.get(c.id) ?? [];
			const total = all.filter((m) => m.groupId === c.id).length;
			console.log(
				`group  ${c.ref}  "${c.title ?? ""}"  ${total} cards  @${c.rect.x},${c.rect.y} ${c.rect.width}×${c.rect.height}`,
			);
			for (const m of members) console.log(cardLine(m, byId, "  "));
		} else console.log(cardLine(c, byId, ""));
	}
}

export async function cmdRead(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	if (!a.pos.length) throw new CliError("read <card> [card…]", "INVALID_PARAM");
	// The folder first, then the cards: what is noted as read is never newer than what is shown, so a later write of
	// these cards (write, rename, delete) is refused if anyone changed them after this read.
	const folder = await folderNow(ctx.api, canvas.id).catch(() => undefined);
	const cards = await readCanvas(ctx.api, canvas.id);
	const shown = a.pos.map((r) => findCard(cards, r));
	if (folder)
		await rememberRead(
			ctx.api,
			canvas.id,
			shown.map((c) => c.id),
			folder,
		);
	out(
		shown.map((c) => {
			const { row, data, ...rest } = c;
			return has(a, "full") ? { ...rest, data } : rest;
		}),
	);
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

export async function cmdSave(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const folder = await folderNow(ctx.api, canvas.id).catch(() => undefined);
	const cards = await readCanvas(ctx.api, canvas.id);
	if (!a.pos.length) throw new CliError("save <card…> [--out dir]", "INVALID_PARAM");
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
			saved.push({ ref: c.ref, ...(await download(c.url, path)) });
		} else saved.push({ ref: c.ref, skipped: "nothing to save yet" });
	}
	// A text saved whole was read: a later write of it expects it as it was then.
	if (folder)
		await rememberRead(
			ctx.api,
			canvas.id,
			a.pos
				.map((r) => findCard(cards, r))
				.filter((c) => c.text && !c.url)
				.map((c) => c.id),
			folder,
		);
	out({ saved });
}
