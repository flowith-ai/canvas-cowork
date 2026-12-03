/**
 * Canvas tools that live in the page: handed to the user's open canvas. A login with a code has a key the browser gave
 * it, and its operations go sealed to that browser; an OAuth login's go through Flowith's hosted tools (the same
 * operation by its MCP name, relayed to whichever tab has the canvas open), and their answers are the tools' own.
 */

import { type Args, flag, flags, has, num } from "../cli/args.ts";
import { canvasOf, context, type Ctx, timeoutOf, waitAndReport } from "../cli/context.ts";
import { log, out } from "../cli/output.ts";
import { canvasUrl, type Card, cardsFrom, fetchRowsById, findCard, isUuid, readCanvas } from "../lib/desk.ts";
import { resultOf } from "../lib/generate.ts";
import { CliError } from "../lib/http.ts";
import { callHosted } from "./hosted.ts";
import {
	type CanvasResult,
	operationWaitSec,
	printedIds,
	runOnCanvas,
	SELECTION_SCRIPT,
	tidyScript,
} from "../lib/live.ts";

/**
 * A canvas from before layoutCanvas (a release not yet on that site: flowith.io until it takes the 2026-11-24 page)
 * refuses it as an unknown operation, and still answers the old getCanvasLayout and arrangeCanvasNodes. A busy canvas
 * was answered already: asking it again the old way would only wait behind the same operation.
 */
const askOlderPage = (error: unknown) =>
	error instanceof CliError && error.code === "CANVAS_ERROR" && !/\bis busy\b/.test(error.message);

/** The hosted tool that runs each canvas operation (creater-agent creator-mcp-canvas.ts MCP_NAMES). */
const HOSTED_OPERATIONS: Record<string, string> = {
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

/** Whether this login's canvas operations go through the hosted tools: it has no key from a browser. */
const viaHostedTools = (ctx: Ctx) => !ctx.session.agentKey || !ctx.session.botSessionId;

/** A canvas operation as the hosted tool of the same name runs it; its answer as the tool gives it. */
async function hostedOperation(ctx: Ctx, a: Args, convId: string, operation: string, input: Record<string, unknown>) {
	const tool = HOSTED_OPERATIONS[operation];
	if (!tool)
		throw new CliError(
			`${operation} has no hosted tool: \`tools\` lists what this login can run on the canvas (\`call <tool> '{…}'\`).`,
			"INVALID_PARAM",
		);
	const url = canvasUrl(ctx.site, convId);
	const answer = await callHosted(a, tool, { canvasId: convId, ...input });
	out({ canvas: convId, url, tool, ...answer });
}

/** Hands an operation to the browser window that has this canvas open (see lib/live.ts). */
async function browserOperation(
	ctx: Ctx,
	a: Args,
	convId: string,
	operation: string,
	input: Record<string, unknown>,
	fallbackSec: number,
) {
	const url = canvasUrl(ctx.site, convId);
	log(`Asking the open canvas to run ${operation}…`);
	const result = await runOnCanvas(
		ctx.api,
		{ sessionId: ctx.session.botSessionId, key: ctx.session.agentKey },
		ctx.userId,
		convId,
		operation,
		input,
		{
			timeoutMs: timeoutOf(a, fallbackSec),
			canvasUrl: url,
			onAccepted: () => log("The canvas took it on."),
		},
	);
	if (!result.ok)
		throw new CliError(result.error || `${operation} failed on the canvas.`, "CANVAS_ERROR", {
			operation,
			operationId: result.operationId,
			canvasUrl: url,
		});
	return result;
}

async function cmdSelection(a: Args) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	if (viaHostedTools(ctx)) {
		const answer = await callHosted(a, "read_selection", { canvasId: canvas.id });
		return out({ canvas: canvas.id, url: canvasUrl(ctx.site, canvas.id), tool: "read_selection", ...answer });
	}
	// layoutCanvas is no viewport operation on the page: queued behind another canvas operation, it is answered "busy"
	// within 8 minutes, so the read waits as long as the other layout commands do.
	let result: CanvasResult;
	try {
		result = await browserOperation(
			ctx,
			a,
			canvas.id,
			"layoutCanvas",
			{ script: SELECTION_SCRIPT },
			operationWaitSec("layoutCanvas"),
		);
	} catch (error) {
		// The old read, on a canvas that predates layoutCanvas (see askOlderPage).
		if (!askOlderPage(error)) throw error;
		result = await browserOperation(
			ctx,
			a,
			canvas.id,
			"getCanvasLayout",
			{ selectionOnly: true },
			operationWaitSec("getCanvasLayout"),
		).catch(() => {
			throw error;
		});
	}
	const layout = result.layout as { nodes?: Array<{ id: string; selected?: boolean; hidden?: boolean }> } | undefined;
	// Older canvas versions ignore selectionOnly and still return the full layout.
	const nodeIds =
		printedIds(result.data) ??
		result.nodeIds ??
		layout?.nodes?.filter((node) => node.selected && !node.hidden).map((node) => node.id);
	if (!Array.isArray(nodeIds))
		throw new CliError(
			"The browser did not return the current selection. Bring the canvas forward and try again.",
			"CANVAS_ERROR",
		);
	const selected = [...new Set(nodeIds.filter(isUuid))];
	const byId = new Map<string, Card>();
	for (let i = 0; i < selected.length; i += 100) {
		const rows = await fetchRowsById(ctx.api, selected.slice(i, i + 100));
		for (const card of cardsFrom(rows.filter((row) => row.conv_id === canvas.id))) byId.set(card.id, card);
	}
	out({
		canvas: canvas.id,
		url: canvasUrl(ctx.site, canvas.id),
		cards: selected.map((id) => {
			const card = byId.get(id);
			if (!card) return { id, ref: id.slice(0, 8), status: "unsaved" };
			const { ref, kind, title, status } = resultOf(card);
			return { id, ref, kind, title, status };
		}),
	});
}

