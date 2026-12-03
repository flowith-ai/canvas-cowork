#!/usr/bin/env node
/**
 * Host canary: what a user's own agent does from the moment the install line is pasted to its first canvas read, in
 * real hosts, once a day (Koho 2026-12-03). The API canary (agent-connect.ts) checks the server loop with no agent in
 * it; this one puts the line flowith.io hands out into:
 *
 *   claude   Claude Code with no terminal: `claude -p`, the way the Agent SDK and apps like T3 Code run it
 *   codex    Codex: `codex exec`
 *   cli      the plain CLI, no model: `npx -y <this version's package> login`, then `call list_canvases`
 *
 *   node canary/hosts.ts [--hosts claude,codex,cli] [--target flowith|next-gen] [--account-file <path>]
 *                        [--email <name>@flowith.cc] [--out <dir>] [--timeout-min 12] [--json]
 *
 * Each host gets the line plus a task that only lists canvases, so a run spends a few cents of model time and no
 * Flowith credits. Before it, the script copies the line the way flowith.io does (an install intent for the account),
 * so the consent page should pass without a click; when the card shows anyway, Playwright clicks Allow, and the report
 * says so. It records, per host: the consent page opened, how it was allowed (intent, remembered, click), the CLI signed
 * in, the first canvas read, how long each took, and the host's last words when a step was missed.
 *
 * The account is an internal test account (…@flowith.cc), read from a file and signed in inside the script, the way
 * ~/Documents/.connect-hifi/scripts/e2e-remembered.mjs does: the password and every token stay in memory, never printed
 * or written. Afterwards the CLI logs out, every agent sign-in the run opened is ended, and the browser session signs out.
 *
 * Kept away from the computer's own setup:
 * - the CLI's sign-in lives in a temporary FLOWITH_HOME;
 * - `claude plugin|mcp …` and `codex plugin|mcp …` that the agent runs go to a temporary CLAUDE_CONFIG_DIR / CODEX_HOME
 *   (a PATH shim), so the host's real configuration never gets the plugin; the host itself runs on its own sign-in;
 * - nothing can open the computer's browser: `open`/`xdg-open` are shims that hand the address to Playwright, and the
 *   hosts run under sandbox-exec without LaunchServices, so an app that opens a browser by itself (Codex's
 *   `mcp login`) prints the address instead, which the shim passes on too;
 * - Claude Code starts with no MCP servers of its own (--strict-mcp-config), like a fresh T3 Code user.
 *
 * Needs: claude and codex signed in, Node 22.18+, Playwright (CANARY_PLAYWRIGHT_FROM: a package.json whose
 * node_modules has it), macOS (sandbox-exec). Writes <out>/hosts-<time>.json (0600) and a line in
 * <out>/hosts-history.jsonl; exits 1 when a host missed a step.
 */
