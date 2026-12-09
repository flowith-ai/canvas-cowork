/**
 * Canvas tools that run in the user's open canvas, through Flowith's hosted tools (relayed to whichever tab has the
 * canvas open, signed in as the user): selection, focus, layout, the card tools, breakdown, characters, the cut and
 * the director stage. With no canvas open, a tool answers needs_canvas with the URL to open (and a side-browser
 * handoffUrl): open it, then run the command again.
 */

import { type Args, flag, flags, has, num } from "../cli/args.ts";
import { mode } from "../cli/output.ts";
import { CliError } from "../lib/http.ts";
import { runCalls } from "./making.ts";
import { type Canvas, canvasFor, hosted, report } from "./hosted.ts";

/** The hosted tool for each canvas operation the page runs for Flo (creater-agent creator-mcp-canvas.ts MCP_NAMES). */
export const HOSTED_OPERATIONS: Record<string, string> = {
	focusCanvasNodes: "show_user",
	layoutCanvas: "layout_canvas",
	cardTool: "card_tool",
	breakdownVideo: "break_down_video",
	makeCharacter: "make_character",
	addToCut: "add_to_cut",
	buildDirectorStage: "build_director_stage",
	shootDirectorShot: "shoot_director_shot",
	imageAction: "image_action",
	videoAction: "video_action",
	characterAction: "character_action",
	storyboardAction: "storyboard_action",
	directorAction: "director_action",
	canvasComment: "canvas_comment",
	configureCanvas: "configure_canvas",
	makeTransparentImage: "make_transparent_image",
	makeBoardFilm: "make_board_film",
};

/** One tool call on the canvas, printed as the tool answers it (needs_canvas exits 1 with the URL to open). */
async function onCanvas(
	a: Args,
	tool: string,
	build: (path: (name: string) => Promise<string>) => Promise<Record<string, unknown>>,
) {
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const args = await build(c.path);
		report(await h.call(tool, { canvasId: c.id, ...args }), { canvas: c.id, url: c.url, tool });
	});
}

/** A card tool, or another tool that makes cards: run, then waited for like a generation (runCalls). */
async function making(
	a: Args,
	tool: string,
	build: (path: (name: string) => Promise<string>) => Promise<Record<string, unknown>>,
	seconds: number,
) {
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		await runCalls(a, c, [{ tool, args: await build(c.path) }], seconds);
	});
}

const named = async (path: (name: string) => Promise<string>, name: string | undefined, what = "card") => {
	if (!name) throw new CliError(`Name the ${what}.`, "INVALID_PARAM");
	return path(name);
};

/** Layout scripts for `tidy --as` and `arrange --as` (layout_canvas's API): the named cards as one block. */
export const LAYOUTS: Record<string, string> = {
	row: "row(cards, { gap })",
	column: "column(cards, { gap })",
	grid: "grid(cards, { gap, ...(columns ? { columns } : {}) })",
	left: 'align(cards, "left")',
	top: 'align(cards, "top")',
	hdistribute: 'distribute(cards, "h")',
	vdistribute: 'distribute(cards, "v")',
};

/** A layout_canvas script: the cards by their ids (none: the whole canvas tidied), laid out `as`, else tidied. */
export function layoutScript(ids: string[], as?: string, opts: { gap?: number; columns?: number } = {}) {
	if (as && !LAYOUTS[as]) throw new CliError(`--as takes ${Object.keys(LAYOUTS).join(", ")}.`, "INVALID_PARAM");
	if (as && !ids.length) throw new CliError("Name the cards to lay out with --as.", "INVALID_PARAM");
	if (!ids.length) return "tidy()";
	return [
		`const cards = ${JSON.stringify(ids)}.map((id) => node({ ids: id }))`,
		`const gap = ${opts.gap ?? 48}, columns = ${opts.columns ?? 0}`,
		as ? LAYOUTS[as]! : "tidy(cards)",
	].join("\n");
}

