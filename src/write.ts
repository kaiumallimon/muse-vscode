import * as vscode from 'vscode';
import { requestApproval } from './approvals';
import { dialogList } from './core';
import * as fs from 'fs';
import * as path from 'path';
import { applyPatchEdits, isBlockedPath, PatchEdit, resolveInsideWorkspace } from './core';
import { autopilotWritesOn, auditLog } from './autopilot';

export interface FileDiagnostic {
  severity: 'error' | 'warning' | 'info' | 'hint';
  message: string;
  line: number;
  column: number;
}

export interface WriteResult {
  path: string;
  applied: boolean;
  created: boolean;
  bytes: number;
  diagnostics?: FileDiagnostic[];
}

/** Diagnostics for a file right after a write, so breakage is visible immediately. */
export async function diagnosticsFor(abs: string): Promise<FileDiagnostic[]> {
  await new Promise((resolve) => setTimeout(resolve, 400));
  const names = ['error', 'warning', 'info', 'hint'] as const;
  return vscode.languages.getDiagnostics(vscode.Uri.file(abs)).map((d) => ({
    severity: names[d.severity] ?? 'info',
    message: d.message,
    line: d.range.start.line + 1,
    column: d.range.start.character + 1,
  }));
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

// --- Snapshots / undo -----------------------------------------------------
// Before any autopiloted write, the previous content is snapshotted to
// .muse-vscode/snapshots/ so the last write can be rolled back even if
// the file was never committed. Keeps the most recent 50 snapshots.

const MAX_SNAPSHOTS = 50;

function snapshotDir(root: string): string {
  return path.join(root, '.muse-vscode', 'snapshots');
}

export async function snapshotFile(root: string, relPath: string, abs: string): Promise<void> {
  const dir = snapshotDir(root);
  await fs.promises.mkdir(dir, { recursive: true });
  const existed = fs.existsSync(abs);
  const content = existed
    ? (await vscode.workspace.openTextDocument(vscode.Uri.file(abs))).getText()
    : null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safe = relPath.replace(/[\\/:*?"<>|]/g, '_');
  await fs.promises.writeFile(
    path.join(dir, `${stamp}-${counter++}-${safe}.json`),
    JSON.stringify({ path: relPath, existed, content }),
    'utf8',
  );
  const files = (await fs.promises.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  for (const old of files.slice(0, Math.max(0, files.length - MAX_SNAPSHOTS))) {
    await fs.promises.unlink(path.join(dir, old)).catch(() => undefined);
  }
}

export interface UndoResult {
  undone: boolean;
  path?: string;
  restored?: 'content' | 'deleted';
}

/** Restore the most recent snapshot (undo the last autopiloted write). */
export async function undoLastWrite(root: string): Promise<UndoResult> {
  const dir = snapshotDir(root);
  let files: string[] = [];
  try {
    files = (await fs.promises.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return { undone: false };
  }
  if (files.length === 0) return { undone: false };
  const latest = files[files.length - 1];
  const snap = JSON.parse(await fs.promises.readFile(path.join(dir, latest), 'utf8')) as {
    path: string;
    existed: boolean;
    content: string | null;
  };
  const abs = checkPath(root, snap.path);
  if (!snap.existed) {
    // The write created this file; undo deletes it.
    await vscode.workspace.fs.delete(vscode.Uri.file(abs), { useTrash: true });
    await fs.promises.unlink(path.join(dir, latest));
    await auditLog(root, { action: 'undo', path: snap.path, restored: 'deleted' });
    return { undone: true, path: snap.path, restored: 'deleted' };
  }
  await applyContent(abs, snap.content ?? '');
  await fs.promises.unlink(path.join(dir, latest));
  await auditLog(root, { action: 'undo', path: snap.path, restored: 'content' });
  return { undone: true, path: snap.path, restored: 'content' };
}

// --- Applying content ------------------------------------------------------



const addedDeco=vscode.window.createTextEditorDecorationType({backgroundColor:'rgba(46,160,67,0.30)',isWholeLine:true,overviewRulerColor:'#2ea043'});
const removedDeco=vscode.window.createTextEditorDecorationType({backgroundColor:'rgba(248,81,73,0.30)',isWholeLine:true,overviewRulerColor:'#f85149',after:{contentText:'  Muse is writing',color:'#f97316'}});
function diffLines(a:string[],b:string[]){
  const n=a.length,m=b.length;
  const dp:number[][]=Array.from({length:n+1},()=>new Array(m+1).fill(0));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i][j]=a[i]===b[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  const removed:number[]=[],added:number[]=[];let i=0,j=0;
  while(i<n&&j<m){if(a[i]===b[j]){i++;j++;}else if(dp[i+1][j]>=dp[i][j+1]){removed.push(i);i++;}else{added.push(j);j++;}}
  while(i<n)removed.push(i++);while(j<m)added.push(j++);
  return {removed,added};
}
async function visualBefore(abs:string,content:string){
  try{
    const exists=fs.existsSync(abs);
    const oldText=exists?(await vscode.workspace.openTextDocument(vscode.Uri.file(abs))).getText():'';
    if(!exists){await fs.promises.mkdir(path.dirname(abs),{recursive:true});await fs.promises.writeFile(abs,'','utf8');}
    const doc=await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
    const ed=await vscode.window.showTextDocument(doc,{preview:false,preserveFocus:false});
    const {removed}=diffLines(oldText.split('\n'),content.split('\n'));
    const first=removed.length?removed[0]:0;
    const ln=Math.max(0,Math.min(first,doc.lineCount-1));
    ed.selection=new vscode.Selection(ln,0,ln,0);
    ed.revealRange(new vscode.Range(ln,0,ln,0),vscode.TextEditorRevealType.InCenter);
    ed.setDecorations(removedDeco,removed.filter(l=>l<doc.lineCount).map(l=>new vscode.Range(l,0,l,doc.lineAt(l).text.length)));
    await new Promise(r=>setTimeout(r,1100));
    return {ed,oldText,content};
  }catch{return undefined;}
}
async function visualAfter(v:{ed:vscode.TextEditor,oldText:string,content:string}|undefined){
  if(!v)return;
  try{
    const doc=v.ed.document;
    const {added}=diffLines(v.oldText.split('\n'),v.content.split('\n'));
    v.ed.setDecorations(removedDeco,[]);
    v.ed.setDecorations(addedDeco,added.filter(l=>l<doc.lineCount).map(l=>new vscode.Range(l,0,l,doc.lineAt(l).text.length)));
    const first=added.length?added[0]:0;
    const ln=Math.max(0,Math.min(first,doc.lineCount-1));
    v.ed.selection=new vscode.Selection(ln,0,ln,0);
    v.ed.revealRange(new vscode.Range(ln,0,ln,0),vscode.TextEditorRevealType.InCenter);
    await new Promise(r=>setTimeout(r,1300));
    v.ed.setDecorations(addedDeco,[]);
    const uri=doc.uri.toString();
    for(const g of vscode.window.tabGroups.all)for(const tab of [...g.tabs]){
      const inp=tab.input as vscode.TabInputText|undefined;
      if(inp&&inp.uri&&inp.uri.toString()===uri)await vscode.window.tabGroups.close(tab);}
  }catch{}
}

async function applyContent(abs: string, content: string): Promise<boolean> {
  const uri = vscode.Uri.file(abs);
  const exists = fs.existsSync(abs);
  const edit = new vscode.WorkspaceEdit();
  if (exists) {
    const current = await vscode.workspace.openTextDocument(uri);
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
  return !exists;
}

async function openDiff(relPath: string, abs: string, content: string): Promise<string> {
  ensureProvider();
  const id = `${Date.now()}-${counter++}`;
  proposedContents.set(id, content);
  const proposedUri = vscode.Uri.parse(`muse-proposed:${relPath.replace(/\\/g, '/')}?${id}`);
  const exists = fs.existsSync(abs);
  const current = exists ? await vscode.workspace.openTextDocument(vscode.Uri.file(abs)) : null;
  await vscode.commands.executeCommand(
    'vscode.diff',
    current?.uri ?? vscode.Uri.parse('muse-proposed:empty?empty'),
    proposedUri,
    `Muse proposes: ${relPath}${exists ? '' : ' (new file)'}`,
  );
  return id;
}

async function closeDiffs(ids: string[]): Promise<void> {
  const uris = new Set<string>();
  for (const id of ids) proposedContents.delete(id);
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of [...group.tabs]) {
      const input = tab.input as { modified?: vscode.Uri; uri?: vscode.Uri } | undefined;
      const modified = input?.modified?.toString() ?? '';
      if (modified.startsWith('muse-proposed:') && ids.some((id) => modified.endsWith('?' + id))) {
        uris.add(modified);
        await vscode.window.tabGroups.close(tab);
      }
    }
  }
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
  const abs = checkPath(root, relPath);

  // Autopilot writes: snapshot, apply directly, no diff modal.
  if (autopilotWritesOn()) {
    await snapshotFile(root, relPath, abs);
    const _ved=await visualBefore(abs,content); const created = await applyContent(abs, content); await visualAfter(_ved);
    await auditLog(root, {
      action: 'write',
      path: relPath,
      created,
      bytes: Buffer.byteLength(content, 'utf8'),
      autopilot: true,
    });
    return {
      path: relPath,
      applied: true,
      created,
      bytes: Buffer.byteLength(content, 'utf8'),
      diagnostics: await diagnosticsFor(abs),
    };
  }

  const id = await openDiff(relPath, abs, content);
  const choice = await requestApproval(
    `Apply changes to ${relPath}?`,
    'Review the diff tab first, then decide here.',
    ['Apply'],
  );
  if (choice !== 'Apply') {
    await closeDiffs([id]);
    return { path: relPath, applied: false, created: false, bytes: 0 };
  }
  const _ved=await visualBefore(abs,content); const created = await applyContent(abs, content); await visualAfter(_ved);
  await closeDiffs([id]);
  return {
      path: relPath,
      applied: true,
      created,
      bytes: Buffer.byteLength(content, 'utf8'),
      diagnostics: await diagnosticsFor(abs),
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
  const abs = checkPath(root, relPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`File does not exist: ${relPath}. Use propose_write to create it.`);
  }
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
  const updated = applyPatchEdits(doc.getText(), edits);
  const result = await proposeWrite(root, relPath, updated);
  return { ...result, edits: edits.length };
}

// --- Batch writes ----------------------------------------------------------

export interface BatchItem {
  path: string;
  content?: string;
  edits?: PatchEdit[];
}

/**
 * Write several files as one unit. Everything is validated first
 * (secrets, paths, patch matches) so a bad item rejects the whole
 * batch before anything changes. With autopilot writes on, all files
 * apply directly (each snapshotted for undo). With autopilot off,
 * every diff opens and ONE modal approves or rejects the whole batch.
 */
export async function proposeBatch(
  root: string,
  items: BatchItem[],
): Promise<{ applied: boolean; results: WriteResult[] }> {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('files must be a non-empty array.');
  }
  // Validate and compute final contents before touching anything.
  const prepared: { relPath: string; abs: string; content: string }[] = [];
  for (const item of items) {
    const abs = checkPath(root, item.path);
    let content: string;
    if (typeof item.content === 'string') {
      content = item.content;
    } else if (Array.isArray(item.edits)) {
      if (!fs.existsSync(abs)) {
        throw new Error(`File does not exist: ${item.path}. Use content to create it.`);
      }
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
      content = applyPatchEdits(doc.getText(), item.edits);
    } else {
      throw new Error(`Batch item for ${item.path} needs content or edits.`);
    }
    prepared.push({ relPath: item.path, abs, content });
  }

  if (!autopilotWritesOn()) {
    const ids: string[] = [];
    for (const p of prepared) ids.push(await openDiff(p.relPath, p.abs, p.content));
    const list = dialogList(prepared.map((p) => p.relPath));
    const choice = await requestApproval(
      `Apply changes to ${prepared.length} files?`,
      list + '\n\nReview the diff tabs first, then decide here.',
      ['Apply All'],
    );
    if (choice !== 'Apply All') {
      await closeDiffs(ids);
      return { applied: false, results: [] };
    }
    const results: WriteResult[] = [];
    for (const p of prepared) {
      const _ved=await visualBefore(p.abs,p.content); const created = await applyContent(p.abs, p.content); await visualAfter(_ved);
      results.push({
        path: p.relPath,
        applied: true,
        created,
        bytes: Buffer.byteLength(p.content, 'utf8'),
      });
    }
    await closeDiffs(ids);
    return { applied: true, results };
  }

  const results: WriteResult[] = [];
  for (const p of prepared) {
    await snapshotFile(root, p.relPath, p.abs);
    const _ved=await visualBefore(p.abs,p.content); const created = await applyContent(p.abs, p.content); await visualAfter(_ved);
    results.push({
      path: p.relPath,
      applied: true,
      created,
      bytes: Buffer.byteLength(p.content, 'utf8'),
    });
  }
  await auditLog(root, {
    action: 'batch_write',
    files: prepared.map((p) => p.relPath),
    autopilot: true,
  });
  return { applied: true, results };
}
