/**
 * Logging in once and staying logged in.
 *
 * `login` asks the user to allow a separate agent sign-in on flowith.io. On this computer it goes through Flowith's
 * OAuth server, on the same one-click consent card every agent's own connection gets (lib/oauth.ts); where the
 * browser is on another computer (an SSH session, a machine without a display), the user types a code instead and the
 * page leaves the session sealed to this process at Flowith's worker, which this polls (loginWithCode). The CLI renews
 * its own session (an OAuth sign-in at Flowith's OAuth server, a code login at Supabase) and records the site and
 * worker it was approved on.
 */

import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Api, CliError } from "./http.ts";
import type { RelayMessage } from "./login-relay.ts";
import { LoopbackUnavailable, OAUTH_WAIT_MS, oauthLogin } from "./oauth.ts";

export const DEFAULT_SITE = "https://flowith.io";

export interface Session {
	site: string;
	supabaseUrl: string;
	supabaseKey: string;
	accessToken: string;
	refreshToken?: string;
	workerURL: string;
	/** The canvas commands act on unless told otherwise. */
	canvas?: string;
	/**
	 * The browser's name for this connection, and the key it gave it for canvas operations (lib/live.ts): only a login
	 * with a code has them; an OAuth login's canvas operations go through Flowith's hosted tools.
	 */
	botSessionId?: string;
	agentKey?: string;
	/** The OAuth client this sign-in was issued to (an OAuth login): it renews at Flowith's OAuth server, as that client. */
	oauthClientId?: string;
	/** When Supabase last confirmed this sign-in is still on (a Disconnect in Flowith ends it). */
	checkedAt?: number;
	savedAt: string;
}

export const home = () => process.env.FLOWITH_HOME || join(homedir(), ".flowith");
const sessionFile = () => join(home(), "canvas-session.json");

export function siteUrl(site?: string): string {
	const url = (site || process.env.FLOWITH_URL || DEFAULT_SITE)
		.trim()
		.replace(/\/+$/, "")
		.replace(/\/blank$/, "");
	return /^https?:\/\//.test(url) ? url : `https://${url}`;
}

export function loadSession(): Session | null {
	const file = sessionFile();
	if (!existsSync(file)) return null;
	try {
		const s = JSON.parse(readFileSync(file, "utf8")) as Session;
		return s.accessToken && s.supabaseUrl ? s : null;
	} catch {
		return null;
	}
}

/** Written whole or not at all (a temp file renamed over it), owner-only. */
export function saveSession(s: Session) {
	mkdirSync(home(), { recursive: true });
	const tmp = `${sessionFile()}.${process.pid}.tmp`;
	writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
	renameSync(tmp, sessionFile());
	try {
		chmodSync(sessionFile(), 0o600);
	} catch {}
}

export function forgetSession() {
	try {
		unlinkSync(sessionFile());
	} catch {}
}

/** The previous canvas-cowork's login (bot-session.json): a copy of the browser's own session, never renewed here. */
const oldLoginFile = () => join(home(), "bot-session.json");

/** Deletes the previous canvas-cowork's login file, if any (it shares the browser's sign-in, so it is not signed out). */
export function forgetOldLogin(): boolean {
	if (!existsSync(oldLoginFile())) return false;
	try {
		unlinkSync(oldLoginFile());
		return true;
	} catch {
		return false;
	}
}

/**
 * Ends this CLI's sign-in and forgets it here. The worker ends it (/user/agent-session/end) only if it is an agent
 * sign-in issued to this user, so a login an older page made from the browser's own session is never signed out (that
 * would sign the browser out); such a login is only forgotten here. When Flowith can't be reached, nothing is
 * forgotten: run `logout` again, or Disconnect the agent in Flowith.
 */
