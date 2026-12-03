/**
 * Flowith's hosted tools through the shell (lib/mcp.ts): `tools` lists them with what the server tells every agent
 * first, `call` runs one. The same tools, answers and prices as a host's own Flowith connection, under this login.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Args, flag } from "../cli/args.ts";
import { context } from "../cli/context.ts";
import { agentName, log, out } from "../cli/output.ts";
import { CliError } from "../lib/http.ts";
import { type McpCallResult, McpClient } from "../lib/mcp.ts";
import { agentDisplayName } from "../lib/oauth.ts";
import { home, mcpUrlFor } from "../lib/session.ts";

const VERSION = (() => {
	try {
		return (
			(JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: string })
				.version ?? "0"
		);
	} catch {
		return "0";
	}
})();

/** A session with the hosted server for this login and agent; closed by `use` when done. */
async function withHosted<T>(a: Args, use: (client: McpClient) => Promise<T>): Promise<T> {
	const ctx = await context(a);
	const url = mcpUrlFor(ctx.site);
	if (!url)
		throw new CliError(
			`${ctx.site} has no hosted Flowith tools. Log in to flowith.io (\`login\`) or use the CLI's own commands.`,
			"NOT_FOUND",
		);
	const agent = agentName(a);
	const client = new McpClient(ctx.api, url, { agent, name: agentDisplayName(agent), version: VERSION });
	await client.initialize();
	try {
		return await use(client);
	} finally {
		await client.close();
	}
}

/** `tools [name…]`: every tool (name, what it does, its input), or the ones named; the server's opening first. */
export async function cmdTools(a: Args) {
	await withHosted(a, async (client) => {
		const tools = await client.listTools();
		const named = a.pos.length ? tools.filter((t) => a.pos.includes(t.name)) : tools;
		const unknown = a.pos.filter((name) => !tools.some((t) => t.name === name));
		if (unknown.length)
			throw new CliError(
				`No tool named ${unknown.join(", ")}. Tools: ${tools.map((t) => t.name).join(", ")}.`,
				"NOT_FOUND",
			);
		out({
			...(a.pos.length ? {} : { instructions: client.instructions ?? null }),
			call: "call <tool> '{\"arg\": …}' (or the JSON on stdin with `call <tool> -`)",
			tools: named.map((t) => ({
				name: t.name,
				description: t.description ?? "",
				input: t.inputSchema ?? {},
				...(t.annotations?.readOnlyHint ? { readOnly: true } : {}),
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

/** Pictures the tool showed (a look at a canvas, a result's previews): saved to files the agent can open. */
function savePictures(result: McpCallResult): string[] {
	const pictures = (result.content ?? []).filter((c) => c.type === "image" && typeof c.data === "string");
	if (!pictures.length) return [];
	const dir = join(home(), "tool-pictures", new Date().toISOString().replace(/[:.]/g, "-"));
	mkdirSync(dir, { recursive: true });
	return pictures.map((picture, i) => {
		const ext = (picture.mimeType ?? "image/png").split("/")[1]?.replace("jpeg", "jpg") ?? "png";
		const file = join(dir, `${i + 1}.${ext}`);
		writeFileSync(file, Buffer.from(picture.data!, "base64"));
		return file;
	});
}

/** One hosted tool call: its answer as the server gave it (JSON when it is), pictures saved as files. */
export async function callHosted(
	a: Args,
	name: string,
	args: Record<string, unknown>,
): Promise<{ answer: unknown; isError?: true; pictures?: string[] }> {
	return withHosted(a, async (client) => {
		log(`Calling ${name}…`);
		const result = await client.callTool(name, args);
		const text = (result.content ?? [])
			.filter((c) => c.type === "text" && typeof c.text === "string")
			.map((c) => c.text!)
			.join("\n");
		let answer: unknown = result.structuredContent;
		if (answer === undefined && text) {
			try {
				answer = JSON.parse(text);
			} catch {
				answer = text;
			}
		}
		const pictures = savePictures(result);
		if (result.isError) process.exitCode = 1;
		return {
			answer: answer ?? null,
			...(result.isError ? { isError: true as const } : {}),
			...(pictures.length ? { pictures } : {}),
		};
	});
}

/** `call <tool> '<json>'`: one hosted tool call, answered as the tool answers. */
export async function cmdCall(a: Args) {
	const name = a.pos[0];
	if (!name) throw new CliError("Name the tool: `call <tool> '{…}'` (`tools` lists them).", "INVALID_PARAM");
	out({ tool: name, ...(await callHosted(a, name, await argumentsOf(a))) });
}