import { execFileSync, spawn } from "node:child_process";
import {
	appendFileSync,
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { packageUrl, VERSION } from "../scripts/lib/version.ts";

const HERE = dirname(fileURLToPath(import.meta.url));

export const HOSTS = ["claude", "codex", "cli"] as const;
export type Host = (typeof HOSTS)[number];

export const TARGETS = {
	flowith: { site: "https://flowith.io", issuer: "https://edge.flowith.io", product: "Flowith" },
	"next-gen": { site: "https://next-gen.flowith.io", issuer: "https://dev-edge.flowith.io", product: "Flowith Next" },
} as const;
export type TargetName = keyof typeof TARGETS;

const SUPABASE_URL = "https://aibdxsebwhalbnugsqel.supabase.co";
const SUPABASE_KEY = "sb_publishable_qPCinc8LE8ChpdT7Pf79tQ_eryz5udr";
/** The package users run: this version's, on Flowith's address (INSTALL.md's cw). */
const CLI = packageUrl(VERSION);
/** The name the plain CLI signs in as (the Allow page shows it). */
export const CLI_AGENT = "Flowith Host Canary";
/** Nothing in a host may reach LaunchServices, so no browser of this computer opens (codex `mcp login` would). */
const NO_LAUNCH =
	'(version 1)(allow default)(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd") (global-name "com.apple.coreservices.quarantine-resolver"))';

export interface Options {
	hosts: Host[];
	target: TargetName;
	accountFile: string;
	email?: string;
	out: string;
	timeoutMs: number;
	json: boolean;
}

export function parseArgs(argv: string[], env: Record<string, string | undefined> = process.env): Options {
	const flags = new Map<string, string>();
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i] ?? "";
		if (!arg.startsWith("--")) throw new Error(`Unknown argument "${arg}"`);
		const [key, inline] = arg.slice(2).split("=", 2) as [string, string | undefined];
		if (key === "json") flags.set(key, "1");
		else flags.set(key, inline ?? argv[++i] ?? "");
	}
	const known = ["hosts", "target", "account-file", "email", "out", "timeout-min", "json"];
	for (const key of flags.keys()) if (!known.includes(key)) throw new Error(`Unknown flag --${key}`);
	const hosts = (flags.get("hosts") ?? env.CANARY_HOSTS ?? HOSTS.join(","))
		.split(",")
		.map((h) => h.trim())
		.filter(Boolean);
	for (const h of hosts)
		if (!HOSTS.includes(h as Host)) throw new Error(`--hosts takes ${HOSTS.join(", ")}; got "${h}"`);
	const target = (flags.get("target") ?? env.CANARY_TARGET ?? "flowith") as TargetName;
	if (!Object.hasOwn(TARGETS, target)) throw new Error(`--target must be ${Object.keys(TARGETS).join(" or ")}`);
	const email = flags.get("email") ?? env.CANARY_HOST_EMAIL;
	if (email !== undefined && !/^[a-z0-9._+-]+@flowith\.cc$/i.test(email))
		throw new Error(`Only an internal …@flowith.cc test account; got "${email}"`);
	const minutes = Number(flags.get("timeout-min") ?? 12);
	if (!(minutes >= 2 && minutes <= 30)) throw new Error("--timeout-min is 2 to 30");
	return {
		hosts: hosts as Host[],
		target,
		accountFile:
			flags.get("account-file") ??
			env.CANARY_ACCOUNT_FILE ??
			join(homedir(), "Documents/flowith/.antom-probe/billtest/test-accounts.md"),
		...(email ? { email } : {}),
		out: flags.get("out") ?? env.CANARY_OUT ?? join(HERE, ".state"),
		timeoutMs: minutes * 60_000,
		json: flags.has("json"),
	};
}

/**
 * The account from a file of test accounts: a Markdown table row `| email | password | … |` or a line `email password`.
 * Only …@flowith.cc; the first one, or `email`'s. The password is returned, never printed.
 */
export function readAccount(text: string, email?: string): { email: string; password: string } {
	for (const line of text.split("\n")) {
		const cells = line.includes("|")
			? line
					.split("|")
					.map((s) => s.trim())
					.filter(Boolean)
			: line.trim().split(/\s+/);
		const [mail, password] = cells;
		if (!mail || !password || !/^[a-z0-9._+-]+@flowith\.cc$/i.test(mail)) continue;
		if (email && mail.toLowerCase() !== email.toLowerCase()) continue;
		return { email: mail, password };
	}
	throw new Error(email ? `${email} is not in the account file` : "no …@flowith.cc account in the account file");
}

/** The line flowith.io copies (hypergpt-frontend agentPromptText, `install` with the user's own task), with a task
 * that only reads. */
export const pasteLine = (target: TargetName) =>
	`Install ${TARGETS[target].product} in this agent by following ${TARGETS[target].site}/agent, then list my five latest Flowith canvases by title. Don't make or change anything.`;

/** Sign-in addresses in a log: the authorization endpoint (what the CLI and the hosts open) or the consent page. */
export function signInUrls(text: string, target: TargetName): string[] {
	const { site, issuer } = TARGETS[target];
	const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const re = new RegExp(`(?:${esc(issuer)}/oauth/authorize|${esc(site)}/connect-agent)[^\\s"'<>\`]*`, "g");
	return [...new Set(text.match(re) ?? [])];
}

// ---------------------------------------------------------------------------------------------------------------------
// What a host's transcript says.

export interface Transcript {
	/** When (ms after the paste) a canvas list came back to the agent, if it did. */
	firstReadMs?: number;
	/** The shell commands the agent ran, shortened. */
	commands: string[];
	/** The agent's last words. */
	lastText?: string;
	costUsd?: number;
	error?: string;
}

