/**
 * The models there are. Signed in: the hosted `list_models`, the server's own list (each model's price and whether the
 * user's credits pay for it, the verdict a call of it gets); signed out, or a server from before it: the canvas's
 * catalogue, with no verdict. `models <id>` is one model's full limits from the catalogue (ratios, sizes, durations).
 */

import { type Args, flag, has } from "../cli/args.ts";
import { canvasOf, context } from "../cli/context.ts";
import { log, mode, out } from "../cli/output.ts";
import { defaultModel, fetchCatalog, type Kind, modelLine, modelsOf } from "../lib/catalog.ts";
import { CliError } from "../lib/http.ts";
import { mcpUrlFor, siteUrl, workerFor } from "../lib/session.ts";
import { ratesSaid, type SecondRates } from "../lib/video-cost.ts";
import { hosted, messageOf, takes } from "./hosted.ts";

const KINDS: Kind[] = ["image", "video", "text", "audio"];
const isKind = (word: string): word is Kind => (KINDS as string[]).includes(word);

/** One model as list_models answers it (creater-agent creator-mcp-models.ts, pinned in the MCP contract). */
export interface ListedModel {
	kind: Kind;
	id: string;
	name: string;
	tier?: "advanced" | "standard";
	tools: string[];
	modes?: string[];
	default?: true;
	price?:
		| { per: "1k_tokens"; input: number; output: number; callAtMost?: number }
		| {
				per: "image" | "second" | "generation";
				credits: number;
				estimated?: true;
				/**
				 * A video's: its rate at each resolution it offers (`credits` and `resolution`: the cheapest, what it
				 * starts at). A server from before them gives `credits` alone, naming no resolution.
				 */
				resolution?: string;
				rates?: SecondRates["rates"];
		  };
	payable: boolean | null;
	reason?: string;
	/**
	 * The values its tools take; for an image model also what it offers besides words (per mode under byMode), and for
	 * an upscale model (tools upscale_image) its sizes (tiers) or scales.
	 */
	params?: Record<string, unknown> & {
		byMode?: Record<string, Record<string, unknown>>;
		upscale?: { tiers?: string[]; scales?: number[] };
	};
}

interface ModelList {
	models: ListedModel[];
	payer?: "self" | "team";
	note: string;
}

const round = (n: number) => (n >= 10 ? Math.round(n) : Math.round(n * 100) / 100);

export const priceOf = (price: ListedModel["price"]) => {
	if (!price) return "-";
	if (price.per === "1k_tokens")
		return `${round(price.input)}/${round(price.output)} per 1k in/out${price.callAtMost !== undefined ? `, ≤ ${Math.ceil(price.callAtMost)} a call` : ""}`;
	const about = price.estimated ? "~" : "";
	// A video with several resolutions starts at its cheapest; every one is on the line below (ratesOf).
	if (price.rates && price.rates.length > 1)
		return `from ${about}${round(price.credits)} per second${price.resolution ? ` at ${price.resolution}` : ""}`;
	if (price.rates?.length) return ratesSaid({ ...(price.estimated ? { estimated: true } : {}), rates: price.rates });
	return `${about}${round(price.credits)} per ${price.per}`;
};

/** A video's rate at each resolution, when it has several: the line under its row. */
export const ratesOf = (price: ListedModel["price"]) =>
	price && price.per !== "1k_tokens" && price.rates && price.rates.length > 1
		? ratesSaid({ ...(price.estimated ? { estimated: true } : {}), rates: price.rates })
		: "";

/**
 * What an image model offers besides words (list_models' params, shared or in any mode), in a few words: an SVG, a
 * transparent background, a web search, a mask, a clip or a PDF as context; an upscale model's sizes.
 */
export function offersOf(m: ListedModel): string {
	const all = [m.params ?? {}, ...Object.values(m.params?.byMode ?? {})];
	const list = (key: string) => all.flatMap((p) => (Array.isArray(p[key]) ? (p[key] as unknown[]) : []));
	const context = (kind: string) => all.some((p) => !!(p.contextFiles as Record<string, unknown> | undefined)?.[kind]);
	const upscale = m.params?.upscale;
	return [
		list("outputFormats").includes("svg") ? "svg" : "",
		list("backgrounds").includes("transparent") ? "transparent" : "",
		all.some((p) => p.webSearch === true) ? "web search" : "",
		all.some((p) => p.maskEdit === true) ? "mask" : "",
		context("video") ? "video context" : "",
		context("pdf") ? "pdf context" : "",
		upscale?.tiers?.length ? `upscale ${upscale.tiers.join("/")}` : "",
		upscale?.scales?.length ? `upscale ${upscale.scales.map((n) => `${n}x`).join("/")}` : "",
	]
		.filter(Boolean)
		.join(", ");
}

