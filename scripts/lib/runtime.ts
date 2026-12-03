/**
 * What the CLI needs of the Node it runs on, settled before anything else runs (scripts/index.ts imports this first).
 * The built file (dist/canvas-cowork.mjs, scripts/build.ts) runs on Node 18 and later, and on Bun; the TypeScript
 * sources need Node 22.18 (type stripping) and never reach this on anything older.
 */

import { webcrypto } from "node:crypto";

/** The oldest Node the built file runs on (package.json engines, scripts/build.ts target). */
export const OLDEST_NODE = 18;

const [major = 0] = process.versions.node.split(".").map(Number);
if (!process.versions.bun && major < OLDEST_NODE) {
	process.stderr.write(`canvas-cowork needs Node ${OLDEST_NODE} or later (this is ${process.version}), or Bun.\n`);
	process.exit(1);
}

// Node 18 has the Web Crypto API (crypto.randomUUID, crypto.subtle) only in node:crypto; 19 and later also as `crypto`.
if (!globalThis.crypto)
	Object.defineProperty(globalThis, "crypto", {
		value: webcrypto,
		configurable: true,
		enumerable: true,
		writable: true,
	});

// Early Node 18 releases call fetch experimental (18.0 does, 18.14 no longer), and 22.0 to 22.3 WebSocket, and say so
// on stderr at the first use: a line that agents reading stderr took for an error. Only those warnings are dropped.
const emitWarning = process.emitWarning;
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) =>
	/^(The Fetch API is an experimental feature|WebSockets are experimental)/.test(
		String((warning as Error)?.message ?? warning),
	)
		? undefined
		: (emitWarning as (...args: unknown[]) => void).call(process, warning, ...rest)) as typeof process.emitWarning;

/**
 * An error from a Node feature this Node lacks, said in one sentence that names the Node that has it; undefined for
 * any other error.
 */
export function needsNewerNode(error: unknown): string | undefined {
	const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
	// fs.watch watches a folder with everything in it on Linux from Node 20 (`sync --watch`).
	if (code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" && String(message).includes("watch recursively"))
		return `Watching a folder (\`sync --watch\`) on Linux needs Node 20 or later (this is ${process.version}).`;
	return undefined;
}
