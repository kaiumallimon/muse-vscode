import * as vscode from 'vscode';
import * as crypto from 'crypto';

export interface ChatMessage {
    id: string;
    role: 'user' | 'assistant';
    text: string;
    context?: string;
    createdAt: number;
    answered: boolean;
}

/** In-memory queue: panel messages waiting for Kylian, plus replies. */
export class ChatQueue {
    messages: ChatMessage[] = [];
    private listeners: Array<(m: ChatMessage) => void> = [];

    onMessage(fn: (m: ChatMessage) => void): void {
        this.listeners.push(fn);
    }

    addUser(text: string, context?: string): ChatMessage {
        const m: ChatMessage = {
            id: crypto.randomUUID(),
            role: 'user',
            text,
            context,
            createdAt: Date.now(),
            answered: false,
        };
        this.messages.push(m);
        this.listeners.forEach((fn) => fn(m));
        return m;
    }

    pending(): ChatMessage[] {
        return this.messages.filter((m) => m.role === 'user' && !m.answered);
    }

    reply(id: string, text: string): ChatMessage | null {
        const target = this.messages.find((m) => m.id === id);
        if (!target) return null;
        target.answered = true;
        const m: ChatMessage = {
            id: crypto.randomUUID(),
            role: 'assistant',
            text,
            createdAt: Date.now(),
            answered: true,
        };
        this.messages.push(m);
        this.listeners.forEach((fn) => fn(m));
        return m;
    }
}

export const chatQueue = new ChatQueue();

function editorContext(): string | undefined {
    const ed = vscode.window.activeTextEditor;
    if (!ed) return undefined;
    const rel = vscode.workspace.asRelativePath(ed.document.uri);
    const sel = ed.selection;
    const parts = [`Active file: ${rel} (line ${sel.active.line + 1})`];
    if (!sel.isEmpty) {
        parts.push(`Selected code:\n${ed.document.getText(sel).slice(0, 8000)}`);
    }
    return parts.join('\n');
}

export class ChatViewProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'museVscode.chat';
    private view?: vscode.WebviewView;

    constructor(private readonly extensionUri: vscode.Uri) {
        chatQueue.onMessage((m) => {
            void this.view?.webview.postMessage({ type: 'message', message: m });
        });
    }

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = { enableScripts: true };
        view.webview.html = this.html();
        view.webview.onDidReceiveMessage((msg: { type: string; text?: string }) => {
            if (msg.type === 'send' && msg.text?.trim()) {
                chatQueue.addUser(msg.text.trim(), editorContext());
            } else if (msg.type === 'ready') {
                for (const m of chatQueue.messages) {
                    void view.webview.postMessage({ type: 'message', message: m });
                }
            }
        });
    }

    private html(): string {
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground);
         margin: 0; display: flex; flex-direction: column; height: 100vh; }
  #log { flex: 1; overflow-y: auto; padding: 10px; display: flex;
         flex-direction: column; gap: 8px; }
  .msg { padding: 8px 10px; border-radius: 10px; max-width: 92%;
         white-space: pre-wrap; word-break: break-word; line-height: 1.45; }
  .user { align-self: flex-end; background: var(--vscode-button-background);
          color: var(--vscode-button-foreground); }
  .assistant { align-self: flex-start;
               background: var(--vscode-editorWidget-background);
               border: 1px solid var(--vscode-editorWidget-border); }
  .meta { font-size: 10px; opacity: .65; margin-bottom: 3px; }
  #bar { display: flex; gap: 6px; padding: 8px;
         border-top: 1px solid var(--vscode-panel-border); }
  #input { flex: 1; resize: none; padding: 7px; border-radius: 8px;
           background: var(--vscode-input-background);
           color: var(--vscode-input-foreground);
           border: 1px solid var(--vscode-input-border);
           font-family: inherit; }
  #send { padding: 0 14px; border: none; border-radius: 8px; cursor: pointer;
          background: var(--vscode-button-background);
          color: var(--vscode-button-foreground); }
  #hint { padding: 0 10px 8px; font-size: 11px; opacity: .65; }
</style>
</head>
<body>
  <div id="log"></div>
  <div id="hint">Kylian sees your active file &amp; selection. Replies land here.</div>
  <div id="bar">
    <textarea id="input" rows="2" placeholder="Ask Kylian about your code..."></textarea>
    <button id="send">Send</button>
  </div>
<script>
  const vscode = acquireVsCodeApi();
  const log = document.getElementById('log');
  const input = document.getElementById('input');
  const seen = new Set();
  function add(m) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    const div = document.createElement('div');
    div.className = 'msg ' + m.role;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = m.role === 'user' ? 'You' : 'Kylian';
    const body = document.createElement('div');
    body.textContent = m.text;
    div.append(meta, body);
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }
  window.addEventListener('message', (e) => {
    if (e.data.type === 'message') add(e.data.message);
  });
  function send() {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    vscode.postMessage({ type: 'send', text });
  }
  document.getElementById('send').addEventListener('click', send);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
    }
}