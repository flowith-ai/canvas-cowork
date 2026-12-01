/** Placing and organising cards: adding files and notes, moving, arranging, grouping, linking, copying and deleting. */

import { readFileSync } from "node:fs";
import { type Args, flag, num } from "../cli/args.ts";
import { anchorOf, canvasOf, claimedNotSent, context, finish, intoOf, waitAndReport } from "../cli/context.ts";
import { agentName, log, mode, out } from "../cli/output.ts";
import { type Card, cardsFrom, findCard, readCanvas } from "../lib/desk.ts";
import { folderAgent } from "../lib/folder.ts";
import {
	commitChanges,
	type FolderChange,
	type FolderFile,
	FolderRefusal,
	fileOfCard,
	filesUnder,
	folderNow,
	folderOfGroup,
	freeName,
	moveChanges,
	nameFromTitle,
	nameOf,
	putContent,
	remember,
	renamed,
	seenOf,
	seenOr,
	sha256,
	taken,
} from "../lib/folder-cards.ts";
import { resultOf, titleFrom } from "../lib/generate.ts";
import { CliError } from "../lib/http.ts";
import { toUrl } from "../lib/media.ts";
import { CANVAS_NODE_GAP, groupLayout, isClear, placeSingle } from "../lib/placement.ts";
import {
	anchorRect,
	arrangePoints,
	cardSize,
	deleteCards,
	type Layout,
	link,
	moveTo,
	nearestFree,
	type NewCard,
	obstaclesOf,
	patch,
	placeCards,
	rename,
	settled,
} from "../lib/write.ts";

/** The name this agent writes under in the folder's history (as `sync` does): claude-code, codex… */
const folderAgentOf = (a: Args) => folderAgent(agentName(a) === "other" ? "local" : agentName(a));

/** A card's file in the folder, or why it has none. */
function cardFile(now: Awaited<ReturnType<typeof folderNow>>, card: Card): FolderFile {
	const file = fileOfCard(now, card.id);
	if (!file)
		throw new CliError(
			`${card.ref} isn't a file in the canvas folder (yet): \`look\` and try again in a moment.`,
			"NOT_FOUND",
		);
	return file;
}

export async function cmdAdd(a: Args) {
	if (!a.pos.length) throw new CliError("add <file|url> […]", "INVALID_PARAM");
	if (mode.dryRun) return out({ add: a.pos, note: "Nothing uploaded or placed." });
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a, { create: "Imports" });
	const cards = await readCanvas(ctx.api, canvas.id);
	const items: NewCard[] = [];
	for (const input of a.pos) {
		const up = await toUrl(ctx.api, input, canvas.id);
		// Named like a file the user uploads in the canvas: the file name as it is.
		const title = flag(a, "title") ?? up.name;
		const common = {
			title,
			name: up.name,
			value: up.url,
			insert: true,
			mediaSource: "upload",
			uploadState: "ready",
			status: "finished",
		};
		if (up.media === "image") {
			const { remoteImageSize } = await import("../lib/media.ts");
			const size = await remoteImageSize(up.url);
			const ratio = size ? `${size.width}:${size.height}` : "1:1";
			items.push({
				kind: "image",
				size: cardSize("image", ratio),
				data: { ...common, isImage: true, mode: "image", aspect_ratio: ratio },
			});
		} else if (up.media === "video")
			items.push({
				kind: "video",
				size: cardSize("video", flag(a, "ratio") ?? "16:9"),
				data: { ...common, videoId: up.url, aspect_ratio: flag(a, "ratio") ?? "16:9" },
			});
		else if (up.media === "audio")
			items.push({ kind: "audio", size: cardSize("audio"), data: { ...common, audioUrl: up.url } });
		else throw new CliError(`${up.name}: add takes pictures, clips and sounds.`, "INVALID_PARAM");
		log(`Uploaded ${up.name}`);
	}
	const placed = await placeCards(ctx.api, canvas.id, cards, items, {
		anchor: anchorOf(a, cards, []),
		group: flag(a, "group"),
		into: intoOf(a, cards),
	});
	await finish(
		ctx,
		canvas.id,
		cardsFrom(placed.rows)
			.filter((c) => c.kind !== "group")
			.map(resultOf),
		placed.groupId ? { group: placed.groupId.slice(0, 8) } : {},
	);
}

