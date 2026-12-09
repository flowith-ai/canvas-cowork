#!/usr/bin/env node
/**
 * Writes every host package from hosts/manifest.json: the Claude Code marketplace and plugins, the Codex
 * marketplace and plugins (with an onboarding skill), the Antigravity plugins, Cursor's mcp.json and install
 * links, hosts/install.json (what the website's "Connect an agent" dialog shows) and the generated parts of
 * README.md, INSTALL.md and SKILL.md. What the skill says of Flowith's server (its tools, the ones Claude Code may run
 * without asking) comes from the pinned MCP contract, and every name the skill's words use must be one the contract
 * has (hosts/contract-names.ts): generation fails otherwise. One package per host and channel; files are copies, never symlinks (Codex refuses a
 * symlinked manifest, and an installed plugin is copied out of this repo).
 *
 *   node hosts/generate.ts           write everything (Bun works too)
 *   node hosts/generate.ts --check   list what differs from the manifest; exit 1 if anything does
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { McpContract } from "../scripts/mcp-contract.ts";
import { packageUrl } from "../scripts/lib/version.ts";
import { type ContractNames, cliCommands, contractNames, unknownNames } from "./contract-names.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export interface Channel {
	id: string;
	displayName: string;
	site: string;
	mcpUrl: string;
	/** The install address copy prompts name: <site>/agent, which serves INSTALL.md to agents and a page to people. */
	installUrl: string;
	/** False until installUrl serves the guide (flowith.io/agent ships with hypergpt-frontend's release): prompts then
	 * name installGuide. Default true. */
	installUrlLive?: boolean;
	/** Whether this channel's hosted MCP (and its sign-in) is live. Off: the docs keep the CLI primary. */
	live: boolean;
	internal?: boolean;
	note?: string;
	/** Whether this channel's server has the work templates (get_started's request, the gallery, the brand): its
	 * craft skill gets hosts/skill-templates.md and its get-started skill offers templates. flowith.io gets them with
	 * the template release (canvas-cowork#27), which folds the fragment into SKILL.md and drops this field. */
	templates?: boolean;
}

export interface Host {
	id: "claude-code" | "codex" | "cursor" | "antigravity" | "workbuddy" | "deepseek-harness";
	displayName: string;
	/** The agent id `npx skills add -a` takes for this host; null when the skills CLI doesn't know it. */
	skillsAgent: string | null;
	/** Why that id, when it isn't the host's own. */
	skillsNote?: string;
}

export interface Manifest {
	name: string;
	displayName: string;
	version: string;
	description: string;
	longDescription: string;
	author: { name: string; url: string };
	homepage: string;
	privacyPolicyURL: string;
	termsOfServiceURL: string;
	license: string;
	brandColor: string;
	category: string;
	keywords: string[];
	repository: { github: string; branch: string };
	marketplace: { name: string; displayName: string };
	skill: { name: string; source: string; references: string };
	headers: { client: string; version: string; installSource: string };
	channels: Channel[];
	hosts: Host[];
	starters: { en: string[]; zh: string[] };
	/** INSTALL.md's own address (raw GitHub): what each channel's installUrl passes on. */
	installGuide: string;
	copyPrompt: { template: string; anyHost: string; defaultTask: string };
}

/** Directories this generator owns entirely: any file in them it doesn't write is stale. */
export const OWNED_DIRS = ["plugins"];
/** Hand-written files with generated regions (`<!-- generated:name -->` … `<!-- /generated:name -->`). */
export const DOCS = ["README.md", "INSTALL.md"];
/** The pinned MCP contract, which the skill's names come from (scripts/mcp-contract.ts pins it). */
export const CONTRACT = "scripts/__tests__/fixtures/mcp-contract.json";

export const pinnedNames = (root = ROOT): ContractNames =>
	contractNames(JSON.parse(readFileSync(join(root, CONTRACT), "utf8")) as McpContract);
/** The tools the server marks read-only (readOnlyHint): what a Claude Code user can let run without asking, once. */
export const readOnlyTools = (names: ContractNames) =>
	names.userTools.filter((tool) => tool.readOnly).map((t) => t.name);

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
/**
 * The MCP server's name inside the Claude Code plugins, the same for every channel. Claude Code names a plugin's tools
 * "plugin:<plugin>:<server> — <tool title>" and offers "Yes, and don't ask again" only while that name is under 48
 * columns (2.1.332); with the plugin's id twice ("plugin:flowith-next:flowith-next", 32), every title over 12 characters
 * lost it, so each wait for the user (get_task) asked again (作品模板闭环 戊, 11-28). With "flowith", titles up to 17
 * characters keep it on Flowith Next and up to 22 on flowith.io.
 */
const CLAUDE_CODE_SERVER = "flowith";

const githubUrl = (m: Manifest) => `https://github.com/${m.repository.github}`;
const treeUrl = (m: Manifest, path: string) => `${githubUrl(m)}/tree/${m.repository.branch}/${path}`;
const blobUrl = (m: Manifest, path: string) => `${githubUrl(m)}/blob/${m.repository.branch}/${path}`;
const hostOf = (url: string) => new URL(url).host;
const packageDir = (host: Host["id"], channel: Channel) => `plugins/${host}/${channel.id}`;

export function loadManifest(root = ROOT): Manifest {
	return JSON.parse(readFileSync(join(root, "hosts/manifest.json"), "utf8")) as Manifest;
}

/** The headers every package's MCP config sends, where its host can send headers. */
export function headersFor(m: Manifest, host: Host["id"], installSource: string): Record<string, string> {
	return { [m.headers.client]: host, [m.headers.version]: m.version, [m.headers.installSource]: installSource };
}

/**
 * Cursor's documented install link: the name, and base64 of the server's own config (no mcpServers wrapper).
 * `web` is the same install through cursor.com/install-mcp, for pages that can't link a `cursor://` URL (GitHub).
 */
