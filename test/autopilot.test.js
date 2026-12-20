const { test } = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

// autopilot.ts imports vscode for config; stub it before requiring.
const settings = {};
const vscodeStub = {
  workspace: {
    getConfiguration: () => ({
      get: (key) => settings[key],
    }),
  },
};
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'vscode') return vscodeStub;
  return origLoad.call(this, request, ...rest);
};
const {
  autopilotConfig,
  autopilotWritesOn,
  autopilotTerminalOn,
  isDestructiveCommand,
  isSafeCommand,
  isGitWriteCommand,
} = require('../out/autopilot');

test('autopilot is off by default', () => {
  for (const k of Object.keys(settings)) delete settings[k];
  assert.strictEqual(autopilotConfig().master, false);
  assert.strictEqual(autopilotWritesOn(), false);
  assert.strictEqual(autopilotTerminalOn(), false);
  assert.strictEqual(autopilotConfig().terminalScope, 'safe-only');
});

test('category toggles need the master switch', () => {
  settings['autopilot.writes'] = true;
  settings['autopilot.terminal'] = true;
  assert.strictEqual(autopilotWritesOn(), false);
  settings['autopilot.enabled'] = true;
  assert.strictEqual(autopilotWritesOn(), true);
  assert.strictEqual(autopilotTerminalOn(), true);
  for (const k of Object.keys(settings)) delete settings[k];
});

test('destructive commands are always flagged', () => {
  for (const c of [
    'rm -rf build',
    'del /s /q dist',
    'git push --force origin main',
    'git reset --hard HEAD~1',
    'git clean -fd',
    'format d:',
    'shutdown /s',
    'cat .env',
    'type config\\.env.local',
  ]) {
    assert.strictEqual(isDestructiveCommand(c), true, c);
  }
});

test('git add/commit/push can never be autopiloted', () => {
  for (const c of ['git add .', 'git commit -m "x"', 'git push', 'git push origin main']) {
    assert.strictEqual(isGitWriteCommand(c), true, c);
    assert.strictEqual(isDestructiveCommand(c), true, c);
    assert.strictEqual(isSafeCommand(c), false, c);
  }
});

test('safe-only allowlist accepts build/test/read commands', () => {
  for (const c of [
    'git status',
    'git diff',
    'npm run compile',
    'npm test',
    'npx tsc -p ./',
    'flutter analyze',
    'flutter test',
    'node --test test/core.test.js',
    'git status && npm test',
  ]) {
    assert.strictEqual(isSafeCommand(c), true, c);
    assert.strictEqual(isDestructiveCommand(c), false, c);
  }
});

test('safe-only allowlist rejects everything else', () => {
  for (const c of [
    'npm install left-pad',
    'curl https://example.com',
    'git checkout main',
    'git status && rm -rf build',
    'powershell -Command "Get-Process"',
  ]) {
    assert.strictEqual(isSafeCommand(c), false, c);
  }
});
