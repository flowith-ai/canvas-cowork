/**
 * The real CLI run against a stand-in Flowith (fake-flowith.ts): dry runs change nothing, retry never sends a card
 * twice, a lost answer leaves the card alone, charges are tied to their own attempts, and logout ends the sign-in.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SELECTION_SCRIPT, tidyScript } from "../lib/live.ts";
import { CONV, approveLogin, cliCommand, fakeFlowith, ids, precharge } from "./fake-flowith.ts";

const ref = (id: string) => id.slice(0, 8);
const fakes: Array<{ stop: () => void }> = [];
const fake = (...args: Parameters<typeof fakeFlowith>) => {
	const f = fakeFlowith(...args);
	fakes.push(f);
	return f;
};
afterAll(() => {
	for (const f of fakes) f.stop();
});

describe("a multi-stage canvas workflow", () => {
	test("starts on an empty canvas and preserves references through notes, frames, edits and clips", async () => {
		const f = fake({ team: true, cardFolder: true });
		f.rows.length = 0;
		const created = await f.run("new", "Rainy Café");
		const url = created.json.url;
		expect(created.json.title).toBe("Rainy Café");
		expect(created.json.browserHandoff).toEqual({ url, preferredMode: "codex-internal-browser" });
		expect((await f.run("look", "--canvas", url)).json.cards).toEqual([]);
		const note = (
			await f.run("note", "A yellow cup. Blue-hour rain. Three shots.", "--title", "Creative brief", "--canvas", url)
		).json.cards[0];
		const plan = (await f.run("text", "Write a shot list", "--ref", note.ref, "--title", "Shot list", "--timeout", "1"))
			.json.cards[0];
		expect(plan.text).toBe("an answer");
		const hero = (await f.run("image", "Yellow cup on a rainy window ledge", "--title", "Hero", "--timeout", "1")).json
			.cards[0];
		const frames = (
			await f.run(
				"image",
				"Wide shot of @image1",
				"Close-up of @image1",
				"--ref",
				hero.ref,
				"--group",
				"Storyboard",
				"--timeout",
				"1",
			)
		).json;
		expect(frames.cards.map((card: { status: string }) => card.status)).toEqual(["finished", "finished"]);
		const edit = (await f.run("edit", frames.cards[1].ref, "Keep the cup; soften the reflections", "--timeout", "1"))
			.json.cards[0];
		const video = (await f.run("video", "Slow push-in", "--first", edit.ref, "--timeout", "1")).json.cards[0];
		expect(video.status).toBe("finished");
		const all = (await f.run("look")).json.cards;
		const byId = new Map<string, { references?: string[]; madeFrom?: string[]; title?: string }>(
			all.map((card: { id: string }) => [card.id, card]),
		);
		expect(byId.get(plan.id)?.references).toEqual([note.id]);
		expect(byId.get(frames.cards[0].id)?.references).toEqual([hero.id]);
		expect(byId.get(edit.id)?.madeFrom).toEqual([frames.cards[1].id]);
		expect(byId.get(video.id)?.madeFrom).toEqual([edit.id]);
		f.rows.reverse();
		expect((await f.run("look", "Storyboard")).json.cards.map((card: { ref: string }) => card.ref)).toEqual([
			frames.group,
			...frames.cards.map((card: { ref: string }) => card.ref),
		]);
		expect((await f.run("look", "--kind", "group")).json.cards.map((card: { ref: string }) => card.ref)).toEqual([
			frames.group,
		]);
		expect(
			(await f.run("look", "--kind", "group", "--by", "claude-code")).json.cards.map(
				(card: { ref: string }) => card.ref,
			),
		).toEqual([frames.group]);
	}, 10_000);

	test("finds cards beyond the first page", async () => {
		const f = fake();
		const sample = f.rows[0]!;
		for (let i = 0; i < 510; i++) f.rows.push({ ...sample, id: crypto.randomUUID(), data: { name: `Board ${i}` } });
		const result = await f.run("look", "Board 509", "--kind", "group");
		expect(result.json.cards.map((card: { title: string }) => card.title)).toEqual(["Board 509"]);
	});

	test("rejects a link to a different environment and unsupported flags before writes", async () => {
		const f = fake();
		const wrongSite = `https://beta.flowith.io/conv/${CONV}`;
		expect((await f.run("note", "planned note", "--canvas", wrongSite)).json.error).toBe("CANVAS_SITE_MISMATCH");
		expect((await f.run("image", "cup", "--ration", "16:9")).json.message).toContain("does not accept --ration");
		expect((await f.run("video", "cup", "--duration")).json.message).toContain("--duration requires a value");
		expect(f.writes()).toEqual([]);
	});

	test("reports a deleted card while waiting, including when no cards remain", async () => {
		const f = fake({
			afterNodeRead: async () => {
				Object.assign(f.rows.find((row) => row.id === ids.running)!, { is_delete: true });
			},
		});
		const result = await f.run("wait", ref(ids.running), "--timeout", "1");
		expect(result.code).toBe(1);
		expect(result.json.cards[0]).toMatchObject({ id: ids.running, status: "removed" });
	});
});

/** The environment of an agent on a computer with a browser of its own (no SSH, a display). */
const desktop = (f: ReturnType<typeof fake>, extra: Record<string, string> = {}) => {
	const env: Record<string, string | undefined> = {
		...process.env,
		FLOWITH_HOME: f.home,
		FLOWITH_SUPABASE_URL: f.origin,
		FLOWITH_SUPABASE_KEY: "k",
		FLOWITH_WORKER_URL: f.origin,
		FLOWITH_MCP_URL: `${f.origin}/mcp`,
		FLOWITH_AGENT: "claude-code",
		DISPLAY: ":0",
		...extra,
	};
	for (const name of ["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY", "FLOWITH_URL"]) if (!(name in extra)) delete env[name];
	return env as Record<string, string>;
};

/** Starts `login` and reads its instructions until the consent link: the link and the running process. */
async function startLogin(f: ReturnType<typeof fake>, env: Record<string, string>, ...args: string[]) {
	const proc = Bun.spawn(cliCommand("login", "--site", f.origin, "--no-open", "--json", "--quiet", ...args), {
		env,
		stdout: "pipe",
		stderr: "pipe",
	});
	const reader = proc.stderr.pipeThrough(new TextDecoderStream()).getReader();
	let instructions = "";
	for (;;) {
		const next = await reader.read();
		if (next.done) throw new Error(`Login exited before showing a link: ${instructions}`);
		instructions += next.value;
		const link = instructions
			.split("\n")
			.slice(0, -1)
			.map((line) => line.slice(line.indexOf("http")))
			.find((line) => line.startsWith(`${f.origin}/`));
		if (link) return { proc, link: new URL(link), instructions };
	}
}

describe("signing in through the consent card (OAuth)", () => {
	test("opens the consent card, comes back on 127.0.0.1 and keeps the agent's own sign-in", async () => {
		const f = fake();
		const { proc, link, instructions } = await startLogin(f, desktop(f));
		try {
			expect(link.pathname).toBe("/oauth/authorize");
			expect(instructions).toContain("click Allow");
			expect(instructions).not.toContain("type this code");
			const q = link.searchParams;
			expect(q.get("client_id")).toBe("flc_test");
			expect(q.get("response_type")).toBe("code");
			expect(q.get("code_challenge_method")).toBe("S256");
			expect(q.get("resource")).toBe(`${f.origin}/mcp`);
			const redirect = new URL(q.get("redirect_uri")!);
			expect(redirect.hostname).toBe("127.0.0.1");
			expect(redirect.pathname).toBe("/callback");
			// Registered under the agent's own name, for any port on loopback.
			const registered = f.requests.find((r) => r.path === "/oauth/register")!.body as Record<string, unknown>;
			expect(registered).toMatchObject({ client_name: "Claude Code", redirect_uris: ["http://127.0.0.1/callback"] });
			// What the consent page does on Allow: the browser goes to the redirect URI with the code.
			redirect.search = new URLSearchParams({ code: "good-code", state: q.get("state")!, iss: f.origin }).toString();
			const landing = await fetch(redirect, { headers: { "Accept-Language": "zh-CN,zh;q=0.9" } });
			expect(landing.status).toBe(200);
			expect(await landing.text()).toContain("Claude Code 已连接");
			const result = JSON.parse(await new Response(proc.stdout).text());
			expect(result).toMatchObject({ loggedIn: true, site: f.origin, signedInWith: "browser" });
			expect(await proc.exited).toBe(0);
			// PKCE: the verifier sent with the code is the one the challenge was made from.
			const token = new URLSearchParams(String(f.requests.find((r) => r.path === "/oauth/token")!.body));
			const challenge = new Bun.CryptoHasher("sha256").update(token.get("code_verifier")!).digest("base64url");
			expect(challenge).toBe(q.get("code_challenge")!);
			expect(token.get("redirect_uri")).toBe(q.get("redirect_uri"));
			const session = JSON.parse(readFileSync(join(f.home, "canvas-session.json"), "utf8"));
			expect(session).toMatchObject({ refreshToken: "r-oauth", oauthClientId: "flc_test", workerURL: f.origin });
			expect(session.agentKey).toBeUndefined();
		} finally {
			if (proc.exitCode === null) proc.kill();
		}
	});

	test("an answer for another request, or a declined card, signs nothing in", async () => {
		for (const [answer, code] of [
			[{ code: "good-code", state: "not-this-one" }, "LOGIN_DENIED"],
			[{ error: "access_denied" }, "LOGIN_DENIED"],
		] as const) {
			const f = fake();
			const before = readFileSync(join(f.home, "canvas-session.json"), "utf8");
			const { proc, link } = await startLogin(f, desktop(f));
			try {
				const redirect = new URL(link.searchParams.get("redirect_uri")!);
				const params: Record<string, string> = { ...answer };
				if (!("state" in answer)) params.state = link.searchParams.get("state")!;
				redirect.search = new URLSearchParams(params).toString();
				const landing = await (await fetch(redirect)).text();
				if ("error" in answer) expect(landing).toContain("Not connected");
				expect(JSON.parse(await new Response(proc.stdout).text())).toMatchObject({ error: code });
				expect(await proc.exited).toBe(1);
				expect(f.requests.some((r) => r.path === "/oauth/token")).toBe(false);
				expect(readFileSync(join(f.home, "canvas-session.json"), "utf8")).toBe(before);
			} finally {
				if (proc.exitCode === null) proc.kill();
			}
		}
	});

	test("a browser on another computer (SSH) gets the link and the code instead", async () => {
		const f = fake();
		const { proc, link, instructions } = await startLogin(
			f,
			desktop(f, { SSH_CONNECTION: "10.0.0.2 50000 10.0.0.1 22" }),
		);
		proc.kill();
		expect(link.pathname).toBe("/blank");
		expect(link.searchParams.get("cli_code")).toMatch(/^[A-Z2-9]{24}$/);
		expect(instructions).toContain("type this code");
		expect(f.requests.some((r) => r.path.startsWith("/oauth/"))).toBe(false);
	});
});

