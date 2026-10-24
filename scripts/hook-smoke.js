// Проверка хука на Windows (запускается в GitHub Actions на windows-latest):
// команда должна доставлять событие с кириллицей, ничего не печатать
// и завершаться с кодом 0, даже когда Иней не запущен.
const http = require('http');
const { spawn } = require('child_process');
const assert = require('assert');
const hooks = require('../src/hooks');

const payload = JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'Привет, Иней! ❄', cwd: 'C:\\Проекты\\лиса' });

// Сколько хук может добавить сверх пустого запуска PowerShell (условие Н4).
// Сам запуск PowerShell на общих машинах CI скачет от 300 до 1000 мс, поэтому
// здесь меряем добавку хука, а итоговые 700 мс — на компьютере пользователя.
const MAX_OVERHEAD_MS = 350;
// При выключенном Инее хук ждёт подключения до 150 мс сверх обычного.
const MAX_OVERHEAD_OFF_MS = MAX_OVERHEAD_MS + 150;

function run(shell, command, input = payload) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-Command', command]);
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
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.from(input, 'utf8'));
  });
}

const runHook = (shell) => run(shell, hooks.hookCommand('win32'));

async function median(times, fn) {
  const ms = [];
  for (let i = 0; i < times; i++) ms.push((await fn()).ms);
  return { median: ms.sort((a, b) => a - b)[Math.floor(times / 2)], all: ms };
}

function listen(onBody) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      onBody?.(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(204).end();
    });
  });
  return new Promise((ok) => server.listen(hooks.PORT, '127.0.0.1', () => ok(server)));
}

const close = (server) => new Promise((ok) => server.close(ok));

async function main() {
  for (const shell of ['powershell', 'pwsh']) {
    let received = null;
    let server = await listen((b) => (received = b));
    const up = await runHook(shell);
    await close(server);
    console.log(`${shell}, Иней запущен: код ${up.status}, ${up.ms} мс, stdout=${JSON.stringify(up.stdout)}, stderr=${JSON.stringify(up.stderr)}`);
    assert.equal(up.status, 0);
    assert.equal(up.stdout.trim(), '');
    assert.equal(received, payload, `${shell}: событие дошло искажённым: ${received}`);

    const down = await runHook(shell);
    console.log(`${shell}, Иней выключен: код ${down.status}, ${down.ms} мс, stdout=${JSON.stringify(down.stdout)}`);
    assert.equal(down.status, 0);
    assert.equal(down.stdout.trim(), '');

    // Н1: Иней завис — соединение принимает, но не читает и не отвечает. Событие крупное (2 МБ),
    // чтобы запись в сокет упёрлась в заполненный буфер. Хук должен сам выйти с кодом 0.
    const hung = http.createServer(() => {});
    await new Promise((ok) => hung.listen(hooks.PORT, '127.0.0.1', ok));
    const big = await run(shell, hooks.hookCommand('win32'), JSON.stringify({ hook_event_name: 'PostToolUse', tool_response: 'x'.repeat(2_000_000) }));
    hung.closeAllConnections();
    await close(hung);
    console.log(`${shell}, Иней завис: код ${big.status}, ${big.ms} мс, stdout=${JSON.stringify(big.stdout)}`);
    assert.equal(big.status, 0);
    assert.equal(big.stdout.trim(), '');
    assert.ok(big.ms < 6000, `${shell}: хук ждал зависший Иней ${big.ms} мс`);

    // З8: Иней не запущен — хук начала сессии запускает его сам (здесь вместо Иней — .cmd, пишущий метку).
    // Запущен — второй раз не запускает.
    {
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iney-launch-'));
      const mark = path.join(dir, 'started.txt');
      const exe = path.join(dir, 'fake iney.cmd');
      fs.writeFileSync(exe, `@echo started>> "${mark}"\r\n`);
      const cmd = hooks.winCommand(exe);
      const t0 = Date.now();
      const r = await run(shell, cmd);
      for (let i = 0; i < 40 && !fs.existsSync(mark); i++) await new Promise((ok) => setTimeout(ok, 100));
      console.log(`${shell}, З8 Иней выключен: код ${r.status}, хук ${r.ms} мс, запущен=${fs.existsSync(mark)} за ${Date.now() - t0} мс`);
      assert.equal(r.status, 0);
      assert.equal(r.stdout.trim(), '');
      assert.ok(fs.existsSync(mark), `${shell}: хук не запустил Инея`);
      fs.unlinkSync(mark);
      const up = await listen();
      const r2 = await run(shell, cmd);
      await close(up);
      await new Promise((ok) => setTimeout(ok, 1000));
      assert.equal(r2.status, 0);
      assert.ok(!fs.existsSync(mark), `${shell}: хук запустил Инея, хотя тот уже работает`);
    }

    // Н4: пустой запуск PowerShell, хук при выключенном и при запущенном Инее.
    const base = await median(5, () => run(shell, 'exit 0'));
    const off = await median(5, () => runHook(shell));
    server = await listen();
    const on = await median(5, () => runHook(shell));
    await close(server);
    console.log(`${shell}, Н4: пустой PowerShell ${base.median} мс [${base.all}], хук при выключенном Инее ${off.median} мс [${off.all}], при запущенном ${on.median} мс [${on.all}]`);
    assert.ok(off.median - base.median < MAX_OVERHEAD_OFF_MS, `${shell}: при выключенном Инее хук добавляет ${off.median - base.median} мс`);
    assert.ok(on.median - base.median < MAX_OVERHEAD_MS, `${shell}: хук добавляет ${on.median - base.median} мс`);
  }
  console.log('Хук работает в обоих PowerShell');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
