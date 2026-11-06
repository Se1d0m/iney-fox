const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup } = require('../scripts/cleanup-artifacts');

test('storage cleanup is dry-run by default and filters installer copies across pages', () => {
  const calls = [];
  const gh = args => { calls.push(args); return JSON.stringify([{ artifacts: [{ id: 1, name: 'Iney-Setup', size_in_bytes: 100 }] }, { artifacts: [{ id: 2, name: 'Other', size_in_bytes: 999 }] }]); };
  assert.deepEqual(cleanup({ gh }), { repository: 'Se1d0m/iney-fox', deleted: false, count: 1, bytes: 100, ids: [1] });
  assert.equal(calls.length, 1);
});

test('storage cleanup deletes only selected IDs, verifies completion and rejects other repositories', () => {
  let reads = 0;
  const deleted = [];
  const gh = args => {
    if (args.includes('DELETE')) { deleted.push(args.at(-1)); return ''; }
    return JSON.stringify([{ artifacts: ++reads === 1 ? [{ id: 41, name: 'Iney-Setup', size_in_bytes: 100 }] : [] }]);
  };
  assert.equal(cleanup({ remove: true, gh }).count, 1);
  assert.deepEqual(deleted, ['repos/Se1d0m/iney-fox/actions/artifacts/41']);
  assert.throws(() => cleanup({ repository: 'someone/else', remove: true, gh }));
});
