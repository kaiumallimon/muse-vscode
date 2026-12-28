import * as vscode from 'vscode';
import { requestApproval } from './approvals';
import * as fs from 'fs';
import { isBlockedPath, resolveInsideWorkspace } from './core';
import { autopilotWritesOn, auditLog } from './autopilot';
import { snapshotFile } from './write';

function checkPath(root: string, relPath: string): string {
  if (isBlockedPath(relPath)) {
    throw new Error(`Path is blocked by the secrets policy: ${relPath}`);
  }
  const abs = resolveInsideWorkspace(root, relPath);
  if (!abs) {
    throw new Error(`Path escapes the workspace: ${relPath}`);
  }
  return abs;
}

async function confirm(message: string, action: string): Promise<boolean> {
  if (autopilotWritesOn()) return true;
  const choice = await requestApproval(message, '', [action]);
  return choice === action;
}

/**
 * Rename or move a file inside the workspace. Uses a WorkspaceEdit so
 * VS Code file-operation participants (e.g. TypeScript import updates)
 * run. Snapshotted first: undo twice fully reverses a rename.
 */
export async function renameFile(
  root: string,
  fromRel: string,
  toRel: string,
): Promise<{ renamed: boolean; from: string; to: string }> {
  const fromAbs = checkPath(root, fromRel);
  const toAbs = checkPath(root, toRel);
  if (!fs.existsSync(fromAbs)) throw new Error(`File does not exist: ${fromRel}`);
  if (fs.existsSync(toAbs)) throw new Error(`Destination already exists: ${toRel}`);
  if (!(await confirm(`Muse wants to rename ${fromRel} to ${toRel}.`, 'Rename'))) {
    return { renamed: false, from: fromRel, to: toRel };
  }
  if (autopilotWritesOn()) {
    await snapshotFile(root, fromRel, fromAbs);
    await snapshotFile(root, toRel, toAbs);
  }
  const edit = new vscode.WorkspaceEdit();
  edit.renameFile(vscode.Uri.file(fromAbs), vscode.Uri.file(toAbs), {
    overwrite: false,
  });
  const ok = await vscode.workspace.applyEdit(edit);
  if (!ok) throw new Error('VS Code refused the rename.');
  await auditLog(root, {
    action: 'rename',
    from: fromRel,
    to: toRel,
    autopilot: autopilotWritesOn(),
  });
  return { renamed: true, from: fromRel, to: toRel };
}

/**
 * Delete a file to the OS trash (never permanent). Snapshotted first
 * under autopilot, so undo restores the content.
 */
export async function deleteFile(
  root: string,
  relPath: string,
): Promise<{ deleted: boolean; path: string }> {
  const abs = checkPath(root, relPath);
  if (!fs.existsSync(abs)) throw new Error(`File does not exist: ${relPath}`);
  if (
    !(await confirm(
      `Muse wants to delete ${relPath} (to trash).`,
      'Delete',
    ))
  ) {
    return { deleted: false, path: relPath };
  }
  if (autopilotWritesOn()) {
    await snapshotFile(root, relPath, abs);
  }
  await vscode.workspace.fs.delete(vscode.Uri.file(abs), { useTrash: true });
  await auditLog(root, {
    action: 'delete',
    path: relPath,
    autopilot: autopilotWritesOn(),
  });
  return { deleted: true, path: relPath };
}
