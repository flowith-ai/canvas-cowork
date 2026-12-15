/**
 * Making cards through Flowith's hosted tools: pictures, clips, text, voice and music, their variations, edits and
 * retries, and the canvas's picture and clip tools. Each command is one or more tool calls with the same prices and
 * answers as a host's own Flowith connection; it waits for what they started (get_task) unless --no-wait.
 */

import { existsSync } from "node:fs";
import { type Args, flag, flags, has, num } from "../cli/args.ts";
import { agentName, log, mode, out } from "../cli/output.ts";
import { type Card, readCanvas } from "../lib/desk.ts";
import { moveInto, nameFromTitle } from "../lib/folder-cards.ts";
import { CliError } from "../lib/http.ts";
import { isUrl } from "../lib/media.ts";
import { cmdVideoOnPage } from "./draft.ts";
import {
	type Answer,
	budgetOf,
	type Canvas,
	canvasFor,
	cardsOf,
	entryOf,
	folderFileOf,
	hosted,
	isGoing,
	stopped,
	takes,
	titleFrom,
	waitSeconds,
	waitTask,
} from "./hosted.ts";

/** One tool call a command makes, and how quote_plan prices it (none: priced when it runs). */
export interface Call {
	tool: string;
	args: Record<string, unknown>;
	step?: Record<string, unknown>;
}

const defined = (fields: Record<string, unknown>) =>
	Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== ""));

/** The work an answer started: its taskId, or each model's (generate_text answers a task per model). */
function unitsOf(answer: Answer): Answer[] {
	const body = answer.answer as { status?: string; tasks?: Array<Record<string, unknown>> } | null;
	if (!answer.isError && Array.isArray(body?.tasks))
		return body.tasks.map((task) => ({ answer: { status: body.status, ...task } }));
	return [answer];
}

const taskIdOf = (answer: Answer) => {
	const id = (answer.answer as { taskId?: unknown } | null)?.taskId;
	return typeof id === "string" ? id : undefined;
};
const cardRefOf = (answer: Answer) => {
	const card = (answer.answer as { card?: unknown } | null)?.card;
	return typeof card === "string" ? card : undefined;
};

/**
 * Runs a command's calls on the canvas: each in turn (a price to agree to, a top-up or a refusal stops the rest, which
 * would be answered the same), then waits for everything they started, moves the results into a group when --group or
 * --into asks, and prints one answer: `{canvas, url, tool, cards: [each result as its tool answers it], group?, next?}`.
 * Exits 1 when anything made nothing. --dry-run: the calls and their price (quote_plan); nothing is sent.
 */
export async function runCalls(a: Args, c: Canvas, calls: Call[], seconds: number) {
	const tool = [...new Set(calls.map((call) => call.tool))].join(", ");
	if (mode.dryRun) {
		const steps = calls.flatMap((call) => (call.step ? [call.step] : []));
		const quote = steps.length && !c.created ? await c.h.call("quote_plan", { canvasId: c.id, steps }) : undefined;
		return out({
			dryRun: true,
			canvas: c.created ? null : c.id,
			calls: calls.map((call) => ({ tool: call.tool, args: { canvasId: c.created ? "(new)" : c.id, ...call.args } })),
			...(quote ? { quote: entryOf(quote) } : {}),
			note: steps.length
				? "Nothing was made or charged."
				: "Nothing was made or charged. This tool's price is given when it runs (within the user's ask-above limit it runs at once; above it, it answers needs_budget with the price).",
		});
	}
	let units: Answer[] = [];
	for (const call of calls) {
		log(`Calling ${call.tool}…`);
		const answer = await c.h.call(call.tool, { canvasId: c.id, ...call.args, ...budgetOf(a) });
		units.push(...unitsOf(answer));
		if (stopped(answer)) break;
	}
	if (!has(a, "no-wait")) {
		const going = units.filter((unit) => isGoing(unit.answer) && taskIdOf(unit));
		if (going.length) log(`Waiting for ${going.length > 1 ? `${going.length} results` : "it"}…`);
		units = await Promise.all(
			units.map(async (unit) => {
				const taskId = taskIdOf(unit);
				if (!taskId || !isGoing(unit.answer)) return unit;
				const waited = await waitTask(c.h, taskId, waitSeconds(a, seconds));
				// What the start said (model, credits) under what the wait says now.
				const { next: _next, ...started } = unit.answer as Record<string, unknown>;
				return {
					...waited,
					answer: waited.isError ? waited.answer : { ...started, ...(waited.answer as Record<string, unknown>) },
				};
			}),
		);
	}
	const group = await groupResults(a, c, units);
	const still = units
		.filter((unit) => isGoing(unit.answer))
		.map(taskIdOf)
		.filter(Boolean);
	out({
		canvas: c.id,
		url: c.url,
		tool,
		cards: units.map(entryOf),
		...group,
		...(still.length ? { next: `Still going: \`wait ${still.join(" ")}\` (or call get_task) later.` } : {}),
	});
	if (units.some(stopped)) process.exitCode = 1;
}