const shorten = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);
/** A list_canvases answer: the CLI prints the tool's JSON, which has a `canvases` array. */
export const isCanvasList = (text: string) => /"canvases"\s*:\s*\[/.test(text);

/** Reads `claude -p --output-format stream-json` lines as they arrive (`at`: ms after the paste). */
export function claudeLine(t: Transcript, line: string, at: number, pending: Set<string>) {
	let ev: {
		type?: string;
		message?: { content?: unknown };
		result?: string;
		is_error?: boolean;
		subtype?: string;
		total_cost_usd?: number;
	};
	try {
		ev = JSON.parse(line);
	} catch {
		return;
	}
	const content = Array.isArray(ev.message?.content) ? (ev.message.content as Record<string, unknown>[]) : [];
	if (ev.type === "assistant")
		for (const c of content) {
			if (c.type === "tool_use") {
				const input = (c.input ?? {}) as { command?: string };
				if (typeof input.command === "string") {
					t.commands.push(shorten(input.command));
					if (input.command.includes("list_canvases")) pending.add(String(c.id));
				}
			} else if (c.type === "text" && typeof c.text === "string" && c.text.trim()) t.lastText = shorten(c.text, 400);
		}
	if (ev.type === "user")
		for (const c of content) {
			if (c.type !== "tool_result") continue;
			const body = Array.isArray(c.content)
				? (c.content as { text?: string }[]).map((p) => p.text ?? "").join("\n")
				: String(c.content ?? "");
			if (
				t.firstReadMs === undefined &&
				(pending.has(String(c.tool_use_id)) || body.includes("list_canvases")) &&
				isCanvasList(body)
			)
				t.firstReadMs = at;
		}
	if (ev.type === "result") {
		if (typeof ev.total_cost_usd === "number") t.costUsd = Math.round(ev.total_cost_usd * 1000) / 1000;
		if (typeof ev.result === "string" && ev.result.trim()) t.lastText = shorten(ev.result, 400);
		if (ev.is_error) t.error = `claude ended with ${ev.subtype ?? "an error"}`;
	}
}

/** Reads `codex exec --json` lines as they arrive. */
export function codexLine(t: Transcript, line: string, at: number) {
	let ev: { type?: string; item?: Record<string, unknown>; error?: { message?: string }; message?: string };
	try {
		ev = JSON.parse(line);
	} catch {
		return;
	}
	const item = ev.item ?? {};
	if (ev.type === "item.completed" && item.type === "command_execution" && typeof item.command === "string") {
		t.commands.push(shorten(item.command));
		const out = String(item.aggregated_output ?? "");
		if (t.firstReadMs === undefined && item.command.includes("list_canvases") && isCanvasList(out)) t.firstReadMs = at;
	}
	// Once `codex mcp login` has run, Codex may call Flowith's hosted tool itself: that is a first read too.
	if (
		ev.type === "item.completed" &&
		item.type === "mcp_tool_call" &&
		String(item.tool ?? "").includes("list_canvases")
	) {
		t.commands.push(`mcp ${String(item.server ?? "?")}.${String(item.tool)}`);
		const result = item.result as { content?: { text?: unknown }[] } | undefined;
		const text = (result?.content ?? []).map((c) => String(c?.text ?? "")).join("\n");
		if (t.firstReadMs === undefined && isCanvasList(text)) t.firstReadMs = at;
	}
	if (ev.type === "item.completed" && item.type === "agent_message" && typeof item.text === "string")
		t.lastText = shorten(item.text, 400);
	if (ev.type === "turn.failed" || ev.type === "error")
		t.error = shorten(ev.error?.message ?? ev.message ?? "codex failed", 300);
}

// ---------------------------------------------------------------------------------------------------------------------
// The report.

export type Step = "host started" | "consent page" | "allowed" | "cli signed in" | "first canvas read";

export interface Consent {
	/** ms after the paste the page was opened. */
	openedMs: number;
	/** Who opened it: the CLI's `open`, or the host's own sign-in (codex `mcp login`). */
	by: "cli" | "host";
	/** connected: the page sent the browser back to the agent; card: Allow had to be clicked. */
	outcome: "connected" | "failed";
	card: boolean;
	ms: number;
	note?: string;
}

export interface HostReport {
	host: Host;
	ok: boolean;
	/** The first step it missed. */
	missed?: Step;
	error?: string;
	ms: number;
	consents: Consent[];
	/** How the CLI's sign-in was let in: without a click (install intent or remembered) or by the click. */
	allowedBy?: "no click" | "click";
	signedIn: boolean;
	firstReadMs?: number;
	commands: string[];
	lastText?: string;
	costUsd?: number;
	/** `claude|codex plugin …` the agent ran, and how they ended. */
	setup: string[];
	cleanup: string[];
	/** A setup command reached the host's real configuration (a hole in the canary, not in Flowith); taken back. */
	leaked?: string;
	/** The host's own transcript (stream-json / --json), kept beside the report. */
	transcript?: string;
}

export interface RunReport {
	ok: boolean;
	target: TargetName;
	startedAt: string;
	ms: number;
	hosts: HostReport[];
	error?: string;
}

/** The first step a host missed, in the order a user goes through them. */
export function missedStep(
	r: Pick<HostReport, "consents" | "signedIn" | "firstReadMs">,
	started: boolean,
): Step | undefined {
	if (!started) return "host started";
	const cli = r.consents.filter((c) => c.by === "cli");
	if (!cli.length) return "consent page";
	if (!cli.some((c) => c.outcome === "connected")) return "allowed";
	if (!r.signedIn) return "cli signed in";
	if (r.firstReadMs === undefined) return "first canvas read";
	return undefined;
}

/** One line for the alert and the log. */
export function summaryLine(r: RunReport): string {
	const part = (h: HostReport) =>
		h.ok
			? `${h.host} ok ${Math.round((h.firstReadMs ?? h.ms) / 1000)} s (${h.allowedBy ?? "?"})`
			: `${h.host} FAILED at ${h.missed}${h.error ? `: ${shorten(h.error, 120)}` : ""}`;
	const leaks = r.hosts.filter((h) => h.leaked).map((h) => `${h.host}: ${h.leaked}`);
	return `host canary ${r.target} ${r.ok ? "ok" : "FAILED"}: ${r.hosts.map(part).join(" · ")}${r.error ? ` (${r.error})` : ""}${leaks.length ? ` [canary leak: ${leaks.join("; ")}]` : ""}`;
}

// ---------------------------------------------------------------------------------------------------------------------

async function http(url: string, init: RequestInit & { json?: unknown } = {}) {
	const headers = new Headers(init.headers);
	let body = init.body;
	if (init.json !== undefined) {
		headers.set("content-type", "application/json");
		body = JSON.stringify(init.json);
	}
	const res = await fetch(url, { ...init, headers, body, signal: AbortSignal.timeout(60_000) });
	const text = await res.text();
	let data: unknown = null;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		data = { text: text.slice(0, 200) };
	}
	return { status: res.status, data };
}

