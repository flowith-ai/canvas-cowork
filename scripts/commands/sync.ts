/** Keeping a directory in step with a canvas's shared folder. */

import { mkdirSync, watch } from "node:fs";
import { constants } from "node:os";
import { resolve } from "node:path";
import { type Args, flag, has, num } from "../cli/args.ts";
import { canvasOf, context } from "../cli/context.ts";
import { agentName, log, mode, out } from "../cli/output.ts";
import { canvasUrl } from "../lib/desk.ts";
import {
	dueHere,
	FLOWITH_DIR,
	type FolderState,
	folderAgent,
	folderRev,
	freshState,
	type Held,
	heldHere,
	layFlowith,
	leftHere,
	look,
	readState,
	type Round,
	SETTLE_MS,
	STATE_FILE,
	syncRound,
} from "../lib/folder.ts";
import { CliError, sleep } from "../lib/http.ts";

/**
 * How often --watch asks whether the canvas changed, in seconds: others' changes reach the directory about this soon, so
 * the agent edits what the canvas has. Each tick is one small request; a round runs only when something moved.
 */
const WATCH_EVERY_S = 2;
/** What ends --watch: signed out, refused, the folder's limits, a broken record. Anything else is tried again. */
const FATAL = ["NOT_LOGGED_IN", "FORBIDDEN", "NOT_FOUND", "TOO_LARGE", "FOLDER_STATE_INVALID", "FOLDER_NOT_EMPTY"];
const fatal = (e: unknown) => e instanceof CliError && FATAL.includes(e.code);
/** How long --watch waits after `failures` failures in a row (a network blip, a busy worker): 2 s, doubling, at most 30. */
const retryIn = (failures: number) => Math.min(2_000 * 2 ** (failures - 1), 30_000);
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What to do about held files, for the agent reading the answer. */
const HELD_NEXT =
	"Changed here and on the canvas since the last round: the canvas's file is at path, and yours was set aside at yoursAt, whole. Bring what should stay of yours into path (or put yours there to keep it instead), then delete the copy; what you leave at path goes back on the next round.";

/** The log line for held files: `1 conflict held here: 卖点.md — the canvas's is there, yours at …; bring yours in, then delete it`. */
export function heldLine(held: Held[]): string | undefined {
	if (!held.length) return undefined;
	const parts = held.map(
		(h) => `${h.path} — the canvas's is there, yours at ${h.yoursAt}; bring yours in, then delete it`,
	);
	return `${held.length} conflict${held.length > 1 ? "s" : ""} held here: ${parts.join("; ")}`;
}

/** What a round did, as the command answers it. */
function roundReport(canvas: { id: string }, url: string, dir: string, round: Round) {
	return {
		canvas: canvas.id,
		url,
		dir,
		handedBack: round.handedBack,
		took: round.took,
		removed: round.removed,
		...(round.kept.length ? { keptHere: round.kept } : {}),
		...(round.held.length ? { held: round.held, next: HELD_NEXT } : {}),
	};
}

/**
 * sync <dir>: keeps a directory on this computer in step with the canvas's shared folder, so an agent here works on the
 * canvas's files directly. A round hands what changed here back and takes what changed there; a file both changed is
 * the canvas's at its path, with this computer's set aside whole (lib/folder.ts). --watch keeps doing so: what changes
 * here goes up a moment later, and others' changes come down within --every seconds (2 by default); a network blip
 * doesn't end it (it tries again, later each time), and Ctrl-C hands back what changed here, then stops. --dry-run says
 * what a round would do, sending nothing.
 */
