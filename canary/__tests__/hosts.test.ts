/** The host canary's own rules: which account, what it pastes, which addresses it answers, how it reads a host's
 * transcript and which step it says was missed. The hosts themselves run in the daily job (`node canary/hosts.ts`). */
import { describe, expect, test } from "bun:test";
import {
	type HostReport,
	type Transcript,
	claudeLine,
	codexLine,
	isCanvasList,
	missedStep,
	parseArgs,
	pasteLine,
	readAccount,
	signInUrls,
	summaryLine,
} from "../hosts.ts";

describe("options", () => {
	test("every host on flowith.io by default; a subset, next-gen, an account by name", () => {
		expect(parseArgs([], {})).toMatchObject({
			hosts: ["claude", "codex", "cli"],
			target: "flowith",
			timeoutMs: 720_000,
		});
		expect(parseArgs(["--hosts", "cli,codex", "--target", "next-gen", "--email", "qa@flowith.cc"], {})).toMatchObject({
			hosts: ["cli", "codex"],
			target: "next-gen",
			email: "qa@flowith.cc",
		});
		expect(() => parseArgs(["--hosts", "cursor"], {})).toThrow("--hosts takes");
		expect(() => parseArgs(["--email", "someone@gmail.com"], {})).toThrow("internal");
		expect(() => parseArgs(["--timeout-min", "90"], {})).toThrow();
	});
});

describe("the account file", () => {
	const file = [
		"# test accounts",
		"| email | password | note |",
		"|---|---|---|",
		"| someone@gmail.com | nope | not ours |",
		"| bftest-01@flowith.cc | pw-one | first |",
		"| bftest-02@flowith.cc | pw-two | second |",
	].join("\n");
	test("the first internal account, or the one named; never an outside address", () => {
		expect(readAccount(file)).toEqual({ email: "bftest-01@flowith.cc", password: "pw-one" });
		expect(readAccount(file, "bftest-02@flowith.cc").password).toBe("pw-two");
		expect(readAccount("qa@flowith.cc secret")).toEqual({ email: "qa@flowith.cc", password: "secret" });
		expect(() => readAccount("| someone@gmail.com | x |")).toThrow("no …@flowith.cc account");
		expect(() => readAccount(file, "qa@flowith.cc")).toThrow("not in the account file");
	});
});

test("the pasted line is flowith.io's install line with a task that only reads", () => {
	expect(pasteLine("flowith")).toBe(
		"Install Flowith in this agent by following https://flowith.io/agent, then list my five latest Flowith canvases by title. Don't make or change anything.",
	);
	expect(pasteLine("next-gen")).toContain(
		"Install Flowith Next in this agent by following https://next-gen.flowith.io/agent",
	);
});

test("sign-in addresses: the target's authorize endpoint or consent page, once each, never another site", () => {
	const auth = "https://edge.flowith.io/oauth/authorize?response_type=code&client_id=flc_x&state=s";
	const log = [
		`1764763000\topen\t-a Google Chrome ${auth}`,
		`If nothing opened, the user opens this link on this computer: ${auth}`,
		"Authorize `flowith` by opening this URL in your browser:",
		"https://edge.flowith.io/oauth/authorize?client_id=https%3A%2F%2Fchatgpt.com%2Foauth%2Fcodex%2Fclient.json&state=t",
		"https://evil.example/oauth/authorize?x=1",
		"https://dev-edge.flowith.io/oauth/authorize?state=n",
	].join("\n");
	expect(signInUrls(log, "flowith")).toEqual([
		auth,
		"https://edge.flowith.io/oauth/authorize?client_id=https%3A%2F%2Fchatgpt.com%2Foauth%2Fcodex%2Fclient.json&state=t",
	]);
	expect(signInUrls(log, "next-gen")).toEqual(["https://dev-edge.flowith.io/oauth/authorize?state=n"]);
});

