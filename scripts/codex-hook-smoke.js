// Real PowerShell transport with isolated HTTP receiver; never edits user settings.
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const hooks = require('../src/codex-hooks');
const { Sessions } = require('../src/sessions');

function run(input) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(hooks.hookScript(), 'utf16le').toString('base64')], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', b => stdout += b);
    child.stderr.on('data', b => stderr += b);
    child.stdin.on('error', () => {});
    child.on('error', reject);
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Hook timeout')); }, 8000);
    child.on('close', code => { clearTimeout(timeout); resolve({ code, stdout, stderr, ms: Date.now() - started }); });
    child.stdin.end(input);
  });
}

async function main() {
  let received;
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', b => body += b);
    req.on('end', () => { received = JSON.parse(body); res.writeHead(204).end(); });
  });
  // Ephemeral port so tests never send fictional tasks to a running Iney.
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  const original = hooks.hookScript;
  hooks.hookScript = () => original().replaceAll('47321', String(port));
  try {
    const payload = { session_id: 'test-codex', turn_id: 'test-turn', hook_event_name: 'UserPromptSubmit', prompt: 'Тест: Иней ❄ 🦊', cwd: 'C:\\Проекты\\лиса' };
    const up = await run(JSON.stringify(payload));
    assert.equal(up.code, 0);
    assert.equal(up.stdout, '');
    assert.equal(up.stderr, '');
    assert.deepEqual(received, { ...payload, iney_provider: 'codex' });
    const sessions = new Sessions();
    sessions.apply(received);
    assert.equal(sessions.get('codex:test-codex').prompt, payload.prompt);
    await new Promise(resolve => server.close(resolve));
    const down = await run(JSON.stringify(payload));
    assert.equal(down.code, 0);
    assert.equal(down.stdout, '');
    assert.equal(down.stderr, '');
    assert.ok(down.ms < 4000, 'closed port exits promptly');
    const invalid = await run('invalid JSON');
    assert.equal(invalid.code, 0);
    assert.equal(invalid.stdout, '');
    console.log(JSON.stringify({ delivered: true, unicode: true, model: true, silentWhenClosed: true, upMs: up.ms, downMs: down.ms }));
  } finally {
    hooks.hookScript = original;
    server.close();
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
