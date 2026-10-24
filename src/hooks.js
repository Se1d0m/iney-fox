// Подключение Инея к Claude Code: добавляем и убираем хуки в ~/.claude/settings.json.
// Наши записи узнаём по адресу MARKER в команде, чужие хуки не трогаем.

const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 47321;
const MARKER = `127.0.0.1:${PORT}/iney/event`;

// События, на которые подписываемся. Для событий инструментов нужен matcher.
const TOOL_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied'];
const OTHER_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'Notification',
  'Stop',
  'StopFailure',
  'SubagentStop',
  'PreCompact',
];

// Эти события Claude Code ждёт синхронно. Остальные идут в фоне ("async": true):
// Claude не ждёт запуска PowerShell (~250 мс), задержка падает до ~4 мс на хук.
// PermissionRequest — чтобы на этапе 4 Иней мог ответить «Разрешить / Отклонить».
// Stop, StopFailure, SessionEnd — редкие и важные: фоновый хук при выходе из сессии
// может не успеть (так теряется Stop в `claude -p`).
const SYNC_EVENTS = new Set(['PermissionRequest', 'Stop', 'StopFailure', 'SessionEnd']);
const ALL_EVENTS = [...TOOL_EVENTS, ...OTHER_EVENTS];

// INEY_CLAUDE_SETTINGS — для тестов: подключать Инея к отдельному файлу настроек,
// не трогая рабочие настройки пользователя.
function settingsPath() {
  if (process.env.INEY_CLAUDE_SETTINGS) return process.env.INEY_CLAUDE_SETTINGS;
  return path.join(os.homedir(), '.claude', 'settings.json');
}

// На Windows хук всегда идёт через PowerShell (поле shell): Git Bash стоит не у всех.
// Команда читает событие из stdin байтами (без порчи кириллицы), отправляет Инею
// и при любой ошибке молча завершается с кодом 0, ничего не печатая:
// Иней не должен мешать Claude Code, даже если он выключен или сломан.
// Подключаемся не дольше 150 мс: к закрытому порту Windows стучится повторно,
// и без этого хук при выключенном Инее висел бы ~2,5 с.
// HTTP-запрос пишем в сокет сами: Invoke-RestMethod грузится ещё ~150 мс.
// Адрес $u нужен и как метка «это хук Инея» (MARKER).
// launch — путь к Iney.exe: если Иней не запущен, хук запускает его сам (Start-Process
// не ждёт окна, хук сразу выходит). Нужно, потому что Windows иногда пропускает
// автозапуск при входе (так было 24.10: запись в Run есть, а Иней не стартовал).
const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;
function winCommand(launch = null) {
  const onClosed = launch
    ? `{ if (Test-Path -LiteralPath ${psQuote(launch)}) { Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; ` +
      `Start-Process -FilePath ${psQuote(launch)} }; exit 0 }`
    : '{ exit 0 }';
  return (
    `try { $u = '${MARKER}'; $c = New-Object Net.Sockets.TcpClient; ` +
    `if (-not $c.ConnectAsync('127.0.0.1', ${PORT}).Wait(150)) ${onClosed}; ` +
    '$i = [Console]::OpenStandardInput(); $m = New-Object IO.MemoryStream; $i.CopyTo($m); $b = $m.ToArray(); ' +
    '$h = [Text.Encoding]::ASCII.GetBytes("POST /iney/event HTTP/1.1`r`nHost: $($u.Split(\'/\')[0])`r`n' +
    'Content-Type: application/json; charset=utf-8`r`nContent-Length: $($b.Length)`r`nConnection: close`r`n`r`n"); ' +
    '$s = $c.GetStream(); $s.WriteTimeout = 2000; $s.Write($h, 0, $h.Length); $s.Write($b, 0, $b.Length); $s.ReadTimeout = 2000; ' +
    '[void]$s.Read((New-Object byte[] 64), 0, 64); $c.Close() } catch {}; exit 0'
  );
}
const WIN_COMMAND = winCommand();

