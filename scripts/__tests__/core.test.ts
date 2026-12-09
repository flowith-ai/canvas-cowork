import { describe, expect, test } from "bun:test";
import { resolveModel, videoParams, type Catalog } from "../lib/catalog.ts";
import { cardsFrom, findCard, readableError, type FlowNodeRow } from "../lib/desk.ts";
import { nameReferences, resultOf, titleFrom, videoRequest, type Ref } from "../lib/generate.ts";
import { imageSize } from "../lib/media.ts";
import { klingReferenceName, seedanceReferenceName } from "../lib/reference-names.ts";
import { readFileSync } from "node:fs";
import { parseArgs } from "../cli/args.ts";
import { HELP } from "../cli/help.ts";
import { packageUrl, VERSION } from "../lib/version.ts";
import { agentName } from "../cli/output.ts";
import { agentDisplayName, landingPage } from "../lib/oauth.ts";
import { browserElsewhere, mcpUrlFor, openCommand } from "../lib/session.ts";
import { layoutScript } from "../commands/on-canvas.ts";
import { offersOf } from "../commands/models.ts";
import { layersOf } from "../lib/layers.ts";
import { moveInto, pathOf } from "../lib/folder-cards.ts";
import { cardSize, nearestFree } from "../lib/write.ts";
import { NodeWebSocket } from "../lib/websocket.ts";
import { needsNewerNode } from "../lib/runtime.ts";

const catalog: Catalog = {
	"dola-seedream-5-5-261028": {
		media: "image",
		title: "Seedream 5.5",
		sort: -1,
		supportedAspectRatios: ["1:1", "16:9", "4:3"],
		supportedImageSizes: ["2k", "1k"],
		maxReferenceImages: 10,
		supportedImageBackgrounds: ["auto", "transparent"],
		estimatedPrice: 12,
	},
	"gpt-image-2.6-flare": {
		media: "image",
		title: "GPT Image 2.6 Flare",
		sort: 1,
		sizeMatrix: {
			ratios: ["1:1", "16:9"],
			resolutions: ["1K", "2K"],
			sizes: { "1:1": { "1K": "1024x1024", "2K": "2048x2048" }, "16:9": { "1K": "1280x720", "2K": "2048x1152" } },
		},
		supportedQualities: ["low", "high"],
	},
	"seedance-2.5-flash": {
		media: "video",
		sort: 78,
		supportedAspectRatios: ["adaptive", "16:9"],
		supportedDurations: ["-1", "4", "5"],
		supportedResolutions: ["480p", "720p"],
		supportsAudio: true,
		supportedKeyframe: true,
		referenceAssetLimits: { total: 20, image: 10, audio: 5, video: 5 },
		pricePerSecond: { audioOn: 80704, audioOff: 80704 },
	},
	"kling-video/v4": {
		media: "video",
		sort: 75,
		supportedAspectRatios: ["auto", "16:9"],
		supportedDurations: ["5"],
		supportedResolutions: ["720p", "1080p"],
		supportedKeyframe: true,
		referenceAssetLimits: { total: 15, image: 10, video: 5, audio: 0 },
	},
	"veo-3.1-fast-image-to-video": {
		media: "video",
		sort: 90,
		supportedAspectRatios: ["16:9"],
		supportedDurations: ["8"],
		supportedResolutions: ["720p"],
		supportsAudio: true,
	},
	"claude-opus-5-5": { media: "text", sort: 1, title: "Claude Opus 5.5" },
};

const ref = (media: Ref["media"], n: number): Ref => ({
	url: `https://x/${media}${n}.${media === "image" ? "png" : media === "video" ? "mp4" : "mp3"}`,
	name: `${media}${n}`,
	media,
});

describe("models", () => {
	test("defaults follow the canvas (video starts on Seedance 2.5 Flash)", () => {
		expect(resolveModel(catalog, "image", undefined).id).toBe("dola-seedream-5-5-261028");
		expect(resolveModel(catalog, "video", undefined).id).toBe("seedance-2.5-flash");
	});
	test("models resolve by display name", () => {
		expect(resolveModel(catalog, "image", "Seedream 5.5").id).toBe("dola-seedream-5-5-261028");
		expect(() => resolveModel(catalog, "image", "nope")).toThrow(/not a image model/);
	});
	test("video defaults: 16:9, 5 s, 720p when offered", () => {
		expect(videoParams("seedance-2.5-flash", catalog["seedance-2.5-flash"]!, {})).toEqual({
			aspect_ratio: "16:9",
			duration: "5",
			resolution: "720p",
		});
	});
});

