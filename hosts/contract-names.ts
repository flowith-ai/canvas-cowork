/**
 * The names the skill may use, from the pinned MCP contract (scripts/__tests__/fixtures/mcp-contract.json, which
 * creater-agent publishes at /creator/mcp-contract.json and the contract sync pins after each deployment), and the check
 * that the skill's words use no other (Koho 12-09, 「自动更新机制」: the skill follows the server by mechanism).
 *
 * What the server tells an agent itself (its instructions, each tool's description and input, every answer's message)
 * is not repeated in the skill; what the skill still names, it names from here:
 * - the list of Flowith's tools in SKILL.md and the tools Claude Code may run without asking are generated from the
 *   contract (hosts/generate.ts);
 * - every other name the skill's words put in backticks must be one the contract has (a tool, an input field, an answer
 *   status or field, list_models' answer), a command of this repository's CLI, or one of HOST_WORDS below.
 *   `tool { a, b: … }` is checked against that tool's own input, and `status: "x"` against the answers' statuses.
 * A name the contract lost makes generation fail: no release goes out teaching it, and the contract sync's pull request
 * stays red until the words change.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { McpContract } from "../scripts/mcp-contract.ts";

/** Words of the hosts and of this CLI's own output that the skill names in backticks: none is Flowith's server's. */
export const HOST_WORDS = new Set([
	// Hosts: Claude Code's sign-in tool, Codex's thread tool and in-app browser, the hosts' ids, a shell.
	"authenticate",
	"create_thread",
	"iab",
	"cua",
	"visibility",
	"markDeliverable",
	"markHandoff",
	"antigravity",
	"workbuddy",
	"dsh",
	"claude",
	"codex",
	"agy",
	"npx",
	"bun",
	"cw",
	"flowith",
	"clientInfo",
	"mcpServers",
	"node_modules",
	"en",
	"zh",
	// This CLI's JSON (cw new --json, cw sync's report, cw call's errors) and its presets.
	"browserHandoff",
	"keptHere",
	"handedBack",
	"isError",
	"seq",
	"removed",
	"took",
	"visible",
	"blueHour",
	"closeUp",
	"held",
	"yoursAt",
	"file",
	"pictures",
	"voiceover",
]);

/** Statuses this CLI answers with itself: `refused`, a call the tool's input refused (scripts/commands/hosted.ts). */
const CLI_STATUSES = new Set(["refused"]);

/**
 * The answers' statuses and fields as creater-agent's contract lists them (creator-mcp-answers.ts), for a pin made
 * before it published them: read only while the pinned contract has no `outputs.answers`. The next pin has them and
 * this set is no longer read; delete it then.
 */
const ANSWERS_UNTIL_PINNED = {
	statuses: [
		"answered",
		"cancelled",
		"declined",
		"done",
		"expired",
		"failed",
		"forked",
		"generating",
		"gone",
		"importing",
		"invalid",
		"needs_approval",
		"needs_budget",
		"needs_canvas",
		"needs_top_up",
		"none",
		"not_found",
		"not_open",
		"not_started",
		"open",
		"opened",
		"over_budget",
		"quoted",
		"raised",
		"running",
		"saved",
		"shown_on_card",
		"waiting",
	],
	fields: [
		"budgetId",
		"card",
		"expiresIn",
		"failure",
		"failureClass",
		"handoffUrl",
		"message",
		"next",
		"results",
		"starters",
		"taskId",
		"templates",
		"topUpUrl",
		"url",
	],
};

export interface ContractNames {
	tools: Set<string>;
	/** Each tool's input fields, at any depth. */
	inputs: Map<string, Set<string>>;
	/** Every name the contract has: tools, input fields, answer statuses and fields, list_models' answer. */
	all: Set<string>;
	/** The statuses the server's answers carry. */
	statuses: Set<string>;
	/** The user's tools in the server's order, with their titles. */
	userTools: Array<{ name: string; title: string; readOnly: boolean }>;
}

const fieldsOf = (schema: unknown, into: Set<string>) => {
	if (Array.isArray(schema)) for (const item of schema) fieldsOf(item, into);
	else if (schema && typeof schema === "object")
		for (const [key, value] of Object.entries(schema)) {
			if (key === "properties" && value && typeof value === "object")
				for (const [field, inner] of Object.entries(value)) {
					into.add(field);
					fieldsOf(inner, into);
				}
			else fieldsOf(value, into);
		}
};

export function contractNames(contract: McpContract): ContractNames {
	const tools = new Set<string>();
	const inputs = new Map<string, Set<string>>();
	for (const audience of Object.values(contract.audiences))
		for (const tool of audience.tools) {
			tools.add(tool.name);
			const fields = inputs.get(tool.name) ?? new Set<string>();
			fieldsOf(tool.inputSchema, fields);
			inputs.set(tool.name, fields);
		}
	const all = new Set<string>(tools);
	for (const fields of inputs.values()) for (const field of fields) all.add(field);
	fieldsOf(contract.outputs, all);
	const answers = contract.outputs.answers as { properties?: { status?: { enum?: string[] } } } | undefined;
	if (!answers) for (const field of ANSWERS_UNTIL_PINNED.fields) all.add(field);
	const statusList = answers?.properties?.status?.enum ?? ANSWERS_UNTIL_PINNED.statuses;
	const statuses = new Set(statusList);
	for (const status of statusList) all.add(status);
	const userTools = contract.audiences.user.tools.map((tool) => {
		const annotations = (tool.annotations ?? {}) as { title?: string; readOnlyHint?: boolean };
		return { name: tool.name, title: annotations.title ?? tool.name, readOnly: annotations.readOnlyHint === true };
	});
	return { tools, inputs, all, statuses, userTools };
}