export async function cmdNote(a: Args) {
	const text = a.pos.join(" ").trim() || (flag(a, "file") ? readFileSync(flag(a, "file")!, "utf8") : "");
	if (!text) throw new CliError('note "text" (or --file notes.md)', "INVALID_PARAM");
	if (mode.dryRun) return out({ note: text.slice(0, 200), chars: text.length });
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a, { create: titleFrom(text, 24) });
	const cards = await readCanvas(ctx.api, canvas.id);
	const into = intoOf(a, cards);
	if (into && into.kind !== "group")
		throw new CliError(`--into takes a group; ${into.ref} is a ${into.kind}.`, "INVALID_PARAM");
	// A new text file in the folder, in this agent's name: the canvas makes it a text card (in the group --into names).
	const now = await folderNow(ctx.api, canvas.id);
	const dir = into ? await folderOfGroup(ctx.api, canvas.id, now, cards, into) : "";
	if (dir === undefined)
		throw new CliError(`${into!.ref} has nothing in it the folder knows yet: try again in a moment.`, "NOT_FOUND");
	const path = freeName(now, dir, `${nameFromTitle(flag(a, "title") ?? titleFrom(text))}.md`);
	const content = await putContent(ctx.api, canvas.id, new TextEncoder().encode(text));
	const made = await commitChanges(ctx.api, canvas.id, {
		seq: now.seq,
		agent: folderAgentOf(a),
		message: `Write ${path}`,
		changes: [{ path, ...content, expect: null }],
	});
	const after = await readCanvas(ctx.api, canvas.id);
	const card = after.find((c) => c.id === made.ids[path]);
	if (!card)
		throw new CliError(
			`${path} was written (version ${made.seq}) but its card isn't on the canvas yet: \`look\`.`,
			"NOT_FOUND",
		);
	remember(ctx.api, canvas.id, { [card.id]: content.hash });
	// Beside the card --near names, when asked: where a card sits isn't the folder's, so it moves as a card does.
	const anchor = anchorOf(a, after, []);
	if (anchor && !card.groupId) {
		const rect = placeSingle(
			{ width: card.rect.width, height: card.rect.height },
			{ obstacles: obstaclesOf(after, [card.id]), anchor: anchorRect(after, anchor) },
		);
		await moveTo(ctx.api, [{ card, x: Math.round(rect.x), y: Math.round(rect.y) }]);
	}
	await finish(ctx, canvas.id, [resultOf(card)], { path });
}

export async function cmdWrite(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const card = findCard(cards, a.pos[0] ?? "");
	const text = a.pos.slice(1).join(" ").trim() || (flag(a, "file") ? readFileSync(flag(a, "file")!, "utf8") : "");
	if (!text) throw new CliError('write <text card> "new text" (or --file)', "INVALID_PARAM");
	if (card.kind !== "text" || card.status === "running")
		throw new CliError(`${card.ref} is not a finished text card.`, "INVALID_PARAM");
	// Its file, written over only as this agent read it: never over a change made since, nor without a read.
	const now = await folderNow(ctx.api, canvas.id);
	const file = cardFile(now, card);
	const read = seenOf(ctx.api, canvas.id)[card.id];
	if (read === undefined)
		throw new CliError(
			`${card.ref} (${file.path}) is on the canvas and you have not read it. Read it first (\`read ${card.ref}\`), then write.`,
			"NOT_READ",
			{ path: file.path },
		);
	if (read !== file.hash)
		throw new FolderRefusal(
			`${file.path} changed on the canvas after you read it: someone else saved a newer version. Read it again (\`read ${card.ref}\`), then make your change on what it says now.`,
			"CHANGED_SINCE_READ",
			{ path: file.path },
			409,
		);
	const bytes = new TextEncoder().encode(text);
	if (sha256(bytes) === file.hash)
		return out({ written: card.ref, path: file.path, chars: text.length, unchanged: true });
	const content = await putContent(ctx.api, canvas.id, bytes);
	const done = await commitChanges(ctx.api, canvas.id, {
		seq: now.seq,
		agent: folderAgentOf(a),
		message: `Write ${file.path}`,
		changes: [{ path: file.path, ...content, expect: read }],
	});
	remember(ctx.api, canvas.id, { [card.id]: content.hash });
	out({ written: card.ref, path: file.path, chars: text.length, version: done.seq });
}