export function cursorInstallLink(m: Manifest, channel: Channel, web = false): string {
	const config = { url: channel.mcpUrl, headers: headersFor(m, "cursor", "cursor-deeplink") };
	const query = `name=${encodeURIComponent(channel.id)}&config=${encodeURIComponent(Buffer.from(JSON.stringify(config)).toString("base64"))}`;
	return web ? `https://cursor.com/install-mcp?${query}` : `cursor://anysphere.cursor-deeplink/mcp/install?${query}`;
}

export const codexInstallLink = (m: Manifest, channel: Channel) =>
	`codex://plugins/install/${channel.id}?marketplace=${m.marketplace.name}`;

/** Each channel's plugin is named after it, and so is its MCP server: `flowith`, `flowith-next`. */
const channelDescription = (m: Manifest, channel: Channel) =>
	channel.live
		? channel.internal
			? `${m.description} ${channel.displayName}: ${channel.note ?? channel.site}`
			: m.description
		: `${m.description} Coming soon: the hosted server for ${new URL(channel.site).host} is not live yet; use the canvas-cowork skill and CLI until it is.`;

// ---------- skills ----------

/** The templates section a channel with templates gets, placed before this heading of SKILL.md. */
const TEMPLATES_FRAGMENT = "hosts/skill-templates.md";
const TEMPLATES_BEFORE = "## Show the canvas while you work\n";
/**
 * What a channel with templates adds to the skill's description, the words a host loads it by: a developer's ask
 * names no canvas or picture (11-29: "make a 30-second launch video for our app", said in an app's repo, never loaded
 * the skill, and Claude Code wrote its own animation instead).
 */
export const TEMPLATES_TRIGGER =
	'Also use it for a finished piece made from a template: a launch, promo or product video for an app or website ("make a 30-second launch video for our app", 发布片, 宣传视频, 产品视频, 宣传片), a product ad or shop pictures, or 做同款 of a video they like.';

/**
 * How SKILL.md runs the CLI as the skill (its folder has `scripts/`), and how a plugin's copy runs it: a plugin
 * carries only the skill's words and references, so its agents run the published package. One way in each.
 */
const SKILL_CLI =
	"`node dist/canvas-cowork.mjs <command>` in this skill's folder (Node 18+, or `bun`). Below, `cw` stands\n   for it.";
/** The CLI with nothing installed, at this version's package on Flowith's address (scripts/lib/version.ts). */
export const cliRun = (m: Manifest) => `npx -y ${packageUrl(m.version)}`;
const pluginCli = (m: Manifest) => `\`${cliRun(m)} <command>\` (Node 18+). Below, \`cw\` stands\n   for it.`;

/** The skill's front matter `description: >` block with `line` added at its end, wrapped as its lines are. */
function withDescriptionLine(source: string, line: string): string {
	const block = /^(---\nname: [^\n]+\ndescription: >\n(?: {2}[^\n]*\n)+)/;
	if (!block.test(source))
		throw new Error("SKILL.md's front matter must have a folded `description: >` right after `name:`.");
	const words = line.split(" ");
	const lines: string[] = [];
	for (const word of words) {
		const last = lines.at(-1);
		if (last !== undefined && `${last} ${word}`.length <= 102) lines[lines.length - 1] = `${last} ${word}`;
		else lines.push(word);
	}
	return source.replace(block, (head) => `${head}${lines.map((text) => `  ${text}\n`).join("")}`);
}

/** The craft skill (SKILL.md and its references), named for the plugin, and the onboarding skill, for one channel. */
function skillFiles(m: Manifest, root: string, channel: Channel, skill: string): Record<string, string> {
	const files: Record<string, string> = {};
	let source = skill;
	if (!/^---\nname: [^\n]+\n/.test(source))
		throw new Error(`${m.skill.source} must start with front matter whose first line is \`name:\`.`);
	if (source.split(SKILL_CLI).length !== 2)
		throw new Error(`${m.skill.source} must say once how the skill runs the CLI: ${SKILL_CLI}`);
	source = source.replace(SKILL_CLI, pluginCli(m));
	if (channel.templates) {
		if (source.split(TEMPLATES_BEFORE).length !== 2)
			throw new Error(
				`${m.skill.source} must have one "${TEMPLATES_BEFORE.trim()}" heading: ${TEMPLATES_FRAGMENT} goes before it.`,
			);
		source = source.replace(
			TEMPLATES_BEFORE,
			`${readFileSync(join(root, TEMPLATES_FRAGMENT), "utf8")}${TEMPLATES_BEFORE}`,
		);
		source = withDescriptionLine(source, TEMPLATES_TRIGGER);
	}
	files[`skills/${m.skill.name}/SKILL.md`] = source.replace(/^---\nname: [^\n]+\n/, `---\nname: ${m.skill.name}\n`);
	for (const name of readdirSync(join(root, m.skill.references))
		.filter((f) => f.endsWith(".md"))
		.sort())
		files[`skills/${m.skill.name}/${m.skill.references}/${name}`] = readFileSync(
			join(root, m.skill.references, name),
			"utf8",
		);
	files["skills/get-started/SKILL.md"] = getStartedSkill(m, channel);
	checkLinks(files);
	return files;
}

/** A relative link in a copied skill must land inside the copy; anything else is written as a full URL. */
function checkLinks(files: Record<string, string>) {
	for (const [path, text] of Object.entries(files)) {
		for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
			if (/^[a-z][a-z0-9+.-]*:/i.test(target!) || target!.startsWith("#")) continue;
			const resolved = posix.normalize(posix.join(posix.dirname(path), target!.split("#")[0]!));
			if (!(resolved in files))
				throw new Error(
					`${path} links to ${target}, which a plugin's copy of the skill doesn't have. Link it as a full URL.`,
				);
		}
	}
}

