#!/usr/bin/env node
/**
 * Builds the CLI into one file, dist/canvas-cowork.mjs: what `npx` and the npm package run (package.json `bin`) and
 * what the skill runs from its folder. One ES module with no dependencies, for Node 18 and later: the TypeScript
 * sources need Node 22.18 (type stripping), which many computers don't have. It is committed, like the host packages,
 * so installing from GitHub builds nothing; CI checks it matches the sources.
 *
 *   node scripts/build.ts           write dist/canvas-cowork.mjs (Bun works too)
 *   node scripts/build.ts --check   exit 1 if dist/canvas-cowork.mjs isn't what the sources build
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, formatMessages, type Plugin } from "esbuild";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const OUT = "dist/canvas-cowork.mjs";

/**
 * In one file, every module's `import.meta.url` is the file's own, while each source means its own place by it
 * (commands/hosted.ts reads ../../package.json). So each source's becomes the address it has in the package, from the
 * built file's: what it reads next to itself is found as from the sources.
 */
const ownImportMetaUrl: Plugin = {
	name: "own-import-meta-url",
	setup(b) {
		b.onLoad({ filter: /\.ts$/ }, (args) => {
			const source = readFileSync(args.path, "utf8");
			if (!source.includes("import.meta.url")) return undefined;
			const fromBuilt = relative(join(ROOT, dirname(OUT)), args.path)
				.split(sep)
				.join("/");
			return {
				contents: source.replaceAll("import.meta.url", `new URL(${JSON.stringify(fromBuilt)}, import.meta.url).href`),
				loader: "ts",
			};
		});
	},
};

/** The built file's text, from the sources as they are now. */
export async function bundle(root = ROOT): Promise<string> {
	const result = await build({
		absWorkingDir: root,
		entryPoints: ["scripts/index.ts"],
		outfile: OUT,
		write: false,
		bundle: true,
		platform: "node",
		format: "esm",
		// The oldest Node it runs on (lib/runtime.ts OLDEST_NODE, package.json engines).
		target: "node18",
		charset: "utf8",
		legalComments: "none",
		banner: {
			js: "// Built from scripts/ by `node scripts/build.ts`: change the sources and run it, never this file.",
		},
		plugins: [ownImportMetaUrl],
		logLevel: "silent",
	});
	// A warning here (syntax Node 18 lacks, an import that resolves to nothing) would ship: it stops the build.
	if (result.warnings.length) throw new Error((await formatMessages(result.warnings, { kind: "warning" })).join("\n"));
	const [file] = result.outputFiles;
	if (!file || result.outputFiles.length !== 1) throw new Error(`Expected one file, got ${result.outputFiles.length}.`);
	return file.text;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const text = await bundle();
	const path = join(ROOT, OUT);
	if (process.argv.includes("--check")) {
		if (!existsSync(path) || readFileSync(path, "utf8") !== text) {
			process.stderr.write(`${OUT} isn't what the sources build (run \`node scripts/build.ts\`).\n`);
			process.exit(1);
		}
		process.stdout.write(`${OUT} matches the sources.\n`);
	} else {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text, { mode: 0o755 });
		process.stdout.write(`Wrote ${OUT} (${Math.round(Buffer.byteLength(text) / 1024)} KB).\n`);
	}
}
