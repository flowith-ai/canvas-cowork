/**
 * The real CLI run against a stand-in Flowith (fake-flowith.ts): signing in and out, and every command as the calls of
 * Flowith's hosted tools it makes (the stand-in /mcp records them): the arguments each sends, what it waits for, what
 * it prints, and that a dry run sends nothing that changes the canvas.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	CONV,
	NEW_CONV,
	approveLogin,
	cliCommand,
	contractViolations,
	fakeFlowith,
	ids,
	refuseLogin,
} from "./fake-flowith.ts";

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

/** A stand-in tool answer: its JSON as the tool's text. */
const answer = (body: unknown, isError = false) => ({
	content: [{ type: "text", text: typeof body === "string" ? body : JSON.stringify(body) }],
	...(isError ? { isError: true } : {}),
});
/** The calls of one tool the CLI made, their arguments. */
const callsOf = (f: ReturnType<typeof fake>, name: string) =>
	f.mcpCalls.filter((c) => c.name === name).map((c) => c.args);

describe("making cards: each command is its hosted tool's call, then get_task until it is done", () => {
	test("image: generate_image with the prompt's title and the picture options, waited for and printed as answered", async () => {
		const f = fake({ cardFolder: true });
		const r = await f.run(
			"image",
			"a red apple on a white table",
			"--model",
			"z-image-turbo",
			"--ratio",
			"16:9",
			"--size",
			"2K",
			"--quality",
			"low",
		);
		expect(r.code).toBe(0);
		expect(callsOf(f, "generate_image")).toEqual([
			{
				canvasId: CONV,
				title: "a red apple on a white table",
				prompt: "a red apple on a white table",
				model: "z-image-turbo",
				aspectRatio: "16:9",
				resolution: "2K",
				quality: "low",
			},
		]);
		expect(callsOf(f, "get_task")).toEqual([{ taskId: "task-1", waitSeconds: 50 }]);
		expect(r.json).toMatchObject({ canvas: CONV, url: `${f.origin}/conv/${CONV}`, tool: "generate_image" });
		// What the start said (credits) under what the wait says (done, its results); the stale "call get_task" dropped.
		expect(r.json.cards).toEqual([
			{
				status: "done",
				taskId: "task-1",
				card: "a1000000",
				credits: 5,
				results: [{ kind: "image", title: "Made", url: "https://cdn.test/made.png" }],
			},
		]);
	});

	test("image with --ref is edit_image from those cards; a local file is put on the canvas first, at the path the folder gives; --transparent has no background", async () => {
		const f = fake({
			cardFolder: true,
			mcpCall: (name, args) =>
				name === "write" && args.upload
					? answer({
							uploadId: "up-1",
							uploadUrl: `${f.origin}/canvas-folder/${CONV}/blobs/${createHash("sha256").update(png).digest("hex")}`,
							headers: { "Content-Type": "image/png" },
						})
					: // A sketch.png is there already: the folder gives the next free name, and the edit reads that file.
						name === "write" && args.uploadId
						? answer({ path: "sketch (2).png", card: "a8000000", wrote: "Wrote sketch (2).png (8 B, picture)." })
						: undefined,
		});
		const png = Buffer.from("89504e470d0a1a0a", "hex");
		const file = join(f.home, "sketch.png");
		writeFileSync(file, png);
		const r = await f.run(
			"image",
			"@image1 in watercolour",
			"--ref",
			"Cat",
			"--ref",
			file,
			"--n",
			"2",
			"--title",
			"Watercolour",
		);
		expect(r.code).toBe(0);
		expect(callsOf(f, "write")).toEqual([
			{
				canvasId: CONV,
				path: "sketch.png",
				free: true,
				upload: {
					fileName: "sketch.png",
					contentType: "image/png",
					sizeBytes: 8,
					sha256: createHash("sha256").update(png).digest("hex"),
				},
			},
			{ canvasId: CONV, path: "sketch.png", free: true, uploadId: "up-1" },
		]);
		expect(callsOf(f, "edit_image").map((a) => [a.title, a.sources])).toEqual([
			["Watercolour 1", ["Cat.png", "sketch (2).png"]],
			["Watercolour 2", ["Cat.png", "sketch (2).png"]],
		]);
		expect(r.json.cards).toHaveLength(2);
		// A server whose picture tools take no background yet: --transparent is the transparent-image tool, alone.
		await f.run("image", "a sticker of a fox", "--transparent", "--ratio", "1:1");
		expect(callsOf(f, "make_transparent_image")).toEqual([
			{ canvasId: CONV, prompt: "a sticker of a fox", title: "a sticker of a fox", aspectRatio: "1:1" },
		]);
		const alone = await f.run("image", "a fox", "--transparent", "--web-search");
		expect(alone.code).toBe(1);
		expect(alone.json).toMatchObject({ error: "UNSUPPORTED" });
		expect(alone.json.message).toContain("--web-search");
		expect(callsOf(f, "make_transparent_image")).toHaveLength(1);
	});

	test("image and edit send what some models take besides words, only when asked; a local PDF goes to the canvas folder, a local mask onto the canvas", async () => {
		const png = Buffer.from("89504e470d0a1a0a", "hex");
		const f = fake({
			cardFolder: true,
			mcpPictureInputs: true,
			mcpCall: (name, args) =>
				name === "write" && args.upload
					? answer({
							uploadId: "up-1",
							uploadUrl: `${f.origin}/canvas-folder/${CONV}/blobs/${createHash("sha256").update(png).digest("hex")}`,
							headers: { "Content-Type": "image/png" },
						})
					: undefined,
		});
		await f.run("image", "a flat fox logo", "--format", "SVG", "--model", "nano-banana-3");
		await f.run("image", "a fox sticker", "--transparent", "--model", "nano-banana-3");
		const pdf = join(f.home, "report.pdf");
		writeFileSync(pdf, "%PDF-1.4 report");
		const facts = await f.run("image", "a one-pager of this report", "--web-search", "--video", "Clip", "--pdf", pdf);
		expect(facts.code).toBe(0);
		expect(callsOf(f, "generate_image")).toEqual([
			{
				canvasId: CONV,
				title: "a flat fox logo",
				prompt: "a flat fox logo",
				model: "nano-banana-3",
				outputFormat: "svg",
			},
			{
				canvasId: CONV,
				title: "a fox sticker",
				prompt: "a fox sticker",
				model: "nano-banana-3",
				background: "transparent",
			},
			{
				canvasId: CONV,
				title: "a one-pager of this report",
				prompt: "a one-pager of this report",
				webSearch: true,
				videoContext: "Clip.mp4",
				pdfContext: "report.pdf",
			},
		]);
		// The PDF went into the canvas folder as a file, as `sync` hands one back: its bytes, then one commit, its name
		// left to the folder.
		expect(f.folder.commits.map((c) => c.changes)).toEqual([
			[expect.objectContaining({ path: "report.pdf", free: true })],
		]);
		expect(f.folder.commits[0]!.agent).toBe("claude-code");
		expect(callsOf(f, "make_transparent_image")).toEqual([]);
		// Put again, it goes beside the first under the next free name, and the tool reads the file the folder named.
		await f.run("image", "the same, shorter", "--pdf", pdf);
		expect(f.folder.commits.at(-1)!.changes).toEqual([expect.objectContaining({ path: "report.pdf", free: true })]);
		expect(callsOf(f, "generate_image").at(-1)).toMatchObject({ pdfContext: "report (2).pdf" });

		const mask = join(f.home, "mask.png");
		writeFileSync(mask, png);
		const edited = await f.run("edit", "Cat", "a red SALE badge", "--mask", mask);
		expect(edited.code).toBe(0);
		expect(callsOf(f, "write").map((a) => a.path)).toEqual(["mask.png", "mask.png"]);
		expect(callsOf(f, "edit_image")).toEqual([
			{ canvasId: CONV, title: "a red SALE badge", prompt: "a red SALE badge", sources: ["Cat.png"], mask: "mask.png" },
		]);
		const jpeg = join(f.home, "mask.jpg");
		writeFileSync(jpeg, "jpeg");
		expect((await f.run("edit", "Cat", "x", "--mask", jpeg)).json.error).toBe("INVALID_PARAM");
		expect((await f.run("image", "x", "--background", "purple")).json.error).toBe("INVALID_PARAM");
		// --mask is an edit's.
		expect((await f.run("image", "x", "--mask", mask)).json.error).toBe("INVALID_PARAM");
		expect(callsOf(f, "edit_image")).toHaveLength(1);
	});

	test("results go into one group (--group) once made, in one move; one result keeps its name inside", async () => {
		const f = fake({ cardFolder: true });
		const r = await f.run("image", "fox", "owl", "--group", "Animals");
		expect(callsOf(f, "generate_image")).toHaveLength(2);
		// Both answers name the fake's one card: a lone `from` is a rename, so it is moved to Animals/Cat.png.
		expect(callsOf(f, "move")).toEqual([{ canvasId: CONV, from: "Cat.png", to: "Animals/Cat.png" }]);
		expect(r.json.group).toBe("Animals");
	});

	test("a price to agree to stops the rest, exits 1 and says it as the tool does; --budget sends the user's yes", async () => {
		const f = fake({
			cardFolder: true,
			mcpCall: (name, args) =>
				name === "generate_image" && !args.budgetId
					? answer({ status: "needs_budget", credits: 400, message: "This costs 400 credits: ask the user." })
					: undefined,
		});
		const asked = await f.run("image", "one", "two");
		expect(asked.code).toBe(1);
		expect(callsOf(f, "generate_image")).toHaveLength(1);
		expect(callsOf(f, "get_task")).toEqual([]);
		expect(asked.json.cards).toEqual([
			{ status: "needs_budget", credits: 400, message: "This costs 400 credits: ask the user." },
		]);
		const agreed = await f.run("image", "one", "--budget", "budget_0123456789abcdef");
		expect(agreed.code).toBe(0);
		expect(callsOf(f, "generate_image").at(-1)).toMatchObject({ budgetId: "budget_0123456789abcdef" });
	});

	test("a tool's refusal is its message alone, and exits 1", async () => {
		const f = fake({
			cardFolder: true,
			mcpCall: (name) =>
				name === "generate_image"
					? answer(
							{ message: "Unknown model nope: use z-image-turbo.", domain: "TOOL", cause: { name: "Error" } },
							true,
						)
					: undefined,
		});
		const r = await f.run("image", "a cat", "--model", "nope");
		expect(r.code).toBe(1);
		expect(r.json.cards).toEqual([{ status: "refused", message: "Unknown model nope: use z-image-turbo." }]);
	});

	test("--no-wait answers at once with the tasks to wait for; wait <taskId> waits for them", async () => {
		const f = fake({ cardFolder: true });
		const r = await f.run("image", "a cat", "--no-wait");
		expect(callsOf(f, "get_task")).toEqual([]);
		expect(r.json.cards[0]).toMatchObject({ status: "generating", taskId: "task-1" });
		expect(r.json.next).toContain("wait task-1");
		const taskId = "6f0e2a35-5b0b-4c55-9d64-0f2f6b3f4b11";
		const waited = await f.run("wait", taskId);
		expect(callsOf(f, "get_task")).toEqual([{ taskId, waitSeconds: 50 }]);
		expect(waited.json.tasks[0]).toMatchObject({ status: "done", taskId });
		// A step the open canvas runs answers a prefixed task id: waited for as a task too, not looked up as a card.
		await f.run("wait", "mcp_canvas_b570aba3-6f0b-45e4-8169-2c3fe46170e7");
		expect(callsOf(f, "get_task").at(-1)).toEqual({
			taskId: "mcp_canvas_b570aba3-6f0b-45e4-8169-2c3fe46170e7",
			waitSeconds: 50,
		});
	});

	test("edit: edit_image from that picture, keeping its framing unless --ratio", async () => {
		const f = fake({ cardFolder: true });
		await f.run("edit", ref(ids.image), "make it night");
		expect(callsOf(f, "edit_image")).toEqual([
			{ canvasId: CONV, title: "make it night", prompt: "make it night", sources: ["Cat.png"] },
		]);
	});

	test("video: frames and references by card; extending a clip is Seedance's own wording with the clip as @video1", async () => {
		const f = fake({ cardFolder: true });
		await f.run("video", "slow push-in", "--first", "Cat", "--duration", "5", "--resolution", "720p", "--no-audio");
		expect(callsOf(f, "generate_video")[0]).toEqual({
			canvasId: CONV,
			title: "slow push-in",
			prompt: "slow push-in",
			startFrame: "Cat.png",
			durationSeconds: 5,
			resolution: "720p",
			generateAudio: false,
		});
		await f.run("video", "she turns to the window", "--extend", ref(ids.video));
		const extended = callsOf(f, "generate_video")[1]!;
		expect(extended).toMatchObject({
			model: "seedance-2.5",
			references: ["Clip.mp4"],
			durationSeconds: 5,
			title: "Clip · extended",
		});
		expect(extended.prompt).toStartWith("Extend @video1 as the same continuous shot for 5 seconds");
		await f.run("video", "把天空换成黄昏", "--edit-video", "Clip");
		expect(callsOf(f, "generate_video")[2]!.prompt).toBe("修改@video1：把天空换成黄昏。@video1里其他的一切保持不变。");
	});

	test("video --draft: generate_video's draft where the server has it; elsewhere the clip is made as before (no hosted call)", async () => {
		const newer = fake({ cardFolder: true, mcpNewer: true });
		await newer.run("video", "a cat walks", "--model", "seedance-2.5", "--draft");
		expect(callsOf(newer, "generate_video")[0]).toMatchObject({ model: "seedance-2.5", draft: true });
		const older = fake({ cardFolder: true });
		const r = await older.run("video", "a cat walks", "--model", "seedance-2.5", "--draft", "--dry-run");
		expect(r.json.request).toMatchObject({ model: "seedance-2.5", resolution: "480p" });
		expect(callsOf(older, "generate_video")).toEqual([]);
	});

	test("text: generate_text with several models side by side, each model's task waited for; --system leads the prompt", async () => {
		const f = fake({ cardFolder: true });
		const r = await f.run(
			"text",
			"Write a shot list",
			"--model",
			"gpt-6-luna,deepseek-v4.1-flash",
			"--ref",
			"Note",
			"--system",
			"Be brief.",
		);
		expect(callsOf(f, "generate_text")).toEqual([
			{
				canvasId: CONV,
				prompt: "Be brief.\n\nWrite a shot list",
				models: ["gpt-6-luna", "deepseek-v4.1-flash"],
				references: ["Note.md"],
			},
		]);
		expect(callsOf(f, "get_task").map((a) => a.taskId)).toEqual(["task-1", "task-2"]);
		expect(r.json.cards.map((c: { model: string }) => c.model)).toEqual(["gpt-6-luna", "deepseek-v4.1-flash"]);
	});

	test("speech and music: generate_audio, the words said in quotes; music instrumental unless it has lyrics", async () => {
		const f = fake({ cardFolder: true });
		await f.run("speech", "Hello there", "--for", "Clip");
		await f.run("music", "calm piano", "--duration", "30");
		await f.run("music", "upbeat pop", "--lyrics", "la la la");
		await f.run("music", "calm piano", "--model", "seed-audio");
		const [speech, calm, pop, explicit] = callsOf(f, "generate_audio");
		expect(speech).toEqual({
			canvasId: CONV,
			title: "Voice · Hello there",
			prompt: "“Hello there”",
			kind: "voiceover",
			video: "Clip.mp4",
		});
		expect(calm).toMatchObject({ kind: "music", prompt: "calm piano\nInstrumental, no vocals.", durationSeconds: 30 });
		expect(pop!.kind).toBe("mixed");
		expect(explicit).toMatchObject({ kind: "music", model: "bytedance/seed-audio-1.5" });
		const preview = await f.run("music", "calm", "--for", "Clip", "--dry-run");
		expect(preview.json.calls[0].args.video).toBe("Clip.mp4");
		expect(callsOf(f, "quote_plan").at(-1)?.steps).toMatchObject([{ audioKind: "music", video: true }]);
		expect(pop!.prompt).toBe("upbeat pop\nLyrics:\n“la la la”");
	});

	test("upscale, cutout and expand: the picture upscaler, or the canvas's own card tools", async () => {
		const f = fake({ cardFolder: true });
		await f.run("upscale", "Cat", "--to", "4k");
		await f.run("upscale", "Clip", "--to", "4k");
		await f.run("cutout", "Cat");
		await f.run("expand", "Cat", "--ratio", "16:9");
		await f.run("upscale", "Cat", "--model", "nano-banana-3-upsample", "--to", "8k");
		expect((await f.run("upscale", "Cat", "--to", "8k")).json.message).toContain("--model");
		expect((await f.run("upscale", "Clip", "--model", "nano-banana-3-upsample")).json.error).toBe("INVALID_PARAM");
		expect(callsOf(f, "upscale_image")).toEqual([
			{ canvasId: CONV, source: "Cat.png", scale: 4 },
			{ canvasId: CONV, source: "Cat.png", model: "nano-banana-3-upsample", tier: "8k" },
		]);
		expect(callsOf(f, "card_tool")).toEqual([
			{ canvasId: CONV, nodeId: "Clip.mp4", tool: "upscale-video", resolution: "4K" },
			{ canvasId: CONV, nodeId: "Cat.png", tool: "remove-background" },
			{ canvasId: CONV, nodeId: "Cat.png", tool: "expand", aspectRatio: "16:9" },
		]);
	});

	test("vary makes the card again beside it from its prompt and model; retry does so for a failed picture, a clip in place", async () => {
		const f = fake({ cardFolder: true });
		for (const row of f.rows)
			if (row.id === ids.finishedAgent || row.id === ids.failed) (row.data as any).prompt = "a cat";
		await f.run("vary", "Done", "--n", "2");
		expect(callsOf(f, "generate_image")).toEqual([
			{ canvasId: CONV, title: "Done", prompt: "a cat", model: "z-image-turbo", near: "Done.png" },
			{ canvasId: CONV, title: "Done", prompt: "a cat", model: "z-image-turbo", near: "Done.png" },
		]);
		await f.run("retry");
		expect(callsOf(f, "generate_image")[2]).toMatchObject({ prompt: "a cat", near: "Failed.png" });
		Object.assign(f.rows.find((row) => row.id === ids.video)!.data as object, { status: "failed" });
		await f.run("retry", "Clip");
		expect(callsOf(f, "video_action")).toEqual([{ canvasId: CONV, nodeId: "Clip.mp4", edit: { action: "retry" } }]);
		expect((await f.run("retry", "Cat")).json.message).toContain("hasn't failed");
	});
});