async function onCanvas(
	a: Args,
	operation: string,
	build: (cards: Card[]) => Record<string, unknown>,
	waitSec = 0,
	older?: { operation: string; build: (cards: Card[]) => Record<string, unknown> },
) {
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const cards = await readCanvas(ctx.api, canvas.id);
	const input = build(cards);
	if (viaHostedTools(ctx)) return hostedOperation(ctx, a, canvas.id, operation, input);
	let res: CanvasResult;
	try {
		res = await browserOperation(ctx, a, canvas.id, operation, input, operationWaitSec(operation, waitSec));
	} catch (error) {
		// The same request in the operation an older page still has (see askOlderPage).
		if (!older || !askOlderPage(error)) throw error;
		res = await browserOperation(
			ctx,
			a,
			canvas.id,
			older.operation,
			older.build(cards),
			operationWaitSec(older.operation, waitSec),
		).catch(() => {
			throw error;
		});
	}
	// A layout names the cards it moved.
	const ids = (res.nodeIds ?? (res.changedNodeIds as string[] | undefined) ?? []).filter((id) => isUuid(id));
	const { kind: _k, ok: _ok, nodeIds: _n, ...extra } = res;
	if (waitSec && ids.length && !has(a, "no-wait")) {
		const rows = cardsFrom(await fetchRowsById(ctx.api, ids));
		const generating = rows.filter((c) => c.status === "running" || c.status === "init").map((c) => c.id);
		if (generating.length) return waitAndReport(ctx, a, canvas.id, ids, waitSec, { operation, ...extra }, [], false);
	}
	const rows = ids.length ? cardsFrom(await fetchRowsById(ctx.api, ids)) : [];
	const results = new Map(rows.map((card) => [card.id, resultOf(card)]));
	out({
		canvas: canvas.id,
		url: canvasUrl(ctx.site, canvas.id),
		operation,
		...extra,
		cards: ids.map((id) => results.get(id) ?? { id, ref: id.slice(0, 8) }),
	});
}

const idOf = (cards: Card[], ref: string | undefined, what = "card") => {
	if (!ref) throw new CliError(`Name the ${what}.`, "INVALID_PARAM");
	return findCard(cards, ref).id;
};