describe("Flowith's hosted tools from the shell", () => {
	const hosted = (f: ReturnType<typeof fake>) => ({ FLOWITH_MCP_URL: `${f.origin}/mcp` });

	test("tools lists what the server tells every agent first, and each tool's input", async () => {
		const f = fake();
		const listed = await f.runWith({ env: hosted(f) }, "tools");
		expect(listed.code).toBe(0);
		expect(listed.json.instructions).toBe("Flowith is the user's canvas (stand-in).");
		expect(listed.json.tools.map((t: { name: string }) => t.name)).toEqual([
			"list_canvases",
			"generate_image",
			"card_tool",
		]);
		expect(listed.json.tools[0]).toMatchObject({ readOnly: true });
		const one = await f.runWith({ env: hosted(f) }, "tools", "generate_image");
		expect(one.json.tools).toHaveLength(1);
		expect(one.json.instructions).toBeUndefined();
		expect((await f.runWith({ env: hosted(f) }, "tools", "nope")).json.error).toBe("NOT_FOUND");
		// Sent as this agent, from the CLI.
		const init = f.requests.find((r) => r.path === "/mcp" && (r.body as any)?.method === "initialize")!.body as any;
		expect(init.params.clientInfo.name).toBe("Claude Code");
	});

	test("call runs one tool with its JSON arguments and answers as the tool answers", async () => {
		const f = fake({
			mcpCall: (name, args) => ({
				sse: true,
				content: [{ type: "text", text: JSON.stringify({ status: "done", name, args }) }],
			}),
		});
		const called = await f.runWith({ env: hosted(f) }, "call", "generate_image", '{"prompt":"an autumn latte"}');
		expect(called.code).toBe(0);
		expect(called.json).toEqual({
			tool: "generate_image",
			answer: { status: "done", name: "generate_image", args: { prompt: "an autumn latte" } },
		});
		expect((await f.runWith({ env: hosted(f) }, "call", "generate_image", "not json")).json.error).toBe(
			"INVALID_PARAM",
		);
	});

	test("an access token that expired meanwhile is renewed once and the call sent again", async () => {
		const f = fake({ mcpExpired: 1 });
		const called = await f.runWith({ env: hosted(f) }, "call", "list_canvases");
		expect(called.json.answer).toMatchObject({ status: "done", tool: "list_canvases" });
		expect(f.requests.filter((r) => r.path.startsWith("/auth/v1/token"))).toHaveLength(1);
	});

	/** The fake's session made a browser (OAuth) sign-in, with the refresh token `refreshToken`. */
	const browserSignIn = (f: ReturnType<typeof fake>, refreshToken: string) => {
		const path = join(f.home, "canvas-session.json");
		const session = JSON.parse(readFileSync(path, "utf8"));
		delete session.agentKey;
		delete session.botSessionId;
		writeFileSync(path, JSON.stringify({ ...session, refreshToken, oauthClientId: "flc_test" }));
		return path;
	};

	test("a browser sign-in renews at Flowith's OAuth server as the client it was issued to, never at Supabase", async () => {
		const f = fake({ mcpExpired: 1 });
		const path = browserSignIn(f, "r-oauth");
		const called = await f.runWith({ env: hosted(f) }, "call", "list_canvases");
		expect(called.json.answer).toMatchObject({ status: "done", tool: "list_canvases" });
		const renewals = f.requests.filter((r) => r.path === "/oauth/token");
		expect(renewals).toHaveLength(1);
		expect(Object.fromEntries(new URLSearchParams(String(renewals[0]!.body)))).toEqual({
			grant_type: "refresh_token",
			refresh_token: "r-oauth",
			client_id: "flc_test",
		});
		expect(f.requests.some((r) => r.path.startsWith("/auth/v1/token"))).toBe(false);
		expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({
			refreshToken: "r-oauth-2",
			oauthClientId: "flc_test",
		});
	});

	test("a browser sign-in the OAuth server won't renew asks for `login` and keeps no refresh token", async () => {
		const f = fake({ mcpExpired: 1 });
		const path = browserSignIn(f, "r-ended");
		const called = await f.runWith({ env: hosted(f) }, "call", "list_canvases");
		expect(called.code).toBe(1);
		expect(called.json.error).toBe("NOT_LOGGED_IN");
		expect(called.json.message).toContain("Run `login` again");
		expect(JSON.parse(readFileSync(path, "utf8")).refreshToken).toBeUndefined();
		expect(f.requests.some((r) => r.path.startsWith("/auth/v1/token"))).toBe(false);
	});

	test("a tool's refusal exits 1 with its words; pictures it shows are saved as files", async () => {
		const f = fake({
			mcpCall: (name) =>
				name === "list_canvases"
					? { content: [{ type: "text", text: "Out of credits." }], isError: true }
					: {
							content: [
								{ type: "text", text: "{}" },
								{ type: "image", data: Buffer.from("png").toString("base64"), mimeType: "image/png" },
							],
						},
		});
		const refused = await f.runWith({ env: hosted(f) }, "call", "list_canvases");
		expect(refused.code).toBe(1);
		expect(refused.json).toMatchObject({ isError: true, answer: "Out of credits." });
		const seen = await f.runWith({ env: hosted(f) }, "call", "generate_image", "{}");
		expect(readFileSync(seen.json.pictures[0], "utf8")).toBe("png");
	});

	test("an OAuth login's canvas operations go through the hosted tool of the same name", async () => {
		const f = fake();
		const sessionPath = join(f.home, "canvas-session.json");
		const session = JSON.parse(readFileSync(sessionPath, "utf8"));
		delete session.agentKey;
		delete session.botSessionId;
		session.oauthClientId = "flc_test";
		writeFileSync(sessionPath, JSON.stringify(session));
		const split = await f.runWith({ env: hosted(f) }, "split", ref(ids.image), "--rows", "2", "--cols", "2");
		expect(split.code).toBe(0);
		expect(split.json).toMatchObject({
			canvas: CONV,
			tool: "card_tool",
			answer: { status: "done", tool: "card_tool" },
		});
		expect(split.json.answer.arguments).toMatchObject({ canvasId: CONV, tool: "split", rows: 2, cols: 2 });
		const focus = await f.runWith({ env: hosted(f) }, "focus", ref(ids.image));
		expect(focus.json).toMatchObject({
			tool: "show_user",
			answer: { arguments: { canvasId: CONV, nodeIds: [ids.image] } },
		});
		const selection = await f.runWith({ env: hosted(f) }, "selection");
		expect(selection.json).toMatchObject({ tool: "read_selection", answer: { arguments: { canvasId: CONV } } });
		// Nothing went to the browser's sealed channel.
		expect(f.requests.some((r) => r.path.startsWith("/realtime"))).toBe(false);
	});
});