describe("seeing and keeping a canvas in order: the canvas folder's tools, by path, ref or title", () => {
	test("look is list with its filters; read is read of each card's path", async () => {
		const f = fake({ cardFolder: true });
		const look = await f.run("look", "cat", "--kind", "image", "--status", "failed", "--by", "codex");
		expect(callsOf(f, "list")).toEqual([{ canvasId: CONV, match: "cat", kind: "image", state: "failed", by: "codex" }]);
		expect(look.json).toMatchObject({ canvas: CONV, tool: "list", answer: "list of the canvas (stand-in)" });
		const read = await f.run("read", ref(ids.image));
		expect(callsOf(f, "read")).toEqual([{ canvasId: CONV, path: "Cat.png" }]);
		expect(read.json).toMatchObject({ tool: "read", path: "Cat.png", answer: "read of Cat.png (stand-in)" });
		const both = await f.run("read", "Cat", "Note.md");
		expect(both.json.cards.map((c: { path: string }) => c.path)).toEqual(["Cat.png", "Note.md"]);
		const missing = await f.run("read", "Dog");
		expect(missing.json.error).toBe("NOT_FOUND");
		expect(missing.json.message).toContain("`look` lists its cards");
	});

	test("note, write, copy and delete are write and delete of the card's file; a new card takes the name the folder gives", async () => {
		const f = fake({
			cardFolder: true,
			// A Brief.md is there already (or made at the same moment): the folder gives the note the next free name.
			mcpCall: (name, args) =>
				name === "write" && args.free && args.content
					? answer({
							path: "Brief (2).md",
							card: "a8000000",
							wrote: "Wrote Brief (2).md (25 B, text card): Brief.md was taken, so it has the next free name there.",
						})
					: undefined,
		});
		const note = await f.run("note", "Three shots at blue hour.", "--title", "Brief");
		expect(note.json).toEqual({
			canvas: CONV,
			url: `${f.origin}/conv/${CONV}`,
			tool: "write",
			path: "Brief (2).md",
			card: "a8000000",
			wrote: expect.stringContaining("next free name"),
		});
		await f.run("write", "Note", "new words");
		const copy = await f.run("copy", "Cat");
		expect(copy.json).toMatchObject({ tool: "write", from: "Cat.png", path: "Cat (2).png", card: "a7000000" });
		await f.run("delete", "Cat", "Done");
		// The CLI asks for each new file's own name and leaves the rest to the folder: it never picks " (2)" itself.
		expect(callsOf(f, "write")).toEqual([
			{ canvasId: CONV, path: "Brief.md", content: "Three shots at blue hour.", free: true },
			{ canvasId: CONV, path: "Note.md", content: "new words" },
			{ canvasId: CONV, path: "Cat.png", from: "Cat.png", free: true },
		]);
		expect(callsOf(f, "delete")).toEqual([
			{ canvasId: CONV, path: "Cat.png" },
			{ canvasId: CONV, path: "Done.png" },
		]);
	});

	test("add puts each file on the canvas under the name the folder gives, and prints where with its card", async () => {
		const png = Buffer.from("89504e470d0a1a0a", "hex");
		const f = fake({
			cardFolder: true,
			mcpCall: (name, args) =>
				name === "write" && args.upload
					? answer({
							uploadId: "up-1",
							uploadUrl: `${f.origin}/canvas-folder/${CONV}/blobs/${createHash("sha256").update(png).digest("hex")}`,
							headers: { "Content-Type": "image/png" },
						})
					: name === "write" && args.url
						? answer({ path: "Shots/fox (2).png", card: "a9000000", wrote: "Wrote Shots/fox (2).png (picture)." })
						: undefined,
		});
		const file = join(f.home, "Cat.png");
		writeFileSync(file, png);
		const r = await f.run("add", file, "https://cdn.test/a/fox.png", "--group", "Shots");
		expect(r.code).toBe(0);
		expect(callsOf(f, "write")).toEqual([
			{
				canvasId: CONV,
				path: "Shots/Cat.png",
				free: true,
				upload: {
					fileName: "Cat.png",
					contentType: "image/png",
					sizeBytes: 8,
					sha256: createHash("sha256").update(png).digest("hex"),
				},
			},
			{ canvasId: CONV, path: "Shots/Cat.png", free: true, uploadId: "up-1" },
			{ canvasId: CONV, path: "Shots/fox.png", url: "https://cdn.test/a/fox.png", free: true },
		]);
		expect(r.json).toEqual({
			canvas: CONV,
			url: `${f.origin}/conv/${CONV}`,
			added: [
				{ path: "Shots/Cat.png", card: "a7000000" },
				{ path: "Shots/fox (2).png", card: "a9000000" },
			],
		});
		// A refusal is the tool's own message, and nothing is said to be added.
		const refused = fake({
			cardFolder: true,
			mcpCall: (name) =>
				name === "write"
					? answer("No free name is left for fox.png: a thousand files there have its name.", true)
					: undefined,
		});
		const no = await refused.run("add", "https://cdn.test/a/fox.png");
		expect(no.code).toBe(1);
		expect(no.json).toMatchObject({ error: "ERROR", message: expect.stringContaining("No free name is left") });
	});

	test("rename, group and ungroup are moves of the same cards; link writes the card's references", async () => {
		const f = fake({ cardFolder: true });
		await f.run("rename", "Cat", "Kitty");
		await f.run("group", "Cat", "Done", "--name", "Board");
		await f.run("link", "Note", "Cat");
		expect(callsOf(f, "move")).toEqual([
			{ canvasId: CONV, from: "Cat.png", to: "Kitty.png" },
			{ canvasId: CONV, from: ["Cat.png", "Done.png"], to: "Board" },
		]);
		expect(callsOf(f, "write")).toEqual([{ canvasId: CONV, path: "Cat.png", references: ["Note.md"] }]);
		Object.assign(f.rows.find((row) => row.id === ids.image)!.data as object, { group_id: ids.group });
		Object.assign(f.rows.find((row) => row.id === ids.finishedAgent)!.data as object, { group_id: ids.group });
		await f.run("ungroup", "Group");
		expect(callsOf(f, "move").at(-1)).toEqual({ canvasId: CONV, from: ["Group/Cat.png", "Group/Done.png"], to: "/" });
	});

	test('a title with "/" in it is refused before anything is sent, saying how to put the card in a group (qi Qi, 12-17)', async () => {
		const f = fake({ cardFolder: true });
		const r = await f.run("rename", "Cat", "Board/Cat.png");
		expect(r.json.error).toBe("INVALID_PARAM");
		expect(r.json.message).toBe(
			'A title can\'t hold "/": it separates folders, so "Board/Cat.png" reads as a path. To put Cat in a group: group "Cat" --name "Board". For a slash in the title itself, write "／".',
		);
		expect((await f.run("rename", "Cat", "A/B/Cat")).json.message).toContain('group "Cat" --name "<group>"');
		expect(callsOf(f, "move")).toEqual([]);
		// A canvas's title is no path: it may hold one.
		const newer = fake({ cardFolder: true, mcpNewer: true });
		await newer.run("rename", "canvas", "Before/After");
		expect(callsOf(newer, "rename_canvas")).toEqual([{ canvasId: CONV, title: "Before/After" }]);
	});

	test("rename canvas is rename_canvas where the server has it, else the canvas's own title as before", async () => {
		const older = fake({ cardFolder: true });
		const r = await older.run("rename", "canvas", "Rainy Café");
		expect(r.json).toMatchObject({ canvasId: CONV, title: "Rainy Café" });
		expect(older.requests.some((q) => q.method === "PATCH" && q.path.startsWith("/rest/v1/conversation"))).toBe(true);
		const newer = fake({ cardFolder: true, mcpNewer: true });
		await newer.run("rename", "canvas", "Rainy Café");
		expect(callsOf(newer, "rename_canvas")).toEqual([{ canvasId: CONV, title: "Rainy Café" }]);
		expect(newer.requests.some((q) => q.method === "PATCH" && q.path.startsWith("/rest/v1/conversation"))).toBe(false);
	});

	test("move, arrange and tidy are layout scripts the open canvas runs; with it closed, needs_canvas exits 1", async () => {
		const f = fake({
			cardFolder: true,
			mcpCall: (name) =>
				name === "layout_canvas" && f.mcpCalls.filter((c) => c.name === "layout_canvas").length > 3
					? answer({
							status: "needs_canvas",
							url: `${f.origin}/conv/${CONV}`,
							handoffUrl: "https://h/1",
							message: "Open it.",
						})
					: undefined,
		});
		await f.run("move", "Cat", "--right-of", "Done", "--gap", "32");
		await f.run("arrange", "Cat", "Done", "--as", "grid", "--cols", "2");
		await f.run("tidy");
		await f.run("tidy", "Cat", "Done", "--as", "row");
		const scripts = callsOf(f, "layout_canvas").map((a) => a.script);
		expect(scripts[0]).toBe(`node({ ids: "${ids.image}" }).rightOf(node({ ids: "${ids.finishedAgent}" }), 32)`);
		expect(scripts[1]).toContain(
			`const cards = ["${ids.image}","${ids.finishedAgent}"].map((id) => node({ ids: id }))`,
		);
		expect(scripts[1]).toContain("const gap = 48, columns = 2");
		expect(scripts[1]).toContain("grid(cards");
		expect(scripts[2]).toBe("tidy()");
		const closed = await f.run("move", "Cat", "--to", "10,20");
		expect(callsOf(f, "layout_canvas").at(-1)!.script).toBe(`node({ ids: "${ids.image}" }).at(10, 20)`);
		expect(closed.code).toBe(1);
		expect(closed.json).toMatchObject({ status: "needs_canvas", handoffUrl: "https://h/1" });
	});

	test("canvases, new and credits are list_canvases, create_canvas and credits", async () => {
		const f = fake({
			mcpCall: (name) =>
				name === "list_canvases"
					? answer({
							canvases: [{ canvasId: CONV, title: "Test canvas", updatedAt: "2026-12-03T00:00:00Z", url: "u" }],
						})
					: undefined,
		});
		expect((await f.run("canvases", "Test")).json.canvases[0].canvasId).toBe(CONV);
		expect(callsOf(f, "list_canvases")).toEqual([{ query: "Test", limit: 20 }]);
		const made = await f.run("new", "Rainy Café");
		expect(made.json).toMatchObject({ canvas: NEW_CONV, title: "Rainy Café", active: true });
		expect(JSON.parse(readFileSync(join(f.home, "canvas-session.json"), "utf8")).canvas).toBe(NEW_CONV);
		expect((await f.run("credits")).json).toMatchObject({ tool: "credits", status: "done" });
	});
});

