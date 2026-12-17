/**
 * A stand-in Flowith (Supabase auth + PostgREST + worker) for running the real CLI end to end in tests: it serves a
 * small canvas and catalogue, records every request, and answers generation calls as each test says.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { b64url, openWith, sealWith } from "../lib/login-relay.ts";
import { pinnedContract } from "../mcp-contract.ts";
import { type CardFile, type CardOp, fakeFolder } from "./fake-folder.ts";
import { schemaErrors } from "./json-schema.ts";

/**
 * The runtime the real CLI runs under in these tests: Bun by default, `CW_TEST_RUNTIME=node` for Node
 * (`node scripts/index.ts`, type stripping), so the suite proves both. With `CW_TEST_BUILT=1` it runs the built file
 * (dist/canvas-cowork.mjs, scripts/build.ts) as npx and the skill do, on any Node from 18 (`bun run test:built`).
 */
export const RUNTIME = process.env.CW_TEST_RUNTIME || "bun";
const ENTRY = process.env.CW_TEST_BUILT
	? join(import.meta.dir, "..", "..", "dist", "canvas-cowork.mjs")
	: join(import.meta.dir, "..", "index.ts");
export const cliCommand = (...args: string[]) => [RUNTIME, ENTRY, ...args];
/** The runtime's Node major version (Bun's own says what it matches). */
export const RUNTIME_NODE = Number(
	execFileSync(RUNTIME, ["-e", "process.stdout.write(process.versions.node.split('.')[0])"], { encoding: "utf8" }),
);
/** Whether the runtime watches a folder with everything in it (`sync --watch`): on Linux, Node 20 and later, and Bun. */
export const WATCHES_FOLDERS = process.platform !== "linux" || RUNTIME === "bun" || RUNTIME_NODE >= 20;

/**
 * The hosted tools' input schemas as the pinned contract gives them (scripts/mcp-contract.ts): every call a command
 * makes is checked against its tool's, as the server checks it, and what fails is kept here (each test file's last
 * test asserts none).
 */
const contract = pinnedContract();
const contractTools = new Map(contract.audiences.user.tools.map((tool) => [tool.name, tool.inputSchema]));
export const contractViolations: string[] = [];
const offContract = (name: string, args: unknown) => {
	const schema = contractTools.get(name);
	if (!schema) return [`${name}: no such tool in the pinned contract`];
	return schemaErrors(schema, args).map((error) => `${name} ${error}`);
};
/** A stand-in answer of a tool whose answer the contract gives (list_models): checked as the CLI's reading of it. */
const offAnswer = (name: string, answer: unknown) => {
	const schema = contract.outputs[name];
	return schema ? schemaErrors(schema, answer).map((error) => `${name} answer ${error}`) : [];
};

export const USER = "11111111-1111-4111-8111-111111111111";
export const CONV = "22222222-2222-4222-8222-222222222222";
/** The canvas create_canvas makes. */
export const NEW_CONV = "44444444-4444-4444-8444-444444444444";
/** The team a team canvas (`team: true`) belongs to. */
export const TEAM = "33333333-3333-4333-8333-333333333333";
const agentKey = b64url(crypto.getRandomValues(new Uint8Array(32)));
export const ids = {
	group: "a0000000-0000-4000-8000-000000000001",
	image: "a1000000-0000-4000-8000-000000000002",
	running: "a2000000-0000-4000-8000-000000000003",
	failed: "a3000000-0000-4000-8000-000000000004",
	video: "a4000000-0000-4000-8000-000000000005",
	text: "a5000000-0000-4000-8000-000000000006",
	finishedAgent: "a6000000-0000-4000-8000-000000000007",
};

const imageRequest = {
	kind: "image",
	body: { target_feature: "image_generation", model: "z-image-turbo", messages: [{ role: "user", content: "a cat" }] },
};
const at = "2026-11-17T00:00:00.000Z";
const row = (id: string, type: string, data: Record<string, unknown>, x = 0, y = 0, width = 384, height = 384) => ({
	id,
	conv_id: CONV,
	type,
	p_id: CONV,
	position: { x, y },
	width,
	height,
	data,
	created_at: at,
	prompt: null,
});

export function canvasRows() {
	return [
		row(ids.group, "11", { name: "Group" }, 2000, 0, 464, 560),
		row(
			ids.image,
			"2",
			{
				isImage: true,
				mode: "image_generation",
				value: "https://cdn.test/a.png",
				status: "finished",
				model: "z-image-turbo",
				title: "Cat",
				aspect_ratio: "1:1",
			},
			0,
			0,
		),
		row(
			ids.running,
			"2",
			{
				isImage: true,
				mode: "image_generation",
				value: "",
				status: "running",
				model: "z-image-turbo",
				title: "Running",
				madeBy: "claude-code",
				agentRequest: imageRequest,
			},
			500,
			0,
		),
		row(
			ids.failed,
			"2",
			{
				isImage: true,
				mode: "image_generation",
				value: "",
				status: "failed",
				error: "provider_error",
				model: "z-image-turbo",
				title: "Failed",
				madeBy: "claude-code",
				agentRequest: imageRequest,
			},
			1000,
			0,
		),
		row(
			ids.video,
			"13",
			{
				videoId: "https://cdn.test/v.mp4",
				status: "finished",
				model: "seedance-2.5-flash",
				title: "Clip",
				aspect_ratio: "16:9",
				duration: 5,
			},
			0,
			600,
			384,
			216,
		),
		row(
			ids.text,
			"2",
			{ value: "hello there", mode: "text", status: "finished", title: "Note", tag: { text: "User Upload" } },
			500,
			600,
			384,
			520,
		),
		row(
			ids.finishedAgent,
			"2",
			{
				isImage: true,
				mode: "image_generation",
				value: "https://cdn.test/b.png",
				status: "finished",
				model: "z-image-turbo",
				title: "Done",
				madeBy: "claude-code",
				agentRequest: imageRequest,
			},
			1500,
			0,
		),
	];
}