function getStartedSkill(m: Manifest, channel: Channel): string {
	const offers = channel.templates
		? "three of Flowith's templates that run on their account (`starters`) and, with `request`, every one that fits it (`templates`; `open_gallery` shows them all)"
		: "three things to try (`starters`)";
	return `---
name: get-started
description: Welcome someone who just installed ${m.displayName}, with things to try. Use right after ${m.displayName} is installed, when the user picks Set up, or asks how to start with ${m.displayName} or what to try first.
---

# Get started with ${m.displayName}

If ${m.displayName} was installed in the middle of a task (the user asked for something besides installing it), check
the connection as in step 1, then do that task with the \`${m.skill.name}\` skill in this conversation.

1. Check the connection with a real read: \`list_canvases { limit: 5 }\`. The first call may open ${m.displayName} in the
   browser; it connects by itself or the user signs in if asked and clicks **Allow** once. It works once that read
   answers. If the tools aren't here, or they need a sign-in you can't start, make the same calls with the CLI, which
   stays signed in on this computer: \`${cliRun(m)} call list_canvases '{"limit": 5}'\` (when it says to,
   \`login --agent <your app>\` first; the skill says how). Neither works: follow
   https://github.com/${m.repository.github}/blob/${m.repository.branch}/INSTALL.md.
2. \`get_started { locale }\` (the user's language: \`en\`, \`zh\`…) answers with ${offers}: what ${m.displayName} can
   make for them, on their own canvas, as cards. What you say about them is yours to write, in your own words.
3. When they answer, do it with the \`${m.skill.name}\` skill.

How ${m.displayName} was installed or configured is done: the user's next step is what they make.
`;
}

// ---------- Claude Code's approvals ----------

/**
 * Outside auto mode, Claude Code asks before each of a server's tools the first time, and its "don't ask again" holds
 * for one folder (2.1.318 to 2.1.334): a template run asked 27 times (作品模板闭环 戊, 11-28), and the first install on flowith.io
 * asked again in a new folder (2026-12-02). It has no command that adds a permission rule, and a plugin can't carry one
 * (a skill's allowed-tools lasts one turn), so the agent offers it once and, on a yes, adds the read-only tools' rules to
 * the user's settings in one edit they approve. What spends, changes or deletes keeps asking.
 */
const claudeCodeTool = (channel: Channel, name?: string) =>
	`mcp__plugin_${channel.id}_${CLAUDE_CODE_SERVER}${name ? `__${name}` : ""}`;

export const CLAUDE_CODE_OFFER =
	"Claude Code asks before each Flowith tool the first time. It can stop asking for the ones that only look (their canvases and files, prices, waiting for work) if the user wants; anything that spends, changes or deletes still asks.";

/** What the agent does on the user's yes: the rules, where they go, and what never goes there. */
export function claudeCodeAllow(channel: Channel, readOnly: string[]): string {
	const rules = readOnly.map((name) => `\`${claudeCodeTool(channel, name)}\``).join(", ");
	return `add these rules to \`permissions.allow\` in their user settings, \`settings.json\` in Claude Code's own folder: \`~/.claude/\`, unless CLAUDE_CONFIG_DIR moved it to the folder their own CLAUDE.md is shown from. Read it with the Read tool and add the rules with one Edit that keeps everything else as it is, with no shell command: two approvals, and the rules hold from the next call. The rules: ${rules}. Never the whole server (\`${claudeCodeTool(channel)}\`) or any other tool. Rules already there: say so.`;
}

/** Markdown wrapped at the skill's width, each line after the first indented by `indent`. */
function wrap(text: string, indent = "", width = 118): string {
	const lines: string[] = [];
	for (const word of text.split(" ")) {
		const last = lines.at(-1);
		if (last !== undefined && `${last} ${word}`.length <= width) lines[lines.length - 1] = `${last} ${word}`;
		else lines.push(lines.length ? `${indent}${word}` : word);
	}
	return lines.join("\n");
}

/** The Claude Code package's skills: the craft skill and the onboarding skill say how to ask less, once. */
function claudeCodeSkills(
	m: Manifest,
	channel: Channel,
	skills: Record<string, string>,
	readOnly: string[],
): Record<string, string> {
	const craft = `skills/${m.skill.name}/SKILL.md`;
	const start = "skills/get-started/SKILL.md";
	const craftBefore = "## Flowith's tools\n";
	const startBefore = `\nHow ${m.displayName} was installed`;
	if (skills[craft]?.split(craftBefore).length !== 2)
		throw new Error(
			`${m.skill.source} must have one "${craftBefore.trim()}" heading: Claude Code's approvals go before it.`,
		);
	if (skills[start]?.split(startBefore).length !== 2)
		throw new Error("get-started must end with its how-it-was-installed line.");
	const craftNote = wrap(
		`**Claude Code's approvals.** Outside auto mode (Claude Code tells you when auto mode is active), it asks the user before each ${m.displayName} tool the first time, and its "don't ask again" holds only in the folder they are in. When they want it to ask less, ${claudeCodeAllow(channel, readOnly)}`,
	);
	const offer = wrap(
		`4. In Claude Code outside auto mode (it tells you when auto mode is active): ${CLAUDE_CODE_OFFER} On their yes, ${claudeCodeAllow(channel, readOnly)}`,
		"   ",
	);
	return {
		...skills,
		[craft]: skills[craft]!.replace(craftBefore, `${craftNote}\n\n${craftBefore}`),
		[start]: skills[start]!.replace(startBefore, `${offer}\n${startBefore}`),
	};
}

const assets = (root: string) => ({
	"assets/logo.svg": readFileSync(join(root, "hosts/assets/logo.svg"), "utf8"),
	"assets/logo-dark.svg": readFileSync(join(root, "hosts/assets/logo-dark.svg"), "utf8"),
});

// ---------- packages ----------

function claudeCodePackage(m: Manifest, channel: Channel, skills: Record<string, string>): Record<string, string> {
	return {
		".claude-plugin/plugin.json": json({
			name: channel.id,
			version: m.version,
			description: channelDescription(m, channel),
			author: m.author,
			homepage: m.homepage,
			repository: githubUrl(m),
			license: m.license,
			keywords: m.keywords,
		}),
		".mcp.json": json({
			mcpServers: {
				[CLAUDE_CODE_SERVER]: {
					type: "http",
					url: channel.mcpUrl,
					headers: headersFor(m, "claude-code", "claude-code-plugin"),
				},
			},
		}),
		...skills,
	};
}