export async function cmdMove(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const card = findCard(cards, a.pos[0] ?? "");
	const to = flag(a, "to");
	const gap = num(a, "gap") ?? CANVAS_NODE_GAP;
	let x: number;
	let y: number;
	if (to) {
		const m = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(to);
		if (!m) throw new CliError("--to x,y (top-left, canvas units)", "INVALID_PARAM");
		x = Number(m[1]);
		y = Number(m[2]);
	} else {
		const rel = (["right-of", "left-of", "below", "above"] as const).find((k) => flag(a, k));
		if (!rel)
			throw new CliError("move <card> --to x,y | --right-of c | --left-of c | --below c | --above c", "INVALID_PARAM");
		const t = findCard(cards, flag(a, rel)!).rect;
		x = rel === "right-of" ? t.x + t.width + gap : rel === "left-of" ? t.x - card.rect.width - gap : t.x;
		y = rel === "below" ? t.y + t.height + gap : rel === "above" ? t.y - card.rect.height - gap : t.y;
	}
	await moveTo(ctx.api, [{ card, x: Math.round(x), y: Math.round(y) }]);
	out({ moved: card.ref, to: { x: Math.round(x), y: Math.round(y) } });
}

export async function cmdArrange(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const chosen = a.pos.map((r) => findCard(cards, r));
	if (chosen.length === 1 && chosen[0]!.kind === "group") {
		// Lay a group's cards out again on its grid (as Flo's groups are), in reading order.
		const group = chosen[0]!;
		const members = cards
			.filter((c) => c.groupId === group.id)
			.sort((p, q) => p.rect.y - q.rect.y || p.rect.x - q.rect.x);
		const layout = groupLayout(members.map((m) => ({ width: m.rect.width, height: m.rect.height })));
		// The frame keeps its corner unless its new size would cover a card; then it moves to the nearest free place.
		const others = obstaclesOf(cards, [group.id, ...members.map((m) => m.id)]);
		let corner = { x: group.rect.x, y: group.rect.y };
		if (!isClear({ ...corner, width: layout.width, height: layout.height }, others))
			corner = nearestFree({ width: layout.width, height: layout.height }, corner, others);
		await Promise.all(
			members.map((m, i) =>
				patch(ctx.api, m, {
					position: { x: Math.round(layout.members[i]!.x + m.rect.width / 2), y: Math.round(layout.members[i]!.y) },
				}),
			),
		);
		await patch(ctx.api, group, {
			position: { x: Math.round(corner.x + layout.width / 2), y: corner.y },
			width: layout.width,
			height: layout.height,
			data: { ...group.data, width: layout.width, height: layout.height },
		});
		return out({ arranged: group.ref, cards: members.map((m) => m.ref), size: `${layout.width}×${layout.height}` });
	}
	if (chosen.length < 2)
		throw new CliError("arrange <card> <card> … --as row|column|grid  (or arrange <group>)", "INVALID_PARAM");
	const layout = (flag(a, "as") ?? "row") as Layout;
	if (!["row", "column", "grid"].includes(layout)) throw new CliError("--as row | column | grid", "INVALID_PARAM");
	let points = arrangePoints(chosen, layout, num(a, "gap") ?? CANVAS_NODE_GAP, num(a, "cols"));
	// The lined-up block keeps clear of everything else: if it would cover a card, it moves as a whole to the nearest free place.
	const box = {
		x: Math.min(...points.map((p) => p.x)),
		y: Math.min(...points.map((p) => p.y)),
		width: Math.max(...points.map((p, i) => p.x + chosen[i]!.rect.width)) - Math.min(...points.map((p) => p.x)),
		height: Math.max(...points.map((p, i) => p.y + chosen[i]!.rect.height)) - Math.min(...points.map((p) => p.y)),
	};
	const others = obstaclesOf(
		cards,
		chosen.map((c) => c.id),
	);
	if (!isClear(box, others)) {
		const free = nearestFree({ width: box.width, height: box.height }, box, others);
		points = points.map((p) => ({ x: p.x + free.x - box.x, y: p.y + free.y - box.y }));
	}
	await moveTo(
		ctx.api,
		chosen.map((card, i) => ({ card, ...points[i]! })),
	);
	out({ arranged: chosen.map((c) => c.ref), as: layout, at: { x: points[0]!.x, y: points[0]!.y } });
}

