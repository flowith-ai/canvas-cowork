/**
 * `sync <dir>`, the canvas folder on this computer: the real CLI against the stand-in folder (fake-folder.ts). What
 * changes here goes up on the rev it was changed from, others' changes come down, and a file both changed is the
 * canvas's at its path with this computer's set aside whole in .flowith-conflicts/; a directory last synced before 2.6.0
 * carries on; a never-synced one is not mixed with a canvas's files.
 */
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	readdirSync,
	rmSync,
	truncateSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heldLine } from "../commands/sync.ts";
import { folderAgent, readState, STATE_FILE, scanDirectory } from "../lib/folder.ts";
import { cliCommand, fakeFlowith, RUNTIME_NODE, WATCHES_FOLDERS } from "./fake-flowith.ts";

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
/** A picture's bytes. */
const picture = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n]);
const until = async (done: () => boolean, ms: number) => {
	const end = Date.now() + ms;
	while (!done()) {
		if (Date.now() > end) throw new Error(`Not done in ${ms} ms.`);
		await Bun.sleep(50);
	}
};

/** `sync <dir> --watch` as an agent's terminal runs it: its answers on stdout, its progress on stderr. */
const watchIn = (f: ReturnType<typeof fake>, dir: string, ...args: string[]) => {
	const env = { ...process.env, FLOWITH_HOME: f.home, FLOWITH_AGENT: "claude-code" } as Record<
		string,
		string | undefined
	>;
	delete env.FLOWITH_URL;
	delete env.FLOWITH_CANVAS;
	return Bun.spawn(cliCommand("sync", dir, "--watch", ...args), { env, stdout: "pipe", stderr: "pipe" });
};

