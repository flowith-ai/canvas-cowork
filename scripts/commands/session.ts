/** Signing in and out, who is signed in, and the credits they have. */

import { type Args, flag, has } from "../cli/args.ts";
import { context } from "../cli/context.ts";
import { agentName, out } from "../cli/output.ts";
import { canvasUrl } from "../lib/desk.ts";
import { worker } from "../lib/http.ts";
import { forgetOldLogin, jwtClaims, login } from "../lib/session.ts";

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

/** One grant of credits, as the worker's `/user/credits` lists it. */
interface CreditGrant {
	sub_type?: string;
	remain_quota?: number | string;
	from_date?: string | null;
	to_date?: string | null;
	canceled?: boolean;
	policy_summary?: unknown;
}

export async function cmdCredits(a: Args) {
	const ctx = await context(a);
	const rows = await worker<CreditGrant[]>(ctx.api, "/user/credits");
	const now = Date.now();
	const live = (rows ?? []).filter(
		(r) =>
			!r.canceled && (!r.from_date || Date.parse(r.from_date) <= now) && (!r.to_date || Date.parse(r.to_date) > now),
	);
	// The balance Flowith shows: grants overdrawn by a run that cost more than they held go negative and count.
	const total = live.reduce((s, r) => s + (Number(r.remain_quota) || 0), 0);
	out({
		credits: Math.round(total * 100) / 100,
		note: "1 credit = $0.001. Some grants only cover certain model tiers; a negative grant is owed and comes off the rest.",
		grants: live
			.filter((r) => Number(r.remain_quota) !== 0)
			.map((r) => ({
				kind: r.sub_type,
				left: r.remain_quota,
				until: r.to_date?.slice(0, 10),
				...(r.policy_summary ? { limits: r.policy_summary } : {}),
			})),
	});
}