export async function logout(): Promise<{ ended: boolean; note?: string }> {
	if (!loadSession()) return { ended: false, note: "Not logged in here." };
	let s: Session;
	try {
		s = await activeSession();
	} catch (e) {
		// Supabase said it was ended already (Disconnect in Flowith); anything else (offline, an error) leaves it be.
		if (e instanceof CliError && (e.data as { ended?: boolean } | undefined)?.ended) {
			forgetSession();
			return { ended: true };
		}
		return {
			ended: false,
			note: "Couldn't reach Flowith to end this sign-in; nothing was forgotten. Run `logout` again, or Disconnect the agent in Flowith.",
		};
	}
	const sessionId = jwtClaims(s.accessToken).session_id;
	const resp = await fetch(`${s.workerURL}/user/agent-session/end`, {
		method: "POST",
		headers: { Authorization: s.accessToken, "Content-Type": "application/json" },
		body: JSON.stringify({ sessionIds: [sessionId] }),
		signal: AbortSignal.timeout(15_000),
	}).catch(() => null);
	const body = resp?.ok ? ((await resp.json().catch(() => ({}))) as { ended?: string[] }) : undefined;
	if (!body)
		return {
			ended: false,
			note: "Couldn't reach Flowith to end this sign-in; nothing was forgotten. Run `logout` again, or Disconnect the agent in Flowith.",
		};
	forgetSession();
	return body.ended?.includes(String(sessionId))
		? { ended: true }
		: {
				ended: false,
				note: "Flowith doesn't know this login as an agent sign-in (an older page gave the browser's own); it was only forgotten here. Signing out of Flowith in that browser ends it.",
			};
}

const isProduction = (site: string) => /^https:\/\/(www\.)?flowith\.io$/.test(siteUrl(site));

/** The worker a site's pages use: production talks to edge, the beta and previews to the dev worker. */
export function workerFor(site: string): string {
	if (process.env.FLOWITH_WORKER_URL) return process.env.FLOWITH_WORKER_URL.replace(/\/+$/, "");
	return isProduction(site) ? "https://edge.flowith.io" : "https://dev-edge.flowith.io";
}

/**
 * Flowith's hosted MCP server for a site (hosts/manifest.json channels): flowith.io's at agent.flowith.io, Flowith
 * Next's on its preview; none for another site.
 */
export function mcpUrlFor(site: string): string | undefined {
	if (process.env.FLOWITH_MCP_URL) return process.env.FLOWITH_MCP_URL;
	if (isProduction(site)) return "https://agent.flowith.io/mcp";
	if (siteUrl(site) === "https://next-gen.flowith.io") return "https://flowith-creator-agent-preview.fly.dev/mcp";
	return undefined;
}

export function jwtClaims(jwt: string): {
	sub?: string;
	exp?: number;
	email?: string;
	session_id?: string;
	iss?: string;
} {
	try {
		return JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8"));
	} catch {
		return {};
	}
}

/** Renew when this much of the token's life is left: a video wait outlives a few minutes. */
const REFRESH_AHEAD_MS = 20 * 60_000;