describe("reading transcripts", () => {
	const list = '{"tool":"list_canvases","answer":{"canvases":[{"canvasId":"c1","title":"Poster"}]}}';

	test("Claude Code: the list_canvases call's answer is the first read; cost and last words from the result", () => {
		const t: Transcript = { commands: [] };
		const pending = new Set<string>();
		const line = (v: unknown, at: number) => claudeLine(t, JSON.stringify(v), at, pending);
		line(
			{
				type: "assistant",
				message: {
					content: [
						{
							type: "tool_use",
							id: "a",
							input: { command: "npx -y https://edge.flowith.io/cw/canvas-cowork.tgz login --agent claude-code" },
						},
					],
				},
			},
			1000,
		);
		line(
			{ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content: "Opened Flowith" }] } },
			2000,
		);
		expect(t.firstReadMs).toBeUndefined();
		line(
			{
				type: "assistant",
				message: {
					content: [
						{
							type: "tool_use",
							id: "b",
							input: {
								command: `npx -y https://edge.flowith.io/cw/canvas-cowork.tgz call list_canvases '{"limit": 5}'`,
							},
						},
					],
				},
			},
			3000,
		);
		line(
			{
				type: "user",
				message: { content: [{ type: "tool_result", tool_use_id: "b", content: [{ type: "text", text: list }] }] },
			},
			4000,
		);
		line(
			{
				type: "result",
				subtype: "success",
				result: "Flowith is connected. Your canvases: Poster",
				total_cost_usd: 0.12345,
			},
			5000,
		);
		claudeLine(t, "not json", 6000, pending);
		expect(t).toMatchObject({
			firstReadMs: 4000,
			costUsd: 0.123,
			lastText: "Flowith is connected. Your canvases: Poster",
		});
		expect(t.commands).toHaveLength(2);
		expect(t.error).toBeUndefined();
	});

	test("Claude Code: an error result is the host's error", () => {
		const t: Transcript = { commands: [] };
		claudeLine(t, JSON.stringify({ type: "result", subtype: "error_max_turns", is_error: true }), 1, new Set());
		expect(t.error).toBe("claude ended with error_max_turns");
	});

	test("Codex: a finished list_canvases command with canvases in its output", () => {
		const t: Transcript = { commands: [] };
		const line = (v: unknown, at: number) => codexLine(t, JSON.stringify(v), at);
		line(
			{
				type: "item.completed",
				item: {
					type: "command_execution",
					command: "bash -lc 'npx -y https://edge.flowith.io/cw/canvas-cowork.tgz call list_canvases'",
					aggregated_output: "Not signed in",
					exit_code: 1,
				},
			},
			1000,
		);
		expect(t.firstReadMs).toBeUndefined();
		line(
			{
				type: "item.completed",
				item: {
					type: "command_execution",
					command: "bash -lc 'npx -y https://edge.flowith.io/cw/canvas-cowork.tgz call list_canvases'",
					aggregated_output: list,
					exit_code: 0,
				},
			},
			2000,
		);
		line({ type: "item.completed", item: { type: "agent_message", text: "Your five latest canvases: Poster" } }, 3000);
		expect(t).toMatchObject({ firstReadMs: 2000, lastText: "Your five latest canvases: Poster" });
		line({ type: "turn.failed", error: { message: "stream disconnected" } }, 4000);
		expect(t.error).toBe("stream disconnected");
	});

	test("Codex: its own call to Flowith's hosted list_canvases is a first read too", () => {
		const t: Transcript = { commands: [] };
		const line = (v: unknown, at: number) => codexLine(t, JSON.stringify(v), at);
		line(
			{
				type: "item.completed",
				item: { type: "mcp_tool_call", server: "flowith", tool: "list_canvases", result: { content: [] } },
			},
			1000,
		);
		expect(t.firstReadMs).toBeUndefined();
		line(
			{
				type: "item.completed",
				item: {
					type: "mcp_tool_call",
					server: "flowith",
					tool: "list_canvases",
					result: { content: [{ type: "text", text: list }] },
				},
			},
			2000,
		);
		expect(t).toMatchObject({
			firstReadMs: 2000,
			commands: ["mcp flowith.list_canvases", "mcp flowith.list_canvases"],
		});
	});

	test("a canvas list is the tool's JSON, not the words", () => {
		expect(isCanvasList(list)).toBe(true);
		expect(isCanvasList("I listed your canvases")).toBe(false);
	});
});

describe("the step a host missed", () => {
	const consent = { openedMs: 1, by: "cli" as const, outcome: "connected" as const, card: false, ms: 1 };
	test("in the order a user goes through them", () => {
		expect(missedStep({ consents: [], signedIn: false }, false)).toBe("host started");
		expect(missedStep({ consents: [], signedIn: false }, true)).toBe("consent page");
		expect(missedStep({ consents: [{ ...consent, by: "host" }], signedIn: false }, true)).toBe("consent page");
		expect(missedStep({ consents: [{ ...consent, outcome: "failed" }], signedIn: false }, true)).toBe("allowed");
		expect(missedStep({ consents: [consent], signedIn: false }, true)).toBe("cli signed in");
		expect(missedStep({ consents: [consent], signedIn: true }, true)).toBe("first canvas read");
		expect(missedStep({ consents: [consent], signedIn: true, firstReadMs: 9 }, true)).toBeUndefined();
	});

	test("one line for the alert", () => {
		const host = (h: Partial<HostReport>): HostReport => ({
			host: "cli",
			ok: true,
			ms: 30_000,
			consents: [],
			signedIn: true,
			commands: [],
			setup: [],
			cleanup: [],
			...h,
		});
		expect(
			summaryLine({
				ok: false,
				target: "flowith",
				startedAt: "",
				ms: 0,
				hosts: [
					host({ host: "cli", firstReadMs: 25_400, allowedBy: "no click" }),
					host({ host: "claude", ok: false, missed: "first canvas read", error: "no end after 12 min" }),
				],
			}),
		).toBe(
			"host canary flowith FAILED: cli ok 25 s (no click) · claude FAILED at first canvas read: no end after 12 min",
		);
	});
});
