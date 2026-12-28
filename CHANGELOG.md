# Changelog

## 0.29.2 - 2026-12-29

### Fixed
- Log rows show the actual tool name (`run_terminal`, `read_file`, ...) instead of the generic action.

## 0.29.1 - 2026-12-29

### Fixed
- Every Muse view declares its icon, clearing the missing-property warning in package.json.

## 0.29.0 - 2026-12-29

### Added
- **Log section** in the Muse window: project activity from `.muse-vscode/autopilot-audit.log`, newest first, with icons, timestamps, hover details over the editor, and live refresh.
- Recent Decisions now persists per workspace (last 100), so each project keeps its own decision history across reloads.

## 0.28.0 - 2026-12-29

### Changed
- Recent Decisions is a native VS Code tree, so hovering a decision shows the native hover widget over the editor area, like hovering a Git commit.

## 0.27.0 - 2026-12-29

### Added
- Hover details on Recent Decisions: full title, decision, time, destructive flag, and the original approval detail.
- Diff auto-close is scoped to the approval that owned the diff.

## 0.26.1 - 2026-12-29

### Fixed
- Removed all shadows from the Muse window; panel logo is transparent with no background, scaled down inside its canvas.

## 0.26.0 - 2026-12-29

### Added
- Recent Decisions as its own collapsible section, like Changes/Graph in Source Control; collapse it and it docks to the footer.

## 0.25.3 - 2026-12-29

### Changed
- Brighter three-note rising approval chime, more audible and attention-like.

## 0.25.2 - 2026-12-29

### Fixed
- Approval chime plays through the OS player; webview audio is autoplay-blocked without a user gesture.

## 0.25.1 - 2026-12-29

### Fixed
- Panel logo transparent, no shadow, scaled down inside its canvas.

## 0.24.0 - 2026-12-29

### Added
- Muse panel in the activity bar: approvals now appear as cards in the Muse window instead of modal dialogs. The panel auto-opens when Muse asks, shows a badge count, scrollable capped detail, Deny on every card, destructive requests highlighted, recent decisions history, and a 10-minute timeout that denies unattended requests. Terminal commands, writes, batch writes, rename/delete, symbol rename, quick fix, and search-replace all route through it. New `pending_approvals` / `resolve_approval` tools enable mobile-chat relay of the exact shown action.

## 0.23.2 - 2026-12-29

### Fixed
- Permission dialogs no longer flood the screen: short summary message with capped detail (600 chars / 10 files, truncation note with totals) for terminal commands, batch writes, symbol rename, and search-replace. Full detail stays in the diff/audit log.
- Crash hardening: the extension host no longer dies on tool/server failures. Added uncaughtException/unhandledRejection guards, request body cap (2 MB), max 4 concurrent tool calls, server/request/response error handlers with timeouts, guarded sendJson, spawn error handling for visible jobs (max 4 running, output/emitter cleanup), lower terminal maxBuffer with SIGKILL on timeout, and file watcher now ignores build/.dart_tool/ephemeral/out noise.

## 0.23.1 - 2026-12-27

### Fixed
- Security: `run_tests` now goes through the same safety gate as `run_terminal` (hard blocklist, destructive-command detection, autopilot scope, session approval) for both custom and auto-detected commands. Previously a custom test command was passed straight to the shell with no approval, so destructive commands and git push could run through it even with autopilot off. The gate is now shared by `run_terminal`, `start_job`, and `run_tests`.

## 0.23.0 - 2026-12-27

### Changed
- Visual write now shows removed lines in red before applying and added lines in green after saving, then closes the tab.

## 0.22.0 - 2026-12-27

### Added
- Visual write: every write, patch, and batch opens the file, jumps to the first changed line, highlights it with "Muse is writing", saves, then closes the tab.

## 0.21.1 - 2026-12-27

### Fixed
- Test runner now parses Node test counts (`pass N` / `fail N`).

## 0.21.0 - 2026-12-27

### Added
- `run_tests` tool: auto-detects npm, Flutter, pytest, or Cargo tests (or takes an explicit command) and returns exit code, pass/fail counts, and output tail.

## 0.20.0 - 2026-12-27

### Added
- `search_replace_preview` / `search_replace_apply`: exact-text replace across the workspace with file/count/line preview and modal approval before applying. Secrets and binary/large files are skipped.

## 0.19.0 - 2026-12-27

### Added
- `workspace_symbols` tool: find function/class definitions by name across the workspace via the language server.

## 0.18.1 - 2026-12-27

### Fixed
- `selection_context` dispatch was broken by the format-document wiring.

## 0.18.0 - 2026-12-27

### Added
- `format_document` tool: format a file with its language formatter and save.

## 0.17.0 - 2026-12-27

### Added
- `selection_context` tool: active file, cursor, selected text, and surrounding lines. Blocked files return no text.

## 0.16.1 - 2026-12-27

### Fixed
- File watcher was imported but never started in `activate`.

## 0.16.0 - 2026-12-27

### Added
- File watching: created/changed/deleted/saved events recorded (secrets, node_modules, .git ignored); `recent_changes` tool returns the feed. HTTP transport cannot push instantly, so Muse polls before editing.

## 0.15.0 - 2026-12-27

