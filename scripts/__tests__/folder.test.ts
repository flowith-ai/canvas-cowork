/**
 * `sync <dir>`, the canvas folder on this computer (Flowith Next): the real CLI against the stand-in folder
 * (fake-folder.ts). What changes here goes back as a version named after the agent; others' versions come down; a real
 * conflict is held here with conflict markers (a picture set aside in .flowith-conflicts/), never put on the canvas, and
 * goes back once resolved; a never-synced directory is not merged blind; flowith.io is refused before anything is sent.
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heldLine } from "../commands/sync.ts";
import {
	type FolderState,
	folderAgent,
	folderHostAllowed,
	pull,
	push,
	readState,
	STATE_FILE,
	syncRound,
} from "../lib/folder.ts";
import type { Api } from "../lib/http.ts";
import { cliCommand, fakeFlowith } from "./fake-flowith.ts";

const fakes: Array<{ stop: () => void }> = [];
const fake = () => {
	const f = fakeFlowith();
	fakes.push(f);
	return f;
};
afterAll(() => {
	for (const f of fakes) f.stop();
});

const directory = () => join(mkdtempSync(join(tmpdir(), "cw-folder-")), "canvas");
const read = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");
const write = (dir: string, path: string, content: string | Uint8Array) => {
	mkdirSync(join(dir, path, ".."), { recursive: true });
	writeFileSync(join(dir, path), content);
};
/** A picture's bytes: not UTF-8, so the folder never merges it as text. */
const picture = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n]);
const until = async (done: () => boolean, ms: number) => {
	const end = Date.now() + ms;
	while (!done()) {
		if (Date.now() > end) throw new Error(`Not done in ${ms} ms.`);
		await Bun.sleep(50);
	}
};

/**
 * A directory in step with v1, then a round where Flo and this computer changed the same line of 卖点.md: held here.
 * Different lines of notes.md merge, and a new file lands, in the same round.
 */
async function clashed() {
	const f = fake();
	f.folder.write({ "卖点.md": "清爽\n低糖\n夏天\n", "notes.md": "one\ntwo\nthree\n" });
	const dir = directory();
	await f.run("sync", dir);
	f.folder.write({ "卖点.md": "清爽, by Flo\n低糖\n夏天\n", "notes.md": "one, by Flo\ntwo\nthree\n" });
	write(dir, "卖点.md", "清爽, by me\n低糖\n夏天\n");
	write(dir, "notes.md", "one\ntwo\nthree, by me\n");
	write(dir, "plan.md", "Three shots\n");
	const commits = f.folder.commits.length;
	const round = await f.run("sync", dir);
	return { f, dir, round, commits };
}

