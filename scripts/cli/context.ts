/**
 * What every command stands on: the signed-in account, the canvas it works on, its references, and how results are
 * sent, charged and reported.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { type Catalog, fetchCatalog } from "../lib/catalog.ts";
import {
	canvasUrl,
	type Card,
	cardsFrom,
	createCanvas,
	fetchRowsById,
	findCard,
	getCanvas,
	resolveCanvas,
} from "../lib/desk.ts";
import { failCard, type Ref, type Result, resultOf, send, titleFrom, waitFor } from "../lib/generate.ts";
import { type Api, CliError, serverNow, sleep } from "../lib/http.ts";
import { chargeOf, fingerprint, noteSent, type Sent, sentOf, usageOf } from "../lib/ledger.ts";
import { isUrl, mediaOf, toUrl } from "../lib/media.ts";
import { activeSession, apiOf, saveSession, type Session, userIdOf } from "../lib/session.ts";
import type { Placed } from "../lib/write.ts";
import { type Args, flag, has, num } from "./args.ts";
import { agentName, log, mode, out } from "./output.ts";

export interface Ctx {
	session: Session;
	api: Api;
	userId: string;
	site: string;
}

export async function context(a: Args): Promise<Ctx> {
	const session = await activeSession();
	return { session, api: apiOf(session, agentName(a)), userId: userIdOf(session), site: session.site };
}

/** The canvas a command works on: --canvas, $FLOWITH_CANVAS, or the active one. */
export async function canvasOf(
	ctx: Ctx,
	a: Args,
	opts: { create?: string } = {},
): Promise<{ id: string; title: string | null; created?: boolean; team?: boolean; teamId?: string }> {
	const ref = flag(a, "canvas") ?? process.env.FLOWITH_CANVAS;
	if (ref) {
		const found = await resolveCanvas(ctx.api, ctx.userId, ref, ctx.site);
		const c = found.team_id === undefined ? await getCanvas(ctx.api, found.id) : found;
		return { id: c.id, title: c.title, team: !!c.team_id, teamId: c.team_id ?? undefined };
	}
	if (ctx.session.canvas) {
		try {
			const c = await getCanvas(ctx.api, ctx.session.canvas);
			return { id: c.id, title: c.title, team: !!c.team_id, teamId: c.team_id ?? undefined };
		} catch (e) {
			if (!(e instanceof CliError && e.code === "NOT_FOUND")) throw e;
		}
	}
	if (opts.create !== undefined && mode.dryRun) return { id: "(a new canvas)", title: opts.create, created: true };
	if (opts.create !== undefined) {
		const c = await createCanvas(ctx.api, ctx.userId, opts.create || "Untitled");
		ctx.session.canvas = c.id;
		saveSession(ctx.session);
		log(`New canvas "${c.title}": ${canvasUrl(ctx.site, c.id)}`);
		return { id: c.id, title: c.title, created: true };
	}
	throw new CliError('No canvas chosen. `use <canvas>` an existing one, or `new "title"` to start one.', "NO_CANVAS");
}

export async function catalogOf(ctx: Ctx, fresh = false): Promise<Catalog> {
	return fetchCatalog(ctx.session.workerURL, { fresh });
}

/** --ref / --first values: a card ref on this canvas, a local file or a URL. */
export async function toRef(ctx: Ctx, convId: string, cards: Card[], input: string, dry = false): Promise<Ref> {
	if (!isUrl(input) && !existsSync(resolve(input))) {
		const card = findCard(cards, input);
		// A text card is read by text models (its words go in the request); media models refuse it by name.
		if (!card.url && card.text) return { url: "", name: card.title ?? card.ref, media: "file", card };
		if (!card.url) throw new CliError(`${card.ref} (${card.kind}) has no finished media to use yet.`, "INVALID_PARAM");
		const media =
			card.kind === "image" || card.kind === "video" || card.kind === "audio" ? card.kind : mediaOf(card.url);
		return { url: card.url, name: card.title ?? card.ref, media, card };
	}
	// A dry run uploads nothing: the file stands in for its URL.
	if (dry && !isUrl(input))
		return { url: `file://${resolve(input)}`, name: input.split("/").pop() ?? input, media: mediaOf(input) };
	const up = await toUrl(ctx.api, input, convId);
	if (!isUrl(input)) log(`Uploaded ${up.name}`);
	return up;
}

export async function toRefs(ctx: Ctx, convId: string, cards: Card[], inputs: string[], dry = false) {
	const refs: Ref[] = [];
	for (const i of inputs) refs.push(await toRef(ctx, convId, cards, i, dry));
	return refs;
}

