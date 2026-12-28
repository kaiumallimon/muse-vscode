import * as vscode from 'vscode';
import { spawn } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';

export interface ApprovalRequest {
  id: string;
  title: string;
  detail: string;
  actions: string[];
  createdAt: number;
  destructive?: boolean;
}
interface Pending extends ApprovalRequest {
  resolve: (action: string | undefined) => void;
  timer: NodeJS.Timeout;
}
const pending = new Map<string, Pending>();
const history: { title: string; detail: string; decision: string; time: string; ok: boolean; destructive?: boolean }[] = [];
let seq = 0;
let view: vscode.WebviewView | undefined;
let extensionUri: vscode.Uri | undefined;
let soundOn = true;
let panelContext: vscode.ExtensionContext | undefined;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function ago(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  return `${Math.floor(s / 60)}m ago`;
}
function render(chime = false): void {
  if (!view) return;
  view.badge = pending.size
    ? { value: pending.size, tooltip: `${pending.size} pending approval(s)` }
    : undefined;
  const logo = extensionUri
    ? view.webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media','muse-logo.png')).toString()
    : '';
  const cards = [...pending.values()].map((p) => `
    <article class="card ${p.destructive ? 'danger' : ''}">
      <div class="card-head">
        <span class="kind ${p.destructive ? 'kind-danger' : ''}">${p.destructive ? 'Destructive' : 'Approval'}</span>
        <span class="ago">${ago(p.createdAt)}</span>
      </div>
      <div class="title">${esc(p.title)}</div>
      ${p.detail ? `<pre>${esc(p.detail)}</pre>` : ''}
      <div class="row">
        ${p.actions.map((a, i) => `<button class="${i === 0 ? 'primary' : 'secondary'}" data-id="${p.id}" data-action="${esc(a)}">${esc(a)}</button>`).join('')}
        <button class="deny" data-id="${p.id}" data-action="">Deny</button>
      </div>
    </article>`).join('');
  view.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${view.webview.cspSource}; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
  <style>
    :root{--brand:#0069e6;--brand2:#0080ff}
    *{box-sizing:border-box}
    body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);margin:0;padding:14px 14px 20px;font-size:13px;background:transparent}
    header{display:flex;align-items:center;gap:11px;padding:2px 2px 14px;border-bottom:1px solid var(--vscode-panel-border);margin-bottom:14px}
    header img{width:34px;height:34px;border-radius:9px;flex:none;}
    .brand-name{font-size:15px;font-weight:650;letter-spacing:.01em;line-height:1.15}
    .brand-sub{font-size:11px;opacity:.62;margin-top:2px}
    .spacer{flex:1}
    .status{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:600;padding:4px 10px;border-radius:999px;border:1px solid var(--vscode-panel-border);white-space:nowrap}
    .status .pulse{width:7px;height:7px;border-radius:50%;background:#2ea043}
    .status.waiting{color:#fff;background:linear-gradient(135deg,var(--brand),var(--brand2));border-color:transparent}
    .status.waiting .pulse{background:#fff;animation:pulse 1.2s ease-in-out infinite}
    @keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.75)}}
    .sound{background:transparent;border:1px solid var(--vscode-panel-border);color:var(--vscode-foreground);border-radius:999px;padding:4px 10px;font-size:11px;cursor:pointer}
    .sound:hover{background:var(--vscode-toolbar-hoverBackground)}
    .card{border:1px solid var(--vscode-panel-border);border-radius:14px;padding:14px;margin-bottom:12px;background:var(--vscode-editorWidget-background);animation:in .28s cubic-bezier(.2,.9,.3,1.2)}
    @keyframes in{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:none}}
    .card.danger{border-color:var(--vscode-errorForeground)}
    .card-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:9px}
    .kind{font-size:10px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--brand2);background:rgba(0,128,255,.13);padding:3px 8px;border-radius:999px}
    .kind-danger{color:var(--vscode-errorForeground);background:rgba(244,71,71,.13)}
    .ago{font-size:11px;opacity:.55}
    .title{font-weight:620;font-size:13.5px;line-height:1.45;margin-bottom:10px;word-break:break-word}
    pre{white-space:pre-wrap;word-break:break-word;background:var(--vscode-textCodeBlock-background);border:1px solid var(--vscode-panel-border);padding:10px 11px;border-radius:9px;max-height:230px;overflow:auto;font-family:var(--vscode-editor-font-family);font-size:12px;line-height:1.5;margin:0 0 12px}
    .row{display:flex;gap:8px;flex-wrap:wrap}
    button{border:none;border-radius:9px;padding:7px 15px;cursor:pointer;font-size:12.5px;font-weight:600;font-family:inherit;transition:filter .12s,transform .12s}
    button:active{transform:scale(.97)}
    .primary{background:linear-gradient(135deg,var(--brand),var(--brand2));color:#fff;}
    .primary:hover{filter:brightness(1.12)}
    .secondary{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
    .secondary:hover{background:var(--vscode-button-secondaryHoverBackground)}
    .deny{background:transparent;color:var(--vscode-errorForeground);border:1px solid var(--vscode-panel-border);margin-left:auto}
    .deny:hover{background:rgba(244,71,71,.12)}
    .empty{text-align:center;padding:34px 14px 26px;opacity:.9}
    .empty img{width:52px;height:52px;border-radius:14px;opacity:.92;margin-bottom:13px;}
    .empty .e-title{font-weight:620;font-size:13.5px;margin-bottom:6px}
    .empty .e-sub{font-size:12px;opacity:.62;line-height:1.6;max-width:260px;margin:0 auto}
    h3{font-size:10.5px;text-transform:uppercase;letter-spacing:.1em;opacity:.55;margin:18px 2px 9px;font-weight:700}
    .hist{display:flex;align-items:center;gap:8px;font-size:12px;padding:5px 2px;line-height:1.4}
    .dot{width:7px;height:7px;border-radius:50%;flex:none}
    .dot-ok{background:#2ea043}.dot-no{background:var(--vscode-errorForeground)}
    .hist-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.88}
    .hist-meta{opacity:.55;white-space:nowrap;font-size:11px}
  </style></head><body>
  <header>
    ${logo ? `<img src="${logo}" alt="Muse">` : ''}
    <div><div class="brand-name">Muse</div><div class="brand-sub">Approvals</div></div>
    <div class="spacer"></div>
    <button class="sound" id="sound" title="Toggle approval sound">${soundOn ? 'Sound on' : 'Sound off'}</button>
    <span class="status ${pending.size ? 'waiting' : ''}"><span class="pulse"></span>${pending.size ? `${pending.size} waiting` : 'Idle'}</span>
  </header>
  ${pending.size ? cards : `<div class="empty">${logo ? `<img src="${logo}" alt="">` : ''}<div class="e-title">All clear</div><div class="e-sub">When Muse asks to run a command or apply a change, the request will appear here for your approval.</div></div>`}
  <script>
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('button[data-id]').forEach((b) => b.addEventListener('click', () => {
      vscode.postMessage({ type: 'decide', id: b.dataset.id, action: b.dataset.action || undefined });
    }));
    const s = document.getElementById('sound');
    if (s) s.addEventListener('click', () => vscode.postMessage({ type: 'toggleSound' }));
    ${chime && soundOn ? `
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const notes = [880, 1318.5];
      notes.forEach((freq, i) => {
        const o = ctx.createOscillator(); const g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = freq;
        const t = ctx.currentTime + i * 0.14;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.16, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
        o.connect(g); g.connect(ctx.destination);
        o.start(t); o.stop(t + 0.6);
      });
    } catch (e) {}` : ''}
  </script></body></html>`;
}



class HistoryTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  refresh(): void { this.emitter.fire(); }
  getTreeItem(item: vscode.TreeItem): vscode.TreeItem { return item; }
  getChildren(): vscode.TreeItem[] {
    if (!history.length) {
      const empty = new vscode.TreeItem('No decisions yet');
      empty.description = 'Approved and denied requests appear here';
      empty.iconPath = new vscode.ThemeIcon('history');
      return [empty];
    }
    return history.slice(-30).reverse().map((h) => {
      const item = new vscode.TreeItem(h.title, vscode.TreeItemCollapsibleState.None);
      item.description = `${h.decision} · ${h.time}`;
      item.iconPath = new vscode.ThemeIcon(
        h.ok ? 'check' : 'close',
        new vscode.ThemeColor(h.ok ? 'charts.green' : 'charts.red'),
      );
      const md = new vscode.MarkdownString(undefined, true);
      md.appendMarkdown(`**${h.title.replace(/[*_`]/g, '')}**\n\n`);
      md.appendMarkdown(`${h.ok ? '$(check)' : '$(close)'} **${h.decision}** · ${h.time}${h.destructive ? ' · **Destructive**' : ''}\n\n`);
      if (h.detail) md.appendCodeblock(h.detail.slice(0, 4000));
      else md.appendMarkdown('_No extra detail for this decision._');
      item.tooltip = md;
      return item;
    });
  }
}
const historyTree = new HistoryTreeProvider();
interface LogEntry { time?: string; action?: string; [k: string]: unknown }
class LogTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  refresh(): void { this.emitter.fire(); }
  getTreeItem(item: vscode.TreeItem): vscode.TreeItem { return item; }
  getChildren(): vscode.TreeItem[] {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) return [new vscode.TreeItem('No workspace open')];
    const file = path.join(root, '.muse-vscode', 'autopilot-audit.log');
    let lines: string[] = [];
    try { lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean); } catch { /* no log yet */ }
    if (!lines.length) {
      const empty = new vscode.TreeItem('No log entries yet');
      empty.description = 'Project activity will appear here';
      empty.iconPath = new vscode.ThemeIcon('output');
      return [empty];
    }
    return lines.slice(-60).reverse().map((line) => {
      let e: LogEntry = {};
      try { e = JSON.parse(line) as LogEntry; } catch { e = { action: line.slice(0, 80) }; }
      const action = String(e.tool ?? e.action ?? 'activity');
      const target = String(e.path ?? e.command ?? (Array.isArray(e.files) ? e.files.join(', ') : '') ?? '');
      const when = e.time ? new Date(String(e.time)) : undefined;
      const time = when && !isNaN(when.getTime())
        ? when.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
        : '';
      const item = new vscode.TreeItem(target ? `${action} — ${target}` : action);
      item.description = time;
      item.iconPath = new vscode.ThemeIcon(
        action.includes('terminal') ? 'terminal'
        : action.includes('write') || action.includes('edit') ? 'edit'
        : action.includes('delete') ? 'trash'
        : action.includes('rename') ? 'arrow-right'
        : action.includes('undo') ? 'discard' : 'circle-outline');
      const md = new vscode.MarkdownString(undefined, true);
      md.appendMarkdown(`**${action}**${time ? ` · ${time}` : ''}\n\n`);
      md.appendCodeblock(JSON.stringify(e, null, 2).slice(0, 4000), 'json');
      item.tooltip = md;
      return item;
    });
  }
}
const logTree = new LogTreeProvider();

