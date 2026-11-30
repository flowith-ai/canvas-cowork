/** Running failed cards again without ever sending one twice, and what a run has spent. */

import { type Args, flag } from "../cli/args.ts";
import { canvasOf, context, sendFor, sendState, waitAndReport } from "../cli/context.ts";
import { log, mode, out } from "../cli/output.ts";
import { type Card, cardsFrom, fetchRowsById, findCard, readCanvas } from "../lib/desk.ts";
import { CliError, serverNow, worker } from "../lib/http.ts";
import {
	chargedSince,
	claimRetry,
	creditsOf,
	fingerprint,
	forgetSent,
	noteSent,
	releaseRetry,
	sentOf,
	SETTLE_MS,
	usageOf,
} from "../lib/ledger.ts";
import { claim } from "../lib/write.ts";

/** A request as stored on its card (for `retry`): without the ids and placement it gets when sent. */
export function requestTemplate(body: Record<string, unknown>) {
	const { nodeId: _n, convId: _c, parentNodeId: _p, position: _pos, ...rest } = body;
	return rest;
}

/**
 * Runs failed cards again in place. A card still generating, or finished, is never sent again (it would be charged
 * twice and the results would overwrite each other). One whose send got no answer is sent again only once it is clear
 * it never arrived: no charge began while it was sent, and it has stayed generating longer than such a run takes.
 *
 * Decided twice: on the first read, and again on a fresh read once this machine holds the cards (another retry may
 * have run them while the first read was on its way). Each card is then claimed in Flowith only if it is still exactly
 * as read, so a retry from another machine or tab that got there first wins and this one sends nothing.
 */