/** --group "name" / --into <group>: the results moved into that group (folder) once made, in one move. */
async function groupResults(a: Args, c: Canvas, units: Answer[]) {
	const named = flag(a, "group");
	const into = flag(a, "into");
	if (!named && !into) return {};
	const refs = units.filter((unit) => !stopped(unit)).flatMap((unit) => cardRefOf(unit) ?? []);
	if (!refs.length) return {};
	await c.now(true);
	const paths = await Promise.all(refs.map((ref) => c.path(ref).catch(() => undefined)));
	const from = [...new Set(paths.filter((path): path is string => !!path))];
	if (!from.length)
		return { group: null, groupNote: "The results aren't in the canvas folder yet: `group` them later." };
	const to = into ? await c.folder(into) : nameFromTitle(named!);
	const moved = await c.h.call("move", { canvasId: c.id, ...moveInto(from, to) });
	if (moved.isError) process.exitCode = 1;
	return { group: to, grouped: entryOf(moved) };
}

/** --ratio, --size, --quality as the picture tools take them. */
const pictureOptions = (a: Args) =>
	defined({ aspectRatio: flag(a, "ratio"), resolution: flag(a, "size"), quality: flag(a, "quality") });

/** The title of each of several results: --title (numbered, or with the model when several models), else the prompt's. */
function titleOf(a: Args, prompt: string, index: number, count: number, model?: string) {
	const title = flag(a, "title");
	if (!title) return titleFrom(prompt);
	if (model) return `${title} · ${model}`;
	return count > 1 ? `${title} ${index + 1}` : title;
}

/**
 * `image "prompt" ["prompt"…]`: generate_image, edit_image with --ref; with --transparent, a transparent background
 * (make_transparent_image on a server from before generate_image took one).
 */
export async function cmdImage(a: Args) {
	const prompts = a.pos.map((p) => p.trim()).filter(Boolean);
	if (!prompts.length) throw new CliError('image "prompt" ["prompt" …]', "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a, titleFrom(prompts[0]!, 24));
		const refs = await cardsOf(c, flags(a, "ref"));
		const extras = await pictureExtras(a, c, refs.length ? "edit_image" : "generate_image");
		const near = flag(a, "near") ? await c.path(flag(a, "near")!) : undefined;
		await runCalls(a, c, pictureCalls(a, prompts, refs, extras, near), extras.outputFormat === "svg" ? 600 : 300);
	});
}

/** The inputs only some image models take (list_models says which), as the picture tools name them. */
interface Extras {
	outputFormat?: string;
	background?: string;
	webSearch?: true;
	videoContext?: string;
	pdfContext?: string;
	mask?: string;
	/** --transparent on a server whose picture tools take no background: make_transparent_image instead. */
	oldTransparent?: true;
}

