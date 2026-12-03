/**
 * Signing in the way every agent signs in to Flowith: through Flowith's OAuth server (flo-workers routers/oauth, at
 * edge.flowith.io; dev-edge.flowith.io for Flowith Next), on the same consent card the hosted MCP's clients get, with
 * the answer coming back to this process on 127.0.0.1 (a native app's loopback redirect, RFC 8252 §7.3).
 *
 * - The client is registered fresh at each sign-in (RFC 7591, a public client: no secret) under the agent's own name
 *   ("Claude Code", "Codex"…), so the card names the agent the user is talking to, and Flowith can recognise the same
 *   agent signing in again on this computer.
 * - PKCE (S256) and `state` bind the answer to this process; the issuer (`iss`, RFC 9207) must be the server asked.
 * - What comes back is an agent session: a Supabase sign-in of its own (never the browser's), listed in Flowith's
 *   "Connected agents", renewed by this CLI like every login, ended by Disconnect.
 *
 * Only a browser on this computer can come back to 127.0.0.1: an agent on another machine signs in with a code
 * instead (session.ts loginWithCode).
 */

import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { CliError } from "./http.ts";

/** How long the consent page waits for the user (flo-workers REQUEST_TTL_S): a new user signs up on the way. */
export const OAUTH_WAIT_MS = 10 * 60_000;

const b64url = (bytes: Buffer) => bytes.toString("base64url");

/** The name the consent card shows for each agent this CLI recognises (cli/output.ts agentName). */
const AGENT_NAMES: Record<string, string> = {
	"claude-code": "Claude Code",
	codex: "Codex",
	cursor: "Cursor",
	antigravity: "Antigravity",
	workbuddy: "WorkBuddy",
	dsh: "DeepSeek Harness",
	opencode: "OpenCode",
	openclaw: "OpenClaw",
};

/** The agent's name as people know it: a known id's product name, else what `--agent` said, else "Agent". */
export function agentDisplayName(agent: string): string {
	const known = AGENT_NAMES[agent];
	if (known) return known;
	const named = agent
		.split("")
		.filter((ch) => ch >= " " && ch !== "\u007f")
		.join("")
		.trim()
		.slice(0, 60);
	return named && named !== "other" ? named : "Agent";
}

/** Thrown when this computer can't take the answer on 127.0.0.1 (a sandbox without sockets): sign in with a code. */
export class LoopbackUnavailable extends Error {}

interface Callback {
	code?: string;
	state?: string;
	iss?: string;
	error?: string;
	error_description?: string;
}

/**
 * Starts the server on 127.0.0.1 (any free port) that the browser comes back to: it answers `page` for the browser and
 * hands the first answer to `next`.
 */
async function listenLoopback(
	page: (callback: Callback, acceptLanguage: string) => string,
): Promise<{ server: Server; port: number; next: Promise<Callback> }> {
	let deliver!: (callback: Callback) => void;
	const next = new Promise<Callback>((resolve) => (deliver = resolve));
	const server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		if (url.pathname !== "/callback") {
			res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
			return;
		}
		const callback = Object.fromEntries(url.searchParams) as Callback;
		res
			.writeHead(200, {
				"Content-Type": "text/html; charset=utf-8",
				"Cache-Control": "no-store",
				"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
				"Referrer-Policy": "no-referrer",
				// One answer is all this server gives: the browser doesn't keep the connection, so it closes at once.
				Connection: "close",
			})
			.end(page(callback, String(req.headers["accept-language"] ?? "")));
		deliver(callback);
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", (error) => reject(new LoopbackUnavailable((error as Error).message)));
		server.listen(0, "127.0.0.1", () => resolve());
	});
	const address = server.address();
	if (!address || typeof address === "string") {
		server.close();
		throw new LoopbackUnavailable("no port");
	}
	return { server, port: address.port, next };
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/**
 * The page the browser lands on after the consent card: Flowith's own words for the outcome (hypergpt-frontend
 * agent-connect-translations: allowedBody), in the browser's language.
 */
