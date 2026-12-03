/**
 * This CLI's version (package.json, next to the sources and next to the built file alike) and where its package is.
 */
import { readFileSync } from "node:fs";

export const VERSION = (() => {
	try {
		return (
			(JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: string })
				.version ?? "0"
		);
	} catch {
		return "0";
	}
})();

/**
 * One version's package on Flowith's own domain: flo-workers routers/cw-package.ts serves the GitHub release
 * `v<version>`'s canvas-cowork.tgz from Cloudflare's edge, with no git and no GitHub on the user's side. Always a
 * version's own address: npx keeps what it installed from an address for good (it reinstalls only when the address
 * changes), so a "latest" address would leave everyone on the first version they ran.
 */
export const packageUrl = (version: string) => `https://edge.flowith.io/cw/canvas-cowork-${version}.tgz`;