export async function cmdGroup(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const members = a.pos.map((r) => findCard(cards, r));
	if (members.length < 1) throw new CliError('group <card> <card> … --name "name"', "INVALID_PARAM");
	for (const c of members) {
		settled(c, "group");
		if (c.kind === "group") throw new CliError(`${c.ref} is a group; groups can't be nested.`, "INVALID_PARAM");
	}
	// Into the folder of that name (a group: made if new, joined if there): each card moves, the same card.
	const now = await folderNow(ctx.api, canvas.id);
	const dir = nameFromTitle(flag(a, "name") ?? "Group");
	const seen = seenOf(ctx.api, canvas.id);
	const pairs: Array<{ file: FolderFile; to: string }> = [];
	for (const card of members) {
		const file = cardFile(now, card);
		const to = `${dir}/${nameOf(file.path)}`;
		if (to === file.path) continue;
		if (
			taken(
				now,
				to,
				pairs.map((p) => p.to),
			)
		)
			throw new CliError(
				`${to} is already in the canvas folder: rename ${card.ref} first, or leave it out.`,
				"CONFLICT",
				{
					path: to,
				},
			);
		pairs.push({ file, to });
	}
	if (pairs.length)
		await commitChanges(ctx.api, canvas.id, {
			seq: now.seq,
			agent: folderAgentOf(a),
			message: `Move ${pairs.length} into ${dir}/`,
			changes: moveChanges(pairs, seen),
		});
	const after = await readCanvas(ctx.api, canvas.id);
	const groupId = after.find((c) => c.id === members[0]!.id)?.groupId;
	out({ group: groupId?.slice(0, 8) ?? null, folder: `${dir}/`, cards: members.map((m) => m.ref) });
}

export async function cmdUngroup(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const group = findCard(cards, a.pos[0] ?? "");
	if (group.kind !== "group") throw new CliError(`${group.ref} is not a group.`, "INVALID_PARAM");
	const members = cards.filter((c) => c.groupId === group.id);
	for (const c of members) settled(c, "ungroup");
	const now = await folderNow(ctx.api, canvas.id);
	const dir = await folderOfGroup(ctx.api, canvas.id, now, cards, group);
	if (dir === undefined) {
		// Nothing in it the folder holds: only its empty frame goes.
		await deleteCards(ctx.api, canvas.id, [group.id]);
		return out({ ungrouped: [] });
	}
	// Its files move up into the folder holding it, each the same card; the emptied group goes with its folder.
	const up = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
	const pairs: Array<{ file: FolderFile; to: string }> = [];
	for (const file of filesUnder(now, dir)) {
		const to = `${up ? `${up}/` : ""}${file.path.slice(dir.length + 1)}`;
		if (
			taken(
				now,
				to,
				pairs.map((p) => p.to),
			)
		)
			throw new CliError(`${to} is already in the canvas folder: rename one of them first.`, "CONFLICT", { path: to });
		pairs.push({ file, to });
	}
	await commitChanges(ctx.api, canvas.id, {
		seq: now.seq,
		agent: folderAgentOf(a),
		message: `Move ${dir}/ out of its group`,
		changes: moveChanges(pairs, seenOf(ctx.api, canvas.id)),
	});
	out({ ungrouped: members.map((m) => m.id.slice(0, 8)) });
}