/** The session, refreshed when it is about to expire (or `force`). Throws NOT_LOGGED_IN when there is none. */
export async function activeSession(opts: { force?: boolean; confirm?: boolean } = {}): Promise<Session> {
	const s = loadSession();
	if (!s) throw new CliError("Not logged in. Run `login` once (opens Flowith in your browser).", "NOT_LOGGED_IN");
	// The session belongs to the site it was allowed on; only an explicit FLOWITH_URL elsewhere asks for a new login.
	if (process.env.FLOWITH_URL && s.site !== siteUrl())
		throw new CliError(
			`Logged in to ${s.site}, but FLOWITH_URL is ${siteUrl()}. Run \`login\` again.`,
			"NOT_LOGGED_IN",
		);
	const exp = (jwtClaims(s.accessToken).exp ?? 0) * 1000;
	if (!opts.force && exp - Date.now() > REFRESH_AHEAD_MS) return confirmed(s, opts.confirm);
	if (!s.refreshToken) {
		if (exp > Date.now()) return s;
		throw new CliError("Session expired. Run `login` again.", "NOT_LOGGED_IN");
	}
	// An OAuth sign-in renews where it was issued: Flowith's OAuth server (flo-workers routers/oauth), as its client, so
	// it never needs Supabase's address. A code login renews at Supabase, as the browser does.
	const resp = await (s.oauthClientId
		? fetch(`${new URL(s.workerURL).origin}/oauth/token`, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
				body: new URLSearchParams({
					grant_type: "refresh_token",
					refresh_token: s.refreshToken,
					client_id: s.oauthClientId,
				}),
				signal: AbortSignal.timeout(20_000),
			})
		: fetch(`${s.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
				method: "POST",
				headers: { apikey: s.supabaseKey, "Content-Type": "application/json" },
				body: JSON.stringify({ refresh_token: s.refreshToken }),
				signal: AbortSignal.timeout(20_000),
			})
	).catch(() => null);
	const body = resp
		? ((await resp.json().catch(() => ({}))) as {
				access_token?: string;
				refresh_token?: string;
				error_description?: string;
				error?: string;
				error_code?: string;
				msg?: string;
			})
		: {};
	// Supabase Auth answers {error, error_description} or, newer, {code, error_code, msg}; the OAuth server {error,
	// error_description} (RFC 6749 §5.2).
	const why = [body.error_code, body.msg, body.error, body.error_description].filter(Boolean).join(": ");
	if (!resp?.ok || !body.access_token) {
		// Another command may have renewed it a moment ago: use what it saved.
		const latest = loadSession();
		if (latest && latest.accessToken !== s.accessToken && (jwtClaims(latest.accessToken).exp ?? 0) * 1000 > Date.now())
			return latest;
		// Only a refused refresh token is dropped (the OAuth server's invalid_grant: expired, ended, or not this client's);
		// a network or server error, or the OAuth server's rate limit, leaves it for the next try.
		if (
			resp &&
			(resp.status === 400 || resp.status === 401) &&
			(s.oauthClientId
				? body.error === "invalid_grant"
				: /invalid|not valid|revoked|not.found|already.used|expired/i.test(why))
		) {
			delete s.refreshToken;
			saveSession(s);
			throw new CliError(`The login was ended (${why}). Run \`login\` again.`, "NOT_LOGGED_IN", { ended: true });
		}
		if (exp > Date.now()) return s;
		throw new CliError(
			`Couldn't renew the session (${why || resp?.status || "network error"}). Try again, or run \`login\`.`,
			"NOT_LOGGED_IN",
		);
	}
	const latest = loadSession() ?? s;
	const next: Session = {
		...latest,
		accessToken: body.access_token,
		...(body.refresh_token ? { refreshToken: body.refresh_token } : {}),
		checkedAt: Date.now(),
		savedAt: new Date().toISOString(),
	};
	saveSession(next);
	return next;
}

/**
 * How often a command asks Supabase whether the sign-in is still on, between renewals: when it starts and, in a long
 * run, as it goes. (FLOWITH_SIGNIN_CHECK_MS only shortens it for tests.)
 */
const checkEveryMs = () => Number(process.env.FLOWITH_SIGNIN_CHECK_MS) || 2 * 60_000;

/**
 * The session, once Supabase has confirmed in the last two minutes that it is still on: a Disconnect in Flowith (or
 * `logout` elsewhere) ends it at once there, while its access token would otherwise keep working until it expires.
 */
async function confirmed(s: Session, now = false): Promise<Session> {
	// A command starting skips the check when another one made it lately; a long command's own check (`now`) never does.
	if (!s.refreshToken || (!now && Date.now() - (s.checkedAt ?? 0) < checkEveryMs())) return s;
	const resp = await fetch(`${s.supabaseUrl}/auth/v1/user`, {
		headers: { apikey: s.supabaseKey, Authorization: `Bearer ${s.accessToken}` },
		signal: AbortSignal.timeout(10_000),
	}).catch(() => null);
	// Only a definite "no such session" ends it here; a network blip is checked again next time.
	if (resp && (resp.status === 401 || resp.status === 403)) {
		// Unless another command logged in again meanwhile.
		if (loadSession()?.accessToken === s.accessToken) forgetSession();
		throw new CliError(
			"This sign-in was ended (Disconnected in Flowith, or `logout`). Run `login` again.",
			"NOT_LOGGED_IN",
			{ ended: true },
		);
	}
	if (!resp?.ok) return s;
	// Saved over what is on disk only if no other command renewed it meanwhile (its newer tokens must not be lost).
	const latest = loadSession();
	if (latest && latest.accessToken !== s.accessToken) return latest;
	const next = { ...s, checkedAt: Date.now() };
	saveSession(next);
	return next;
}