/**
 * --format, --background (--transparent), --web-search, --video, --pdf and --mask: sent only when asked, so a server
 * from before them still makes everything else. A clip or mask from this computer is put on the canvas first (as a
 * --ref is), a PDF in the canvas folder.
 */
async function pictureExtras(a: Args, c: Canvas, tool: "generate_image" | "edit_image"): Promise<Extras> {
	const background = has(a, "transparent") ? "transparent" : flag(a, "background");
	if (background && !BACKGROUNDS.includes(background))
		throw new CliError(`--background takes ${BACKGROUNDS.join(", ")}.`, "INVALID_PARAM");
	const mask = flag(a, "mask");
	if (mask && !isUrl(mask) && existsSync(mask) && !/\.png$/i.test(mask))
		throw new CliError(
			"--mask takes a PNG: white where the picture may change, black where it stays.",
			"INVALID_PARAM",
		);
	const others = ["format", "web-search", "video", "pdf", "mask"].filter((name) => has(a, name));
	// --transparent on a server from before the picture tools took a background: the transparent-image tool, alone.
	if (has(a, "transparent") && !(await takes(c.h, tool, "background"))) {
		if (others.length)
			throw new CliError(
				`This Flowith's ${tool} takes no background yet, so --transparent can't go with ${others.map((name) => `--${name}`).join(", ")} here.`,
				"UNSUPPORTED",
			);
		return { oldTransparent: true };
	}
	return defined({
		outputFormat: flag(a, "format")?.toLowerCase(),
		background,
		webSearch: has(a, "web-search") || undefined,
		videoContext: flag(a, "video") ? (await cardsOf(c, [flag(a, "video")!]))[0] : undefined,
		pdfContext: flag(a, "pdf") ? await folderFileOf(c, flag(a, "pdf")!, agentName(a)) : undefined,
		mask: mask ? (await cardsOf(c, [mask]))[0] : undefined,
	});
}

const BACKGROUNDS = ["auto", "transparent", "opaque"];

/** The picture calls for prompts × models × --n: from references (edit_image) or not, with the inputs asked for. */
function pictureCalls(
	a: Args,
	prompts: string[],
	sources: string[],
	extras: Extras,
	near?: string,
	keepFraming = false,
): Call[] {
	const models = flags(a, "model");
	const n = Math.max(1, Math.min(8, num(a, "n") ?? 1));
	const jobs = prompts.flatMap((prompt) =>
		(models.length ? models : [undefined]).flatMap((model) => Array.from({ length: n }, () => ({ prompt, model }))),
	);
	const { oldTransparent, ...inputs } = extras;
	return jobs.map(({ prompt, model }, i) => {
		const title = titleOf(a, prompt, i, jobs.length, models.length > 1 ? model : undefined);
		const step = defined({
			kind: "image",
			label: title,
			model,
			prompt,
			...pictureOptions(a),
			references: sources.length || undefined,
		});
		if (oldTransparent)
			return {
				tool: "make_transparent_image",
				args: defined({
					prompt,
					title,
					aspectRatio: flag(a, "ratio"),
					referenceNodeIds: sources.length ? sources : undefined,
				}),
			};
		const options = pictureOptions(a);
		if (keepFraming && !flag(a, "ratio")) delete options.aspectRatio;
		return {
			tool: sources.length ? "edit_image" : "generate_image",
			args: defined({ title, prompt, model, ...options, ...inputs, ...(sources.length ? { sources } : {}), near }),
			step,
		};
	});
}

