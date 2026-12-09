/**
 * The skill names only what Flowith's server has (Koho 12-09, 「自动更新机制」): every tool, input, answer status and
 * field its words put in backticks is checked against the pinned MCP contract, and its tool list and Claude Code's
 * read-only rules are generated from it. A name the contract loses fails generation, so no release teaches it.
 * The check itself is tested on a small contract of its own, so a contract change never breaks these tests.
 */
import { describe, expect, test } from "bun:test";
import type { McpContract } from "../../scripts/mcp-contract.ts";
import { cliCommands, contractNames, unknownNames } from "../contract-names.ts";
import { ROOT, generate, loadManifest, pinnedNames, readOnlyTools, skillRegions } from "../generate.ts";

const tool = (name: string, title: string, inputs: string[], readOnlyHint = false) => ({
	name,
	annotations: { title, readOnlyHint },
	inputSchema: { type: "object", properties: Object.fromEntries(inputs.map((input) => [input, { type: "string" }])) },
});
const contract = (
	tools: ReturnType<typeof tool>[],
	statuses = ["generating", "done", "needs_canvas"],
): McpContract => ({
	schemaVersion: 1,
	authority: "techx-academy/creater-agent",
	commit: "0".repeat(40),
	sha256: "",
	audiences: { user: { tools }, run: { tools } },
	outputs: {
		answers: { type: "object", properties: { status: { type: "string", enum: statuses }, url: {}, handoffUrl: {} } },
	},
});
const server = [
	tool("list", "List the canvas", ["canvasId", "path", "links"], true),
	tool("get_task", "Wait for work", ["taskId", "waitSeconds"], true),
	tool("generate_image", "Generate an image", ["canvasId", "prompt", "near"]),
];
const names = contractNames(contract(server));
const cli = cliCommands(ROOT);
const check = (text: string, with_ = names) => unknownNames(text, "words.md", with_, cli);

describe("the skill's names are the contract's", () => {
	test("the words as they are name nothing the pinned contract lacks", () => {
		expect(() => generate(loadManifest())).not.toThrow();
	});

	test("a tool, an input of that tool or a status the server doesn't have is caught, with where it is", () => {
		expect(check("Call `make_movie` first.\nThen `generate_image { prompt, approveCredits: true }`.")).toEqual([
			"words.md:1: `make_movie` is not a tool, field or status of the server, a CLI command or a host word.",
			"words.md:2: generate_image has no input `approveCredits`.",
		]);
		expect(check('Wait while it says `status: "brewing"`; `quoteAlone` too.')).toEqual([
			'words.md:1: status "brewing" is not one the server\'s answers carry.',
			"words.md:1: `quoteAlone` is not a tool, field or status of the server, a CLI command or a host word.",
		]);
		expect(check("`mcp__plugin_flowith_flowith__brew` and `brew { a }`")).toEqual([
			"words.md:1: `mcp__plugin_flowith_flowith__brew` names a tool the server doesn't have.",
			"words.md:1: `brew` is not a tool of the server.",
		]);
		// An input of another tool is not this one's.
		expect(check("`get_task { prompt }`")).toEqual(["words.md:1: get_task has no input `prompt`."]);
	});

	test("what the server, the CLI and the hosts have passes, a span broken over two lines included", () => {
		expect(
			check(
				'`list { canvasId, path, links: true }` · `get_task { taskId,\n  waitSeconds: 50 }` · `status: "needs_canvas"` · `handoffUrl` · `cw sync <dir>` · `look` · `iab` · `NOT_LOGGED_IN` · `status: "refused"`\n```bash\ncw call make_movie `x`\n```',
			),
		).toEqual([]);
	});

	test("an input renamed on the server fails where the words still use the old name", () => {
		const renamed = contractNames(
			contract([
				...server.filter((t) => t.name !== "get_task"),
				tool("get_task", "Wait for work", ["taskId", "waitFor"]),
			]),
		);
		expect(check("Wait: `get_task { taskId,\n waitSeconds: 3600 }`.", renamed)).toEqual([
			"words.md:1: get_task has no input `waitSeconds`.",
		]);
		const lost = contractNames(contract(server.filter((t) => t.name !== "get_task")));
		expect(check("then wait (`get_task`)", lost)).toEqual([
			"words.md:1: `get_task` is not a tool, field or status of the server, a CLI command or a host word.",
		]);
	});

	test("SKILL.md's tool list and Claude Code's read-only rules are the contract's", () => {
		expect(skillRegions(names).tools).toBe(
			"`list` List the canvas · `get_task` Wait for work · `generate_image` Generate an image",
		);
		expect(readOnlyTools(names)).toEqual(["list", "get_task"]);
		const pinned = pinnedNames();
		const skill = generate(loadManifest()).get("SKILL.md")!.replace(/\s+/g, " ");
		for (const each of pinned.userTools) expect(skill).toContain(`\`${each.name}\` ${each.title}`);
		for (const spends of ["generate_image", "write", "delete", "open_budget"])
			expect(readOnlyTools(pinned)).not.toContain(spends);
	});
});