export function apiOf(s: Session, agent: string): Api {
	const api: Api = {
		supabaseUrl: s.supabaseUrl,
		supabaseKey: s.supabaseKey,
		accessToken: s.accessToken,
		workerURL: s.workerURL,
		agent,
	};
	// The login this command began with: if another terminal meanwhile logged in to another account or site, this command
	// stops rather than carry on (and spend) as someone else.
	const who = jwtClaims(s.accessToken).sub;
	const same = (next: Session) => {
		if (jwtClaims(next.accessToken).sub !== who || next.site !== s.site)
			throw new CliError(
				"The login here changed while this command ran (another terminal logged in to another account or site). Run the command again.",
				"NOT_LOGGED_IN",
			);
		return next;
	};
	api.renew = async () => {
		api.accessToken = same(await activeSession({ force: true })).accessToken;
	};
	// A long command (a clip's wait) asks Flowith again as it goes: a Disconnect stops it within the interval, not only
	// the next command.
	let asked = Date.now();
	api.recheck = async () => {
		if (Date.now() - asked < checkEveryMs()) return;
		asked = Date.now();
		api.accessToken = same(await activeSession({ confirm: true })).accessToken;
	};
	return api;
}

export function userIdOf(s: Pick<Session, "accessToken">): string {
	const sub = jwtClaims(s.accessToken).sub;
	if (!sub) throw new CliError("The session has no user. Run `login` again.", "NOT_LOGGED_IN");
	return sub;
}

// ---------- login ----------

/** The macOS default browser's bundle id, or null. */
function macDefaultBrowser(): string | null {
	try {
		const out = execFileSync(
			"defaults",
			[
				"read",
				join(homedir(), "Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure"),
				"LSHandlers",
			],
			{ encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
		);
		const m = out.match(/LSHandlerRoleAll = "([^"]+)";\s*LSHandlerURLScheme = https;/);
		return m?.[1]?.toLowerCase() ?? null;
	} catch {
		return null;
	}
}

/**
 * Opens the URL. Safari refuses a page's connection to ws://127.0.0.1, so on a Mac whose default is
 * Safari another installed browser is used when there is one.
 */
function openBrowser(url: string): boolean {
	try {
		if (process.platform === "darwin") {
			const def = macDefaultBrowser();
			if (!def || def.includes("safari")) {
				for (const app of ["Google Chrome", "Arc", "Microsoft Edge", "Brave Browser", "Chromium", "Firefox"]) {
					if (existsSync(`/Applications/${app}.app`)) {
						spawn("open", ["-a", app, url], { stdio: "ignore", detached: true }).unref();
						return true;
					}
				}
			}
		}
		const [command, args] = openCommand(url);
		spawn(command, args, { stdio: "ignore", detached: true }).unref();
		return true;
	} catch {
		return false;
	}
}

/**
 * The command that hands a URL to the system's default browser, never through a shell. On Windows, `cmd /c start`
 * would read the address itself: it cuts it at the first `&` (where the login link's second parameter begins) and
 * runs what follows as another command.
 */
export function openCommand(url: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
	if (platform === "darwin") return ["open", [url]];
	if (platform === "win32") return ["rundll32", ["url.dll,FileProtocolHandler", url]];
	return ["xdg-open", [url]];
}

export function openUrl(url: string) {
	return openBrowser(url);
}

interface HandshakeSession {
	nonce: string;
	supabaseUrl: string;
	supabaseKey: string;
	accessToken: string;
	refreshToken?: string;
	workerURL?: string;
	activeConvId?: string;
	sessionId?: string;
	agentKey?: string;
}