/** `edit <card> "change" ["change"…]`: edit_image from that picture (and --ref cards), one new picture per change. */
export async function cmdEdit(a: Args) {
	const [card, ...changes] = a.pos;
	if (!card || !changes.some((p) => p.trim())) throw new CliError('edit <card> "what to change"', "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const source = await c.path(card);
		const refs = await cardsOf(c, flags(a, "ref"));
		const prompts = changes.map((p) => p.trim()).filter(Boolean);
		const extras = await pictureExtras(a, c, "edit_image");
		await runCalls(
			a,
			c,
			pictureCalls(a, prompts, [source, ...refs], extras, undefined, true),
			extras.outputFormat === "svg" ? 600 : 300,
		);
	});
}

const hasHan = (text: string) => /\p{Script=Han}/u.test(text);

/**
 * The canvas's own Seedance wording for extending or editing a clip (frontend omni-video-operations.ts
 * seedanceOperationPrompt), the clip being @video1.
 */
function clipOperationPrompt(operation: "extend" | "edit", prompt: string, seconds: string) {
	const zh = hasHan(prompt) || !prompt;
	const sound = zh
		? "声音：现场同期收音，纪录片质感，只有画面里人物的说话声和这个地方的自然声，不要背景音乐。"
		: "Sound design: raw location recording, documentary style — only the voices of the people on screen and the natural sounds of the place; the scene is otherwise silent.";
	if (operation === "extend")
		return zh
			? `把@video1作为同一个连续镜头延长 ${seconds} 秒，从它的最后一帧直接接着拍，主体、光线和机位都不变。${prompt || "动作自然地继续下去。"}\n${sound}`
			: `Extend @video1 as the same continuous shot for ${seconds} seconds, continuing straight from its last frame with the same subject, light and camera. ${prompt}\n${sound}`;
	return zh
		? `修改@video1：${prompt.replace(/[。.！!？?\s]+$/u, "")}。@video1里其他的一切保持不变。`
		: `Edit @video1: ${prompt}. Keep everything else in @video1 the same.`;
}

/** `video "prompt"`: generate_video, from a start (and end) frame, references, or a clip to extend or edit. */
export async function cmdVideo(a: Args) {
	const prompt = a.pos.join(" ").trim();
	const clip = flag(a, "extend") ?? flag(a, "edit-video");
	const operation = flag(a, "extend") ? "extend" : flag(a, "edit-video") ? "edit" : undefined;
	const firstIn = flag(a, "first") ?? flag(a, "from");
	if (!prompt && !operation && !firstIn)
		throw new CliError('video "prompt" [--first card|file] [--ref …]', "INVALID_PARAM");
	if (operation === "edit" && !prompt)
		throw new CliError('video --edit-video <clip> "what to change"', "INVALID_PARAM");
	const model = flag(a, "model") ?? (operation ? "seedance-2.5" : undefined);
	// Extending or editing with Gemini Omni is the canvas's own operation, which no hosted tool runs yet.
	if (operation && model && /^gemini-omni/i.test(model)) return cmdVideoOnPage(a);
	const onPage = await hosted(a, async (h) => {
		// A server whose generate_video has no `draft` yet: the clip is made as this CLI made it before.
		if (has(a, "draft") && !(await takes(h, "generate_video", "draft"))) return true;
		const c = await canvasFor(h, a, titleFrom(prompt || "Video", 24));
		const [first] = firstIn ? await cardsOf(c, [firstIn]) : [];
		const [last] = flag(a, "last") ? await cardsOf(c, [flag(a, "last")!]) : [];
		const [source] = clip ? await cardsOf(c, [clip]) : [];
		const refs = [...(source ? [source] : []), ...(await cardsOf(c, flags(a, "ref")))];
		const seconds = num(a, "duration");
		const audio = has(a, "no-audio") ? false : has(a, "audio") ? true : undefined;
		const words = operation ? clipOperationPrompt(operation, prompt, String(seconds ?? 5)) : prompt;
		const title =
			flag(a, "title") ??
			(operation && source
				? `${source.slice(source.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "")} · ${operation === "extend" ? "extended" : "edited"}`
				: titleFrom(prompt || "Video"));
		const args = defined({
			title,
			prompt: words || "Bring this picture to life.",
			model,
			startFrame: first,
			endFrame: last,
			references: refs.length ? refs : undefined,
			aspectRatio: flag(a, "ratio"),
			durationSeconds: seconds ?? (operation === "extend" ? 5 : undefined),
			resolution: flag(a, "resolution"),
			generateAudio: audio,
			draft: has(a, "draft") || undefined,
			near: flag(a, "near") ? await c.path(flag(a, "near")!) : undefined,
		});
		const step = defined({
			kind: "video",
			label: title,
			model,
			prompt: words,
			aspectRatio: flag(a, "ratio"),
			resolution: has(a, "draft") ? "480p" : flag(a, "resolution"),
			durationSeconds: args.durationSeconds,
			generateAudio: audio,
			startFrame: first ? true : undefined,
			endFrame: last ? true : undefined,
			references: refs.length || undefined,
		});
		await runCalls(a, c, [{ tool: "generate_video", args, step }], 900);
		return false;
	});
	if (onPage) return cmdVideoOnPage(a);
}

