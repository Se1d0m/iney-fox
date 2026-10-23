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
  const entry = after.hooks.PreToolUse[0].hooks[0];
  assert.equal(entry.shell, 'powershell');
  assert.match(entry.command, /exit 0$/);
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

test('хуки старой версии считаются устаревшими и обновляются', () => {
  const old = { type: 'command', command: 'curl.exe --data-binary @- http://127.0.0.1:47321/iney/event' };
  const settings = { hooks: { Stop: [{ hooks: [old] }, { hooks: [foreign] }] } };
  assert.ok(hooks.isOutdated(settings, 'win32'));
  assert.ok(!hooks.isOutdated(hooks.addHooks(settings, 'win32'), 'win32'));
  assert.ok(!hooks.isOutdated({}, 'win32'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iney-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(settings));
  assert.ok(hooks.upgrade(file));
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(!hooks.isOutdated(after));
  assert.equal(after.hooks.Stop.length, 2);
  assert.deepEqual(after.hooks.Stop[0].hooks[0], foreign);
  assert.ok(!hooks.upgrade(file));
});
