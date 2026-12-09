/**
 * The hosted MCP server's contract this repository is built against (agent health 12-07, 「唯一契约」): creater-agent
 * publishes what /mcp serves (each audience's tools, their input schemas and annotations, list_models' answer, the
 * commit) at /creator/mcp-contract.json on every deployment; this repository pins one copy
 * (scripts/__tests__/fixtures/mcp-contract.json) with where and at which commit it was read
 * (mcp-contract-source.json). The CLI tests check every call a command makes against the pinned schemas
 * (fake-flowith.ts); this script checks the pin itself, and with --live compares it with what a deployment serves now.
 *
 *   node scripts/mcp-contract.ts                    the pin is whole: its hash is what its contents hash to
 *   node scripts/mcp-contract.ts --live [site]      the pin is what next-gen (or flowith.io) serves now
 *   node scripts/mcp-contract.ts --pin [site]       pin what next-gen (or flowith.io) serves now
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

export const CONTRACT_URLS: Record<string, string> = {
	"next-gen": "https://flowith-creator-agent-preview.fly.dev/creator/mcp-contract.json",
	flowith: "https://agent.flowith.io/creator/mcp-contract.json",
};

const fixture = new URL("./__tests__/fixtures/mcp-contract.json", import.meta.url);
const source = new URL("./__tests__/fixtures/mcp-contract-source.json", import.meta.url);

export interface McpContract {
	schemaVersion: number;
	authority: string;
	commit: string | null;
	sha256: string;
	audiences: Record<"user" | "run", { tools: Array<{ name: string; inputSchema: unknown; annotations?: unknown }> }>;
	outputs: Record<string, unknown>;
}

/** The same value with every object's keys in order, as the authority hashes it (creator-mcp-contract.ts). */
const canonical = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(canonical);
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.keys(value)
			.sort()
			.map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
	);
};

/** What a contract's tools and outputs hash to: its sha256 when nothing in it was changed by hand. */
export const contractSha256 = (contract: Pick<McpContract, "audiences" | "outputs">) =>
	createHash("sha256")
		.update(JSON.stringify(canonical({ audiences: contract.audiences, outputs: contract.outputs })))
		.digest("hex");

export const pinnedContract = (): McpContract => JSON.parse(readFileSync(fixture, "utf8"));
export const pinnedSource = (): { url: string; commit: string; sha256: string } =>
	JSON.parse(readFileSync(source, "utf8"));

/** Why the pin is not whole, or undefined. */
export function pinProblem(contract = pinnedContract(), pin = pinnedSource()): string | undefined {
	if (contract.schemaVersion !== 1) return `Unknown contract version ${contract.schemaVersion}.`;
	if (!/^[a-f0-9]{40}$/.test(pin.commit) || contract.commit !== pin.commit)
		return `The pin names commit ${pin.commit}, the contract ${contract.commit}: pin it again (--pin).`;
	const sha = contractSha256(contract);
	if (sha !== contract.sha256 || sha !== pin.sha256)
		return `The pinned contract hashes to ${sha}, not ${pin.sha256}: it was changed by hand. Pin it again (--pin).`;
	return undefined;
}

export async function served(site: string): Promise<McpContract> {
	const url = CONTRACT_URLS[site];
	if (!url) throw new Error(`No contract for ${site}: one of ${Object.keys(CONTRACT_URLS).join(", ")}.`);
	const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { Accept: "application/json" } });
	if (!response.ok)
		throw new Error(`${url} answered ${response.status}: the deployment does not publish its contract yet.`);
	const contract = (await response.json()) as McpContract;
	if (contractSha256(contract) !== contract.sha256)
		throw new Error(`${url} served a contract whose hash is not its own.`);
	return contract;
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname) {
	const [flag, site = "next-gen"] = process.argv.slice(2);
	if (flag === "--pin") {
		const contract = await served(site);
		if (!contract.commit) throw new Error(`${CONTRACT_URLS[site]} names no commit: pin a deployed build.`);
		writeFileSync(fixture, `${JSON.stringify(contract, null, "\t")}\n`);
		writeFileSync(
			source,
			`${JSON.stringify({ url: CONTRACT_URLS[site], commit: contract.commit, sha256: contract.sha256 }, null, "\t")}\n`,
		);
		console.log(`Pinned the MCP contract of ${site} at ${contract.commit} (${contract.sha256}).`);
	} else {
		const problem = pinProblem();
		if (problem) throw new Error(problem);
		const pin = pinnedSource();
		if (flag === "--live") {
			const now = await served(site);
			if (now.sha256 !== pin.sha256)
				throw new Error(
					`${site} serves another contract (${now.commit}, ${now.sha256}) than the pin (${pin.commit}, ${pin.sha256}). Run node scripts/mcp-contract.ts --pin ${site}, then bun run test: a command whose calls no longer pass fails there.`,
				);
			console.log(`The pin is what ${site} serves (${now.commit}).`);
		} else console.log(`The pinned MCP contract is whole: ${pin.commit} (${pin.sha256}).`);
	}
}
