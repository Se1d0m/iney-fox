// Подключение Инея к Claude Code: добавляем и убираем хуки в ~/.claude/settings.json.
// Наши записи узнаём по адресу MARKER в команде, чужие хуки не трогаем.

const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 47321;
const MARKER = `127.0.0.1:${PORT}/iney/event`;

// События, на которые подписываемся. Для событий инструментов нужен matcher.
const TOOL_EVENTS = ['PreToolUse', 'PostToolUse', 'PermissionRequest'];
const OTHER_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'Notification',
  'Stop',
  'SubagentStop',
  'PreCompact',
];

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
const WIN_COMMAND =
  "try { $i = [Console]::OpenStandardInput(); $m = New-Object IO.MemoryStream; $i.CopyTo($m); " +
  `Invoke-RestMethod -Uri 'http://${MARKER}' -Method Post -ContentType 'application/json; charset=utf-8' ` +
  '-Body $m.ToArray() -TimeoutSec 2 | Out-Null } catch {}; exit 0';

const POSIX_COMMAND =
  `curl -s -o /dev/null -m 2 -X POST -H 'Content-Type: application/json' --data-binary @- 'http://${MARKER}' || true`;

function hookEntry(platform = process.platform) {
  if (platform === 'win32') return { type: 'command', shell: 'powershell', command: WIN_COMMAND, timeout: 5 };
  return { type: 'command', command: POSIX_COMMAND, timeout: 5 };
}

function hookCommand(platform = process.platform) {
  return hookEntry(platform).command;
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
  const entry = hookEntry(platform);
  for (const event of TOOL_EVENTS) {
    hooks[event] = [...(hooks[event] || []), { matcher: '*', hooks: [entry] }];
  }
  for (const event of OTHER_EVENTS) {
    hooks[event] = [...(hooks[event] || []), { hooks: [entry] }];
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
  const current = JSON.stringify(hookEntry(platform));
  let count = 0;
  for (const groups of Object.values(settings.hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups.filter(isOurs)) {
      for (const h of group.hooks) {
        if (JSON.stringify(h) !== current) return true;
        count++;
      }
    }
  }
  return count !== TOOL_EVENTS.length + OTHER_EVENTS.length;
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
