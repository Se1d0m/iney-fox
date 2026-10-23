const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const hooks = require('../src/hooks');

const foreign = { type: 'command', command: 'echo hi' };

test('добавляет хуки и сохраняет чужие', () => {
  const before = { model: 'opus', hooks: { Stop: [{ hooks: [foreign] }] } };
  const after = hooks.addHooks(before, 'win32');
  assert.equal(after.model, 'opus');
  assert.equal(after.hooks.Stop.length, 2);
  assert.deepEqual(after.hooks.Stop[0].hooks[0], foreign);
  assert.equal(after.hooks.PreToolUse[0].matcher, '*');
  assert.match(after.hooks.PreToolUse[0].hooks[0].command, /^curl\.exe /);
  assert.ok(hooks.isInstalled(after));
});

test('повторное подключение не дублирует записи', () => {
  const twice = hooks.addHooks(hooks.addHooks({}));
  assert.equal(twice.hooks.Stop.length, 1);
});

test('отключение убирает только свои записи', () => {
  const before = { hooks: { Stop: [{ hooks: [foreign] }] } };
  const after = hooks.removeHooks(hooks.addHooks(before));
  assert.deepEqual(after, before);
  assert.deepEqual(hooks.removeHooks(hooks.addHooks({})), {});
});

test('install и uninstall работают с файлом и делают резервную копию', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iney-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ theme: 'dark' }));
  hooks.install(file);
  assert.ok(hooks.installed(file));
  hooks.uninstall(file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { theme: 'dark' });
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('iney-backup')).length, 2);
});