/** This CLI's command names (scripts/index.ts and its on-canvas commands), read from their sources. */
export function cliCommands(root: string): Set<string> {
	const names = new Set<string>();
	const table = (file: string, start: string) => {
		const text = readFileSync(join(root, file), "utf8");
		const from = text.indexOf(start);
		if (from < 0) throw new Error(`${file} has no ${start}: the skill check reads the CLI's commands from it.`);
		const block = text.slice(from, text.indexOf("\n};", from));
		for (const [, name] of block.matchAll(/^\t([a-z][a-z-]*):/gm)) names.add(name!);
	};
	table("scripts/index.ts", "const COMMANDS");
	table("scripts/commands/on-canvas.ts", "export const ON_CANVAS");
	return names;
}

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*$/;
/** A Claude Code permission rule for one of a plugin's tools: its tool is the part after the server's name. */
const CLAUDE_CODE_RULE = /^mcp__plugin_[a-z-]+_[a-z]+__([a-z_]+)$/;
const CLAUDE_CODE_SERVER_RULE = /^mcp__plugin_[a-z-]+_[a-z]+$/;

/** The keys of a call's `{ a, b: 1, c: { … } }`: each top-level item's name before its colon, or the item itself. */
function callKeys(inner: string): string[] {
	const items: string[] = [];
	let depth = 0;
	let item = "";
	for (const char of inner.replace(/"[^"]*"|'[^']*'/g, '""')) {
		if ("{[(".includes(char)) depth++;
		if ("}])".includes(char)) depth--;
		if (char === "," && depth === 0) {
			items.push(item);
			item = "";
		} else item += char;
	}
	items.push(item);
	return items
		.map((each) =>
			each
				.split(":")[0]!
				.trim()
				.replace(/^\.\.\.|…$/, ""),
		)
		.filter((key) => /^[A-Za-z][A-Za-z0-9_]*$/.test(key));
}

/** Every backticked name in `text` that the contract, the CLI and HOST_WORDS don't have, as `path:line: why`. */
export function unknownNames(text: string, path: string, names: ContractNames, cli: Set<string>): string[] {
	const problems: string[] = [];
	const known = (word: string) => names.all.has(word) || cli.has(word) || HOST_WORDS.has(word);
	// Fenced blocks are shell and JSON for the CLI, not names: blanked, keeping their lines.
	const words = text.replace(/^```[^\n]*\n[\s\S]*?^```$/gm, (block) => block.replace(/[^\n]/g, " "));
	const at = (index: number) => `${path}:${words.slice(0, index).split("\n").length}`;
	// A status said as `status: "x"` (or "x" / "y"), in code or in words.
	for (const said of words.matchAll(/status:\s+((?:"[a-z_]+"(?:\s+\/\s+)?)+)/g))
		for (const [, status] of said[1]!.matchAll(/"([a-z_]+)"/g))
			if (!names.statuses.has(status!) && !CLI_STATUSES.has(status!))
				problems.push(`${at(said.index)}: status "${status}" is not one the server's answers carry.`);
	// Each code span, a line break inside it read as a space.
	for (const span of words.matchAll(/`([^`]+)`/g)) {
		const code = span[1]!.replace(/\s+/g, " ").trim();
		const where = at(span.index);
		// `tool { a, b: … }`: the tool, and each field against its own input.
		const call = /^([a-z][a-z_]*) \{(.*)\}$/.exec(code);
		if (call && names.tools.has(call[1]!)) {
			const fields = names.inputs.get(call[1]!)!;
			for (const field of callKeys(call[2]!))
				if (!fields.has(field)) problems.push(`${where}: ${call[1]} has no input \`${field}\`.`);
			continue;
		}
		if (call) {
			problems.push(`${where}: \`${call[1]}\` is not a tool of the server.`);
			continue;
		}
		const rule = CLAUDE_CODE_RULE.exec(code);
		if (rule) {
			if (!names.tools.has(rule[1]!)) problems.push(`${where}: \`${code}\` names a tool the server doesn't have.`);
			continue;
		}
		// Not a name of the server's: a host's whole-server rule, an error code or environment variable (CAPITALS).
		if (CLAUDE_CODE_SERVER_RULE.test(code) || /^[A-Z][A-Z0-9_]*$/.test(code)) continue;
		if (!IDENTIFIER.test(code) || known(code)) continue;
		problems.push(`${where}: \`${code}\` is not a tool, field or status of the server, a CLI command or a host word.`);
	}
	return problems;
}