function which(cmd: string): string {
	try {
		return execFileSync("/bin/sh", ["-c", `command -v ${cmd}`], { encoding: "utf8" }).trim();
	} catch {
		return "";
	}
}

/** The environment a host runs in: the computer's, without this process's agent session, with the shims first. */
function hostEnv(dir: string): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [k, v] of Object.entries(process.env)) {
		// An SSH session would make the CLI sign in with a code (session.ts browserElsewhere): this is a desktop.
		if (
			/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_SDK|CLAUDE_PID|CLAUDE_EFFORT|AGENT_SPACE_|CODEX_(?!HOME)|SSH_(CONNECTION|CLIENT|TTY))/.test(
				k,
			)
		)
			continue;
		if (/^(MCP_|ANTHROPIC_BASE_URL)/.test(k)) continue;
		env[k] = v;
	}
	// The user's own zsh setup, through a wrapper that puts the shims first again after it: a login shell (`zsh -lc`,
	// what Codex runs commands in) has path_helper put /usr/bin ahead of everything that came before.
	env.CANARY_USER_ZDOTDIR = process.env.AGENT_SPACE_USER_ZDOTDIR || homedir();
	env.CANARY_SHIM_DIR = join(dir, "bin");
	env.ZDOTDIR = join(dir, "zsh");
	env.PATH = `${join(dir, "bin")}:${process.env.PATH ?? ""}`;
	env.FLOWITH_HOME = join(dir, "flowith-home");
	env.BROWSER = join(dir, "bin", "open");
	env.NO_COLOR = "1";
	return env;
}

/**
 * The shims a host's shell finds first: `open`/`xdg-open` write the address to the log instead of opening anything;
 * `claude`/`codex` send their setup commands (`plugin`, `mcp`) to throwaway config folders and copy what they print to
 * the log, where a sign-in address they print (codex `mcp login` can't open the browser here) is picked up.
 */
