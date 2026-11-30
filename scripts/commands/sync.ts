/** Keeping a directory in step with a canvas's shared folder (Flowith Next). */

import { existsSync, mkdirSync, watch } from "node:fs";
import { resolve } from "node:path";
import { type Args, flag, has, num } from "../cli/args.ts";
import { canvasOf, context } from "../cli/context.ts";
import { agentName, log, mode, out } from "../cli/output.ts";
import { canvasUrl } from "../lib/desk.ts";
import {
	assertFolderHost,
	dueHere,
	folderAgent,
	folderHead,
	type FolderState,
	freshState,
	handBack,
	type HeldReport,
	heldReport,
	isEmptyDirectory,
	readState,
	type Round,
	STATE_FILE,
	syncRound,
} from "../lib/folder.ts";
import { CliError, sleep } from "../lib/http.ts";

/** How long a burst of writes here may take before it goes up (an editor saves, a tool writes several files). */
const SYNC_SETTLE_MS = 1_000;
/**
 * How often --watch asks the folder for its latest version, in seconds: others' changes reach the directory about this
 * soon, so the agent edits what the canvas has. Each tick is one small request; a round runs only when something moved.
 */
const WATCH_EVERY_S = 2;

/** What to do about held files, for the agent reading the answer. */
const HELD_NEXT =
	"Held here, never on the canvas: the canvas's file and yours changed the same lines (or the same picture). In each file with markers, keep what should stay between <<<<<<< yours, ======= and >>>>>>> canvas and delete the marker lines; it goes back on the next round once they're gone. For a file with yoursAt (a picture), the canvas's is at path and yours at yoursAt: put the one to keep at path and delete the copy in .flowith-conflicts/.";

/** The log line for held files: `1 conflict held here: 卖点.md — resolve the <<<<<<< markers; it goes back once they're gone`. */
export function heldLine(held: HeldReport[]): string | undefined {
	if (!held.length) return undefined;
	const marked = held.filter((h) => h.markers);
	const aside = held.filter((h) => h.yoursAt);
	const other = held.filter((h) => !h.markers && !h.yoursAt);
	const parts = [
		marked.length
			? `${marked.map((h) => h.path).join(", ")} — resolve the <<<<<<< markers; ${marked.length > 1 ? "they go" : "it goes"} back once they're gone`
			: "",
		...aside.map(
			(h) => `${h.path} — the canvas's is there, yours at ${h.yoursAt}; keep one at ${h.path}, delete the other`,
		),
		other.length ? `${other.map((h) => h.path).join(", ")} — goes back on the next round` : "",
	].filter(Boolean);
	return `${held.length} conflict${held.length > 1 ? "s" : ""} held here: ${parts.join("; ")}`;
}

/** What a round did, as the command answers it. */
function roundReport(canvas: { id: string }, url: string, dir: string, round: Round) {
	const pushed = round.pushed;
	return {
		canvas: canvas.id,
		url,
		dir,
		from: round.base,
		seq: round.seq,
		handedBack: pushed ? pushed.changed : 0,
		...(pushed?.merged ? { merged: true } : {}),
		...(pushed?.conflicts.length ? { conflicts: pushed.conflicts } : {}),
		took: round.pulled.written,
		removed: round.pulled.removed,
		...(round.pulled.kept.length ? { keptHere: round.pulled.kept } : {}),
		...(round.held.length ? { held: round.held } : {}),
		...(round.held.length
			? { next: HELD_NEXT }
			: pushed?.conflicts.length
				? {
						next: "The folder kept both: the newest at each path, this computer's copy beside it as keptAs. Compare them, keep one, delete the other (or the user picks on the canvas: Folder → Conflict), then sync again.",
					}
				: {}),
	};
}

/**
 * sync <dir>: keeps a directory on this computer in step with the canvas's shared folder (Flowith Next only), so an
 * agent here works on the canvas's files directly. A round hands what changed here back as one version, made on the
 * version the directory was last in step with (the folder merges it with what changed meanwhile; a real conflict is
 * held here with conflict markers, never put on the canvas), then takes the folder's latest. --watch keeps doing so:
 * what changes here goes up a moment later, and others' versions come down within --every seconds (2 by default).
 * --dry-run says what a round would do, sending nothing.
 */