export const catalog = {
	"z-image-turbo": {
		media: "image",
		title: "Z Image Turbo",
		consume_num: 5,
		price: { completion: 5000, prompt: 0 },
		supportedAspectRatios: ["1:1", "16:9"],
		supportsImageInput: true,
	},
	"unpriced-image": { media: "image", title: "Unpriced Image", supportedAspectRatios: ["1:1"] },
	// Priced per size and reference picture as its route charges it (prod /models, 2026-11-26).
	"gemini-3.1-flash-image": {
		media: "image",
		title: "Nano Banana 2",
		supportedAspectRatios: ["1:1", "16:9"],
		supportedImageSizes: ["1k", "2k", "4k"],
		supportsImageInput: true,
		estimatedPriceBySize: { default: 45, "1k": 45, "2k": 90, "4k": 135 },
		price: { completion: 45000, prompt: 0 },
	},
	"seedance-2.5-flash": {
		media: "video",
		title: "Seedance 2.5 Flash",
		supportedDurations: ["-1", "4", "5", "10"],
		supportedResolutions: ["480p", "720p"],
		supportedAspectRatios: ["adaptive", "16:9", "9:16", "1:1"],
		pricePerSecond: { audioOff: 80704, audioOn: 80704 },
		price: { completion: 403520, prompt: 0 },
		estimatedPricePer5s: 406.88,
		supportsAudio: true,
		supportsMultimodalRef: true,
		supportsFirstFrame: true,
	},
	"seedance-2.5": {
		supportsDraft: true,
		media: "video",
		title: "Seedance 2.5",
		supportedDurations: ["-1", "4", "5", "10"],
		supportedResolutions: ["480p", "720p", "1080p"],
		supportedAspectRatios: ["adaptive", "16:9", "9:16", "1:1"],
		pricePerSecond: { audioOff: 123600, audioOn: 123600 },
		price: { completion: 616800, prompt: 0 },
		estimatedPricePer5s: 621.944,
		supportsAudio: true,
		supportsMultimodalRef: true,
		supportsFirstFrame: true,
	},
	"kling-video/v4": {
		media: "video",
		title: "Kling 4.0",
		supportedDurations: ["3", "5", "10"],
		supportedResolutions: ["720p", "1080p"],
		supportedAspectRatios: ["16:9", "9:16", "1:1"],
		pricePerSecond: { audioOff: 305500, audioOn: 305500 },
		pricePerSecondByResolution: {
			"720p": { audioOff: 204100, audioOn: 204100 },
			"1080p": { audioOff: 305500, audioOn: 305500 },
		},
		price: { completion: 1527500, prompt: 0 },
		supportsMultimodalRef: true,
		supportsFirstFrame: true,
		referenceAssetLimits: { total: 15, image: 10, video: 5, audio: 0 },
	},
	"muse-video": {
		media: "video",
		title: "Muse Video",
		supportedDurations: ["5"],
		supportedResolutions: ["720p"],
		supportedAspectRatios: ["16:9"],
		pricePerSecond: { audioOff: 3000, audioOn: 3000 },
		price: { completion: 15000, prompt: 0 },
	},
	"gemini-3.8-flash": { media: "text", title: "Gemini 3.8 Flash", price: { prompt: 1, completion: 4 } },
	"elevenlabs-v3": { media: "tool", title: "ElevenLabs v3", audioPricing: { credits: 100, per: "1k_chars" } },
	"suno-chirp-v6": { media: "tool", title: "Suno v6", audioPricing: { credits: 120, per: "song" } },
};

/**
 * The worker's own clip price (flo-workers calculateVideoPrice, dev 8ccc1028) for the stand-in /video/price:
 * Seedance by tokens (width × height × (24 s + 1) / 1024, ceiled) at its rate per resolution; 422 for a source clip
 * the worker would measure.
 */
const SEEDANCE_RATES: Record<string, Record<string, number>> = {
	"seedance-2.5-flash": { base: 8.4 },
	"seedance-2.5": { base: 12.84, "1080p": 14.04 },
};
const PIXELS: Record<string, Record<string, [number, number]>> = {
	"480p": { "16:9": [854, 480] },
	"720p": { "16:9": [1280, 720], "9:16": [720, 1280] },
	"1080p": { "16:9": [1920, 1080] },
};
export function workerVideoPrice(input: any, model: string): number | undefined {
	if (input.video_urls?.length && model.startsWith("kling")) return undefined;
	const rates = SEEDANCE_RATES[model];
	if (!rates) return undefined;
	const [w, h] = PIXELS[input.resolution ?? "720p"]![input.aspect_ratio ?? "16:9"] ?? PIXELS["720p"]!["16:9"]!;
	const tokens = Math.ceil((w * h * (Number(input.duration ?? 5) * 24 + 1)) / 1024);
	return (tokens * (rates[input.resolution] ?? rates.base!)) / 1000;
}

export interface Recorded {
	method: string;
	path: string;
	body: unknown;
}

export interface UsageRecord {
	model: string;
	req_id: string;
	tokens_used: number;
	billing_unit_price: number | null;
	created_at: string;
	conv_id: string;
	reason?: string | null;
}

