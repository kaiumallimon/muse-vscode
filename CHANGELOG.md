# Changelog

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
