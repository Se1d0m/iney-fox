const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readTailLines } = require('../src/transcript');

test('читает только конец большого файла переписки и отбрасывает обрезанную строку', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'iney-')), 't.jsonl');
  const rows = [];
  for (let i = 0; i < 5000; i++) rows.push(JSON.stringify({ i, text: 'лиса '.repeat(10) }));
  fs.writeFileSync(file, rows.join('\n') + '\n');
  const tail = readTailLines(file, 4096);
  assert.ok(tail.length > 10 && tail.length < 100);
  for (const l of tail) JSON.parse(l);
  assert.equal(JSON.parse(tail[tail.length - 1]).i, 4999);
  assert.deepEqual(readTailLines(path.join(path.dirname(file), 'нет.jsonl')), []);
});
