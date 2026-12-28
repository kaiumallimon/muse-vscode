
import * as vscode from 'vscode';
import { isBlockedPath, toRelative } from './core';

export interface ChangeEvent { time: string; type: 'created'|'changed'|'deleted'|'saved'; file: string; }
const events: ChangeEvent[] = [];
const MAX = 200;
function push(type: ChangeEvent['type'], root: string, fsPath: string) {
  const file = toRelative(root, fsPath);
  if (file.startsWith('..') || isBlockedPath(file)) return;
  if (file.startsWith('.muse-vscode') || file.includes('node_modules') || file.startsWith('.git') || file.startsWith('build/') || file.includes('/build/') || file.startsWith('.dart_tool') || file.includes('ephemeral') || file.startsWith('out/')) return;
  const last = events[events.length-1];
  if (last && last.file===file && last.type===type && Date.now()-Date.parse(last.time)<1000) return;
  events.push({ time: new Date().toISOString(), type, file });
  if (events.length>MAX) events.splice(0, events.length-MAX);
}
export function startWatching(root: string): vscode.Disposable[] {
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '**/*'));
  watcher.onDidCreate(u=>push('created',root,u.fsPath));
  watcher.onDidChange(u=>push('changed',root,u.fsPath));
  watcher.onDidDelete(u=>push('deleted',root,u.fsPath));
  const save = vscode.workspace.onDidSaveTextDocument(d=>push('saved',root,d.uri.fsPath));
  return [watcher, save];
}
export function recentChanges(since?: string, limit=50) {
  const list = since ? events.filter(e=>e.time>since) : events;
  return { count: list.length, changes: list.slice(-Math.min(limit,MAX)) };
}
