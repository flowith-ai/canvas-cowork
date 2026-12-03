/** Finding, starting, choosing and opening canvases. */

import { type Args, has, num } from "../cli/args.ts";
import { canvasOf, context } from "../cli/context.ts";
import { mode, out } from "../cli/output.ts";
import { canvasUrl, resolveCanvas } from "../lib/desk.ts";
import { CliError } from "../lib/http.ts";
import { openUrl, saveSession } from "../lib/session.ts";
import { hosted, report } from "./hosted.ts";

/** `canvases [search] [--limit n]`: the user's canvases, most recently changed first (list_canvases); * marks the active one. */
export async function cmdCanvases(a: Args) {
	await hosted(a, async (h) => {
		const query = a.pos.join(" ").trim();
		const answer = await h.call("list_canvases", { ...(query ? { query } : {}), limit: num(a, "limit") ?? 20 });
		const list = (
			answer.answer as { canvases?: Array<{ canvasId?: string; title?: string; updatedAt?: string }> } | null
		)?.canvases;
		if (mode.json || answer.isError || !Array.isArray(list)) return report(answer, { tool: "list_canvases" });
		const active = h.ctx.session.canvas;
		for (const c of list)
			console.log(
				`${c.canvasId === active ? "*" : " "} ${(c.canvasId ?? "").slice(0, 8)}  ${(c.updatedAt ?? "").slice(0, 16).replace("T", " ")}  ${c.title ?? "(untitled)"}`,
			);
		if (!list.length) console.log("No canvases.");
	});
}

function browserHandoff(url: string) {
	return { url, preferredMode: "codex-internal-browser" };
}

/** `new "title" [--open]`: a new canvas (create_canvas), made the active one. */
export async function cmdNew(a: Args) {
	const title = a.pos.join(" ").trim() || "Untitled";
	await hosted(a, async (h) => {
		const made = await h.call("create_canvas", { title });
		const id = (made.answer as { canvasId?: unknown } | null)?.canvasId;
		if (made.isError || typeof id !== "string") return report(made, { tool: "create_canvas" });
		h.ctx.session.canvas = id;
		saveSession(h.ctx.session);
		const url = canvasUrl(h.ctx.site, id);
		const result = { canvas: id, title: (made.answer as { title?: string }).title ?? title, url, active: true };
		if (has(a, "open")) {
			openUrl(url);
			return out(result);
		}
		out({ ...result, browserHandoff: browserHandoff(url) });
	});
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
