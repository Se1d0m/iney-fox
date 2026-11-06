// Codex lifecycle hooks. Separate file and connection from Claude Code.
const fs = require('fs');
const os = require('os');
const path = require('path');
const claude = require('./hooks');
const MARKER = claude.MARKER;
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'PreCompact', 'PostCompact', 'Stop', 'Interrupt', 'SessionEnd'];

function settingsPath() {
  return process.env.INEY_CODEX_HOOKS || path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'hooks.json');
}

function hookScript() {
  // Preserve UTF-8; explicitly identify the producer before sending to the shared server.
  return "$ProgressPreference = 'SilentlyContinue'; $ErrorActionPreference = 'Stop'; " + claude.winCommand().replace('$b = $m.ToArray(); ',
    "$e = [Text.Encoding]::UTF8.GetString($m.ToArray()) | ConvertFrom-Json; " +
    "$e | Add-Member -NotePropertyName iney_provider -NotePropertyValue codex -Force; " +
    "$b = [Text.Encoding]::UTF8.GetBytes(($e | ConvertTo-Json -Depth 100 -Compress)); ");
}

function hookEntry() {
  // Synchronous delivery keeps prompt/tool/Stop order deterministic. No stdout and no decisions.
  const encoded = Buffer.from(hookScript(), 'utf16le').toString('base64');
  return { type: 'command', command: `powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${encoded}`, timeout: 3 };
}

function isOurs(h) {
  const command = String(h?.command || '');
  const encoded = command.match(/-EncodedCommand\s+([A-Za-z0-9+/=]+)/i);
  const script = encoded ? Buffer.from(encoded[1], 'base64').toString('utf16le') : command;
  return script.includes(MARKER) && script.includes('iney_provider');
}

function removeHooks(settings) {
  const out = { ...settings };
  if (!out.hooks) return out;
  out.hooks = {};
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) throw new Error(`Неверный формат hooks.${event}`);
    const kept = groups.map(g => ({ ...g, hooks: g.hooks.filter(h => !isOurs(h)) })).filter(g => g.hooks.length);
    if (kept.length) out.hooks[event] = kept;
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  return out;
}

function addHooks(settings) {
  const out = removeHooks(settings);
  out.hooks = { ...out.hooks };
  for (const event of EVENTS) out.hooks[event] = [...(out.hooks[event] || []), { hooks: [hookEntry()] }];
  return out;
}

function read(file) {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
  const value = text ? JSON.parse(text) : {};
  if (!value || Array.isArray(value) || typeof value !== 'object' || (value.hooks && (Array.isArray(value.hooks) || typeof value.hooks !== 'object'))) throw new Error('Неверный формат hooks.json');
  return value;
}

function write(file, settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) {
    let backup = `${file}.iney-backup-${Date.now()}`;
    while (fs.existsSync(backup)) backup += '-1';
    fs.copyFileSync(file, backup);
  }
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n', 'utf8');
}
function installed(file = settingsPath()) {
  try { return Object.values(read(file).hooks || {}).some(groups => groups.some(g => g.hooks.some(isOurs))); } catch { return false; }
}
function install(file = settingsPath()) { write(file, addHooks(read(file))); }
function uninstall(file = settingsPath()) { if (installed(file)) write(file, removeHooks(read(file))); }
module.exports = { EVENTS, hookScript, hookEntry, settingsPath, addHooks, removeHooks, installed, install, uninstall };