/** `text "prompt"`: generate_text, one card per --model (several side by side), reading --ref cards. */
export async function cmdText(a: Args) {
	const words = a.pos.join(" ").trim();
	if (!words) throw new CliError('text "prompt" [--model a,b] [--ref card]', "INVALID_PARAM");
	// The tool has no system prompt of its own: --system leads the prompt, as what the model is told first.
	const prompt = flag(a, "system") ? `${flag(a, "system")}\n\n${words}` : words;
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a, titleFrom(words, 24));
		const refs = await cardsOf(c, flags(a, "ref"));
		const models = flags(a, "model");
		await runCalls(
			a,
			c,
			[
				{
					tool: "generate_text",
					args: defined({
						prompt,
						title: flag(a, "title"),
						models: models.length ? models : undefined,
						references: refs.length ? refs : undefined,
					}),
				},
			],
			600,
		);
	});
}

/** `speech "words"` / `music "style"`: generate_audio, a voice-over or music, scoring --for a clip. */
export async function cmdSound(a: Args, kind: "voiceover" | "music") {
	const words = a.pos.join(" ").trim();
	if (!words)
		throw new CliError(
			kind === "voiceover"
				? 'speech "words to say" [--for clip] [--voice <sound card>]'
				: 'music "style / mood" [--for clip]',
			"INVALID_PARAM",
		);
	// A voice-over's lines are said word for word: the tool refuses spoken lines that aren't in quotes.
	const requested = flag(a, "model");
	const model = requested && /^seed[-_ ]?audio$/i.test(requested) ? "bytedance/seed-audio-1.5" : requested;
	const vocalMix = kind === "music" && (flag(a, "lyrics") || has(a, "vocals"));
	const audioKind = vocalMix ? "mixed" : kind;
	const quoted = /["“”「」『』]/u.test(words) ? words : `“${words}”`;
	const prompt =
		kind === "voiceover"
			? quoted
			: [
					words,
					flag(a, "lyrics") ? `Lyrics:\n“${flag(a, "lyrics")}”` : undefined,
					vocalMix ? (flag(a, "lyrics") ? undefined : "Include singing over the music.") : "Instrumental, no vocals.",
				]
					.filter(Boolean)
					.join("\n");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a, titleFrom(words, 24));
		const [video] = flag(a, "for") ? await cardsOf(c, [flag(a, "for")!]) : [];
		const voices = flag(a, "voice") ? await cardsOf(c, flags(a, "voice")) : [];
		const title = flag(a, "title") ?? (kind === "voiceover" ? `Voice · ${titleFrom(words, 24)}` : titleFrom(words));
		const args = defined({
			title,
			prompt,
			kind: audioKind,
			model,
			durationSeconds: num(a, "duration"),
			video,
			voices: voices.length ? voices : undefined,
		});
		const step = defined({
			kind: "audio",
			label: title,
			prompt,
			audioKind,
			model,
			video: video ? true : undefined,
			voices: voices.length ? true : undefined,
			durationSeconds: num(a, "duration"),
		});
		await runCalls(a, c, [{ tool: "generate_audio", args, step }], 600);
	});
}

