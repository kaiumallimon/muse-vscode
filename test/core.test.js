const { test } = require('node:test');
const assert = require('node:assert');
const { isBlockedPath, resolveInsideWorkspace, looksBinary, searchInText } = require('../out/core');

test('secrets are blocked', () => {
  for (const p of ['.env', '.env.local', 'config/.env.production', 'android/key.properties',
    'certs/server.pem', 'keys/id_rsa', '.ssh/config', 'src/my-secret.ts', 'credentials.json',
    'app-release.keystore']) {
    assert.strictEqual(isBlockedPath(p), true, p);
  }
});

test('normal files and .env.example are allowed', () => {
  for (const p of ['src/index.ts', '.env.example', 'README.md', 'lib/main.dart']) {
    assert.strictEqual(isBlockedPath(p), false, p);
  }
});

test('path traversal is rejected', () => {
  const path = require('node:path');
  const root = path.resolve('proj');
  assert.strictEqual(resolveInsideWorkspace(root, '../etc/passwd'), null);
  assert.strictEqual(resolveInsideWorkspace(root, path.resolve('etc/passwd')), null);
  assert.strictEqual(
    resolveInsideWorkspace(root, 'src/a.ts'),
    path.join(root, 'src', 'a.ts'),
  );
});

test('binary detection', () => {
  assert.strictEqual(looksBinary('logo.png'), true);
  assert.strictEqual(looksBinary('src/a.ts', Buffer.from([0x61, 0x00, 0x62])), true);
  assert.strictEqual(looksBinary('src/a.ts', Buffer.from('hello')), false);
});

test('search finds lines case-insensitively', () => {
  const hits = searchInText('a.ts', 'Foo\nbar\nFOO again', 'foo', 10);
  assert.strictEqual(hits.length, 2);
  assert.strictEqual(hits[0].line, 1);
  assert.strictEqual(hits[1].line, 3);
});