describe("sync <dir>", () => {
	test("takes the folder's files, hands back what changed here as a version of its own, and takes others' versions", async () => {
		const f = fake();
		f.folder.write({ "brief.md": "Lemon soda\n", "shots/1.md": "Dawn\n" });
		const dir = directory();

		const first = await f.run("sync", dir);
		expect(first.code).toBe(0);
		expect(first.json).toMatchObject({ seq: 1, handedBack: 0, took: ["brief.md", "shots/1.md"], removed: [] });
		expect(read(dir, "shots/1.md")).toBe("Dawn\n");
		expect(readState(dir)).toMatchObject({ seq: 1, canvasId: first.json.canvas });

		// Changed, added and deleted here: one version, by this computer's agent, made on v1.
		write(dir, "brief.md", "Lemon soda, summer\n");
		write(dir, "notes/plan.md", "Three shots\n");
		unlinkSync(join(dir, "shots/1.md"));
		const second = await f.run("sync", dir);
		expect(second.json).toMatchObject({ from: 1, seq: 2, handedBack: 3, took: [], removed: [] });
		expect(f.folder.commits.at(-1)).toMatchObject({ base: 1, agent: "claude-code" });
		expect(f.folder.versions.at(-1)!.agent).toBe("claude-code");
		expect(f.folder.text("brief.md")).toBe("Lemon soda, summer\n");
		expect(f.folder.text("shots/1.md")).toBeUndefined();

		// Flo writes in the folder: the next round brings it here, and hands nothing back.
		f.folder.write({ "notes/flo.md": "From Flo\n", "notes/plan.md": "Four shots\n" });
		const third = await f.run("sync", dir);
		expect(third.json).toMatchObject({ from: 2, seq: 3, handedBack: 0 });
		expect(third.json.took.sort()).toEqual(["notes/flo.md", "notes/plan.md"]);
		expect(read(dir, "notes/plan.md")).toBe("Four shots\n");
		// Only this computer's commit came over the API.
		expect(f.folder.commits).toHaveLength(1);

		// Nothing new anywhere: nothing goes up.
		const fourth = await f.run("sync", dir);
		expect(fourth.json).toMatchObject({ seq: 3, handedBack: 0, took: [], removed: [] });
		expect(f.folder.commits).toHaveLength(1);
	});

	test("holds a clash here with conflict markers, never on the canvas, and the rest of the round still lands", async () => {
		const { f, dir, round, commits } = await clashed();
		expect(round.code).toBe(0);
		expect(round.json).toMatchObject({
			from: 1,
			seq: 3,
			handedBack: 2,
			merged: true,
			took: ["notes.md"],
			removed: [],
			held: [{ path: "卖点.md", markers: true }],
		});
		expect(round.json.held[0].yoursAt).toBeUndefined();
		expect(round.json.conflicts).toBeUndefined();
		expect(round.json.next).toContain("<<<<<<< yours");
		// Here: the clash between git-style markers, the merge of the other file.
		expect(read(dir, "卖点.md")).toBe(
			"<<<<<<< yours\n清爽, by me\n=======\n清爽, by Flo\n>>>>>>> canvas\n低糖\n夏天\n",
		);
		expect(read(dir, "notes.md")).toBe("one, by Flo\ntwo\nthree, by me\n");
		// On the canvas: Flo's 卖点.md alone, no copy beside it; the rest landed.
		expect(f.folder.text("卖点.md")).toBe("清爽, by Flo\n低糖\n夏天\n");
		expect([...f.folder.head()!.files.keys()].sort()).toEqual(["notes.md", "plan.md", "卖点.md"]);
		expect(f.folder.text("plan.md")).toBe("Three shots\n");
		// Refused whole, then sent again without the clash.
		const sent = f.folder.commits.slice(commits);
		expect(sent.map((c) => [c.clash, c.base, c.changes.map((change) => change.path).sort()])).toEqual([
			["refuse", 1, ["notes.md", "plan.md", "卖点.md"]],
			["refuse", 1, ["notes.md", "plan.md"]],
		]);
		// Held on the folder's file as of the latest version: once resolved it goes up there.
		const flo = f.folder.head()!.files.get("卖点.md")!.hash;
		expect(readState(dir)).toMatchObject({ seq: 3, held: { "卖点.md": { head: flo, markers: true } } });
		expect(readState(dir)!.files["卖点.md"]!.hash).toBe(flo);
		expect(readState(dir)!.stale).toBeUndefined();
	});

	test("a held file isn't handed back while a marker line is left, and goes back once they're gone", async () => {
		const { f, dir } = await clashed();
		const commits = f.folder.commits.length;
		// Untouched, and while Flo writes elsewhere: it stays as it is here, and nothing goes up.
		f.folder.write({ "other.md": "From Flo\n" });
		const waiting = await f.run("sync", dir);
		expect(waiting.json).toMatchObject({
			from: 3,
			seq: 4,
			handedBack: 0,
			took: ["other.md"],
			held: [{ path: "卖点.md", markers: true }],
		});
		expect(waiting.json.keptHere).toBeUndefined();
		expect(f.folder.commits).toHaveLength(commits);
		expect(read(dir, "卖点.md")).toContain("<<<<<<< yours");
		const dry = await f.run("sync", dir, "--dry-run");
		expect(dry.json).toMatchObject({
			toHandBack: { changed: [], deleted: [] },
			held: [{ path: "卖点.md", markers: true }],
		});

		// One marker line left: still held.
		write(dir, "卖点.md", "清爽, by me and Flo\n=======\n低糖\n夏天\n");
		const half = await f.run("sync", dir);
		expect(half.json).toMatchObject({ handedBack: 0, held: [{ path: "卖点.md", markers: true }] });
		expect(f.folder.commits).toHaveLength(commits);

		// Flo changes another line of it meanwhile.
		f.folder.write({ "卖点.md": "清爽, by Flo\n低糖\n夏天, by Flo\n" });
		await f.run("sync", dir);
		expect(read(dir, "卖点.md")).toBe("清爽, by me and Flo\n=======\n低糖\n夏天\n");

		// Resolved: it goes back, merged with Flo's later change, and is no longer held.
		write(dir, "卖点.md", "清爽, by me and Flo\n低糖\n夏天\n");
		const resolved = await f.run("sync", dir);
		expect(resolved.json).toMatchObject({ handedBack: 1, took: ["卖点.md"] });
		expect(resolved.json.held).toBeUndefined();
		expect(f.folder.commits.at(-1)).toMatchObject({ clash: "refuse", base: 4, changes: [{ path: "卖点.md" }] });
		expect(f.folder.text("卖点.md")).toBe("清爽, by me and Flo\n低糖\n夏天, by Flo\n");
		expect(read(dir, "卖点.md")).toBe("清爽, by me and Flo\n低糖\n夏天, by Flo\n");
		expect(readState(dir)!.held).toBeUndefined();
		const again = await f.run("sync", dir);
		expect(again.json).toMatchObject({ handedBack: 0, took: [] });
	});

	test("a picture both changed goes to .flowith-conflicts/, the canvas's stays at its path, and .flowith-conflicts/ never goes back", async () => {
		const f = fake();
		f.folder.write({ "hero.png": picture(1) });
		const dir = directory();
		await f.run("sync", dir);
		f.folder.write({ "hero.png": picture(2) });
		write(dir, "hero.png", picture(3));

		const round = await f.run("sync", dir);
		expect(round.json).toMatchObject({
			from: 1,
			seq: 2,
			handedBack: 0,
			took: ["hero.png"],
			held: [{ path: "hero.png", markers: false, yoursAt: ".flowith-conflicts/hero.png" }],
		});
		expect(readFileSync(join(dir, "hero.png"))).toEqual(Buffer.from(picture(2)));
		expect(readFileSync(join(dir, ".flowith-conflicts/hero.png"))).toEqual(Buffer.from(picture(3)));
		expect(f.folder.bytes("hero.png")).toEqual(picture(2));

		// Nothing under .flowith-conflicts/ goes back, whatever is put there.
		write(dir, ".flowith-conflicts/notes.md", "mine\n");
		const commits = f.folder.commits.length;
		const dry = await f.run("sync", dir, "--dry-run");
		expect(dry.json).toMatchObject({ toHandBack: { changed: [], deleted: [] } });
		const quiet = await f.run("sync", dir);
		expect(quiet.json).toMatchObject({
			handedBack: 0,
			held: [{ path: "hero.png", yoursAt: ".flowith-conflicts/hero.png" }],
		});
		expect(f.folder.commits).toHaveLength(commits);

		// Keeping this computer's: it goes back over the canvas's, and is no longer held.
		renameSync(join(dir, ".flowith-conflicts/hero.png"), join(dir, "hero.png"));
		const mine = await f.run("sync", dir);
		expect(mine.json).toMatchObject({ handedBack: 1 });
		expect(mine.json.held).toBeUndefined();
		expect(f.folder.bytes("hero.png")).toEqual(picture(3));
		expect(f.folder.commits.flatMap((c) => c.changes.map((change) => change.path))).not.toContainEqual(
			expect.stringContaining(".flowith-conflicts"),
		);
		expect([...f.folder.head()!.files.keys()]).toEqual(["hero.png"]);
	});

	test("says what is held in one line for the person watching", () => {
		expect(heldLine([{ path: "卖点.md", markers: true }])).toBe(
			"1 conflict held here: 卖点.md — resolve the <<<<<<< markers; it goes back once they're gone",
		);
		expect(
			heldLine([
				{ path: "a.md", markers: true },
				{ path: "hero.png", markers: false, yoursAt: ".flowith-conflicts/hero.png" },
			]),
		).toBe(
			"2 conflicts held here: a.md — resolve the <<<<<<< markers; it goes back once they're gone; hero.png — the canvas's is there, yours at .flowith-conflicts/hero.png; keep one at hero.png, delete the other",
		);
		expect(heldLine([])).toBeUndefined();
	});

	test("--watch brings others' changes within about 2 seconds by default", async () => {
		const f = fake();
		f.folder.write({ "a.md": "a\n" });
		const dir = directory();
		const env = { ...process.env, FLOWITH_HOME: f.home, FLOWITH_AGENT: "claude-code" } as Record<
			string,
			string | undefined
		>;
		delete env.FLOWITH_URL;
		delete env.FLOWITH_CANVAS;
		const watching = Bun.spawn(cliCommand("sync", dir, "--watch", "--json"), { env, stdout: "pipe", stderr: "pipe" });
		try {
			await until(() => existsSync(join(dir, "a.md")), 10_000);
			f.folder.write({ "b.md": "b\n" });
			const written = Date.now();
			await until(() => existsSync(join(dir, "b.md")), 10_000);
			expect(Date.now() - written).toBeLessThan(4_000);
		} finally {
			watching.kill("SIGINT");
			await watching.exited;
		}
	}, 30_000);

	test("against a folder that doesn't know clash yet, keeps both copies of a real conflict as before", async () => {
		const f = fake();
		f.folder.options.clash = false;
		f.folder.write({ "brief.md": "Lemon soda\n" });
		const dir = directory();
		await f.run("sync", dir);
		f.folder.write({ "brief.md": "Lemon soda, by Flo\n" });
		write(dir, "brief.md", "Lemon soda, by me\n");

		const round = await f.run("sync", dir);
		expect(round.json).toMatchObject({
			from: 1,
			seq: 3,
			handedBack: 1,
			merged: true,
			conflicts: [{ path: "brief.md", keptAs: "brief (Claude Code).md" }],
		});
		expect(round.json.next).toContain("Compare them, keep one");
		expect(read(dir, "brief.md")).toBe("Lemon soda, by Flo\n");
		expect(read(dir, "brief (Claude Code).md")).toBe("Lemon soda, by me\n");
		// What went up came back as the folder has it: nothing to hand back again.
		const again = await f.run("sync", dir);
		expect(again.json).toMatchObject({ seq: 3, handedBack: 0 });
	});

	test("hands a directory's files up as the first version of an empty folder, but never merges a never-synced one blind", async () => {
		const f = fake();
		const dir = directory();
		write(dir, "index.html", "<h1>Hi</h1>\n");
		const first = await f.run("sync", dir);
		expect(first.json).toMatchObject({ from: null, seq: 1, handedBack: 1 });
		expect(f.folder.text("index.html")).toBe("<h1>Hi</h1>\n");

		const other = directory();
		write(other, "index.html", "<h1>Other</h1>\n");
		const refused = await f.run("sync", other);
		expect(refused).toMatchObject({ code: 1, json: { error: "FOLDER_NOT_EMPTY" } });
		expect(f.folder.commits).toHaveLength(1);
	});

	test("--dry-run says what a round would hand back and take, and sends nothing", async () => {
		const f = fake();
		f.folder.write({ "a.md": "a\n" });
		const dir = directory();
		await f.run("sync", dir);
		f.folder.write({ "b.md": "b\n" });
		write(dir, "a.md", "changed\n");
		const writes = f.writes().length;
		const dry = await f.run("sync", dir, "--dry-run");
		expect(dry.json).toMatchObject({
			seq: 1,
			head: 2,
			toHandBack: { changed: ["a.md"], deleted: [] },
			toTake: true,
			agent: "claude-code",
			dryRun: true,
		});
		expect(f.writes().length).toBe(writes);
		expect(read(dir, "a.md")).toBe("changed\n");
		expect(existsSync(join(dir, "b.md"))).toBe(false);
	});

	test("is refused on flowith.io before anything is sent, and a directory of one canvas never takes another's", async () => {
		const f = fake();
		const session = JSON.parse(readFileSync(join(f.home, "canvas-session.json"), "utf8"));
		const prod = f.newHome();
		writeFileSync(
			join(prod, "canvas-session.json"),
			JSON.stringify({ ...session, workerURL: "https://edge.flowith.io" }),
			{ mode: 0o600 },
		);
		const dir = directory();
		const before = f.requests.length;
		const refused = await f.runFrom(prod, "sync", dir);
		expect(refused).toMatchObject({ code: 1, json: { error: "NEXT_GEN_ONLY" } });
		expect(f.requests.slice(before).filter((r) => !r.path.startsWith("/auth/v1/"))).toEqual([]);
		expect(existsSync(dir)).toBe(false);

		await f.run("sync", dir);
		const state = readState(dir)!;
		writeFileSync(
			join(dir, STATE_FILE),
			JSON.stringify({ ...state, canvasId: "99999999-9999-4999-8999-999999999999" }),
		);
		expect(await f.run("sync", dir)).toMatchObject({ code: 1, json: { error: "FOLDER_CANVAS_MISMATCH" } });
		rmSync(dir, { recursive: true });
	});
});

