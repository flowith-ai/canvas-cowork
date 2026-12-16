# Contributing

Thanks for helping. A few things make this repository different from most:

- **`main` is the release.** The Claude Code and Codex marketplaces, `npx skills add` and `npx github:` all install
  straight from it, so every merge reaches users at once. Keep `main` shippable: open a pull request, and merge it once
  `bun run check` passes. A new version in `package.json` reaching main is also released on GitHub
  (`.github/workflows/release.yml`), with the CLI packed as `canvas-cowork.tgz`.
- **Most files are generated.** The plugins (`plugins/`, `.claude-plugin/`, `.agents/`), `hosts/install.json` and the
  marked regions of `README.md` and `INSTALL.md` come from [`hosts/manifest.json`](./hosts/manifest.json), `SKILL.md`,
  `references/` and `hosts/assets/`. Change those, then run `node hosts/generate.ts`. Never edit a generated file:
  the check fails when one differs from what the manifest generates.
- **The CLI has no runtime dependencies,** and should stay that way. Its sources run on Node 22.18+ (type stripping)
  and Bun; what users run is `dist/canvas-cowork.mjs`, the same sources built into one file for Node 18+. After a
  change under `scripts/`, run `node scripts/build.ts`: the check fails when the built file isn't what the sources
  build.

## Setup

```bash
bun install            # dev tools only: TypeScript, Biome, Bun's types, esbuild
bun run check          # types, lint and format, generated files, the built CLI, tests
```

| Script | Does |
|---|---|
| `bun run check` | Everything below, as CI does |
| `bun run typecheck` | `tsc` with `strict` and `noUncheckedIndexedAccess` |
| `bun run lint` / `bun run format` | Biome: check, or fix what it can |
| `bun run test` | Unit tests, the CLI against a stand-in Flowith, the host packages |
| `bun run test:node` | The CLI tests with the CLI running on Node |
| `bun run test:built` | The CLI tests with the built file running on the `node` on your PATH (CI: 18, 20, 22.18) |
| `bun run generate` | Rewrite every generated file from the manifest |
| `bun run build` | Rebuild `dist/canvas-cowork.mjs` from `scripts/` |

## Code

- TypeScript, formatted by Biome (tabs, 120 columns). Imports use `node:` for Node's modules.
- Read what comes over the wire as `unknown` and narrow it (`str`, `obj` in `scripts/lib/desk.ts`); `any` is for
  test fixtures only. With `noUncheckedIndexedAccess`, a `!` says an index you know is there.
- `scripts/index.ts` is the command table; commands live in `scripts/commands/`, what they share in `scripts/cli/`,
  and the rest (Flowith's APIs, the hosted MCP client, the folder) in `scripts/lib/`.
- A command that makes or changes something on a canvas is a call of Flowith's hosted tools
  (`scripts/commands/hosted.ts`), never a second implementation: what the tools lack is added to them
  (creater-agent's MCP server), and the command follows. Only what happens on this computer (sign-in, `sync`,
  `shots`, `save`) is the CLI's own; `models` is `list_models` once signed in, the catalogue's list before.
- The hosted tools' inputs are creater-agent's: it publishes its MCP contract (each tool's input schema, list_models'
  answer, the commit) at `/creator/mcp-contract.json` on every deployment, and
  `scripts/__tests__/fixtures/mcp-contract.json` pins one copy. The stand-in server refuses any call its tool's pinned
  schema doesn't take, as the real one does, so a command whose calls drifted fails its test. When the tools change,
  `node scripts/mcp-contract.ts --pin next-gen` pins what next-gen serves, then `bun run test`; the `contract`
  workflow runs when a deployment pushes an empty commit to `bot/contract-poke`. It checks out `main`, removes that
  temporary branch and compares the pin with next-gen. Never edit the pin by hand: the check fails.
- Comments say why, in full sentences. A comment that only restates the code is better left out.
- A user-facing change gets a test: `scripts/__tests__/cli.test.ts` runs the real CLI against `fake-flowith.ts`.

## Channels

`flowith` is flowith.io. `flowith-next` is Flowith Next (next-gen.flowith.io), Flowith's internal testing
environment, with its hosted MCP at `https://flowith-creator-agent-preview.fly.dev/mcp`. Both are generated from the
manifest; the public README names only `flowith`.

A channel with `"templates": true` gets the work-template flow (`hosts/skill-templates.md`) in its skill: both
channels since 2.0.14, when the templates shipped to flowith.io. The repo's own `SKILL.md` (what the skills CLI
installs, CLI-only agents included) doesn't carry it, since the CLI has no template tools; folding it in, with the
flag dropped, waits until the CLI has them or the section says it needs the MCP tools.

## Pull requests

- One change per pull request, with a title in the [Conventional Commits](https://www.conventionalcommits.org) form
  (`fix(cli): …`, `feat(hosts): …`, `docs: …`).
- Say what changes for users and how you checked it.
- Formatting-only commits go in `.git-blame-ignore-revs`.

## Releases

The version lives in `hosts/manifest.json` and `package.json`, and a test fails if they disagree. To release:

1. Bump both and run `node hosts/generate.ts`.
2. Add the version's section to [CHANGELOG.md](./CHANGELOG.md).
3. After the merge, tag it: `git tag -a v2.0.4 -m "canvas-cowork 2.0.4" && git push origin v2.0.4`, then publish the
   GitHub release with the changelog's section.

Hosts update a plugin when its version changes, so bump it whenever the plugins or the skill change.

## Security

Please report vulnerabilities privately, as [SECURITY.md](./SECURITY.md) describes.
