/**
 * Flowith's hosted tools from the command line: the MCP server every agent's own Flowith connection reaches
 * (creater-agent creator-mcp-server.ts, at agent.flowith.io/mcp), over Streamable HTTP with this CLI's sign-in. One set
 * of tools: `call` runs exactly what a host's Flowith tools run, with the same answers, so an agent whose host can't
 * connect the server (or hasn't loaded it yet) works the same way through its shell.
 */

import { type Api, CliError } from "./http.ts";

/** The protocol revision this client speaks; the server answers with the one it speaks, which may be newer. */
export const MCP_PROTOCOL_VERSION = "2025-06-18";

interface RpcError {
	code: number;
	message: string;
	data?: unknown;
}

interface RpcMessage {
	jsonrpc?: string;
	id?: number | string | null;
	method?: string;
	result?: Record<string, unknown>;
	error?: RpcError;
}

export interface McpTool {
	name: string;
	title?: string;
	description?: string;
	inputSchema?: Record<string, unknown>;
	annotations?: Record<string, unknown>;
}

export interface McpContent {
	type: string;
	text?: string;
	data?: string;
	mimeType?: string;
	[k: string]: unknown;
}

export interface McpCallResult {
	content?: McpContent[];
	structuredContent?: unknown;
	isError?: boolean;
}

/** The answer of a request: the JSON body, or the first message with its id on an event stream. */
async function answerOf(resp: Response, id: number): Promise<RpcMessage | undefined> {
	const type = resp.headers.get("content-type") ?? "";
	if (type.includes("application/json")) {
		const body = (await resp.json().catch(() => undefined)) as RpcMessage | RpcMessage[] | undefined;
		return (Array.isArray(body) ? body : [body]).find((m) => m?.id === id);
	}
	if (!type.includes("text/event-stream") || !resp.body) return undefined;
	// Server-sent events: `data:` lines make one event; progress and log notifications come before the answer.
	const reader = resp.body.pipeThrough(new TextDecoderStream()).getReader();
	let buffer = "";
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (value) buffer += value;
			for (let end = buffer.search(/\r?\n\r?\n/); end >= 0; end = buffer.search(/\r?\n\r?\n/)) {
				const event = buffer.slice(0, end);
				buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, "");
				const data = event
					.split(/\r?\n/)
					.filter((line) => line.startsWith("data:"))
					.map((line) => line.slice(5).replace(/^ /, ""))
					.join("\n");
				if (!data) continue;
				try {
					const message = JSON.parse(data) as RpcMessage;
					if (message.id === id && (message.result || message.error)) return message;
				} catch {
					// Not JSON: not ours.
				}
			}
			if (done) return undefined;
		}
	} finally {
		reader.cancel().catch(() => undefined);
	}
}

/** A session with the hosted server for one command: initialize once, then tools/list or tools/call. */
export class McpClient {
	private sessionId: string | undefined;
	private protocol = MCP_PROTOCOL_VERSION;
	private nextId = 1;
	/** What the server tells every agent before anything else (its `instructions`). */
	instructions: string | undefined;

	private readonly api: Api;
	private readonly url: string;
	private readonly client: { agent: string; name: string; version: string };

	constructor(api: Api, url: string, client: { agent: string; name: string; version: string }) {
		this.api = api;
		this.url = url;
		this.client = client;
	}

	private headers(): Record<string, string> {
		return {
			Authorization: `Bearer ${this.api.accessToken}`,
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			"MCP-Protocol-Version": this.protocol,
			"x-flowith-mcp-client": this.client.agent,
			"x-flowith-plugin-version": this.client.version,
			"x-flowith-install-source": "cli",
			...(this.sessionId ? { "Mcp-Session-Id": this.sessionId } : {}),
		};
	}