export const ON_CANVAS: Record<string, (a: Args) => Promise<unknown>> = {
	selection: cmdSelection,
	focus: (a) =>
		onCanvas(a, "focusCanvasNodes", (cards) => {
			if (!a.pos.length) throw new CliError("Name at least one card to focus.", "INVALID_PARAM");
			return { nodeIds: a.pos.map((r) => idOf(cards, r)) };
		}),
	tidy: (a) =>
		onCanvas(
			a,
			"layoutCanvas",
			(cards) => ({
				script: tidyScript(
					a.pos.map((r) => idOf(cards, r)),
					flag(a, "as"),
				),
			}),
			0,
			{
				operation: "arrangeCanvasNodes",
				build: (cards) => ({
					...(a.pos.length ? { nodeIds: a.pos.map((r) => idOf(cards, r)) } : {}),
					...(flag(a, "as") ? { layout: flag(a, "as") } : {}),
				}),
			},
		),
	split: (a) =>
		onCanvas(
			a,
			"cardTool",
			(cards) => ({
				nodeId: idOf(cards, a.pos[0]),
				tool: "split",
				rows: num(a, "rows") ?? 2,
				cols: num(a, "cols") ?? 2,
			}),
			300,
		),
	angles: (a) =>
		onCanvas(
			a,
			"cardTool",
			(cards) => ({
				nodeId: idOf(cards, a.pos[0]),
				tool: "angles",
				...(flags(a, "angles").length ? { angles: flags(a, "angles") } : {}),
			}),
			600,
		),
	relight: (a) =>
		onCanvas(
			a,
			"cardTool",
			(cards) => ({ nodeId: idOf(cards, a.pos[0]), tool: "relight", relightPreset: flag(a, "preset") ?? "golden" }),
			600,
		),
	lipsync: (a) =>
		onCanvas(
			a,
			"cardTool",
			(cards) => ({
				nodeId: idOf(cards, a.pos[0], "clip"),
				tool: "lipsync",
				withNodeId: idOf(cards, flag(a, "with"), "sound card (--with)"),
			}),
			1200,
		),
	motion: (a) =>
		onCanvas(
			a,
			"cardTool",
			(cards) => ({
				nodeId: idOf(cards, a.pos[0], "clip"),
				tool: "motion-transfer",
				withNodeId: idOf(cards, flag(a, "with"), "character picture (--with)"),
			}),
			1200,
		),
	soundtrack: (a) =>
		onCanvas(
			a,
			"cardTool",
			(cards) => ({
				nodeId: idOf(cards, a.pos[0], "clip"),
				tool: "soundtrack",
				soundtrack: flag(a, "voice") ? "voice" : "music",
				...(flag(a, "voice") && flag(a, "voice") !== "true" ? { text: flag(a, "voice") } : {}),
			}),
			1200,
		),
	breakdown: (a) =>
		onCanvas(
			a,
			"breakdownVideo",
			(cards) => ({ nodeId: idOf(cards, a.pos[0], "clip"), layoutReference: has(a, "layout") }),
			900,
		),
	character: (a) =>
		onCanvas(
			a,
			"makeCharacter",
			(cards) => {
				const name = flag(a, "name");
				if (!name)
					throw new CliError(
						'character <picture> --name "Mia" [--subject human|animal|anthro|creature] [--style auto|realistic|anime|cartoon3d|picturebook|mascot|pixel]',
						"INVALID_PARAM",
					);
				return {
					nodeId: idOf(cards, a.pos[0], "picture"),
					name,
					description: flag(a, "description") ?? "",
					subject: flag(a, "subject") ?? "human",
					style: flag(a, "style") ?? "auto",
				};
			},
			900,
		),
	cut: (a) =>
		onCanvas(a, "addToCut", (cards) => ({
			nodeIds: a.pos.map((r) => idOf(cards, r)),
			...(flag(a, "into") ? { cutNodeId: idOf(cards, flag(a, "into"), "cut") } : {}),
			start: num(a, "start") ?? 0,
		})),
	stage: (a) =>
		onCanvas(
			a,
			"buildDirectorStage",
			(cards) => {
				const idea = a.pos.join(" ").trim();
				if (!idea)
					throw new CliError(
						'stage "who is where, what they do, how each shot frames and moves" [--cast <character cards>] [--into <stage>] [--add]',
						"INVALID_PARAM",
					);
				return {
					idea,
					mode: has(a, "add") ? "add" : "replace",
					...(flag(a, "into") ? { nodeId: idOf(cards, flag(a, "into"), "stage") } : {}),
					...(flag(a, "title") ? { title: flag(a, "title") } : {}),
					characterNodeIds: flags(a, "cast").map((r) => idOf(cards, r)),
				};
			},
			300,
		),
	shoot: (a) =>
		onCanvas(a, "shootDirectorShot", (cards) => ({
			nodeId: idOf(cards, a.pos[0], "stage"),
			...(flag(a, "shots") ? { shots: flag(a, "shots") === "all" ? "all" : flags(a, "shots") } : {}),
		})),
	do: (a) => {
		const operation = a.pos[0];
		if (!operation)
			throw new CliError(
				"do <operation> --input '{…}'  (an operation the canvas runs for Flo; ids are full card ids)",
				"INVALID_PARAM",
			);
		const raw = flag(a, "input") ?? a.pos[1] ?? "{}";
		let input: Record<string, unknown>;
		try {
			input = JSON.parse(raw);
		} catch {
			throw new CliError("--input must be a JSON object.", "INVALID_PARAM");
		}
		if (input === null || Array.isArray(input) || typeof input !== "object")
			throw new CliError("--input must be a JSON object.", "INVALID_PARAM");
		return onCanvas(a, operation, () => input, 900);
	},
};
