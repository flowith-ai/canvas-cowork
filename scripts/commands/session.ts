/** Signing in and out, who is signed in, and the credits they have. */

import { type Args, flag, has } from "../cli/args.ts";
import { canvasOf, context } from "../cli/context.ts";
import { agentName, out } from "../cli/output.ts";
import { canvasUrl } from "../lib/desk.ts";
import { worker } from "../lib/http.ts";
import { forgetOldLogin, jwtClaims, login } from "../lib/session.ts";
import { hosted, report } from "./hosted.ts";

export async function cmdLogin(a: Args) {
	const s = await login(agentName(a), (message) => process.stderr.write(`${message}\n`), {
		open: !has(a, "no-open"),
		site: flag(a, "site"),
		code: has(a, "code"),
	});
	const claims = jwtClaims(s.accessToken);
	// The previous canvas-cowork's login (a copy of the browser's sign-in) is no longer used.
	const oldLogin = forgetOldLogin();
	out({
		loggedIn: true,
		email: claims.email,
		site: s.site,
		worker: s.workerURL,
		canvas: s.canvas ?? null,
		signedInWith: s.oauthClientId ? "browser" : "code",
		...(oldLogin ? { removedOldLogin: "~/.flowith/bot-session.json" } : {}),
	});
}

export async function cmdWhoami(a: Args) {
	const ctx = await context(a);
	const claims = jwtClaims(ctx.session.accessToken);
	out({
		email: claims.email,
		userId: ctx.userId,
		site: ctx.site,
		worker: ctx.session.workerURL,
		agent: ctx.api.agent,
		canvas: ctx.session.canvas ? canvasUrl(ctx.site, ctx.session.canvas) : null,
		sessionExpires: claims.exp ? new Date(claims.exp * 1000).toISOString() : null,
		renews: Boolean(ctx.session.refreshToken),
	});
}

/** `credits`: the user's balance as their Flowith page shows it, their ask-above limit and open budgets (credits). */
export async function cmdCredits(a: Args) {
	await hosted(a, async (h) => report(await h.call("credits", {}), { tool: "credits" }));
}

/** A usage record's charge in credits (the worker keeps a thousandth of a credit per token unit). */
const creditsOf = (r: { tokens_used: number; billing_unit_price: number | null }) =>
	r.billing_unit_price != null ? (r.tokens_used * r.billing_unit_price) / 1000 : r.tokens_used / 1000;

/** `spent [--since 30m]`: what this canvas has been charged, by model (the worker's usage records). */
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