describe("working with the open canvas", () => {
	test("hands off the exact canvas URL without changing the active canvas", async () => {
		const f = fake();
		const sessionPath = join(f.home, "canvas-session.json");
		const session = JSON.parse(readFileSync(sessionPath, "utf8"));
		delete session.canvas;
		writeFileSync(sessionPath, JSON.stringify(session));
		const url = `${f.origin}/conv/${CONV}`;
		const result = await f.run("open", "--handoff", "--canvas", `${url}?panel=chat#frame`);
		expect(result.code).toBe(0);
		expect(result.json).toMatchObject({
			canvas: CONV,
			url,
			browserHandoff: { url, preferredMode: "codex-internal-browser" },
		});
		expect((await f.run("whoami")).json.canvas).toBeNull();
		expect((await f.run("open", "--handoff", "--canvas", `https://beta.flowith.io/conv/${CONV}`)).json.error).toBe(
			"CANVAS_SITE_MISMATCH",
		);
		expect(f.writes()).toEqual([]);
	});

	test("login with a code opens the canvas app and keeps consent instructions visible in JSON mode", async () => {
		const f = fake();
		const proc = Bun.spawn(cliCommand("login", "--code", "--site", f.origin, "--no-open", "--json", "--quiet"), {
			env: { ...process.env, FLOWITH_HOME: f.home, FLOWITH_SUPABASE_URL: f.origin, FLOWITH_SUPABASE_KEY: "k" },
			stdout: "pipe",
			stderr: "pipe",
		});
		try {
			const reader = proc.stderr.pipeThrough(new TextDecoderStream()).getReader();
			let instructions = "";
			let link: string | undefined;
			while (!link) {
				const next = await reader.read();
				if (next.done) throw new Error("Login exited before showing consent instructions.");
				instructions += next.value;
				link = instructions
					.split("\n")
					.slice(0, -1)
					.find((line) => line.startsWith(`${f.origin}/`));
			}
			const url = new URL(link);
			expect(url.pathname).toBe("/blank");
			// Only the relay: no local socket for the page to find.
			expect(url.searchParams.has("cli_port")).toBe(false);
			expect(url.searchParams.get("cli_code")).toMatch(/^[A-Z2-9]{24}$/);
			expect(instructions).toContain("type this code");
			// The page's Allow, over the stand-in Realtime: sealed to the CLI's key, and the CLI proves it opened it.
			const session = JSON.parse(readFileSync(join(f.home, "canvas-session.json"), "utf8"));
			expect(await approveLogin(f.origin, link, session)).toBe(true);
			expect(JSON.parse(await new Response(proc.stdout).text())).toMatchObject({ loggedIn: true, site: f.origin });
			expect(await proc.exited).toBe(0);
		} finally {
			if (proc.exitCode === null) proc.kill();
		}
	});

	test("reads the user's selection and focuses the same cards by ref", async () => {
		const received: Record<string, unknown>[] = [];
		const f = fake({
			browser: (command) => {
				received.push(command);
				return {
					ack: true,
					result:
						command.operation === "layoutCanvas"
							? { ok: true, changedNodeIds: [], data: { moved: 0, printed: [ids.image] } }
							: { ok: true, nodeIds: command.nodeIds },
				};
			},
		});
		const selected = (await f.run("selection")).json.cards;
		expect(selected).toEqual([{ id: ids.image, ref: ref(ids.image), title: "Cat", kind: "image", status: "finished" }]);
		const focused = (await f.run("focus", selected[0].ref)).json;
		expect(focused.cards[0]).toMatchObject({ ref: ref(ids.image), status: "finished" });
		expect(received[1]).toMatchObject({ operation: "focusCanvasNodes", conversationId: CONV, nodeIds: [ids.image] });
		const group = (await f.run("focus", ref(ids.group))).json.cards[0];
		expect(group).toMatchObject({ ref: ref(ids.group), kind: "group", status: "finished" });
		expect(f.writes()).toEqual([]);
	});

	test("reads the selection with a layout script that only prints it, in the order printed", async () => {
		const unsaved = crypto.randomUUID();
		const sent: Record<string, unknown>[] = [];
		const f = fake({
			browser: (command) => {
				sent.push(command);
				// print() packs one id per line into strings of up to 500 characters.
				return {
					result: { ok: true, changedNodeIds: [], data: { moved: 0, printed: [`${ids.text}\n${ids.image}`, unsaved] } },
				};
			},
		});
		const result = await f.run("selection");
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({ operation: "layoutCanvas", script: SELECTION_SCRIPT });
		expect(sent[0]).not.toHaveProperty("selectionOnly");
		expect(result.json.cards.map((card: { id: string }) => card.id)).toEqual([ids.text, ids.image, unsaved]);
		expect(result.json.cards[2]).toMatchObject({ status: "unsaved" });
		expect(f.writes()).toEqual([]);
	});

	test("reads the selection the old way from a canvas that predates layoutCanvas", async () => {
		const sent: string[] = [];
		const f = fake({
			browser: (command) => {
				sent.push(String(command.operation));
				return command.operation === "layoutCanvas"
					? { ack: true, result: { ok: false, error: "Invalid input" } }
					: { ack: true, result: { ok: true, nodeIds: [ids.image] } };
			},
		});
		const result = await f.run("selection");
		expect(sent).toEqual(["layoutCanvas", "getCanvasLayout"]);
		expect(result.json.cards.map((card: { id: string }) => card.id)).toEqual([ids.image]);
	});

	test("a busy canvas's answer to the selection read is reported, not asked again the old way", async () => {
		const sent: string[] = [];
		const busy =
			"The canvas is busy with breakdownVideo (for codex) since 2026-11-24T10:00:00.000Z; this command waited 480 s and was not run. Try it again once that operation has finished.";
		const f = fake({
			browser: (command) => {
				sent.push(String(command.operation));
				return { ack: true, result: { ok: false, error: busy } };
			},
		});
		const result = await f.run("selection");
		expect(sent).toEqual(["layoutCanvas"]);
		expect(result.json).toMatchObject({ error: "CANVAS_ERROR", message: busy });
	});

	test("tidy runs the canvas's Organize, or lays out the named cards, as layout scripts", async () => {
		const sent: Record<string, unknown>[] = [];
		const f = fake({
			browser: (command) => {
				sent.push(command);
				return { ack: true, result: { ok: true, changedNodeIds: [ids.image], data: { moved: 1, printed: [] } } };
			},
		});
		const organized = await f.run("tidy");
		expect(sent[0]).toMatchObject({ operation: "layoutCanvas", script: "tidy()" });
		expect(organized.json.cards.map((card: { id: string }) => card.id)).toEqual([ids.image]);
		await f.run("tidy", ref(ids.image), ref(ids.video), "--as", "row");
		expect(sent[1]).toMatchObject({ operation: "layoutCanvas", script: tidyScript([ids.image, ids.video], "row") });
		expect(String(sent[1]?.script)).toContain("row(cards)");
		expect(sent.map((command) => command.operation)).not.toContain("arrangeCanvasNodes");
		const wrong = await f.run("tidy", ref(ids.image), ref(ids.video), "--as", "spiral");
		expect(wrong.json.error).toBe("INVALID_PARAM");
		expect(sent).toHaveLength(2);
	});

	test("tidy on a canvas that predates layoutCanvas asks it with the old arrange, Organize or the named cards", async () => {
		const sent: Record<string, unknown>[] = [];
		const f = fake({
			browser: (command) => {
				sent.push(command);
				return command.operation === "layoutCanvas"
					? { ack: true, result: { ok: false, error: "Invalid input" } }
					: { ack: true, result: { ok: true, changedNodeIds: [ids.image] } };
			},
		});
		const organized = await f.run("tidy");
		expect(sent.map((command) => command.operation)).toEqual(["layoutCanvas", "arrangeCanvasNodes"]);
		expect(sent[1]).not.toHaveProperty("nodeIds");
		expect(sent[1]).not.toHaveProperty("layout");
		expect(organized.json.cards.map((card: { id: string }) => card.id)).toEqual([ids.image]);
		await f.run("tidy", ref(ids.image), ref(ids.video), "--as", "left");
		expect(sent[3]).toMatchObject({ operation: "arrangeCanvasNodes", nodeIds: [ids.image, ids.video], layout: "left" });
	});

	test("tidy on a busy canvas reports the busy answer and asks nothing else", async () => {
		const sent: string[] = [];
		const busy =
			"The canvas is busy with breakdownVideo (for codex) since 2026-11-24T10:00:00.000Z; this command waited 480 s and was not run. Try it again once that operation has finished.";
		const f = fake({
			browser: (command) => {
				sent.push(String(command.operation));
				return { ack: true, result: { ok: false, error: busy } };
			},
		});
		const result = await f.run("tidy");
		expect(sent).toEqual(["layoutCanvas"]);
		expect(result.json).toMatchObject({ error: "CANVAS_ERROR", message: busy });
	});

	test("distinguishes an unanswered operation from one the browser acknowledged", async () => {
		const closed = await fake().run("focus", ref(ids.image), "--timeout", "0.2");
		const open = await fake({ browser: () => ({ ack: true }) }).run("focus", ref(ids.image), "--timeout", "0.2");
		expect(closed.json).toMatchObject({ error: "CANVAS_NOT_OPEN", data: { acknowledged: false } });
		expect(open.json).toMatchObject({ error: "TIMEOUT", data: { acknowledged: true, operation: "focusCanvasNodes" } });
		expect(open.json.message).toContain("foreground");
	});

	test("preserves the command scope when passing a raw operation payload", async () => {
		const f = fake({ browser: (command) => ({ result: { ok: true, observed: command.conversationId } }) });
		const result = await f.run(
			"do",
			"layoutCanvas",
			"--input",
			'{"conversationId":"another-canvas","operationId":"another-operation"}',
		);
		expect(result.json.observed).toBe(CONV);
		expect(result.json.operationId).not.toBe("another-operation");
	});
});