function renderHistory(): void { historyTree.refresh(); logTree.refresh(); }
/** Play the approval chime through the OS. Webview AudioContext is
 * autoplay-blocked without a user gesture, so it cannot be relied on. */
function playChime(): void {
  if (!soundOn || !extensionUri) return;
  try {
    const file = path.join(extensionUri.fsPath, 'media', 'chime.wav');
    const candidates: [string, string[]][] =
      process.platform === 'win32'
        ? [['powershell.exe', ['-NoProfile', '-Command', `(New-Object Media.SoundPlayer '${file.replace(/'/g, "''")}').PlaySync()`]]]
        : process.platform === 'darwin'
          ? [['afplay', [file]]]
          : [['paplay', [file]], ['pw-play', [file]], ['aplay', ['-q', file]]];
    const tryNext = (i: number): void => {
      if (i >= candidates.length) return;
      const [cmd, args] = candidates[i];
      const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
      child.on('error', () => tryNext(i + 1));
      child.unref();
    };
    tryNext(0);
  } catch { /* sound must never break approvals */ }
}
export function decideApproval(id: string, action: string | undefined): boolean {
  const p = pending.get(id);
  if (!p) return false;
  pending.delete(id);
  clearTimeout(p.timer);
  history.push({
    title: p.title,
    detail: p.detail,
    destructive: p.destructive,
    decision: action ?? 'Denied',
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    ok: Boolean(action),
  });
  if (history.length > 100) history.splice(0, history.length - 100);
  void panelContext?.workspaceState.update('museVscode.decisions', history);
  render();
  renderHistory();
  p.resolve(action);
  return true;
}
/** Ask in the Muse panel instead of a modal dialog. Auto-opens the panel,
 * plays a soft chime, and times out as denied after 10 minutes. */