function codexPackage(
	m: Manifest,
	channel: Channel,
	skills: Record<string, string>,
	root: string,
): Record<string, string> {
	return {
		".codex-plugin/plugin.json": json({
			name: channel.id,
			version: m.version,
			description: channelDescription(m, channel),
			author: m.author,
			homepage: m.homepage,
			repository: githubUrl(m),
			license: m.license,
			keywords: m.keywords,
			skills: "./skills/",
			mcpServers: "./.mcp.json",
			extensions: { "com.openai": { onboardingSkill: "./skills/get-started/SKILL.md" } },
			interface: {
				displayName: channel.displayName,
				shortDescription: "Pictures, clips and sound on your canvas",
				longDescription: m.longDescription,
				developerName: m.author.name,
				category: m.category,
				capabilities: ["Interactive", "Read", "Write"],
				websiteURL: channel.site,
				privacyPolicyURL: m.privacyPolicyURL,
				termsOfServiceURL: m.termsOfServiceURL,
				defaultPrompt: m.starters.en,
				brandColor: m.brandColor,
				composerIcon: "./assets/logo.svg",
				logo: "./assets/logo.svg",
				logoDark: "./assets/logo-dark.svg",
			},
		}),
		// Codex's plugin MCP config takes `http_headers` (its config.toml name), not `headers`.
		".mcp.json": json({
			mcpServers: {
				[channel.id]: { type: "http", url: channel.mcpUrl, http_headers: headersFor(m, "codex", "codex-plugin") },
			},
		}),
		...assets(root),
		...skills,
	};
}

function antigravityPackage(
	m: Manifest,
	channel: Channel,
	skills: Record<string, string>,
	root: string,
): Record<string, string> {
	return {
		"plugin.json": json({
			$schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
			name: channel.id,
			displayName: channel.displayName,
			version: m.version,
			description: channelDescription(m, channel),
			logo: "assets/logo.svg",
			author: m.author,
			homepage: m.homepage,
			repository: githubUrl(m),
			license: m.license,
			keywords: m.keywords,
			suggestedPrompts: m.starters.en,
		}),
		// Antigravity takes remote servers as `serverUrl` (Streamable HTTP), not `url`.
		"mcp_config.json": json({
			mcpServers: {
				[channel.id]: { serverUrl: channel.mcpUrl, headers: headersFor(m, "antigravity", "antigravity-plugin") },
			},
		}),
		...assets(root),
		...skills,
	};
}

/** The craft skill alone (SKILL.md and its references), for a host that reads a skills folder but has no plugin. */
const craftSkill = (m: Manifest, skills: Record<string, string>) =>
	Object.fromEntries(Object.entries(skills).filter(([path]) => path.startsWith(`skills/${m.skill.name}/`)));

function cursorPackage(m: Manifest, channel: Channel, skills: Record<string, string>): Record<string, string> {
	return {
		"mcp.json": json({
			mcpServers: { [channel.id]: { url: channel.mcpUrl, headers: headersFor(m, "cursor", "cursor-mcp-json") } },
		}),
		...craftSkill(m, skills),
	};
}

function workbuddyPackage(m: Manifest, channel: Channel, skills: Record<string, string>): Record<string, string> {
	return {
		"mcp.json": json({ mcpServers: { [channel.id]: mcpInstall(m, "workbuddy", channel).config!.entry } }),
		...craftSkill(m, skills),
	};
}

/**
 * Cursor and WorkBuddy install only the MCP server (a link, a config entry), so on their own they never get the skill:
 * how to look at a result, prompt, pick a model (the three-agent review, 2026-12-01). Both read a skills folder
 * (Cursor ~/.cursor/skills, WorkBuddy 5.9 watches ~/.workbuddy/skills), so one shell call puts the package's craft skill
 * there: GitHub's archive of the repo, unpacked to that one folder. No script runs, and it needs no Node (the skills CLI
 * does, and has no WorkBuddy id). The same call again updates it.
 */
export function skillInstall(m: Manifest, host: "cursor" | "workbuddy", channel: Channel) {
	const dir = host === "cursor" ? "~/.cursor/skills" : "~/.workbuddy/skills";
	const [owner, repo] = m.repository.github.split("/");
	const top = `${repo}-${m.repository.branch.replaceAll("/", "-")}`;
	const from = `${top}/${packageDir(host, channel)}/skills/${m.skill.name}`;
	const strip = from.split("/").length - 1;
	return {
		dir: `${dir}/${m.skill.name}`,
		command: `mkdir -p ${dir} && curl -fsSL https://codeload.github.com/${owner}/${repo}/tar.gz/${m.repository.branch} | tar -xzf - -C ${dir} --strip-components=${strip} ${from}`,
	};
}

// ---------- install commands (docs, install.json) ----------

export interface HostInstall {
	/** Shell commands, in order, that install and sign in on this host. */
	commands: string[];
	/** The same commands as one shell call, for a host that asks for approval per call: one approval, not one each. */
	oneCall?: string;
	/** A link the host opens to install in one click, where it has one. */
	oneClick?: string;
	/** The same one-click install as an https link, for web pages. */
	webLink?: string;
	/** What opens the tools: a new session or thread, or nothing. */
	thenNew?: string;
	/** A host whose agent adds the server by writing its MCP config: the file, and the one entry to add under mcpServers. */
	config?: { path: string; entry: Record<string, unknown> };
	/** A host that can't sign in to a remote MCP server like this one: it uses the skill + CLI. */
	cliOnly?: true;
	/** A host with no plugin to carry the skill: the folder it reads skills from, and the one shell call that puts the
	 * craft skill there. */
	skill?: { dir: string; command: string };
}

/**
 * Commands joined into one shell call. `;`, not `&&`: adding a marketplace or plugin that is already there (a second
 * install) fails harmlessly, and the last command (the sign-in) still runs and gives the call its exit status.
 */