describe("--dry-run sends nothing that changes the canvas", () => {
	const f = fake();
	const file = join(f.home, "pic.png");
	writeFileSync(file, Buffer.from("89504e470d0a1a0a", "hex"));
	const preview: string[][] = [
		["image", "a cat"],
		["edit", ref(ids.image), "red hat"],
		["vary", ref(ids.finishedAgent)],
		["retry", ref(ids.failed)],
		["video", "a cat walks"],
		["text", "hello", "--ref", ref(ids.text)],
		["speech", "hello"],
		["music", "calm"],
		["upscale", ref(ids.image)],
		["cutout", ref(ids.image)],
		["expand", ref(ids.image), "--ratio", "16:9"],
		["add", file],
		["note", "a plan"],
		["delete", ref(ids.image)],
	];
	const reads: string[][] = [
		["whoami"],
		["credits"],
		["canvases"],
		["look"],
		["read", ref(ids.image)],
		["models", "video"],
		["spent"],
		["wait", ref(ids.image)],
	];
	const refused: string[][] = [
		["login"],
		["logout"],
		["new", "X"],
		["use", CONV],
		["open"],
		["shots", ref(ids.image)],
		["save", ref(ids.image)],
		["write", ref(ids.text), "new words"],
		["move", ref(ids.image), "--to", "10,10"],
		["arrange", ref(ids.image), ref(ids.video), "--as", "row"],
		["group", ref(ids.image), ref(ids.video)],
		["ungroup", ref(ids.group)],
		["rename", ref(ids.image), "New"],
		["link", ref(ids.image), ref(ids.video)],
		["unlink", ref(ids.image), ref(ids.video)],
		["copy", ref(ids.image)],
		["focus", ref(ids.image)],
		["tidy"],
		["do", "focusCanvasNodes", "--input", "{}"],
	];
	test.each([...preview, ...reads])("%s previews or reads, and writes nothing", async (...args) => {
		const before = f.writes().length;
		const r = await f.run(...args, "--dry-run");
		expect(r.json.error).toBeUndefined();
		expect(
			f
				.writes()
				.slice(before)
				.filter((w) => w.path !== "/video/price"),
		).toEqual([]);
	});
	test.each(refused)("%s has no dry run: refused before anything is sent", async (...args) => {
		const before = f.writes().length;
		const r = await f.run(...args, "--dry-run");
		expect(r.json.error).toBe("INVALID_PARAM");
		expect(r.json.message).toContain("has no dry run");
		expect(f.writes().slice(before)).toEqual([]);
	});
	test.each([
		["seedance-2.5", "720p", "5", 1398.276],
		["seedance-2.5", "1080p", "5", 3440.151],
		["seedance-2.5-flash", "720p", "4", 733.32],
	])("%s %s %s s is priced by the worker, never under its hold", async (model, res, seconds, hold) => {
		const r = await f.run(
			"video",
			"a cat walks",
			"--model",
			model,
			"--resolution",
			res,
			"--ratio",
			"16:9",
			"--duration",
			seconds,
			"--dry-run",
		);
		expect(r.json.estimatedCredits).toBeGreaterThanOrEqual(hold);
		expect(r.json.estimatedCredits).toBeLessThan(hold + 0.01);
	});
	test("a price only making it can tell is unknown, with a reason to ask", async () => {
		const r = await f.run(
			"video",
			"same shot, rainy",
			"--model",
			"kling-video/v4",
			"--ref",
			ref(ids.video),
			"--dry-run",
		);
		expect(r.json.estimatedCredits).toBeNull();
		expect(r.json.estimateNote).toContain("Ask the user");
	});
	test("the total for a mixed image batch stays unknown when a model has no catalogue price", async () => {
		const r = await f.run("image", "rainy window", "--model", "z-image-turbo,unpriced-image", "--dry-run");
		expect(r.json).toMatchObject({ jobs: 2, estimatedCredits: null });
		expect(r.json.estimateNote).toContain("Ask the user");
	});
	test("a picture is priced at its size and the user's member rate, as the worker charges it", async () => {
		const member = fake({ modelRates: { "gemini-3.1-flash-image": 0.8 } });
		const r = await member.run(
			"image",
			"rainy window",
			"--model",
			"gemini-3.1-flash-image",
			"--size",
			"4k",
			"--dry-run",
		);
		expect(r.json).toMatchObject({ jobs: 1, estimatedCredits: 108 });
		expect(r.json.estimateNote).toBeUndefined();
	});
	test("on a team canvas a picture is priced at the team's rate, never the user's own", async () => {
		const run = (g: ReturnType<typeof fake>) =>
			g.run("image", "rainy window", "--model", "gemini-3.1-flash-image", "--dry-run");
		expect((await run(fake({ team: true, modelRates: { "gemini-3.1-flash-image": 0.8 } }))).json.estimatedCredits).toBe(
			45,
		);
		expect((await run(fake({ team: true, teamRates: { "gemini-3.1-flash-image": 0.7 } }))).json.estimatedCredits).toBe(
			31.5,
		);
	});
	test("rates the worker can't give leave the list price, and say so", async () => {
		const r = await fake({ modelRates: 500 }).run(
			"image",
			"rainy window",
			"--model",
			"gemini-3.1-flash-image",
			"--dry-run",
		);
		expect(r.json.estimatedCredits).toBe(45);
		expect(r.json.estimateNote).toContain("list price");
	});
	test("text takes a text card as its reference", async () => {
		const r = await f.run("text", "summarise", "--ref", ref(ids.text), "--dry-run");
		expect(r.json.error).toBeUndefined();
		expect(JSON.stringify(r.json.requests)).toContain("hello there");
	});
});

