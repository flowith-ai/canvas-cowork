/** Making cards: pictures, clips, text, voice and music, their variations and edits, and the canvas's image tools. */

import { type Args, flag, flags, has, num, parseArgs } from "../cli/args.ts";
import {
	anchorOf,
	canvasOf,
	catalogOf,
	context,
	finish,
	intoOf,
	noteData,
	sendAll,
	timeoutOf,
	toRef,
	toRefs,
	waitAndReport,
} from "../cli/context.ts";
import { log, mode, out } from "../cli/output.ts";
import { AUDIO_MODELS, atRate, estimateCredits, memberRates, resolveModel } from "../lib/catalog.ts";
import { type Card, cardsFrom, fetchRowsById, findCard, obj, readCanvas, str } from "../lib/desk.ts";
import {
	hasHan,
	imageCardData,
	type ImageJob,
	imageRequest,
	type Ref,
	resultOf,
	textCardData,
	type TextJob,
	textRequest,
	titleFrom,
	videoCardData,
	type VideoJob,
	videoRequest,
} from "../lib/generate.ts";
import { CliError } from "../lib/http.ts";
import { cutout, expand, makeSound, upscaleImage, upscaleVideo } from "../lib/tools.ts";
import { videoPrice } from "../lib/video-cost.ts";
import { cardSize, type NewCard, placeCards } from "../lib/write.ts";
import { requestTemplate } from "./retry.ts";

async function prepare(a: Args, firstPrompt: string) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a, { create: titleFrom(firstPrompt, 24) });
	const [cards, catalog] = await Promise.all([
		canvas.created && mode.dryRun ? ([] as Card[]) : readCanvas(ctx.api, canvas.id),
		catalogOf(ctx),
	]);
	return { ctx, canvas, cards, catalog };
}

export async function cmdImage(a: Args, base?: { source: Card }) {
	// edit <card> "change A" "change B": one new picture per change, all from the same card.
	const prompts = (base ? a.pos.slice(1) : a.pos).map((p) => p.trim()).filter(Boolean);
	if (!prompts.length || !prompts[0])
		throw new CliError(base ? 'edit <card> "what to change"' : 'image "prompt" ["prompt" …]', "INVALID_PARAM");
	const { ctx, canvas, cards, catalog } = await prepare(a, prompts[0]!);
	// --model a,b,c: the same prompt on several models (a comparison), one card each.
	const wanted = flags(a, "model");
	const models = (wanted.length ? wanted : [undefined]).map((w) => resolveModel(catalog, "image", w));
	const modelId = models.map((m) => m.id).join(", ");
	// Asked alongside the references: what this canvas's payer pays on each model (their member discounts).
	const rates = memberRates(ctx.api, canvas.teamId);
	const extraRefs = await toRefs(ctx, canvas.id, cards, flags(a, "ref"), mode.dryRun);
	const sourceRef: Ref[] = base
		? [{ url: base.source.url!, name: base.source.title ?? base.source.ref, media: "image", card: base.source }]
		: [];
	const refs = [...sourceRef, ...extraRefs];
	const n = Math.max(1, Math.min(8, num(a, "n") ?? 1));
	const jobs: ImageJob[] = prompts.flatMap((p) =>
		models.flatMap(({ id, model }) =>
			Array.from({ length: n }, () => ({
				prompt: p,
				modelId: id,
				model,
				ratio: flag(a, "ratio") ?? (base ? base.source.ratio : undefined),
				size: flag(a, "size"),
				quality: flag(a, "quality"),
				transparent: has(a, "transparent"),
				refs,
			})),
		),
	);
	const built = jobs.map((j) => imageRequest(j, "00000000-0000-0000-0000-000000000000", canvas.id));
	const rate = await rates;
	const estimates = jobs.map((j, i) => {
		const body = built[i]!.body as { quality?: string; aspect_ratio?: string; image_size?: string };
		const pixels = /^\d+x\d+$/.test(body.aspect_ratio ?? "") ? body.aspect_ratio : undefined;
		const list = estimateCredits(j.model, {
			quality: body.quality,
			pixels,
			size: body.image_size,
			refs: j.refs.length,
		});
		return list === undefined ? undefined : atRate(list, rate?.[j.modelId]);
	});
	const credits = estimates.some((estimate) => estimate === undefined)
		? null
		: Math.round(estimates.reduce<number>((sum, estimate) => sum + (estimate ?? 0), 0) * 1000) / 1000;
	const pricing = {
		estimatedCredits: credits,
		...(credits === null
			? {
					estimateNote:
						"The catalogue has no price for at least one image request. Ask the user before running this batch.",
				}
			: !rate
				? { estimateNote: "At list price: the user's member discounts couldn't be read, so the charge may be lower." }
				: {}),
	};
	if (has(a, "dry-run"))
		return out({ model: modelId, jobs: jobs.length, ...pricing, requests: built.map((b) => b.body) });
	const title = flag(a, "title");
	const items: NewCard[] = jobs.map((j, i) => {
		const ratio = built[i]!.ratio;
		const t = title
			? models.length > 1
				? `${title} · ${j.model.title ?? j.modelId}`
				: jobs.length > 1
					? `${title} ${i + 1}`
					: title
			: titleFrom(j.prompt);
		return {
			kind: "image",
			size: cardSize("image", ratio),
			data: {
				...imageCardData(j, t, ratio),
				...(title ? { customTitle: t } : {}),
				...(base ? { baseImageNodeId: base.source.id, baseImageUrl: base.source.url } : {}),
				agentRequest: { kind: "image", body: requestTemplate(built[i]!.body) },
			},
		};
	});
	const groupName = flag(a, "group") ?? (items.length > 1 ? (title ?? titleFrom(prompts[0]!, 20)) : undefined);
	const placed = await placeCards(ctx.api, canvas.id, cards, items, {
		anchor: anchorOf(a, cards, refs),
		group: groupName,
		into: intoOf(a, cards),
	});
	log(
		`Placed ${placed.ids.length} image card${placed.ids.length > 1 ? "s" : ""} (${modelId}, ${credits === null ? "no price estimate" : `~${credits} credits`}); generating…`,
	);
	const lost = await sendAll(ctx, placed, (id) => ({
		kind: "image",
		body: imageRequest(jobs[placed.ids.indexOf(id)]!, id, canvas.id).body,
	}));
	await waitAndReport(
		ctx,
		a,
		canvas.id,
		placed.ids,
		300,
		{ model: modelId, ...pricing, ...(placed.groupId ? { group: placed.groupId.slice(0, 8) } : {}) },
		lost,
	);
}