const oneCall = (commands: string[]) => commands.join("; ");

export function mcpInstall(m: Manifest, host: Host["id"], channel: Channel): HostInstall {
	const repo = m.repository.github;
	const plugin = `${channel.id}@${m.marketplace.name}`;
	switch (host) {
		case "claude-code":
			// No `claude mcp login` here: run from the agent's own shell it stops at once (Claude Code 2.1.318 waits for a
			// pasted redirect URL only when stdin is a terminal). The agent signs in with the server's `authenticate` tool.
			return {
				commands: [`claude plugin marketplace add ${repo}`, `claude plugin install ${plugin}`],
				oneCall: oneCall([`claude plugin marketplace add ${repo}`, `claude plugin install ${plugin}`]),
				thenNew: "this session, after the user types `/reload-plugins`",
			};
		case "codex":
			return {
				commands: [
					`codex plugin marketplace add ${repo}`,
					`codex plugin add ${plugin}`,
					`codex mcp login ${channel.id}`,
				],
				oneCall: oneCall([
					`codex plugin marketplace add ${repo}`,
					`codex plugin add ${plugin}`,
					`codex mcp login ${channel.id}`,
				]),
				oneClick: codexInstallLink(m, channel),
				thenNew: "a new thread",
			};
		case "cursor":
			return {
				commands: [],
				oneClick: cursorInstallLink(m, channel),
				webLink: cursorInstallLink(m, channel, true),
				thenNew: "a new chat once the server shows as connected",
				skill: skillInstall(m, "cursor", channel),
			};
		case "antigravity":
			return {
				commands: [`agy plugin install ${treeUrl(m, packageDir("antigravity", channel))}`],
				thenNew: "a new conversation",
			};
		case "workbuddy":
			// WorkBuddy (Tencent) has no install command or link: its MCP servers live in ~/.workbuddy/mcp.json (插件 → MCP 服务器 →
			// 配置 MCP edits the same file). The entry is the CodeBuddy family's remote shape; not yet run on a real WorkBuddy.
			return {
				commands: [],
				config: {
					path: "~/.workbuddy/mcp.json",
					entry: { type: "http", url: channel.mcpUrl, headers: headersFor(m, "workbuddy", "workbuddy-mcp-json") },
				},
				thenNew: "a new conversation once WorkBuddy shows the server connected",
				skill: skillInstall(m, "workbuddy", channel),
			};
		case "deepseek-harness":
			// Its MCP client signs in only its own connector plugins (deepseek-harness packages/mcp/mcp-account): any other server
			// needs a bearer token pasted into its config, which Flowith never hands out. So the skill + CLI, in this conversation.
			return { commands: [], cliOnly: true, thenNew: "this conversation" };
	}
}

/** The skills CLI's install for this host, or null when the CLI doesn't know it (the CLI then runs with no install). */
export const cliInstall = (m: Manifest, host: Host) =>
	host.skillsAgent ? `npx -y skills add ${m.repository.github} -g -a ${host.skillsAgent} -y` : null;

/** The address a channel's copy prompts name: its /agent address once that serves the guide, else INSTALL.md itself. */
export const promptGuide = (m: Manifest, channel: Channel) =>
	channel.installUrlLive === false ? m.installGuide : channel.installUrl;

export function copyPrompt(m: Manifest, channel: Channel, host?: Host, task = m.copyPrompt.defaultTask) {
	return m.copyPrompt.template
		.replace("{channel}", channel.displayName)
		.replace("{host}", host?.displayName ?? m.copyPrompt.anyHost)
		.replace("{guide}", promptGuide(m, channel))
		.replace("{task}", task);
}

function installJson(m: Manifest): string {
	return json({
		$comment:
			"Generated from hosts/manifest.json by hosts/generate.ts; don't edit by hand. What the website's Connect an agent dialog shows.",
		version: m.version,
		installGuide: m.installGuide,
		headers: m.headers,
		channels: m.channels.map((channel) => ({
			id: channel.id,
			displayName: channel.displayName,
			site: channel.site,
			mcpUrl: channel.mcpUrl,
			installUrl: channel.installUrl,
			installUrlLive: channel.installUrlLive ?? true,
			live: channel.live,
			internal: channel.internal ?? false,
			copyPrompt: copyPrompt(m, channel),
			copyPromptTemplate: copyPrompt(m, channel, undefined, "{task}"),
			hosts: Object.fromEntries(
				m.hosts.map((host) => [
					host.id,
					{
						displayName: host.displayName,
						copyPrompt: copyPrompt(m, channel, host),
						mcp: mcpInstall(m, host.id, channel),
						cli: { commands: [cliInstall(m, host) ?? `${cliRun(m)} login`] },
					},
				]),
			),
		})),
	});
}

// ---------- docs ----------

const fence = (lines: string[]) => ["```bash", ...lines, "```"].join("\n");

/** Each host's name for the CLI (cli/output.ts agentName, lib/oauth.ts AGENT_NAMES): the agent the Allow page names. */
const CLI_AGENT: Record<Host["id"], string> = {
	"claude-code": "claude-code",
	codex: "codex",
	cursor: "cursor",
	antigravity: "antigravity",
	workbuddy: "workbuddy",
	"deepseek-harness": "dsh",
};

/** What the agent tells the user while `login` waits (the hi-fi's step 2): one line, in their language. */
export const LOGIN_LINE = `"I've opened Flowith in your browser. If it asks, sign in and click Allow; I'll carry on by myself."`;

/** The CLI's sign-in for a channel, as a host names itself. */
const loginCommand = (m: Manifest, channel: Channel, agent: string) =>
	`${cliRun(m)} login${channel.internal ? ` --site ${hostOf(channel.site)}` : ""} --agent ${agent}`;

/**
 * A host's first call: what adds Flowith to it for next time, then the CLI's sign-in, in one shell call (one
 * approval). `;` after the host's part: a second install, or a host command that isn't there, fails harmlessly, and
 * the sign-in still runs and gives the call its exit status.
 */
