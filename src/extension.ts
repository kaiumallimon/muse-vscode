import * as vscode from 'vscode';
import * as http from 'http';
import * as crypto from 'crypto';
import * as fs from 'fs';
import { execFile } from 'child_process';
import { runTerminalCommand, startJob, jobStatus, listJobs, killJob } from './terminal';
import { editFile, proposeBatch, proposeWrite, undoLastWrite } from './write';
import { deleteFile, renameFile } from './fileops';
import { startWatching, recentChanges } from './watcher';
import { goDefinition, findReferences, renameSymbol, listCodeActions, applyCodeAction, selectionContext, formatDocument, workspaceSymbols, searchReplacePreview, searchReplaceApply, runTests } from './navigation';
import { autopilotConfig, auditLog } from './autopilot';
import { registerMusePanel, listPendingApprovals, decideApproval } from './approvals';
import * as path from 'path';
import {
  EXCLUDE_GLOB,
  isBlockedPath,
  looksBinary,
  resolveInsideWorkspace,
  searchInText,
  toRelative,
  SearchHit,
} from './core';

const TOKEN_KEY = 'museVscode.authToken';

let server: http.Server | undefined;
let statusBar: vscode.StatusBarItem;
let autopilotBar: vscode.StatusBarItem;
let extensionContext: vscode.ExtensionContext;

interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}


// Crash guards: a tool/server failure must never take down the extension host.
let crashGuardsInstalled = false;
function installCrashGuards(): void {
  if (crashGuardsInstalled) return;
  crashGuardsInstalled = true;
  process.on('uncaughtException', (err) => {
    console.error('[muse-vscode] uncaughtException (swallowed):', err);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('[muse-vscode] unhandledRejection (swallowed):', reason);
  });
}
const MAX_BODY_BYTES = 2 * 1024 * 1024;
let activeToolCalls = 0;
const MAX_CONCURRENT_TOOLS = 4;