export async function cmdRename(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const title = a.pos.slice(1).join(" ").trim();
	if (!a.pos[0] || !title) throw new CliError('rename <card|canvas> "new title"', "INVALID_PARAM");
	if (a.pos[0] === "canvas") {
		const { rest } = await import("../lib/http.ts");
		await rest(ctx.api, `conversation?id=eq.${canvas.id}`, {
			method: "PATCH",
			json: { title },
			prefer: "return=minimal",
		});
		return out({ canvas: canvas.id, title });
	}
	const cards = await readCanvas(ctx.api, canvas.id);
	const card = findCard(cards, a.pos[0]);
	settled(card, "rename");
	// A card's title is its file's name, a group's its folder's: renamed by a move, the same card.
	const now = await folderNow(ctx.api, canvas.id);
	const from =
		card.kind === "group" ? await folderOfGroup(ctx.api, canvas.id, now, cards, card) : cardFile(now, card).path;
	if (from === undefined) {
		// An empty group isn't in the folder: its frame is renamed.
		await rename(ctx.api, card, title);
		return out({ renamed: card.ref, title });
	}
	const up = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
	const to = `${up ? `${up}/` : ""}${card.kind === "group" ? nameFromTitle(title) : renamed(nameOf(from), title)}`;
	if (to === from) return out({ renamed: card.ref, title, path: to, unchanged: true });
	if (to.toLowerCase() !== from.toLowerCase() && taken(now, to))
		throw new CliError(
			`${to} is already in the canvas folder: pick another title, or delete that one first.`,
			"CONFLICT",
			{
				path: to,
			},
		);
	const pairs =
		card.kind === "group"
			? filesUnder(now, from).map((file) => ({ file, to: `${to}${file.path.slice(from.length)}` }))
			: [{ file: cardFile(now, card), to }];
	try {
		const done = await commitChanges(ctx.api, canvas.id, {
			seq: now.seq,
			agent: folderAgentOf(a),
			message: `Move ${from} to ${to}`,
			changes: moveChanges(pairs, seenOf(ctx.api, canvas.id)),
		});
		out({ renamed: card.ref, title, path: to, version: done.seq });
	} catch (e) {
		// A card Flowith makes from its own state (a run's record) isn't renamed through its file: its card is.
		if (!(e instanceof FolderRefusal) || e.code !== "READ_ONLY") throw e;
		await rename(ctx.api, card, title);
		out({ renamed: card.ref, title });
	}
}

export async function cmdLink(a: Args, remove: boolean) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const [from, to] = [findCard(cards, a.pos[0] ?? ""), findCard(cards, a.pos[1] ?? "")];
	await link(ctx.api, to, from, remove);
	out({ [remove ? "unlinked" : "linked"]: `${from.ref} → ${to.ref}` });
}

export async function cmdCopy(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const src = findCard(cards, a.pos[0] ?? "");
	if (src.kind === "group") throw new CliError("copy takes a card, not a group.", "INVALID_PARAM");
	const { group_id: _g, creatorMedia: _c, ...data } = src.data;
	const rect = placeSingle(
		{ width: src.rect.width, height: src.rect.height },
		{ obstacles: obstaclesOf(cards), anchor: src.groupId ? cards.find((c) => c.id === src.groupId)?.rect : src.rect },
	);
	const { rest } = await import("../lib/http.ts");
	const id = crypto.randomUUID();
	await rest(ctx.api, "flow_node", {
		json: [
			{
				id,
				conv_id: canvas.id,
				type: src.type,
				p_id: canvas.id,
				c_ids: [],
				position: { x: Math.round(rect.x + rect.width / 2), y: rect.y },
				width: src.rect.width,
				height: src.rect.height,
				data: { ...data, timestamp: Math.floor(Date.now() / 1000).toString() },
			},
		],
		prefer: "return=minimal",
	});
	out({ copied: src.ref, card: id.slice(0, 8), id });
}