describe("retry never sends a card twice", () => {
	const latch = () => {
		let release!: () => void;
		const promise = new Promise<void>((resolve) => {
			release = resolve;
		});
		return { promise, release };
	};

	test("a delayed failed-card response cannot resubmit after another process releases its lock", async () => {
		const captured = latch(),
			resume = latch();
		let first = true;
		const f = fake({
			precharge: precharge(5),
			afterNodeRead: async () => {
				if (first) {
					first = false;
					captured.release();
					await resume.promise;
				}
			},
		});
		const slow = f.run("retry", ref(ids.failed), "--no-wait");
		await captured.promise;
		try {
			expect((await f.run("retry", ref(ids.failed), "--no-wait")).code).toBe(0);
		} finally {
			resume.release();
		}
		expect((await slow).code).toBe(1);
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen/async"))).toHaveLength(1);
		expect(f.usage).toHaveLength(1);
	});

	test("two machines that both read failed compete for one database claim", async () => {
		const both = latch();
		let pending = 0;
		const f = fake({
			precharge: precharge(5),
			beforeNodePatch: async () => {
				if (++pending === 2) both.release();
				await both.promise;
			},
		});
		const outcomes = await Promise.all([
			f.run("retry", ref(ids.failed), "--no-wait"),
			f.runFrom(f.newHome(), "retry", ref(ids.failed), "--no-wait"),
		]);
		expect(outcomes.map((r) => r.code).sort()).toEqual([0, 1]);
		expect(outcomes.find((r) => r.code === 1)?.json.error).toBe("BUSY");
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen/async"))).toHaveLength(1);
		expect(f.usage).toHaveLength(1);
	});

	test("an edit after validation is preserved and is not submitted", async () => {
		const f = fake();
		f.opts.beforeNodePatch = async () => {
			f.rows.find((r) => r.id === ids.failed)!.data.title = "Changed meanwhile";
		};
		const result = await f.run("retry", ref(ids.failed), "--no-wait");
		expect(result.json.error).toBe("BUSY");
		expect(f.rows.find((r) => r.id === ids.failed)!.data.title).toBe("Changed meanwhile");
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen/async"))).toHaveLength(0);
	});

	test("a card deleted after validation cannot be claimed", async () => {
		const f = fake();
		f.opts.beforeNodePatch = async () => {
			Object.assign(f.rows.find((r) => r.id === ids.failed)!, { is_delete: true });
		};
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).json.error).toBe("NOT_FOUND");
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen/async"))).toHaveLength(0);
	});

	test("a lost claim response is recovered only by reading its unique marker", async () => {
		const f = fake({ dropPatchReply: true, precharge: precharge(5) });
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).code).toBe(0);
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen/async"))).toHaveLength(1);
		expect(f.usage).toHaveLength(1);
	});

	test("an unreadable lost claim sends nothing and leaves a recovery record", async () => {
		const f = fake({ dropPatchReply: true });
		f.opts.beforeNodePatch = async () => {
			f.opts.nodeReadStatus = 503;
		};
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).json.error).toBe("SERVER_ERROR");
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen/async"))).toHaveLength(0);
		const file = join(f.home, "sent", `${ids.failed}.json`);
		const sent = JSON.parse(readFileSync(file, "utf8"));
		expect(sent.answer).toBe("claiming");
		writeFileSync(file, JSON.stringify({ ...sent, from: sent.from - 3_600_000, to: sent.to - 3_600_000 }));
		delete f.opts.beforeNodePatch;
		delete f.opts.nodeReadStatus;
		delete f.opts.dropPatchReply;
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).code).toBe(0);
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen/async"))).toHaveLength(1);
	});

	test("a batch is revalidated under the lock: a card that changed is left out, the rest go, no lock is left", async () => {
		const f = fake();
		const second = structuredClone(f.rows.find((r) => r.id === ids.failed)!);
		second.id = "b3000000-0000-4000-8000-000000000004";
		f.rows.push(second);
		let first = true;
		f.opts.afterNodeRead = async () => {
			if (first) {
				first = false;
				second.data.status = "running";
			}
		};
		const r = await f.run("retry", ref(ids.failed), ref(second.id), "--no-wait");
		expect(r.code).toBe(0);
		expect(
			f
				.writes()
				.filter((w) => w.path.startsWith("/image_gen/async"))
				.map((w) => (w.body as any).nodeId),
		).toEqual([ids.failed]);
		expect(JSON.stringify(r.json.notRetried)).toContain(ref(second.id));
		expect(readdirSync(join(f.home, "sent")).filter((name) => name.endsWith(".retry"))).toEqual([]);
	});

	test("a refused patch releases every lock in the batch", async () => {
		const f = fake({ patchStatus: 403 });
		const second = structuredClone(f.rows.find((r) => r.id === ids.failed)!);
		second.id = "b3000000-0000-4000-8000-000000000004";
		f.rows.push(second);
		expect((await f.run("retry", ref(ids.failed), ref(second.id), "--no-wait")).json.error).toBe("FORBIDDEN");
		expect(readdirSync(join(f.home, "sent")).filter((name) => name.endsWith(".retry"))).toEqual([]);
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen/async"))).toHaveLength(0);
	});

	test("a card still generating is refused", async () => {
		const f = fake();
		const r = await f.run("retry", ref(ids.running), "--no-wait");
		expect(r.json.error).toBe("BUSY");
		expect(f.writes()).toEqual([]);
	});
	test("a finished card is refused (vary makes another take)", async () => {
		const f = fake();
		const r = await f.run("retry", ref(ids.finishedAgent), "--no-wait");
		expect(r.json.error).toBe("INVALID_PARAM");
		expect(f.writes()).toEqual([]);
	});
	test("a credits card the page just claimed (running, its type not back yet) isn't taken for a failed card", async () => {
		const f = fake({ finish: false });
		Object.assign(f.rows.find((r) => r.id === ids.failed)!, { type: "22" });
		Object.assign(f.rows.find((r) => r.id === ids.failed)!.data, {
			status: "running",
			agentAttempt: "page-claim",
			agentAttemptAt: new Date().toISOString(),
		});
		const r = await f.run("retry", ref(ids.failed), "--no-wait");
		expect(r.json.error).toBe("BUSY");
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen"))).toHaveLength(0);
	});
	test("a claim records when it was made, so the canvas page sees the run as live", async () => {
		const f = fake({ finish: false });
		await f.run("retry", ref(ids.failed), "--no-wait");
		const at = Date.parse(String(f.rows.find((r) => r.id === ids.failed)!.data.agentAttemptAt));
		expect(Math.abs(Date.now() - at)).toBeLessThan(60_000);
	});
	test("a failed card runs again", async () => {
		const f = fake();
		await f.run("retry", ref(ids.failed), "--no-wait");
		expect(f.writes().map((w) => `${w.method} ${w.path.split("?")[0]}`)).toEqual([
			"PATCH /rest/v1/flow_node",
			"POST /image_gen/async",
		]);
	});
});

describe("retry decides on the card as it is once it holds the card (Codex's slow-read case)", () => {
	const submits = (f: ReturnType<typeof fake>) => f.writes().filter((w) => w.path.startsWith("/image_gen"));
	const canvasRead = (method: string, url: URL) =>
		method === "GET" && url.pathname === "/rest/v1/flow_node" && url.searchParams.has("conv_id");
	const cardRead = (method: string, url: URL) =>
		method === "GET" && url.pathname === "/rest/v1/flow_node" && !!url.searchParams.get("id")?.startsWith("in.(");

	test("a retry whose read was slow finds the card already retried and sends nothing", async () => {
		const f = fake({ precharge: precharge(5), finish: false });
		// The slow command's read of the canvas (the card failed) is held back while another retry runs it.
		const read = f.hold(canvasRead);
		const slow = f.run("retry", ref(ids.failed), "--no-wait");
		await read.arrived;
		const fast = await f.run("retry", ref(ids.failed), "--no-wait");
		expect(fast.code).toBe(0);
		read.release();
		const late = await slow;
		expect(late.json.error).toBe("BUSY");
		// Caught by the fresh read once it held the card (the claim in Flowith would have caught it too).
		expect(late.json.message).toContain("still generating");
		expect(submits(f)).toHaveLength(1);
		expect(f.usage).toHaveLength(1);
	});
	test("on another machine (no shared lock), the card is claimed in Flowith: only one retry is taken", async () => {
		const f = fake({ precharge: precharge(5), finish: false });
		const other = f.newHome();
		// The other machine re-reads the card once it holds its own lock; that answer (still failed) arrives late.
		const read = f.hold(cardRead);
		const slow = f.runWith({ home: other }, "retry", ref(ids.failed), "--no-wait");
		await read.arrived;
		const fast = await f.run("retry", ref(ids.failed), "--no-wait");
		expect(fast.code).toBe(0);
		read.release();
		const late = await slow;
		expect(late.json.error).toBe("BUSY");
		expect(late.json.message).toContain("changed");
		expect(submits(f)).toHaveLength(1);
		expect(f.usage).toHaveLength(1);
	});
	test("a card that failed again after a retry can be retried again", async () => {
		const f = fake({ precharge: precharge(5), finish: false });
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).code).toBe(0);
		const card = f.rows.find((r) => r.id === ids.failed)!;
		Object.assign(card.data, { status: "failed", error: "provider_error" });
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).code).toBe(0);
		expect(submits(f)).toHaveLength(2);
	});
});