/** Said where a clip's price can't be known before it is made. */
const UNPRICED =
	"Unknown until it is made (it depends on a source clip's length the CLI can't read, or on what the provider measures). Ask the user before running it.";

export async function cmdVideo(a: Args) {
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

export async function cmdText(a: Args) {
	const prompt = a.pos.join(" ").trim();
	if (!prompt) throw new CliError('text "prompt" [--model a,b] [--ref card]', "INVALID_PARAM");
	const { ctx, canvas, cards, catalog } = await prepare(a, prompt);
	const wanted = flags(a, "model");
	const models = (wanted.length ? wanted : [undefined]).map((w) => resolveModel(catalog, "text", w));
	const refs = await toRefs(ctx, canvas.id, cards, flags(a, "ref"), mode.dryRun);
	const title = flag(a, "title") ?? titleFrom(prompt);
	const jobs: TextJob[] = models.map((m) => ({ prompt, modelId: m.id, system: flag(a, "system"), refs }));
	if (has(a, "dry-run"))
		return out({ requests: jobs.map((j) => textRequest(j, "00000000-0000-0000-0000-000000000000", canvas.id)) });
	// Several models: each card names its model, so the comparison reads at a glance.
	const items: NewCard[] = jobs.map((j) => ({
		kind: "text",
		size: cardSize("text"),
		data: {
			...textCardData(
				j,
				models.length > 1
					? `${flag(a, "title") ?? titleFrom(prompt, 10)} · ${catalog[j.modelId]?.title ?? j.modelId}`
					: title,
				Boolean(flag(a, "title")) || models.length > 1,
			),
			agentRequest: { kind: "text", body: requestTemplate(textRequest(j, "x", "x")) },
		},
	}));
	const placed = await placeCards(ctx.api, canvas.id, cards, items, {
		anchor: anchorOf(a, cards, refs),
		group: flag(a, "group") ?? (items.length > 1 ? title : undefined),
		into: intoOf(a, cards),
	});
	log(
		`Placed ${items.length} text card${items.length > 1 ? "s" : ""} (${models.map((m) => m.id).join(", ")}); writing…`,
	);
	const lost = await sendAll(ctx, placed, (id) => ({
		kind: "text",
		body: textRequest(jobs[placed.ids.indexOf(id)]!, id, canvas.id),
	}));
	await waitAndReport(ctx, a, canvas.id, placed.ids, 600, {}, lost);
}

export async function cmdSound(a: Args, tool: "gen_speech" | "gen_music") {
	const words = a.pos.join(" ").trim();
	if (!words)
		throw new CliError(
			tool === "gen_speech" ? 'speech "text to say" [--for card]' : 'music "style / mood" [--for card]',
			"INVALID_PARAM",
		);
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a, { create: titleFrom(words, 24) });
	const [cards, catalog] = await Promise.all([
		canvas.created && mode.dryRun ? ([] as Card[]) : readCanvas(ctx.api, canvas.id),
		catalogOf(ctx),
	]);
	const wanted = flag(a, "model") ?? (tool === "gen_speech" ? "elevenlabs-v3" : "suno-chirp-v6");
	const { id: modelId, model } = resolveModel(catalog, "audio", wanted);
	const spec = AUDIO_MODELS[modelId];
	if (!spec || spec.tool !== tool)
		throw new CliError(`${modelId} is not a ${tool === "gen_speech" ? "speech" : "music"} model.`, "INVALID_MODEL");
	const args: Record<string, unknown> =
		tool === "gen_speech"
			? {
					text: words,
					model: spec.id,
					...(flag(a, "voice") ? { voice: flag(a, "voice") } : {}),
					...(flag(a, "language") ? { language_code: flag(a, "language") } : {}),
				}
			: {
					prompt: words,
					model: spec.id,
					instrumental: has(a, "instrumental") || (!flag(a, "lyrics") && !has(a, "vocals")),
					...(flag(a, "lyrics") ? { lyrics_prompt: flag(a, "lyrics") } : {}),
					...(num(a, "duration") ? { duration: num(a, "duration") } : {}),
				};
	const credits = estimateCredits(model, { chars: words.length });
	if (has(a, "dry-run")) return out({ model: modelId, estimatedCredits: credits, action: { name: tool, args } });
	// The sound hangs off a card: --for (the clip it scores), else a note holding its words.
	let source = flag(a, "for") ? findCard(cards, flag(a, "for")!) : undefined;
	if (!source) {
		const placed = await placeCards(ctx.api, canvas.id, cards, [
			{ kind: "note", size: cardSize("note"), data: noteData(words, tool === "gen_speech" ? "Script" : "Music brief") },
		]);
		source = cardsFrom(placed.rows)[0]!;
		cards.push(source);
	}
	log(`Making ${tool === "gen_speech" ? "speech" : "music"} with ${modelId} (~${credits ?? "?"} credits)…`);
	const made = await makeSound(
		ctx.api,
		canvas.id,
		cards,
		source,
		{ name: tool, args },
		{ timeoutMs: timeoutOf(a, 600), onTick: () => {} },
	);
	const rows = await fetchRowsById(ctx.api, made.ids);
	await finish(ctx, canvas.id, cardsFrom(rows).map(resultOf), {
		model: modelId,
		estimatedCredits: credits,
		source: source.ref,
	});
}