export async function cmdSync(a: Args) {
	const target = a.pos[0];
	if (!target || a.pos.length > 1)
		throw new CliError("Name one directory: `sync <dir>` (made when missing).", "INVALID_PARAM");
	const dir = resolve(target);
	const ctx = await context(a);
	const canvas = await canvasOf(ctx, a);
	const url = canvasUrl(ctx.site, canvas.id);
	const synced = readState(dir);
	if (synced && (synced.canvasId !== canvas.id || synced.workerURL !== ctx.session.workerURL))
		throw new CliError(
			`${dir} is kept in step with another canvas's folder (${synced.canvasId}${synced.workerURL !== ctx.session.workerURL ? `, on ${synced.workerURL}` : ""}). Use another directory, or --canvas that canvas.`,
			"FOLDER_CANVAS_MISMATCH",
		);
	const state: FolderState = synced ?? freshState(ctx.session.workerURL, canvas.id);
	const agent = folderAgent(agentName(a) === "other" ? "local" : agentName(a));
	const message = flag(a, "message") ?? "Synced from a directory on this computer";

	if (mode.dryRun) {
		const { plan } = await look(ctx.api, dir, state);
		const held = heldHere(dir, state);
		return out({
			canvas: canvas.id,
			url,
			dir,
			toHandBack: {
				changed: plan.send.map((file) => file.path),
				moved: plan.move.map(({ from, path }) => ({ from, to: path })),
				deleted: plan.drop.map((file) => file.path),
			},
			toTake: plan.take.map(({ listed }) => listed.path),
			toRemove: plan.remove,
			...(held.length ? { held } : {}),
			agent,
			dryRun: true,
		});
	}
	mkdirSync(dir, { recursive: true });
	/** One round; the first lays Flowith's read-only files beside the canvas's (.flowith/): how to read a .cut… */
	let laid = false;
	const sync = async () => {
		const round = await syncRound(ctx.api, dir, state, { agent, message });
		if (!laid) await layFlowith(ctx.api, dir, canvas.id);
		laid = true;
		return round;
	};
	if (!has(a, "watch")) {
		const round = await sync();
		const line = heldLine(round.held);
		if (line) log(line);
		return out(roundReport(canvas, url, dir, round));
	}

	const every = (num(a, "every") ?? WATCH_EVERY_S) * 1000;
	if (!(every >= 2_000)) throw new CliError("--every takes seconds, at least 2.", "INVALID_PARAM");
	let wake: (() => void) | undefined;
	let changedHere = false;
	let stopping = false;
	/** Failures in a row: while one is waited out, a change here doesn't cut the wait short. */
	let failures = 0;
	const watcher = watch(dir, { recursive: true }, (_event, name) => {
		const path = String(name ?? "")
			.split("\\")
			.join("/");
		if (
			path === STATE_FILE ||
			path.startsWith(`${STATE_FILE}.`) ||
			path.startsWith(`${FLOWITH_DIR}/`) ||
			leftHere(path.slice(path.lastIndexOf("/") + 1))
		)
			return;
		changedHere = true;
		if (!failures) wake?.();
	});
	/** Waits `ms`, or until woken: by a stop, or by a change here. */
	const pause = (ms: number) =>
		new Promise<void>((r) => {
			const timer = setTimeout(r, ms);
			wake = () => {
				clearTimeout(timer);
				r();
			};
		}).finally(() => {
			wake = undefined;
		});
	// The first signal lets the running round finish and runs one more, so what changed here meanwhile still goes back;
	// a second one stops at once.
	const stop = (signal: NodeJS.Signals) => {
		if (stopping) process.exit(128 + constants.signals[signal]);
		stopping = true;
		wake?.();
	};
	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
	log(`Keeping ${dir} in step with the folder of ${url} as ${agent}. Ctrl-C hands back what changed here, then stops.`);
	let rounds = 0;
	/** The canvas's rev when a round last looked; none before the first round. */
	let seen: number | null | undefined;
	try {
		for (;;) {
			const last = stopping;
			if (changedHere) await sleep(SETTLE_MS);
			changedHere = false;
			try {
				// The cheap checks first: this directory, then the canvas's rev. A full round only when either moved.
				if (seen === undefined || dueHere(dir, state) || (await folderRev(ctx.api, canvas.id)) !== seen) {
					const [first, holding] = [seen === undefined, Object.keys(state.held).length];
					const round = await sync();
					seen = round.rev;
					rounds++;
					const report = roundReport(canvas, url, dir, round);
					// The look after a hand-back finds this computer's own changes: nothing to say.
					const moved = report.handedBack + report.took.length + report.removed.length;
					if (first || moved || round.held.length !== holding) {
						if (mode.json) out(report);
						const held = heldLine(round.held);
						log(
							`${report.handedBack} handed back, ${report.took.length} taken, ${report.removed.length} removed${held ? `; ${held}` : ""}`,
						);
					}
				}
				failures = 0;
			} catch (e) {
				// A network blip, a busy folder or a file gone mid-look is tried again, later each time in a row; signing out,
				// a refusal or the limits are not.
				if (fatal(e)) throw e;
				if (last)
					throw new CliError(
						`Stopped, but the last round didn't go through (${reason(e)}); what changed here goes back on the next sync.`,
						e instanceof CliError ? e.code : "ERROR",
					);
				failures++;
				log(`This round didn't go through (${reason(e)}); trying again in ${retryIn(failures) / 1000} s.`);
			}
			if (last) break;
			if (!stopping) await pause(failures ? retryIn(failures) : every);
		}
	} finally {
		watcher.close();
		process.off("SIGINT", stop);
		process.off("SIGTERM", stop);
	}
	out({ canvas: canvas.id, url, dir, rounds, stopped: true });
}