export function landingPage(agent: string, callback: Callback, acceptLanguage = ""): string {
	const zh = /^zh|,\s*zh/i.test(acceptLanguage);
	const name = escapeHtml(agentDisplayName(agent));
	const ok = Boolean(callback.code) && !callback.error;
	const title = ok
		? zh
			? `${name} 已连接`
			: `${name} is connected`
		: callback.error === "access_denied"
			? zh
				? "没有连接"
				: "Not connected"
			: zh
				? "没能连接"
				: "Couldn't connect";
	const body = ok
		? zh
			? `回到 ${name} 即可，它现在可以在你的画布上工作了。这个页面可以关掉了。`
			: `Go back to ${name}: it can work on your canvas now. You can close this page.`
		: callback.error === "access_denied"
			? zh
				? `你没有允许 ${name} 连接 Flowith。这个页面可以关掉了。`
				: `You didn't allow ${name} to connect to Flowith. You can close this page.`
			: zh
				? `回到 ${name}，让它重新连接 Flowith。`
				: `Go back to ${name} and ask it to connect Flowith again.`;
	return [
		`<!doctype html><html lang="${zh ? "zh-CN" : "en"}"><head><meta charset="utf-8">`,
		`<meta name="viewport" content="width=device-width,initial-scale=1"><title>Flowith</title><style>`,
		"body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fff;color:#2d3139;",
		"font:13px/20px 'ABC Oracle','Helvetica Neue',Arial,'PingFang SC',system-ui,sans-serif}",
		"main{width:400px;max-width:calc(100% - 48px);box-sizing:border-box;border:.5px solid #e2e4e8;border-radius:16px;padding:24px}",
		"h1{margin:12px 0 12px;font-size:16px;line-height:24px;font-weight:500;color:#000}p{margin:0;color:#5a6272}svg{fill:#06601e}",
		"@media (prefers-color-scheme:dark){body{background:#0b0c0e;color:#e2e4e8}main{background:#17191d;border-color:#2d3139}",
		"h1{color:#fff}p{color:#a9afbb}svg{fill:#0ff04b}}</style></head><body><main>",
		ok
			? `<svg width="28" height="28" viewBox="0 0 256 256" aria-hidden="true"><path d="M173.7 98.3a8 8 0 0 1 0 11.3l-56 56a8 8 0 0 1-11.3 0l-24-24a8 8 0 0 1 11.3-11.3l18.3 18.4 50.3-50.4a8 8 0 0 1 11.4 0ZM232 128A104 104 0 1 1 128 24a104.1 104.1 0 0 1 104 104Zm-16 0a88 88 0 1 0-88 88 88.1 88.1 0 0 0 88-88Z"/></svg>`
			: "",
		`<h1>${title}</h1><p>${body}</p></main></body></html>`,
	].join("");
}

async function postJson(url: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
	const resp = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", Accept: "application/json" },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(20_000),
	}).catch((e: Error) => {
		throw new CliError(
			`Couldn't reach Flowith's sign-in server (${e.message}). Check the network and run \`login\` again.`,
			"LOGIN_UNAVAILABLE",
		);
	});
	const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
	return { status: resp.status, json };
}

export interface OAuthTokens {
	accessToken: string;
	refreshToken?: string;
	clientId: string;
}

/**
 * Opens the consent card in the browser (`openBrowser` answers whether it could), waits for the answer on 127.0.0.1
 * and exchanges it for this agent's own sign-in. `resource` is the hosted MCP the sign-in is for (RFC 8707).
 */