describe("a round", () => {
	test("a file changed here while the round took the folder's latest goes up next on the version it was changed from", async () => {
		const f = fake();
		f.folder.write({ "brief.md": "one\ntwo\n" });
		const api: Api = {
			supabaseUrl: f.origin,
			supabaseKey: "key",
			workerURL: f.origin,
			accessToken: "token",
			agent: "codex",
		};
		const dir = directory();
		mkdirSync(dir, { recursive: true });
		const start: FolderState = {
			v: 1,
			workerURL: f.origin,
			canvasId: "22222222-2222-4222-8222-222222222222",
			seq: null,
			files: {},
			syncedAt: "",
		};
		const { state: inStep } = await syncRound(api, dir, start, { agent: "codex" });
		expect(inStep.seq).toBe(1);

		// Flo changes it; it changes here too after this round's hand-back looked (nothing then), before the folder came down.
		f.folder.write({ "brief.md": "one\ntwo\nthree, by Flo\n" });
		write(dir, "brief.md", "ONE\ntwo\n");
		const { state: after, pulled } = await pull(api, dir, inStep, 2, inStep);
		expect(pulled.kept).toEqual(["brief.md"]);
		expect(read(dir, "brief.md")).toBe("ONE\ntwo\n");
		expect(after).toMatchObject({ seq: 2, stale: { "brief.md": 1 } });

		// Made from v1, so it goes up on v1: the folder merges it with Flo's change instead of taking it over it.
		await push(api, dir, after, { agent: "codex" });
		expect(f.folder.commits.at(-1)).toMatchObject({ base: 1, agent: "codex", changes: [{ path: "brief.md" }] });
	});

	test("names this computer's agent as the folder records authors, and knows Flowith Next's workers", () => {
		expect(folderAgent("claude-code")).toBe("claude-code");
		expect(folderAgent("My Agent")).toBe("my-agent");
		expect(folderAgent("—")).toBe("local");
		expect(folderHostAllowed("https://dev-edge.flowith.io")).toBe(true);
		expect(folderHostAllowed("https://feat-x-main-worker.dev-9b6.workers.dev")).toBe(true);
		expect(folderHostAllowed("https://edge.flowith.io")).toBe(false);
		expect(folderHostAllowed("https://main-worker.dev-9b6.workers.dev")).toBe(false);
	});
});