/** The card ids of named cards (refs, paths, titles), as layout scripts find them. */
export async function cardIds(c: Canvas, names: string[]) {
	const now = await c.now();
	const ids: string[] = [];
	for (const name of names) {
		const path = await c.path(name);
		const id = now.files.find((file) => file.path === path)?.id;
		if (!id) throw new CliError(`${path} has no card on the canvas to move.`, "NOT_FOUND");
		ids.push(id);
	}
	return ids;
}

/** `tidy [cards…] [--as row|column|grid|left|top|hdistribute|vdistribute]`: layout_canvas (no cards: Organize). */
async function cmdTidy(a: Args) {
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const ids = await cardIds(c, a.pos);
		const script = layoutScript(ids, flag(a, "as"), { gap: num(a, "gap") });
		report(await h.call("layout_canvas", { canvasId: c.id, script }), {
			canvas: c.id,
			url: c.url,
			tool: "layout_canvas",
		});
	});
}

/** `do <operation|tool> --input '{…}'`: a canvas operation by its page name or its hosted tool's. */
async function cmdDo(a: Args) {
	const operation = a.pos[0];
	if (!operation)
		throw new CliError(
			"do <operation> --input '{…}'  (a canvas operation by its name, or its hosted tool's)",
			"INVALID_PARAM",
		);
	const tool =
		HOSTED_OPERATIONS[operation] ?? (Object.values(HOSTED_OPERATIONS).includes(operation) ? operation : undefined);
	if (!tool)
		throw new CliError(
			`${operation} has no hosted tool. Operations: ${Object.keys(HOSTED_OPERATIONS).join(", ")} (or \`tools\`, and \`call <tool> '{…}'\`).`,
			"INVALID_PARAM",
		);
	let input: unknown;
	try {
		input = JSON.parse(flag(a, "input") ?? a.pos[1] ?? "{}");
	} catch {
		throw new CliError("--input must be a JSON object.", "INVALID_PARAM");
	}
	if (!input || Array.isArray(input) || typeof input !== "object")
		throw new CliError("--input must be a JSON object.", "INVALID_PARAM");
	await onCanvas(a, tool, async () => input as Record<string, unknown>);
}

/**
 * `soundtrack <clip> "the music" | --voice "the words"`: card_tool soundtrack, music or a voice-over mixed into the
 * clip. Music is two calls, as the tool asks: the first prepares its plan without spending and answers a
 * planVersion; the second, with it, prices and runs it.
 */
async function cmdSoundtrack(a: Args) {
	const voice = flag(a, "voice");
	const words = voice && voice !== "true" ? voice : undefined;
	const text = words ?? a.pos.slice(1).join(" ").trim();
	if (!a.pos[0] || !text)
		throw new CliError(
			'soundtrack <clip> "the music: style, mood, instruments"  ·  soundtrack <clip> --voice "the words"',
			"INVALID_PARAM",
		);
	await hosted(a, async (h) => {
		const c = await canvasFor(h, a);
		const args: Record<string, unknown> = {
			nodeId: await c.path(a.pos[0]!),
			tool: "soundtrack",
			soundtrack: words ? "voice" : "music",
			text,
		};
		if (!words && !mode.dryRun) {
			const plan = await h.call("card_tool", { canvasId: c.id, ...args });
			const planVersion = (plan.answer as { planVersion?: unknown } | undefined)?.planVersion;
			if (plan.isError || typeof planVersion !== "string")
				return report(plan, { canvas: c.id, url: c.url, tool: "card_tool" });
			args.planVersion = planVersion;
		}
		await runCalls(a, c, [{ tool: "card_tool", args }], 1200);
	});
}

