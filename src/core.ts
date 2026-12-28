import * as path from 'path';

/** Files that must never be readable through the bridge, even if asked. */
const BLOCKED_BASENAMES = new Set([
  '.env',
  '.npmrc',
  '.netrc',
  'id_rsa',
  'id_ed25519',
  'key.properties',
  'credentials.json',
  'service-account.json',
]);

const BLOCKED_PATTERNS: RegExp[] = [
  /(^|\/)\.env(\..+)?$/i, // .env, .env.local, config/.env.production ...
  /\.(pem|key|p12|pfx|keystore|jks)$/i,
  /(^|[/\\])\.ssh([/\\]|$)/,
  /(^|[/\\])\.aws([/\\]|$)/,
  /(^|[/\\])\.gnupg([/\\]|$)/,
  /secret/i,
  /credential/i,
];

export function isBlockedPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/');
  const base = path.posix.basename(normalized);
  if (BLOCKED_BASENAMES.has(base.toLowerCase())) {
    return true;
  }
  // .env.example is documentation, not a secret.
  if (/^\.env\.(example|sample|template)$/i.test(base)) {
    return false;
  }
  return BLOCKED_PATTERNS.some((re) => re.test(normalized));
}

/**
 * Resolve a workspace-relative path safely.
 * Returns the absolute path, or null if it escapes the workspace root.
 */
export function resolveInsideWorkspace(root: string, relPath: string): string | null {
  if (path.isAbsolute(relPath)) {
    return null;
  }
  const abs = path.resolve(root, relPath);
  const rootResolved = path.resolve(root);
  if (abs !== rootResolved && !abs.startsWith(rootResolved + path.sep)) {
    return null;
  }
  return abs;
}

export function toRelative(root: string, absPath: string): string {
  return path.relative(root, absPath).replace(/\\/g, '/');
}

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz',
  '.tar', '.mp3', '.mp4', '.mov', '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.exe', '.dll', '.so', '.dylib', '.class', '.jar', '.apk', '.aab',
]);

export function looksBinary(relPath: string, sample?: Buffer): boolean {
  if (BINARY_EXTENSIONS.has(path.extname(relPath).toLowerCase())) {
    return true;
  }
  if (sample) {
    const len = Math.min(sample.length, 1024);
    for (let i = 0; i < len; i++) {
      if (sample[i] === 0) {
        return true;
      }
    }
  }
  return false;
}

export const EXCLUDE_GLOB =
  '**/{node_modules,.git,.next,dist,build,out,.dart_tool,.gradle,target,vendor}/**';

export interface SearchHit {
  file: string;
  line: number;
  text: string;
}

export function searchInText(
  relPath: string,
  content: string,
  query: string,
  maxHits: number,
): SearchHit[] {
  const hits: SearchHit[] = [];
  const needle = query.toLowerCase();
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length && hits.length < maxHits; i++) {
    if (lines[i].toLowerCase().includes(needle)) {
      hits.push({ file: relPath, line: i + 1, text: lines[i].trim().slice(0, 300) });
    }
  }
  return hits;
}
export interface PatchEdit {
  oldText: string;
  newText: string;
}

/**
 * Apply find-and-replace patch edits sequentially. Each oldText must
 * occur exactly once in the current text — zero or multiple matches
 * throw, so a patch can never silently hit the wrong place.
 */
export function applyPatchEdits(content: string, edits: PatchEdit[]): string {
  if (!Array.isArray(edits) || edits.length === 0) {
    throw new Error('edits must be a non-empty array.');
  }
  let result = content;
  for (let i = 0; i < edits.length; i++) {
    const { oldText, newText } = edits[i];
    if (typeof oldText !== 'string' || oldText.length === 0) {
      throw new Error(`Edit ${i + 1}: oldText must be a non-empty string.`);
    }
    if (typeof newText !== 'string') {
      throw new Error(`Edit ${i + 1}: newText must be a string.`);
    }
    const first = result.indexOf(oldText);
    if (first === -1) {
      throw new Error(`Edit ${i + 1}: oldText not found in file.`);
    }
    if (result.indexOf(oldText, first + 1) !== -1) {
      throw new Error(
        `Edit ${i + 1}: oldText matches multiple places. Include more surrounding context to make it unique.`,
      );
    }
    result = result.slice(0, first) + newText + result.slice(first + oldText.length);
  }
  return result;
}

/** Cap text shown in a modal permission dialog so a huge command/change
 * never floods the screen. Full detail stays in the diff/audit log. */
export function dialogPreview(text: string, maxChars = 600): string {
  const clean = String(text ?? '');
  if (clean.length <= maxChars) return clean;
  const head = clean.slice(0, maxChars);
  const lines = clean.split('\n').length;
  return head + `\n\n... truncated (${clean.length} chars, ${lines} lines total). Full detail is in the diff / audit log.`;
}
export function dialogList(items: string[], maxItems = 10): string {
  if (items.length <= maxItems) return items.join('\n');
  return items.slice(0, maxItems).join('\n') + `\n... and ${items.length - maxItems} more`;
}
