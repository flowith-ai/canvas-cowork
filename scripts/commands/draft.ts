/**
 * `video --draft` (and extending or editing a clip with Gemini Omni) as this CLI made clips before it went through
 * Flowith's hosted tools: the card placed on the canvas here and its generation sent to the worker. Kept only for a
 * server whose generate_video doesn't take `draft` yet (flowith.io until creater-agent's release with #474); delete
 * this file, with lib/generate.ts, write.ts, placement.ts, ledger.ts, video-cost.ts and reference-names.ts and their
 * tests, once agent.flowith.io lists generate_video with `draft`.
 */

import { type Args, flag, flags, has } from "../cli/args.ts";
import {
	anchorOf,
	canvasOf,
	catalogOf,
	context,
	intoOf,
	sendAll,
	toRef,
	toRefs,
	waitAndReport,
} from "../cli/context.ts";
import { log, mode, out } from "../cli/output.ts";
import { resolveModel } from "../lib/catalog.ts";
import { type Card, readCanvas } from "../lib/desk.ts";
import { hasHan, type Ref, titleFrom, videoCardData, type VideoJob, videoRequest } from "../lib/generate.ts";
import { CliError } from "../lib/http.ts";
import { videoPrice } from "../lib/video-cost.ts";
import { cardSize, placeCards } from "../lib/write.ts";

/** A request as a card keeps it to be run again: without the card, canvas and place it was sent for. */
function requestTemplate(body: Record<string, unknown>) {
	const { nodeId: _n, convId: _c, parentNodeId: _p, position: _pos, ...rest } = body;
	return rest;
}

async function prepare(a: Args, firstPrompt: string) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a, { create: titleFrom(firstPrompt, 24) });
	const [cards, catalog] = await Promise.all([
		canvas.created && mode.dryRun ? ([] as Card[]) : readCanvas(ctx.api, canvas.id),
		catalogOf(ctx),
	]);
	return { ctx, canvas, cards, catalog };
}

/** Said where a clip's price can't be known before it is made. */
const UNPRICED =
	"Unknown until it is made (it depends on a source clip's length the CLI can't read, or on what the provider measures). Ask the user before running it.";

