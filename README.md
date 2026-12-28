<p align="center">
  <img src="icon.png" alt="Muse VS Code logo" width="128" />
</p>

# Muse VS Code

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license" /></a>
  <a href="https://github.com/kaiumallimon/muse-vscode/actions/workflows/ci-cd.yml"><img src="https://github.com/kaiumallimon/muse-vscode/actions/workflows/ci-cd.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/VS%20Code-1.90%2B-007ACC.svg" alt="VS Code 1.90+" />
</p>

**Your Muse, inside VS Code.**

Muse VS Code connects your personal [Muse](https://muse.ai) agent to your live editor: open files, unsaved buffers, diagnostics, git state, approval-gated terminal commands, and diff-approved file writes — all over a private [Tailscale](https://tailscale.com) network.

No public ports. No code leaves your machine except to your own Muse. Every action that changes anything asks your permission first — unless you explicitly turn on Autopilot (below).

> **Local-only project.** This extension is not published to the VS Code Marketplace. Every push to `main` automatically builds a `.vsix` and publishes it to [GitHub Releases](https://github.com/kaiumallimon/muse-vscode/releases) — just download and install. No building needed.

## Table of contents

- [Why](#why)
- [Features](#features)
- [How it works](#how-it-works)
- [Installation](#installation)
  - [1. Download the VSIX](#1-download-the-vsix)
  - [2. Install the extension](#2-install-the-extension)
  - [3. Install Tailscale](#3-install-tailscale)
  - [4. Expose the extension inside your tailnet](#4-expose-the-extension-inside-your-tailnet)
  - [5. Connect your Muse](#5-connect-your-muse)
  - [6. Use it](#6-use-it)
- [Updating](#updating)
- [Uninstalling](#uninstalling)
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

You talk to your Muse in its own chat; this extension gives it eyes and hands in your editor — with you in control of every action.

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


### Editor intelligence and visible work

- **Navigation** — go to definition, find references, rename a symbol across files (with approval), and list/apply VS Code quick fixes at a position
- **Workspace symbols** — find function/class definitions by name through the language server
- **Selection context** — active file, cursor, selected text, and surrounding lines
- **Format document** — run the file's language formatter and save
- **Search and replace** — preview exact-text matches across the workspace (files, counts, lines), then apply only after panel approval
- **Test runner** — auto-detects npm, Flutter, pytest, or Cargo tests and returns exit code, pass/fail counts, and output
- **Visible terminal jobs** — long-running commands stream live in a "Muse job-N" terminal you can watch and stop
- **File watching** — created/changed/deleted/saved events are recorded so Muse can check what you changed before editing
- **Visual write** — every write opens the file, jumps to the changed line, shows removed lines in red and added lines in green, saves, then closes the tab

### Muse window (activity bar)

Click the Muse icon in the activity bar for three collapsible sections, like Source Control:

- **Approvals** - every approval request appears here as a card instead of a modal dialog, with the colorful Muse logo header, Idle/waiting status, a chime when a request arrives (Sound on/off toggle in the header), and Deny separated from the primary action. File changes open their diff in the editor while the approval waits here; Apply or Deny closes the diff automatically. Multiple approvals stack.
- **Recent Decisions** - native tree of approved/denied requests, persisted per workspace. Hover a decision for the native hover card over the editor, like hovering a Git commit.
- **Log** - this project's activity from `.muse-vscode/autopilot-audit.log`, newest first, with tool names, timestamps, hover details, and live refresh. Reads are logged too, not only writes.

### Autopilot (opt-in, off by default)

For long build sessions, Autopilot lets you pre-approve categories of actions:

- **Master switch + per-category toggles** — writes and terminal each have their own switch; nothing is autopiloted unless the master *and* the category are on
- **Terminal scope** — `safe-only` (default) autopilots only allowlisted build/test/read commands (`npm test`, `flutter analyze`, `git status`, …); `all` autopilots any non-destructive command
- **Status-bar indicator** — bottom bar always shows whether Autopilot is on and which categories; click to toggle (turning on asks for confirmation)
- **Audit log** — every tool call is appended, redacted, to `.muse-vscode/autopilot-audit.log` for later review; the viewer formats entries into readable lines
- **Undo snapshots** — before every autopiloted write, the previous content is snapshotted to `.muse-vscode/snapshots/` (last 50 kept). **Undo Last Autopilot Write** rolls it back, even if the file was never committed

**Never autopiloted, no exceptions:** destructive commands (`rm -rf`, `del /s`, force-push, `git reset --hard`, `format`, `shutdown`, …) always ask; `.env` and secret files are never read or written; and **`git add` / `git commit` / `git push` always require permission** — Autopilot is codebase-only, never GitHub.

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
│  local server 127.0.0.1      │ ◄─────────────────────────────── │  answers in chat  │
│  :17321 · bearer-token auth  │     tool calls · approved acts   │  approved actions │
└──────────────────────────────┘                                  └───────────────────┘
```

1. The extension runs a small HTTP server bound to **`127.0.0.1` only** — it is never reachable from your LAN or the internet directly.
2. **Tailscale Serve** exposes that server inside your private tailnet with a real HTTPS certificate.
3. Your Muse joins your tailnet **only after you approve the device**, and authenticates every request with a bearer token stored in VS Code SecretStorage. On Muse's side the token lives in a secure vault — the agent itself never sees the raw value.

## Installation

No Marketplace account, no building. Download the packaged extension from GitHub Releases and install it locally.

### 1. Download the VSIX

Go to the [latest release](https://github.com/kaiumallimon/muse-vscode/releases/latest) and download `muse-vscode-<version>.vsix`. Every push to `main` builds and publishes a fresh release automatically, with notes from the [CHANGELOG](CHANGELOG.md).

<details>
<summary>Prefer to build it yourself?</summary>

You need [Node.js](https://nodejs.org) 18+ and Git.

```bash
git clone https://github.com/kaiumallimon/muse-vscode.git
cd muse-vscode
npm install
npm test
npx @vscode/vsce package --no-dependencies
```

This produces `muse-vscode-<version>.vsix` in the project root. `npm test` compiles the TypeScript and runs the unit tests (secrets blocklist, path guard, binary detection, search, plus Autopilot defaults, destructive/git-write blocking, and the safe-command allowlist) — all 16 should pass before you package.

</details>

### 2. Install the extension

In VS Code:

1. Open the **Extensions** view (`Ctrl+Shift+X`)
2. Click the **`...`** menu at the top of the Extensions panel
3. Choose **Install from VSIX...** and select the `.vsix` file you downloaded

Or from a terminal:

```bash
code --install-extension muse-vscode-0.8.1.vsix
```

Open a project folder. The status bar should show **Muse VS Code :17321**. Verify the local server:

```powershell
curl.exe http://127.0.0.1:17321/health
# {"ok":true,"name":"muse-vscode","version":"0.8.1"}
```

> On PowerShell, use `curl.exe` — plain `curl` is an alias for `Invoke-WebRequest` with different output.

### 3. Install Tailscale

Install [Tailscale](https://tailscale.com/download) on your PC, sign in, and confirm it shows **Connected**. This creates your private network. Remember which account you used — you'll approve devices with it.

### 4. Expose the extension inside your tailnet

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

### 5. Connect your Muse

Tell your Muse you want to connect muse-vscode and give it the `.ts.net` address. It will:

1. **Ask to join your tailnet.** You approve the device from the link it gives you, signed in with the same account from step 3. Nothing joins without your click, and you can remove the device anytime in the [Tailscale admin console](https://login.tailscale.com/admin/machines).
2. **Ask for the auth token** through a secure entry card. Get the token in VS Code via the Command Palette (`Ctrl+Shift+P`): **Muse VS Code: Show Auth Token**. Paste it only into the secure card — never into chat.
3. **Verify the connection** with a first harmless read, usually `workspace_info` on whatever project you have open.

### 6. Use it

Talk to your Muse in its chat as usual — now it can see and act on your live workspace. "What file do I have open?", "Run the tests", "Fix that error" all work, with approval cards in the Muse window for anything that changes files or runs commands.

Select code before asking to give Muse exact context — it can read your active file, cursor, and selection through `active_editor`.

## Updating

Download the newest `.vsix` from [GitHub Releases](https://github.com/kaiumallimon/muse-vscode/releases/latest) and install it over the top — settings and your auth token are preserved:

```bash
code --install-extension muse-vscode-<version>.vsix
```

Then reload VS Code (**Developer: Reload Window** from the Command Palette). No need to redo the Tailscale or token steps.

## Uninstalling

1. Extensions view → **Muse VS Code** → gear icon → **Uninstall**
2. Optionally revoke access completely: remove the Muse device in the [Tailscale admin console](https://login.tailscale.com/admin/machines) and stop the proxy with `tailscale serve --https=443 off`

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
| `run_terminal` | **approval** | Run a shell command in the workspace root; panel approval, timeout, exit code + stdout/stderr returned |
| `propose_write` | **approval** | Create/replace a file; diff shown, applied only on **Apply** |
| `edit_file` | **approval** | Patch an existing file with exact find-and-replace edits (each `oldText` must match exactly once); same diff/autopilot flow |
| `propose_batch` | **approval** | Write several files as one unit (content or patch edits per file); validated up front, one modal for the whole batch when Autopilot is off |
| `undo_last_write` | action | Roll back the most recent Autopilot write from its snapshot |
| `rename_file` / `delete_file` | **approval** | Rename/move with import updates; delete goes to trash |
| `open_file` | action | Open a file and jump to a line/column |
| `start_job` / `job_status` / `list_jobs` / `kill_job` | **approval** | Visible long-running terminal jobs with live output |
| `go_definition` / `find_references` | read | Language-server navigation from a position |
| `rename_symbol` | **approval** | Rename a symbol across files after panel approval |
| `list_code_actions` / `apply_code_action` | read / **approval** | List quick fixes at a position; apply one by exact title |
| `get_audit_log` | read | Recent redacted audit-log entries |
| `recent_changes` | read | File created/changed/deleted/saved feed |
| `selection_context` | read | Active file, cursor, selection, surrounding lines |
| `format_document` | action | Format a file with its language formatter and save |
| `workspace_symbols` | read | Find definitions by name across the workspace |
| `search_replace_preview` / `search_replace_apply` | read / **approval** | Preview exact-text replace, then apply after approval |
| `run_tests` | **approval** | Auto-detect and run project tests through the same safety gate as `run_terminal`; pass/fail returned |

## Commands

Open the Command Palette (`Ctrl+Shift+P`) and type `Muse VS Code`:

| Command | What it does |
| --- | --- |
| `Muse VS Code: Start Server` | Start the bridge server |
| `Muse VS Code: Stop Server` | Stop it immediately (kill switch) |
| `Muse VS Code: Show Auth Token` | Display the bearer token |
| `Muse VS Code: Regenerate Auth Token` | Rotate the token — reconnect Muse afterwards |
| `Muse VS Code: Toggle Autopilot` | Turn Autopilot on/off (also the status-bar item) |
| `Muse VS Code: Show Autopilot Audit Log` | Open `.muse-vscode/autopilot-audit.log` |
| `Muse VS Code: Undo Last Autopilot Write` | Restore the snapshot taken before the last Autopilot write |

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `museVscode.port` | `17321` | Local port the server listens on (127.0.0.1 only) |
| `museVscode.autoStart` | `true` | Start the server when VS Code opens |
| `museVscode.maxFileBytes` | `262144` | Maximum bytes returned by `read_file` |
| `museVscode.autopilot.enabled` | `false` | Master switch for Autopilot |
| `museVscode.autopilot.writes` | `false` | Autopilot file writes (no diff modal) |
| `museVscode.autopilot.terminal` | `false` | Autopilot terminal commands |
| `museVscode.autopilot.terminalScope` | `safe-only` | `safe-only` allowlist or `all` non-destructive commands |

## Security model

- **Localhost only.** The server never binds a public interface. Tailscale Serve is the only way in, and only from your tailnet.
- **You approve the device.** Your Muse cannot join your network without your explicit approval, and you can revoke it anytime.
- **Bearer token on every request**, stored in VS Code SecretStorage; rotate it anytime with the regenerate command.
- **Reads are free, writes ask.** Code-reading tools cannot modify anything. `run_terminal` and `propose_write` require your panel approval — writes every single time, with a diff. The only exception is Autopilot, which is off by default, scoped per category, visible in the status bar, and audit-logged; destructive commands, secret files, and `git add`/`commit`/`push` are excluded from it unconditionally.
- **Secrets blocklist.** `.env*` (except example/sample/template), `.npmrc`, `.netrc`, SSH/private keys, Android keystores, `key.properties`, credential files, and `.ssh`/`.aws`/`.gnupg` paths are always refused.
- **Path traversal guard.** Absolute paths and `../` escapes outside the workspace are rejected; binary files are refused.
- **Kill switch.** Status-bar click stops the server instantly. Removing the device in Tailscale or regenerating the token revokes access completely.

## Troubleshooting

**Status bar doesn't show Muse VS Code**
Open a folder (not just a file), then run **Muse VS Code: Start Server** from the Command Palette. Check the port isn't taken by another app; change `museVscode.port` if needed and re-run the `tailscale serve` command with the new port.

**Health check fails**
Make sure VS Code is open with a workspace and the status bar shows the server running. On PowerShell use `curl.exe`, not `curl`.

**`vsce package` fails or the VSIX contains stale files**
Delete the build output and recompile before packaging: remove the `out/` folder, run `npm run compile`, then package again. The `.vscodeignore` file already excludes sources, tests, and CI files from the package.

**`npm ci` / install errors about TypeScript versions**
`package.json` and `package-lock.json` must agree. Run `npm install` once to sync them, then commit both files.

**Muse says it can't reach the extension**
Check, in order: PC awake, VS Code open, Tailscale **Connected**, `tailscale serve status` still shows the proxy, and the Muse device still approved in your tailnet. If you regenerated the token, reconnect Muse with the new one.

**TypeScript errors about `moduleResolution` / `rootDir` when building**
Use TypeScript 6 with `"moduleResolution": "node10"`, `"ignoreDeprecations": "6.0"`, `"rootDir": "src"`, and `"types": ["node", "vscode"]` in `tsconfig.json`, matching VS Code's bundled language server.

## FAQ

**Why isn't this on the Marketplace?**
It's a local-only project by design: releases are built automatically on GitHub and installed from a `.vsix` file. No publisher account, no third-party distribution — and the source is right here to read.

**Is my code sent to a server?**
Only to your own Muse, over your private Tailscale network, when it reads files to answer you. There is no third-party relay and no public endpoint.

**Can Muse change my code without asking?**
Only if you turn on Autopilot, and only for the categories you enable. By default: no — file writes show a diff and need your **Apply** click every time, terminal commands need panel approval, and reads never modify anything. Even with Autopilot on, destructive commands, `.env`/secret files, and `git add`/`commit`/`push` always ask.

**What if my PC is asleep or VS Code is closed?**
The bridge is simply unreachable until you wake the PC and open VS Code. Nothing breaks.

**Can I use this with multiple projects?**
Yes — the bridge serves whichever workspace is open. Open a different folder and Muse sees that project instead.

**How do I revoke access?**
Any one of: click the status-bar kill switch, regenerate the auth token, remove the Muse device in the Tailscale admin console, or uninstall the extension.

## Requirements

- VS Code 1.90+
- Node.js 18+ and Git (only if building from source)
- [Tailscale](https://tailscale.com/download) on your PC
- A Muse agent (Meta) to connect from the other side

## License

[MIT](LICENSE)