/**
 * `upscale <card> [--to 2k|4k] [--model id]`: upscale_image for a picture (an upscale model by --model, such as one
 * that redraws detail, at its size --to), the canvas's upscale-video card tool for a clip.
 */
export async function cmdUpscale(a: Args) {
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const card = await sourceCard(c, a.pos[0]);
		const to = flag(a, "to")?.toUpperCase();
		const model = flag(a, "model");
		if (card.kind === "video") {
			if (model)
				throw new CliError("--model picks a picture upscaler; a clip's upscale is the canvas's own.", "INVALID_PARAM");
			if (to && to !== "2K" && to !== "4K") throw new CliError("--to takes 2k or 4k for a clip.", "INVALID_PARAM");
			return runCalls(
				a,
				c,
				[{ tool: "card_tool", args: defined({ nodeId: card.path, tool: "upscale-video", resolution: to }) }],
				1200,
			);
		}
		const times = to ? /^(\d+(?:\.\d+)?)X$/.exec(to)?.[1] : undefined;
		const size = to && /^\d+K$/.test(to) ? to : undefined;
		if (to && !times && !size)
			throw new CliError("--to takes a size such as 4k, or a scale such as 2x.", "INVALID_PARAM");
		// A model's sizes are its tiers, as list_models spells them (2k, 4k, 8k); the default upscaler takes 2K and 4K as
		// a scale.
		const scale = times ? Number(times) : size && !model ? { "2K": 2, "4K": 4 }[size] : undefined;
		if (size && !model && scale === undefined)
			throw new CliError(
				`--to ${flag(a, "to")} needs an upscale --model that makes it (list_models lists them).`,
				"INVALID_PARAM",
			);
		await runCalls(
			a,
			c,
			[
				{
					tool: "upscale_image",
					args: defined({ source: card.path, model, scale, tier: model ? size?.toLowerCase() : undefined }),
					step: { kind: "upscale", label: "upscale" },
				},
			],
			600,
		);
	});
}

/** `cutout <card>`: the canvas's remove-background card tool. */
export async function cmdCutout(a: Args) {
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const card = await sourceCard(c, a.pos[0]);
		await runCalls(a, c, [{ tool: "card_tool", args: { nodeId: card.path, tool: "remove-background" } }], 600);
	});
}

/** `expand <card> --ratio 16:9`: the canvas's expand card tool, out to that frame. */
export async function cmdExpand(a: Args) {
	const ratio = flag(a, "ratio") ?? a.pos[1];
	if (!ratio) throw new CliError("expand <card> --ratio 16:9", "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const card = await sourceCard(c, a.pos[0]);
		await runCalls(a, c, [{ tool: "card_tool", args: { nodeId: card.path, tool: "expand", aspectRatio: ratio } }], 600);
	});
}

/** A card named on the command line: its path, and its facts as the canvas has them (kind, prompt, model, sources). */
async function sourceCard(
	c: Canvas,
	name: string | undefined,
): Promise<{ path: string; kind: string; card?: Card; cards: Card[] }> {
	if (!name) throw new CliError("Name the card.", "INVALID_PARAM");
	const path = await c.path(name);
	const now = await c.now();
	const id = now.files.find((file) => file.path === path)?.id;
	const cards = await readCanvas(c.h.ctx.api, c.id);
	const card = id ? cards.find((x) => x.id === id) : undefined;
	const kind =
		card?.kind ??
		(/\.(mp4|mov|webm|m4v)$/i.test(path) ? "video" : /\.(png|jpe?g|webp|gif|avif)$/i.test(path) ? "image" : "file");
	return { path, kind, card, cards };
}

