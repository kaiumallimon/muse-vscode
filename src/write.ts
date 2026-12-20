import * as vscode from 'vscode';
import * as fs from 'fs';
import { applyPatchEdits, isBlockedPath, PatchEdit, resolveInsideWorkspace } from './core';
import { autopilotWritesOn, auditLog } from './autopilot';

export interface WriteResult {
  path: string;
  applied: boolean;
  created: boolean;
  bytes: number;
}

// Proposed content is served as a virtual read-only document, never an
// untitled file — so closing the diff never prompts to save/discard.
const proposedContents = new Map<string, string>();
let providerRegistered = false;
let counter = 0;

function ensureProvider(): void {
  if (providerRegistered) return;
  providerRegistered = true;
  vscode.workspace.registerTextDocumentContentProvider('muse-proposed', {
    provideTextDocumentContent(uri: vscode.Uri): string {
      return proposedContents.get(uri.query) ?? '';
    },
  });
}

/**
 * Propose a full-file write. Shows a diff in VS Code and applies only
 * after the user approves in a modal. Secrets blocklist and workspace
 * path guard apply exactly as for reads.
 */
export async function proposeWrite(
  root: string,
  relPath: string,
  content: string,
): Promise<WriteResult> {
  if (isBlockedPath(relPath)) {
    throw new Error(`Path is blocked by the secrets policy: ${relPath}`);
  }
  const abs = resolveInsideWorkspace(root, relPath);
  if (!abs) {
    throw new Error(`Path escapes the workspace: ${relPath}`);
  }
  const exists = fs.existsSync(abs);
  const uri = vscode.Uri.file(abs);

  // Autopilot writes: apply directly, no diff modal. Secrets stay blocked above.
  if (autopilotWritesOn()) {
    const current = exists ? await vscode.workspace.openTextDocument(uri) : null;
    const edit = new vscode.WorkspaceEdit();
    if (current) {
      const full = new vscode.Range(
        current.positionAt(0),
        current.positionAt(current.getText().length),
      );
      edit.replace(uri, full, content);
    } else {
      edit.createFile(uri, { ignoreIfExists: false });
      edit.insert(uri, new vscode.Position(0, 0), content);
    }
    const ok = await vscode.workspace.applyEdit(edit);
    if (!ok) throw new Error('VS Code refused the edit.');
    const doc = await vscode.workspace.openTextDocument(uri);
    await doc.save();
    await auditLog(root, {
      action: 'write',
      path: relPath,
      created: !exists,
      bytes: Buffer.byteLength(content, 'utf8'),
      autopilot: true,
    });
    return {
      path: relPath,
      applied: true,
      created: !exists,
      bytes: Buffer.byteLength(content, 'utf8'),
    };
  }

  ensureProvider();
  const id = `${Date.now()}-${counter++}`;
  proposedContents.set(id, content);
  const proposedUri = vscode.Uri.parse(
    `muse-proposed:${relPath.replace(/\\/g, '/')}?${id}`,
  );

  const current = exists ? await vscode.workspace.openTextDocument(uri) : null;
  await vscode.commands.executeCommand(
    'vscode.diff',
    current?.uri ?? vscode.Uri.parse('muse-proposed:empty?empty'),
    proposedUri,
    `Muse proposes: ${relPath}${exists ? '' : ' (new file)'}`,
  );

  const choice = await vscode.window.showWarningMessage(
    `Muse proposes changes to ${relPath}. Review the diff first.`,
    { modal: true },
    'Apply',
  );

  const closeDiff = async () => {
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of [...group.tabs]) {
        const input = tab.input as
          | { modified?: vscode.Uri; uri?: vscode.Uri }
          | undefined;
        if (
          input?.modified?.toString() === proposedUri.toString() ||
          input?.uri?.toString() === proposedUri.toString()
        ) {
          await vscode.window.tabGroups.close(tab);
        }
      }
    }
    proposedContents.delete(id);
  };

  if (choice !== 'Apply') {
    await closeDiff();
    return { path: relPath, applied: false, created: false, bytes: 0 };
  }

  const edit = new vscode.WorkspaceEdit();
  if (current) {
    const full = new vscode.Range(
      current.positionAt(0),
      current.positionAt(current.getText().length),
    );
    edit.replace(uri, full, content);
  } else {
    edit.createFile(uri, { ignoreIfExists: false });
    edit.insert(uri, new vscode.Position(0, 0), content);
  }
  const ok = await vscode.workspace.applyEdit(edit);
  if (!ok) throw new Error('VS Code refused the edit.');
  const doc = await vscode.workspace.openTextDocument(uri);
  await doc.save();
  await closeDiff();
  return {
    path: relPath,
    applied: true,
    created: !exists,
    bytes: Buffer.byteLength(content, 'utf8'),
  };
}

/**
 * Patch edit: apply exact find-and-replace edits to an existing file.
 * Each oldText must match exactly once. The result goes through the
 * same diff-approval / autopilot flow as proposeWrite.
 */
export async function editFile(
  root: string,
  relPath: string,
  edits: PatchEdit[],
): Promise<WriteResult & { edits: number }> {
  if (isBlockedPath(relPath)) {
    throw new Error(`Path is blocked by the secrets policy: ${relPath}`);
  }
  const abs = resolveInsideWorkspace(root, relPath);
  if (!abs) {
    throw new Error(`Path escapes the workspace: ${relPath}`);
  }
  if (!fs.existsSync(abs)) {
    throw new Error(`File does not exist: ${relPath}. Use propose_write to create it.`);
  }
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
  const updated = applyPatchEdits(doc.getText(), edits);
  const result = await proposeWrite(root, relPath, updated);
  return { ...result, edits: edits.length };
}