### Added
- `list_code_actions` / `apply_code_action`: list VS Code quick fixes at a position and apply one by exact title after modal approval.

## 0.14.1 - 2026-12-27

### Fixed
- Audit log viewer now formats entries into readable lines; the file stays JSON lines.

## 0.14.0 - 2026-12-27

### Added
- Every tool call is audit-logged, redacted (tool name and selected fields only, no file content); `get_audit_log` tool returns recent entries.

## 0.13.0 - 2026-12-27

### Added
- `go_definition`, `find_references`, and `rename_symbol` (modal approval, blocked files refused) via the language server.

## 0.12.0 - 2026-12-27

### Added
- Visible terminal jobs: `start_job`, `job_status`, `list_jobs`, `kill_job`. Long-running commands stream live in a visible "Muse job-N" terminal with the same blocked/destructive/autopilot rules as `run_terminal`.

## 0.11.0

- `rename_file` / `delete_file` tools: rename/move with import updates via VS Code file-operation participants; delete goes to trash. Autopilot-aware, snapshotted for undo, modal approval when autopilot is off.
- Diagnostics after write: `propose_write` and `edit_file` results now include the file's current errors/warnings, so breakage is visible immediately.
- `open_file` tool: open a file in the editor and jump to a line/column, centered.


## [0.10.0] - 2026-12-20

### Added
- **Undo last Autopilot write**: before every autopiloted write the previous content is snapshotted to `.muse-vscode/snapshots/` (last 50 kept). New **Undo Last Autopilot Write** command and `undo_last_write` tool restore it — or delete the file if the write created it — even when the file was never committed.
- `propose_batch` tool: write several files as one unit (full content or patch edits per file). All items are validated before anything changes. With Autopilot writes on, files apply directly and each is snapshotted; with Autopilot off, every diff opens and one modal approves or rejects the whole batch.

## [0.9.0] - 2026-12-20

### Added
- `edit_file` tool: patch an existing file with exact find-and-replace edits instead of rewriting the whole file. Each `oldText` must occur exactly once — zero or multiple matches are rejected with an error, so a patch can never silently hit the wrong place. Goes through the same diff-approval / autopilot-writes flow and secrets blocklist as `propose_write`.
- Unit tests for patch edits (unique match, sequential edits, missing/ambiguous match rejection) — 16 tests total.

## [0.8.1] - 2026-12-20

### Fixed
- Autopilot master setting renamed to `museVscode.autopilot.enabled` — a boolean `museVscode.autopilot` cannot coexist with nested `museVscode.autopilot.*` settings, which made VS Code refuse to write it ("not a registered configuration").

## [0.8.0] - 2026-12-20

### Added
- **Autopilot mode** (off by default): master switch plus per-category toggles for file writes and terminal commands, so enabled categories skip permission prompts during long build sessions.
- Terminal scope setting: `safe-only` (default, allowlisted build/test/read commands) or `all` non-destructive commands.
- Status-bar Autopilot indicator showing on/off and enabled categories; click to toggle, with a confirmation modal when turning on.
- Audit log: every autopiloted write/command is appended to `.muse-vscode/autopilot-audit.log`; new **Show Autopilot Audit Log** command.
- Unit tests for Autopilot (defaults off, master-switch gating, destructive-command detection, safe-command allowlist) — 11 tests total.

### Security
- Destructive commands (`rm -rf`, `del /s`, force-push, `git reset --hard`, `format`, `shutdown`, …) always ask for permission and can never be autopiloted.
- `.env` and secret files are never read or written, in any mode.
- `git add` / `git commit` / `git push` always require permission — Autopilot is codebase-only, never GitHub.

## [0.7.2] - 2026-12-17

### Fixed

- Proposed diffs now use a virtual read-only document instead of an untitled file, so closing after Apply/reject never prompts to save or discard.

## [0.7.1] - 2026-12-17

### Fixed

- `propose_write` now closes the diff tab and untitled proposed document after Apply or reject, so no file lingers for manual discard.

All notable changes to muse-vscode are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com); versions follow [Semantic Versioning](https://semver.org).

## [0.7.0] - 2026-12-17

### Removed
- In-editor chat panel — conversation lives in Muse's own chat; the extension is now a pure bridge (eyes and hands in the editor).

## [0.6.0] - 2026-12-17

### Added
- `propose_write` tool: Muse proposes file changes, VS Code shows a diff, applied only after modal approval. Every write asks, no session bypass.
- Publish-ready README, MIT LICENSE, Marketplace metadata.

## [0.5.0] - 2026-12-17

### Added
- `run_terminal` tool with modal approval (run once / allow for session), catastrophic-command blocklist, timeout, captured output.
- Muse logo as extension icon (transparent, smooth edges).

## [0.3.0] - 2026-12-17

### Added
- Chat panel in the Activity Bar with active-file/selection context (removed in 0.7.0).

## [0.2.0] - 2026-12-17

### Added
- Live workspace tools: `workspace_info`, `list_files`, `read_file` (unsaved buffers), `search_code`, `get_diagnostics`, `active_editor`, `git_status`, `git_diff`.
- Localhost-only server, bearer-token auth in SecretStorage, secrets blocklist, path-traversal guard, status-bar kill switch.
- Tailscale Serve exposure inside the user's private tailnet.
