import * as vscode from 'vscode';
import { exec } from 'child_process';
import {
  autopilotConfig,
  autopilotTerminalOn,
  isDestructiveCommand,
  isSafeCommand,
  auditLog,
} from './autopilot';

let sessionAllowed = false;

const BLOCKED: RegExp[] = [
  /\bformat\s+[a-z]:/i,
  /\bdel\s+\/[sq]/i,
  /\brm\s+-rf\s+[/~]/i,
  /\bshutdown\b/i,
  /\brestart-computer\b/i,
  /\breg\s+delete\b/i,
  /\bcipher\s+\/w/i,
  /\bdiskpart\b/i,
  /\bmkfs\b/i,
  /:\(\)\s*\{/,
];

export interface TerminalResult {
  command: string;
  cwd: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export async function runTerminalCommand(
  root: string,
  command: string,
  timeoutSeconds = 60,
): Promise<TerminalResult> {
  const cmd = command.trim();
  if (!cmd) throw new Error('Empty command.');
  if (BLOCKED.some((re) => re.test(cmd))) {
    throw new Error('Command blocked by muse-vscode safety list.');
  }

  // Autopilot: skip approval only within scope. Destructive commands and
  // anything touching .env always ask, no exceptions.
  const destructive = isDestructiveCommand(cmd);
  let autopiloted = false;
  if (!destructive && autopilotTerminalOn()) {
    const scope = autopilotConfig().terminalScope;
    if (scope === 'all' || isSafeCommand(cmd)) {
      autopiloted = true;
    }
  }
  if (autopiloted) {
    await auditLog(root, { action: 'terminal', command: cmd, autopilot: true });
  }

  if (!autopiloted && (destructive || !sessionAllowed)) {
    const choice = await vscode.window.showWarningMessage(
      `Kylian wants to run a terminal command${destructive ? ' (DESTRUCTIVE - always asks)' : ''}:\n\n${cmd}\n\nin ${root}`,
      { modal: true },
      'Run once',
      'Allow for this session',
    );
    if (choice === 'Allow for this session') {
      sessionAllowed = true;
    } else if (choice !== 'Run once') {
      throw new Error('Command denied by user.');
    }
  }

  const timeoutMs = Math.min(Math.max(timeoutSeconds, 1), 300) * 1000;
  return new Promise((resolve) => {
    exec(
      cmd,
      { cwd: root, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        const e = err as (Error & { code?: number; killed?: boolean }) | null;
        resolve({
          command: cmd,
          cwd: root,
          exitCode: e ? (typeof e.code === 'number' ? e.code : null) : 0,
          stdout: stdout.toString().slice(-100_000),
          stderr: stderr.toString().slice(-20_000),
          timedOut: Boolean(e?.killed),
        });
      },
    );
  });
}