const verdictOf = (m: ListedModel) =>
	m.payable === true ? "pays" : m.payable === false ? `not now${m.reason ? ` (${m.reason})` : ""}` : "?";

/** list_models' answer under this login, or undefined where there is none (signed out, no hosted tools, an older server). */
async function listed(a: Args, kind: Kind | undefined): Promise<ModelList | undefined> {
	const ctx = await context(a).catch(() => null);
	if (!ctx || !mcpUrlFor(ctx.site)) return undefined;
	return hosted(a, async (h) => {
		if (!(await takes(h, "list_models"))) return undefined;
		// A team's canvas is paid by its team: --canvas asks about that canvas's payer; none, the user's own credits.
		const canvasId = flag(a, "canvas") ? (await canvasOf(h.ctx, a)).id : undefined;
		const answer = await h.call("list_models", { ...(kind ? { kind } : {}), ...(canvasId ? { canvasId } : {}) });
		if (answer.isError) throw new CliError(messageOf(answer.answer) ?? "list_models refused.", "ERROR");
		return answer.answer as ModelList;
	});
}

export async function cmdModels(a: Args) {
	const kind = a.pos.find(isKind);
	const id = a.pos.find((p) => !isKind(p));
	if (!id) {
		const list = await listed(a, kind);
		if (list) return printListed(list, kind);
	}
	const ctx = await context(a).catch(() => null);
	// Not logged in: the worker the site's pages use (FLOWITH_URL, else the default site).
	const catalog = await fetchCatalog(ctx?.session.workerURL ?? workerFor(siteUrl()), { fresh: has(a, "fresh") });
	if (id) {
		const m = catalog[id] ?? Object.entries(catalog).find(([, v]) => v.title?.toLowerCase() === id.toLowerCase())?.[1];
		if (!m) throw new CliError(`No model "${id}".`, "INVALID_MODEL");
		const { logo: _l, icon: _i, descI18n: _d, titleI18n: _t, ...rest } = m as Record<string, unknown>;
		return out({ id, ...rest });
	}
	const kinds = kind ? [kind] : KINDS;
	const note = ctx
		? "This server has no list_models yet: the catalogue's models, without whether your credits pay for each."
		: "Signed out: the catalogue's models. `login` for whether your credits pay for each.";
	if (mode.json)
		return out({
			models: kinds.flatMap((k) => {
				const fallback = defaultModel(catalog, k);
				return modelsOf(catalog, k).map(([mid, m]) => ({
					kind: k,
					id: mid,
					name: m.title ?? mid,
					...(mid === fallback ? { default: true } : {}),
					payable: null,
				}));
			}),
			note,
		});
	for (const k of kinds) {
		console.log(`\n${k.toUpperCase()}  (default: ${defaultModel(catalog, k)})`);
		for (const [mid, m] of modelsOf(catalog, k)) console.log(`  ${modelLine(mid, m)}`);
	}
	console.log(`\n${note}\n\`models <id>\` for one model's full limits. 1 credit = $0.001.`);
}

function printListed(list: ModelList, kind: Kind | undefined) {
	if (mode.json) return out(list);
	for (const k of kind ? [kind] : KINDS) {
		const models = list.models.filter((m) => m.kind === k);
		if (!models.length) continue;
		console.log(`\n${k.toUpperCase()}`);
		for (const m of models) {
			const offers = offersOf(m);
			const rates = ratesOf(m.price);
			console.log(
				`  ${m.id.padEnd(30)} ${m.name.padEnd(24)} ${(m.tier ?? "").padEnd(8)} ${priceOf(m.price).padEnd(34)} ${verdictOf(m)}${m.default ? "  (default)" : ""}${rates ? `\n  ${"".padEnd(30)} rates: ${rates}` : ""}${offers ? `\n  ${"".padEnd(30)} offers: ${offers}` : ""}`,
			);
		}
	}
	if (list.payer === "team") log("The canvas's team pays.");
	console.log(`\n${list.note}\n\`models <id>\` for one model's full limits. 1 credit = $0.001.`);
}