export const ON_CANVAS: Record<string, (a: Args) => Promise<unknown>> = {
	selection: (a) => onCanvas(a, "read_selection", async () => ({})),
	focus: (a) =>
		onCanvas(a, "show_user", async (path) => {
			if (!a.pos.length) throw new CliError("Name at least one card to focus.", "INVALID_PARAM");
			return { nodeIds: await Promise.all(a.pos.map(path)) };
		}),
	tidy: cmdTidy,
	split: (a) =>
		making(
			a,
			"card_tool",
			async (path) => ({
				nodeId: await named(path, a.pos[0]),
				tool: "split",
				rows: num(a, "rows") ?? 2,
				cols: num(a, "cols") ?? 2,
			}),
			300,
		),
	angles: (a) =>
		making(
			a,
			"card_tool",
			async (path) => ({
				nodeId: await named(path, a.pos[0]),
				tool: "angles",
				...(flags(a, "angles").length ? { angles: flags(a, "angles") } : {}),
			}),
			600,
		),
	relight: (a) =>
		making(
			a,
			"card_tool",
			async (path) => ({
				nodeId: await named(path, a.pos[0]),
				tool: "relight",
				relightPreset: flag(a, "preset") ?? "golden",
			}),
			600,
		),
	// One new picture card that keeps its layers (`save <it> --layers` downloads them, with where each sits).
	layers: (a) =>
		making(
			a,
			"card_tool",
			async (path) => ({
				nodeId: await named(path, a.pos[0]),
				tool: "layers",
				...(num(a, "count") !== undefined ? { layerCount: num(a, "count") } : {}),
			}),
			600,
		),
	vectorize: (a) =>
		making(a, "card_tool", async (path) => ({ nodeId: await named(path, a.pos[0]), tool: "vectorize" }), 600),
	lipsync: (a) =>
		making(
			a,
			"card_tool",
			async (path) => ({
				nodeId: await named(path, a.pos[0], "clip"),
				tool: "lipsync",
				withNodeId: await named(path, flag(a, "with"), "sound card (--with)"),
			}),
			1200,
		),
	motion: (a) =>
		making(
			a,
			"card_tool",
			async (path) => ({
				nodeId: await named(path, a.pos[0], "clip"),
				tool: "motion-transfer",
				withNodeId: await named(path, flag(a, "with"), "character picture (--with)"),
			}),
			1200,
		),
	soundtrack: cmdSoundtrack,
	breakdown: (a) =>
		making(
			a,
			"break_down_video",
			async (path) => ({ nodeId: await named(path, a.pos[0], "clip"), layoutReference: has(a, "layout") }),
			900,
		),
	character: (a) =>
		making(
			a,
			"make_character",
			async (path) => {
				const name = flag(a, "name");
				if (!name)
					throw new CliError(
						'character <picture> --name "Mia" [--subject human|animal|anthro|creature] [--style auto|realistic|anime|cartoon3d|picturebook|mascot|pixel]',
						"INVALID_PARAM",
					);
				return {
					nodeId: await named(path, a.pos[0], "picture"),
					name,
					description: flag(a, "description") ?? "",
					subject: flag(a, "subject") ?? "human",
					style: flag(a, "style") ?? "auto",
				};
			},
			900,
		),
	cut: (a) =>
		onCanvas(a, "add_to_cut", async (path) => {
			if (!a.pos.length) throw new CliError("cut <card…> [--into <cut>] [--start s]", "INVALID_PARAM");
			return {
				nodeIds: await Promise.all(a.pos.map(path)),
				...(flag(a, "into") ? { cutNodeId: await path(flag(a, "into")!) } : {}),
				start: num(a, "start") ?? 0,
			};
		}),
	stage: (a) =>
		making(
			a,
			"build_director_stage",
			async (path) => {
				const idea = a.pos.join(" ").trim();
				if (!idea)
					throw new CliError(
						'stage "who is where, what they do, how each shot frames and moves" [--cast <character cards>] [--into <stage>] [--add]',
						"INVALID_PARAM",
					);
				return {
					idea,
					mode: has(a, "add") ? "add" : "replace",
					...(flag(a, "into") ? { nodeId: await path(flag(a, "into")!) } : {}),
					...(flag(a, "title") ? { title: flag(a, "title") } : {}),
					characterNodeIds: await Promise.all(flags(a, "cast").map(path)),
				};
			},
			300,
		),
	shoot: (a) =>
		making(
			a,
			"shoot_director_shot",
			async (path) => ({
				nodeId: await named(path, a.pos[0], "stage"),
				...(flag(a, "shots") ? { shots: flag(a, "shots") === "all" ? "all" : flags(a, "shots") } : {}),
			}),
			900,
		),
	do: cmdDo,
};