describe("reference naming", () => {
	test("Seedance names its references 图片N / 视频N, unmentioned ones appended", () => {
		expect(
			nameReferences("the cat in @image1 dances to audio1", seedanceReferenceName, { image: 2, video: 0, audio: 1 }),
		).toBe("the cat in 图片1 dances to 音频1 图片2");
	});
	test("Kling counts its first frame before references", () => {
		expect(nameReferences("@image1 walks in", klingReferenceName, { image: 1, video: 0, audio: 0 }, { image: 1 })).toBe(
			"@image_2 walks in",
		);
	});
	test("naming something not sent is refused", () => {
		expect(() => nameReferences("use image3", seedanceReferenceName, { image: 2, video: 0, audio: 0 })).toThrow(
			/only 2 image/,
		);
	});
});

describe("requests", () => {
	test("a video's first and last frames become keyFrames; refs go per kind", () => {
		const m = catalog["seedance-2.5-flash"]!;
		const framed = videoRequest(
			{ prompt: "p", modelId: "seedance-2.5-flash", model: m, first: ref("image", 1), last: ref("image", 2), refs: [] },
			"n",
			"c",
			"c",
			{ x: 0, y: 0 },
		);
		expect((framed.body as Record<string, unknown>).keyFrames).toEqual([
			"https://x/image1.png",
			"https://x/image2.png",
		]);
		const refd = videoRequest(
			{
				prompt: "@image1 sings @audio1",
				modelId: "seedance-2.5-flash",
				model: m,
				refs: [ref("image", 1), ref("audio", 1)],
			},
			"n",
			"c",
			"c",
			{ x: 0, y: 0 },
		);
		expect(refd.body).toMatchObject({
			prompt: "图片1 sings 音频1",
			image_urls: ["https://x/image1.png"],
			audio_urls: ["https://x/audio1.mp3"],
			audio: true,
		});
	});
	test("frames and references don't mix except on Kling", () => {
		const m = catalog["seedance-2.5-flash"]!;
		expect(() =>
			videoRequest(
				{ prompt: "p", modelId: "seedance-2.5-flash", model: m, first: ref("image", 1), refs: [ref("image", 2)] },
				"n",
				"c",
				"c",
				{ x: 0, y: 0 },
			),
		).toThrow(/can't be combined/);
		const k = videoRequest(
			{
				prompt: "@image1 runs",
				modelId: "kling-video/v4",
				model: catalog["kling-video/v4"]!,
				first: ref("image", 1),
				refs: [ref("image", 2)],
			},
			"n",
			"c",
			"c",
			{ x: 0, y: 0 },
		);
		expect(k.body.prompt).toBe("@image_2 runs");
		expect("audio" in k.body).toBe(false);
	});
	test("a model without named references takes one picture as its first frame", () => {
		const v = videoRequest(
			{
				prompt: "p",
				modelId: "veo-3.1-fast-image-to-video",
				model: catalog["veo-3.1-fast-image-to-video"]!,
				refs: [ref("image", 1)],
			},
			"n",
			"c",
			"c",
			{ x: 0, y: 0 },
		);
		expect((v.body as Record<string, unknown>).imageURL).toBe("https://x/image1.png");
		expect(v.body.duration).toBe("8");
	});
	test("titles come from the first sentence", () => {
		expect(titleFrom("一只橘猫趴在窗边。清晨柔光")).toBe("一只橘猫趴在窗边");
		expect(titleFrom("戴红帽的橘猫慢慢抬起头，眨了眨眼，尾巴轻轻摆动")).toBe("戴红帽的橘猫慢慢抬起头");
		expect(titleFrom("A red roadster on a coastal road at sunset, cinematic wide shot")).toBe(
			"A red roadster on a coastal",
		);
	});
});

describe("reading the canvas", () => {
	const row = (
		id: string,
		type: string,
		data: Record<string, unknown>,
		position = { x: 0, y: 0 },
		w = 384,
		h = 216,
	): FlowNodeRow => ({
		id,
		conv_id: "c",
		type,
		p_id: "c",
		position,
		width: w,
		height: h,
		data,
		created_at: "2026-11-16T00:00:00Z",
	});
	const g = "11111111-0000-0000-0000-000000000000";
	const a = "aaaaaaaa-0000-0000-0000-000000000000";
	const b = "bbbbbbbb-0000-0000-0000-000000000000";
	const cards = cardsFrom([
		row(g, "11", { name: "Shots", title: "分组 (2 个节点)" }, { x: 232, y: -120 }, 464, 560),
		row(
			a,
			"2",
			{ isImage: true, value: "https://x/a.png", group_id: g, title: "AI", status: "finished" },
			{ x: 232, y: 40 },
		),
		row(
			b,
			"13",
			{ videoId: "https://x/b.mp4", status: "finished", title: "Clip", promptReferenceNodes: [{ id: a }] },
			{ x: 600, y: 0 },
		),
	]);
	test("group members are placed from their group's corner; stored positions are top-centre", () => {
		const member = cards.find((c) => c.id === a)!;
		expect(member.rect).toEqual({ x: 0 + 232 - 192, y: -120 + 40, width: 384, height: 216 });
		expect(member.groupId).toBe(g);
		expect(member.title).toBeUndefined();
	});
	test("groups are named by their name, cards by their title; links come back", () => {
		expect(cards.find((c) => c.id === g)!.title).toBe("Shots");
		expect(cards.find((c) => c.id === b)!.references).toEqual([a]);
		expect(cards.find((c) => c.id === b)!.kind).toBe("video");
	});
	test("provider failures read as one sentence", () => {
		const raw = JSON.stringify({
			value: "provider_error",
			error_type: "provider_error",
			error_message: "Workflow delivery failed: -1",
			request_error: { message: "x" },
		});
		expect(readableError(raw)).toBe("provider_error: Workflow delivery failed: -1");
		expect(readableError("Generation failed\n\nPlease try again.")).toBe("Generation failed Please try again.");
	});
	test("a refused card that became the canvas's credits card keeps its kind and reads as NO_CREDITS", () => {
		const [refused] = cardsFrom([
			row(a, "22", {
				status: "failed",
				errorMessage: "insufficient credits",
				agentRequest: { kind: "video", body: {} },
			}),
		]);
		expect(refused!.kind).toBe("video");
		expect(resultOf(refused!)).toMatchObject({ status: "failed", code: "NO_CREDITS", error: "insufficient credits" });
	});
	test("cards are found by ref, prefix or title", () => {
		expect(findCard(cards, "bbbb").id).toBe(b);
		expect(findCard(cards, "clip").id).toBe(b);
		expect(() => findCard(cards, "zzzz")).toThrow(/No card/);
	});
	test("a card is found by its path in the canvas folder, as list and read give it", () => {
		expect(findCard(cards, "Clip.mp4").id).toBe(b);
		expect(findCard(cards, "Shots/Clip.mp4").id).toBe(b);
		expect(() => findCard(cards, "Shots/Nothing.png")).toThrow(/No card/);
	});
});

describe("layout helpers", () => {
	test("card sizes follow the canvas", () => {
		expect(cardSize("image", "16:9")).toEqual({ width: 384, height: 216 });
		expect(cardSize("text")).toEqual({ width: 384, height: 520 });
	});
	test("nearestFree stays put when clear and steps aside when not", () => {
		expect(nearestFree({ width: 100, height: 100 }, { x: 0, y: 0 }, [])).toEqual({ x: 0, y: 0 });
		const moved = nearestFree({ width: 100, height: 100 }, { x: 0, y: 0 }, [{ x: 0, y: 0, width: 100, height: 100 }]);
		expect(moved).not.toEqual({ x: 0, y: 0 });
	});
	test("image headers give their size", () => {
		const png = Buffer.alloc(32);
		png.writeUInt32BE(0x89504e47, 0);
		png.writeUInt32BE(1920, 16);
		png.writeUInt32BE(1080, 20);
		expect(imageSize(png)).toEqual({ width: 1920, height: 1080 });
	});
});

describe("listed clip prices (`models`)", () => {
	const { catalog } = require("./fake-flowith.ts") as typeof import("./fake-flowith.ts");
	const { listPrice } = require("../lib/video-cost.ts") as typeof import("../lib/video-cost.ts");
	test("say the size they are quoted at; a request's own price comes from the worker", () => {
		expect(listPrice(catalog["seedance-2.5"] as never)).toEqual({ credits: 622, at: "480p" });
		expect(listPrice(catalog["kling-video/v4"] as never)).toEqual({ credits: 1021, at: "720p" });
		expect(listPrice(catalog["muse-video"] as never)).toEqual({ credits: 15 });
	});
});

describe("charges of cards only claimed for a retry", () => {
	test("a card only claimed (never sent from here) makes the charge unknown, not zero", async () => {
		const { chargeOf } = await import("../lib/ledger.ts");
		const claiming = {
			card: "c1",
			conv: "v",
			model: "m",
			kind: "image" as const,
			from: 0,
			to: 0,
			answer: "claiming" as const,
			attempt: "x",
		};
		// A charge of that model at that moment (another card's) is not taken for it.
		const other = {
			model: "m",
			req_id: "r1",
			tokens_used: 5000,
			billing_unit_price: null,
			created_at: new Date(0).toISOString(),
		};
		expect("unknown" in chargeOf([claiming], [other], 1)).toBe(true);
	});
});

describe("layouts are layout_canvas scripts", () => {
	const a = "11111111-1111-4111-8111-111111111111";
	const b = "22222222-2222-4222-8222-222222222222";
	test("tidy without cards is Organize; with --as each layout is one of the API's moves", () => {
		expect(layoutScript([])).toBe("tidy()");
		expect(layoutScript([a, b])).toBe(
			`const cards = ${JSON.stringify([a, b])}.map((id) => node({ ids: id }))\nconst gap = 48, columns = 0\ntidy(cards)`,
		);
		expect(layoutScript([a, b], "hdistribute")).toContain('distribute(cards, "h")');
		expect(layoutScript([a, b], "row", { gap: 32 })).toContain("const gap = 32");
		expect(() => layoutScript([a, b], "spiral")).toThrow("--as takes");
		expect(() => layoutScript([], "row")).toThrow("Name the cards");
	});
});

describe("cards by the names given them", () => {
	const now = {
		seq: 1,
		files: [
			{ path: "Cat.png", hash: "h", size: 1, id: "a1000000-0000-4000-8000-000000000002" },
			{ path: "Board/Cat.png", hash: "h", size: 1, id: "b1000000-0000-4000-8000-000000000002" },
			{ path: "Board/Shot list.md", hash: "h", size: 1, id: "c1000000-0000-4000-8000-000000000002" },
		],
	};
	test("several files move into a folder at once; one moves to its own name inside it", () => {
		expect(moveInto(["Cat.png", "Board/Shot list.md"], "Picks")).toEqual({
			from: ["Cat.png", "Board/Shot list.md"],
			to: "Picks",
		});
		expect(moveInto(["Cat.png"], "Picks")).toEqual({ from: "Cat.png", to: "Picks/Cat.png" });
		expect(moveInto(["Board/Cat.png"], "")).toEqual({ from: "Board/Cat.png", to: "Cat.png" });
	});
	test("a path, a ref or id prefix, or a title with or without its extension", () => {
		expect(pathOf(now, "Board/Cat.png")).toBe("Board/Cat.png");
		expect(pathOf(now, "b1000000")).toBe("Board/Cat.png");
		expect(pathOf(now, "shot list")).toBe("Board/Shot list.md");
		expect(pathOf(now, "Shot list.md")).toBe("Board/Shot list.md");
	});
	test("a name several cards have is refused with them; a missing one says how to find it", () => {
		expect(() => pathOf(now, "Cat")).toThrow("names several cards: Cat.png, Board/Cat.png");
		expect(() => pathOf(now, "Dog")).toThrow("`look` lists its cards");
	});
	test("a group is its folder, by path or name", () => {
		expect(pathOf(now, "board", { folder: true })).toBe("Board");
		expect(() => pathOf(now, "Nope", { folder: true })).toThrow('No group "Nope"');
	});
});

describe("opening the sign-in page", () => {
	const url = "https://flowith.io/blank?agent_connect=1&code=ABCD-EFGH&key=k";
	test("hands the whole address to the system, never to a shell that would cut it at `&`", () => {
		expect(openCommand(url, "win32")).toEqual(["rundll32", ["url.dll,FileProtocolHandler", url]]);
		expect(openCommand(url, "darwin")).toEqual(["open", [url]]);
		expect(openCommand(url, "linux")).toEqual(["xdg-open", [url]]);
	});
});

describe("which agent is writing", () => {
	const keys = ["DSH_SHELL", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "FLOWITH_AGENT"] as const;
	const run = (env: Partial<Record<(typeof keys)[number], string>>, argv = ["whoami"]) => {
		const saved = keys.map((k) => [k, process.env[k]] as const);
		for (const k of keys) delete process.env[k];
		Object.assign(process.env, env);
		try {
			return agentName(parseArgs(argv));
		} finally {
			for (const [k, v] of saved)
				if (v === undefined) delete process.env[k];
				else process.env[k] = v;
		}
	};
	test("DeepSeek Harness names itself, even started from a Claude Code terminal", () => {
		expect(run({ DSH_SHELL: "1", CLAUDECODE: "1" })).toBe("dsh");
		expect(run({ CLAUDECODE: "1" })).toBe("claude-code");
	});
	test("a name given on the command line or in FLOWITH_AGENT still wins", () => {
		expect(run({ DSH_SHELL: "1" }, ["whoami", "--agent", "mine"])).toBe("mine");
		expect(run({ DSH_SHELL: "1", FLOWITH_AGENT: "theirs" })).toBe("theirs");
	});
});

describe("signing in", () => {
	test("the browser counts as elsewhere over SSH or on Linux without a display", () => {
		expect(browserElsewhere({}, "darwin")).toBe(false);
		expect(browserElsewhere({ SSH_CONNECTION: "1 2 3 4" }, "darwin")).toBe(true);
		expect(browserElsewhere({}, "linux")).toBe(true);
		expect(browserElsewhere({ DISPLAY: ":0" }, "linux")).toBe(false);
		expect(browserElsewhere({ WSL_DISTRO_NAME: "Ubuntu" }, "linux")).toBe(false);
		expect(browserElsewhere({}, "win32")).toBe(false);
	});

	test("the consent card names the agent as people know it", () => {
		expect(agentDisplayName("claude-code")).toBe("Claude Code");
		expect(agentDisplayName("dsh")).toBe("DeepSeek Harness");
		expect(agentDisplayName("other")).toBe("Agent");
		expect(agentDisplayName("My\u0007Bot")).toBe("MyBot");
	});

	test("the landing page speaks the browser's language and escapes the name", () => {
		expect(landingPage("codex", { code: "c" }, "zh-CN,zh;q=0.9")).toContain("Codex 已连接");
		expect(landingPage("codex", { code: "c" }, "en-US")).toContain("Codex is connected");
		expect(landingPage("<b>", { error: "access_denied" })).toContain("&#60;b&#62;");
	});

	test("each site's hosted tools", () => {
		expect(mcpUrlFor("https://flowith.io")).toBe("https://agent.flowith.io/mcp");
		expect(mcpUrlFor("next-gen.flowith.io")).toBe("https://flowith-creator-agent-preview.fly.dev/mcp");
		expect(mcpUrlFor("https://beta.flowith.io")).toBeUndefined();
	});
});

describe("pictures beyond words", () => {
	test("models says what an image model offers besides words, in any mode, and an upscale model's sizes", () => {
		expect(
			offersOf({
				kind: "image",
				id: "nano-banana-3",
				name: "Nano Banana 3",
				tools: ["generate_image", "edit_image"],
				payable: true,
				params: {
					outputFormats: ["png", "svg"],
					backgrounds: ["auto", "transparent"],
					webSearch: true,
					contextFiles: { video: { max: 1 }, pdf: { max: 1 } },
					byMode: { "image-edit": { maskEdit: true } },
				},
			}),
		).toBe("svg, transparent, web search, mask, video context, pdf context");
		const upscaler = { kind: "image" as const, id: "u", name: "U", tools: ["upscale_image"], payable: null };
		expect(offersOf({ ...upscaler, params: { upscale: { tiers: ["2k", "4k", "8k"], scales: [] } } })).toBe(
			"upscale 2k/4k/8k",
		);
		expect(offersOf({ ...upscaler, params: { outputFormats: ["png", "jpeg"] } })).toBe("");
	});

	test("a card's layers are read while they still make the picture it shows, as the canvas reads them", () => {
		const layer = {
			id: "l1",
			url: "https://cdn.test/l1.png",
			name: "背景",
			width: 10,
			height: 8,
			x: 5,
			y: 4,
			scale: 1,
		};
		const doc = { version: 1, width: 10, height: 8, composite: "https://cdn.test/flat.png", layers: [layer] };
		expect(layersOf({ value: "https://cdn.test/flat.png", layers: doc })).toEqual({
			width: 10,
			height: 8,
			layers: [{ url: layer.url, name: "背景", width: 10, height: 8, visible: true, opacity: 1, x: 5, y: 4, scale: 1 }],
		});
		// imageURL (its last) is the picture before value.
		expect(
			layersOf({ imageURL: ["https://cdn.test/old.png", "https://cdn.test/flat.png"], value: "x", layers: doc }),
		).toBeDefined();
		expect(layersOf({ value: "https://cdn.test/other.png", layers: doc })).toBeUndefined();
		expect(layersOf({ value: "https://cdn.test/flat.png", layers: { ...doc, version: 2 } })).toBeUndefined();
		expect(
			layersOf({ value: "https://cdn.test/flat.png", layers: { ...doc, layers: [{ ...layer, scale: 0 }] } }),
		).toBeUndefined();
	});
});

describe("help", () => {
	// npx keeps what it installed from an address, so help names this version's own package, never a "latest" one.
	test("names this version's package on Flowith's address", () => {
		const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
		expect(VERSION).toBe(pkg.version);
		expect(HELP).toContain(`npx -y ${packageUrl(pkg.version)}`);
	});
	// `help` is how an agent finds a command: `tools` and `call` shipped without a line there (2.2.0).
	test("names every command, aliases aside", () => {
		const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
		const block = source.slice(
			source.indexOf("const COMMANDS"),
			source.indexOf("\n};", source.indexOf("const COMMANDS")),
		);
		const commands = [...block.matchAll(/^\t"?([\w-]+)"?:/gm)].map(([, name]) => name!);
		expect(commands).toContain("call");
		const aliases = ["status", "list", "switch"];
		const missing = commands.filter(
			(name) => !aliases.includes(name) && !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(HELP),
		);
		expect(missing).toEqual([]);
	});
});

describe("on Node before 22", () => {
	test("the WebSocket of its own carries text both ways in every frame size, answers pings and closes", async () => {
		const server = Bun.serve<undefined>({
			port: 0,
			fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no", { status: 400 })),
			websocket: {
				open: (ws) => void ws.ping("are you there"),
				message: (ws, message) => (String(message) === "bye" ? ws.close(1000, "done") : void ws.send(message)),
			},
		});
		try {
			const ws = new NodeWebSocket(`ws://127.0.0.1:${server.port}/realtime/v1/websocket?vsn=1.0.0`);
			const received: string[] = [];
			const closed = new Promise<void>((resolve) => (ws.onclose = () => resolve()));
			await new Promise<void>((resolve, reject) => {
				ws.onopen = () => resolve();
				ws.onerror = () => reject(new Error("no connection"));
			});
			expect(ws.readyState).toBe(1);
			// Up to 125 bytes, up to 64 KiB, beyond: the three lengths a frame can say; and words beyond ASCII.
			const sent = ["短い 🐈", "x".repeat(300), "y".repeat(70_000)];
			const echoed = new Promise<void>((resolve) => {
				ws.onmessage = (event) => {
					received.push(String(event.data));
					if (received.length === sent.length) resolve();
				};
			});
			for (const text of sent) ws.send(text);
			await echoed;
			expect(received).toEqual(sent);
			ws.send("bye");
			await closed;
			expect(ws.readyState).toBe(3);
		} finally {
			server.stop(true);
		}
	});

	test("a server that isn't a WebSocket's, or none at all, fails the connection", async () => {
		const server = Bun.serve({ port: 0, fetch: () => new Response("plain HTTP") });
		try {
			for (const url of [`ws://127.0.0.1:${server.port}/`, "ws://127.0.0.1:9/"]) {
				const ws = new NodeWebSocket(url);
				const failed = await new Promise<boolean>((resolve) => {
					ws.onopen = () => resolve(false);
					ws.onerror = () => resolve(true);
				});
				expect(failed).toBe(true);
			}
		} finally {
			server.stop(true);
		}
	});

	test("a Node feature this Node lacks is said in one sentence naming the Node that has it", () => {
		const watch = Object.assign(
			new Error(
				"The feature watch recursively is unavailable on the current platform, which is being used to run Node.js",
			),
			{ code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" },
		);
		expect(needsNewerNode(watch)).toMatch(/^Watching a folder \(`sync --watch`\) on Linux needs Node 20 or later/);
		expect(needsNewerNode(new Error("anything else"))).toBeUndefined();
	});
});
