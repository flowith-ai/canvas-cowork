/** The command line: positional words and `--flags`, read the same way by every command. */

import { CliError } from "../lib/http.ts";

export const BOOLEAN_FLAGS = new Set([
	"json",
	"quiet",
	"no-wait",
	"wait",
	"full",
	"fresh",
	"dry-run",
	"no-audio",
	"audio",
	"draft",
	"transparent",
	"web-search",
	"no-open",
	"code",
	"open",
	"handoff",
	"instrumental",
	"vocals",
	"layout",
	"layers",
	"add",
	"help",
	"watch",
]);

export interface Args {
	cmd: string;
	pos: string[];
	flags: Map<string, string[]>;
}

export function parseArgs(argv: string[]): Args {
	const pos: string[] = [];
	const flags = new Map<string, string[]>();
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]!;
		if (a === "--") {
			pos.push(...argv.slice(i + 1));
			break;
		}
		if (a.startsWith("--")) {
			const eq = a.indexOf("=");
			const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
			let value: string;
			if (eq > 0) value = a.slice(eq + 1);
			else if (BOOLEAN_FLAGS.has(name)) value = "true";
			else if (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) value = argv[++i]!;
			else if (name === "voice")
				value = "true"; // soundtrack also accepts --voice without a line.
			else throw new CliError(`--${name} requires a value. See \`<command> --help\`.`, "INVALID_PARAM");
			flags.set(name, [...(flags.get(name) ?? []), value]);
		} else pos.push(a);
	}
	return { cmd: pos.shift() ?? "help", pos, flags };
}

export const flag = (a: Args, name: string) => a.flags.get(name)?.at(-1);

export const flags = (a: Args, name: string) =>
	(a.flags.get(name) ?? []).flatMap((v) =>
		v
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean),
	);

export const has = (a: Args, name: string) => a.flags.has(name) && flag(a, name) !== "false";

export const num = (a: Args, name: string) => {
	const v = flag(a, name);
	if (v === undefined) return undefined;
	const n = Number(v);
	if (!Number.isFinite(n)) throw new CliError(`--${name} takes a number.`, "INVALID_PARAM");
	return n;
};
