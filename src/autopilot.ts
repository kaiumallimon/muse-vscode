import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export interface AutopilotConfig {
  master: boolean;
  writes: boolean;
  terminal: boolean;
  terminalScope: 'safe-only' | 'all';
}

export function autopilotConfig(): AutopilotConfig {
  const cfg = vscode.workspace.getConfiguration('museVscode');
  return {
    master: cfg.get<boolean>('autopilot.enabled') ?? false,
    writes: cfg.get<boolean>('autopilot.writes') ?? false,
    terminal: cfg.get<boolean>('autopilot.terminal') ?? false,
    terminalScope: cfg.get<'safe-only' | 'all'>('autopilot.terminalScope') ?? 'safe-only',
  };
}

export function autopilotWritesOn(): boolean {
  const c = autopilotConfig();
  return c.master && c.writes;
}

export function autopilotTerminalOn(): boolean {
  const c = autopilotConfig();
  return c.master && c.terminal;
}

/** Commands that can never be autopiloted. Always ask, no exceptions.
 * Includes git add/commit/push: autopilot is codebase-only, never GitHub. */
const DESTRUCTIVE: RegExp[] = [
  /\brm\s+(-[a-z]*\s+)*-[a-z]*[rf]/i,
  /\bdel\s+\/[sq]/i,
  /\brmdir\s+\/s/i,
  /\bRemove-Item\b[^|]*-Recurse/i,
  /\bgit\s+(add|commit|push|merge|rebase|cherry-pick|tag)\b/i,
  /\bgit\s+reset\s+--hard/i,
  /\bgit\s+clean\s+-[a-z]*f/i,
  /\bgit\s+branch\s+-D\b/,
  /\bformat\s+[a-z]:/i,
  /\bshutdown\b/i,
  /\brestart-computer\b/i,
  /\breg\s+delete\b/i,
  /\bdiskpart\b/i,
  /\bmkfs\b/i,
  /\bdrop\s+(table|database)\b/i,
  />\s*\.env\b/i,
  /\b(cat|type|Get-Content)\b[^|]*\.env\b/i,
];

export function isDestructiveCommand(command: string): boolean {
  return DESTRUCTIVE.some((re) => re.test(command));
}

export function isGitWriteCommand(command: string): boolean {
  return /\bgit\s+(add|commit|push|merge|rebase|cherry-pick|tag)\b/i.test(command);
}

/** Safe-only allowlist: read/build/test commands with no destructive power. */
const SAFE_PREFIXES: RegExp[] = [
  /^git\s+(status|diff|log|branch|show|rev-parse|stash\s+list)\b/i,
  /^npm\s+(run\s+)?(test|build|lint|compile|start|dev)\b/i,
  /^npx\s+(tsc|eslint|prettier\s+--check)\b/i,
  /^node\s+--test\b/i,
  /^flutter\s+(analyze|test|build|pub\s+get|doctor)\b/i,
  /^dart\s+(analyze|test|format\s+--output=none)\b/i,
  /^(ls|dir|pwd|echo|cat|type|head|tail|grep|rg|findstr)\b/i,
  /^(node|npm|npx|git|flutter|dart|python3?|java)\s+--version\b/i,
];

export function isSafeCommand(command: string): boolean {
  const cmd = command.trim();
  // Chained commands must all be safe.
  const parts = cmd.split(/\s*(?:&&|\|\||;)\s*/);
  return parts.every((p) => SAFE_PREFIXES.some((re) => re.test(p.trim())));
}

export function isGitCommand(command: string): boolean {
  return /^\s*git\s+(add|commit|push|pull|fetch|merge|rebase|checkout|switch|stash)\b/i.test(command);
}

/** Append one line to the workspace audit log. Never logs secrets. */
export async function auditLog(root: string, entry: Record<string, unknown>): Promise<void> {
  try {
    const dir = path.join(root, '.muse-vscode');
    await fs.promises.mkdir(dir, { recursive: true });
    const line = JSON.stringify({ time: new Date().toISOString(), ...entry }) + '\n';
    await fs.promises.appendFile(path.join(dir, 'autopilot-audit.log'), line, 'utf8');
  } catch {
    // Audit failure must never break the action itself.
  }
}
