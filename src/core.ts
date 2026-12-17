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