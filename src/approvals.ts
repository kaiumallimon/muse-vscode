
import * as vscode from 'vscode';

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
const history: { title: string; decision: string; time: string }[] = [];
let seq = 0;
let provider: MusePanelProvider | undefined;
let view: vscode.WebviewView | undefined;

function esc(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function render(): void {
  if (!view) return;
  view.badge = pending.size ? { value: pending.size, tooltip: `${pending.size} pending approval(s)` } : undefined;
  const cards = [...pending.values()].map(p => `
    <div class="card ${p.destructive ? 'danger' : ''}">
      <div class="title">${esc(p.title)}</div>
      ${p.detail ? `<pre>${esc(p.detail)}</pre>` : ''}
      <div class="row">${p.actions.map(a => `<button data-id="${p.id}" data-action="${esc(a)}">${esc(a)}</button>`).join('')}
      <button class="ghost" data-id="${p.id}" data-action="">Deny</button></div>
    </div>`).join('');
  const hist = history.slice(-8).reverse().map(h =>
    `<div class="hist"><span>${esc(h.time)}</span> ${esc(h.title)} — <b>${esc(h.decision)}</b></div>`).join('');
  view.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:10px;font-size:13px}
    .card{border:1px solid var(--vscode-panel-border);border-radius:10px;padding:12px;margin-bottom:10px;background:var(--vscode-editorWidget-background)}
    .card.danger{border-color:var(--vscode-errorForeground)}
    .title{font-weight:600;margin-bottom:8px;line-height:1.4}
    pre{white-space:pre-wrap;word-break:break-word;background:var(--vscode-textCodeBlock-background);padding:8px;border-radius:6px;max-height:220px;overflow:auto;font-size:12px;margin:0 0 10px}
    .row{display:flex;gap:8px;flex-wrap:wrap}
    button{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:none;border-radius:6px;padding:6px 14px;cursor:pointer;font-size:13px}
    button:hover{background:var(--vscode-button-hoverBackground)}
    button.ghost{background:transparent;color:var(--vscode-foreground);border:1px solid var(--vscode-panel-border)}
    .empty{opacity:.65;text-align:center;padding:28px 8px;line-height:1.6}
    h3{font-size:11px;text-transform:uppercase;letter-spacing:.08em;opacity:.6;margin:16px 0 8px}
    .hist{font-size:12px;opacity:.8;padding:3px 0;line-height:1.4}
    .hist span{opacity:.55}
  </style></head><body>
  ${pending.size ? cards : '<div class="empty">No pending approvals.<br>When Muse asks to run a command or apply a change, it will appear here.</div>'}
  ${history.length ? `<h3>Recent decisions</h3>${hist}` : ''}
  <script>
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      vscode.postMessage({ type: 'decide', id: b.dataset.id, action: b.dataset.action || undefined });
    }));
  </script></body></html>`;
}
export function decideApproval(id: string, action: string | undefined): boolean {
  const p = pending.get(id);
  if (!p) return false;
  pending.delete(id);
  clearTimeout(p.timer);
  history.push({ title: p.title, decision: action ?? 'Denied', time: new Date().toLocaleTimeString() });
  if (history.length > 50) history.splice(0, history.length - 50);
  render();
  p.resolve(action);
  return true;
}
/** Ask in the Muse panel instead of a modal dialog. Auto-opens the panel.
 * Times out as denied after 10 minutes so nothing runs unattended. */
export async function requestApproval(title: string, detail: string, actions: string[], destructive = false): Promise<string | undefined> {
  const id = `approval-${++seq}`;
  const promise = new Promise<string | undefined>((resolve) => {
    const timer = setTimeout(() => decideApproval(id, undefined), 10 * 60 * 1000);
    timer.unref?.();
    pending.set(id, { id, title, detail, actions, destructive, createdAt: Date.now(), resolve, timer });
  });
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
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.onDidReceiveMessage((msg) => {
      if (msg?.type === 'decide') decideApproval(String(msg.id), msg.action ? String(msg.action) : undefined);
    });
    webviewView.onDidDispose(() => { if (view === webviewView) view = undefined; });
    render();
  }
}
export function registerMusePanel(context: vscode.ExtensionContext): void {
  provider = new MusePanelProvider();
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('museVscode.panel', provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );
}
