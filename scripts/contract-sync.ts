/**
 * Follows Flowith's MCP contract (Koho 12-09, 「自动更新机制」): after every creater-agent deployment
 * (.github/workflows/contract.yml) this reads what next-gen and flowith.io serve and, when next-gen's differs from the
 * pin, pins it, writes the skill's generated parts from it (hosts/generate.ts: the tool list, Claude Code's read-only
 * rules) and checks that every name the skill's words use is still the contract's. When flowith.io serves the same
 * contract it also makes the next patch version, which the workflow releases; until then the change waits in its pull
 * request, so a release's pin is always what both sites serve.
 *
 *   node scripts/contract-sync.ts                  pin next-gen, regenerate, and version when flowith.io matches
 *   node scripts/contract-sync.ts --from <file>    the same from a contract file standing in for next-gen (tests)
 *
 * Prints what it did as JSON (changed, aligned, version, problems), and writes it to $GITHUB_OUTPUT when set.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { generate, loadManifest, ROOT, write } from "../hosts/generate.ts";
import { CONTRACT_URLS, contractSha256, type McpContract, pinnedSource, served } from "./mcp-contract.ts";

const at = (path: string) => new URL(`../${path}`, import.meta.url);
const fixture = at("scripts/__tests__/fixtures/mcp-contract.json");
const source = at("scripts/__tests__/fixtures/mcp-contract-source.json");

/** The next patch version: 2.4.0 → 2.4.1. */
export const nextPatch = (version: string) => {
	const [major, minor, patch] = version.split(".").map(Number);
	if ([major, minor, patch].some((n) => !Number.isInteger(n))) throw new Error(`Not a version: ${version}`);
	return `${major}.${minor}.${patch! + 1}`;
};

/** Pins `contract` as read from `url`. */
function pin(contract: McpContract, url: string) {
	writeFileSync(fixture, `${JSON.stringify(contract, null, "\t")}\n`);
	writeFileSync(source, `${JSON.stringify({ url, commit: contract.commit, sha256: contract.sha256 }, null, "\t")}\n`);
}

/** The next patch version in package.json and the manifest, with its CHANGELOG section. */
function version(contract: McpContract, today: string): string {
	const pkgPath = at("package.json");
	const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string };
	const next = nextPatch(pkg.version);
	const replaceVersion = (url: URL) => {
		const text = readFileSync(url, "utf8");
		const was = `"version": "${pkg.version}"`;
		if (!text.includes(was)) throw new Error(`${url.pathname} has no ${was}.`);
		writeFileSync(url, text.replace(was, `"version": "${next}"`));
	};
	replaceVersion(pkgPath);
	replaceVersion(at("hosts/manifest.json"));
	const changelog = at("CHANGELOG.md");
	const text = readFileSync(changelog, "utf8");
	const first = text.indexOf("\n## ");
	const section = `\n## ${next} — ${today}\n\nFlowith's MCP contract changed (creater-agent ${contract.commit?.slice(0, 8)}, sha256 ${contract.sha256.slice(0, 12)}…, served by next-gen and flowith.io alike): pinned again by the contract sync, the skill's tool list and Claude Code's read-only rules generated from it, and every name the skill uses checked against it.\n`;
	writeFileSync(changelog, `${text.slice(0, first)}${section}${text.slice(first)}`);
	return next;
}

export interface SyncResult {
	changed: boolean;
	aligned: boolean;
	commit: string | null;
	sha256: string;
	flowith: string | null;
	version?: string;
	problems?: string;
}

/** A site's contract, read again twice over 20 seconds before a blip counts: a deployment can just be switching over. */
async function read(site: string): Promise<McpContract> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await served(site);
		} catch (error) {
			if (attempt === 3) throw error;
			await new Promise((resolve) => setTimeout(resolve, 10_000));
		}
	}
}

export async function sync(options: { from?: string; today?: string } = {}): Promise<SyncResult> {
	const nextGen = options.from
		? (JSON.parse(readFileSync(options.from, "utf8")) as McpContract)
		: await read("next-gen");
	if (contractSha256(nextGen) !== nextGen.sha256) throw new Error("The contract's hash is not its own.");
	const flowith = options.from ? null : await read("flowith").catch(() => null);
	const was = pinnedSource();
	const result: SyncResult = {
		changed: nextGen.sha256 !== was.sha256,
		aligned: flowith?.sha256 === nextGen.sha256,
		commit: nextGen.commit,
		sha256: nextGen.sha256,
		flowith: flowith?.sha256 ?? null,
	};
	if (!result.changed) return result;
	pin(nextGen, options.from ?? CONTRACT_URLS["next-gen"]!);
	try {
		// Throws when the skill names what this contract doesn't have.
		generate(loadManifest(), ROOT);
		if (result.aligned) result.version = version(nextGen, options.today ?? new Date().toISOString().slice(0, 10));
		write();
	} catch (error) {
		result.problems = error instanceof Error ? error.message : String(error);
	}
	return result;
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname) {
	const from = process.argv.indexOf("--from");
	const result = await sync({ from: from > 0 ? process.argv[from + 1] : undefined });
	console.log(JSON.stringify(result, null, 2));
	if (process.env.GITHUB_OUTPUT) {
		const { problems, ...rest } = result;
		appendFileSync(
			process.env.GITHUB_OUTPUT,
			`${Object.entries({ ...rest, ok: !problems })
				.map(([key, value]) => `${key}=${value ?? ""}`)
				.join("\n")}\nproblems<<__END__\n${problems ?? ""}\n__END__\n`,
		);
	}
}
