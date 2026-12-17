<p align="center">
  <img src="icon.png" alt="Muse VS Code logo" width="128" />
</p>

# Muse VS Code

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license" /></a>
  <a href="https://github.com/kaiumallimon/muse-vscode/actions/workflows/ci.yml"><img src="https://github.com/kaiumallimon/muse-vscode/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/VS%20Code-1.90%2B-007ACC.svg" alt="VS Code 1.90+" />
</p>


**Your Muse, inside VS Code.**

Muse VS Code connects your personal [Muse](https://muse.ai) agent to your live editor: open files, unsaved buffers, diagnostics, git state, approval-gated terminal commands, and diff-approved file writes — all over a private [Tailscale](https://tailscale.com) network.

No public ports. No code leaves your machine except to your own Muse. Every action that changes anything asks your permission first.

> You talk to your Muse in its own chat; this extension gives it eyes and hands in your editor — with you in control of every action.

## Table of contents

- [Why](#why)
- [Features](#features)
- [How it works](#how-it-works)
- [Setup](#setup)
- [Tools reference](#tools-reference)
- [Commands](#commands)
- [Settings](#settings)
- [Security model](#security-model)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [Requirements](#requirements)
- [License](#license)

## Why

Your Muse already knows you — your projects, preferences, and history. But until now it could only see your code if you pasted it into a chat or pushed it to GitHub.

Muse VS Code closes that gap. Your Muse sees the workspace exactly as you see it, right now: the file you have open, the code you just selected, the error in your Problems panel, the change you haven't committed yet. And when it wants to *do* something — run your tests, fix a file — it asks, shows you exactly what will happen, and waits for your approval.

## Features

### Live workspace access

Your Muse can, in real time:

- List and read workspace files — **including unsaved buffers**, so it sees what you're typing, not just what's on disk
- Search your codebase
- Read your Problems panel diagnostics
- See your cursor, selection, and visible range
- Check git branch, status, and uncommitted diffs

### Approval-gated actions

- **`run_terminal`** — Muse runs commands in your workspace root (tests, builds, git) only after a modal shows you the exact command. *Run once*, *Allow for this session*, or deny. Catastrophic commands (`format`, `del /s`, `shutdown`, `diskpart`, …) are blocked outright.
- **`propose_write`** — Muse proposes a file change, VS Code opens a **side-by-side diff**, and a modal asks permission. Applied only if you click **Apply**. Every write, every time — no session bypass.

### Safety built in

- **Secrets blocklist** — `.env` files (except `.env.example`), SSH keys, Android keystores, credential files, and `.ssh`/`.aws`/`.gnupg` paths are always refused, for reads *and* writes
- **Path guard** — absolute paths and `../` escapes outside the workspace are rejected; binary files are refused
- **Status-bar kill switch** — one click stops the bridge; click again to restart

## How it works

```
┌──────────────────────────────┐      Tailscale (WireGuard)       ┌───────────────────┐
│  Your PC                     │   private · encrypted ·          │  Muse (cloud)     │
│                              │   tailnet-only HTTPS             │                   │
│  VS Code + muse-vscode       │ ───────────────────────────────► │  reads your code  │
│  local server 127.0.0.1      │ ◄─────────────────────────────── │  answers panel    │
│  :17321 · bearer-token auth  │     tool calls · chat replies    │  approved actions │
└──────────────────────────────┘                                  └───────────────────┘
```

1. The extension runs a small HTTP server bound to **`127.0.0.1` only** — it is never reachable from your LAN or the internet directly.
2. **Tailscale Serve** exposes that server inside your private tailnet with a real HTTPS certificate.
3. Your Muse joins your tailnet **only after you approve the device**, and authenticates every request with a bearer token stored in VS Code SecretStorage. On Muse's side the token lives in a secure vault — the agent itself never sees the raw value.

## Setup

Total time: about five minutes.

### 1. Install the extension

Install **Muse VS Code** from the Marketplace, or from a `.vsix` file: Extensions view → `...` → **Install from VSIX...**

Open a project folder. The status bar should show **Muse VS Code :17321**. Verify the local server:

```powershell
curl.exe http://127.0.0.1:17321/health
# {"ok":true,"name":"muse-vscode","version":"0.7.0"}
```

> On PowerShell, use `curl.exe` — plain `curl` is an alias for `Invoke-WebRequest` with different output.

### 2. Install Tailscale

Install [Tailscale](https://tailscale.com/download) on your PC, sign in, and confirm it shows **Connected**. This creates your private network. Remember which account you used — you'll approve devices with it.

### 3. Expose the extension inside your tailnet

```powershell
tailscale serve --bg http://127.0.0.1:17321
tailscale serve status
```

You should see something like:

```
https://your-pc.your-tailnet.ts.net (tailnet only)
|-- / proxy http://127.0.0.1:17321
```

That `.ts.net` address is reachable **only** by devices on your network. It is not a secret, but it is useless to anyone outside your tailnet.

### 4. Connect your Muse

Tell your Muse you want to connect muse-vscode and give it the `.ts.net` address. It will:

1. **Ask to join your tailnet.** You approve the device from the link it gives you, signed in with the same account from step 2. Nothing joins without your click, and you can remove the device anytime in the [Tailscale admin console](https://login.tailscale.com/admin/machines).
2. **Ask for the auth token** through a secure entry card. Get the token in VS Code via the Command Palette (`Ctrl+Shift+P`): **Muse VS Code: Show Auth Token**. Paste it only into the secure card — never into chat.
3. **Verify the connection** with a first harmless read, usually `workspace_info` on whatever project you have open.

### 5. Use it

Talk to your Muse in its chat as usual — now it can see and act on your live workspace. "What file do I have open?", "Run the tests", "Fix that error" all work, with approval popups in VS Code for anything that changes files or runs commands.

## Tools reference

These are the tools your Muse can call. Read tools run freely; action tools always ask you first.

| Tool | Type | What it does |
| --- | --- | --- |
| `workspace_info` | read | Folders, active file, open editors |
| `list_files` | read | Workspace files, respecting ignore rules |
| `read_file` | read | File contents, including unsaved buffers; optional line range |
| `search_code` | read | Case-insensitive code search with file/line hits |
| `get_diagnostics` | read | Problems panel errors and warnings |
| `active_editor` | read | Active file, cursor, selection text, visible range |
| `git_status` | read | Current branch and porcelain status |
| `git_diff` | read | Uncommitted (or staged) diff, optionally per file |
| `run_terminal` | **approval** | Run a shell command in the workspace root; modal approval, timeout, exit code + stdout/stderr returned |
| `propose_write` | **approval** | Create/replace a file; diff shown, applied only on **Apply** |

## Commands

Open the Command Palette (`Ctrl+Shift+P`) and type `Muse VS Code`:

| Command | What it does |
| --- | --- |
| `Muse VS Code: Start Server` | Start the bridge server |
| `Muse VS Code: Stop Server` | Stop it immediately (kill switch) |
| `Muse VS Code: Show Auth Token` | Display the bearer token |
| `Muse VS Code: Regenerate Auth Token` | Rotate the token — reconnect Muse afterwards |

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `museVscode.port` | `17321` | Local port the server listens on (127.0.0.1 only) |
| `museVscode.autoStart` | `true` | Start the server when VS Code opens |
| `museVscode.maxFileBytes` | `262144` | Maximum bytes returned by `read_file` |

## Security model

- **Localhost only.** The server never binds a public interface. Tailscale Serve is the only way in, and only from your tailnet.
- **You approve the device.** Your Muse cannot join your network without your explicit approval, and you can revoke it anytime.
- **Bearer token on every request**, stored in VS Code SecretStorage; rotate it anytime with the regenerate command.
- **Reads are free, writes ask.** Code-reading tools cannot modify anything. `run_terminal` and `propose_write` require your modal approval — writes every single time, with a diff.
- **Secrets blocklist.** `.env*` (except example/sample/template), `.npmrc`, `.netrc`, SSH/private keys, Android keystores, `key.properties`, credential files, and `.ssh`/`.aws`/`.gnupg` paths are always refused.
- **Path traversal guard.** Absolute paths and `../` escapes outside the workspace are rejected; binary files are refused.
- **Kill switch.** Status-bar click stops the server instantly. Removing the device in Tailscale or regenerating the token revokes access completely.

## Troubleshooting

**Status bar doesn't show Muse VS Code**
Open a folder (not just a file), then run **Muse VS Code: Start Server** from the Command Palette. Check the port isn't taken by another app; change `museVscode.port` if needed and re-run the `tailscale serve` command with the new port.

**Health check fails**
Make sure VS Code is open with a workspace and the status bar shows the server running. On PowerShell use `curl.exe`, not `curl`.

**Muse says it can't reach the extension**
Check, in order: PC awake, VS Code open, Tailscale **Connected**, `tailscale serve status` still shows the proxy, and the Muse device still approved in your tailnet. If you regenerated the token, reconnect Muse with the new one.

**TypeScript errors about `moduleResolution` / `rootDir` when building from source**
Use TypeScript 6 with `"moduleResolution": "node10"`, `"ignoreDeprecations": "6.0"`, `"rootDir": "src"`, and `"types": ["node", "vscode"]` in `tsconfig.json`, matching VS Code's bundled language server.

## FAQ

**Is my code sent to a server?**
Only to your own Muse, over your private Tailscale network, when it reads files to answer you. There is no third-party relay and no public endpoint.

**Can Muse change my code without asking?**
No. File writes show a diff and need your **Apply** click, every time. Terminal commands need modal approval. Reads never modify anything.

**What if my PC is asleep or VS Code is closed?**
The bridge is simply unreachable until you wake the PC and open VS Code. Nothing breaks; your Muse simply can't see the workspace until it's back.

**Can I use this with multiple projects?**
Yes — the bridge serves whichever workspace is open. Open a different folder and Muse sees that project instead.

**How do I revoke access?**
Any one of: click the status-bar kill switch, regenerate the auth token, remove the Muse device in the Tailscale admin console, or uninstall the extension.

## Requirements

- VS Code 1.90+
- [Tailscale](https://tailscale.com/download) on your PC
- A Muse agent (Meta) to connect from the other side

## License

[MIT](LICENSE)
