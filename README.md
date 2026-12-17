# Muse VS Code

**Your Muse, inside VS Code.** Muse VS Code connects your personal Muse agent to your live editor — your open files, unsaved buffers, diagnostics, git state, a chat panel in the Activity Bar, and approval-gated terminal commands — over a private [Tailscale](https://tailscale.com) network. No public ports, no code leaves your machine except to your own Muse.

> Think of it as the Muse Chrome extension, adapted for code: a side panel one click away, context from what you're looking at, and every action approved by you first.

## Features

- **Chat panel** — Muse icon in the Activity Bar. Ask about your code without leaving the editor; your active file and selected code are attached as context automatically.
- **Live workspace tools** for your Muse:
  - `workspace_info` — folders, active file, open editors
  - `list_files` — workspace files, respecting ignore rules
  - `read_file` — file contents, **including unsaved buffers**
  - `search_code` — case-insensitive code search
  - `get_diagnostics` — Problems panel errors and warnings
  - `active_editor` — cursor, selection, visible range
  - `git_status` / `git_diff` — branch, changes, uncommitted diff
- **Approval-gated terminal** — `run_terminal` lets Muse run commands in your workspace root (tests, builds, git), but every command first shows you a modal with the exact command. Choose *Run once*, *Allow for this session*, or deny. Catastrophic commands (`format`, `del /s`, `shutdown`, `diskpart`, …) are blocked outright.
- **Status-bar kill switch** — one click stops the bridge server; click again to restart.
- **Secrets stay secret** — `.env` files (except `.env.example`), SSH keys, keystores, credential files, and anything under `.ssh`/`.aws`/`.gnupg` are refused by a hard blocklist, even if asked.

## How it works

The extension runs a small HTTP server bound to `127.0.0.1` only. Tailscale Serve exposes it inside your private tailnet with a real HTTPS certificate. Your Muse joins your tailnet only after you approve the device, and authenticates every request with a bearer token stored in VS Code SecretStorage (and in Muse's secure vault on the other side — the agent never sees the raw value).

## Setup

### 1. Install the extension

Install **Muse VS Code** from the Marketplace, or from a `.vsix` file: Extensions view → `...` → **Install from VSIX...**

Open a project folder. The status bar should show **Muse VS Code :17321**.

Verify locally:

```powershell
curl.exe http://127.0.0.1:17321/health
# {"ok":true,"name":"muse-vscode","version":"0.5.0"}
```

### 2. Install Tailscale

Install [Tailscale](https://tailscale.com/download) on your PC, sign in, and confirm it shows **Connected**. This creates your private network.

### 3. Expose the extension inside your tailnet

```powershell
tailscale serve --bg http://127.0.0.1:17321
tailscale serve status
```

You'll get a private address like `https://your-pc.your-tailnet.ts.net` — reachable only by devices on your network.

### 4. Connect your Muse

Tell your Muse you want to connect muse-vscode and give it that `.ts.net` address. It will:

1. Ask to join your tailnet — **you approve the device** from the link it gives you. Nothing joins without your click, and you can remove it anytime in the [Tailscale admin console](https://login.tailscale.com/admin/machines).
2. Ask for the auth token through a secure entry card. Get it in VS Code via the Command Palette: **Muse VS Code: Show Auth Token**. Paste it only into the secure card, never into chat.
3. Verify the connection with a first harmless read (`workspace_info`).

### 5. Chat

Click the Muse icon in the Activity Bar and ask away. Replies land in the panel. Your Muse checks the panel queue on a short interval, so expect a reply within about a minute rather than instant streaming — you're talking to your full Muse agent (memory, tools, judgment), not a raw model API.

## Commands

| Command | What it does |
| --- | --- |
| `Muse VS Code: Start Server` | Start the bridge server |
| `Muse VS Code: Stop Server` | Stop it (kill switch) |
| `Muse VS Code: Show Auth Token` | Display the bearer token |
| `Muse VS Code: Regenerate Auth Token` | Rotate the token (reconnect Muse afterwards) |

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `museVscode.port` | `17321` | Local port (127.0.0.1 only) |
| `museVscode.autoStart` | `true` | Start the server when VS Code opens |
| `museVscode.maxFileBytes` | `262144` | Max bytes returned by `read_file` |

## Security model

- **Localhost only.** The server never binds a public interface; Tailscale Serve is the only way in, and only from your tailnet.
- **You approve the device.** Your Muse cannot join your network without your explicit approval.
- **Bearer token on every request**, stored in VS Code SecretStorage; rotate it anytime with the regenerate command.
- **Read-only by default.** Code tools cannot write. The only write-capable path is `run_terminal`, and it requires your modal approval per command (or per session, if you choose).
- **Secrets blocklist.** `.env*` (except example/sample/template), `.npmrc`, `.netrc`, SSH/private keys, Android keystores, `key.properties`, credential files, and `.ssh`/`.aws`/`.gnupg` paths are always refused.
- **Path traversal guard.** Absolute paths and `../` escapes outside the workspace are rejected; binary files are refused.
- **Kill switch.** Status-bar click stops the server instantly. Removing the device in Tailscale or regenerating the token revokes access completely.

## Requirements

- VS Code 1.90+
- [Tailscale](https://tailscale.com/download) on your PC
- A Muse agent (Meta) to connect from the other side

## Development

```powershell
npm install
npm test          # compile + unit tests
npm run package   # build a .vsix with vsce
```

Project structure:

```
muse-vscode/
├─ package.json
├─ tsconfig.json
├─ icon.png
├─ media/icon.svg        Activity Bar icon
├─ src/
│  ├─ core.ts            secrets blocklist, path safety, search
│  ├─ chat.ts            chat panel + message queue
│  ├─ terminal.ts        approval-gated command runner
│  └─ extension.ts       server, tools, commands
└─ test/core.test.js
```

## Publishing

```powershell
npx @vscode/vsce package --no-dependencies   # local .vsix
npx @vscode/vsce publish                     # Marketplace (needs a publisher + PAT)
```

Before publishing, set your real `publisher`, `repository`, `homepage`, and `bugs` URLs in `package.json`, and keep the version bumped.

## License

MIT
