<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.webp">
    <img src="./docs/assets/hero-light.webp" width="100%" alt="Give your agent a whole studio. The line that installs Flowith in an agent, the agents it works in (Claude Code, Codex, Cursor, Antigravity, WorkBuddy, DeepSeek Harness), and a Flowith canvas of shots and portraits made on Flowith, with Claude Code placing a picture.">
  </picture>
</p>

<h1 align="center">Flowith in your agent</h1>

<p align="center">
  <a href="https://github.com/flowith-ai/canvas-cowork/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/flowith-ai/canvas-cowork/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/flowith-ai/canvas-cowork/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/flowith-ai/canvas-cowork?label=release&color=111214"></a>
  <a href="./LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-111214"></a>
</p>

<p align="center">
  Claude Code, Codex, Cursor and the rest, working on your <a href="https://flowith.io">Flowith</a> canvas.
  <br>
  <a href="#install">Install</a> · <a href="#what-your-agent-can-do">What it can do</a> · <a href="#how-it-works">How it works</a> · <a href="#privacy-and-security">Privacy and security</a> · <a href="./docs/cli.md">CLI</a> · <a href="./CHANGELOG.md">Changelog</a>
</p>

Your agent gets Flowith's whole studio: pictures, clips, voice and music from every model Flowith offers, the
canvas's own editing tools, and the canvas itself. Every result is a card on your canvas, signed with your agent's
name, priced exactly like the cards you make by hand, and an open canvas shows each one arrive. The agent can open
the canvas beside the chat, look at what came out and fix what misses.

This repository is how every agent gets it: the plugins for Flowith's hosted MCP server, one per host, the
`canvas-cowork` skill, and the CLI the skill falls back to.

## Install

<!-- generated:prompts -->
Paste one line into your agent, with your task at the end:

```text
Install Flowith in this agent by following https://flowith.io/agent, then make three poster designs for an autumn latte.
```

Naming the host works too (`Install Flowith in Codex by following …`). The agent reads [INSTALL.md](./INSTALL.md) and sets itself up for the app you're using, then goes on to your task.
<!-- /generated:prompts -->

Copied from [flowith.io/agent](https://flowith.io/agent), the line connects your account by itself. Otherwise you
click **Allow** once on flowith.io.

### By hand

<!-- generated:install -->
Paste the line and your agent does the rest. It connects through Flowith's CLI in its own shell (`npx -y https://edge.flowith.io/cw/canvas-cowork-2.3.4.tgz`, Node 18+), which opens flowith.io: you click **Allow** once (nothing to click when you copied the line there), and your task is done in the same conversation, with nothing to reload and no new chat. Only an agent on another computer (SSH, no display) shows you a link and a code to type instead.

In the same step it adds Flowith to your app, so the next conversation has its tools. Where the app signs them in on this computer, that sign-in passes by itself for 30 days after you allowed it here:

| Host | Added for next time |
|---|---|
| Claude Code | `claude plugin marketplace add flowith-ai/canvas-cowork`<br>`claude plugin install flowith@flowith` |
| Codex | `codex plugin marketplace add flowith-ai/canvas-cowork`<br>`codex plugin add flowith@flowith`<br>`codex mcp login flowith` |
| Cursor | [Add to Cursor](https://cursor.com/install-mcp?name=flowith&config=eyJ1cmwiOiJodHRwczovL2FnZW50LmZsb3dpdGguaW8vbWNwIiwiaGVhZGVycyI6eyJ4LWZsb3dpdGgtbWNwLWNsaWVudCI6ImN1cnNvciIsIngtZmxvd2l0aC1wbHVnaW4tdmVyc2lvbiI6IjIuMy40IiwieC1mbG93aXRoLWluc3RhbGwtc291cmNlIjoiY3Vyc29yLWRlZXBsaW5rIn19)<br>and the skill, into `~/.cursor/skills/flowith` (INSTALL.md) |
| Antigravity | `agy plugin install https://github.com/flowith-ai/canvas-cowork/tree/main/plugins/antigravity/flowith` |
| WorkBuddy | the `flowith` entry in `~/.workbuddy/mcp.json` (INSTALL.md)<br>and the skill, into `~/.workbuddy/skills/flowith` (INSTALL.md) |
| DeepSeek Harness | `npx -y skills add flowith-ai/canvas-cowork -g -a codex -y` (the skill; it keeps using the CLI) |

The CLI stays signed in, so an app that can't sign in to a remote MCP server itself keeps working through it.
<!-- /generated:install -->

## What your agent can do

- **Make** pictures, clips, text, voice-overs and music, on any model Flowith offers, or on several at once to
  compare.
- **Change** what's there: edit, vary, extend, upscale, cut out, expand, relight, turn the camera, lip-sync, break a
  film down into shots, block a scene on the 3D Director Stage.
- **Organise** the canvas: groups, layout, links between cards, and notes.
- **See** what it made, what's on the canvas and what you selected, and open the canvas beside the chat.
- **Spend like you do.** Every step is priced like the same card made by hand; the agent quotes before it spends, and
  asks first above your limit.

## How it works

There are two ways in, and both reach the same canvas.

- **Hosted MCP**, recommended: the plugin points your agent at `https://agent.flowith.io/mcp`, and you sign in with
  OAuth on flowith.io. Nothing runs on your computer.
- **Skill + CLI**, for hosts that can't add a remote MCP server: the skill drives a zero-dependency CLI on Node 18+ or
  Bun. See [the CLI](./docs/cli.md).

Cards go where Flowith's own agent, Flo, would put them: beside the card they came from, else in free space, and
several results of one request as a group. Models, limits and prices come live from the canvas's catalogue, so they
are always the canvas's own.

## Privacy and security

- **What your agent can do** is what you can do in the app: read and change your canvases and generate with your
  credits. It never sees your password or your payment details.
- **Sign-in.** The hosted MCP signs in with OAuth on flowith.io. The CLI gets a sign-in of its own, not a copy of
  your browser's, kept in `~/.flowith/canvas-session.json` and readable only by you.
- **Ending it.** Disconnect the agent in Flowith (Settings › Connected agents, or the canvas's agent menu), or run
  `logout`. What ends at once and what can't is spelled out in [Signing out](./docs/cli.md#signing-out).
- **What is sent.** Only Flowith's own services are contacted: flowith.io, edge.flowith.io and Flowith's Supabase
  project, for sign-in, data and live updates. Each MCP config names its host and plugin version
  (`x-flowith-mcp-client`, `x-flowith-plugin-version`, `x-flowith-install-source`). There is no telemetry.
- **Found a vulnerability?** Please report it privately, as [SECURITY.md](./SECURITY.md) describes.

## Documentation

| | |
|---|---|
| [INSTALL.md](./INSTALL.md) | How an agent installs Flowith. Written for agents, read word for word. |
| [SKILL.md](./SKILL.md) | The agent's guide to working on a canvas: hosted tools first, the CLI as fallback. |
| [references/](./references) | For agents: [the CLI](./references/cli.md), [models](./references/models.md), [prompting](./references/prompting.md), [workflows](./references/workflows.md), [troubleshooting](./references/troubleshooting.md). |
| [docs/cli.md](./docs/cli.md) | The CLI for people: commands, sign-in, safe retries, signing out, environments, upgrading. |
| [CHANGELOG.md](./CHANGELOG.md) | What changed in each version. |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Building, checking and releasing. |

## License

[MIT](./LICENSE) © Flowith AI
