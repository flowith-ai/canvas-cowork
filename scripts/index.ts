#!/usr/bin/env node
/**
 * canvas-cowork — work on a Flowith 3.0 canvas from Claude Code, Codex or any agent with a shell.
 *
 * Every command that changes or makes something is a call of Flowith's hosted tools (the ones a host's own Flowith
 * connection has, at agent.flowith.io/mcp), with the same prices and answers, under this CLI's sign-in; signing in,
 * the folder sync, downloads and the model list stay here. Zero dependencies; Node 22.18+ or Bun, and built into one
 * file for Node 18+ (scripts/build.ts).
 *
 *   node scripts/index.ts <command> [args] [--flags]     (`help` lists everything)
 *   bun scripts/index.ts …  ·  node dist/canvas-cowork.mjs …  ·  npx -y https://edge.flowith.io/cw/canvas-cowork-<version>.tgz …
 */

// First: refuses a Node too old before anything else runs.
import { needsNewerNode } from "./lib/runtime.ts";
import { type Args, BOOLEAN_FLAGS, flag, has, num, parseArgs } from "./cli/args.ts";
import { HELP } from "./cli/help.ts";
import { mode, out } from "./cli/output.ts";
import { cmdCanvases, cmdNew, cmdOpen, cmdUse } from "./commands/canvases.ts";
import {
	cmdCutout,
	cmdEdit,
	cmdExpand,
	cmdImage,
	cmdRetry,
	cmdSound,
	cmdText,
	cmdUpscale,
	cmdVary,
	cmdVideo,
	cmdWait,
} from "./commands/making.ts";
import { cmdCall, cmdTools } from "./commands/hosted.ts";
import { cmdModels } from "./commands/models.ts";
import { ON_CANVAS } from "./commands/on-canvas.ts";
import {
	cmdAdd,
	cmdArrange,
	cmdCopy,
	cmdDelete,
	cmdGroup,
	cmdLink,
	cmdMove,
	cmdNote,
	cmdRename,
	cmdUngroup,
	cmdWrite,
} from "./commands/organising.ts";
import { cmdLook, cmdRead, cmdSave, cmdShots } from "./commands/seeing.ts";
import { cmdCredits, cmdLogin, cmdSpent, cmdWhoami } from "./commands/session.ts";
import { cmdSync } from "./commands/sync.ts";
import { CliError, forbidWrites } from "./lib/http.ts";
import { forgetOldLogin, logout } from "./lib/session.ts";

const COMMANDS: Record<string, (a: Args) => Promise<unknown>> = {
	login: cmdLogin,
	whoami: cmdWhoami,
	status: cmdWhoami,
	credits: cmdCredits,
	tools: cmdTools,
	call: cmdCall,
	logout: async () => {
		const { ended, note } = await logout();
		const oldLogin = forgetOldLogin();
		out({
			signInEnded: ended,
			...(note ? { note } : {}),
			...(oldLogin ? { removedOldLogin: "~/.flowith/bot-session.json" } : {}),
		});
		if (!ended && note?.startsWith("Couldn't")) process.exitCode = 1;
	},
	canvases: cmdCanvases,
	list: cmdCanvases,
	new: cmdNew,
	use: cmdUse,
	switch: cmdUse,
	open: cmdOpen,
	look: cmdLook,
	read: cmdRead,
	shots: cmdShots,
	save: cmdSave,
	image: cmdImage,
	edit: cmdEdit,
	vary: cmdVary,
	video: cmdVideo,
	text: cmdText,
	speech: (a) => cmdSound(a, "voiceover"),
	music: (a) => cmdSound(a, "music"),
	upscale: cmdUpscale,
	cutout: cmdCutout,
	expand: cmdExpand,
	add: cmdAdd,
	note: cmdNote,
	write: cmdWrite,
	move: cmdMove,
	arrange: cmdArrange,
	group: cmdGroup,
	ungroup: cmdUngroup,
	rename: cmdRename,
	link: (a) => cmdLink(a, false),
	unlink: (a) => cmdLink(a, true),
	copy: cmdCopy,
	delete: cmdDelete,
	wait: cmdWait,
	retry: cmdRetry,
	spent: cmdSpent,
	models: cmdModels,
	sync: cmdSync,
	...ON_CANVAS,
};

const GLOBAL_FLAGS = new Set([
	"canvas",
	"agent",
	"bot",
	"json",
	"quiet",
	"help",
	"dry-run",
	"wait",
	"no-wait",
	"timeout",
	"budget",
]);

const PLACEMENT = "title near group into";

const IMAGE_FLAGS = `model ratio size quality n ref transparent background format web-search video pdf ${PLACEMENT}`;

/** What `vary` and `retry` change of the card they make again. */
const AGAIN_FLAGS = "model ratio n title group into";

