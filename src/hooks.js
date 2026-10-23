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

function settingsPath() {
  return path.join(os.homedir(), '.claude', 'settings.json');
}

function hookCommand(platform = process.platform) {
  // curl.exe есть в Windows 10+. Явное .exe нужно, чтобы в Windows PowerShell
  // не сработал одноимённый псевдоним Invoke-WebRequest.
  const curl = platform === 'win32' ? 'curl.exe' : 'curl';
  return `${curl} -s -m 2 -X POST -H "Content-Type: application/json" --data-binary @- http://${MARKER}`;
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
  const entry = { type: 'command', command: hookCommand(platform), timeout: 5 };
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
  addHooks,
  removeHooks,
  isInstalled,
  install,
  uninstall,
  installed,
};