export interface FakeOptions {
	/** A worker from before the code login's mailbox (flo-workers routers/cli-login): it answers 404. */
	noCliLogin?: boolean;
	/** The responding canvas window; omitted to leave the command unanswered. */
	browser?: (command: Record<string, unknown>) => { ack?: boolean; result?: Record<string, unknown> };
	/**
	 * The hosted tools' answer to a tools/call (the stand-in MCP server at /mcp): the tool's content, by default its
	 * arguments echoed back as `{ status: "done", tool, arguments }`. `sse` answers as an event stream.
	 */
	mcpCall?: (
		name: string,
		args: Record<string, unknown>,
	) => { content: unknown[]; isError?: boolean; sse?: boolean } | undefined;
	/** The hosted server's generate_video takes `draft`, and it has rename_canvas (dev, before their release). */
	mcpNewer?: boolean;
	/** Answers the next tools/call with 401 this many times (an access token that expired meanwhile). */
	mcpExpired?: number;
	/** The hosted server is from before list_models (`models` reads the catalogue instead). */
	mcpOlder?: boolean;
	/** The hosted server's picture tools list `background` (the inputs some image models take besides words). */
	mcpPictureInputs?: boolean;
	/**
	 * How a generation submit is answered: ok; an HTTP refusal; the gateway giving up on the worker (504); or the
	 * connection breaking off mid-answer (the CLI sees a network error).
	 */
	submit?: "ok" | "drop" | "reset" | { status: number; body: unknown };
	/** Usage records the canvas has (they may be added while a test runs). */
	usage?: UsageRecord[];
	/** A usage record the worker writes when a submit is accepted (the precharge). */
	precharge?: (model: string) => UsageRecord | undefined;
	/** Supabase's answer about the sign-in (403: it was ended, e.g. a Disconnect in Flowith). */
	userStatus?: number;
	/** false: the worker doesn't know this login as an agent sign-in (an older page gave the browser's own). */
	agentSession?: boolean;
	/** A team canvas (its charges go to the team's payer, out of the user's sight). */
	team?: boolean;
	/** GET /user/paid-member `modelRates` (the user's own discounts); a number: that HTTP status instead. */
	modelRates?: Record<string, number> | number;
	/** GET /team `model_rates` of the team canvas's team (its Studio plan's prices); null: list prices. */
	teamRates?: Record<string, number> | null;
	/** false: a submitted card stays generating (the worker hasn't written its result yet). */
	finish?: boolean;
	/**
	 * A retry's claim (a PATCH conditioned on the retry mark) gets no answer (504): "drop" after it was made,
	 * "drop-unmade" without it having been made.
	 */
	claimAnswer?: "drop" | "drop-unmade";
	/** The user may read the canvas but not change it (row-level security): every PATCH changes nothing. */
	readOnly?: boolean;
	/** Only these cards may not be changed (row-level security on some rows). */
	readOnlyIds?: string[];
	/** Pause a read of cards after its answer is made (it answers with the cards as they were), or a PATCH before it applies. */
	afterNodeRead?: () => Promise<void>;
	beforeNodePatch?: () => Promise<void>;
	/** Reads of cards fail with this status. */
	nodeReadStatus?: number;
	/** PATCHes of cards are refused with this status, changing nothing. */
	patchStatus?: number;
	/** A PATCH of cards is made, but its answer never comes back (504). */
	dropPatchReply?: boolean;
	/** The canvas folder is the canvas's cards (flo-workers writes.ts): every card a file, a commit changes the cards. */
	cardFolder?: boolean;
}

/** A card's data, also when an old row keeps it as a JSON string. */
const dataOf = (r: { data?: unknown }): Record<string, any> =>
	typeof r.data === "string" ? JSON.parse(r.data) : ((r.data as Record<string, any>) ?? {});

/**
 * The cards as the canvas folder names them (flo-workers content.ts, simplified): a group a folder, a card a file named
 * by its title with its kind's extension; a text card's file its text, a picture's, clip's or sound's its address.
 */
function cardFolderOf(rows: Array<Record<string, any>>) {
	const live = () => rows.filter((r) => !r.is_delete);
	const groups = () => live().filter((r) => r.type === "11");
	const stemOf = (name: string) => name.replace(/\.[^.]+$/u, "");
	const extOf = (r: Record<string, any>) => {
		const d = dataOf(r);
		return r.type === "13" ? ".mp4" : r.type === "21" ? ".mp3" : d.isImage ? ".png" : ".md";
	};
	const files = (): CardFile[] => {
		const taken = new Set<string>();
		const out: CardFile[] = [];
		for (const r of live()) {
			if (r.type === "11") continue;
			const d = dataOf(r);
			const group = d.group_id ? groups().find((g) => g.id === d.group_id) : undefined;
			const dir = group ? `${dataOf(group).name ?? "Group"}/` : "";
			const stem = `${dir}${d.customTitle ?? d.title ?? d.name ?? "Untitled"}`;
			let path = `${stem}${extOf(r)}`;
			for (let n = 2; taken.has(path); n++) path = `${stem} (${n})${extOf(r)}`;
			taken.add(path);
			const content = extOf(r) === ".md" ? String(d.value ?? "") : String(d.value || d.videoId || d.audioUrl || "");
			out.push({ path, bytes: new TextEncoder().encode(content), id: r.id });
		}
		return out;
	};
	const dirs = () =>
		groups()
			.map((g) => ({ path: String(dataOf(g).name ?? "Group"), id: g.id as string }))
			.filter((dir) => files().some((file) => file.path.startsWith(`${dir.path}/`)));
	/** The group a folder is: the one of that name, or a new one. */
	const groupNamed = (name: string) => {
		const found = groups().find((g) => dataOf(g).name === name);
		if (found) return found.id as string;
		const id = crypto.randomUUID();
		rows.push({ ...canvasRows()[0]!, id, data: { name }, created_at: new Date().toISOString() });
		return id;
	};
	const change = (id: string, fn: (d: Record<string, any>) => void) => {
		const r = rows.find((x) => x.id === id)!;
		const d = dataOf(r);
		fn(d);
		r.data = d;
	};
	const placeIn = (d: Record<string, any>, path: string) => {
		const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
		if (dir) d.group_id = groupNamed(dir);
		else delete d.group_id;
	};
	const holding = () =>
		new Set(
			groups()
				.filter((g) => live().some((r) => r.type !== "11" && dataOf(r).group_id === g.id))
				.map((g) => g.id),
		);
	const apply = (ops: CardOp[], agent: string | null) => {
		const held = holding();
		for (const op of ops) {
			if (op.op === "write")
				change(op.id, (d) => {
					d.value = new TextDecoder().decode(op.bytes);
				});
			else if (op.op === "delete") rows.find((x) => x.id === op.id)!.is_delete = true;
			else if (op.op === "move")
				change(op.id, (d) => {
					const stem = stemOf(op.to.slice(op.to.lastIndexOf("/") + 1));
					d.title = stem;
					d.customTitle = stem;
					placeIn(d, op.to);
				});
			else {
				const stem = stemOf(op.path.slice(op.path.lastIndexOf("/") + 1));
				const d: Record<string, any> = {
					value: new TextDecoder().decode(op.bytes),
					mode: "text",
					status: "finished",
					title: stem,
					customTitle: stem,
					...(agent ? { madeBy: agent } : {}),
				};
				placeIn(d, op.path);
				rows.push({
					...canvasRows()[0]!,
					id: crypto.randomUUID(),
					type: "2",
					data: d,
					created_at: new Date().toISOString(),
				});
			}
		}
		// A group the commit left with nothing in it goes, as an empty folder does.
		const still = holding();
		for (const g of groups()) if (held.has(g.id) && !still.has(g.id)) g.is_delete = true;
	};
	return { files, dirs, apply };
}

