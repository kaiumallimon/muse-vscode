const { test } = require('node:test');
const assert = require('node:assert');
const { applyPatchEdits } = require('../out/core');

test('patch edit replaces a unique match', () => {
  assert.strictEqual(
    applyPatchEdits('hello world\nfoo bar\n', [{ oldText: 'foo', newText: 'baz' }]),
    'hello world\nbaz bar\n',
  );
});

test('patch edits apply sequentially', () => {
  assert.strictEqual(
    applyPatchEdits('a b c', [
      { oldText: 'a', newText: 'x' },
      { oldText: 'x b', newText: 'y' },
    ]),
    'y c',
  );
});

test('patch edit throws when oldText is missing', () => {
  assert.throws(
    () => applyPatchEdits('hello', [{ oldText: 'nope', newText: 'x' }]),
    /not found/,
  );
});

test('patch edit throws when oldText matches multiple places', () => {
  assert.throws(
    () => applyPatchEdits('foo foo', [{ oldText: 'foo', newText: 'bar' }]),
    /multiple places/,
  );
});

test('patch edit rejects empty edits and empty oldText', () => {
  assert.throws(() => applyPatchEdits('hello', []), /non-empty/);
  assert.throws(
    () => applyPatchEdits('hello', [{ oldText: '', newText: 'x' }]),
    /non-empty string/,
  );
});
