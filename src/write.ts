import * as vscode from 'vscode';
import * as fs from 'fs';
import { isBlockedPath, resolveInsideWorkspace } from './core';

export interface WriteResult {
  path: string;
  applied: boolean;
  created: boolean;
  bytes: number;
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

  // Diff: current content (or empty) vs proposed content.
  const current = exists ? await vscode.workspace.openTextDocument(uri) : null;
  const proposed = await vscode.workspace.openTextDocument({
    content,
    language: current?.languageId,
  });
  await vscode.commands.executeCommand(
    'vscode.diff',
    current?.uri ?? vscode.Uri.parse('untitled:empty'),
    proposed.uri,
    `Muse proposes: ${relPath}${exists ? '' : ' (new file)'}`,
  );

  const choice = await vscode.window.showWarningMessage(
    `Muse proposes changes to ${relPath}. Review the diff first.`,
    { modal: true },
    'Apply',
  );

  // Always clean up the diff tab + untitled proposed document,
  // whether applied or rejected, so nothing lingers for manual discard.
  const closeDiff = async () => {
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of [...group.tabs]) {
        const input = tab.input as
          | { modified?: vscode.Uri; uri?: vscode.Uri }
          | undefined;
        if (
          input?.modified?.toString() === proposed.uri.toString() ||
          input?.uri?.toString() === proposed.uri.toString()
        ) {
          await vscode.window.tabGroups.close(tab);
        }
      }
    }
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