/** A filter the stand-in doesn't know fails the test instead of passing every row. */
function unsupported(key: string, cond: string): never {
	throw new Error(`fake PostgREST: unsupported filter ${key}=${cond}`);
}

/** Whether a row passes PostgREST filters (`col=eq.v`, `is.null`, `in.(…)`, `not.is.true`; `data->>key` reads data). */
function passes(row: Record<string, any>, params: URLSearchParams) {
	for (const [key, cond] of params) {
		if (["select", "order", "limit", "offset"].includes(key)) continue;
		// The whole data compared as jsonb (key order doesn't matter).
		if (key === "data") {
			if (
				cond === "is.null"
					? row.data !== null && row.data !== undefined
					: !cond.startsWith("eq.")
						? unsupported(key, cond)
						: !isDeepStrictEqual(row.data, JSON.parse(cond.slice(3)))
			)
				return false;
			continue;
		}
		const json = /^data->>(.+)$/.exec(key);
		const raw = json ? row.data?.[json[1]!] : row[key];
		const value =
			raw === undefined || raw === null ? null : typeof raw === "object" ? JSON.stringify(raw) : String(raw);
		if (
			cond === "is.null"
				? value !== null
				: cond === "not.is.true"
					? value === "true"
					: cond.startsWith("eq.")
						? value !== cond.slice(3)
						: cond.startsWith("neq.")
							? value === null || value === cond.slice(4)
							: cond.startsWith("in.(")
								? !cond
										.slice(4, -1)
										.split(",")
										.includes(value ?? "")
								: unsupported(key, cond)
		)
			return false;
	}
	return true;
}

/** A precharge record as the worker writes it when it takes a request: now, under a fresh attempt id. */
export const precharge =
	(credits: number) =>
	(model: string): UsageRecord => ({
		model,
		req_id: crypto.randomUUID(),
		tokens_used: credits * 1000,
		billing_unit_price: null,
		created_at: new Date().toISOString(),
		conv_id: CONV,
	});