const TOOLS: ToolDef[] = [
  {
    name: 'workspace_info',
    description: 'Workspace folders, active file, and open editors (including unsaved state).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_files',
    description: 'List files in the workspace (gitignore-heavy folders excluded). Optional glob.',
    inputSchema: {
      type: 'object',
      properties: {
        glob: { type: 'string', description: 'Glob pattern, default **/*' },
        limit: { type: 'number', description: 'Max files, default 500' },
      },
    },
  },
  {
    name: 'read_file',
    description: 'Read a workspace-relative file. Unsaved editor buffer wins over disk. Secrets are blocked.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'search_code',
    description: 'Case-insensitive substring search across workspace text files.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        glob: { type: 'string', description: 'Glob pattern, default **/*' },
        limit: { type: 'number', description: 'Max hits, default 100' },
      },
      required: ['query'],
    },
  },

  {
    name: 'get_diagnostics',
    description: 'Problems-panel diagnostics (errors/warnings) across the workspace.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'active_editor',
    description: 'Active file, cursor position, selection text, and visible range.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'git_status',
    description: 'Git branch and porcelain status of the workspace.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'run_terminal',
    description:
      'Run a shell command in the workspace root. Requires user approval in VS Code (once or per session). Returns exit code, stdout, stderr.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        timeoutSeconds: { type: 'number' },
      },
      required: ['command'],
    },
  },
  { name: 'start_job', description: 'Start a long-running command in a VISIBLE VS Code terminal. User watches live, can Ctrl+C. Returns job id. Poll with job_status.', inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } },
  { name: 'job_status', description: 'Status and captured output of a visible terminal job.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'list_jobs', description: 'List visible terminal jobs.', inputSchema: { type: 'object', properties: {} } },
  { name: 'kill_job', description: 'Kill a visible terminal job.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'go_definition', description: 'Go to definition of symbol at path/line/column via language server.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, line: { type: 'number' }, column: { type: 'number' } }, required: ['path','line','column'] } },
  { name: 'find_references', description: 'Find all references to symbol at path/line/column via language server.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, line: { type: 'number' }, column: { type: 'number' } }, required: ['path','line','column'] } },
  { name: 'rename_symbol', description: 'Rename symbol across workspace via language server. Asks user approval modal.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, line: { type: 'number' }, column: { type: 'number' }, newName: { type: 'string' } }, required: ['path','line','column','newName'] } },
  { name: 'get_audit_log', description: 'Last N audit entries, redacted.', inputSchema: { type: 'object', properties: { limit: { type: 'number' } } } },
  { name: 'list_code_actions', description: 'List quick-fix code actions at path/line/column.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, line: { type: 'number' }, column: { type: 'number' } }, required: ['path','line','column'] } },
  { name: 'apply_code_action', description: 'Apply a quick fix by exact title. Asks user approval modal.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, line: { type: 'number' }, column: { type: 'number' }, title: { type: 'string' } }, required: ['path','line','column','title'] } },
  { name: 'recent_changes', description: 'Files created/changed/deleted/saved recently, incl user edits. Optional since ISO time.', inputSchema: { type: 'object', properties: { since: { type: 'string' }, limit: { type: 'number' } } } },
  { name: 'selection_context', description: 'Active editor file, cursor, selected text, surrounding lines. For fix-this requests.', inputSchema: { type: 'object', properties: {} } },
  { name: 'format_document', description: 'Format file with VS Code formatter and save.', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'workspace_symbols', description: 'Find functions/classes by name via language server.', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { name: 'search_replace_preview', description: 'Preview exact-text replace across workspace: files, counts, lines. No changes.', inputSchema: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } }, required: ['find','replace'] } },
  { name: 'search_replace_apply', description: 'Apply exact-text replace across workspace. Asks user approval modal with preview.', inputSchema: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } }, required: ['find','replace'] } },
  { name: 'run_tests', description: 'Run project tests, auto-detect npm/flutter/pytest/cargo or pass command. Returns pass/fail.', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } },
  { name: 'pending_approvals', description: 'List approvals waiting in the Muse panel (for mobile relay).', inputSchema: { type: 'object', properties: {} } },
  { name: 'resolve_approval', description: 'Resolve a pending panel approval by id with an action, or omit action to deny. For mobile relay; only the exact shown action.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, action: { type: 'string' } }, required: ['id'] } },
  {
    name: 'propose_write',
    description:
      'Propose writing a whole file (create or replace). Shows a diff in VS Code; applied only after user approval. Secrets blocklist applies.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
  },
  {
    name: 'edit_file',
    description:
      'Patch an existing file with exact find-and-replace edits. Each oldText must occur exactly once (include surrounding context to disambiguate). Shows a diff in VS Code; applied only after user approval, or directly under autopilot writes. Secrets blocklist applies.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        edits: {
          type: 'array',
          items: {
            type: 'object',
            properties: { oldText: { type: 'string' }, newText: { type: 'string' } },
            required: ['oldText', 'newText'],
          },
        },
      },
      required: ['path', 'edits'],
    },
  },
  {
    name: 'propose_batch',
    description:
      'Write several files as one unit. Each item has path plus content (create/replace) or edits (patch). All items validated before anything changes. Autopilot writes on: applies directly, each file snapshotted. Autopilot off: all diffs open, one modal approves the whole batch.',
    inputSchema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              content: { type: 'string' },
              edits: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { oldText: { type: 'string' }, newText: { type: 'string' } },
                  required: ['oldText', 'newText'],
                },
              },
            },
            required: ['path'],
          },
        },
      },
      required: ['files'],
    },
  },
  {
    name: 'undo_last_write',
    description:
      'Roll back the most recent autopiloted write from its snapshot. Restores previous content, or deletes the file if the write created it.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'rename_file',
    description:
      'Rename or move a file inside the workspace. Runs VS Code file-operation participants so imports update. Autopilot writes on: applies directly (snapshotted, undo twice reverses). Off: modal approval.',
    inputSchema: {
      type: 'object',
      properties: { from: { type: 'string' }, to: { type: 'string' } },
      required: ['from', 'to'],
    },
  },
  {
    name: 'delete_file',
    description:
      'Delete a file to the OS trash (never permanent). Autopilot writes on: applies directly (snapshotted, undo restores). Off: modal approval.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'open_file',
    description:
      'Open a file in the editor and jump to a line/column, centered. For pointing the user at exact code.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        line: { type: 'number' },
        column: { type: 'number' },
      },
      required: ['path'],
    },
  },
  {
    name: 'git_diff',
    description: 'Git diff of uncommitted changes. Optional workspace-relative path.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, staged: { type: 'boolean' } },
    },
  },
];

function workspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
}

function fail(message: string): never {
  throw new Error(message);
}


function runGit(root: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: root, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr?.toString() || err.message));
      else resolve(stdout.toString());
    });
  });
}


// Audit every tool call, redacted: names and paths only, never content.
function auditSummary(name:string,args:Record<string,unknown>):Record<string,unknown>{
  const out:Record<string,unknown>={action:'tool',tool:name};
  for(const k of ['path','from','to','command','newName','id','glob','query']){
    if(typeof args[k]==='string') out[k]=(args[k] as string).slice(0,300);
  }
  if(Array.isArray(args.files)) out.files=(args.files as any[]).map(f=>String(f?.path??''));
  return out;
}

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  const roots = workspaceRoots();
  if (roots.length === 0) {
    fail('No workspace folder is open in VS Code.');
  }
  const root = roots[0];
  void auditLog(root, auditSummary(name, args));

  switch (name) {
    case 'workspace_info': {
      const active = vscode.window.activeTextEditor;
      return {
        folders: roots,
        activeFile: active ? toRelative(root, active.document.uri.fsPath) : null,
        openEditors: vscode.workspace.textDocuments
          .filter((d) => d.uri.scheme === 'file')
          .map((d) => ({
            path: toRelative(root, d.uri.fsPath),
            isDirty: d.isDirty,
            languageId: d.languageId,
          })),
      };
    }

    case 'list_files': {
      const glob = typeof args.glob === 'string' && args.glob ? args.glob : '**/*';
      const limit = Math.min(Number(args.limit) || 500, 5000);
      const uris = await vscode.workspace.findFiles(glob, EXCLUDE_GLOB, limit);
      const files = uris
        .map((u) => toRelative(root, u.fsPath))
        .filter((p) => !isBlockedPath(p))
        .sort();
      return { count: files.length, files };
    }

    case 'read_file': {
      const rel = String(args.path ?? '');
      if (!rel) fail('path is required');
      if (isBlockedPath(rel)) fail(`Blocked: ${rel} matches the secrets blocklist.`);
      const abs = resolveInsideWorkspace(root, rel);
      if (!abs) fail(`Path escapes the workspace: ${rel}`);

      // Unsaved buffer wins over disk.
      const open = vscode.workspace.textDocuments.find(
        (d) => d.uri.scheme === 'file' && d.uri.fsPath === abs,
      );
      const maxBytes =
        vscode.workspace.getConfiguration('museVscode').get<number>('maxFileBytes') ?? 262144;
      if (open) {
        const text = open.getText();
        return {
          path: rel,
          source: open.isDirty ? 'unsaved-buffer' : 'open-editor',
          truncated: text.length > maxBytes,
          content: text.slice(0, maxBytes),
        };
      }
      const buf = await fs.promises.readFile(abs);
      if (looksBinary(rel, buf)) fail(`Refusing to return binary file: ${rel}`);
      return {
        path: rel,
        source: 'disk',
        truncated: buf.length > maxBytes,
        content: buf.subarray(0, maxBytes).toString('utf8'),
      };
    }

    case 'search_code': {
      const query = String(args.query ?? '');
      if (!query) fail('query is required');
      const glob = typeof args.glob === 'string' && args.glob ? args.glob : '**/*';
      const limit = Math.min(Number(args.limit) || 100, 1000);
      const uris = await vscode.workspace.findFiles(glob, EXCLUDE_GLOB, 5000);
      const hits: SearchHit[] = [];
      for (const uri of uris) {
        if (hits.length >= limit) break;
        const rel = toRelative(root, uri.fsPath);
        if (isBlockedPath(rel) || looksBinary(rel)) continue;
        try {
          const open = vscode.workspace.textDocuments.find(
            (d) => d.uri.scheme === 'file' && d.uri.fsPath === uri.fsPath,
          );
          const text = open
            ? open.getText()
            : (await fs.promises.readFile(uri.fsPath)).toString('utf8');
          hits.push(...searchInText(rel, text, query, limit - hits.length));
        } catch {
          // unreadable file: skip
        }
      }
      return { query, count: hits.length, hits };
    }


    case 'get_diagnostics': {
      const severity = ['error', 'warning', 'information', 'hint'];
      const items: unknown[] = [];
      for (const [uri, diags] of vscode.languages.getDiagnostics()) {
        if (uri.scheme !== 'file') continue;
        const rel = toRelative(root, uri.fsPath);
        if (isBlockedPath(rel)) continue;
        for (const d of diags) {
          items.push({
            file: rel,
            line: d.range.start.line + 1,
            column: d.range.start.character + 1,
            severity: severity[d.severity] ?? String(d.severity),
            message: d.message,
            source: d.source ?? null,
            code: typeof d.code === 'object' ? d.code.value : (d.code ?? null),
          });
          if (items.length >= 500) break;
        }
        if (items.length >= 500) break;
      }
      return { count: items.length, diagnostics: items };
    }

    case 'active_editor': {
      const ed = vscode.window.activeTextEditor;
      if (!ed) return { activeFile: null };
      const sel = ed.selection;
      return {
        activeFile: toRelative(root, ed.document.uri.fsPath),
        isDirty: ed.document.isDirty,
        languageId: ed.document.languageId,
        cursor: { line: sel.active.line + 1, column: sel.active.character + 1 },
        selection: sel.isEmpty
          ? null
          : {
              startLine: sel.start.line + 1,
              endLine: sel.end.line + 1,
              text: ed.document.getText(sel).slice(0, 20000),
            },
        visibleRange: ed.visibleRanges.length
          ? {
              startLine: ed.visibleRanges[0].start.line + 1,
              endLine: ed.visibleRanges[0].end.line + 1,
            }
          : null,
      };
    }

    case 'git_status': {
      const branch = (await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      const status = await runGit(root, ['status', '--porcelain']);
      return {
        branch,
        clean: status.trim().length === 0,
        changes: status.split('\n').filter(Boolean).map((l) => ({
          status: l.slice(0, 2),
          path: l.slice(3),
        })),
      };
    }


    case 'git_diff': {
      const diffArgs = ['diff'];
      if (args.staged === true) diffArgs.push('--cached');
      if (typeof args.path === 'string' && args.path) {
        if (isBlockedPath(args.path)) fail(`Blocked: ${args.path} matches the secrets blocklist.`);
        if (!resolveInsideWorkspace(root, args.path)) fail(`Path escapes the workspace: ${args.path}`);
        diffArgs.push('--', args.path);
      }
      const diff = await runGit(root, diffArgs);
      const max = 200000;
      return { truncated: diff.length > max, diff: diff.slice(0, max) };
    }

    case 'run_terminal': {
      return runTerminalCommand(
        root,
        String(args.command ?? ''),
        typeof args.timeoutSeconds === 'number' ? args.timeoutSeconds : 60,
      );
    }
    case 'start_job': return startJob(root, String(args.command ?? ''));
    case 'job_status': return jobStatus(String(args.id ?? ''));
    case 'list_jobs': return listJobs();
    case 'kill_job': return killJob(String(args.id ?? ''));
    case 'go_definition': return goDefinition(root,String(args.path??''),Number(args.line??1),Number(args.column??1));
    case 'find_references': return findReferences(root,String(args.path??''),Number(args.line??1),Number(args.column??1));
    case 'rename_symbol': return renameSymbol(root,String(args.path??''),Number(args.line??1),Number(args.column??1),String(args.newName??''));

    case 'get_audit_log': {
      const limit=Math.min(Number(args.limit)||50,500);
      try{
        const raw=await fs.promises.readFile(path.join(root,'.muse-vscode','autopilot-audit.log'),'utf8');
        const lines=raw.trim().split('\n').filter(Boolean);
        return {count:lines.length,entries:lines.slice(-limit).map(l=>{try{return JSON.parse(l)}catch{return l}})};
      }catch{ return {count:0,entries:[]}; }
    }
    case 'list_code_actions': return listCodeActions(root,String(args.path??''),Number(args.line??1),Number(args.column??1));
    case 'apply_code_action': return applyCodeAction(root,String(args.path??''),Number(args.line??1),Number(args.column??1),String(args.title??''));
    case 'recent_changes': return recentChanges(args.since?String(args.since):undefined, Number(args.limit)||50);
    case 'selection_context': return selectionContext(root);
    case 'format_document': return formatDocument(root,String(args.path??''));
    case 'workspace_symbols': return workspaceSymbols(root,String(args.query??''));
    case 'search_replace_preview': return searchReplacePreview(root,String(args.find??''),String(args.replace??''));
    case 'search_replace_apply': return searchReplaceApply(root,String(args.find??''),String(args.replace??''));
    case 'run_tests': return runTests(root,args.command?String(args.command):undefined);
    case 'propose_write': {
      return proposeWrite(root, String(args.path ?? ''), String(args.content ?? ''));
    }
    case 'edit_file': {
      const edits = Array.isArray(args.edits) ? args.edits : [];
      return editFile(
        root,
        String(args.path ?? ''),
        edits.map((e) => {
          const edit = (e ?? {}) as Record<string, unknown>;
          return { oldText: String(edit.oldText ?? ''), newText: String(edit.newText ?? '') };
        }),
      );
    }
    case 'propose_batch': {
      const files = Array.isArray(args.files) ? args.files : [];
      return proposeBatch(
        root,
        files.map((f) => {
          const item = (f ?? {}) as Record<string, unknown>;
          const edits = Array.isArray(item.edits)
            ? item.edits.map((x) => {
                const edit = (x ?? {}) as Record<string, unknown>;
                return { oldText: String(edit.oldText ?? ''), newText: String(edit.newText ?? '') };
              })
            : undefined;
          return {
            path: String(item.path ?? ''),
            content: typeof item.content === 'string' ? item.content : undefined,
            edits,
          };
        }),
      );
    }
    case 'undo_last_write': {
      return undoLastWrite(root);
    }
    case 'rename_file': {
      const from = String(args.from ?? '');
      const to = String(args.to ?? '');
      if (!from || !to) fail('from and to are required.');
      return renameFile(root, from, to);
    }
    case 'delete_file': {
      const relPath = String(args.path ?? '');
      if (!relPath) fail('path is required.');
      return deleteFile(root, relPath);
    }
    case 'open_file': {
      const relPath = String(args.path ?? '');
      if (!relPath) fail('path is required.');
      if (isBlockedPath(relPath)) fail(`Path is blocked by the secrets policy: ${relPath}`);
      const abs = resolveInsideWorkspace(root, relPath);
      if (!abs) fail(`Path escapes the workspace: ${relPath}`);
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs as string));
      const line = Math.max(1, Number(args.line ?? 1));
      const column = Math.max(1, Number(args.column ?? 1));
      const pos = new vscode.Position(line - 1, column - 1);
      const editor = await vscode.window.showTextDocument(doc, {
        selection: new vscode.Range(pos, pos),
        preserveFocus: false,
      });
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
      return { opened: relPath, line, column };
    }
    case 'pending_approvals':
      return { pending: listPendingApprovals() };
    case 'resolve_approval': {
      const ok = decideApproval(String(args.id ?? ''), args.action ? String(args.action) : undefined);
      return { resolved: ok };
    }
    default:
      fail(`Unknown tool: ${name}`);
  }
}