export const timeoutOf = (a: Args, fallbackSec: number) => (num(a, "timeout") ?? fallbackSec) * 1000;

/**
 * Sends a placed card's generation and writes the send down (lib/ledger.ts). Refused (an answer under 500): the card
 * is marked as the canvas marks its own refusals. No answer (the connection failed, timed out or a gateway 5xx): the
 * card stays generating, since Flowith may have taken it; it is never marked failed, so nothing runs it twice.
 */
export async function sendFor(
	ctx: Ctx,
	kind: Sent["kind"],
	body: Record<string, unknown>,
	card: { id: string; createdAt: string; type: string; data: Record<string, unknown> },
): Promise<Sent["answer"]> {
	const from = serverNow();
	const sent = { card: card.id, conv: String(body.convId), model: String(body.model), kind, from };
	// Written down before it goes out: if this process is stopped mid-send, the card still reads as possibly taken.
	noteSent({ ...sent, to: from, answer: "lost" });
	try {
		await send(ctx.api, kind, body);
		noteSent({ ...sent, to: serverNow(), answer: "taken" });
		return "taken";
	} catch (e) {
		// An answer under 500, or none to give at all (the sign-in was ended, a bad request caught here): not taken.
		const refused = e instanceof CliError && (e.status === undefined || e.status < 500);
		noteSent({ ...sent, to: serverNow(), answer: refused ? "refused" : "lost" });
		if (!refused) return "lost";
		await failCard(ctx.api, { id: card.id, createdAt: card.createdAt, type: card.type }, card.data, e);
		throw e;
	}
}

/** Sends every placed card's generation. A refusal marks its card (and is thrown when it was the only one); the ids
 * whose answer was lost come back. */
export async function sendAll(
	ctx: Ctx,
	placed: Placed,
	request: (id: string) => { kind: Sent["kind"]; body: Record<string, unknown> },
): Promise<string[]> {
	const lost: string[] = [];
	await Promise.all(
		placed.ids.map(async (id) => {
			const row = placed.rows.find((r) => r.id === id)!;
			const { kind, body } = request(id);
			try {
				const answer = await sendFor(ctx, kind, body, {
					id,
					createdAt: row.created_at,
					type: row.type,
					data: (row.data as Record<string, unknown>) ?? {},
				});
				if (answer === "lost") lost.push(id);
			} catch (e) {
				if (placed.ids.length === 1) throw e;
			}
		}),
	);
	return lost;
}

/** What these cards' sends were charged, tied to their attempts (lib/ledger.ts); null with the reason when it can't be told. */
async function chargedFor(ctx: Ctx, convId: string, cards: Result[], team = false) {
	const generated = cards.filter((c) => c.kind === "image" || c.kind === "video" || c.kind === "text");
	if (!generated.length) return {};
	if (team)
		return {
			chargedCredits: null,
			chargedNote: "Unknown: on a team canvas the team's payer is charged, and only they see those records.",
		};
	// A refund of a failed run lands right after its card fails.
	await sleep(1500);
	try {
		const charge = chargeOf(sentOf(generated.map((c) => c.id)), await usageOf(ctx.api, convId), generated.length);
		return "credits" in charge
			? { chargedCredits: charge.credits }
			: { chargedCredits: null, chargedNote: `Unknown: ${charge.unknown}.` };
	} catch {
		return { chargedCredits: null, chargedNote: "Unknown: the canvas's charges couldn't be read." };
	}
}