/** Flowith's Supabase project and its public (publishable) key, as the web app ships them. */
const SUPABASE_URL = process.env.FLOWITH_SUPABASE_URL || "https://aibdxsebwhalbnugsqel.supabase.co";
const SUPABASE_KEY = process.env.FLOWITH_SUPABASE_KEY || "sb_publishable_qPCinc8LE8ChpdT7Pf79tQ_eryz5udr";

/**
 * Whether the browser that would answer is on another computer, so it can't come back to 127.0.0.1: an SSH session, or
 * Linux without a display (a container, a remote machine).
 */
export function browserElsewhere(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform) {
	if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return true;
	return platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY && !env.WSL_DISTRO_NAME;
}

/** The Supabase project a token was issued by (its `iss`, …/auth/v1), else Flowith's. */
const supabaseUrlOf = (accessToken: string) => {
	const iss = jwtClaims(accessToken).iss;
	return typeof iss === "string" && /^https:\/\/[^/]+\/auth\/v1$/.test(iss)
		? iss.slice(0, -"/auth/v1".length)
		: SUPABASE_URL;
};

/**
 * Signs this agent in and saves the session. On this computer: Flowith's consent card in the browser, one click (none
 * when the user copied the install line lately or allowed this agent here lately), answered on 127.0.0.1. With `code`,
 * or when the browser is elsewhere or this computer can't listen on 127.0.0.1: a link and a code to type (loginWithCode).
 */
export async function login(
	agent: string,
	log: (m: string) => void,
	opts: { open?: boolean; site?: string; code?: boolean } = {},
): Promise<Session> {
	const site = siteUrl(opts.site);
	if (!opts.code && !browserElsewhere()) {
		try {
			const worker = workerFor(site);
			const tokens = await oauthLogin({
				worker,
				agent,
				resource: mcpUrlFor(site),
				openBrowser,
				open: opts.open !== false,
				log,
			});
			const s: Session = {
				site,
				supabaseUrl: supabaseUrlOf(tokens.accessToken),
				supabaseKey: SUPABASE_KEY,
				accessToken: tokens.accessToken,
				...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
				workerURL: worker,
				oauthClientId: tokens.clientId,
				checkedAt: Date.now(),
				savedAt: new Date().toISOString(),
			};
			saveSession(s);
			return s;
		} catch (e) {
			if (!(e instanceof LoopbackUnavailable)) throw e;
			log("This computer can't take the answer on 127.0.0.1, so the sign-in uses a code instead.");
		}
	}
	return loginWithCode(agent, log, opts);
}

/** How often the CLI asks for the browser's answer, and the longest it waits between asks while the worker is away. */
const POLL_MS = 1_500;
const POLL_BACKOFF_MS = 15_000;

/**
 * Opens Flowith, waits for the user to type the code and allow the agent, saves the session: for a browser on another
 * computer.
 *
 * The page hands the session back sealed to this process's one-time key through a mailbox on the site's worker, which
 * this polls over HTTP (login-relay.ts; the link's `cli_relay=http` tells the page to use it). Nothing touches the
 * computer's own network, so it works in every browser. Before 2.5.0 the two met on the public Realtime topic
 * `cli-login:<code>`, which Flowith no longer keeps open.
 */