describe("canvas tools that run in the user's open canvas", () => {
	test("split and the other card tools are card_tool, waited for; focus and selection are show_user and read_selection", async () => {
		const f = fake({ cardFolder: true });
		const split = await f.run("split", "Cat", "--rows", "2", "--cols", "3");
		expect(callsOf(f, "card_tool")).toEqual([{ canvasId: CONV, nodeId: "Cat.png", tool: "split", rows: 2, cols: 3 }]);
		expect(split.json.cards[0]).toMatchObject({ status: "done" });
		await f.run("lipsync", "Clip", "--with", "Note");
		expect(callsOf(f, "card_tool")[1]).toEqual({
			canvasId: CONV,
			nodeId: "Clip.mp4",
			tool: "lipsync",
			withNodeId: "Note.md",
		});
		await f.run("layers", "Cat", "--count", "5");
		await f.run("layers", "Done");
		expect(callsOf(f, "card_tool").slice(2)).toEqual([
			{ canvasId: CONV, nodeId: "Cat.png", tool: "layers", layerCount: 5 },
			{ canvasId: CONV, nodeId: "Done.png", tool: "layers" },
		]);
		await f.run("focus", "Cat", "Done");
		expect(callsOf(f, "show_user")).toEqual([{ canvasId: CONV, nodeIds: ["Cat.png", "Done.png"] }]);
		expect((await f.run("soundtrack", "Clip")).code).toBe(1);
		await f.run("soundtrack", "Clip", "--voice", "Hello there.");
		expect(callsOf(f, "card_tool").at(-1)).toEqual({
			canvasId: CONV,
			nodeId: "Clip.mp4",
			tool: "soundtrack",
			soundtrack: "voice",
			text: "Hello there.",
		});
		const selection = await f.run("selection");
		expect(selection.json).toMatchObject({ tool: "read_selection", status: "done" });
		await f.run("do", "configureCanvas", "--input", '{"locked": true}');
		expect(f.mcpCalls.at(-1)).toEqual({ name: "configure_canvas", args: { canvasId: CONV, locked: true } });
		expect((await f.run("do", "nope")).json.error).toBe("INVALID_PARAM");
		// Nothing went over the browser's sealed channel, whatever the login.
		expect(f.requests.some((r) => r.path.startsWith("/realtime"))).toBe(false);
	});

	test("save --layers downloads a layered picture's layers with where each sits; a card without them says how", async () => {
		const f = fake({ cardFolder: true });
		const composite = `${f.origin}/media/flat.png`;
		const layer = (name: string, extra: Record<string, unknown> = {}) => ({
			id: `id-${name}`,
			url: `${f.origin}/media/${name.replace(" ", "-")}.png`,
			name,
			width: 1024,
			height: 768,
			visible: true,
			opacity: 1,
			x: 512,
			y: 384,
			scale: 1,
			...extra,
		});
		const layered = f.rows.find((row) => row.id === ids.finishedAgent)!;
		Object.assign(layered.data as object, {
			value: composite,
			layers: {
				version: 1,
				width: 1024,
				height: 768,
				composite,
				layers: [layer("Background", { background: true }), layer("Layer 1", { opacity: 0.5, visible: false })],
			},
		});
		const out = join(f.home, "export");
		const r = await f.run("save", "Done", "--layers", "--out", out);
		expect(r.code).toBe(0);
		const saved = r.json.saved[0];
		expect(readFileSync(saved.file, "utf8")).toBe("media flat.png");
		expect(saved.layers.files.map((file: string) => readFileSync(file, "utf8"))).toEqual([
			"media Background.png",
			"media Layer-1.png",
		]);
		const doc = JSON.parse(readFileSync(saved.layers.json, "utf8"));
		expect(doc).toMatchObject({ card: ref(ids.finishedAgent), width: 1024, height: 768, picture: saved.file });
		expect(doc.layers.map((l: any) => [l.file, l.x, l.y, l.scale, l.opacity, l.visible])).toEqual([
			["01-Background.png", 512, 384, 1, 1, true],
			["02-Layer-1.png", 512, 384, 1, 0.5, false],
		]);
		// Without --layers the picture alone, saying it keeps them.
		expect((await f.run("save", "Done", "--out", out)).json.saved[0].note).toContain("--layers");
		// A card whose picture changed since no longer shows its layers; one that never had them says how to make them.
		Object.assign(layered.data as object, { value: `${f.origin}/media/other.png` });
		const stale = await f.run("save", "Done", "--layers", "--out", out);
		expect(stale.code).toBe(1);
		expect(stale.json.saved[0]).toMatchObject({ layers: null });
		expect(stale.json.saved[0].note).toContain("`layers ");
		// Nothing about saving goes through Flowith's tools: it reads the canvas and downloads here.
		expect(f.mcpCalls).toEqual([]);
	});

	test("soundtrack music prepares its plan, then runs it with the planVersion, as card_tool asks", async () => {
		const plan = "a".repeat(64);
		const f = fake({
			cardFolder: true,
			mcpCall: (name, args) =>
				name === "card_tool" && !args.planVersion
					? answer({ status: "planned", planVersion: plan, message: "Call again with planVersion." })
					: undefined,
		});
		const r = await f.run("soundtrack", "Clip", "warm piano, slow");
		expect(r.code).toBe(0);
		const music = {
			canvasId: CONV,
			nodeId: "Clip.mp4",
			tool: "soundtrack",
			soundtrack: "music",
			text: "warm piano, slow",
		};
		expect(callsOf(f, "card_tool")).toEqual([music, { ...music, planVersion: plan }]);
	});
});