async function getOrCreateToken(): Promise<string> {
  let token = await extensionContext.secrets.get(TOKEN_KEY);
  if (!token) {
    token = crypto.randomBytes(32).toString('hex');
    await extensionContext.secrets.store(TOKEN_KEY, token);
  }
  return token;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  try {
    if (res.writableEnded || res.destroyed) return;
    const payload = JSON.stringify(body);
    if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(payload);
  } catch (err) {
    console.error('[muse-vscode] sendJson failed:', err);
    try { res.destroy(); } catch { /* already gone */ }
  }
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');

  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, { ok: true, name: 'muse-vscode', version: '0.7.0' });
    return;
  }

  const token = await getOrCreateToken();
  const auth = req.headers.authorization ?? '';
  const provided = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const ok =
    provided.length === token.length &&
    crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(token));
  if (!ok) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }



  if (req.method === 'POST' && url.pathname === '/mcp') {
    const chunks: Buffer[] = [];
    let bodyBytes = 0;
    for await (const chunk of req) {
      bodyBytes += (chunk as Buffer).length;
      if (bodyBytes > MAX_BODY_BYTES) {
        sendJson(res, 413, { error: 'request body too large' });
        req.destroy();
        return;
      }
      chunks.push(chunk as Buffer);
    }
    let body: { id?: unknown; method?: string; params?: Record<string, unknown> };
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      sendJson(res, 400, { error: 'invalid JSON' });
      return;
    }
    const id = body.id ?? null;
    try {
      if (body.method === 'tools/list') {
        sendJson(res, 200, { jsonrpc: '2.0', id, result: { tools: TOOLS } });
      } else if (body.method === 'tools/call') {
        const params = body.params ?? {};
        if (activeToolCalls >= MAX_CONCURRENT_TOOLS) {
          sendJson(res, 200, { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'Busy: too many concurrent tool calls. Retry shortly.' }] } });
          return;
        }
        activeToolCalls++;
        let result: unknown;
        try {
          result = await callTool(
          String(params.name ?? ''),
          (params.arguments as Record<string, unknown>) ?? {},
          );
        } finally {
          activeToolCalls--;
        }
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(result) }] },
        });
      } else if (body.method === 'ping') {
        sendJson(res, 200, { jsonrpc: '2.0', id, result: {} });
      } else {
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${body.method}` },
        });
      }
    } catch (err) {
      sendJson(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      });
    }
    return;
  }

  sendJson(res, 404, { error: 'not found' });
}

function updateStatusBar(): void {
  const port = vscode.workspace.getConfiguration('museVscode').get<number>('port') ?? 17321;
  if (server?.listening) {
    statusBar.text = `$(plug) Muse VS Code :${port}`;
    statusBar.tooltip = 'Muse can read this workspace (read-only). Click to stop.';
    statusBar.command = 'museVscode.stop';
  } else {
    statusBar.text = '$(circle-slash) Muse VS Code off';
    statusBar.tooltip = 'Muse VS Code is stopped. Click to start.';
    statusBar.command = 'museVscode.start';
  }
  statusBar.show();
  updateAutopilotBar();
}

function updateAutopilotBar(): void {
  if (!autopilotBar) return;
  const c = autopilotConfig();
  if (c.master) {
    const parts = [
      c.writes ? 'writes' : null,
      c.terminal ? `terminal:${c.terminalScope}` : null,
    ].filter(Boolean);
    autopilotBar.text = `$(zap) AUTOPILOT ON${parts.length ? ' (' + parts.join(', ') + ')' : ''}`;
    autopilotBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    autopilotBar.tooltip = 'Muse autopilot is ON. Destructive commands and .env still protected. Click to turn off.';
  } else {
    autopilotBar.text = '$(circle-slash) Autopilot off';
    autopilotBar.backgroundColor = undefined;
    autopilotBar.tooltip = 'Muse autopilot is off. Every write/command asks first. Click to turn on.';
  }
  autopilotBar.command = 'museVscode.toggleAutopilot';
  autopilotBar.show();
}

async function startServer(): Promise<void> {
  if (server?.listening) return;
  await getOrCreateToken();
  const port = vscode.workspace.getConfiguration('museVscode').get<number>('port') ?? 17321;
  server = http.createServer((req, res) => {
    req.on('error', (err) => console.error('[muse-vscode] request error:', err));
    res.on('error', (err) => console.error('[muse-vscode] response error:', err));
    handleRequest(req, res).catch((err) => {
      console.error('[muse-vscode] handleRequest failed:', err);
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    });
  });
  server.on('error', (err) => console.error('[muse-vscode] server error:', err));
  server.on('clientError', (err, socket) => {
    console.error('[muse-vscode] client error:', err);
    try { socket.destroy(); } catch { /* already gone */ }
  });
  server.requestTimeout = 330_000;
  server.headersTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject);
    // Loopback only in Phase 1. Tailscale Serve will proxy to this in Phase 2.
    server!.listen(port, '127.0.0.1', () => resolve());
  });
  updateStatusBar();
}

async function stopServer(): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  updateStatusBar();
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  installCrashGuards();
  registerMusePanel(context);
  const roots0 = vscode.workspace.workspaceFolders?.map(f=>f.uri.fsPath) ?? [];
  if (roots0[0]) context.subscriptions.push(...startWatching(roots0[0]));
  extensionContext = context;
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  context.subscriptions.push(statusBar);
  autopilotBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
  context.subscriptions.push(autopilotBar);
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('museVscode')) updateStatusBar();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('museVscode.start', async () => {
      await startServer();
      void vscode.window.showInformationMessage('Muse VS Code started (read-only).');
    }),
    vscode.commands.registerCommand('museVscode.stop', async () => {
      await stopServer();
      void vscode.window.showInformationMessage('Muse VS Code stopped.');
    }),
    vscode.commands.registerCommand('museVscode.showToken', async () => {
      const token = await getOrCreateToken();
      const doc = await vscode.workspace.openTextDocument({
        content:
          `Muse VS Code auth token (keep private):\n\n${token}\n\n` +
          'Paste this only into Muse\'s secure credential entry when asked.',
        language: 'plaintext',
      });
      await vscode.window.showTextDocument(doc);
    }),
    vscode.commands.registerCommand('museVscode.toggleAutopilot', async () => {
      const cfg = vscode.workspace.getConfiguration('museVscode');
      const current = cfg.get<boolean>('autopilot.enabled') ?? false;
      if (!current) {
        const choice = await vscode.window.showWarningMessage(
          'Turn Muse autopilot ON? Enabled categories (writes/terminal) will skip permission prompts. Destructive commands always ask and .env is never touched.',
          { modal: true },
          'Turn on',
        );
        if (choice !== 'Turn on') return;
      }
      await cfg.update('autopilot.enabled', !current, vscode.ConfigurationTarget.Global);
      updateAutopilotBar();
      void vscode.window.showInformationMessage(
        `Muse autopilot ${!current ? 'ON' : 'off'}.`,
      );
    }),
    vscode.commands.registerCommand('museVscode.showAuditLog', async () => {
      const roots = workspaceRoots();
      if (roots.length === 0) return;
      const logPath = path.join(roots[0], '.muse-vscode', 'autopilot-audit.log');
      try {
        const raw = await fs.promises.readFile(logPath, 'utf8');
        const lines = raw.trim().split('\n').filter(Boolean).map((l) => {
          try {
            const e = JSON.parse(l);
            const when = new Date(e.time).toLocaleString();
            const what = e.tool ? `tool ${e.tool}` : e.action;
            const detail = e.command ?? e.path ?? (e.files ? e.files.join(', ') : '');
            return `[${when}] ${what}${e.autopilot ? ' (autopilot)' : ''}${detail ? ' — ' + String(detail).split('\n')[0].slice(0, 160) : ''}`;
          } catch { return l; }
        });
        const doc = await vscode.workspace.openTextDocument({ content: lines.join('\n'), language: 'log' });
        await vscode.window.showTextDocument(doc);
      } catch {
        void vscode.window.showInformationMessage('No audit log yet.');
      }
    }),
    vscode.commands.registerCommand('museVscode.undoLastWrite', async () => {
      const roots = workspaceRoots();
      if (roots.length === 0) return;
      const result = await undoLastWrite(roots[0]);
      void vscode.window.showInformationMessage(
        result.undone
          ? `Muse: undid last autopilot write to ${result.path}.`
          : 'Muse: no autopilot snapshot to undo.',
      );
    }),
    vscode.commands.registerCommand('museVscode.regenerateToken', async () => {
      const token = crypto.randomBytes(32).toString('hex');
      await context.secrets.store(TOKEN_KEY, token);
      void vscode.window.showInformationMessage(
        'Muse VS Code token regenerated. Old token no longer works.',
      );
    }),
  );

  const autoStart =
    vscode.workspace.getConfiguration('museVscode').get<boolean>('autoStart') ?? true;
  if (autoStart) {
    try {
      await startServer();
    } catch (err) {
      void vscode.window.showWarningMessage(
        `Muse VS Code could not start: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  updateStatusBar();
}

export async function deactivate(): Promise<void> {
  await stopServer();
}