const COMMAND_FLAGS: Record<string, string> = {
	login: "site no-open code",
	call: "input-file",
	canvases: "limit",
	list: "limit",
	new: "open",
	open: "handoff",
	look: "kind status by",

	shots: "last full out",
	save: "out layers",
	image: IMAGE_FLAGS,
	edit: `${IMAGE_FLAGS} mask`,
	vary: AGAIN_FLAGS,
	retry: AGAIN_FLAGS,
	video: `model ratio duration resolution ref first from last audio no-audio draft extend edit-video ${PLACEMENT}`,
	text: `model ref system title group into`,
	speech: "voice for duration title",
	music: "lyrics duration for instrumental vocals title",
	upscale: "to model",
	expand: "ratio",
	add: "title group into",
	note: "file title group into",
	write: "file",
	move: "to gap right-of left-of below above",
	arrange: "as cols gap",
	tidy: "as gap",
	group: "name",
	spent: "since",
	models: "fresh",
	split: "rows cols",
	angles: "angles",
	relight: "preset",
	layers: "count",
	lipsync: "with",
	motion: "with",
	soundtrack: "voice",
	breakdown: "layout",
	character: "name subject style description",
	cut: "into start",
	stage: "add into title cast",
	shoot: "shots",
	do: "input",
	sync: "watch every message",
};

function validateArgs(a: Args) {
	const localFlags = (COMMAND_FLAGS[a.cmd] ?? "").split(" ");
	for (const [name, values] of a.flags) {
		if (!GLOBAL_FLAGS.has(name) && !localFlags.includes(name))
			throw new CliError(`\`${a.cmd}\` does not accept --${name}. See \`${a.cmd} --help\`.`, "INVALID_PARAM");
		if (BOOLEAN_FLAGS.has(name) && values.some((value) => value !== "true" && value !== "false"))
			throw new CliError(`--${name} is a boolean flag.`, "INVALID_PARAM");
	}
	const seconds = num(a, "timeout");
	if (seconds !== undefined && (seconds <= 0 || seconds * 1000 > 2_147_483_647))
		throw new CliError(
			"--timeout must be a positive number of seconds within the system timer limit.",
			"INVALID_PARAM",
		);
	if (a.cmd === "speech" && flag(a, "voice") === "true")
		throw new CliError("--voice requires a voice id for speech.", "INVALID_PARAM");
}

/** Commands of the previous canvas-cowork and what replaced them. */
const RENAMED: Record<string, string> = {
	"create-canvas": "new",
	gen: "image / video / text",
	submit: "image / video / text",
	"submit-batch": 'image "p1" "p2" … (one call, one group)',
	"read-db": "look / read",
	"list-models": "models",
	upload: "add (puts it on the canvas) or --ref <file>",
	"delete-many": "delete",
	"clean-failed": "delete <card…>",
	recall: "canvases <search> + look",
};

/** Commands whose --dry-run shows what they would do (requests, cards, credits) without doing it. */
const PREVIEWS = new Set([
	"image",
	"edit",
	"vary",
	"retry",
	"video",
	"text",
	"speech",
	"music",
	"upscale",
	"cutout",
	"expand",
	"add",
	"note",
	"delete",
	"sync",
	"split",
	"angles",
	"relight",
	"layers",
	"vectorize",
	"lipsync",
	"motion",
	"soundtrack",
	"breakdown",
	"character",
	"stage",
	"shoot",
]);

/** Commands that only read Flowith: --dry-run leaves them as they are. */
const READS = new Set([
	"whoami",
	"status",
	"credits",
	"tools",
	"canvases",
	"list",
	"look",
	"read",
	"models",
	"spent",
	"wait",
]);

async function main() {
	const a = parseArgs(process.argv.slice(2));
	mode.json = has(a, "json");
	mode.quiet = has(a, "quiet") || mode.json;
	mode.dryRun = has(a, "dry-run");
	if (mode.dryRun && COMMANDS[a.cmd]) {
		if (!PREVIEWS.has(a.cmd) && !READS.has(a.cmd))
			throw new CliError(
				`\`${a.cmd}\` has no dry run: it changes things when it runs. Leave out --dry-run (\`look\` shows the canvas as it is).`,
				"INVALID_PARAM",
			);
		// Whatever a preview misses, nothing that would change the canvas or spend credits leaves the machine.
		forbidWrites();
	}
	if (a.cmd === "help") return void process.stdout.write(HELP);
	if (has(a, "help")) {
		// The help lines that name this command and the lines that carry on from them (indented deeper, or a note in
		// brackets), with the shared notes.
		const named = new RegExp(`(^|[\\s·(])${a.cmd}\\b`);
		const lines: string[] = [];
		let carrying = false;
		for (const line of HELP.split("\n")) {
			carrying = named.test(line) || (carrying && /^ {13,}\S|^ {12}\(/.test(line));
			if (carrying) lines.push(line);
		}
		return void process.stdout.write(`${lines.join("\n") || HELP}\n\n${HELP.slice(HELP.indexOf("Placement"))}`);
	}
	const run = COMMANDS[a.cmd];
	if (!run) {
		const moved = RENAMED[a.cmd];
		throw new CliError(
			moved ? `\`${a.cmd}\` is now: ${moved}. See \`help\`.` : `Unknown command "${a.cmd}". See \`help\`.`,
			"INVALID_PARAM",
		);
	}
	validateArgs(a);
	await run(a);
}

main().catch((e: unknown) => {
	const older = needsNewerNode(e);
	const err =
		e instanceof CliError
			? e
			: older
				? new CliError(older, "UNSUPPORTED")
				: new CliError(e instanceof Error ? e.message : String(e), "ERROR");
	process.stdout.write(
		`${JSON.stringify({ error: err.code, message: err.message, ...(err.data && typeof err.data === "object" && !Array.isArray(err.data) && Object.keys(err.data).length < 8 ? { data: err.data } : {}) })}\n`,
	);
	process.exit(1);
});
