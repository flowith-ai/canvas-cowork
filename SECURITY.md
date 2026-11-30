# Security

canvas-cowork acts on people's Flowith accounts: it signs agents in, holds their sign-in, and makes cards with their
credits. Reports that help keep that safe are very welcome.

## Reporting a vulnerability

Please report it privately through GitHub:
**[Report a vulnerability](https://github.com/flowith-ai/canvas-cowork/security/advisories/new)**.
Don't open a public issue or pull request for it.

Say what you found, how to reproduce it, and what it lets someone do. We'll confirm we have it, keep you posted as we
fix it, and credit you in the advisory if you'd like.

## In scope

- The CLI (`scripts/`, `bin/`): sign-in, the stored session, requests it sends, files it reads and writes.
- The plugins, the skill and the install guide: anything that could lead an agent to act against its user, leak a
  sign-in, or install something other than what it says.
- How agents sign in to Flowith through these plugins (the OAuth flow behind https://agent.flowith.io/mcp).

A problem in Flowith itself (flowith.io, its apps or APIs) can be reported the same way; we'll pass it on.

## Supported versions

Users install from `main`, so fixes land there and reach every new install at once. Hosts that pin a plugin version
take it when they update the plugin.

## How the CLI keeps a sign-in

- The CLI's sign-in is its own, not a copy of the browser's, and it is handed over sealed to a one-time key.
- It is written to `~/.flowith/canvas-session.json` whole or not at all, readable only by its owner (mode 600).
- Disconnecting the agent in Flowith ends it; the limits are in [docs/cli.md](./docs/cli.md#signing-out).
- The CLI starts no process through a shell and sends no telemetry.