export function fakeFlowith(opts: FakeOptions = {}) {
	const requests: Recorded[] = [];
	/** Every Realtime topic a socket joined. */
	const joins: string[] = [];
	/**
	 * The code login's mailboxes (flo-workers routers/cli-login), by code: the page's answer and the CLI's proof, one
	 * each (the same one again is fine), and a proof only once there is an answer.
	 */
	const mailboxes = new Map<string, { message: unknown; ack?: unknown }>();
	const cliLogin = (p: string, body: unknown) => {
		const { code, message, ack } = (body ?? {}) as { code?: unknown; message?: unknown; ack?: unknown };
		if (opts.noCliLogin) return Response.json({ error: "Not Found" }, { status: 404 });
		if (typeof code !== "string" || !/^[A-Za-z0-9_-]{24,64}$/.test(code))
			return Response.json({ error: "invalid_request" }, { status: 400 });
		const box = mailboxes.get(code);
		if (p === "/cli-login/message/poll") return Response.json({ message: box?.message ?? null });
		if (p === "/cli-login/ack/poll") return Response.json({ ack: box?.ack ?? null });
		if (p === "/cli-login/message") {
			if (box && !isDeepStrictEqual(box.message, message)) return Response.json({ error: "answered" }, { status: 409 });
			if (!box) mailboxes.set(code, { message });
			return Response.json({ ok: true });
		}
		if (p === "/cli-login/ack") {
			if (!box || (box.ack !== undefined && !isDeepStrictEqual(box.ack, ack)))
				return Response.json({ error: box ? "acknowledged" : "no_message" }, { status: 409 });
			box.ack = ack;
			return Response.json({ ok: true });
		}
		return Response.json({ error: "Not Found" }, { status: 404 });
	};
	const rows = canvasRows();
	const usage = opts.usage ?? [];
	const hangUp = Bun.listen({
		hostname: "localhost",
		port: 0,
		socket: { open: (socket) => void socket.end(), data: () => {} },
	});
	const holds: Array<{
		match: (method: string, url: URL) => boolean;
		arrive: () => void;
		gate: Promise<void>;
		taken?: boolean;
	}> = [];
	/**
	 * Holds back the answer to the next request that matches: it is made when the request arrives (so a read answers
	 * with the canvas as it was then) and delivered on release — a slow network, as the CLI meets it.
	 */
	const hold = (match: (method: string, url: URL) => boolean) => {
		let arrive!: () => void;
		let release!: () => void;
		const arrived = new Promise<void>((r) => (arrive = r));
		holds.push({ match, arrive, gate: new Promise<void>((r) => (release = r)) });
		return { arrived, release };
	};
	const failing: Array<{ match: (method: string, url: URL) => boolean; times: number }> = [];
	/** Answers the next `times` requests that match with a 503, as a worker that is down for a moment. */
	const fail = (match: (method: string, url: URL) => boolean, times = 1) => void failing.push({ match, times });
	let title = "Test canvas";
	/** The canvas's shared folder (Flowith Next's /canvas-folder). */
	const folder = fakeFolder(opts.cardFolder ? cardFolderOf(rows) : undefined);
	const server = Bun.serve<undefined>({
		hostname: "localhost",
		port: 0,
		async fetch(req, server) {
			const url = new URL(req.url);
			if (url.pathname === "/realtime/v1/websocket" && server.upgrade(req)) return;
			// A folder file goes up as its bytes.
			const bytes = req.method === "PUT" && url.pathname.startsWith("/canvas-folder/");
			const body =
				req.method === "GET"
					? undefined
					: bytes
						? new Uint8Array(await req.arrayBuffer())
						: await req.text().then((t) => {
								try {
									return JSON.parse(t);
								} catch {
									return t;
								}
							});
			requests.push({ method: req.method, path: url.pathname + url.search, body });
			const down = failing.find((f) => f.times > 0 && f.match(req.method, url));
			if (down) {
				down.times--;
				return Response.json({ error: "Service unavailable" }, { status: 503 });
			}
			const answer = await handle(req, url, body);
			const held = holds.find((h) => !h.taken && h.match(req.method, url));
			if (held) {
				held.taken = true;
				held.arrive();
				await held.gate;
			}
			return answer;
		},
		websocket: {
			async message(ws, raw) {
				const { topic, event, payload, ref } = JSON.parse(String(raw));
				if (event === "phx_join") {
					joins.push(topic);
					ws.subscribe(topic);
					ws.send(JSON.stringify({ topic, ref, event: "phx_reply", payload: { status: "ok" } }));
					return;
				}
				// Broadcasts reach every other socket on the topic (as Realtime's `self: false`).
				if (event === "broadcast" && payload?.event !== "bot_action") {
					ws.publish(topic, String(raw));
					return;
				}
				if (payload?.event !== "bot_action" || !opts.browser) return;
				const { sessionId, actionId, sealed } = payload.payload;
				const context = `${sessionId}:${actionId}`;
				const opened = await openWith<{ command: Record<string, unknown> }>(agentKey, context, sealed);
				if (!opened) return;
				const { command } = opened;
				const { ack, result } = opts.browser(command);
				const respond = (response: Record<string, unknown>) =>
					ws.send(
						JSON.stringify({
							topic,
							event: "broadcast",
							payload: { event: "bot_response", payload: { actionId, ...response } },
						}),
					);
				if (ack) respond({ type: "ack" });
				if (result)
					respond({
						type: "result",
						sealed: await sealWith(agentKey, `${context}:result`, { operationId: command.operationId, ...result }),
					});
			},
		},
	});
	/** The stand-in hosted MCP server (Streamable HTTP, one session): its tools, and every call made of them. */
	const tool = (name: string, properties: Record<string, unknown> = {}, readOnly = false) => ({
		name,
		description: `${name} (stand-in).`,
		inputSchema: { type: "object", properties },
		...(readOnly ? { annotations: { readOnlyHint: true } } : {}),
	});
	const MCP_TOOLS = [
		tool("list_canvases", {}, true),
		tool("generate_image", {
			prompt: { type: "string" },
			...(opts.mcpPictureInputs ? { background: { type: "string" } } : {}),
		}),
		tool("card_tool"),
		...[
			"create_canvas",
			"list",
			"read",
			"write",
			"move",
			"delete",
			"read_selection",
			"layout_canvas",
			"show_user",
			"generate_text",
			"generate_audio",
			"get_task",
			"quote_plan",
			"upscale_image",
			"make_transparent_image",
			"video_action",
			"break_down_video",
			"make_character",
			"add_to_cut",
			"build_director_stage",
			"shoot_director_shot",
			"credits",
		].map((name) => tool(name)),
		tool("edit_image", opts.mcpPictureInputs ? { background: { type: "string" } } : {}),
		tool("generate_video", { prompt: { type: "string" }, ...(opts.mcpNewer ? { draft: { type: "boolean" } } : {}) }),
		...(opts.mcpNewer ? [tool("rename_canvas")] : []),
		...(opts.mcpOlder ? [] : [tool("list_models", { kind: { type: "string" }, canvasId: { type: "string" } }, true)]),
	];
	/** Every tools/call, in order. */
	const mcpCalls: Array<{ name: string; args: Record<string, any> }> = [];
	let tasks = 0;
	/** What the stand-in tools answer when a test doesn't say: work starts (a task), get_task finds it done. */
	const mcpDefault = (name: string, args: Record<string, any>): unknown => {
		if (name === "create_canvas") return { canvasId: NEW_CONV, title: args.title, url: `${origin}/conv/${NEW_CONV}` };
		if (name === "get_task")
			return {
				status: "done",
				taskId: args.taskId,
				card: "a1000000",
				canvasId: CONV,
				results: [{ kind: "image", title: "Made", url: "https://cdn.test/made.png" }],
			};
		if (name === "generate_text")
			return {
				status: "generating",
				tasks: (args.models ?? ["default"]).map((model: string) => ({
					model,
					taskId: `task-${++tasks}`,
					card: "a5000000",
				})),
				credits: 1,
			};
		if (
			/^(generate_|edit_image|make_transparent|upscale_image|card_tool|break_down|make_character|build_director|shoot_director)/.test(
				name,
			)
		)
			return {
				status: "generating",
				taskId: `task-${++tasks}`,
				card: "a1000000",
				canvasId: CONV,
				credits: 5,
				next: "Call get_task.",
			};
		if (name === "list_models")
			return {
				models: [
					{
						kind: "text",
						id: "gemini-3.8-flash",
						name: "Gemini 3.8 Flash",
						tier: "standard",
						tools: ["generate_text"],
						price: { per: "1k_tokens", input: 0.3, output: 2.5, callAtMost: 12 },
						payable: true,
					},
					{
						kind: "image",
						id: "dola-seedream-5-5-261028",
						name: "Seedream 5.5",
						tier: "standard",
						tools: ["generate_image", "edit_image"],
						default: true,
						price: { per: "image", credits: 21 },
						payable: true,
					},
					{
						kind: "image",
						id: "nano-banana-3",
						name: "Nano Banana 3",
						tier: "advanced",
						tools: ["generate_image", "edit_image"],
						params: {
							outputFormats: ["png", "jpeg", "webp", "svg"],
							backgrounds: ["auto", "transparent", "opaque"],
							webSearch: true,
							contextFiles: { video: { max: 1, maxBytes: 15_000_000 }, pdf: { max: 1, maxBytes: 15_000_000 } },
							byMode: { "image-edit": { maskEdit: true } },
						},
						price: { per: "image", credits: 80 },
						payable: true,
					},
					{
						kind: "image",
						id: "nano-banana-3-upsample",
						name: "Nano Banana 3 Upsample",
						tools: ["upscale_image"],
						params: { upscale: { tiers: ["2k", "4k", "8k"], scales: [], outputFormats: ["png"] } },
						payable: null,
					},
					{
						kind: "video",
						id: "seedance-2.5-flash",
						name: "Seedance 2.5 Flash",
						tier: "advanced",
						tools: ["generate_video"],
						modes: ["text", "first_frame"],
						default: true,
						price: { per: "second", credits: 40, estimated: true },
						payable: false,
						reason: "needs_paid_credits",
					},
					{
						kind: "audio",
						id: "seed-audio-1.5",
						name: "Seed Audio 1.5",
						tools: ["generate_audio"],
						default: true,
						price: { per: "second", credits: 1 },
						payable: true,
					},
				].filter((m) => !args.kind || m.kind === args.kind),
				note: "payable is the verdict a call of the model gets now (stand-in).",
			};
		if (name === "list" || name === "read") return `${name} of ${args.path ?? "the canvas"} (stand-in)`;
		if (name === "write" && args.free) {
			// A new file under the name the folder gives: its own, or (a copy beside the file it copies) " (2)".
			const dot = args.path.lastIndexOf(".");
			const path = args.from === args.path ? `${args.path.slice(0, dot)} (2)${args.path.slice(dot)}` : args.path;
			return { path, card: "a7000000", wrote: `Wrote ${path} (stand-in).` };
		}
		return { status: "done", tool: name, arguments: args };
	};
	let mcpExpired = opts.mcpExpired ?? 0;
	function mcp(req: Request, body: any): Response {
		const auth = req.headers.get("authorization") ?? "";
		if (!auth.startsWith("Bearer ")) return Response.json({ error: "Sign in" }, { status: 401 });
		const session = { "Mcp-Session-Id": "mcp-s-1" };
		if (req.method === "DELETE") return new Response(null, { status: 204 });
		if (body?.method === "notifications/initialized") return new Response(null, { status: 202, headers: session });
		const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result }, { headers: session });
		if (body?.method === "initialize")
			return reply({
				protocolVersion: "2025-06-18",
				capabilities: { tools: {} },
				serverInfo: { name: "flowith", version: "1" },
				instructions: "Flowith is the user's canvas (stand-in).",
			});
		if (req.headers.get("mcp-session-id") !== "mcp-s-1") return Response.json({ error: "No session" }, { status: 400 });
		if (body?.method === "tools/list") return reply({ tools: MCP_TOOLS });
		if (body?.method === "tools/call") {
			if (mcpExpired > 0) {
				mcpExpired--;
				return Response.json({ error: "expired" }, { status: 401 });
			}
			const { name, arguments: args } = body.params;
			mcpCalls.push({ name, args });
			// The server refuses a call its tool's schema does not take (Mastra validates every input): so does this one.
			const off = offContract(name, args ?? {});
			if (off.length) {
				contractViolations.push(...off);
				return Response.json(
					{
						jsonrpc: "2.0",
						id: body.id,
						result: { content: [{ type: "text", text: `Tool validation failed: ${off.join("; ")}` }], isError: true },
					},
					{ headers: session },
				);
			}
			const fallback = mcpDefault(name, args);
			contractViolations.push(...offAnswer(name, fallback));
			const answer = opts.mcpCall?.(name, args) ?? {
				content: [{ type: "text", text: typeof fallback === "string" ? fallback : JSON.stringify(fallback) }],
			};
			const message = {
				jsonrpc: "2.0",
				id: body.id,
				result: { content: answer.content, ...(answer.isError ? { isError: true } : {}) },
			};
			if (!answer.sse) return Response.json(message, { headers: session });
			const progress = { jsonrpc: "2.0", method: "notifications/progress", params: { progress: 1 } };
			return new Response(
				`event: message\ndata: ${JSON.stringify(progress)}\n\nevent: message\ndata: ${JSON.stringify(message)}\n\n`,
				{
					headers: { ...session, "Content-Type": "text/event-stream" },
				},
			);
		}
		return Response.json(
			{ jsonrpc: "2.0", id: body?.id, error: { code: -32601, message: "Method not found" } },
			{ headers: session },
		);
	}
	async function handle(req: Request, url: URL, body: unknown): Promise<Response> {
		const p = url.pathname;
		if (p === "/mcp") return mcp(req, body);
		if (p.startsWith("/cli-login/") && req.method === "POST") return cliLogin(p, body);
		// Flowith's OAuth server (flo-workers routers/oauth): a public client registers, the code becomes a sign-in.
		if (p === "/oauth/register")
			return Response.json(
				{ client_id: "flc_test", client_name: (body as any)?.client_name, redirect_uris: (body as any)?.redirect_uris },
				{ status: 201 },
			);
		if (p === "/oauth/token") {
			const form = new URLSearchParams(typeof body === "string" ? body : "");
			// A renewal: only the refresh token this server issued, by the client it was issued to.
			if (form.get("grant_type") === "refresh_token")
				return form.get("refresh_token") === "r-oauth" && form.get("client_id") === "flc_test"
					? Response.json({
							access_token: jwt(),
							token_type: "Bearer",
							expires_in: 3600,
							refresh_token: "r-oauth-2",
							scope: "canvas",
						})
					: Response.json(
							{
								error: "invalid_grant",
								error_description: "The refresh token has expired, was revoked or was already used",
							},
							{ status: 400 },
						);
			if (form.get("grant_type") !== "authorization_code" || form.get("code") !== "good-code")
				return Response.json(
					{ error: "invalid_grant", error_description: "The code has expired or was already used" },
					{ status: 400 },
				);
			return Response.json({
				access_token: jwt(),
				token_type: "Bearer",
				expires_in: 3600,
				refresh_token: "r-oauth",
				scope: "canvas",
			});
		}
		if (p === "/auth/v1/user")
			return Response.json(
				opts.userStatus && opts.userStatus !== 200 ? { error_code: "session_not_found" } : { id: USER },
				{ status: opts.userStatus ?? 200 },
			);
		if (p === "/auth/v1/logout") return new Response(null, { status: 204 });
		if (p === "/auth/v1/token") return Response.json({ access_token: jwt(), refresh_token: "r2", expires_in: 3600 });
		if (p === "/models") return Response.json(catalog);
		// Media a card points at (a picture, a layer): its bytes say which file it is.
		if (p.startsWith("/media/"))
			return new Response(`media ${p.slice(7)}`, { headers: { "Content-Type": "image/png" } });
		if (p.startsWith("/canvas-folder/")) return folder.handle(req, url, body);
		if (p.startsWith("/rest/v1/conversation")) {
			if (req.method !== "GET" && body && typeof body === "object" && "title" in body && typeof body.title === "string")
				title = body.title;
			return Response.json([{ id: CONV, title, updated_at: at, metadata: {}, team_id: opts.team ? TEAM : null }]);
		}
		if (p.startsWith("/rest/v1/flow_node")) {
			if (req.method === "GET") {
				if (opts.nodeReadStatus) return new Response("read unavailable", { status: opts.nodeReadStatus });
				const offset = Number(url.searchParams.get("offset") ?? 0);
				const limit = Number(url.searchParams.get("limit") ?? rows.length);
				const matches = rows.filter((r) => passes(r, url.searchParams));
				const snapshot = Response.json(matches.slice(offset, offset + limit));
				await opts.afterNodeRead?.();
				return snapshot;
			}
			// Placed cards are kept (and read back) like the real table; a PATCH changes the card it names.
			if (req.method === "POST") {
				const placed = (Array.isArray(body) ? body : [body]).map((b: any) => ({
					...row(b.id, b.type ?? "2", {}),
					...b,
					created_at: b.created_at ?? new Date().toISOString(),
				}));
				rows.push(...placed);
				return Response.json(placed);
			}
			// Only the rows every filter passes are changed, in one step (as PostgreSQL's UPDATE … WHERE).
			await opts.beforeNodePatch?.();
			if (opts.patchStatus) return Response.json({ message: "patch refused" }, { status: opts.patchStatus });
			if (opts.readOnly) return Response.json([]);
			if (opts.claimAnswer === "drop-unmade" && url.searchParams.has("data->>agentAttempt"))
				return new Response("upstream timed out", { status: 504 });
			const hit = rows.filter((r) => passes(r, url.searchParams) && !opts.readOnlyIds?.includes(r.id));
			for (const r of hit) Object.assign(r, structuredClone(body));
			if ((opts.claimAnswer === "drop" && url.searchParams.has("data->>agentAttempt")) || opts.dropPatchReply)
				return new Response("upstream timed out", { status: 504 });
			return Response.json(hit);
		}
		if (p === "/user/model-usage/group-records") return Response.json({ success: true, data: usage });
		if (p === "/video/price") {
			const credits = workerVideoPrice((body as any)?.input ?? {}, String((body as any)?.model));
			return credits === undefined
				? Response.json({ reason: "priced_on_submit" }, { status: 422 })
				: Response.json({ credits });
		}
		if (p === "/user/agent-session/end") {
			const asked = ((body as any)?.sessionIds ?? []) as string[];
			return Response.json(opts.agentSession === false ? { ended: [], refused: asked } : { ended: asked, refused: [] });
		}
		if (p === "/user/credits") return Response.json([]);
		if (p === "/user/paid-member") {
			const rates = opts.modelRates ?? {};
			return typeof rates === "number"
				? Response.json({ error: "Failed to read membership" }, { status: rates })
				: Response.json({ paidMember: true, modelRates: rates });
		}
		if (p === "/team")
			return Response.json({ teams: [{ id: TEAM, name: "Studio", model_rates: opts.teamRates ?? null }] });
		if (["/image_gen/async", "/video/async", "/completion/async"].includes(p)) {
			const submit = opts.submit ?? "ok";
			if (submit === "reset") {
				const pre = opts.precharge?.(String((body as any)?.model));
				if (pre) usage.unshift(pre);
				// Sent on to a socket that hangs up: the CLI's fetch fails with a network error, no answer at all.
				return new Response(null, { status: 307, headers: { location: `http://localhost:${hangUp.port}/` } });
			}
			if (submit === "drop") {
				const pre = opts.precharge?.(String((body as any)?.model));
				if (pre) usage.unshift(pre);
				// The worker's answer never reaches the CLI: the gateway answers for it.
				return new Response("upstream timed out", { status: 504 });
			}
			if (submit !== "ok") return Response.json(submit.body, { status: submit.status });
			const pre = opts.precharge?.(String((body as any)?.model));
			if (pre) usage.unshift(pre);
			// The result lands on the card a moment later, as the worker's workflow writes it.
			const card = opts.finish === false ? undefined : rows.find((r) => r.id === (body as any)?.nodeId);
			if (card)
				setTimeout(
					() =>
						Object.assign(
							card.data,
							p === "/video/async"
								? { status: "finished", videoId: "https://cdn.test/new.mp4" }
								: { status: "finished", value: p === "/completion/async" ? "an answer" : "https://cdn.test/new.png" },
						),
					100,
				);
			return Response.json({ nodeId: (body as any)?.nodeId, convId: CONV, status: "processing" });
		}
		return Response.json({});
	}
	const origin = `http://localhost:${server.port}`;
	const home = mkdtempSync(join(tmpdir(), "cw-test-"));
	writeFileSync(
		join(home, "canvas-session.json"),
		JSON.stringify({
			site: origin,
			supabaseUrl: origin,
			supabaseKey: "k",
			accessToken: jwt(),
			refreshToken: "r1",
			workerURL: origin,
			canvas: CONV,
			savedAt: at,
			botSessionId: "bot-test",
			agentKey,
		}),
		{ mode: 0o600 },
	);
	/** Another machine logged in to the same account: a home of its own (its own send records and retry locks). */
	const newHome = () => {
		const other = mkdtempSync(join(tmpdir(), "cw-test-"));
		copyFileSync(join(home, "canvas-session.json"), join(other, "canvas-session.json"));
		return other;
	};
	/** Runs the real CLI against this fake; resolves with its JSON output (or error line) and exit code. */
	const run = (...args: string[]) => runWith({}, ...args);
	const runFrom = (directory: string, ...args: string[]) => runWith({ home: directory }, ...args);
	const runWith = async (at: { home?: string; env?: Record<string, string> }, ...args: string[]) => {
		const env = {
			...process.env,
			FLOWITH_HOME: at.home ?? home,
			FLOWITH_AGENT: "claude-code",
			FLOWITH_MCP_URL: `${origin}/mcp`,
			...at.env,
		} as Record<string, string | undefined>;
		delete env.FLOWITH_URL;
		delete env.FLOWITH_CANVAS;
		const proc = Bun.spawn(cliCommand(...args, "--json", "--quiet"), { env, stdout: "pipe", stderr: "pipe" });
		const [stdout, code] = [await new Response(proc.stdout).text(), await proc.exited];
		let json: any;
		try {
			json = JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
		} catch {
			json = stdout;
		}
		return { json, code };
	};
	const writes = () => requests.filter((r) => r.method !== "GET" && !r.path.startsWith("/auth/v1/"));
	return {
		origin,
		home,
		requests,
		joins,
		mailboxes,
		writes,
		mcpCalls,
		usage,
		opts,
		rows,
		folder,
		run,
		runWith,
		runFrom,
		newHome,
		hold,
		fail,
		stop: () => {
			server.stop(true);
			hangUp.stop(true);
		},
	};
}