describe("retry's claim, when it can't be made", () => {
	const submits = (f: ReturnType<typeof fake>) => f.writes().filter((w) => w.path.startsWith("/image_gen"));
	/** The claim is made but its answer is lost, and reading the card back fails too: only the record can tell later. */
	const loseClaim = (f: ReturnType<typeof fake>) => {
		f.opts.claimAnswer = "drop";
		f.opts.beforeNodePatch = async () => {
			f.opts.nodeReadStatus = 503;
		};
	};
	const restore = (f: ReturnType<typeof fake>) => {
		f.opts.claimAnswer = undefined;
		f.opts.beforeNodePatch = undefined;
		f.opts.nodeReadStatus = undefined;
	};
	const sentFile = (f: ReturnType<typeof fake>, id: string) => join(f.home, "sent", `${id}.json`);

	test("a claim whose answer is lost: nothing was sent, and the next retry sends it at once (other charges meanwhile don't hold it)", async () => {
		const f = fake({ finish: false, precharge: precharge(5) });
		loseClaim(f);
		const r = await f.run("retry", ref(ids.failed), "--no-wait");
		expect(r.json.error).toBe("SERVER_ERROR");
		expect(r.json.message).toContain("nothing was sent");
		expect(submits(f)).toHaveLength(0);
		const card = f.rows.find((x) => x.id === ids.failed)!;
		expect(card.data.status).toBe("running");
		const sent = JSON.parse(readFileSync(sentFile(f, ids.failed), "utf8"));
		expect(sent).toMatchObject({ answer: "claiming", attempt: card.data.agentAttempt });
		// The same model charged on this canvas meanwhile (another card): not taken for this card's send.
		f.usage.unshift(precharge(5)("z-image-turbo"));
		restore(f);
		const again = await f.run("retry", ref(ids.failed), "--no-wait");
		expect(again.code).toBe(0);
		expect(submits(f)).toHaveLength(1);
	});
	test("a claim that took on another machine (its mark, not this one's) isn't sent from here", async () => {
		const f = fake({ finish: false });
		loseClaim(f);
		await f.run("retry", ref(ids.failed), "--no-wait");
		restore(f);
		f.rows.find((x) => x.id === ids.failed)!.data.agentAttempt = "another-machine";
		const r = await f.run("retry", ref(ids.failed), "--no-wait");
		expect(r.json.error).toBe("BUSY");
		expect(submits(f)).toHaveLength(0);
	});
	test("a login that ended before the claim went says so (not a lost send), and leaves no record", async () => {
		const f = fake();
		const read = f.hold((m, u) => m === "GET" && !!u.searchParams.get("id")?.startsWith("in.("));
		const run = f.runWith({ env: { FLOWITH_SIGNIN_CHECK_MS: "1" } }, "retry", ref(ids.failed), "--no-wait");
		await read.arrived;
		f.opts.userStatus = 403;
		read.release();
		const r = await run;
		expect(r.json.error).toBe("NOT_LOGGED_IN");
		expect(submits(f)).toHaveLength(0);
		expect(existsSync(sentFile(f, ids.failed))).toBe(false);
	});
	test("a claim with no answer that wasn't made leaves the earlier lost send to its own rule: sent once it clearly never went", async () => {
		const f = fake({ submit: "drop", finish: false });
		const card = (await f.run("image", "a cat", "--model", "z-image-turbo")).json.cards[0].id as string;
		const file = sentFile(f, card);
		const lostSend = JSON.parse(readFileSync(file, "utf8"));
		writeFileSync(file, JSON.stringify({ ...lostSend, from: lostSend.from - 3_600_000, to: lostSend.to - 3_600_000 }));
		f.opts.submit = "ok";
		f.opts.claimAnswer = "drop-unmade";
		expect((await f.run("retry", card.slice(0, 8), "--no-wait")).json.error).toBe("SERVER_ERROR");
		expect(JSON.parse(readFileSync(file, "utf8")).prev.answer).toBe("lost");
		f.opts.claimAnswer = undefined;
		const r = await f.run("retry", card.slice(0, 8), "--no-wait");
		expect(r.code).toBe(0);
		expect(submits(f)).toHaveLength(2);
	});
	test("two claims in a row without an answer (the first made, the second not): the card is still sent, once", async () => {
		const f = fake({ finish: false });
		loseClaim(f);
		await f.run("retry", ref(ids.failed), "--no-wait");
		restore(f);
		f.opts.claimAnswer = "drop-unmade";
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).json.error).toBe("SERVER_ERROR");
		f.opts.claimAnswer = undefined;
		const r = await f.run("retry", ref(ids.failed), "--no-wait");
		expect(r.code).toBe(0);
		expect(submits(f)).toHaveLength(1);
	});
	test("a claim that took, then the card was run from the page: not sent again", async () => {
		const f = fake({ finish: false, precharge: precharge(5) });
		loseClaim(f);
		await f.run("retry", ref(ids.failed), "--no-wait");
		restore(f);
		// The page's retry merges into the card's data (the mark stays) and is charged.
		Object.assign(f.rows.find((x) => x.id === ids.failed)!.data, {
			expired: false,
			error: null,
			refund_amount: null,
			value: "",
		});
		f.usage.unshift(precharge(5)("z-image-turbo"));
		const r = await f.run("retry", ref(ids.failed), "--no-wait");
		expect(r.json.error).toBe("BUSY");
		expect(submits(f)).toHaveLength(0);
	});
	test("a claim that took, then only the page's view changed the card: sent once it clearly never ran", async () => {
		const f = fake({ finish: false });
		loseClaim(f);
		await f.run("retry", ref(ids.failed), "--no-wait");
		restore(f);
		Object.assign(f.rows.find((x) => x.id === ids.failed)!.data, { title: "Renamed in the page" });
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).json.error).toBe("BUSY");
		const file = sentFile(f, ids.failed);
		const sent = JSON.parse(readFileSync(file, "utf8"));
		writeFileSync(file, JSON.stringify({ ...sent, from: sent.from - 3_600_000, to: sent.to - 3_600_000 }));
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).code).toBe(0);
		expect(submits(f)).toHaveLength(1);
	});
	test("`wait` on a card claimed but never sent says to retry it, without waiting", async () => {
		const f = fake({ finish: false });
		loseClaim(f);
		await f.run("retry", ref(ids.failed), "--no-wait");
		restore(f);
		const started = Date.now();
		const r = await f.run("wait", ref(ids.failed), "--timeout", "60");
		expect(Date.now() - started).toBeLessThan(10_000);
		expect(r.code).toBe(1);
		expect(r.json.cards[0].code).toBe("NOT_SENT");
		expect(r.json.next).toContain("retry");
	});
	test("an old card whose data is a JSON string is claimed by one machine only", async () => {
		const f = fake({ finish: false });
		const row = f.rows.find((x) => x.id === ids.failed)! as any;
		row.data = JSON.stringify(row.data);
		const other = f.newHome();
		const read = f.hold((m, u) => m === "GET" && !!u.searchParams.get("id")?.startsWith("in.("));
		const slow = f.runWith({ home: other }, "retry", ref(ids.failed), "--no-wait");
		await read.arrived;
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).code).toBe(0);
		read.release();
		expect((await slow).json.error).toBe("BUSY");
		expect(submits(f)).toHaveLength(1);
	});
	test("a card too large to compare whole in a URL is still claimed (by its status and retry mark)", async () => {
		const f = fake({ finish: false });
		Object.assign(f.rows.find((x) => x.id === ids.failed)!.data, { notes: "字".repeat(6000) });
		expect((await f.run("retry", ref(ids.failed), "--no-wait")).code).toBe(0);
		const patchUrl = f.writes().find((w) => w.method === "PATCH")!.path;
		expect(patchUrl).not.toContain("&data=");
		expect(patchUrl).toContain("agentAttempt");
		expect(submits(f)).toHaveLength(1);
	});
	test("a canvas the user can't edit says so (not that another retry ran it)", async () => {
		const f = fake({ readOnly: true });
		const r = await f.run("retry", ref(ids.failed), "--no-wait");
		expect(r.json.error).toBe("FORBIDDEN");
		expect(submits(f)).toHaveLength(0);
		expect(existsSync(sentFile(f, ids.failed))).toBe(false);
	});
	test("a card deleted just before the claim isn't sent (or charged)", async () => {
		const f = fake();
		const read = f.hold((m, u) => m === "GET" && !!u.searchParams.get("id")?.startsWith("in.("));
		const run = f.run("retry", ref(ids.failed), "--no-wait");
		await read.arrived;
		(f.rows.find((x) => x.id === ids.failed) as any).is_delete = true;
		read.release();
		const r = await run;
		expect(r.json.error).toBe("NOT_FOUND");
		expect(r.json.message).toContain("no longer on the canvas");
		expect(submits(f)).toHaveLength(0);
	});
	test("a refused send marks its card only while it is still its own: another machine's claim is never undone", async () => {
		const f = fake({
			submit: { status: 402, body: { error: "insufficient credits", reason: "insufficient_effective_balance" } },
		});
		const submit = f.hold((m, u) => m === "POST" && u.pathname === "/image_gen/async");
		const run = f.run("retry", ref(ids.failed), "--no-wait");
		await submit.arrived;
		const card = f.rows.find((x) => x.id === ids.failed)!;
		card.data = { ...card.data, status: "running", agentAttempt: "other-machine" };
		submit.release();
		await run;
		expect(card.data.agentAttempt).toBe("other-machine");
		expect(card.data.status).toBe("running");
		expect(card.type).toBe("2");
	});
	test("a refused retry still turns its card into the canvas's credits card", async () => {
		const f = fake({
			submit: { status: 402, body: { error: "insufficient credits", reason: "insufficient_effective_balance" } },
		});
		await f.run("retry", ref(ids.failed), "--no-wait");
		expect(f.rows.find((x) => x.id === ids.failed)!.type).toBe("22");
	});
	const twoFailed = (f: ReturnType<typeof fake>) => {
		const second = "a7000000-0000-4000-8000-000000000008";
		const failedRow = f.rows.find((x) => x.id === ids.failed)!;
		f.rows.push({
			...structuredClone(failedRow),
			id: second,
			position: { x: 3000, y: 0 },
			data: { ...structuredClone(failedRow.data), title: "Failed 2" },
		});
		return second;
	};
	test("in a batch, a card claimed elsewhere between the fresh read and the claim is left out; the others go", async () => {
		const f = fake({ finish: false });
		const second = twoFailed(f);
		const read = f.hold((m, u) => m === "GET" && !!u.searchParams.get("id")?.startsWith("in.("));
		const run = f.run("retry", "--no-wait");
		await read.arrived;
		Object.assign(f.rows.find((x) => x.id === second)!.data, { status: "running", agentAttempt: "another-machine" });
		read.release();
		const r = await run;
		expect(r.code).toBe(0);
		expect(submits(f).map((w) => (w.body as any).nodeId)).toEqual([ids.failed]);
		expect(JSON.stringify(r.json.notRetried)).toContain("changed since it was read");
	});
	test("in a batch, a card the user can't edit stops the rest, and what was sent is still reported", async () => {
		const f = fake({ finish: false });
		const second = twoFailed(f);
		f.opts.readOnlyIds = [second];
		const r = await f.run("retry", "--no-wait");
		expect(submits(f).map((w) => (w.body as any).nodeId)).toEqual([ids.failed]);
		expect(r.json.cards.map((c: any) => c.id)).toEqual([ids.failed]);
		expect(r.json.stopped.error).toBe("FORBIDDEN");
		expect(r.json.next).toContain("Stopped before the rest");
		expect(r.code).toBe(1);
	});
	test("in a batch, a card that changed meanwhile is left out and the others still go", async () => {
		const f = fake({ finish: false });
		const second = "a7000000-0000-4000-8000-000000000008";
		const failedRow = f.rows.find((x) => x.id === ids.failed)!;
		f.rows.push({
			...structuredClone(failedRow),
			id: second,
			position: { x: 3000, y: 0 },
			data: { ...structuredClone(failedRow.data), title: "Failed 2" },
		});
		const read = f.hold((m, u) => m === "GET" && u.searchParams.has("conv_id"));
		const run = f.run("retry", "--no-wait");
		await read.arrived;
		// Run elsewhere while this command's read of the canvas was on its way.
		f.rows.find((x) => x.id === second)!.data.status = "running";
		read.release();
		const r = await run;
		expect(r.code).toBe(0);
		expect(submits(f).map((w) => (w.body as any).nodeId)).toEqual([ids.failed]);
		expect(JSON.stringify(r.json.notRetried)).toContain(ref(second));
	});
});