export async function cmdSync(a: Args) {
	const target = a.pos[0];
	if (!target || a.pos.length > 1)
		throw new CliError("Name one directory: `sync <dir>` (made when missing).", "INVALID_PARAM");
	const dir = resolve(target);
	const ctx = await context(a);
	// Before anything is sent: flowith.io has no canvas folder yet.
	assertFolderHost(ctx.session.workerURL);
	const canvas = await canvasOf(ctx, a);
	const url = canvasUrl(ctx.site, canvas.id);
	let state: FolderState | undefined = readState(dir);
	if (state && (state.canvasId !== canvas.id || state.workerURL !== ctx.session.workerURL))
		throw new CliError(
			`${dir} is kept in step with another canvas's folder (${state.canvasId}${state.workerURL !== ctx.session.workerURL ? `, on ${state.workerURL}` : ""}). Use another directory, or --canvas that canvas.`,
			"FOLDER_CANVAS_MISMATCH",
		);
	const head = await folderHead(ctx.api, canvas.id);
	if (!state) {
		if (head && !isEmptyDirectory(dir))
			throw new CliError(
				`${dir} has files and was never synced, and the canvas folder has files too: nothing is merged blind. Sync into an empty directory, then copy yours in.`,
				"FOLDER_NOT_EMPTY",
			);
		state = freshState(ctx.session.workerURL, canvas.id);
	}
	const agent = folderAgent(agentName(a) === "other" ? "local" : agentName(a));
	const message = flag(a, "message") ?? "Synced from a directory on this computer";

	if (mode.dryRun) {
		const local = existsSync(dir) ? handBack(dir, state) : { changed: [], deleted: [] };
		const held = existsSync(dir) ? heldReport(dir, state) : [];
		return out({
			canvas: canvas.id,
			url,
			dir,
			seq: state.seq,
			head: head?.seq ?? null,
			toHandBack: { changed: local.changed.map((f) => f.path), deleted: local.deleted },
			...(held.length ? { held } : {}),
			toTake: (head?.seq ?? null) !== state.seq,
			agent,
			dryRun: true,
		});
	}
	mkdirSync(dir, { recursive: true });
	if (!has(a, "watch")) {
		const { round } = await syncRound(ctx.api, dir, state, { agent, message });
		const line = heldLine(round.held);
		if (line) log(line);
		return out(roundReport(canvas, url, dir, round));
	}

	const every = (num(a, "every") ?? WATCH_EVERY_S) * 1000;
	if (!(every >= 2_000)) throw new CliError("--every takes seconds, at least 2.", "INVALID_PARAM");
	let wake: (() => void) | undefined;
	let changedHere = false;
	let stopping = false;
	const nudge = () => wake?.();
	const watcher = watch(dir, { recursive: true }, (_event, name) => {
		const path = String(name ?? "")
			.split("\\")
			.join("/");
		if (path === STATE_FILE || path.startsWith(`${STATE_FILE}.`) || path.endsWith(".flowith-tmp")) return;
		changedHere = true;
		nudge();
	});
	const stop = () => {
		stopping = true;
		nudge();
	};
	process.once("SIGINT", stop);
	process.once("SIGTERM", stop);
	log(`Keeping ${dir} in step with the folder of ${url} as ${agent}. Ctrl-C stops.`);
	let rounds = 0;
	let first = true;
	try {
		while (!stopping) {
			if (!first)
				await new Promise<void>((r) => {
					wake = r;
					setTimeout(r, every);
				});
			wake = undefined;
			if (stopping) break;
			if (changedHere) await sleep(SYNC_SETTLE_MS);
			changedHere = false;
			// The cheap checks first: this directory, then the folder's head. A full round only when either moved.
			const due =
				dueHere(dir, state) || ((first ? head : await folderHead(ctx.api, canvas.id))?.seq ?? null) !== state.seq;
			first = false;
			if (!due) continue;
			try {
				const done = await syncRound(ctx.api, dir, state, { agent, message });
				state = done.state;
				rounds++;
				const report = roundReport(canvas, url, dir, done.round);
				if (mode.json) out(report);
				const held = heldLine(done.round.held);
				log(
					`v${report.seq ?? "-"}: ${report.handedBack} handed back${report.merged ? " (merged)" : ""}, ${report.took.length} taken, ${report.removed.length} removed${report.conflicts ? `, ${report.conflicts.length} conflict(s): ${report.conflicts.map((c) => c.keptAs).join(", ")}` : ""}${held ? `; ${held}` : ""}`,
				);
			} catch (e) {
				// A network hiccup or a busy folder is tried again next round; signing out, a refusal or the limits are not.
				if (
					e instanceof CliError &&
					["NOT_LOGGED_IN", "FORBIDDEN", "NOT_FOUND", "NEXT_GEN_ONLY", "TOO_LARGE", "FOLDER_STATE_INVALID"].includes(
						e.code,
					)
				)
					throw e;
				log(
					`This round didn't go through (${e instanceof Error ? e.message : String(e)}); trying again in ${every / 1000} s.`,
				);
			}
		}
	} finally {
		watcher.close();
		process.off("SIGINT", stop);
		process.off("SIGTERM", stop);
	}
	if (!mode.json) out({ canvas: canvas.id, url, dir, seq: state.seq, rounds, stopped: true });
}