export async function cmdDelete(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const chosen = a.pos.map((r) => findCard(cards, r, { strict: true }));
	if (!chosen.length) throw new CliError("delete <card> […]", "INVALID_PARAM");
	if (mode.dryRun)
		return out({
			wouldDelete: chosen.map((c) => ({
				ref: c.ref,
				kind: c.kind,
				title: c.title,
				...(c.kind === "group" ? { withCards: cards.filter((m) => m.groupId === c.id).length } : {}),
			})),
		});
	// A group goes with its cards, as on the canvas.
	const ids = [
		...new Set(
			chosen.flatMap((c) =>
				c.kind === "group" ? [c.id, ...cards.filter((m) => m.groupId === c.id).map((m) => m.id)] : [c.id],
			),
		),
	];
	// A group whose every card goes would stay as an empty frame: it goes too.
	const gone = new Set(ids);
	for (const g of cards) {
		const members = cards.filter((m) => m.groupId === g.id);
		if (g.kind === "group" && !gone.has(g.id) && members.length && members.every((m) => gone.has(m.id))) ids.push(g.id);
	}
	// Their files go from the folder, each as this agent read it (or as it is now), in its name; a group's folder with
	// everything in it. Cards with no file of their own (a generating placeholder, a run's record) go as cards.
	const now = await folderNow(ctx.api, canvas.id);
	const seen = seenOf(ctx.api, canvas.id);
	const files = new Map<string, FolderFile>();
	const asCards: string[] = [];
	for (const id of ids) {
		const card = cards.find((c) => c.id === id)!;
		if (card.kind === "group") {
			const dir = await folderOfGroup(ctx.api, canvas.id, now, cards, card);
			if (dir === undefined) asCards.push(id);
			else for (const file of filesUnder(now, dir)) files.set(file.path, file);
			continue;
		}
		const file = fileOfCard(now, id);
		if (file) files.set(file.path, file);
		else asCards.push(id);
	}
	let pending = [...files.values()];
	while (pending.length) {
		const changes: FolderChange[] = pending.map((file) => ({
			path: file.path,
			delete: true,
			expect: seenOr(seen, file),
		}));
		try {
			await commitChanges(ctx.api, canvas.id, {
				seq: now.seq,
				agent: folderAgentOf(a),
				message: `Delete ${pending.length === 1 ? pending[0]!.path : `${pending.length} files`}`,
				changes,
			});
			break;
		} catch (e) {
			// A file Flowith makes from its card can't be deleted as a file: that card goes as a card, the rest as files.
			const path =
				e instanceof FolderRefusal && e.code === "READ_ONLY" ? (e.data as { path?: string }).path : undefined;
			const refused = pending.find((file) => file.path === path);
			if (!refused?.id) throw e;
			asCards.push(refused.id);
			pending = pending.filter((file) => file !== refused);
		}
	}
	if (asCards.length) await deleteCards(ctx.api, canvas.id, asCards);
	remember(ctx.api, canvas.id, Object.fromEntries(ids.map((id) => [id, null])));
	out({ deleted: ids.map((id) => id.slice(0, 8)) });
}

export async function cmdWait(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const chosen = a.pos.length
		? a.pos.map((r) => findCard(cards, r))
		: cards.filter((c) => c.status === "running" || c.status === "init");
	if (!chosen.length) return out({ canvas: canvas.id, cards: [], note: "Nothing is generating." });
	// A card claimed for a retry whose request never went would never finish: reported, not waited on.
	await waitAndReport(
		ctx,
		a,
		canvas.id,
		[...new Set(chosen.map((c) => c.id))],
		900,
		{},
		chosen.filter(claimedNotSent).map((c) => c.id),
	);
}
