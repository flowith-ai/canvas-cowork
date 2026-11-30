/** Keeping a directory in step with a canvas's shared folder (Flowith Next). */

import { existsSync, mkdirSync, watch } from "node:fs";
import { resolve } from "node:path";
import { type Args, flag, has, num } from "../cli/args.ts";
import { canvasOf, context } from "../cli/context.ts";
import { agentName, log, mode, out } from "../cli/output.ts";
import { canvasUrl } from "../lib/desk.ts";
import {
	assertFolderHost,
	folderAgent,
	folderHead,
	type FolderState,
	freshState,
	isEmptyDirectory,
	localChanges,
	readState,
	type Round,
	scanDirectory,
	STATE_FILE,
	syncRound,
} from "../lib/folder.ts";
import { CliError, sleep } from "../lib/http.ts";

/** How long a burst of writes here may take before it goes up (an editor saves, a tool writes several files). */
const SYNC_SETTLE_MS = 1_000;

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
		...(pushed?.conflicts.length
			? {
					next: "The folder kept both: the newest at each path, this computer's copy beside it as keptAs. Compare them, keep one, delete the other (or the user picks on the canvas: Folder → Conflict), then sync again.",
				}
			: {}),
	};
}

/**
 * sync <dir>: keeps a directory on this computer in step with the canvas's shared folder (Flowith Next only), so an
 * agent here works on the canvas's files directly. A round hands what changed here back as one version, made on the
 * version the directory was last in step with (the folder merges it with what changed meanwhile, and keeps both copies
 * of a real conflict), then takes the folder's latest. --watch keeps doing so: what changes here goes up a moment
 * later, and others' versions come down every --every seconds. --dry-run says what a round would do, sending nothing.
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
		const local = existsSync(dir) ? localChanges(state, scanDirectory(dir, state.files)) : { changed: [], deleted: [] };
		return out({
			canvas: canvas.id,
			url,
			dir,
			seq: state.seq,
			head: head?.seq ?? null,
			toHandBack: { changed: local.changed.map((f) => f.path), deleted: local.deleted },
			toTake: (head?.seq ?? null) !== state.seq,
			agent,
			dryRun: true,
		});
	}
	mkdirSync(dir, { recursive: true });
	if (!has(a, "watch")) {
		const { round } = await syncRound(ctx.api, dir, state, { agent, message });
		return out(roundReport(canvas, url, dir, round));
	}

	const every = (num(a, "every") ?? 10) * 1000;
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
			const local = localChanges(state, scanDirectory(dir, state.files));
			const latest = first ? head : await folderHead(ctx.api, canvas.id);
			first = false;
			if (!local.changed.length && !local.deleted.length && !state.stale && (latest?.seq ?? null) === state.seq)
				continue;
			try {
				const done = await syncRound(ctx.api, dir, state, { agent, message });
				state = done.state;
				rounds++;
				const report = roundReport(canvas, url, dir, done.round);
				if (mode.json) out(report);
				log(
					`v${report.seq ?? "-"}: ${report.handedBack} handed back${report.merged ? " (merged)" : ""}, ${report.took.length} taken, ${report.removed.length} removed${report.conflicts ? `, ${report.conflicts.length} conflict(s): ${report.conflicts.map((c) => c.keptAs).join(", ")}` : ""}`,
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