/** The cards a card was made from (its references, start and end frame), as paths. */
async function sourcesOf(c: Canvas, card: Card, cards: Card[]) {
	const ids = [...(card.madeFrom ?? []), ...(card.references ?? [])];
	const paths: string[] = [];
	for (const id of [...new Set(ids)]) {
		const ref = cards.find((x) => x.id === id)?.ref ?? id.slice(0, 8);
		const path = await c.path(ref).catch(() => undefined);
		if (path) paths.push(path);
	}
	return paths;
}

/**
 * The same card made again beside it, from its prompt, model and sources: `vary` (--n of them) and `retry` of a
 * picture or text card. A clip's retry is the canvas's own (video_action retry, in place).
 */
async function againCalls(
	a: Args,
	c: Canvas,
	src: { path: string; kind: string; card?: Card; cards: Card[] },
	n: number,
) {
	const card = src.card;
	if (!card?.prompt) throw new CliError(`${src.path} has no prompt to make again.`, "INVALID_PARAM");
	const model = flag(a, "model") ?? card.model;
	const sources = await sourcesOf(c, card, src.cards);
	const title = flag(a, "title") ?? card.title ?? titleFrom(card.prompt);
	if (card.kind === "text")
		return Array.from({ length: n }, () => ({
			tool: "generate_text",
			args: defined({
				prompt: card.prompt,
				title,
				models: model ? [model] : undefined,
				references: sources.length ? sources : undefined,
			}),
		}));
	if (card.kind === "image")
		return Array.from({ length: n }, () => ({
			tool: sources.length ? "edit_image" : "generate_image",
			args: defined({
				title,
				prompt: card.prompt,
				model,
				aspectRatio: flag(a, "ratio") ?? card.ratio,
				...(sources.length ? { sources } : {}),
				near: src.path,
			}),
			step: defined({
				kind: "image",
				label: title,
				model,
				prompt: card.prompt,
				aspectRatio: flag(a, "ratio") ?? card.ratio,
				references: sources.length || undefined,
			}),
		}));
	if (card.kind === "video") {
		const first = card.data.baseImageNodeId ? src.cards.find((x) => x.id === card.data.baseImageNodeId) : undefined;
		const startFrame = first ? await c.path(first.ref).catch(() => undefined) : undefined;
		const references = sources.filter((path) => path !== startFrame);
		return Array.from({ length: n }, () => ({
			tool: "generate_video",
			args: defined({
				title,
				prompt: card.prompt,
				model,
				startFrame,
				references: !startFrame && references.length ? references : undefined,
				aspectRatio: flag(a, "ratio") ?? card.ratio,
				near: src.path,
			}),
			step: defined({
				kind: "video",
				label: title,
				model,
				prompt: card.prompt,
				startFrame: startFrame ? true : undefined,
			}),
		}));
	}
	throw new CliError(
		`${src.path} is a ${src.kind} card: vary and retry take a picture, clip or text card.`,
		"INVALID_PARAM",
	);
}

/** `vary <card> [--n 3]`: the card's prompt run again (its model, sources and framing), as new cards beside it. */
export async function cmdVary(a: Args) {
	if (!a.pos[0]) throw new CliError("vary <card> [--n 3]", "INVALID_PARAM");
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const src = await sourceCard(c, a.pos[0]);
		const n = Math.max(1, Math.min(8, num(a, "n") ?? 1));
		const calls = await againCalls(a, c, src, n);
		await runCalls(a, c, calls, src.kind === "video" ? 900 : src.kind === "text" ? 600 : 300);
	});
}

/**
 * `retry [card…]`: failed cards made again (every failed card on the canvas when none is named). A clip is retried in
 * place by the canvas (video_action retry, in the user's open canvas); a picture or text card is made again beside
 * it from its prompt, model and sources, and the failed card stays for the user to clear (`delete`).
 */