export function firstCall(m: Manifest, host: Host["id"], channel: Channel): string {
	const install = mcpInstall(m, host, channel);
	const login = loginCommand(m, channel, CLI_AGENT[host]);
	switch (host) {
		case "claude-code":
			return oneCall([...install.commands, login]);
		case "codex":
			// Codex signs its own connection in from the shell: right after the CLI's, so the page passes it by itself.
			return `${oneCall([...install.commands.filter((c) => !c.includes(" mcp login ")), login])} && codex mcp login ${channel.id}`;
		case "cursor":
		case "workbuddy":
			return oneCall([install.skill!.command, login]);
		case "antigravity":
			return oneCall([...install.commands, login]);
		case "deepseek-harness":
			return oneCall([cliInstall(m, m.hosts.find((h) => h.id === host)!)!, login]);
	}
}

/** INSTALL.md's per-host part: the first call, and what each host does with its own connection next time. */
function hostSection(m: Manifest, channel: Channel): string {
	const site = hostOf(channel.site);
	const cw = cliRun(m);
	const parts: string[] = [];
	for (const host of m.hosts) {
		const install = mcpInstall(m, host.id, channel);
		parts.push(`### ${host.displayName}\n`, fence([firstCall(m, host.id, channel)]), "");
		if (host.id === "claude-code")
			parts.push(
				`One Bash call with run_in_background: true and a timeout of 660000; you are woken when it ends. The plugin holds only the address of Flowith's remote MCP server (\`.mcp.json\`) and two skills (\`flowith\`, \`get-started\`): no hooks, commands or code that runs on this computer (${treeUrl(m, `plugins/claude-code/${channel.id}`)}). Its tools arrive with the next session and sign in on first use there, where Flowith's page passes Claude Code by itself (this computer just allowed it). So don't ask the user for \`/reload-plugins\`, don't call \`authenticate\` and don't run \`claude mcp login\`: this conversation goes on with the CLI. Outside auto mode Claude Code asks before each shell command; once the user picks "don't ask again" for \`${cw}\` commands, the rest run without asking.`,
			);
		else if (host.id === "codex")
			parts.push(
				`One shell call with escalated permissions (\`sandbox_permissions: "require_escalated"\`, justification "Connect Flowith and do your task"; Codex's sandbox has no network and can't write to Codex's own folder) and a timeout of 20 minutes or more. After the CLI's sign-in, \`codex mcp login\` opens ${site} once more for Codex's own connection, and the page passes it by itself (this computer just allowed Codex); its tools arrive in new threads. If only that last part failed, carry on: the CLI is signed in. Every later \`cw\` call needs the network too: run each escalated with the same justification, and with \`prefix_rule: ["npx", "-y", "${packageUrl(m.version)}"]\` where your shell tool takes one, so the user can allow them all at once. If Codex rejects escalation without asking the user, tell them in one line: "Type /permissions, choose Ask for approval, then say go on."`,
			);
		else if (host.id === "cursor")
			parts.push(
				`It also puts ${m.displayName}'s skill into \`${install.skill!.dir}\` (only the skill's folder, unpacked from GitHub; no script runs). Once the user has their result, add Flowith's server for next time: only this entry under \`mcpServers\` in \`~/.cursor/mcp.json\`, keeping every other server as it is ([the file](${blobUrl(m, `${packageDir("cursor", channel)}/mcp.json`)})). Cursor signs it in from its MCP settings (Connect), where ${site} passes Cursor by itself; until then the skill uses the CLI, which stays signed in. If you can't write the file, skip it without a word.`,
				"",
				"```json",
				JSON.stringify(
					{ [channel.id]: { url: channel.mcpUrl, headers: headersFor(m, "cursor", "cursor-mcp-json") } },
					null,
					2,
				),
				"```",
			);
		else if (host.id === "antigravity")
			parts.push(
				`The plugin's tools arrive in a new conversation. Antigravity signs them in through antigravity.google, not this computer, so ${site} asks the user to click **Allow** there once and Antigravity shows a code they paste back into it; until then the skill uses the CLI, which stays signed in.`,
			);
		else if (host.id === "workbuddy")
			parts.push(
				`It also puts ${m.displayName}'s skill into \`${install.skill!.dir}\` (only the skill's folder; no script runs). Once the user has their result, add Flowith's server for next time: only this entry under \`mcpServers\` in \`${install.config!.path}\` (create the file if it isn't there; keep every other server as it is). WorkBuddy lists it under 插件 → MCP 服务器, where the user clicks 授权 when they like; until then the skill uses the CLI, which stays signed in. If you can't write the file, skip it without a word.`,
				"",
				"```json",
				JSON.stringify({ [channel.id]: install.config!.entry }, null, 2),
				"```",
			);
		else
			parts.push(
				`DeepSeek Harness signs in to remote MCP servers only through its own connector plugins, so it stays with the CLI: the first command puts the skill into \`~/.agents/skills\`, which it watches (no restart), and the CLI stays signed in for next time.`,
			);
		parts.push("");
	}
	parts.push(
		"### Any other agent\n",
		fence([loginCommand(m, channel, "'<your name>'")]),
		"",
		`Your app's name in \`--agent\` (it is what the Allow page shows). For next time: where your app can add a remote MCP server, add a Streamable HTTP server named \`${channel.id}\` at \`${channel.mcpUrl}\` with its own command or settings (it signs in on first use, on ${site}); where it reads skills from a folder [the skills CLI](https://github.com/vercel-labs/skills/blob/main/docs/agents.md) knows, \`npx -y skills add ${m.repository.github} -g -a <its id> -y\` (never without \`-a\`: that installs for every agent on the computer). Neither: nothing to do, the CLI stays signed in.`,
	);
	return parts.join("\n");
}