export async function loginWithCode(
	agent: string,
	log: (m: string) => void,
	opts: { open?: boolean; site?: string } = {},
): Promise<Session> {
	const { loginKeys, openSealed, ackProof, loginCode, verificationCode, pollMessage, sendAck } = await import(
		"./login-relay.ts"
	);
	const site = siteUrl(opts.site);
	const worker = workerFor(site);
	const nonce = crypto.randomUUID();
	const code = loginCode();
	const keys = await loginKeys();
	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

	// The mailbox answers before the link goes out: no network, or a worker without it, fails now rather than after the
	// user clicked Allow.
	let first = await pollMessage(worker, code);
	for (let attempt = 1; first.kind === "retry" && attempt < 3; attempt++) {
		await sleep(1_000 * attempt);
		first = await pollMessage(worker, code);
	}
	if (first.kind === "retry" || first.kind === "refused")
		throw new CliError(
			`Login couldn't reach Flowith (${worker}: ${first.why}). Check the network and run \`login\` again.`,
			"LOGIN_UNAVAILABLE",
		);

	const params = new URLSearchParams({
		cli_nonce: nonce,
		cli_bot: agent,
		cli_code: code,
		cli_key: keys.publicKey,
		cli_relay: "http",
	});
	// The production root serves the marketing site; /blank always enters the canvas app.
	const url = `${site}/blank?${params}`;
	const opened = opts.open !== false && openBrowser(url);
	log(
		[
			opened
				? "Opened Flowith in your browser — sign in if asked, then click Allow."
				: "Open this link in a browser, sign in and click Allow:",
			`When the page asks, type this code: ${verificationCode(code)}`,
			opened ? `If nothing opened, visit: ${url}` : url,
		].join("\n"),
	);

	/** The page's answer, once there: a session sealed to this login, or a refusal. */
	const answer = async (message: RelayMessage): Promise<Session> => {
		if (message.type === "denied" || message.type === "not_logged_in") {
			await sendAck(worker, code, { ok: true });
			if (message.type === "denied") throw new CliError("You declined the connection in the browser.", "LOGIN_DENIED");
			throw new CliError("Not signed in to Flowith in that browser. Sign in, then run `login` again.", "NOT_LOGGED_IN");
		}
		const { epk, iv, ct } = message;
		let unsealed: Awaited<ReturnType<typeof openSealed>> | undefined;
		if (message.type === "sealed" && typeof epk === "string" && typeof iv === "string" && typeof ct === "string")
			unsealed = await openSealed(keys.privateKey, code, { epk, iv, ct }).catch(() => undefined);
		const sealed = unsealed?.message as { type?: string; data?: HandshakeSession } | undefined;
		const d = sealed?.type === "session" ? sealed.data : undefined;
		// Someone else's answer (sealed to another key, or for another login): the mailbox takes only one, so this one
		// can't succeed any more.
		if (!unsealed || !d || d.nonce !== nonce || !d.accessToken)
			throw new CliError(
				"The answer to this login wasn't meant for it (it couldn't be opened here). Run `login` again.",
				"LOGIN_DENIED",
			);
		const s: Session = {
			site,
			supabaseUrl: d.supabaseUrl,
			supabaseKey: d.supabaseKey,
			accessToken: d.accessToken,
			...(d.refreshToken ? { refreshToken: d.refreshToken } : {}),
			workerURL: (d.workerURL || worker).replace(/\/$/, ""),
			...(d.activeConvId ? { canvas: d.activeConvId } : {}),
			...(d.sessionId && d.agentKey ? { botSessionId: d.sessionId, agentKey: d.agentKey } : {}),
			savedAt: new Date().toISOString(),
		};
		saveSession(s);
		// The page says the agent is connected only once it has this proof; the session is saved either way.
		await sendAck(worker, code, await ackProof(unsealed.key, code, nonce));
		return s;
	};

	// As long as the browser login waits: someone on another device opens the link, signs in, types the code and
	// clicks Allow, which took longer than the 2.5 minutes this was (qi Qi, 12-08: timed out twice).
	const deadline = Date.now() + OAUTH_WAIT_MS;
	let wait = POLL_MS;
	while (Date.now() + wait < deadline) {
		await sleep(wait);
		const poll = await pollMessage(worker, code);
		if (poll.kind === "message") return answer(poll.message);
		if (poll.kind === "refused")
			throw new CliError(`Flowith stopped taking this login (${poll.why}). Run \`login\` again.`, "LOGIN_UNAVAILABLE");
		// A worker that is away for a moment is asked less often until it is back.
		wait = poll.kind === "retry" ? Math.min(Math.max(wait * 2, poll.afterMs ?? 0), POLL_BACKOFF_MS) : POLL_MS;
	}
	throw new CliError(
		`No answer from the browser within ${Math.round(OAUTH_WAIT_MS / 60_000)} minutes. Run \`login\` again and click Allow on the Flowith page.`,
		"LOGIN_TIMEOUT",
	);
}