export async function requestApproval(
  title: string,
  detail: string,
  actions: string[],
  destructive = false,
): Promise<string | undefined> {
  const id = `approval-${++seq}`;
  const promise = new Promise<string | undefined>((resolve) => {
    const timer = setTimeout(() => decideApproval(id, undefined), 10 * 60 * 1000);
    timer.unref?.();
    pending.set(id, { id, title, detail, actions, destructive, createdAt: Date.now(), resolve, timer });
  });
  playChime();
  render();
  try { await vscode.commands.executeCommand('museVscode.panel.focus'); } catch { /* panel unavailable */ }
  render();
  return promise;
}
export function listPendingApprovals(): ApprovalRequest[] {
  return [...pending.values()].map(({ resolve, timer, ...rest }) => rest);
}
class MusePanelProvider implements vscode.WebviewViewProvider {
  resolveWebviewView(webviewView: vscode.WebviewView): void {
    view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: extensionUri ? [extensionUri] : [],
    };
    webviewView.webview.onDidReceiveMessage((msg) => {
      if (msg?.type === 'decide') {
        decideApproval(String(msg.id), msg.action ? String(msg.action) : undefined);
      } else if (msg?.type === 'toggleSound') {
        soundOn = !soundOn;
        void panelContext?.globalState.update('museVscode.approvalSound', soundOn);
        render();
      }
    });
    webviewView.onDidDispose(() => { if (view === webviewView) view = undefined; });
    render();
  }
}
export function registerMusePanel(context: vscode.ExtensionContext): void {
  extensionUri = context.extensionUri;
  panelContext = context;
  const watcher = vscode.workspace.createFileSystemWatcher('**/.muse-vscode/autopilot-audit.log');
  watcher.onDidChange(() => logTree.refresh());
  watcher.onDidCreate(() => logTree.refresh());
  context.subscriptions.push(watcher);
  soundOn = context.globalState.get<boolean>('museVscode.approvalSound', true);
  const saved = context.workspaceState.get<typeof history>('museVscode.decisions', []);
  history.splice(0, history.length, ...saved.slice(-100));
  const provider = new MusePanelProvider();
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('museVscode.panel', provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerTreeDataProvider('museVscode.history', historyTree),
    vscode.window.registerTreeDataProvider('museVscode.log', logTree),
  );
}
