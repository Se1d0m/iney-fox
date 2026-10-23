// Проверка хука на Windows (запускается в GitHub Actions на windows-latest):
// команда должна доставлять событие с кириллицей, ничего не печатать
// и завершаться с кодом 0, даже когда Иней не запущен.
const http = require('http');
const { spawn } = require('child_process');
const assert = require('assert');
const hooks = require('../src/hooks');

const payload = JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'Привет, Иней! ❄', cwd: 'C:\\Проекты\\лиса' });

function runHook(shell) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-Command', hooks.hookCommand('win32')]);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => resolve({ status: null, stdout, stderr: String(err), ms: 0 }));
    const timer = setTimeout(() => child.kill(), 20000);
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr, ms: Date.now() - started });
    });
    child.stdin.end(Buffer.from(payload, 'utf8'));
  });
}

async function main() {
  for (const shell of ['powershell', 'pwsh']) {
    let received = null;
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        received = Buffer.concat(chunks).toString('utf8');
        res.writeHead(204).end();
      });
    });
    await new Promise((ok) => server.listen(hooks.PORT, '127.0.0.1', ok));
    const up = await runHook(shell);
    await new Promise((ok) => server.close(ok));
    console.log(`${shell}, Иней запущен: код ${up.status}, ${up.ms} мс, stdout=${JSON.stringify(up.stdout)}, stderr=${JSON.stringify(up.stderr)}`);
    assert.equal(up.status, 0);
    assert.equal(up.stdout.trim(), '');
    assert.equal(received, payload, `${shell}: событие дошло искажённым: ${received}`);

    const downTimes = [];
    for (let i = 0; i < 3; i++) {
      const down = await runHook(shell);
      console.log(`${shell}, Иней выключен: код ${down.status}, ${down.ms} мс, stdout=${JSON.stringify(down.stdout)}`);
      assert.equal(down.status, 0);
      assert.equal(down.stdout.trim(), '');
      downTimes.push(down.ms);
    }
    const downMedian = downTimes.sort((a, b) => a - b)[1];
    console.log(`${shell}, Н4 при выключенном Инее: медиана ${downMedian} мс`);
    assert.ok(downMedian < 700, `${shell}: при выключенном Инее хук слишком медленный (${downMedian} мс)`);

    // Н4: синхронный хук (Stop, SessionEnd, PermissionRequest) укладывается в 700 мс.
    // Частые события идут в фоне и Claude их не ждёт. Берём медиану трёх запусков с работающим приёмником.
    const timing = http.createServer((req, res) => req.on('data', () => {}).on('end', () => res.writeHead(204).end()));
    await new Promise((ok) => timing.listen(hooks.PORT, '127.0.0.1', ok));
    const times = [];
    for (let i = 0; i < 3; i++) times.push((await runHook(shell)).ms);
    await new Promise((ok) => timing.close(ok));
    const median = times.sort((a, b) => a - b)[1];
    console.log(`${shell}, Н4: запуски ${times.join(', ')} мс, медиана ${median} мс`);
    assert.ok(median < 700, `${shell}: хук слишком медленный (${median} мс)`);
  }
  console.log('Хук работает в обоих PowerShell');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