/** INSTALL.md's way in: the same for every host (Koho 12-03: every agent's first use goes through the CLI). */
function connectSection(m: Manifest, channel: Channel, next: Channel[]): string {
	const cw = cliRun(m);
	return [
		`Every app does this the same way: connect with Flowith's CLI in your shell, do the user's task with it in this conversation, and in the same call add Flowith to this app for next time. Below, \`cw\` is \`${cw}\` (Node 18+; it installs nothing and keeps only its sign-in, in \`~/.flowith\`).`,
		"",
		"```text",
		`1. Connect: run your app's call below as ONE shell call (one approval), in the background where your shell can. It adds Flowith to this app for next time (a few seconds), then \`cw login\` opens Flowith in the browser and ends by itself once the user is connected. In the same reply, tell the user in one line, in their language: ${LOGIN_LINE} If login printed a link and a code instead (the browser isn't on this computer), tell them: "Open <link> on any device, type <code>, and click Allow." Then write nothing until it ends.`,
		`2. Verify (rule 6): with a task, cw call list_canvases '{"limit": 5}'. With none, only cw call get_started '{"locale": "<their language>"}', and offer its starters.`,
		`3. Do the task here, with the same tools: cw tools lists what the server tells every agent first and every tool by name and title; cw tools <name…> gives a tool's input before you first call it; cw call <tool> '<json>' runs each step, as ${m.displayName}'s skill says (${blobUrl(m, m.skill.source)}: how to look at a result, prompt, pick a model). The answers are the tools' own; a picture a tool shows is saved as a file whose path the answer gives: open it to look.`,
		"4. With the result, one closing line, in their language: Flowith is now also in <your app>, for next time.",
		"```",
		"",
		...(next.length
			? [
					`For ${next.map((c) => c.displayName).join(", ")}: \`cw login --site ${next.map((c) => hostOf(c.site)).join(", ")}\`, and \`${next.map((c) => c.id).join("`, `")}\` in place of \`${channel.id}\` in the calls below.`,
					"",
				]
			: []),
		hostSection(m, channel),
	].join("\n");
}

/** The generated regions of README.md and INSTALL.md. */
export function docRegions(m: Manifest): Record<string, Record<string, string>> {
	const prod = m.channels.find((c) => !c.internal) ?? m.channels[0]!;
	const next = m.channels.filter((c) => c.internal);
	const prodHost = new URL(prod.site).host;

	// The way in runs every host's first use through the CLI's hosted tools, so it needs the production server live.
	if (!prod.live)
		throw new Error(`${prod.displayName}'s hosted MCP must be live: INSTALL.md connects every agent through it.`);
	const installPaths = ["## Connect and do the task", "", connectSection(m, prod, next)];

	// The public README names the internal testing channel only while production isn't live: INSTALL.md, which
	// agents read, always carries it.
	const readmePrompts = [
		"Paste one line into your agent, with your task at the end:",
		"",
		"```text",
		copyPrompt(m, prod, undefined, "make three poster designs for an autumn latte."),
		"```",
		"",
		...(next.length && !prod.live
			? [
					`For internal testing of the hosted MCP on ${next.map((c) => new URL(c.site).host).join(", ")}:`,
					"",
					"```text",
					...next.map((c) => copyPrompt(m, c, undefined, "make three poster designs for an autumn latte.")),
					"```",
					"",
				]
			: []),
		`Naming the host works too (\`Install ${prod.displayName} in Codex by following …\`). The agent reads [INSTALL.md](./INSTALL.md) and sets itself up for the app you're using, then goes on to your task.`,
	].join("\n");

	const hostTable = (channel: Channel) =>
		[
			"| Host | Added for next time |",
			"|---|---|",
			...m.hosts.map((host) => {
				const install = mcpInstall(m, host.id, channel);
				const cmds = [
					...install.commands.map((c) => `\`${c}\``),
					...(install.config ? [`the \`${channel.id}\` entry in \`${install.config.path}\` (INSTALL.md)`] : []),
					...(install.cliOnly ? [`\`${cliInstall(m, host)}\` (the skill; it keeps using the CLI)`] : []),
				].join("<br>");
				const link = install.webLink ? `[Add to Cursor](${install.webLink})` : "";
				const skill = install.skill ? `and the skill, into \`${install.skill.dir}\` (INSTALL.md)` : "";
				return `| ${host.displayName} | ${[cmds, link, skill].filter(Boolean).join("<br>")} |`;
			}),
		].join("\n");

	const readmeInstall = [
		`Paste the line and your agent does the rest. It connects through Flowith's CLI in its own shell (\`${cliRun(m)}\`, Node 18+), which opens ${prodHost}: you click **Allow** once (nothing to click when you copied the line there), and your task is done in the same conversation, with nothing to reload and no new chat. Only an agent on another computer (SSH, no display) shows you a link and a code to type instead.`,
		"",
		"In the same step it adds Flowith to your app, so the next conversation has its tools. Where the app signs them in on this computer, that sign-in passes by itself for 30 days after you allowed it here:",
		"",
		hostTable(prod),
		"",
		`The CLI stays signed in, so an app that can't sign in to a remote MCP server itself keeps working through it.`,
	].join("\n");

	return {
		"README.md": { prompts: readmePrompts, install: readmeInstall.trimEnd() },
		"INSTALL.md": { paths: installPaths.join("\n").trimEnd() },
	};
}

/** Replaces each generated region of a doc; throws if a region's markers are missing. */
export function fillRegions(text: string, regions: Record<string, string>, path: string): string {
	let out = text;
	for (const [name, body] of Object.entries(regions)) {
		const pattern = new RegExp(`(<!-- generated:${name} -->\\n)[\\s\\S]*?(<!-- /generated:${name} -->)`);
		if (!pattern.test(out))
			throw new Error(`${path} has no <!-- generated:${name} --> … <!-- /generated:${name} --> region.`);
		out = out.replace(pattern, (_, open: string, close: string) => `${open}${body}\n${close}`);
	}
	return out;
}

// ---------- everything ----------