export async function cmdVideoOnPage(a: Args) {
	let prompt = a.pos.join(" ").trim();
	const extend = flag(a, "extend");
	const editVideo = flag(a, "edit-video");
	const operation = extend ? "extend" : editVideo ? "edit" : undefined;
	if (!prompt && !operation && !flag(a, "first") && !flag(a, "from"))
		throw new CliError('video "prompt" [--first card|file] [--ref …]', "INVALID_PARAM");
	if (operation === "edit" && !prompt)
		throw new CliError('video --edit-video <clip> "what to change"', "INVALID_PARAM");
	const { ctx, canvas, cards, catalog } = await prepare(a, prompt || "Video");
	const clip = operation ? await toRef(ctx, canvas.id, cards, extend ?? editVideo!, mode.dryRun) : undefined;
	if (clip && clip.media !== "video") throw new CliError("--extend / --edit-video take a clip.", "INVALID_PARAM");
	// Extending or editing a clip: Seedance (the canvas's choice) or Gemini Omni, keeping the clip's own model when it is one.
	const own = clip?.card?.model && /^(seedance-2\.|gemini-omni)/.test(clip.card.model) ? clip.card.model : undefined;
	const { id: modelId, model } = resolveModel(catalog, "video", flag(a, "model") ?? own);
	let opRefs: Ref[] = [];
	let omniOperation: VideoJob["operation"];
	if (operation && clip) {
		if (modelId.startsWith("gemini-omni")) {
			omniOperation = operation;
			opRefs = [clip];
			if (!prompt) prompt = "Continue the shot naturally: same subject, light, camera and sound.";
		} else if (/^seedance-2\./.test(modelId)) {
			// The canvas's own Seedance extend / edit wording (frontend omni-video-operations.ts seedanceOperationPrompt).
			const zh = hasHan(prompt) || !prompt;
			const seconds = flag(a, "duration") ?? "5";
			const sound = zh
				? "声音：现场同期收音，纪录片质感，只有画面里人物的说话声和这个地方的自然声，不要背景音乐。"
				: "Sound design: raw location recording, documentary style — only the voices of the people on screen and the natural sounds of the place; the scene is otherwise silent.";
			prompt =
				operation === "extend"
					? zh
						? `把@video1作为同一个连续镜头延长 ${seconds} 秒，从它的最后一帧直接接着拍，主体、光线和机位都不变。${prompt || "动作自然地继续下去。"}\n${sound}`
						: `Extend @video1 as the same continuous shot for ${seconds} seconds, continuing straight from its last frame with the same subject, light and camera. ${prompt}\n${sound}`
					: zh
						? `修改@video1：${prompt.replace(/[。.！!？?\s]+$/u, "")}。@video1里其他的一切保持不变。`
						: `Edit @video1: ${prompt}. Keep everything else in @video1 the same.`;
			opRefs = [clip];
		} else
			throw new CliError("Extending or editing a clip works with Seedance 2.x or Gemini Omni models.", "INVALID_PARAM");
	}
	const firstIn = flag(a, "first") ?? flag(a, "from");
	const first = firstIn ? await toRef(ctx, canvas.id, cards, firstIn, mode.dryRun) : undefined;
	const last = flag(a, "last") ? await toRef(ctx, canvas.id, cards, flag(a, "last")!, mode.dryRun) : undefined;
	const refs = [...opRefs, ...(await toRefs(ctx, canvas.id, cards, flags(a, "ref"), mode.dryRun))];
	const job: VideoJob = {
		prompt,
		modelId,
		model,
		ratio:
			flag(a, "ratio") ??
			(clip?.card?.ratio && model.supportedAspectRatios?.includes(clip.card.ratio) ? clip.card.ratio : undefined),
		duration: flag(a, "duration"),
		resolution: flag(a, "resolution"),
		audio: has(a, "no-audio") ? false : has(a, "audio") ? true : undefined,
		draft: has(a, "draft"),
		first,
		last,
		refs,
		operation: omniOperation,
	};
	const anchor = anchorOf(a, cards, [...(first ? [first] : []), ...refs]);
	const preview = videoRequest(job, "00000000-0000-0000-0000-000000000000", canvas.id, canvas.id, { x: 0, y: 0 });
	// Source clips (references, or the clip extended / edited) and their lengths where their cards know them.
	const clips = [...(first ? [first] : []), ...(last ? [last] : []), ...refs].filter((r) => r.media === "video");
	const clipSeconds = clips.map((r) => Number(r.card?.data?.duration));
	const sources = clips.length
		? {
				count: clips.length,
				seconds: clipSeconds.every((n) => n > 0) ? clipSeconds.reduce((x, y) => x + y, 0) : undefined,
			}
		: undefined;
	const credits = await videoPrice(ctx.api, canvas.created ? undefined : canvas.id, preview.body, sources);
	if (has(a, "dry-run"))
		return out({
			model: modelId,
			estimatedCredits: credits ?? null,
			...(credits === undefined ? { estimateNote: UNPRICED } : {}),
			request: preview.body,
		});
	const title =
		flag(a, "title") ??
		(clip?.card && operation
			? `${clip.card.title ?? "Clip"} · ${operation === "extend" ? "extended" : "edited"}`
			: titleFrom(a.pos.join(" ").trim() || "Video"));
	const ratio =
		preview.params.aspect_ratio && !["adaptive", "auto"].includes(preview.params.aspect_ratio)
			? preview.params.aspect_ratio
			: "16:9";
	const placed = await placeCards(
		ctx.api,
		canvas.id,
		cards,
		// Named, or the worker names a finished clip by its prompt's first five characters.
		[
			{
				kind: "video",
				size: cardSize("video", ratio),
				data: {
					...videoCardData(job, title, preview.params, preview.audio),
					customTitle: title,
					agentRequest: { kind: "video", body: requestTemplate(preview.body) },
				},
			},
		],
		{ anchor, group: flag(a, "group"), into: intoOf(a, cards) },
	);
	const id = placed.ids[0]!;
	const row = placed.rows.find((r) => r.id === id)!;
	log(
		`Placed video card ${id.slice(0, 8)} (${modelId}, ${preview.params.duration ?? "?"} s, ~${credits ?? "?"} credits); generating…`,
	);
	const lost = await sendAll(ctx, placed, () => ({
		kind: "video",
		body: videoRequest(job, id, canvas.id, row.p_id ?? canvas.id, row.position ?? { x: 0, y: 0 }).body,
	}));
	await waitAndReport(
		ctx,
		a,
		canvas.id,
		[id],
		900,
		{ model: modelId, estimatedCredits: credits ?? null, ...(credits === undefined ? { estimateNote: UNPRICED } : {}) },
		lost,
	);
}