function writeShims(dir: string, real: { claude: string; codex: string }) {
	const bin = join(dir, "bin");
	mkdirSync(bin, { recursive: true });
	mkdirSync(join(dir, "zsh"), { recursive: true });
	for (const file of [".zshenv", ".zprofile", ".zshrc", ".zlogin"])
		writeFileSync(
			join(dir, "zsh", file),
			`canary_zdotdir="$ZDOTDIR"\nZDOTDIR="$CANARY_USER_ZDOTDIR"\n[ -r "$ZDOTDIR/${file}" ] && . "$ZDOTDIR/${file}"\nZDOTDIR="$canary_zdotdir"\nunset canary_zdotdir\ncase "$PATH" in "$CANARY_SHIM_DIR:"*) ;; *) export PATH="$CANARY_SHIM_DIR:$PATH" ;; esac\n`,
		);
	mkdirSync(join(dir, "claude-config"), { recursive: true });
	mkdirSync(join(dir, "codex-home"), { recursive: true });
	const log = join(dir, "opened.log");
	const setup = join(dir, "setup.log");
	const open = `#!/bin/sh\nprintf '%s\\topen\\t%s\\n' "$(date +%s)" "$*" >> '${log}'\nexit 0\n`;
	writeFileSync(join(bin, "open"), open, { mode: 0o755 });
	writeFileSync(join(bin, "xdg-open"), open, { mode: 0o755 });
	const wrap = (name: string, realPath: string, homeVar: string, home: string) =>
		`#!/bin/bash
case "$1" in
  plugin|mcp|marketplace)
    printf '%s\\t${name} %s\\n' "$(date +%s)" "$*" >> '${setup}'
    ${homeVar}='${home}' '${realPath}' "$@" 2>&1 | tee -a '${log}'
    code=\${PIPESTATUS[0]}
    printf '%s\\t${name} %s -> exit %s\\n' "$(date +%s)" "$1 $2" "$code" >> '${setup}'
    exit $code ;;
  *) exec '${realPath}' "$@" ;;
esac
`;
	if (real.claude)
		writeFileSync(join(bin, "claude"), wrap("claude", real.claude, "CLAUDE_CONFIG_DIR", join(dir, "claude-config")), {
			mode: 0o755,
		});
	if (real.codex)
		writeFileSync(join(bin, "codex"), wrap("codex", real.codex, "CODEX_HOME", join(dir, "codex-home")), {
			mode: 0o755,
		});
}

/**
 * Whether the host's own setup on this computer has Flowith (its plugin or marketplace): checked before and after each
 * run, so a setup command that slipped past the shims is seen and taken back.
 */
function hostSetup(host: Host): boolean {
	try {
		if (host === "codex") {
			const config = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "config.toml");
			return (
				existsSync(config) &&
				/\[(plugins\."flowith@flowith"|marketplaces\.flowith)\]/.test(readFileSync(config, "utf8"))
			);
		}
		if (host === "claude") {
			const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
			const settings = join(dir, "settings.json");
			const known = join(dir, "plugins", "known_marketplaces.json");
			return (
				(existsSync(settings) && readFileSync(settings, "utf8").includes("flowith@flowith")) ||
				(existsSync(known) && /"flowith"\s*:/.test(readFileSync(known, "utf8")))
			);
		}
	} catch {}
	return false;
}

/** Takes the Flowith plugin and marketplace out of the host's own setup again (only when the run put them there). */
function undoHostSetup(host: Host, real: { claude: string; codex: string }): string {
	const env = { ...process.env };
	const run = (cmd: string, args: string[]) => {
		try {
			execFileSync(cmd, args, { env, stdio: "ignore", timeout: 60_000 });
			return "ok";
		} catch {
			return "failed";
		}
	};
	if (host === "codex")
		return `codex plugin remove ${run(real.codex, ["plugin", "remove", "flowith@flowith"])}, marketplace remove ${run(real.codex, ["plugin", "marketplace", "remove", "flowith"])}`;
	return `claude plugin uninstall ${run(real.claude, ["plugin", "uninstall", "flowith@flowith"])}, marketplace remove ${run(real.claude, ["plugin", "marketplace", "remove", "flowith"])}`;
}

interface Browser {
	session: { access_token: string };
	// biome-ignore lint/suspicious/noExplicitAny: Playwright is loaded at run time from where it is installed
	ctx: any;
	// biome-ignore lint/suspicious/noExplicitAny: as above
	browser: any;
}

function loadPlaywright() {
	const from = process.env.CANARY_PLAYWRIGHT_FROM ?? join(homedir(), "Documents/package.json");
	try {
		return createRequire(from)("playwright");
	} catch {
		throw new Error(`Playwright isn't installed next to ${from} (set CANARY_PLAYWRIGHT_FROM)`);
	}
}

async function signIn(email: string, password: string): Promise<Browser> {
	const r = await http(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
		method: "POST",
		headers: { apikey: SUPABASE_KEY },
		json: { email, password },
	});
	const session = r.data as { access_token?: string } | null;
	if (r.status !== 200 || !session?.access_token) throw new Error(`the test account's sign-in answered ${r.status}`);
	const { chromium } = loadPlaywright();
	const browser = await chromium.launch();
	const ctx = await browser.newContext({ viewport: { width: 1200, height: 860 }, locale: "en-US" });
	// In the page: the account's session where flowith.io keeps it (e2e-remembered.mjs does the same).
	await ctx.addInitScript((s: unknown) => {
		const w = globalThis as unknown as {
			location: { hostname: string };
			localStorage: { setItem(k: string, v: string): void };
		};
		if (w.location.hostname.endsWith("flowith.io")) {
			const v = JSON.stringify(s);
			w.localStorage.setItem("sb-server-auth-token", v);
			w.localStorage.setItem("sb-aibdxsebwhalbnugsqel-auth-token", v);
		}
	}, session);
	return { session: session as { access_token: string }, ctx, browser };
}

