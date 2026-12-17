/**
 * Flowith's hosted tools through the shell (lib/mcp.ts): `tools` lists them with what the server tells every agent
 * first, `call` runs one, and every other command that changes or makes something on a canvas is one or more of their
 * calls, with the same answers, prices and credits as a host's own Flowith connection, under this login.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { type Args, flag, num } from "../cli/args.ts";
import { canvasOf, context, type Ctx } from "../cli/context.ts";
import { agentName, log, mode, out } from "../cli/output.ts";
import { canvasUrl } from "../lib/desk.ts";
import { folderAgent, putFile } from "../lib/folder.ts";
import { type FolderNow, folderNow, nameFromTitle, pathOf } from "../lib/folder-cards.ts";
import { CliError, guardWrite } from "../lib/http.ts";
import { type McpCallResult, McpClient, type McpTool } from "../lib/mcp.ts";
import { isUrl, mimeOf } from "../lib/media.ts";
import { agentDisplayName } from "../lib/oauth.ts";
import { home, mcpUrlFor, saveSession } from "../lib/session.ts";
import { VERSION } from "../lib/version.ts";

/** A tool's answer as the CLI prints it: its JSON (or text), whether the tool refused, and the pictures it showed. */
export interface Answer {
	answer: unknown;
	isError?: true;
	pictures?: string[];
}