	private async send(body: unknown, timeoutMs: number, renewed = false): Promise<Response> {
		// A long command (a clip's wait) asks Flowith again as it goes: a Disconnect stops it within the interval.
		await this.api.recheck?.();
		const resp = await fetch(this.url, {
			method: "POST",
			headers: this.headers(),
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(timeoutMs),
		}).catch((e: Error) => {
			throw new CliError(
				e.name === "TimeoutError"
					? `Flowith's tools didn't answer within ${Math.round(timeoutMs / 1000)} s.`
					: `Couldn't reach Flowith's tools (${e.message}).`,
				e.name === "TimeoutError" ? "TIMEOUT" : "NETWORK",
			);
		});
		// An access token that expired meanwhile: renewed once, and the request sent again.
		if (resp.status === 401 && !renewed && this.api.renew) {
			await this.api.renew();
			return this.send(body, timeoutMs, true);
		}
		if (resp.status === 401)
			throw new CliError("Flowith's tools refused this sign-in. Run `login` again.", "NOT_LOGGED_IN");
		if (resp.status === 404 && this.sessionId)
			throw new CliError("Flowith's tools ended this session. Run the command again.", "NETWORK");
		if (resp.status === 429) throw new CliError("Too many requests to Flowith's tools. Wait a minute.", "RATE_LIMITED");
		return resp;
	}

	private async request(method: string, params: unknown, timeoutMs = 60_000): Promise<Record<string, unknown>> {
		const id = this.nextId++;
		const resp = await this.send({ jsonrpc: "2.0", id, method, params }, timeoutMs);
		if (!resp.ok && resp.status !== 202) {
			const text = await resp.text().catch(() => "");
			throw new CliError(
				`Flowith's tools answered ${resp.status} to ${method}${text ? `: ${text.slice(0, 300)}` : ""}.`,
				"NETWORK",
			);
		}
		const session = resp.headers.get("mcp-session-id");
		if (session) this.sessionId = session;
		const answer = await answerOf(resp, id);
		if (!answer) throw new CliError(`Flowith's tools gave no answer to ${method}.`, "NETWORK");
		if (answer.error)
			throw new CliError(
				answer.error.message || `Flowith's tools refused ${method}.`,
				"INVALID_PARAM",
				answer.error.data,
			);
		return answer.result ?? {};
	}

	private async notify(method: string): Promise<void> {
		const resp = await this.send({ jsonrpc: "2.0", method }, 20_000);
		await resp.body?.cancel().catch(() => undefined);
	}

	async initialize(): Promise<void> {
		const result = await this.request("initialize", {
			protocolVersion: MCP_PROTOCOL_VERSION,
			capabilities: {},
			clientInfo: { name: this.client.name, version: this.client.version },
		});
		if (typeof result.protocolVersion === "string") this.protocol = result.protocolVersion;
		if (typeof result.instructions === "string") this.instructions = result.instructions;
		await this.notify("notifications/initialized");
	}

	async listTools(): Promise<McpTool[]> {
		const tools: McpTool[] = [];
		let cursor: string | undefined;
		do {
			const page = await this.request("tools/list", cursor ? { cursor } : {});
			tools.push(...((page.tools as McpTool[] | undefined) ?? []));
			cursor = typeof page.nextCursor === "string" && page.nextCursor ? page.nextCursor : undefined;
		} while (cursor);
		return tools;
	}

	/** One tool call; a long one (a clip's wait) answers within `timeoutMs`. */
	async callTool(name: string, args: Record<string, unknown>, timeoutMs = 15 * 60_000): Promise<McpCallResult> {
		return (await this.request("tools/call", { name, arguments: args }, timeoutMs)) as McpCallResult;
	}

	/** Ends the session on the server (best effort: it also ends by itself). */
	async close(): Promise<void> {
		if (!this.sessionId) return;
		await fetch(this.url, { method: "DELETE", headers: this.headers(), signal: AbortSignal.timeout(5_000) }).catch(
			() => undefined,
		);
	}
}
