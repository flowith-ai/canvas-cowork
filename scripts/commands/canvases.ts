/** Finding, starting, choosing and opening canvases. */

import { type Args, has, num } from "../cli/args.ts";
import { canvasOf, context } from "../cli/context.ts";
import { mode, out } from "../cli/output.ts";
import { canvasUrl, createCanvas, listCanvases, resolveCanvas } from "../lib/desk.ts";
import { CliError } from "../lib/http.ts";
import { openUrl, saveSession } from "../lib/session.ts";

export async function cmdCanvases(a: Args) {
	const ctx = await context(a);
	const list = await listCanvases(ctx.api, ctx.userId, a.pos.join(" ") || undefined, num(a, "limit") ?? 20);
	if (mode.json)
		return out(list.map((c) => ({ id: c.id, title: c.title, updated: c.updated_at, url: canvasUrl(ctx.site, c.id) })));
	const active = ctx.session.canvas;
	for (const c of list)
		console.log(
			`${c.id === active ? "*" : " "} ${c.id.slice(0, 8)}  ${c.updated_at.slice(0, 16).replace("T", " ")}  ${c.title ?? "(untitled)"}`,
		);
	if (!list.length) console.log("No canvases.");
}

function browserHandoff(url: string) {
	return { url, preferredMode: "codex-internal-browser" };
}

export async function cmdNew(a: Args) {
	const ctx = await context(a);
	const title = a.pos.join(" ").trim() || "Untitled";
	const c = await createCanvas(ctx.api, ctx.userId, title);
	ctx.session.canvas = c.id;
	saveSession(ctx.session);
	const url = canvasUrl(ctx.site, c.id);
	const result = { canvas: c.id, title: c.title, url, active: true };
	if (has(a, "open")) {
		openUrl(url);
		return out(result);
	}
	out({ ...result, browserHandoff: browserHandoff(url) });
}

export async function cmdUse(a: Args) {
	const ctx = await context(a);
	const ref = a.pos.join(" ").trim();
	if (!ref) throw new CliError("use <canvas id, prefix, title or URL>", "INVALID_PARAM");
	const c = await resolveCanvas(ctx.api, ctx.userId, ref, ctx.site);
	ctx.session.canvas = c.id;
	saveSession(ctx.session);
	out({ canvas: c.id, title: c.title, url: canvasUrl(ctx.site, c.id), active: true });
}

export async function cmdOpen(a: Args) {
	const ctx = await context(a);
	const c = await canvasOf(ctx, a);
	const url = canvasUrl(ctx.site, c.id);
	if (has(a, "handoff")) return out({ canvas: c.id, title: c.title, url, browserHandoff: browserHandoff(url) });
	openUrl(url);
	out({ opened: url });
}