describe("data writes never undo a newer state", () => {
	test("ungroup refuses while a member is still generating (its result would be undone)", async () => {
		const f = fake();
		Object.assign(f.rows.find((x) => x.id === ids.running)!.data, { group_id: ids.group });
		const r = await f.run("ungroup", ref(ids.group));
		expect(r.json.error).toBe("BUSY");
		expect(f.writes()).toEqual([]);
	});
	test("an old card whose data is stored as a JSON string can still be renamed", async () => {
		const f = fake({ cardFolder: true });
		const row = f.rows.find((x) => x.id === ids.image)! as any;
		row.data = JSON.stringify(row.data);
		const r = await f.run("rename", ref(ids.image), "Old card");
		expect(r.code).toBe(0);
	});
	test("rename of a card whose result came in meanwhile keeps the result: it moves the file as it is now", async () => {
		const f = fake({ cardFolder: true });
		const read = f.hold((m, u) => m === "GET" && u.searchParams.has("conv_id"));
		const run = f.run("rename", ref(ids.failed), "New name");
		await read.arrived;
		Object.assign(f.rows.find((x) => x.id === ids.failed)!.data, {
			status: "finished",
			value: "https://cdn.test/late.png",
		});
		read.release();
		const r = await run;
		expect(r.code).toBe(0);
		const data = f.rows.find((x) => x.id === ids.failed)!.data;
		expect(data.value).toBe("https://cdn.test/late.png");
		expect(data.title).toBe("New name");
	});
});

describe("cards change through the canvas folder, in the agent's name, as it read them", () => {
	const commits = (f: ReturnType<typeof fake>) => f.folder.commits;
	const rowOf = (f: ReturnType<typeof fake>, id: string): Record<string, any> => f.rows.find((x) => x.id === id)!;
	const textOf = (f: ReturnType<typeof fake>, id: string) => rowOf(f, id).data.value;
	test("write needs a read first, then writes the text card's file expecting what was read", async () => {
		const f = fake({ cardFolder: true });
		const blind = await f.run("write", ref(ids.text), "new words");
		expect(blind.json.error).toBe("NOT_READ");
		expect(blind.json.message).toContain(`read ${ref(ids.text)}`);
		expect(commits(f)).toEqual([]);
		expect((await f.run("read", ref(ids.text))).code).toBe(0);
		const r = await f.run("write", ref(ids.text), "new words");
		expect(r.code).toBe(0);
		expect(r.json).toMatchObject({ written: ref(ids.text), path: "Note.md" });
		expect(commits(f)).toHaveLength(1);
		expect(commits(f)[0]).toMatchObject({
			agent: "claude-code",
			changes: [{ path: "Note.md", hash: f.folder.sha256("new words"), expect: f.folder.sha256("hello there") }],
		});
		expect(textOf(f, ids.text)).toBe("new words");
		expect(f.folder.head()!.agent).toBe("claude-code");
		// Its own write is what it now has: it may write again without reading.
		expect((await f.run("write", ref(ids.text), "newer words")).code).toBe(0);
		expect(textOf(f, ids.text)).toBe("newer words");
	});
	test("a card someone changed after the read is refused, never written over", async () => {
		const f = fake({ cardFolder: true });
		await f.run("read", ref(ids.text));
		rowOf(f, ids.text).data.value = "the user's own words";
		const r = await f.run("write", ref(ids.text), "agent words");
		expect(r.json.error).toBe("CHANGED_SINCE_READ");
		expect(r.json.message).toContain("Read it again");
		expect(textOf(f, ids.text)).toBe("the user's own words");
		expect(commits(f)).toEqual([]);
		// Read again, it writes on what is there now.
		await f.run("read", ref(ids.text));
		expect((await f.run("write", ref(ids.text), "agent words")).code).toBe(0);
		expect(textOf(f, ids.text)).toBe("agent words");
	});
	test("a change landing between the agent's check and its commit is refused by the folder", async () => {
		const f = fake({ cardFolder: true });
		await f.run("read", ref(ids.text));
		const upload = f.hold((m, u) => m === "PUT" && u.pathname.includes("/blobs/"));
		const run = f.run("write", ref(ids.text), "agent words");
		await upload.arrived;
		rowOf(f, ids.text).data.value = "typed meanwhile";
		upload.release();
		const r = await run;
		expect(r.json.error).toBe("CHANGED_SINCE_READ");
		expect(textOf(f, ids.text)).toBe("typed meanwhile");
	});
	test("rename is a move of the same card: its new name added, its old one deleted as it was", async () => {
		const f = fake({ cardFolder: true });
		const r = await f.run("rename", ref(ids.image), "Old card");
		expect(r.json).toMatchObject({ renamed: ref(ids.image), path: "Old card.png" });
		const cat = f.folder.sha256("https://cdn.test/a.png");
		expect(commits(f)[0]).toMatchObject({
			agent: "claude-code",
			changes: [
				{ path: "Old card.png", hash: cat, expect: null },
				{ path: "Cat.png", delete: true, expect: cat },
			],
		});
		const row = rowOf(f, ids.image);
		expect(row.is_delete).toBeUndefined();
		expect(row.data.title).toBe("Old card");
	});
	test("group and ungroup move the cards into a folder and out again, the same cards", async () => {
		const f = fake({ cardFolder: true });
		const grouped = await f.run("group", ref(ids.image), ref(ids.text), "--name", "文案");
		expect(grouped.code).toBe(0);
		expect(grouped.json.folder).toBe("文案/");
		expect(commits(f)[0]!.changes.map((c: any) => ("delete" in c ? `-${c.path}` : `+${c.path}`))).toEqual([
			"+文案/Cat.png",
			"-Cat.png",
			"+文案/Note.md",
			"-Note.md",
		]);
		const group = f.rows.find((x) => x.data?.name === "文案" && !(x as Record<string, any>).is_delete)! as Record<
			string,
			any
		>;
		expect(grouped.json.group).toBe(ref(group.id));
		for (const id of [ids.image, ids.text]) expect(rowOf(f, id).data.group_id).toBe(group.id);
		const freed = await f.run("ungroup", ref(group.id));
		expect(freed.code).toBe(0);
		for (const id of [ids.image, ids.text]) expect(rowOf(f, id).data.group_id).toBeUndefined();
		expect(group.is_delete).toBe(true);
		expect(commits(f).map((c) => c.agent)).toEqual(["claude-code", "claude-code"]);
	});
	test("delete deletes the card's file as it is (or as read), in the agent's name", async () => {
		const f = fake({ cardFolder: true });
		const r = await f.run("delete", ref(ids.text));
		expect(r.json.deleted).toEqual([ref(ids.text)]);
		expect(commits(f)[0]).toMatchObject({
			agent: "claude-code",
			changes: [{ path: "Note.md", delete: true, expect: f.folder.sha256("hello there") }],
		});
		expect(rowOf(f, ids.text).is_delete).toBe(true);
		// Read before someone changed it: the delete is refused, the change kept.
		await f.run("read", ref(ids.video));
		rowOf(f, ids.video).data.videoId = "https://cdn.test/recut.mp4";
		const stale = await f.run("delete", ref(ids.video));
		expect(stale.json.error).toBe("CHANGED_SINCE_READ");
		expect(rowOf(f, ids.video).is_delete).toBeUndefined();
	});
	test("note makes a new text file in the agent's name, never over a file of that name", async () => {
		const f = fake({ cardFolder: true });
		const first = await f.run("note", "a plan", "--title", "Note");
		expect(first.code).toBe(0);
		expect(first.json.path).toBe("Note (2).md");
		expect(commits(f)[0]).toMatchObject({
			agent: "claude-code",
			changes: [{ path: "Note (2).md", hash: f.folder.sha256("a plan"), expect: null }],
		});
		const made = rowOf(f, first.json.cards[0].id);
		expect(made.data.value).toBe("a plan");
		expect(textOf(f, ids.text)).toBe("hello there");
		// What it wrote it may write again.
		expect((await f.run("write", first.json.cards[0].ref, "a better plan")).code).toBe(0);
	});
});