export async function cmdVary(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const src = findCard(cards, a.pos[0] ?? "");
	const req = src.data.agentRequest as
		| { kind?: "image" | "video" | "text"; body?: Record<string, unknown> }
		| undefined;
	// A card this CLI made carries its exact request: the same request again, as new cards beside it.
	if (req?.kind && req.body && !flag(a, "model")) {
		const n = Math.max(1, Math.min(8, num(a, "n") ?? 1));
		if (mode.dryRun) return out({ vary: src.ref, copies: n, request: req.body });
		const {
			error: _e,
			error_type: _t,
			error_code: _c,
			request_id: _r,
			group_id: _g,
			customTitle: _ct,
			...data
		} = src.data;
		const kind = req.kind === "video" ? "video" : req.kind === "text" ? "text" : "image";
		const size = kind === "text" ? cardSize("text") : { width: src.rect.width, height: src.rect.height };
		const items: NewCard[] = Array.from({ length: n }, () => ({
			kind,
			size,
			data: { ...data, value: "", status: "running", ...(kind === "video" ? { videoId: null } : {}) },
		}));
		const placed = await placeCards(ctx.api, canvas.id, cards, items, {
			anchor: src,
			group: n > 1 ? (flag(a, "group") ?? `${src.title ?? "Variations"}`) : undefined,
		});
		const rowOf = (id: string) => placed.rows.find((r) => r.id === id)!;
		const lost = await sendAll(ctx, placed, (id) => ({
			kind: req.kind!,
			body: {
				...req.body,
				nodeId: id,
				convId: canvas.id,
				...(kind === "video"
					? { parentNodeId: rowOf(id).p_id ?? canvas.id, position: rowOf(id).position ?? { x: 0, y: 0 } }
					: {}),
			},
		}));
		return waitAndReport(
			ctx,
			a,
			canvas.id,
			placed.ids,
			kind === "video" ? 900 : 300,
			placed.groupId ? { group: placed.groupId.slice(0, 8) } : {},
			lost,
		);
	}
	if (src.kind === "text" && src.prompt && src.model) {
		const next = parseArgs(["text", src.prompt, "--model", flag(a, "model") ?? src.model, "--near", src.ref]);
		for (const [k, v] of a.flags) if (k !== "model") next.flags.set(k, v);
		return cmdText(next);
	}
	if (src.kind !== "image" && src.kind !== "video")
		throw new CliError("vary takes a picture, clip or text card.", "INVALID_PARAM");
	if (!src.prompt || !src.model) throw new CliError(`${src.ref} has no prompt/model to run again.`, "INVALID_PARAM");
	// Frames are not references: the first / last frame card goes back as a frame.
	const frames = [src.data.baseImageNodeId, src.data.lastFrameNodeId].filter(Boolean);
	const refs = (Array.isArray(src.data.promptReferenceNodes) ? src.data.promptReferenceNodes : [])
		.map((p) => str(obj(p)?.id))
		.filter((id): id is string => id !== undefined && !frames.includes(id))
		.map((id) => cards.find((c) => c.id === id)?.ref)
		.filter((ref): ref is string => ref !== undefined);
	const next = parseArgs([
		src.kind,
		src.prompt,
		"--model",
		flag(a, "model") ?? src.model,
		"--near",
		src.ref,
		...refs.flatMap((r) => ["--ref", r]),
	]);
	for (const [k, v] of a.flags) if (k !== "model") next.flags.set(k, v);
	if (src.ratio && !flag(a, "ratio") && src.kind === "image") next.flags.set("ratio", [src.ratio]);
	if (src.kind === "image") {
		if (!next.flags.has("n")) next.flags.set("n", ["1"]);
		return cmdImage(next);
	}
	if (src.data.baseImageNodeId) next.flags.set("first", [String(src.data.baseImageNodeId)]);
	return cmdVideo(next);
}

