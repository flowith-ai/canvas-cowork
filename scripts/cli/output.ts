/** How the CLI speaks: JSON on stdout for the agent, progress on stderr for the person watching. */

import { type Args, flag } from "./args.ts";

/** This run's flags that change how every command answers, set once by `main()` from the command line. */
export const mode = {
	/** --quiet (and --json): no progress on stderr. */
	quiet: false,
	/** --json: one line of JSON per answer. */
	json: false,
	/** --dry-run: nothing is created, uploaded, sent or charged. */
	dryRun: false,
};

export const log = (m: string) => {
	if (!mode.quiet) process.stderr.write(`${m}\n`);
};
export const out = (data: unknown) => process.stdout.write(`${JSON.stringify(data, null, mode.json ? 0 : 2)}\n`);

/** Which agent writes: shown on the canvas's change feed and on the connect page. */
export function agentName(a: Args): string {
	const named = flag(a, "agent") ?? flag(a, "bot") ?? process.env.FLOWITH_AGENT;
	if (named) return named;
	const e = process.env;
	// DeepSeek Harness (dsh) sets DSH_SHELL=1 on every command its model runs and drops any DSH_* it inherited, so
	// it names the agent running this command even when the user's environment carries another's (CODEX_HOME…).
	if (e.DSH_SHELL) return "dsh";
	if (e.CLAUDECODE || e.CLAUDE_CODE_ENTRYPOINT) return "claude-code";
	if (e.CODEX_HOME || e.CODEX_SANDBOX || e.CODEX_MANAGED_BY_NPM || e.CODEX_CI) return "codex";
	if (e.CURSOR_AGENT || e.CURSOR_TRACE_ID) return "cursor";
	if (e.OPENCODE) return "opencode";
	if (e.OPENCLAW) return "openclaw";
	return "other";
}