describe("sync <dir>", () => {
	test("lays .flowith's shared files beside the canvas's, rewrites them when they differ, and never hands them back", async () => {
		const f = fake();
		f.folder.write({ "brief.md": "Lemon soda\n" });
		Object.assign(f.folder.flowith, {
			".flowith/formats/cut.md": "# The .cut file\n",
			".flowith/skills/video-editing/SKILL.md": "---\nname: video-editing\n---\n",
			"../outside.md": "never written",
		});
		const dir = directory();
		await f.run("sync", dir);
		expect(readFileSync(join(dir, ".flowith/formats/cut.md"), "utf8")).toBe("# The .cut file\n");
		expect(readFileSync(join(dir, ".flowith/skills/video-editing/SKILL.md"), "utf8")).toBe(
			"---\nname: video-editing\n---\n",
		);
		expect(existsSync(join(dir, "..", "outside.md"))).toBe(false);
		write(dir, ".flowith/formats/cut.md", "mine\n");
		const commits = f.folder.commits.length;
		await f.run("sync", dir);
		expect(f.folder.commits.length).toBe(commits);
		expect(readFileSync(join(dir, ".flowith/formats/cut.md"), "utf8")).toBe("# The .cut file\n");
	});

	test("takes the folder's files, hands back what changed here on the revs it was changed from, and takes others' changes", async () => {
		const f = fake();
		f.folder.write({ "brief.md": "Lemon soda\n", "shots/1.md": "Dawn\n" });
		const revs = { brief: f.folder.files.get("brief.md")!.rev, shot: f.folder.files.get("shots/1.md")!.rev };
		const dir = directory();

		const first = await f.run("sync", dir);
		expect(first.code).toBe(0);
		expect(first.json).toMatchObject({ handedBack: 0, took: ["brief.md", "shots/1.md"], removed: [] });
		expect(read(dir, "shots/1.md")).toBe("Dawn\n");
		expect(readState(dir)).toMatchObject({ v: 2, canvasId: first.json.canvas, held: {} });

		// Changed, added and deleted here: one commit, by this computer's agent.
		write(dir, "brief.md", "Lemon soda, summer\n");
		write(dir, "notes/plan.md", "Three shots\n");
		unlinkSync(join(dir, "shots/1.md"));
		const second = await f.run("sync", dir);
		expect(second.json).toMatchObject({ handedBack: 3, took: [], removed: [] });
		expect(f.folder.commits).toHaveLength(1);
		expect(f.folder.commits[0]).toMatchObject({
			agent: "claude-code",
			changes: expect.arrayContaining([
				expect.objectContaining({ path: "brief.md", expect: revs.brief }),
				expect.objectContaining({ path: "notes/plan.md", expect: null }),
				{ path: "shots/1.md", delete: true, expect: revs.shot },
			]),
		});
		expect(f.folder.text("brief.md")).toBe("Lemon soda, summer\n");
		expect(f.folder.text("shots/1.md")).toBeUndefined();

		// Flo writes in the folder: the next round brings it here, and hands nothing back.
		f.folder.write({ "notes/flo.md": "From Flo\n", "notes/plan.md": "Four shots\n", "brief.md": null });
		const third = await f.run("sync", dir);
		expect(third.json).toMatchObject({ handedBack: 0, removed: ["brief.md"] });
		expect(third.json.took.sort()).toEqual(["notes/flo.md", "notes/plan.md"]);
		expect(read(dir, "notes/plan.md")).toBe("Four shots\n");
		expect(existsSync(join(dir, "brief.md"))).toBe(false);
		expect(f.folder.commits).toHaveLength(1);

		// Nothing new anywhere: nothing goes up.
		const fourth = await f.run("sync", dir);
		expect(fourth.json).toMatchObject({ handedBack: 0, took: [], removed: [] });
		expect(f.folder.commits).toHaveLength(1);
	});

	test("a file both changed is the canvas's at its path, this computer's set aside whole; the rest of the round lands", async () => {
		const f = fake();
		f.folder.write({ "卖点.md": "清爽\n低糖\n", "hero.png": picture(1), "notes.md": "one\n" });
		const dir = directory();
		await f.run("sync", dir);
		f.folder.write({ "卖点.md": "清爽, by Flo\n低糖\n", "hero.png": picture(2) });
		write(dir, "卖点.md", "清爽\n低糖, by me\n");
		write(dir, "hero.png", picture(3));
		write(dir, "notes.md", "one, by me\n");

		const round = await f.run("sync", dir);
		expect(round.code).toBe(0);
		expect(round.json).toMatchObject({
			handedBack: 1,
			held: [
				{ path: "hero.png", yoursAt: ".flowith-conflicts/hero.png" },
				{ path: "卖点.md", yoursAt: ".flowith-conflicts/卖点.md" },
			],
		});
		expect(round.json.took.sort()).toEqual(["hero.png", "卖点.md"]);
		expect(round.json.next).toContain("yoursAt");
		expect(read(dir, "卖点.md")).toBe("清爽, by Flo\n低糖\n");
		expect(read(dir, ".flowith-conflicts/卖点.md")).toBe("清爽\n低糖, by me\n");
		expect(readFileSync(join(dir, "hero.png"))).toEqual(Buffer.from(picture(2)));
		expect(readFileSync(join(dir, ".flowith-conflicts/hero.png"))).toEqual(Buffer.from(picture(3)));
		expect(f.folder.text("卖点.md")).toBe("清爽, by Flo\n低糖\n");
		expect(f.folder.text("notes.md")).toBe("one, by me\n");
		expect([...f.folder.files.keys()].sort()).toEqual(["hero.png", "notes.md", "卖点.md"]);

		// Nothing under .flowith-conflicts/ goes back, whatever is put there; what is held is said until it is dealt with.
		write(dir, ".flowith-conflicts/more.md", "mine\n");
		const commits = f.folder.commits.length;
		const dry = await f.run("sync", dir, "--dry-run");
		expect(dry.json).toMatchObject({ toHandBack: { changed: [], moved: [], deleted: [] }, toTake: [] });
		expect(dry.json.held).toHaveLength(2);
		expect((await f.run("sync", dir)).json.held).toHaveLength(2);
		expect(f.folder.commits).toHaveLength(commits);

		// The text brought together at its path and the copy deleted; the picture kept as it is here, moved over the canvas's.
		write(dir, "卖点.md", "清爽, by Flo\n低糖, by me\n");
		unlinkSync(join(dir, ".flowith-conflicts/卖点.md"));
		renameSync(join(dir, ".flowith-conflicts/hero.png"), join(dir, "hero.png"));
		const resolved = await f.run("sync", dir);
		expect(resolved.json).toMatchObject({ handedBack: 2, took: [] });
		expect(resolved.json.held).toBeUndefined();
		expect(f.folder.text("卖点.md")).toBe("清爽, by Flo\n低糖, by me\n");
		expect(f.folder.bytes("hero.png")).toEqual(picture(3));
		expect(readState(dir)!.held).toEqual({});
	});

	test("a second copy of the same file is set aside beside the first", async () => {
		const f = fake();
		f.folder.write({ "a.md": "a\n" });
		const dir = directory();
		await f.run("sync", dir);
		for (const n of [1, 2]) {
			f.folder.write({ "a.md": `Flo ${n}\n` });
			write(dir, "a.md", `me ${n}\n`);
			await f.run("sync", dir);
		}
		expect(read(dir, ".flowith-conflicts/a.md")).toBe("me 1\n");
		expect(read(dir, ".flowith-conflicts/a (2).md")).toBe("me 2\n");
		expect((await f.run("sync", dir)).json.held).toHaveLength(2);
	});

	test("changed on the canvas just as it goes up: refused there, and set aside in the same round, not written over", async () => {
		const f = fake();
		f.folder.write({ "a.md": "a\n", "b.md": "b\n" });
		const dir = directory();
		await f.run("sync", dir);
		write(dir, "a.md", "a, by me\n");
		write(dir, "b.md", "b, by me\n");
		f.folder.options.meanwhile = () => {
			f.folder.options.meanwhile = undefined;
			f.folder.write({ "a.md": "a, by Flo\n" });
		};
		const round = await f.run("sync", dir);
		expect(round.json).toMatchObject({
			handedBack: 1,
			took: ["a.md"],
			held: [{ path: "a.md", yoursAt: ".flowith-conflicts/a.md" }],
		});
		expect(f.folder.text("a.md")).toBe("a, by Flo\n");
		expect(f.folder.text("b.md")).toBe("b, by me\n");
		expect(read(dir, ".flowith-conflicts/a.md")).toBe("a, by me\n");
	});

	test("a canvas that changes another of the files at every try ends the round with a reason; the next one finishes it", async () => {
		const f = fake();
		const dir = directory();
		await f.run("sync", dir);
		const paths = ["a.md", "b.md", "c.md", "d.md", "e.md", "f.md"];
		for (const path of paths) write(dir, path, `${path} by me\n`);
		const rest = [...paths];
		f.folder.options.meanwhile = () => {
			const path = rest.shift();
			if (path) f.folder.write({ [path]: `${path} by Flo\n` });
		};
		expect(await f.run("sync", dir)).toMatchObject({ code: 1, json: { error: "FOLDER_BUSY" } });
		f.folder.options.meanwhile = undefined;
		const round = await f.run("sync", dir);
		expect(round.code).toBe(0);
		// Every file is whole on both sides: the canvas's own, or this computer's where nobody else wrote one.
		for (const path of paths) {
			const byFlo = !rest.includes(path);
			expect(f.folder.text(path)).toBe(`${path} by ${byFlo ? "Flo" : "me"}\n`);
			expect(read(dir, path)).toBe(f.folder.text(path)!);
			if (byFlo) expect(read(dir, `.flowith-conflicts/${path}`)).toBe(`${path} by me\n`);
		}
	});

	test("a deletion never swallows a change, on either side", async () => {
		const f = fake();
		f.folder.write({ "here.md": "a\n", "there.md": "b\n", "both.md": "c\n" });
		const dir = directory();
		await f.run("sync", dir);
		// Deleted here, changed there: it comes back. Changed here, deleted there: it goes up again. Deleted on both: gone.
		unlinkSync(join(dir, "here.md"));
		f.folder.write({ "here.md": "a, by Flo\n", "there.md": null, "both.md": null });
		write(dir, "there.md", "b, by me\n");
		unlinkSync(join(dir, "both.md"));
		const round = await f.run("sync", dir);
		expect(round.json).toMatchObject({ handedBack: 1, took: ["here.md"], removed: [] });
		expect(round.json.held).toBeUndefined();
		expect(read(dir, "here.md")).toBe("a, by Flo\n");
		expect(f.folder.text("there.md")).toBe("b, by me\n");
		expect(Object.keys(readState(dir)!.files).sort()).toEqual(["here.md", "there.md"]);
	});

	test("a file renamed or moved here is the same card, and isn't sent again", async () => {
		const f = fake();
		f.folder.write({ "clip.mp4": picture(1), "note.md": "n\n" });
		f.folder.options.unhashed.add("clip.mp4");
		const { id } = f.folder.files.get("clip.mp4")!;
		const dir = directory();
		await f.run("sync", dir);
		mkdirSync(join(dir, "final"));
		renameSync(join(dir, "clip.mp4"), join(dir, "final/打样.mp4"));
		const uploads = f.writes().filter((r) => r.method === "PUT").length;
		const dry = await f.run("sync", dir, "--dry-run");
		expect(dry.json.toHandBack).toEqual({
			changed: [],
			moved: [{ from: "clip.mp4", to: "final/打样.mp4" }],
			deleted: [],
		});
		expect((await f.run("sync", dir)).json).toMatchObject({ handedBack: 1, took: [], removed: [] });
		expect(f.folder.files.get("final/打样.mp4")!.id).toBe(id);
		expect(f.folder.files.has("clip.mp4")).toBe(false);
		expect(f.writes().filter((r) => r.method === "PUT")).toHaveLength(uploads);
	});

	test("a file renamed on the canvas by its case alone is renamed here", async () => {
		const f = fake();
		f.folder.write({ "Brief.md": "b\n" });
		const dir = directory();
		await f.run("sync", dir);
		f.folder.write({ "Brief.md": null, "brief.md": "b\n" });
		expect((await f.run("sync", dir)).json).toMatchObject({ handedBack: 0, took: ["brief.md"], removed: ["Brief.md"] });
		expect(readdirSync(dir).filter((name) => !name.startsWith("."))).toEqual(["brief.md"]);
		expect((await f.run("sync", dir)).json).toMatchObject({ handedBack: 0, took: [], removed: [] });
	});

	test("another rev of the same content is no change; a file the canvas has no hash of is told by its content", async () => {
		const f = fake();
		f.folder.write({ "a.md": "a\n", "clip.mp4": picture(1), "gone.mp4": picture(2) });
		for (const path of ["clip.mp4", "gone.mp4"]) f.folder.options.unhashed.add(path);
		const dir = directory();
		await f.run("sync", dir);
		for (const path of ["a.md", "clip.mp4", "gone.mp4"]) f.folder.touch(path);
		write(dir, "a.md", "a, by me\n");
		write(dir, "clip.mp4", picture(3));
		unlinkSync(join(dir, "gone.mp4"));
		const round = await f.run("sync", dir);
		expect(round.json).toMatchObject({ handedBack: 3, took: [], removed: [] });
		expect(round.json.held).toBeUndefined();
		expect(f.folder.text("a.md")).toBe("a, by me\n");
		expect(f.folder.bytes("clip.mp4")).toEqual(picture(3));
		expect(f.folder.files.has("gone.mp4")).toBe(false);
	});

	test("what the canvas keeps its own way comes back down", async () => {
		const f = fake();
		f.folder.options.keeps.set("a.agent.md", "name: a\n");
		const dir = directory();
		write(dir, "a.agent.md", "name:   a\n");
		expect((await f.run("sync", dir)).json).toMatchObject({ handedBack: 1, took: ["a.agent.md"] });
		expect(read(dir, "a.agent.md")).toBe("name: a\n");
		expect((await f.run("sync", dir)).json).toMatchObject({ handedBack: 0, took: [] });
	});

	test.skipIf(process.platform !== "darwin")(
		"a name a Mac app wrote decomposed is the canvas's own spelling",
		async () => {
			const f = fake();
			const dir = directory();
			const [written, kept] = ["Café.md".normalize("NFD"), "Café.md".normalize("NFC")];
			write(dir, written, "c\n");
			expect((await f.run("sync", dir)).json).toMatchObject({ handedBack: 1 });
			expect([...f.folder.files.keys()]).toEqual([kept]);
			expect((await f.run("sync", dir)).json).toMatchObject({ handedBack: 0, took: [], removed: [] });
			expect(read(dir, kept)).toBe("c\n");
		},
	);

	test("a directory with more than a round hands back is refused before it is read or sent", async () => {
		const f = fake();
		const dir = directory();
		write(dir, "a.md", "a\n");
		write(dir, "disk.img", "");
		truncateSync(join(dir, "disk.img"), 500_000_001);
		expect(await f.run("sync", dir)).toMatchObject({ code: 1, json: { error: "TOO_LARGE" } });
		expect(f.writes()).toEqual([]);
		expect(existsSync(join(dir, STATE_FILE))).toBe(false);
	});

	test("a directory last synced before 2.6.0 carries on: nothing deleted, no markers on the canvas", async () => {
		const f = fake();
		const files = {
			"same.md": "s\n",
			"mine.md": "m\n",
			"flo.md": "f\n",
			"both.md": "b\n",
			"marked.md": "x\n",
			"gone.md": "g\n",
		};
		f.folder.write({ ...files, "clip.mp4": picture(1), "hero.png": picture(4) });
		f.folder.options.unhashed.add("clip.mp4");
		const dir = directory();
		const known = Object.fromEntries(
			[...f.folder.files].map(([path, { hash, size }]) => {
				write(dir, path, f.folder.bytes(path)!);
				return [path, { hash, size }];
			}),
		);
		f.folder.write({ "flo.md": "f, by Flo\n", "both.md": "b, by Flo\n", "gone.md": null });
		write(dir, "mine.md", "m, by me\n");
		write(dir, "both.md", "b, by me\n");
		write(dir, "marked.md", "<<<<<<< yours\nme\n=======\nx\n>>>>>>> canvas\n");
		write(dir, ".flowith-conflicts/hero.png", picture(5));
		// Its record as 2.5.12 wrote it.
		const canvasId = (await f.run("sync", directory(), "--dry-run")).json.canvas;
		const old = {
			v: 1,
			workerURL: f.origin,
			canvasId,
			seq: 7,
			files: known,
			stale: { "both.md": 5 },
			held: {
				"marked.md": { head: known["marked.md"]!.hash, markers: true },
				"hero.png": { head: known["hero.png"]!.hash, yoursAt: ".flowith-conflicts/hero.png" },
			},
			syncedAt: "2026-12-17T00:00:00.000Z",
		};
		writeFileSync(join(dir, STATE_FILE), JSON.stringify(old));

		const round = await f.run("sync", dir);
		expect(round.json).toMatchObject({ handedBack: 1, removed: ["gone.md"] });
		expect(round.json.took.sort()).toEqual(["both.md", "flo.md", "marked.md"]);
		expect(round.json.held.map((h: { path: string }) => h.path).sort()).toEqual(["both.md", "hero.png", "marked.md"]);
		expect(f.folder.text("mine.md")).toBe("m, by me\n");
		expect(f.folder.text("both.md")).toBe("b, by Flo\n");
		expect(f.folder.text("marked.md")).toBe("x\n");
		expect(read(dir, "same.md")).toBe("s\n");
		expect(read(dir, "flo.md")).toBe("f, by Flo\n");
		expect(read(dir, ".flowith-conflicts/both.md")).toBe("b, by me\n");
		expect(read(dir, ".flowith-conflicts/marked.md")).toContain("<<<<<<< yours");
		expect(readFileSync(join(dir, "clip.mp4"))).toEqual(Buffer.from(picture(1)));
		// From now on every file has its rev.
		const state = readState(dir)!;
		expect(state.v).toBe(2);
		for (const [path, { rev }] of Object.entries(state.files)) expect(rev).toBe(f.folder.files.get(path)!.rev);
	});

	test("says what is held in one line for the person watching", () => {
		expect(heldLine([{ path: "卖点.md", yoursAt: ".flowith-conflicts/卖点.md" }])).toBe(
			"1 conflict held here: 卖点.md — the canvas's is there, yours at .flowith-conflicts/卖点.md; bring yours in, then delete it",
		);
		expect(
			heldLine([
				{ path: "a.md", yoursAt: ".flowith-conflicts/a.md" },
				{ path: "hero.png", yoursAt: ".flowith-conflicts/hero.png" },
			]),
		).toStartWith("2 conflicts held here: a.md — ");
		expect(heldLine([])).toBeUndefined();
	});

	test.skipIf(!WATCHES_FOLDERS)(
		"--watch brings others' changes within about 2 seconds by default",
		async () => {
			const f = fake();
			f.folder.write({ "a.md": "a\n" });
			const dir = directory();
			const watching = watchIn(f, dir, "--json");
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
		},
		30_000,
	);

	test.skipIf(WATCHES_FOLDERS)("--watch on Linux before Node 20 says in one sentence which Node it needs", async () => {
		const watching = watchIn(fake(), directory(), "--json");
		const said = JSON.parse((await new Response(watching.stdout).text()).trim().split("\n").at(-1)!);
		expect(await watching.exited).toBe(1);
		expect(said.error).toBe("UNSUPPORTED");
		expect(said.message).toStartWith(
			`Watching a folder (\`sync --watch\`) on Linux needs Node 20 or later (this is v${RUNTIME_NODE}.`,
		);
	});

	test("hands a directory's files up to an empty folder, but never mixes a never-synced one with a canvas's files", async () => {
		const f = fake();
		const dir = directory();
		write(dir, "index.html", "<h1>Hi</h1>\n");
		expect((await f.run("sync", dir)).json).toMatchObject({ handedBack: 1 });
		expect(f.folder.text("index.html")).toBe("<h1>Hi</h1>\n");

		const other = directory();
		write(other, "index.html", "<h1>Other</h1>\n");
		for (const args of [[], ["--dry-run"]])
			expect(await f.run("sync", other, ...args)).toMatchObject({ code: 1, json: { error: "FOLDER_NOT_EMPTY" } });
		expect(f.folder.commits).toHaveLength(1);
		expect(readdirSync(other)).toEqual(["index.html"]);
	});

	test("--dry-run says what a round would hand back, take and remove, and sends nothing", async () => {
		const f = fake();
		f.folder.write({ "a.md": "a\n", "old.md": "o\n", "mine.md": "m\n" });
		const dir = directory();
		await f.run("sync", dir);
		f.folder.write({ "b.md": "b\n", "old.md": null });
		write(dir, "a.md", "changed\n");
		unlinkSync(join(dir, "mine.md"));
		const writes = f.writes().length;
		const dry = await f.run("sync", dir, "--dry-run");
		expect(dry.json).toMatchObject({
			toHandBack: { changed: ["a.md"], moved: [], deleted: ["mine.md"] },
			toTake: ["b.md"],
			toRemove: ["old.md"],
			agent: "claude-code",
			dryRun: true,
		});
		expect(f.writes().length).toBe(writes);
		expect(read(dir, "a.md")).toBe("changed\n");
		expect(existsSync(join(dir, "b.md"))).toBe(false);
		// A directory that isn't there yet is not made.
		const none = directory();
		expect((await f.run("sync", none, "--dry-run")).json.toTake.sort()).toEqual(["a.md", "b.md", "mine.md"]);
		expect(existsSync(none)).toBe(false);
	});

	test("a directory of one canvas never takes another's", async () => {
		const f = fake();
		const dir = directory();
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

describe("beside an agent editing the same directory", () => {
	test.skipIf(!WATCHES_FOLDERS)(
		"--watch outlasts the folder not answering: tried again after 2 s, then 4, and it keeps going",
		async () => {
			const f = fake();
			f.folder.write({ "a.md": "a\n" });
			const dir = directory();
			const head = (m: string, u: URL) => m === "GET" && /^\/canvas-folder\/[^/]+(?:\/files)?$/.test(u.pathname);
			// Down as the watch starts, and again for two of its later looks.
			f.fail(head);
			const watching = watchIn(f, dir);
			try {
				await until(() => readState(dir)?.files["a.md"] !== undefined, 10_000);
				f.fail(head, 2);
				f.folder.write({ "b.md": "b\n" });
				await until(() => existsSync(join(dir, "b.md")), 20_000);
				expect(watching.exitCode).toBeNull();
			} finally {
				watching.kill("SIGINT");
				await watching.exited;
			}
			const progress = await new Response(watching.stderr).text();
			expect(progress).toMatch(
				/This round didn't go through \(GET \/canvas-folder\/.*HTTP 503.*\); trying again in 2 s\./,
			);
			expect(progress).toContain("trying again in 4 s.");
		},
		40_000,
	);

	test("a file deleted between the directory's listing and the look at it isn't there this time; nothing fails", () => {
		const dir = directory();
		write(dir, "a.md", "a\n");
		write(dir, "gone.md", "going\n");
		write(dir, "sub/b.md", "going with its folder\n");
		const { statSync, readdirSync } = fs;
		// Deleted just as the scan gets to it, after the listing named it.
		const stat = spyOn(fs, "statSync").mockImplementation(((file: string, ...rest: any[]) => {
			if (file.endsWith("gone.md")) unlinkSync(file);
			return (statSync as any)(file, ...rest);
		}) as any);
		const list = spyOn(fs, "readdirSync").mockImplementation(((at: string, ...rest: any[]) => {
			if (at.endsWith("sub")) rmSync(at, { recursive: true });
			return (readdirSync as any)(at, ...rest);
		}) as any);
		try {
			expect([...scanDirectory(dir).keys()]).toEqual(["a.md"]);
		} finally {
			stat.mockRestore();
			list.mockRestore();
		}
	});

	test.skipIf(!WATCHES_FOLDERS)(
		"a stop hands back what was saved just before it, then says it stopped; a second stop doesn't wait",
		async () => {
			const f = fake();
			f.folder.write({ "a.md": "a\n" });
			const dir = directory();
			const watching = watchIn(f, dir, "--json");
			await until(() => readState(dir)?.files["a.md"] !== undefined, 10_000);
			write(dir, "a.md", "a, saved just before the stop\n");
			watching.kill("SIGTERM");
			expect(await watching.exited).toBe(0);
			expect(f.folder.text("a.md")).toBe("a, saved just before the stop\n");
			expect(f.folder.commits.at(-1)).toMatchObject({ agent: "claude-code", changes: [{ path: "a.md" }] });
			const answers = (await new Response(watching.stdout).text()).trim().split("\n");
			expect(JSON.parse(answers.at(-1)!)).toMatchObject({ stopped: true });

			// Stopped again while a round waits on the folder: it ends at once.
			write(dir, "a.md", "a, saved again\n");
			const commit = f.hold((m, u) => m === "POST" && u.pathname.endsWith("/commit"));
			const again = watchIn(f, dir, "--json");
			await commit.arrived;
			again.kill("SIGTERM");
			await Bun.sleep(200);
			again.kill("SIGTERM");
			expect(await again.exited).toBe(143);
			commit.release();
		},
		30_000,
	);

	test("editors' scratch files and downloads in progress never go to the canvas", async () => {
		const f = fake();
		const dir = directory();
		write(dir, "brief.md", "Lemon soda\n");
		const scratch = [
			".brief.md.swp",
			".brief.md.swo",
			"brief.md.swp",
			"4913",
			".#brief.md",
			"brief.md~",
			"notes/.plan.md.swp",
			"clip.mp4.crdownload",
			"clip.mp4.part",
		];
		for (const path of scratch) write(dir, path, "scratch\n");
		const round = await f.run("sync", dir);
		expect(round.json).toMatchObject({ handedBack: 1 });
		expect(f.folder.commits.flatMap((c) => c.changes.map((change) => change.path))).toEqual(["brief.md"]);
		expect([...f.folder.files.keys()]).toEqual(["brief.md"]);
		for (const path of scratch) expect(existsSync(join(dir, path))).toBe(true);
	});

	test("a file still being written goes up only once it has settled; the rest of the round goes now", async () => {
		const f = fake();
		f.folder.write({ "brief.md": "Lemon soda\n" });
		const dir = directory();
		await f.run("sync", dir);
		// A script streams in, a line every 50 ms, while a round runs; a settled change goes in the same round.
		let lines = 0;
		write(dir, "script.md", "");
		const streaming = setInterval(() => appendFileSync(join(dir, "script.md"), `line ${++lines}\n`), 50);
		write(dir, "brief.md", "Lemon soda, summer\n");
		const during = await f.run("sync", dir).finally(() => clearInterval(streaming));
		expect(during.json).toMatchObject({ handedBack: 1, keptHere: ["script.md"] });
		expect(f.folder.text("brief.md")).toBe("Lemon soda, summer\n");
		expect(f.folder.text("script.md")).toBeUndefined();

		// Done: the next round hands it back whole.
		const after = await f.run("sync", dir);
		expect(after.json).toMatchObject({ handedBack: 1 });
		expect(f.folder.text("script.md")).toBe(read(dir, "script.md"));
		expect(read(dir, "script.md")).toEndWith(`line ${lines}\n`);
	});
});

describe("a round", () => {
	test("names this computer's agent as the folder records authors", () => {
		expect(folderAgent("claude-code")).toBe("claude-code");
		expect(folderAgent("My Agent")).toBe("my-agent");
		expect(folderAgent("—")).toBe("local");
	});
});
