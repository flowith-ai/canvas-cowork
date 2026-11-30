/** The models the canvas offers, live from its catalogue. */

import { type Args, has } from "../cli/args.ts";
import { context } from "../cli/context.ts";
import { mode, out } from "../cli/output.ts";
import { defaultModel, fetchCatalog, type Kind, modelLine, modelsOf } from "../lib/catalog.ts";
import { CliError } from "../lib/http.ts";
import { siteUrl, workerFor } from "../lib/session.ts";

export async function cmdModels(a: Args) {
	const ctx = await context(a).catch(() => null);
	// Not logged in: the worker the site's pages use (FLOWITH_URL, else the default site).
	const catalog = await fetchCatalog(ctx?.session.workerURL ?? workerFor(siteUrl()), { fresh: has(a, "fresh") });
	const kinds = (
		a.pos[0] && ["image", "video", "text", "audio"].includes(a.pos[0])
			? [a.pos[0]]
			: ["image", "video", "text", "audio"]
	) as Kind[];
	const id = a.pos.find((p) => !["image", "video", "text", "audio"].includes(p));
	if (id) {
		const m = catalog[id] ?? Object.entries(catalog).find(([, v]) => v.title?.toLowerCase() === id.toLowerCase())?.[1];
		if (!m) throw new CliError(`No model "${id}".`, "INVALID_MODEL");
		const { logo: _l, icon: _i, descI18n: _d, titleI18n: _t, ...rest } = m as Record<string, unknown>;
		return out({ id, ...rest });
	}
	if (mode.json) return out(Object.fromEntries(kinds.map((k) => [k, modelsOf(catalog, k).map(([mid]) => mid)])));
	for (const k of kinds) {
		console.log(`\n${k.toUpperCase()}  (default: ${defaultModel(catalog, k === "audio" ? "audio" : k)})`);
		for (const [mid, m] of modelsOf(catalog, k)) console.log(`  ${modelLine(mid, m)}`);
	}
	console.log("\n`models <id>` for one model's full limits. 1 credit = $0.001.");
}