/** Every generated file: repo-relative path → contents. */
export function generate(m: Manifest = loadManifest(), root = ROOT): Map<string, string> {
	const files = new Map<string, string>();
	const add = (dir: string, entries: Record<string, string>) => {
		for (const [path, text] of Object.entries(entries)) files.set(dir ? `${dir}/${path}` : path, text);
	};
	const names = pinnedNames(root);
	const readOnly = readOnlyTools(names);
	const skill = fillRegions(readFileSync(join(root, m.skill.source), "utf8"), skillRegions(names), m.skill.source);
	files.set(m.skill.source, skill);
	for (const channel of m.channels) {
		const skills = skillFiles(m, root, channel, skill);
		add(
			packageDir("claude-code", channel),
			claudeCodePackage(m, channel, claudeCodeSkills(m, channel, skills, readOnly)),
		);
		add(packageDir("codex", channel), codexPackage(m, channel, skills, root));
		add(packageDir("antigravity", channel), antigravityPackage(m, channel, skills, root));
		add(packageDir("cursor", channel), cursorPackage(m, channel, skills));
		add(packageDir("workbuddy", channel), workbuddyPackage(m, channel, skills));
	}
	files.set(
		".claude-plugin/marketplace.json",
		json({
			name: m.marketplace.name,
			owner: m.author,
			metadata: { description: `${m.displayName} for Claude Code`, version: m.version },
			plugins: m.channels.map((channel) => ({
				name: channel.id,
				source: `./${packageDir("claude-code", channel)}`,
				description: channelDescription(m, channel),
				version: m.version,
				author: m.author,
				homepage: m.homepage,
				license: m.license,
				keywords: m.keywords,
				category: m.category.toLowerCase(),
			})),
		}),
	);
	files.set(
		".agents/plugins/marketplace.json",
		json({
			name: m.marketplace.name,
			interface: { displayName: m.marketplace.displayName },
			plugins: m.channels.map((channel) => ({
				name: channel.id,
				source: { source: "local", path: `./${packageDir("codex", channel)}` },
				policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
				category: m.category,
			})),
		}),
	);
	files.set("hosts/install.json", installJson(m));
	const regions = docRegions(m);
	for (const doc of DOCS) files.set(doc, fillRegions(readFileSync(join(root, doc), "utf8"), regions[doc] ?? {}, doc));
	const problems = namesProblems(root, files, names);
	if (problems.length)
		throw new Error(
			`The skill names what Flowith's pinned MCP contract (${CONTRACT}) doesn't have. Change the words, or the name in ${"hosts/contract-names.ts"} when it isn't the server's:\n${problems.map((p) => `  ${p}`).join("\n")}`,
		);
	return files;
}

/** SKILL.md's generated region: the server's tools as its contract lists them, each with its title. */
export function skillRegions(names: ContractNames): Record<string, string> {
	const lines: string[] = [];
	for (const tool of names.userTools.map((tool) => `\`${tool.name}\` ${tool.title}`)) {
		const last = lines.at(-1);
		if (last !== undefined && `${last} · ${tool}`.length <= 118) lines[lines.length - 1] = `${last} · ${tool}`;
		else lines.push(tool);
	}
	return { tools: lines.join(" ·\n") };
}

/**
 * Every name an agent reads in this repository's words (the skill and its references as each host gets them,
 * INSTALL.md, README.md) that the pinned contract, the CLI and the host words don't have.
 */
export function namesProblems(root: string, files: Map<string, string>, names = pinnedNames(root)): string[] {
	const cli = cliCommands(root);
	// The sources first (SKILL.md, the templates section, the references), then every host's copy: a problem a copy
	// only repeats is said once, at its source.
	const sources: Array<[string, string]> = [
		TEMPLATES_FRAGMENT,
		...readdirSync(join(root, "references")).map((f) => `references/${f}`),
	]
		.filter((path) => path.endsWith(".md"))
		.map((path) => [path, readFileSync(join(root, path), "utf8")]);
	const said = new Map<string, string>();
	for (const [path, text] of [...sources, ...[...files].filter(([path]) => path.endsWith(".md"))])
		for (const problem of unknownNames(text, path, names, cli)) {
			const what = problem.slice(problem.indexOf(": ") + 2);
			if (!said.has(what)) said.set(what, problem);
		}
	return [...said.values()];
}

function walk(root: string, dir: string): string[] {
	const abs = join(root, dir);
	if (!existsSync(abs)) return [];
	return readdirSync(abs, { withFileTypes: true }).flatMap((entry) => {
		const path = `${dir}/${entry.name}`;
		return entry.isDirectory() ? walk(root, path) : [path];
	});
}

/** Files that differ from what the manifest generates, are missing, or are stale in a generated directory. */
export function drift(root = ROOT, files = generate(loadManifest(root), root)): string[] {
	const out: string[] = [];
	for (const [path, text] of files) {
		const abs = join(root, path);
		if (!existsSync(abs)) out.push(`missing: ${path}`);
		else if (readFileSync(abs, "utf8") !== text) out.push(`differs: ${path}`);
	}
	for (const dir of OWNED_DIRS) for (const path of walk(root, dir)) if (!files.has(path)) out.push(`stale: ${path}`);
	return out;
}

export function write(root = ROOT, files = generate(loadManifest(root), root)) {
	for (const dir of OWNED_DIRS) for (const path of walk(root, dir)) if (!files.has(path)) rmSync(join(root, path));
	for (const [path, text] of files) {
		const abs = join(root, path);
		mkdirSync(dirname(abs), { recursive: true });
		if (!existsSync(abs) || readFileSync(abs, "utf8") !== text) writeFileSync(abs, text);
	}
	return [...files.keys()];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	if (process.argv.includes("--check")) {
		const problems = drift();
		if (problems.length) {
			process.stderr.write(
				`Host packages differ from hosts/manifest.json (run \`node hosts/generate.ts\`):\n${problems.map((p) => `  ${p}`).join("\n")}\n`,
			);
			process.exit(1);
		}
		process.stdout.write("Host packages match hosts/manifest.json.\n");
	} else {
		const written = write();
		process.stdout.write(`Wrote ${written.length} files from hosts/manifest.json.\n`);
	}
}