/** A token the CLI accepts as unexpired (it only reads the claims). */
function jwt() {
	const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
	return `${b64({ alg: "HS256" })}.${b64({ sub: USER, exp: Math.floor(Date.now() / 1000) + 3600, session_id: "s-1", email: "t@test" })}.sig`;
}

/** The login a link the CLI printed asks for: its code, its one-time key, its nonce. */
const loginOf = (link: string) => {
	const url = new URL(link);
	return {
		code: url.searchParams.get("cli_code")!,
		cliKey: url.searchParams.get("cli_key")!,
		nonce: url.searchParams.get("cli_nonce")!,
	};
};

/** One call of the stand-in worker's login mailbox, as the page makes it. */
const mailbox = async (origin: string, path: string, body: unknown) => {
	const resp = await fetch(`${origin}/cli-login/${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	return { status: resp.status, body: (await resp.json()) as Record<string, any> };
};

/** Polls the mailbox until the CLI's acknowledgement is there (the page polls every second; this, faster). */
async function ackOf(origin: string, code: string, withinMs = 10_000): Promise<Record<string, unknown>> {
	const until = Date.now() + withinMs;
	while (Date.now() < until) {
		const { body } = await mailbox(origin, "ack/poll", { code });
		if (body.ack) return body.ack;
		await Bun.sleep(100);
	}
	throw new Error("The CLI never acknowledged the login.");
}

/**
 * What the connect page does on Allow (hypergpt-frontend canvas-bot/cli-handshake.ts): seals the session to the
 * CLI's one-time key, leaves it in the worker's mailbox for the link's code, and waits for the CLI's proof that it
 * opened it (`ackWithinMs`). `sealTo` seals it to another key instead (an answer that isn't the CLI's).
 */
export async function approveLogin(
	origin: string,
	link: string,
	session: Record<string, unknown>,
	{ sealTo, ackWithinMs }: { sealTo?: string; ackWithinMs?: number } = {},
): Promise<boolean> {
	const { code, cliKey, nonce } = loginOf(link);
	const text = new TextEncoder();
	const fromB64 = (v: string) => new Uint8Array(Buffer.from(v, "base64url"));
	const recipient = await crypto.subtle.importKey(
		"raw",
		fromB64(sealTo ?? cliKey),
		{ name: "ECDH", namedCurve: "P-256" },
		false,
		[],
	);
	const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
	const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: recipient }, ephemeral.privateKey, 256);
	const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
	const key = await crypto.subtle.deriveKey(
		{ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: text.encode(`flowith-cli-login:${code}`) },
		material,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const message = { type: "session", data: { ...session, nonce } };
	const ct = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: text.encode(code) },
		key,
		text.encode(JSON.stringify(message)),
	);
	const sealed = {
		type: "sealed",
		epk: b64url(await crypto.subtle.exportKey("raw", ephemeral.publicKey)),
		iv: b64url(iv),
		ct: b64url(ct),
	};
	if ((await mailbox(origin, "message", { code, message: sealed })).status !== 200)
		throw new Error("The mailbox refused the answer.");
	if (sealTo) return false;
	const proof = (await ackOf(origin, code, ackWithinMs)) as { iv: string; ct: string };
	try {
		const plain = await crypto.subtle.decrypt(
			{ name: "AES-GCM", iv: fromB64(proof.iv), additionalData: text.encode(`${code}:ack`) },
			key,
			fromB64(proof.ct),
		);
		return new TextDecoder().decode(plain) === `ack:${nonce}`;
	} catch {
		return false;
	}
}

/** The page's Deny, or its "not signed in": left for the CLI, which acknowledges it with { ok: true }. */
export async function refuseLogin(origin: string, link: string, type: "denied" | "not_logged_in") {
	const { code } = loginOf(link);
	await mailbox(origin, "message", { code, message: { type } });
	return ackOf(origin, code);
}