export async function cmdEdit(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const source = findCard(cards, a.pos[0] ?? "");
	if (source.kind !== "image" || !source.url)
		throw new CliError(
			`${source.ref} is not a finished picture. (For clips: video --edit-video ${source.ref} "…".)`,
			"INVALID_PARAM",
		);
	return cmdImage(a, { source });
}

export async function cmdTool(a: Args, tool: "upscale" | "cutout" | "expand") {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const source = findCard(cards, a.pos[0] ?? "");
	if (mode.dryRun)
		return out({
			tool,
			source: source.ref,
			kind: source.kind,
			...(tool === "expand" ? { ratio: flag(a, "ratio") ?? a.pos[1] } : {}),
			...(tool === "upscale" ? { to: flag(a, "to") ?? "next size up", quality: flag(a, "quality") ?? "fast" } : {}),
			note: "Nothing sent. The canvas prices card tools when they run; `spent` shows the charge afterwards.",
		});
	let placed: Awaited<ReturnType<typeof cutout>>;
	if (tool === "upscale")
		placed =
			source.kind === "video"
				? await upscaleVideo(ctx.api, canvas.id, cards, source, flag(a, "to"), flag(a, "quality"))
				: await upscaleImage(ctx.api, canvas.id, cards, source, flag(a, "to"));
	else if (tool === "cutout") placed = await cutout(ctx.api, canvas.id, cards, source);
	else {
		const ratio = flag(a, "ratio") ?? a.pos[1];
		if (!ratio) throw new CliError("expand <card> --ratio 16:9", "INVALID_PARAM");
		placed = await expand(ctx.api, canvas.id, cards, source, ratio);
	}
	log(`${tool} started on ${source.ref} → ${placed.ids[0]!.slice(0, 8)}`);
	await waitAndReport(ctx, a, canvas.id, placed.ids, source.kind === "video" ? 1200 : 600, {}, [], false);
}