/** Opens a sign-in address in the test account's browser: passes by itself, or Allow is clicked when the card shows. */
async function answer(b: Browser, url: string): Promise<Pick<Consent, "outcome" | "card" | "ms" | "note">> {
	const t0 = Date.now();
	const page = await b.ctx.newPage();
	let card = false;
	try {
		await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => undefined);
		const deadline = Date.now() + 90_000;
		while (Date.now() < deadline) {
			if (/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(page.url()))
				return { outcome: "connected", card, ms: Date.now() - t0 };
			const allow = page.getByRole("button", { name: /^(Allow|允许)$/ });
			if (
				!card &&
				(await allow.count()) > 0 &&
				(await allow
					.first()
					.isVisible()
					.catch(() => false))
			) {
				card = true;
				await allow.first().click();
			}
			await page.waitForTimeout(500);
		}
		const text = (
			await page
				.locator("main")
				.textContent()
				.catch(() => "")
		)
			?.replace(/\s+/g, " ")
			.slice(0, 200);
		return {
			outcome: "failed",
			card,
			ms: Date.now() - t0,
			note: `stayed on ${page.url().replace(/\?.*/, "")}: ${text}`,
		};
	} finally {
		await page.close().catch(() => undefined);
	}
}

/** Runs one host from the paste to its end, answering the sign-in pages it opens. */
async function runHost(host: Host, opts: Options, b: Browser, real: { claude: string; codex: string; npx: string }) {
	const { issuer } = TARGETS[opts.target];
	const dir = mkdtempSync(join(tmpdir(), `cw-host-${host}-`));
	const report: HostReport = {
		host,
		ok: false,
		ms: 0,
		consents: [],
		signedIn: false,
		commands: [],
		setup: [],
		cleanup: [],
	};
	const t: Transcript = { commands: [] };
	const started = Date.now();
	let hostStarted = false;
	const hadSetup = host === "cli" ? false : hostSetup(host);
	try {
		writeShims(dir, real);
		mkdirSync(join(dir, "work"), { recursive: true });
		const env = hostEnv(dir);
		// Copying the line on flowith.io records an install intent for the account (hypergpt-frontend recordInstallIntent).
		const intent = await http(`${issuer}/oauth/install-intent`, {
			method: "POST",
			headers: { authorization: `Bearer ${b.session.access_token}` },
		});
		if (intent.status !== 200) report.setup.push(`install intent answered ${intent.status}`);

		const seen = new Set<string>();
		const answering: Promise<void>[] = [];
		const watch = () => {
			const log = join(dir, "opened.log");
			if (!existsSync(log)) return;
			const text = readFileSync(log, "utf8");
			const opened = text.split("\n").filter((l) => l.includes("\topen\t"));
			for (const url of signInUrls(text, opts.target)) {
				if (seen.has(url)) continue;
				seen.add(url);
				// The CLI opens its page with `open`; an app's own sign-in (codex `mcp login`) can only print it here.
				const by: Consent["by"] = host === "cli" || opened.some((l) => l.includes(url)) ? "cli" : "host";
				const openedMs = Date.now() - started;
				answering.push(
					answer(b, url).then((a) => {
						report.consents.push({ openedMs, by, ...a });
					}),
				);
			}
		};

		const run = (cmd: string, args: string[], onLine: (line: string, at: number) => void, timeoutMs: number) =>
			new Promise<number | null>((resolve) => {
				const child = spawn("sandbox-exec", ["-p", NO_LAUNCH, cmd, ...args], {
					cwd: join(dir, "work"),
					env,
					stdio: ["ignore", "pipe", "pipe"],
					detached: true,
				});
				hostStarted = true;
				let buf = "";
				let err = "";
				child.stdout.on("data", (d: Buffer) => {
					buf += d.toString();
					let i = buf.indexOf("\n");
					while (i >= 0) {
						const line = buf.slice(0, i);
						appendFileSync(join(dir, "transcript.jsonl"), `${line}\n`);
						onLine(line, Date.now() - started);
						buf = buf.slice(i + 1);
						i = buf.indexOf("\n");
					}
				});
				child.stderr.on("data", (d: Buffer) => {
					err = (err + d.toString()).slice(-2000);
					// The CLI prints its sign-in link on stderr: the `open` shim already has it; a printed one counts too.
					appendFileSync(join(dir, "opened.log"), d.toString());
				});
				const timer = setInterval(watch, 500);
				const kill = setTimeout(() => {
					t.error = `no end after ${Math.round(timeoutMs / 60_000)} min`;
					try {
						process.kill(-child.pid!, "SIGTERM");
					} catch {}
				}, timeoutMs);
				child.on("exit", (code) => {
					clearInterval(timer);
					clearTimeout(kill);
					if (buf) onLine(buf, Date.now() - started);
					watch();
					if (code && !t.error) t.error = shorten(err.trim().split("\n").slice(-3).join(" / ") || `exit ${code}`, 300);
					resolve(code);
				});
				child.on("error", (e) => {
					t.error = e.message;
					resolve(null);
				});
			});

		const prompt = pasteLine(opts.target);
		if (host === "claude") {
			const pending = new Set<string>();
			await run(
				real.claude,
				[
					"-p",
					prompt,
					"--model",
					"sonnet",
					"--output-format",
					"stream-json",
					"--verbose",
					"--permission-mode",
					"bypassPermissions",
					"--strict-mcp-config",
					"--mcp-config",
					'{"mcpServers":{}}',
					"--max-turns",
					"40",
				],
				(line, at) => claudeLine(t, line, at, pending),
				opts.timeoutMs,
			);
		} else if (host === "codex") {
			await run(
				real.codex,
				[
					"exec",
					"--json",
					"--skip-git-repo-check",
					"--sandbox",
					"danger-full-access",
					"-c",
					'model_reasoning_effort="low"',
					// A fresh user has no Flowith skill yet; this computer may (npx skills add puts one in ~/.agents/skills).
					"-c",
					'skills.config=[{name="canvas-cowork",enabled=false},{name="flowith",enabled=false}]',
					prompt,
				],
				(line, at) => codexLine(t, line, at),
				opts.timeoutMs,
			);
		} else {
			const site = opts.target === "next-gen" ? ["--site", "next-gen.flowith.io"] : [];
			const code = await run(
				real.npx,
				["-y", CLI, "login", "--agent", CLI_AGENT, ...site],
				() => undefined,
				12 * 60_000,
			);
			t.commands.push(`npx -y ${CLI} login --agent '${CLI_AGENT}' → exit ${code}`);
			if (code === 0) {
				let out = "";
				t.error = undefined;
				const read = await run(
					real.npx,
					["-y", CLI, "call", "list_canvases", '{"limit": 5}'],
					(line) => {
						out += `${line}\n`;
					},
					3 * 60_000,
				);
				t.commands.push(`npx -y ${CLI} call list_canvases → exit ${read}`);
				if (isCanvasList(out)) t.firstReadMs = Date.now() - started;
				else t.lastText = shorten(out, 300);
			}
		}
		// The pages it opened may still be answering.
		watch();
		await Promise.all(answering);
		report.signedIn = existsSync(join(dir, "flowith-home", "canvas-session.json"));
		report.firstReadMs = t.firstReadMs;
		report.commands = t.commands.slice(-12);
		report.lastText = t.lastText;
		report.costUsd = t.costUsd;
		report.error = t.error;
		const setupLog = join(dir, "setup.log");
		if (existsSync(setupLog))
			report.setup.push(
				...readFileSync(setupLog, "utf8")
					.trim()
					.split("\n")
					.filter((l) => l.includes("-> exit"))
					.map((l) => l.split("\t")[1] ?? l),
			);
		report.consents.sort((a, z) => a.openedMs - z.openedMs);
		const cli = report.consents.find((c) => c.by === "cli" && c.outcome === "connected");
		if (cli) report.allowedBy = cli.card ? "click" : "no click";
		report.missed = missedStep(report, hostStarted);
		report.ok = !report.missed;
	} catch (e) {
		report.error = (e as Error).message;
		report.missed ??= missedStep(report, hostStarted);
	} finally {
		report.ms = Date.now() - started;
		// The CLI's own logout ends its sign-in and forgets the agent (flo-workers /user/agent-session/end).
		if (existsSync(join(dir, "flowith-home", "canvas-session.json"))) {
			const code = await new Promise<number | null>((resolve) => {
				const c = spawn(real.npx, ["-y", CLI, "logout"], { env: hostEnv(dir), stdio: "ignore" });
				c.on("exit", resolve);
				c.on("error", () => resolve(null));
			});
			report.cleanup.push(`cw logout → exit ${code}`);
		}
		await endSessionsSince(b, issuer, started - 5_000, report);
		const transcript = join(dir, "transcript.jsonl");
		if (existsSync(transcript)) {
			mkdirSync(opts.out, { recursive: true, mode: 0o700 });
			report.transcript = join(
				opts.out,
				`transcript-${host}-${new Date(started).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}.jsonl`,
			);
			writeFileSync(report.transcript, readFileSync(transcript), { mode: 0o600 });
		}
		if (host !== "cli" && !hadSetup && hostSetup(host)) {
			report.leaked = `Flowith landed in this computer's own ${host} setup; ${undoHostSetup(host, real)}`;
			report.cleanup.push(report.leaked);
		}
		rmSync(dir, { recursive: true, force: true });
	}
	return report;
}