describe("a long command keeps checking the sign-in", () => {
	test("a Disconnect during `wait` stops it within the check interval", async () => {
		const f = fake();
		const started = Date.now();
		const waiting = f.runWith({ env: { FLOWITH_SIGNIN_CHECK_MS: "300" } }, "wait", ref(ids.running), "--timeout", "30");
		await Bun.sleep(1_500);
		f.opts.userStatus = 403;
		const r = await waiting;
		expect(r.json.error).toBe("NOT_LOGGED_IN");
		expect(Date.now() - started).toBeLessThan(15_000);
	}, 20_000);
	test("a login to another account made meanwhile in another terminal stops it, never carried on as that account", async () => {
		const f = fake();
		const waiting = f.runWith({ env: { FLOWITH_SIGNIN_CHECK_MS: "300" } }, "wait", ref(ids.running), "--timeout", "30");
		await Bun.sleep(1_500);
		const file = join(f.home, "canvas-session.json");
		const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
		const other = `${b64({ alg: "HS256" })}.${b64({ sub: "99999999-9999-4999-8999-999999999999", exp: Math.floor(Date.now() / 1000) + 3600, session_id: "s-2" })}.sig`;
		writeFileSync(
			file,
			JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), accessToken: other, refreshToken: "r9" }),
		);
		const r = await waiting;
		expect(r.json.error).toBe("NOT_LOGGED_IN");
		expect(r.json.message).toContain("changed while this command ran");
	}, 20_000);
});

describe("a send whose answer is lost", () => {
	test.each(["drop", "reset"] as const)(
		"(%s) leaves the card generating (never marked failed) and says so",
		async (submit) => {
			const f = fake({ submit, precharge: precharge(5) });
			const r = await f.run("image", "a cat", "--model", "z-image-turbo");
			expect(r.code).toBe(1);
			expect(f.writes().filter((w) => w.method === "PATCH")).toEqual([]);
			expect(r.json.cards[0].code).toBe("SENT_UNKNOWN");
			expect(r.json.next).toContain("may have taken it");
		},
	);
	test("retry won't send it again: a charge shows it arrived", async () => {
		const f = fake({ submit: "drop", precharge: precharge(5) });
		const card = (await f.run("image", "a cat", "--model", "z-image-turbo")).json.cards[0].ref as string;
		const r = await f.run("retry", card, "--no-wait");
		expect(r.json.error).toBe("BUSY");
		expect(r.json.message).toContain("did reach Flowith");
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen")).length).toBe(1);
	});
	test("retry won't send it again when the charge only shows up after the send gave up", async () => {
		const f = fake({ submit: "drop" });
		const card = (await f.run("video", "a cat walks", "--model", "seedance-2.5-flash")).json.cards[0].ref as string;
		// The provider took the job after the CLI stopped waiting: the worker charged it then.
		await Bun.sleep(4_000);
		f.usage.unshift(precharge(915)("seedance-2.5-flash"));
		const r = await f.run("retry", card, "--no-wait");
		expect(r.json.error).toBe("BUSY");
		expect(r.json.message).toContain("did reach Flowith");
		expect(f.writes().filter((w) => w.path.startsWith("/video/async")).length).toBe(1);
	});
	test("two retries of one card at once send it once", async () => {
		const f = fake();
		await Promise.all([f.run("retry", ref(ids.failed), "--no-wait"), f.run("retry", ref(ids.failed), "--no-wait")]);
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen")).length).toBe(1);
	});
	test("retry sends a card named twice only once", async () => {
		const f = fake();
		await f.run("retry", ref(ids.failed), ids.failed, "--no-wait");
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen")).length).toBe(1);
	});
	test("on a team canvas (charges out of sight) a lost send is never sent again", async () => {
		const f = fake({ submit: "drop", team: true });
		const card = (await f.run("image", "a cat", "--model", "z-image-turbo")).json.cards[0].id as string;
		const file = join(f.home, "sent", `${card}.json`);
		const sent = JSON.parse(readFileSync(file, "utf8"));
		writeFileSync(file, JSON.stringify({ ...sent, from: sent.from - 3_600_000, to: sent.to - 3_600_000 }));
		f.opts.submit = "ok";
		const r = await f.run("retry", card.slice(0, 8), "--no-wait");
		expect(r.json.message).toContain("team canvas");
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen")).length).toBe(1);
	});
	test("retry waits while it may still be on its way", async () => {
		const f = fake({ submit: "drop" });
		const card = (await f.run("image", "a cat", "--model", "z-image-turbo")).json.cards[0].ref as string;
		const r = await f.run("retry", card, "--no-wait");
		expect(r.json.error).toBe("BUSY");
		expect(r.json.message).toContain("may still be on its way");
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen")).length).toBe(1);
	});
	test("retry sends it again once it clearly never arrived", async () => {
		const f = fake({ submit: "drop" });
		const card = (await f.run("image", "a cat", "--model", "z-image-turbo")).json.cards[0].id as string;
		// Long past the time such a run takes, with no charge and the card still generating.
		const file = join(f.home, "sent", `${card}.json`);
		const sent = JSON.parse(readFileSync(file, "utf8"));
		writeFileSync(file, JSON.stringify({ ...sent, from: sent.from - 3_600_000, to: sent.to - 3_600_000 }));
		f.opts.submit = "ok";
		await f.run("retry", card.slice(0, 8), "--no-wait");
		expect(f.writes().filter((w) => w.path.startsWith("/image_gen")).length).toBe(2);
	});
});

describe("chargedCredits is this run's own charge, or unknown", () => {
	test("another model charged on the canvas meanwhile isn't counted", async () => {
		const f = fake({ precharge: precharge(5) });
		f.usage.push({
			model: "muse-video",
			req_id: crypto.randomUUID(),
			tokens_used: 100_000,
			billing_unit_price: null,
			created_at: new Date().toISOString(),
			conv_id: CONV,
		});
		const r = await f.run("image", "a cat", "--model", "z-image-turbo");
		expect(r.json.chargedCredits).toBe(5);
	});
	test("a refund under the same attempt is included", async () => {
		const f = fake({
			precharge: (model) => {
				const p = precharge(5)(model);
				f.usage.unshift({ ...p, tokens_used: -5000, reason: "refund" });
				return p;
			},
		});
		const r = await f.run("image", "a cat", "--model", "z-image-turbo");
		expect(r.json.chargedCredits).toBe(0);
	});
	test("two charges of the same model at that moment: unknown, not guessed", async () => {
		const f = fake({
			precharge: (model) => {
				f.usage.unshift(precharge(7)(model));
				return precharge(5)(model);
			},
		});
		const r = await f.run("image", "a cat", "--model", "z-image-turbo");
		expect(r.json.chargedCredits).toBeNull();
		expect(r.json.chargedNote).toContain("Unknown");
	});
	test("on a team canvas the charge is unknown (the payer is charged)", async () => {
		const f = fake({ team: true, precharge: precharge(5) });
		const r = await f.run("image", "a cat", "--model", "z-image-turbo");
		expect(r.json.chargedCredits).toBeNull();
		expect(r.json.chargedNote).toContain("team");
	});
	test("a batch is tied to its own charges", async () => {
		const f = fake({ precharge: precharge(5) });
		const r = await f.run("image", "a cat", "a dog", "a fox", "--model", "z-image-turbo");
		expect(r.json.chargedCredits).toBe(15);
	});
	test("`wait` in a later run reports the charge made when the card was sent", async () => {
		const f = fake({ precharge: precharge(5) });
		const sent = await f.run("image", "a cat", "--model", "z-image-turbo", "--no-wait");
		const r = await f.run("wait", sent.json.cards[0].ref);
		expect(r.json.chargedCredits).toBe(5);
	});
});

describe("signing out", () => {
	test("logout ends the CLI's own sign-in through the worker and forgets it", async () => {
		const f = fake();
		writeFileSync(join(f.home, "bot-session.json"), "{}");
		const r = await f.run("logout");
		expect(r.json.signInEnded).toBe(true);
		expect(r.json.removedOldLogin).toBeTruthy();
		expect(f.requests.some((q) => q.method === "POST" && q.path === "/user/agent-session/end")).toBe(true);
		expect(existsSync(join(f.home, "canvas-session.json"))).toBe(false);
	});
	test("a login the worker doesn't know as an agent's is only forgotten (never the browser signed out)", async () => {
		const f = fake({ agentSession: false });
		const r = await f.run("logout");
		expect(r.json.signInEnded).toBe(false);
		expect(r.json.note).toContain("only forgotten");
		expect(f.requests.some((q) => q.path.startsWith("/auth/v1/logout"))).toBe(false);
	});
	test("when Flowith can't be reached, nothing is forgotten and it says so", async () => {
		const f = fake();
		f.stop();
		const r = await f.run("logout");
		expect(r.json.signInEnded).toBe(false);
		expect(r.code).toBe(1);
		expect(existsSync(join(f.home, "canvas-session.json"))).toBe(true);
	});
	test("a sign-in ended in Flowith (Disconnect) stops the next command", async () => {
		const f = fake({ userStatus: 403 });
		const r = await f.run("look");
		expect(r.json.error).toBe("NOT_LOGGED_IN");
		expect(f.requests.some((q) => q.path.startsWith("/rest/v1/flow_node"))).toBe(false);
	});
});