// Эти события запускают Инея, если он не запущен: вы открыли сессию или дали задачу.
const LAUNCH_EVENTS = new Set(['SessionStart', 'UserPromptSubmit']);
let launchExe = null;
// Главный процесс сообщает путь к установленному Iney.exe (или null — не запускать).
function setLaunchExe(exe) {
  launchExe = exe || null;
}

const POSIX_COMMAND =
  `curl -s -o /dev/null -m 2 -X POST -H 'Content-Type: application/json' --data-binary @- 'http://${MARKER}' || true`;

function hookEntry(event, platform = process.platform) {
  const entry =
    platform === 'win32'
      ? { type: 'command', shell: 'powershell', command: winCommand(LAUNCH_EVENTS.has(event) ? launchExe : null), timeout: 5 }
      : { type: 'command', command: POSIX_COMMAND, timeout: 5 };
  if (!SYNC_EVENTS.has(event)) entry.async = true;
  return entry;
}

function hookCommand(platform = process.platform) {
  return hookEntry('Stop', platform).command;
}

function isOurs(group) {
  return Array.isArray(group?.hooks) && group.hooks.some((h) => String(h.command || '').includes(MARKER));
}

function removeHooks(settings) {
  const out = { ...settings };
  if (!out.hooks) return out;
  const hooks = {};
  for (const [event, groups] of Object.entries(out.hooks)) {
    const kept = Array.isArray(groups) ? groups.filter((g) => !isOurs(g)) : groups;
    if (!Array.isArray(kept) || kept.length) hooks[event] = kept;
  }
  if (Object.keys(hooks).length) out.hooks = hooks;
  else delete out.hooks;
  return out;
}

function addHooks(settings, platform = process.platform) {
  const out = removeHooks(settings);
  const hooks = { ...(out.hooks || {}) };
  for (const event of TOOL_EVENTS) {
    hooks[event] = [...(hooks[event] || []), { matcher: '*', hooks: [hookEntry(event, platform)] }];
  }
  for (const event of OTHER_EVENTS) {
    hooks[event] = [...(hooks[event] || []), { hooks: [hookEntry(event, platform)] }];
  }
  out.hooks = hooks;
  return out;
}

function isInstalled(settings) {
  return Object.values(settings?.hooks || {}).some((groups) => Array.isArray(groups) && groups.some(isOurs));
}

// Хуки стоят, но от старой версии Инея (например, curl под Git Bash).
function isOutdated(settings, platform = process.platform) {
  if (!isInstalled(settings)) return false;
  const seen = new Set();
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups.filter(isOurs)) {
      if (!ALL_EVENTS.includes(event) || seen.has(event)) return true;
      const current = JSON.stringify(hookEntry(event, platform));
      for (const h of group.hooks) {
        if (JSON.stringify(h) !== current) return true;
      }
      seen.add(event);
    }
  }
  return seen.size !== ALL_EVENTS.length;
}

// Вызывается при запуске: тихо обновляет хуки старой версии.
function upgrade(file = settingsPath()) {
  try {
    if (isOutdated(readSettings(file))) {
      install(file);
      return true;
    }
  } catch {}
  return false;
}

function readSettings(file = settingsPath()) {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8').trim();
  return text ? JSON.parse(text) : {};
}

function writeSettings(settings, file = settingsPath()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let backup = `${file}.iney-backup-${stamp}`;
    for (let i = 2; fs.existsSync(backup); i++) backup = `${file}.iney-backup-${stamp}-${i}`;
    fs.copyFileSync(file, backup);
  }
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n', 'utf8');
}

function install(file = settingsPath()) {
  writeSettings(addHooks(readSettings(file)), file);
}

function uninstall(file = settingsPath()) {
  const current = readSettings(file);
  if (isInstalled(current)) writeSettings(removeHooks(current), file);
}

function installed(file = settingsPath()) {
  try {
    return isInstalled(readSettings(file));
  } catch {
    return false;
  }
}

module.exports = {
  PORT,
  MARKER,
  ALL_EVENTS,
  SYNC_EVENTS,
  LAUNCH_EVENTS,
  setLaunchExe,
  winCommand,
  settingsPath,
  hookCommand,
  hookEntry,
  isOutdated,
  upgrade,
  addHooks,
  removeHooks,
  isInstalled,
  install,
  uninstall,
  installed,
};