export async function oauthLogin(params: {
	worker: string;
	agent: string;
	resource?: string;
	openBrowser: (url: string) => boolean;
	open: boolean;
	log: (message: string) => void;
	waitMs?: number;
}): Promise<OAuthTokens> {
	const { worker, agent, log } = params;
	const issuer = new URL(worker).origin;
	const loopback = await listenLoopback((callback, acceptLanguage) => landingPage(agent, callback, acceptLanguage));
	const { server, port } = loopback;
	try {
		const redirectUri = `http://127.0.0.1:${port}/callback`;
		const registered = await postJson(`${issuer}/oauth/register`, {
			client_name: agentDisplayName(agent),
			redirect_uris: ["http://127.0.0.1/callback"],
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
			software_id: "canvas-cowork",
		});
		const clientId = registered.json.client_id;
		if (registered.status !== 201 || typeof clientId !== "string") {
			throw new CliError(
				`Flowith's sign-in server refused to register this agent (${String(registered.json.error_description ?? registered.status)}).`,
				"LOGIN_UNAVAILABLE",
			);
		}
		const verifier = b64url(randomBytes(32));
		const challenge = b64url(createHash("sha256").update(verifier).digest());
		const state = b64url(randomBytes(16));
		const authorize = new URL(`${issuer}/oauth/authorize`);
		authorize.search = new URLSearchParams({
			response_type: "code",
			client_id: clientId,
			redirect_uri: redirectUri,
			code_challenge: challenge,
			code_challenge_method: "S256",
			state,
			...(params.resource ? { resource: params.resource } : {}),
		}).toString();
		const link = authorize.toString();
		const opened = params.open && params.openBrowser(link);
		log(
			opened
				? [
						"Opened Flowith in the browser. Tell the user in one line: if it asks, sign in and click Allow; you carry on by yourself.",
						"(It connects without a click when they copied Flowith's install line in the last 10 minutes, or allowed this agent on this computer lately.)",
						`If nothing opened, the user opens this link on this computer: ${link}`,
					].join("\n")
				: `Open this link in a browser on this computer, sign in and click Allow:\n${link}`,
		);
		const waitMs = params.waitMs ?? OAUTH_WAIT_MS;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const callback = await Promise.race([
			loopback.next,
			new Promise<never>((_, reject) => {
				timer = setTimeout(
					() =>
						reject(
							new CliError(
								`No answer from the browser within ${Math.round(waitMs / 60_000)} minutes. Run \`login\` again; the user clicks Allow on the Flowith page.`,
								"LOGIN_TIMEOUT",
							),
						),
					waitMs,
				);
			}),
		]).finally(() => clearTimeout(timer));
		if (callback.state !== state)
			throw new CliError("The sign-in answer didn't match this request. Run `login` again.", "LOGIN_DENIED");
		if (callback.iss && callback.iss !== issuer)
			throw new CliError("The sign-in answer came from another server. Run `login` again.", "LOGIN_DENIED");
		if (callback.error === "access_denied")
			throw new CliError("You declined the connection in the browser.", "LOGIN_DENIED");
		if (callback.error || !callback.code)
			throw new CliError(
				`The sign-in didn't complete (${callback.error_description ?? callback.error ?? "no code"}). Run \`login\` again.`,
				"LOGIN_DENIED",
			);
		const token = await fetch(`${issuer}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code: callback.code,
				redirect_uri: redirectUri,
				client_id: clientId,
				code_verifier: verifier,
				...(params.resource ? { resource: params.resource } : {}),
			}),
			signal: AbortSignal.timeout(30_000),
		}).catch((e: Error) => {
			throw new CliError(
				`Couldn't reach Flowith's sign-in server (${e.message}). Run \`login\` again.`,
				"LOGIN_UNAVAILABLE",
			);
		});
		const tokens = (await token.json().catch(() => ({}))) as {
			access_token?: string;
			refresh_token?: string;
			error?: string;
			error_description?: string;
		};
		if (!token.ok || !tokens.access_token)
			throw new CliError(
				`Flowith didn't open the sign-in (${tokens.error_description ?? tokens.error ?? token.status}). Run \`login\` again.`,
				"LOGIN_DENIED",
			);
		return {
			accessToken: tokens.access_token,
			...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
			clientId,
		};
	} finally {
		// The landing page is sent before the server closes (close waits for open responses). A connection the browser
		// opened ahead and left idle: Node 19 and later close it with the server, Node 18 would wait 5 s for it.
		setTimeout(() => {
			server.close();
			server.closeIdleConnections?.();
		}, 200).unref?.();
	}
}