describe("--dry-run calls nothing that changes the canvas", () => {
	const f = fake({ cardFolder: true });
	(f.rows.find((row) => row.id === ids.finishedAgent)!.data as Record<string, unknown>).prompt = "a cat";
	const file = join(f.home, "pic.png");
	writeFileSync(file, Buffer.from("89504e470d0a1a0a", "hex"));
	const preview: string[][] = [
		["image", "a cat"],
		["image", "a cat", "--ref", file],
		["edit", ref(ids.image), "red hat"],
		["vary", ref(ids.finishedAgent)],
		["video", "a cat walks", "--first", "Cat"],
		["text", "hello", "--ref", ref(ids.text)],
		["speech", "hello"],
		["music", "calm"],
		["upscale", ref(ids.image)],
		["cutout", ref(ids.image)],
		["expand", ref(ids.image), "--ratio", "16:9"],
		["split", ref(ids.image)],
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
	];
	const changing = new Set([
		"generate_image",
		"edit_image",
		"generate_video",
		"generate_text",
		"generate_audio",
		"card_tool",
		"upscale_image",
		"write",
		"delete",
		"move",
		"create_canvas",
	]);
	test.each([...preview, ...reads])("%s previews or reads, and changes nothing", async (...args) => {
		const before = f.mcpCalls.length;
		const r = await f.run(...args, "--dry-run");
		expect(r.json.error).toBeUndefined();
		expect(f.mcpCalls.slice(before).filter((c) => changing.has(c.name))).toEqual([]);
		expect(f.writes().filter((w) => w.path !== "/mcp" && w.path !== "/video/price")).toEqual([]);
	});
	test("a dry run prices what it would make with quote_plan, and shows the calls", async () => {
		const r = await f.run("image", "a cat", "--model", "z-image-turbo", "--n", "2", "--dry-run");
		expect(r.json.calls.map((c: { tool: string }) => c.tool)).toEqual(["generate_image", "generate_image"]);
		expect(f.mcpCalls.at(-1)).toMatchObject({ name: "quote_plan", args: { canvasId: CONV } });
		expect(f.mcpCalls.at(-1)!.args.steps).toHaveLength(2);
	});
	const refused: string[][] = [
		["move", "Cat", "--to", "1,1"],
		["group", "Cat"],
		["rename", "Cat", "X"],
		["focus", "Cat"],
		["tidy"],
		["new", "X"],
	];
	test.each(refused)("%s has no dry run: refused before anything is sent", async (...args) => {
		const r = await f.run(...args, "--dry-run");
		expect(r.json.error).toBe("INVALID_PARAM");
		expect(r.json.message).toContain("has no dry run");
	});
});