export async function cmdRetry(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const requestOf = (c: Card) =>
		c.data.agentRequest as { kind?: "image" | "video" | "text"; body?: Record<string, unknown> } | undefined;
	// Someone (the canvas page, another agent) claimed it for a run in the last two hours and it is running: not a failed
	// card, whatever its type (a credits card becomes a picture or clip again only once the worker takes the request).
	const claimedLive = (c: Card) =>
		(c.status === "running" || c.status === "init") &&
		serverNow() - Date.parse(String(c.data.agentAttemptAt ?? "")) < 2 * 3_600_000;
	const failed = (c: Card) => c.status === "failed" || ((c.type === "22" || c.type === "25") && !claimedLive(c));
	// Each card once, however often it is named (a ref and its title are the same card).
	const named = [...new Map(a.pos.map((r) => findCard(cards, r)).map((c) => [c.id, c])).values()];
	const candidates = named.length ? named : cards.filter(failed);
	// Checked before anything is sent: only cards carrying their own request run again.
	const chosen = candidates.filter((c) => requestOf(c)?.kind && requestOf(c)?.body);
	const skipped = candidates.filter((c) => !chosen.includes(c)).map((c) => c.ref);
	if (named.length && skipped.length)
		throw new CliError(
			`${skipped.join(", ")} weren't made by this CLI's generation, so their request isn't on the card. Use \`vary\` or make them again.`,
			"INVALID_PARAM",
		);
	if (!chosen.length)
		return out({
			canvas: canvas.id,
			note: skipped.length
				? `Nothing to retry here (${skipped.join(", ")} weren't made by this CLI).`
				: "Nothing failed.",
		});
	/** Why a card may not run again now, as read (its send record read now too); undefined when it may. */
	const whyNot = (card: Card, records: Awaited<ReturnType<typeof usageOf>>): CliError | undefined => {
		const req = requestOf(card);
		if (!req?.kind || !req.body)
			return new CliError(`${card.ref}'s request is no longer on the card.`, "INVALID_PARAM");
		if (failed(card)) return;
		if (card.status === "finished")
			return new CliError(
				`${card.ref} is finished; \`vary ${card.ref}\` makes another take beside it.`,
				"INVALID_PARAM",
			);
		const sent = sendState(card);
		// Claimed by this machine and never sent: it goes now.
		if (sent === "unsent") return;
		if (sent?.answer !== "lost") return new CliError(`${card.ref} is still generating: \`wait ${card.ref}\`.`, "BUSY");
		if (canvas.team)
			return new CliError(
				`No answer came back for ${card.ref}, and on a team canvas the team's charges can't be read to tell whether it arrived, so it isn't sent again. \`wait ${card.ref}\`; if it never finishes, delete it and make it again.`,
				"BUSY",
			);
		if (chargedSince(sent, records, serverNow()))
			return new CliError(
				`${card.ref} did reach Flowith (a ${sent.model} charge began on this canvas after it was sent): \`wait ${card.ref}\` for the result.`,
				"BUSY",
			);
		const left = sent.to + SETTLE_MS[req.kind] - serverNow();
		if (left > 0)
			return new CliError(
				`No charge for ${card.ref} so far, but it may still be on its way. \`wait ${card.ref}\`; if it is still generating in ${Math.ceil(left / 60_000)} min, retry then.`,
				"BUSY",
			);
	};
	const chargesFor = (list: Card[]) =>
		list.some((c) => !failed(c)) ? usageOf(ctx.api, canvas.id) : Promise.resolve([]);
	const first = await chargesFor(chosen);
	for (const card of chosen) {
		const why = whyNot(card, first);
		if (why) throw why;
	}
	if (mode.dryRun)
		return out({
			retry: chosen.map((c) => ({ ref: c.ref, kind: requestOf(c)!.kind, model: requestOf(c)!.body!.model })),
			...(skipped.length ? { skipped } : {}),
		});
	// Two retries of one card on this machine: the second finds it held.
	const claimed: string[] = [];
	const busy = chosen.find((c) => {
		if (!claimRetry(c.id)) return true;
		claimed.push(c.id);
		return false;
	});
	if (busy) {
		claimed.forEach(releaseRetry);
		throw new CliError(`${busy.ref} is being retried by another command: \`wait ${busy.ref}\`.`, "BUSY");
	}
	const ids: string[] = [];
	const lost: string[] = [];
	/** Cards not sent, each with why: they changed between the first read and now. */
	const notSent: CliError[] = [];
	/** What stopped the rest of the batch (a refusal, no answer to a claim, a login that ended); those sent are still reported. */
	let stopped: CliError | undefined;
	try {
		// The first read may be stale by now (another retry may have run these cards meanwhile): each card is decided
		// again on a fresh read, with its send record as it is now; one that changed is left out, the rest still go.
		const fresh = cardsFrom(
			await fetchRowsById(
				ctx.api,
				chosen.map((c) => c.id),
			),
		);
		for (const c of chosen)
			if (!fresh.some((f) => f.id === c.id))
				notSent.push(new CliError(`${c.ref} is no longer on the canvas.`, "NOT_FOUND"));
		const records = await chargesFor(fresh);
		for (const card of fresh) {
			const why = whyNot(card, records);
			if (why) {
				notSent.push(why);
				continue;
			}
			const req = requestOf(card)!;
			const {
				error: _e,
				error_type: _t,
				error_code: _c,
				request_id: _r,
				errorMessage: _m,
				creditFailureReason: _cr,
				creditFailureStage: _cs,
				creditFailureCode: _cc,
				httpCode: _h,
				attemptedModel: _a,
				...rest
			} = card.data;
			// A fresh retry mark: a retry elsewhere that read the card before this one can no longer claim it. With when it
			// was made (server time), so the canvas page tells this live run from a stale card and won't retry it on top.
			const data = {
				...rest,
				value: "",
				status: "running",
				agentAttempt: crypto.randomUUID(),
				agentAttemptAt: new Date(serverNow()).toISOString(),
				...(req.kind === "video" ? { videoId: null } : {}),
			};
			// A refusal may have turned it into the canvas's credits or upgrade card: back to the card it was.
			const type = card.type === "22" || card.type === "25" ? (req.kind === "video" ? "13" : "2") : card.type;
			// Written down before the claim, with its mark: if the claim's answer is lost, the next retry sees whether it
			// took (the card carries the mark, nothing sent: it goes at once) or not. Put back when it surely didn't happen.
			const before = sentOf([card.id])[0];
			const putBack = () => (before ? noteSent(before) : forgetSent(card.id));
			const at = serverNow();
			// The record before, as what it means now (a claim of its own read through), so a chain of lost claims stays short.
			const state = sendState(card, before);
			const prev = state === "unsent" ? { ...before!, prev: undefined } : state;
			noteSent({
				card: card.id,
				conv: canvas.id,
				model: String(req.body!.model),
				kind: req.kind!,
				from: at,
				to: at,
				answer: "claiming",
				attempt: data.agentAttempt,
				fingerprint: fingerprint(data),
				...(prev ? { prev } : {}),
			});
			let outcome: Awaited<ReturnType<typeof claim>>;
			try {
				outcome = await claim(ctx.api, card, { ...(type !== card.type ? { type } : {}), data });
			} catch (e) {
				// An answer (or none needed: the login ended before it went) means the claim surely didn't happen.
				if (e instanceof CliError && (e.status === undefined || e.status < 500)) {
					putBack();
					stopped = e;
					break;
				}
				// No answer: read the card back. Carrying this claim's mark, it took (nothing sent yet): go on. Otherwise it
				// hasn't taken (yet); the claiming record stays, so a late one is still sent once and never twice.
				const back = await fetchRowsById(ctx.api, [card.id])
					.then(cardsFrom)
					.catch(() => undefined);
				if (back?.[0]?.data.agentAttempt === data.agentAttempt) outcome = "done";
				else if (back) {
					notSent.push(
						new CliError(
							`No answer came back while claiming ${card.ref}, and the claim hasn't taken; nothing was sent. \`retry ${card.ref}\` again.`,
							"SERVER_ERROR",
						),
					);
					continue;
				} else {
					stopped = new CliError(
						`No answer came back while claiming ${card.ref} (${e instanceof Error ? e.message : String(e)}); nothing was sent. \`retry ${card.ref}\` again: it carries on from here.`,
						"SERVER_ERROR",
					);
					break;
				}
			}
			if (outcome !== "done") {
				putBack();
				if (outcome === "forbidden") {
					stopped = new CliError(
						`${card.ref} couldn't be changed: it isn't yours to edit on this canvas.`,
						"FORBIDDEN",
					);
					break;
				}
				notSent.push(
					outcome === "gone"
						? new CliError(`${card.ref} is no longer on the canvas.`, "NOT_FOUND")
						: outcome === "unchecked"
							? new CliError(
									`${card.ref} wasn't claimed, and reading it back to tell why failed; nothing was sent: retry it again.`,
									"SERVER_ERROR",
								)
							: new CliError(
									`${card.ref} changed since it was read (another retry, on another machine, ran it first; or its result came in).`,
									"BUSY",
								),
				);
				continue;
			}
			const body = {
				...req.body,
				nodeId: card.id,
				convId: canvas.id,
				...(req.kind === "video"
					? { parentNodeId: card.row.p_id ?? canvas.id, position: card.row.position ?? { x: 0, y: 0 }, rerun: true }
					: {}),
			};
			log(`Retrying ${card.ref} (${req.kind}, ${String(req.body!.model)})…`);
			try {
				if ((await sendFor(ctx, req.kind!, body, { id: card.id, createdAt: card.createdAt, type, data })) === "lost")
					lost.push(card.id);
				ids.push(card.id);
			} catch (e) {
				// Refused (and its card marked): the rest would most likely be refused too.
				stopped = e instanceof CliError ? e : new CliError(String(e), "SERVER_ERROR");
				break;
			}
		}
	} finally {
		claimed.forEach(releaseRetry);
	}
	if (!ids.length) {
		if (stopped) throw stopped;
		throw notSent.length === 1
			? notSent[0]!
			: new CliError(`Nothing was sent. ${notSent.map((e) => e.message).join(" ")}`, "BUSY");
	}
	await waitAndReport(
		ctx,
		a,
		canvas.id,
		ids,
		chosen.some((c) => c.kind === "video") ? 900 : 300,
		{
			...(notSent.length ? { notRetried: notSent.map((e) => e.message) } : {}),
			...(stopped ? { stopped: { error: stopped.code, message: stopped.message } } : {}),
		},
		lost,
	);
}