/** A session with the hosted server for one command: its calls, and the tools it lists. */
export interface Hosted {
	ctx: Ctx;
	/** What the server tells every agent before anything else. */
	instructions: string | undefined;
	call(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<Answer>;
	tools(): Promise<McpTool[]>;
}

/** Tools that only read or price: a dry run still calls them, and nothing else. */
const READ_TOOLS = new Set([
	"list_canvases",
	"list",
	"read",
	"view_canvas",
	"read_selection",
	"credits",
	"list_models",
	"quote_plan",
	"get_task",
]);

/** A session with the hosted server for this login and agent; closed when `use` is done. */
export async function hosted<T>(a: Args, use: (h: Hosted) => Promise<T>): Promise<T> {
	const ctx = await context(a);
	const url = mcpUrlFor(ctx.site);
	if (!url)
		throw new CliError(
			`${ctx.site} has no hosted Flowith tools. Log in to flowith.io (\`login\`) or next-gen.flowith.io (\`login --site next-gen.flowith.io\`).`,
			"NOT_FOUND",
		);
	const agent = agentName(a);
	const client = new McpClient(ctx.api, url, { agent, name: agentDisplayName(agent), version: VERSION });
	await client.initialize();
	let listed: McpTool[] | undefined;
	const h: Hosted = {
		ctx,
		instructions: client.instructions,
		call: async (name, args, timeoutMs) => {
			if (!READ_TOOLS.has(name)) guardWrite("CALL", name);
			return answerOf(await client.callTool(name, args, timeoutMs));
		},
		tools: async () => {
			listed ??= await client.listTools();
			return listed;
		},
	};
	try {
		return await use(h);
	} finally {
		await client.close();
	}
}

/** Whether this server's tool takes a field (a tool or field newer than the server this login reaches is missing). */
export async function takes(h: Hosted, tool: string, field?: string): Promise<boolean> {
	const found = (await h.tools()).find((t) => t.name === tool);
	if (!found || !field) return !!found;
	const properties = (found.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties;
	return !!properties && field in properties;
}

/** Pictures the tool showed (a look at a canvas, a result's previews): saved to files the agent can open. */
function savePictures(result: McpCallResult): string[] {
	const pictures = (result.content ?? []).filter((c) => c.type === "image" && typeof c.data === "string");
	if (!pictures.length) return [];
	const dir = join(home(), "tool-pictures", new Date().toISOString().slice(0, 10));
	mkdirSync(dir, { recursive: true });
	const stamp = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
	return pictures.map((picture, i) => {
		const ext = (picture.mimeType ?? "image/png").split("/")[1]?.replace("jpeg", "jpg") ?? "png";
		const file = join(dir, `${stamp}-${i + 1}.${ext}`);
		writeFileSync(file, Buffer.from(picture.data!, "base64"));
		return file;
	});
}

/** One tool's answer: its JSON (structured, or its text when that is JSON), else its text; pictures saved as files. */
function answerOf(result: McpCallResult): Answer {
	const texts = (result.content ?? [])
		.filter((c) => c.type === "text" && typeof c.text === "string")
		.map((c) => c.text!);
	let answer: unknown = result.structuredContent;
	if (answer === undefined && texts.length) {
		// A JSON answer, sometimes followed by a line about the pictures shown with it.
		try {
			answer = JSON.parse(texts.join("\n"));
		} catch {
			try {
				answer = JSON.parse(texts[0]!);
			} catch {
				answer = texts.join("\n");
			}
		}
	}
	const pictures = savePictures(result);
	return {
		answer: answer ?? null,
		...(result.isError ? { isError: true as const } : {}),
		...(pictures.length ? { pictures } : {}),
	};
}

/** One hosted tool call in a session of its own. */
export async function callHosted(a: Args, name: string, args: Record<string, unknown>): Promise<Answer> {
	return hosted(a, async (h) => {
		log(`Calling ${name}…`);
		const answer = await h.call(name, args);
		if (answer.isError) process.exitCode = 1;
		return answer;
	});
}

/** The status a tool answers with (generating, done, needs_canvas…), if it gives one. */
export const statusOf = (answer: unknown): string | undefined => {
	const status = answer && typeof answer === "object" ? (answer as { status?: unknown }).status : undefined;
	return typeof status === "string" ? status : undefined;
};

/** What a refusal says: its message, without the server's wrapping. */
export const messageOf = (answer: unknown): string | undefined => {
	if (typeof answer === "string") return answer;
	const message = answer && typeof answer === "object" ? (answer as { message?: unknown }).message : undefined;
	return typeof message === "string" ? message : undefined;
};

/**
 * Answers that made nothing, or not yet: each says in its message what it costs or lacks and what to do next (the
 * user's yes to a price, a top-up, the canvas opened). The command prints it as it is and exits 1.
 */
export const STOPPED = new Set([
	"needs_budget",
	"over_budget",
	"needs_approval",
	"needs_top_up",
	"needs_canvas",
	"not_started",
	"not_open",
	"quoted",
	"failed",
	"cancelled",
	"refused",
]);

/** Still going: get_task waits for it. */
const GOING = new Set(["generating", "running", "waiting", "importing", "queued"]);
export const isGoing = (answer: unknown) => GOING.has(statusOf(answer) ?? "");

/** Whether an answer made nothing (a refusal, or a STOPPED status). */
export const stopped = (answer: Answer) => !!answer.isError || STOPPED.has(statusOf(answer.answer) ?? "");

/** An answer as one entry of what a command prints: the tool's own fields; a refusal as its message alone. */
export function entryOf(answer: Answer): Record<string, unknown> {
	const body = answer.answer;
	const fields: Record<string, unknown> = answer.isError
		? { status: "refused", message: messageOf(body) ?? body }
		: body && typeof body === "object" && !Array.isArray(body)
			? { ...(body as Record<string, unknown>) }
			: { answer: body };
	delete fields.canvasId;
	return { ...fields, ...(answer.pictures ? { pictures: answer.pictures } : {}) };
}

/**
 * A tool's answer, printed: a text answer (list, read…) as its text, unless --json; anything else as JSON with `extra`
 * first. Exits 1 when the tool refused or made nothing (STOPPED).
 */
export function report(answer: Answer, extra: Record<string, unknown> = {}) {
	if (typeof answer.answer === "string" && !answer.isError && !mode.json) {
		process.stdout.write(`${answer.answer}\n${answer.pictures ? `\nPictures: ${answer.pictures.join(" ")}\n` : ""}`);
		return;
	}
	out({ ...extra, ...entryOf(answer) });
	if (stopped(answer)) process.exitCode = 1;
}

/** Seconds to wait for work: --timeout, else the command's own. */
export const waitSeconds = (a: Args, fallback: number) => num(a, "timeout") ?? fallback;

/**
 * Waits on one task with get_task (50 s a call, as it answers where a host doesn't hold a call open) until it is no
 * longer going or `seconds` have passed; its last answer.
 */
export async function waitTask(h: Hosted, taskId: string, seconds: number): Promise<Answer> {
	const until = Date.now() + seconds * 1000;
	for (;;) {
		const left = Math.max(1, Math.round((until - Date.now()) / 1000));
		const answer = await h.call("get_task", { taskId, waitSeconds: Math.min(50, left) }, 120_000);
		if (answer.isError || !isGoing(answer.answer) || Date.now() >= until) return answer;
	}
}

/** The budget the user agreed to (`open_budget`), for a paid call past their own limit. */
export const budgetOf = (a: Args) => (flag(a, "budget") ? { budgetId: flag(a, "budget") } : {});

/** The canvas a command works on, with its cards' paths as its folder names them (read once, when first asked). */
export interface Canvas {
	h: Hosted;
	id: string;
	title: string | null;
	url: string;
	created?: true;
	/** A card's path from its path, ref, id prefix or title. */
	path(name: string): Promise<string>;
	/** A group's (folder's) path from its path or name. */
	folder(name: string): Promise<string>;
	/** The folder as it is now (`fresh`: read again, after a change). */
	now(fresh?: boolean): Promise<FolderNow>;
}

function canvasAt(h: Hosted, id: string, title: string | null, created = false): Canvas {
	let listing: Promise<FolderNow> | undefined;
	// A dry run's canvas that would be made: no folder to read, names go as given.
	const unmade = created && mode.dryRun;
	const now = (fresh = false) => {
		if (fresh || !listing) listing = unmade ? Promise.resolve({ seq: null, files: [] }) : folderNow(h.ctx.api, id);
		return listing;
	};
	return {
		h,
		id,
		title,
		url: unmade ? "" : canvasUrl(h.ctx.site, id),
		...(created ? { created: true as const } : {}),
		path: async (name) => (unmade ? name : pathOf(await now(), name)),
		folder: async (name) => (unmade ? name : pathOf(await now(), name, { folder: true })),
		now,
	};
}

/** The canvas: --canvas, $FLOWITH_CANVAS or the active one; none chosen and `create` given: a new one, made active. */
export async function canvasFor(h: Hosted, a: Args, create?: string): Promise<Canvas> {
	try {
		const c = await canvasOf(h.ctx, a);
		return canvasAt(h, c.id, c.title);
	} catch (e) {
		if (create === undefined || !(e instanceof CliError && e.code === "NO_CANVAS")) throw e;
	}
	const title = create.trim().slice(0, 60) || "Untitled";
	if (mode.dryRun) return canvasAt(h, "(a new canvas)", title, true);
	const made = await h.call("create_canvas", { title });
	const id = (made.answer as { canvasId?: unknown } | null)?.canvasId;
	if (made.isError || typeof id !== "string")
		throw new CliError(messageOf(made.answer) ?? "Couldn't start a canvas.", "ERROR");
	h.ctx.session.canvas = id;
	saveSession(h.ctx.session);
	log(`New canvas "${title}": ${canvasUrl(h.ctx.site, id)}`);
	return canvasAt(h, id, title, true);
}

/** A title from the start of a prompt: its first words, on one line. */
export function titleFrom(text: string, max = 40): string {
	const line = text.replace(/\s+/g, " ").trim();
	if (line.length <= max) return line || "Untitled";
	const cut = line.slice(0, max);
	const space = cut.lastIndexOf(" ");
	return `${(space > max / 2 ? cut.slice(0, space) : cut).trim()}…`;
}

const MEDIA_EXT = /\.(png|jpe?g|webp|gif|avif|heic|bmp|mp4|mov|webm|m4v|mp3|wav|m4a|aac|flac|ogg)$/i;
const extOf = (name: string) => name.slice(name.lastIndexOf("."));

/** A new file's path as asked: its name in `dir` (a group's folder, "" the top), made a name the folder takes. */
const askedIn = (dir: string, name: string) => {
	const own = nameFromTitle(name);
	return dir ? `${dir}/${own}` : own;
};

/** A new card's file (write with `free`): the path the canvas folder gave it and its card's ref. */
export interface Written {
	path: string;
	card: string | null;
}

/**
 * The file a write with `free` made: where the folder put it (its name, or the next free " (2)" there, given as the
 * folder commits, so two at once never take one name) and its card's ref.
 */
export function writtenOf(answer: Answer, what: string): Written {
	const written = answer.answer as { path?: unknown; card?: unknown } | null;
	if (answer.isError || typeof written?.path !== "string")
		throw new CliError(messageOf(answer.answer) ?? `Couldn't add ${what}.`, "ERROR");
	return { path: written.path, card: typeof written.card === "string" ? written.card : null };
}

/**
 * A picture, clip or sound from this computer or the web put on the canvas as a card (write's upload, or its url). In
 * `dir` (a group's folder), its name left to the folder (`free`): its own, or the next free one there, never over
 * another card.
 */
export async function addFile(c: Canvas, input: string, dir = "", title?: string): Promise<Written> {
	const now = await c.now();
	if (isUrl(input)) {
		const own = decodeURIComponent(input.split(/[?#]/)[0]!.split("/").pop() || "");
		if (!MEDIA_EXT.test(own))
			throw new CliError(`${input}: name a picture, clip or sound by its file (…png, …mp4, …mp3).`, "INVALID_PARAM");
		const path = askedIn(dir, title ? `${title}${extOf(own)}` : own);
		if (mode.dryRun) return { path, card: null };
		const written = writtenOf(await c.h.call("write", { canvasId: c.id, path, url: input, free: true }), input);
		now.files.push({ path: written.path, hash: "", size: 0 });
		log(`Added ${written.path}`);
		return written;
	}
	const file = resolve(input);
	let size: number;
	try {
		size = statSync(file).size;
	} catch {
		throw new CliError(`No such file: ${input}`, "INVALID_PARAM");
	}
	const own = basename(file);
	if (!MEDIA_EXT.test(own)) throw new CliError(`${own}: add takes pictures, clips and sounds.`, "INVALID_PARAM");
	const path = askedIn(dir, title ? `${title}${extOf(own)}` : own);
	if (mode.dryRun) return { path, card: null };
	// Its sha256 said, the upload is signed with it: R2 checks the bytes as they arrive and keeps it, and the canvas
	// folder takes it from there instead of reading the file again to hash it (creater-agent#591, flo-workers#1069).
	const bytes = readFileSync(file);
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	const asked = await c.h.call("write", {
		canvasId: c.id,
		path,
		free: true,
		upload: { fileName: own, contentType: mimeOf(own), sizeBytes: bytes.byteLength, sha256 },
	});
	const ticket = asked.answer as { uploadId?: string; uploadUrl?: string; headers?: Record<string, string> } | null;
	if (asked.isError || !ticket?.uploadId || !ticket.uploadUrl)
		throw new CliError(messageOf(asked.answer) ?? `Couldn't upload ${own}.`, "ERROR");
	log(`Uploading ${own}…`);
	const put = await fetch(ticket.uploadUrl, {
		method: "PUT",
		headers: ticket.headers ?? { "Content-Type": mimeOf(own) },
		body: bytes,
		signal: AbortSignal.timeout(600_000),
	}).catch((e: Error) => {
		throw new CliError(`The upload of ${own} didn't go through (${e.message}).`, "NETWORK");
	});
	if (!put.ok) throw new CliError(`The upload of ${own} was refused (HTTP ${put.status}).`, "NETWORK");
	const written = writtenOf(
		await c.h.call("write", { canvasId: c.id, path, free: true, uploadId: ticket.uploadId }),
		own,
	);
	now.files.push({ path: written.path, hash: "", size });
	log(`Added ${written.path}`);
	return written;
}

const isFile = (input: string) => {
	try {
		return statSync(resolve(input)).isFile();
	} catch {
		return false;
	}
};

/**
 * A file in the canvas folder a tool reads (a PDF as context): a file on this computer is put in the folder first, at
 * its own name or the next free one the folder gives, as `sync` would hand it back; anything else is a path or card
 * already there.
 */
export async function folderFileOf(c: Canvas, input: string, agent: string): Promise<string> {
	if (!isFile(input)) return c.path(input);
	const file = resolve(input);
	const asked = askedIn("", basename(file));
	if (mode.dryRun) return asked;
	log(`Putting ${basename(file)} in the canvas folder…`);
	const { path } = await putFile(c.h.ctx.api, c.id, asked, new Uint8Array(readFileSync(file)), {
		agent: folderAgent(agent === "other" ? "local" : agent),
		message: `${basename(file)}, for a tool to read`,
	});
	await c.now(true);
	return path;
}

/** Card inputs (--ref, --first…): cards on the canvas by name, or files here and URLs, added to the canvas first. */
export async function cardsOf(c: Canvas, inputs: string[]): Promise<string[]> {
	const paths: string[] = [];
	for (const input of inputs)
		paths.push(
			isUrl(input) || (MEDIA_EXT.test(input) && isFile(input)) ? (await addFile(c, input)).path : await c.path(input),
		);
	return paths;
}

/** A tool's one line: its title, else its description's first sentence. */
const titleOf = (t: McpTool): string => {
	const title = t.title ?? (typeof t.annotations?.title === "string" ? t.annotations.title : undefined);
	if (title) return title;
	const first = (t.description ?? "").split(/(?<=[.!?])\s/)[0] ?? "";
	return first.length > 160 ? `${first.slice(0, 157)}…` : first;
};

/**
 * `tools`: what the server tells every agent first, and every tool by name with its one line; `tools <name…>`: those
 * tools whole (what each does, its input). All 48 tools whole are about 120k characters (drag audit C, 12-09): an agent
 * that ran `tools` on its first install spent its context on tools it never called, so it asks for the ones it uses.
 */
export async function cmdTools(a: Args) {
	await hosted(a, async (h) => {
		const tools = await h.tools();
		const unknown = a.pos.filter((name) => !tools.some((t) => t.name === name));
		if (unknown.length)
			throw new CliError(
				`No tool named ${unknown.join(", ")}. Tools: ${tools.map((t) => t.name).join(", ")}.`,
				"NOT_FOUND",
			);
		const readOnly = (t: McpTool) => (t.annotations?.readOnlyHint ? { readOnly: true } : {});
		if (!a.pos.length) {
			out({
				instructions: h.instructions ?? null,
				call: "call <tool> '{\"arg\": …}' (or the JSON on stdin with `call <tool> -`)",
				input: "tools <name…> gives those tools whole: what each does and its input",
				tools: tools.map((t) => ({ name: t.name, title: titleOf(t), ...readOnly(t) })),
			});
			return;
		}
		out({
			call: "call <tool> '{\"arg\": …}' (or the JSON on stdin with `call <tool> -`)",
			tools: tools
				.filter((t) => a.pos.includes(t.name))
				.map((t) => ({
					name: t.name,
					description: t.description ?? "",
					input: t.inputSchema ?? {},
					...readOnly(t),
				})),
		});
	});
}

async function readStdin(): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Uint8Array));
	return Buffer.concat(chunks).toString("utf8");
}

/** The JSON arguments: the second word, `-` for stdin, or --input-file; none is `{}`. */
async function argumentsOf(a: Args): Promise<Record<string, unknown>> {
	const file = flag(a, "input-file");
	const raw = a.pos[1] === "-" ? await readStdin() : file ? readFileSync(file, "utf8") : a.pos[1];
	if (raw === undefined || raw.trim() === "") return {};
	try {
		const value = JSON.parse(raw);
		if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
	} catch {}
	throw new CliError(`The tool's arguments must be one JSON object, e.g. '{"canvasId": "…"}'.`, "INVALID_PARAM");
}

/** `call <tool> '<json>'`: one hosted tool call, answered as the tool answers. */
export async function cmdCall(a: Args) {
	const name = a.pos[0];
	if (!name) throw new CliError("Name the tool: `call <tool> '{…}'` (`tools` lists them).", "INVALID_PARAM");
	out({ tool: name, ...(await callHosted(a, name, await argumentsOf(a))) });
}