export async function cmdRetry(a: Args) {
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const cards = await readCanvas(c.h.ctx.api, c.id);
		const named = a.pos.length ? a.pos : cards.filter((card) => card.status === "failed").map((card) => card.ref);
		if (!named.length) return out({ canvas: c.id, url: c.url, cards: [], note: "No failed cards on this canvas." });
		const calls: Call[] = [];
		let longest = 300;
		for (const name of named) {
			const src = await sourceCard(c, name);
			if (src.card && src.card.status !== "failed" && a.pos.length)
				throw new CliError(
					`${src.path} hasn't failed (${src.card.status ?? "no status"}): \`vary\` makes another one.`,
					"INVALID_PARAM",
				);
			if (src.kind === "video") {
				calls.push({ tool: "video_action", args: { nodeId: src.path, edit: { action: "retry" } } });
				longest = 900;
			} else calls.push(...(await againCalls(a, c, src, 1)));
		}
		await runCalls(a, c, calls, longest);
	});
}

/**
 * Whether a name `wait` is given is a task (else a card's ref, path or title): a generation's UUID, or the prefixed
 * ids other work answers with (`mcp_canvas_…` for a step the open canvas runs, `topup_…` for a top-up).
 */
export const isTaskId = (s: string) =>
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) || /^[a-z]+(?:_[a-z]+)*_[\w-]{8,}$/.test(s);

/** `wait [taskId|card…]`: get_task for tasks; cards (all generating ones when none is named) until they finish. */
export async function cmdWait(a: Args) {
	const tasks = a.pos.filter(isTaskId);
	const names = a.pos.filter((p) => !isTaskId(p));
	await hosted(a, async (h) => {
		const seconds = waitSeconds(a, 900);
		const waited = await Promise.all(tasks.map((taskId) => waitTask(h, taskId, seconds)));
		const cards = names.length || !tasks.length ? await waitCards(a, h, names, seconds) : undefined;
		out({
			...(cards ? { canvas: cards.canvas, url: cards.url } : {}),
			...(tasks.length ? { tasks: waited.map(entryOf) } : {}),
			...(cards ? { cards: cards.cards } : {}),
		});
		if (waited.some(stopped) || cards?.failed) process.exitCode = 1;
	});
}

/** Cards on the canvas waited for until none is generating, or the time is up: each with its status and media. */
async function waitCards(a: Args, h: Parameters<Parameters<typeof hosted>[1]>[0], names: string[], seconds: number) {
	const c = await canvasFor(h, a);
	const ids = new Set<string>();
	if (names.length) {
		const now = await c.now();
		for (const name of names) {
			const path = await c.path(name);
			const id = now.files.find((file) => file.path === path)?.id;
			if (id) ids.add(id);
		}
	}
	const until = Date.now() + seconds * 1000;
	let watched: Card[] = [];
	for (;;) {
		const all = await readCanvas(h.ctx.api, c.id);
		watched = names.length
			? all.filter((card) => ids.has(card.id))
			: all.filter((card) => card.status === "running" || card.status === "init");
		if (!names.length) for (const card of watched) ids.add(card.id);
		if (names.length === 0 && ids.size) watched = all.filter((card) => ids.has(card.id));
		const going = watched.filter((card) => card.status === "running" || card.status === "init");
		if (!going.length || Date.now() >= until) break;
		log(`${watched.length - going.length}/${watched.length} done`);
		await new Promise((r) => setTimeout(r, 5000));
	}
	return {
		canvas: c.id,
		url: c.url,
		failed: watched.some((card) => card.status === "failed"),
		cards: watched.map((card) =>
			defined({
				ref: card.ref,
				kind: card.kind,
				title: card.title ?? undefined,
				status: card.status === "init" ? "running" : card.status,
				url: card.url,
				error: card.status === "failed" ? card.error : undefined,
			}),
		),
	};
}