describe("flags and canvases are checked before anything is sent", () => {
	test("<command> --help gives its lines whole, with the flags on the lines that carry on from them", async () => {
		const f = fake();
		const help = async (...args: string[]) => String((await f.run(...args, "--help")).json);
		expect(await help("image")).toContain("[--web-search]");
		expect(await help("image")).toContain("[--pdf <file>]");
		expect(await help("edit")).toContain("[--mask mask.png]");
		expect(await help("upscale")).toContain("--model <upscaler>");
		expect(await help("layers")).toContain("layers <card> [--count 3-6]");
		expect(await help("save")).toContain("--layers");
		expect(f.mcpCalls).toEqual([]);
	});

	test("a link to a different environment and unsupported flags are refused", async () => {
		const f = fake({ cardFolder: true });
		const wrongSite = `https://beta.flowith.io/conv/${CONV}`;
		expect((await f.run("note", "planned note", "--canvas", wrongSite)).json.error).toBe("CANVAS_SITE_MISMATCH");
		expect((await f.run("image", "cup", "--ration", "16:9")).json.message).toContain("does not accept --ration");
		expect((await f.run("video", "cup", "--duration")).json.message).toContain("--duration requires a value");
		expect((await f.run("speech", "hi", "--model", "elevenlabs-v3")).json.message).toContain("does not accept --model");
		expect(f.mcpCalls).toEqual([]);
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

	test("tools lists what the server tells every agent first and each tool by name; named, a tool's input", async () => {
		const f = fake();
		const listed = await f.runWith({ env: hosted(f) }, "tools");
		expect(listed.code).toBe(0);
		expect(listed.json.instructions).toBe("Flowith is the user's canvas (stand-in).");
		expect(listed.json.tools.map((t: { name: string }) => t.name).slice(0, 3)).toEqual([
			"list_canvases",
			"generate_image",
			"card_tool",
		]);
		expect(listed.json.tools[0]).toEqual({ name: "list_canvases", title: "list_canvases (stand-in).", readOnly: true });
		const one = await f.runWith({ env: hosted(f) }, "tools", "generate_image");
		expect(one.json.tools).toHaveLength(1);
		expect(one.json.tools[0]).toMatchObject({ name: "generate_image", input: { properties: { prompt: {} } } });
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
		const latte = { canvasId: CONV, title: "Latte", prompt: "an autumn latte" };
		const called = await f.runWith({ env: hosted(f) }, "call", "generate_image", JSON.stringify(latte));
		expect(called.code).toBe(0);
		expect(called.json).toEqual({
			tool: "generate_image",
			answer: { status: "done", name: "generate_image", args: latte },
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
		const seen = await f.runWith({ env: hosted(f) }, "call", "view_canvas", JSON.stringify({ canvasId: CONV }));
		expect(readFileSync(seen.json.pictures[0], "utf8")).toBe("png");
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
			env: {
				...process.env,
				FLOWITH_HOME: f.home,
				FLOWITH_SUPABASE_URL: f.origin,
				FLOWITH_SUPABASE_KEY: "k",
				FLOWITH_WORKER_URL: f.origin,
			},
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
			// The page answers through the worker's mailbox, never Realtime.
			expect(url.searchParams.get("cli_relay")).toBe("http");
			expect(instructions).toContain("type this code");
			// The page's Allow, through the stand-in worker: sealed to the CLI's key, and the CLI proves it opened it.
			const session = JSON.parse(readFileSync(join(f.home, "canvas-session.json"), "utf8"));
			expect(await approveLogin(f.origin, link, session)).toBe(true);
			expect(JSON.parse(await new Response(proc.stdout).text())).toMatchObject({ loggedIn: true, site: f.origin });
			expect(await proc.exited).toBe(0);
			// It polled the mailbox with the code in the body, never in the address, and joined no Realtime topic.
			const polls = f.requests.filter((r) => r.path === "/cli-login/message/poll");
			expect(polls.length).toBeGreaterThan(0);
			expect(polls.every((r) => (r.body as { code?: string }).code === url.searchParams.get("cli_code"))).toBe(true);
			expect(f.requests.some((r) => r.path.includes(url.searchParams.get("cli_code")!))).toBe(false);
			expect(f.joins).toEqual([]);
		} finally {
			if (proc.exitCode === null) proc.kill();
		}
	});
});

describe("signing in with a code, through the worker's mailbox", () => {
	/** A computer whose browser is elsewhere (SSH), signing in to the fake. */
	const elsewhere = (f: ReturnType<typeof fake>) => desktop(f, { SSH_CONNECTION: "10.0.0.2 50000 10.0.0.1 22" });

	test("a Deny in the browser ends the login at once, acknowledged", async () => {
		const f = fake();
		const { proc, link } = await startLogin(f, elsewhere(f));
		try {
			expect(await refuseLogin(f.origin, link.toString(), "denied")).toEqual({ ok: true });
			expect(await proc.exited).toBe(1);
			expect(JSON.parse(await new Response(proc.stdout).text()).error).toBe("LOGIN_DENIED");
		} finally {
			if (proc.exitCode === null) proc.kill();
		}
	});

	test("a browser that isn't signed in ends it with NOT_LOGGED_IN", async () => {
		const f = fake();
		const { proc, link } = await startLogin(f, elsewhere(f));
		try {
			expect(await refuseLogin(f.origin, link.toString(), "not_logged_in")).toEqual({ ok: true });
			expect(await proc.exited).toBe(1);
			expect(JSON.parse(await new Response(proc.stdout).text()).error).toBe("NOT_LOGGED_IN");
		} finally {
			if (proc.exitCode === null) proc.kill();
		}
	});

	test("an answer sealed to another key isn't taken, and ends the login rather than waiting ten minutes", async () => {
		const f = fake();
		const before = readFileSync(join(f.home, "canvas-session.json"), "utf8");
		const { proc, link } = await startLogin(f, elsewhere(f));
		try {
			const other = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
			const otherKey = Buffer.from(await crypto.subtle.exportKey("raw", other.publicKey)).toString("base64url");
			await approveLogin(f.origin, link.toString(), { accessToken: "someone-else" }, { sealTo: otherKey });
			expect(await proc.exited).toBe(1);
			expect(JSON.parse(await new Response(proc.stdout).text()).error).toBe("LOGIN_DENIED");
			expect(readFileSync(join(f.home, "canvas-session.json"), "utf8")).toBe(before);
			expect(f.mailboxes.get(link.searchParams.get("cli_code")!)?.ack).toBeUndefined();
		} finally {
			if (proc.exitCode === null) proc.kill();
		}
	});

	test("a worker away for a moment is asked again; the answer still arrives", async () => {
		const f = fake();
		const { proc, link } = await startLogin(f, elsewhere(f));
		try {
			f.fail((method, url) => method === "POST" && url.pathname === "/cli-login/message/poll", 2);
			const session = JSON.parse(readFileSync(join(f.home, "canvas-session.json"), "utf8"));
			// Asked again after 3 s, then 6 s: a worker that is down isn't pressed.
			expect(await approveLogin(f.origin, link.toString(), session, { ackWithinMs: 20_000 })).toBe(true);
			expect(await proc.exited).toBe(0);
			expect(f.requests.filter((r) => r.path === "/cli-login/message/poll").length).toBeLessThan(10);
		} finally {
			if (proc.exitCode === null) proc.kill();
		}
	}, 30_000);

	test("a worker without the mailbox fails before any link is shown", async () => {
		const f = fake({ noCliLogin: true });
		const proc = Bun.spawn(cliCommand("login", "--site", f.origin, "--no-open", "--json", "--quiet"), {
			env: elsewhere(f),
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(await proc.exited).toBe(1);
		const error = JSON.parse(await new Response(proc.stdout).text());
		expect(error.error).toBe("LOGIN_UNAVAILABLE");
		expect(error.message).toContain("404");
		expect(await new Response(proc.stderr).text()).not.toContain("cli_code");
	});
});

describe("a long command keeps checking the sign-in", () => {
	test("a Disconnect during `wait` stops it within the check interval", async () => {
		const f = fake({ cardFolder: true });
		const started = Date.now();
		const waiting = f.runWith({ env: { FLOWITH_SIGNIN_CHECK_MS: "300" } }, "wait", ref(ids.running), "--timeout", "30");
		await Bun.sleep(1_500);
		f.opts.userStatus = 403;
		const r = await waiting;
		expect(r.json.error).toBe("NOT_LOGGED_IN");
		expect(Date.now() - started).toBeLessThan(15_000);
	}, 20_000);
	test("a login to another account made meanwhile in another terminal stops it, never carried on as that account", async () => {
		const f = fake({ cardFolder: true });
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

describe("models", () => {
	test("signed in: the server's list_models, each model's price and whether the user's credits pay for it", async () => {
		const f = fake();
		const all = await f.run("models");
		expect(all.code).toBe(0);
		expect(all.json.models.map((m: { kind: string; payable: boolean }) => `${m.kind} ${m.payable}`)).toEqual([
			"text true",
			"image true",
			"image true",
			"image null",
			"video false",
			"audio true",
		]);
		expect(all.json.models[4]).toMatchObject({ reason: "needs_paid_credits", price: { per: "second" } });
		// What an image model offers besides words, and an upscale model's sizes, as list_models gives them.
		expect(all.json.models[2].params).toMatchObject({ webSearch: true, byMode: { "image-edit": { maskEdit: true } } });
		expect(all.json.models[3].params.upscale.tiers).toEqual(["2k", "4k", "8k"]);
		const video = await f.run("models", "video", "--canvas", CONV);
		expect(video.json.models.map((m: { id: string }) => m.id)).toEqual(["seedance-2.5-flash"]);
		expect(callsOf(f, "list_models")).toEqual([{}, { kind: "video", canvasId: CONV }]);
	});
	test("a server from before list_models: the catalogue's models, with no verdict", async () => {
		const f = fake({ mcpOlder: true });
		const r = await f.run("models", "video");
		expect(r.code).toBe(0);
		expect(r.json.models.length).toBeGreaterThan(0);
		expect(r.json.models.every((m: { kind: string; payable: null }) => m.kind === "video" && m.payable === null)).toBe(
			true,
		);
		expect(r.json.models.find((m: { default?: true }) => m.default)?.id).toBe("seedance-2.5-flash");
		expect(callsOf(f, "list_models")).toEqual([]);
	});
	test("models <id> is one model's full limits, from the catalogue", async () => {
		const f = fake();
		const r = await f.run("models", "seedance-2.5-flash");
		expect(r.json).toMatchObject({ id: "seedance-2.5-flash" });
		expect(callsOf(f, "list_models")).toEqual([]);
	});
});

// Last: every call any command above made passes its tool's input schema in the pinned contract (scripts/mcp-contract.ts),
// as the hosted server checks it. A failure names the tool, the field and why.
test("every call the commands made passes its tool's schema in the pinned MCP contract", () => {
	expect(contractViolations).toEqual([]);
});