export async function cmdSpent(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const res = await worker<{
		data?: Array<{ model: string; tokens_used: number; billing_unit_price: number | null; created_at: string }>;
	}>(ctx.api, `/user/model-usage/group-records?groupIds=${canvas.id}`);
	const sinceArg = flag(a, "since");
	const since = sinceArg
		? Date.now() -
			(Number(sinceArg.replace(/[^0-9.]/g, "")) || 0) *
				(/h$/.test(sinceArg) ? 3_600_000 : /s$/.test(sinceArg) ? 1000 : 60_000)
		: 0;
	const rows = (res?.data ?? []).filter((r) => Date.parse(r.created_at) >= since);
	const byModel: Record<string, number> = {};
	for (const r of rows) byModel[r.model] = (byModel[r.model] ?? 0) + creditsOf(r);
	const total = Object.values(byModel).reduce((x, y) => x + y, 0);
	out({
		canvas: canvas.id,
		...(sinceArg ? { since: new Date(since).toISOString() } : {}),
		chargedCredits: Math.round(total * 100) / 100,
		byModel: Object.fromEntries(
			Object.entries(byModel)
				.sort((p, q) => q[1] - p[1])
				.map(([k, v]) => [k, Math.round(v * 100) / 100]),
		),
		note: "Everything charged on this canvas (by you, Flo, other tabs and agents), refunds included; 1 credit = $0.001.",
	});
}