export async function finish(
	ctx: Ctx,
	convId: string,
	results: Result[],
	extra: Record<string, unknown> = {},
	opts: { charged?: boolean; team?: boolean } = {},
) {
	const failed = results.filter((r) => r.status === "failed");
	const running = results.filter((r) => r.status === "running");
	const removed = results.filter((r) => r.status === "removed");
	const lost = running.filter((r) => r.code === "SENT_UNKNOWN");
	const unsent = running.filter((r) => r.code === "NOT_SENT");
	const halted = extra.stopped as { message?: string } | undefined;
	const charged = opts.charged && !running.length ? await chargedFor(ctx, convId, results, opts.team) : {};
	const stopped = failed.filter((r) => r.code === "NO_CREDITS" || r.code === "MODEL_LOCKED");
	const broken = failed.filter((r) => r.code !== "NO_CREDITS" && r.code !== "MODEL_LOCKED");
	const next = [
		...(stopped.length
			? [
					"Stop: not enough credits, or the plan doesn't include this model. Tell the user (https://flowith.io/pricing); don't retry or switch models unasked.",
				]
			: []),
		...(broken.length
			? [
					`Failed: ${broken.map((r) => `${r.ref} (${r.error ?? r.code})`).join("; ")}. Transient failures: \`retry <ref>\`; refusals: change the prompt or model.`,
				]
			: []),
		...(lost.length
			? [
					`No answer came back for ${lost.map((r) => r.ref).join(" ")}: Flowith may have taken it. \`wait ${lost.map((r) => r.ref).join(" ")}\` (it finishes if it was taken); \`retry\` checks the canvas's charges and only sends it again once it is clear it never arrived.`,
				]
			: []),
		...(unsent.length
			? [`Claimed for a retry but never sent: \`retry ${unsent.map((r) => r.ref).join(" ")}\` sends it.`]
			: []),
		...(running.length > lost.length + unsent.length
			? [
					`Still generating: \`wait ${running
						.filter((r) => !lost.includes(r) && !unsent.includes(r))
						.map((r) => r.ref)
						.join(" ")}\` later.`,
				]
			: []),
		...(halted?.message ? [`Stopped before the rest: ${halted.message}`] : []),
		...(removed.length
			? [`No longer on the canvas: ${removed.map((r) => r.ref).join(" ")}. Run \`look\` to see what is there now.`]
			: []),
	];
	out({
		canvas: convId,
		url: canvasUrl(ctx.site, convId),
		...extra,
		...charged,
		cards: results,
		...(next.length ? { next: next.join(" ") } : {}),
	});
	if (failed.length || lost.length || unsent.length || halted || removed.length) process.exitCode = 1;
}

/** Waits for the cards Flowith took and reports them all; a card whose send got no answer is reported, not waited on. */
export async function waitAndReport(
	ctx: Ctx,
	a: Args,
	convId: string,
	ids: string[],
	fallbackSec: number,
	extra: Record<string, unknown> = {},
	lostIds: string[] = [],
	charged = true,
) {
	const team = charged ? !!(await getCanvas(ctx.api, convId).catch(() => null))?.team_id : false;
	const taken = ids.filter((id) => !lostIds.includes(id));
	let last = -1;
	const waited =
		has(a, "no-wait") || !taken.length
			? cardsFrom(await fetchRowsById(ctx.api, taken)).map(resultOf)
			: await waitFor(ctx.api, taken, {
					timeoutMs: timeoutOf(a, fallbackSec),
					onTick: (done, total) => {
						if (done !== last) log(`${done}/${total} done`);
						last = done;
					},
				});
	const lost = lostIds.length
		? cardsFrom(await fetchRowsById(ctx.api, lostIds)).map((c) => ({
				...resultOf(c),
				...(c.status === "running" ? { code: claimedNotSent(c) ? "NOT_SENT" : "SENT_UNKNOWN" } : {}),
			}))
		: [];
	const byId = new Map([...waited, ...lost].map((r) => [r.id, r]));
	await finish(
		ctx,
		convId,
		ids.map((id) => byId.get(id)).filter((r): r is Result => !!r),
		extra,
		{ charged: charged && !has(a, "no-wait"), team },
	);
}

/** Where new cards go: beside --near/--from, else beside the first card reference. */
export function anchorOf(a: Args, cards: Card[], refs: Ref[]): Card | undefined {
	const near = flag(a, "near");
	if (near) return findCard(cards, near);
	return refs.find((r) => r.card)?.card;
}

export function intoOf(a: Args, cards: Card[]) {
	const into = flag(a, "into");
	return into ? findCard(cards, into) : undefined;
}

/**
 * What this machine's send record says about a card now. A claim for a retry whose answer was lost is read through:
 * it took and the card is untouched since (its mark, its data as the claim wrote it): "unsent", nothing went; it took
 * but the card changed since (it may have been run from the page): a send whose answer was lost, from the claim on; it
 * didn't take: what the record before it says.
 */
export function sendState(card: Card, record = sentOf([card.id])[0]): Sent | "unsent" | undefined {
	let s = record;
	while (s?.answer === "claiming") {
		if (s.attempt && card.data.agentAttempt === s.attempt)
			return s.fingerprint === fingerprint(card.data) ? "unsent" : { ...s, answer: "lost" };
		s = s.prev;
	}
	return s;
}

/** A card this machine claimed for a retry whose request never went. */
export const claimedNotSent = (card: Card) => sendState(card) === "unsent";

/** A finished text card holding given words, as the canvas marks text a person wrote (frontend user-text-node.ts): its footer names the author, not a model. */
export const noteData = (text: string, title?: string) => ({
	value: text,
	isImage: false,
	mode: "text",
	tag: { text: "User Upload" },
	status: "finished",
	title: title ?? titleFrom(text),
	...(title ? { customTitle: title } : {}),
});