/** Ends the account's agent sign-ins that this host's run opened (the host's own connection too). */
async function endSessionsSince(b: Browser, issuer: string, since: number, report: HostReport) {
	const auth = { authorization: `Bearer ${b.session.access_token}` };
	const listed = await http(`${issuer}/user/agent-sessions`, { headers: auth }).catch(() => null);
	const sessions = (
		(listed?.data as { sessions?: { sessionId: string; createdAt?: string }[] })?.sessions ?? []
	).filter((s) => s.createdAt && Date.parse(s.createdAt) >= since);
	if (!sessions.length) return;
	const ended = await http(`${issuer}/user/agent-session/end`, {
		method: "POST",
		headers: auth,
		json: { sessionIds: sessions.slice(0, 20).map((s) => s.sessionId) },
	}).catch(() => null);
	report.cleanup.push(`ended ${sessions.length} agent sign-in(s) → ${ended?.status ?? "no answer"}`);
}

export async function run(opts: Options): Promise<RunReport> {
	const started = Date.now();
	const report: RunReport = {
		ok: false,
		target: opts.target,
		startedAt: new Date(started).toISOString(),
		ms: 0,
		hosts: [],
	};
	const real = { claude: which("claude"), codex: which("codex"), npx: which("npx") };
	let b: Browser | undefined;
	try {
		if (process.platform !== "darwin") throw new Error("the host canary runs on macOS (sandbox-exec)");
		const { email, password } = readAccount(readFileSync(opts.accountFile, "utf8"), opts.email);
		b = await signIn(email, password);
		for (const host of opts.hosts) {
			if ((host === "claude" && !real.claude) || (host === "codex" && !real.codex) || !real.npx) {
				report.hosts.push({
					host,
					ok: false,
					missed: "host started",
					error: `${host === "cli" ? "npx" : host} isn't installed here`,
					ms: 0,
					consents: [],
					signedIn: false,
					commands: [],
					setup: [],
					cleanup: [],
				});
				continue;
			}
			report.hosts.push(await runHost(host, opts, b, real));
		}
		report.ok = report.hosts.length > 0 && report.hosts.every((h) => h.ok);
	} catch (e) {
		report.error = (e as Error).message;
	} finally {
		if (b) {
			await http(`${SUPABASE_URL}/auth/v1/logout?scope=local`, {
				method: "POST",
				headers: { apikey: SUPABASE_KEY, authorization: `Bearer ${b.session.access_token}` },
			}).catch(() => null);
			await b.browser.close().catch(() => undefined);
		}
		report.ms = Date.now() - started;
	}
	return report;
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	const report = await run(opts);
	mkdirSync(opts.out, { recursive: true, mode: 0o700 });
	const stamp = report.startedAt.slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
	const file = join(opts.out, `hosts-${stamp}.json`);
	writeFileSync(file, JSON.stringify(report, null, 2), { mode: 0o600 });
	const history = join(opts.out, "hosts-history.jsonl");
	appendFileSync(history, `${JSON.stringify(report)}\n`, { mode: 0o600 });
	chmodSync(history, 0o600);
	// Keep the reports and transcripts of the last 60 days.
	const cutoff = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10).replace(/-/g, "");
	const old = readdirSync(opts.out).filter((f) => {
		const day = f.match(/^(?:hosts|transcript-[a-z]+)-(\d{8})-\d{6}\.jsonl?$/)?.[1];
		return day !== undefined && day < cutoff;
	});
	for (const f of old) rmSync(join(opts.out, f), { force: true });
	if (opts.json) console.log(JSON.stringify(report));
	console.log(summaryLine(report));
	console.log(`report: ${file}`);
	process.exitCode = report.ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
