// Фоновые сессии памяти и рекомендаций Codex тоже присылают UserPromptSubmit.
// Язык запроса и bypassPermissions сами по себе ничего не говорят об источнике.
const os = require('os');
const path = require('path');

function normalized(value) {
  return String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function serviceDirectory(cwd) {
  const dir = normalized(cwd);
  const home = normalized(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'));
  if (dir === `${home}/memories` || dir === `${home}/memories_v2`) return 'memory';
  if (/\/appdata\/local\/openai\/codex\/bin\/[^/]+$/.test(dir)) return 'suggestions';
  return null;
}

function isInternalCodexEvent(event) {
  return event?.iney_provider === 'codex' &&
    event.transcript_path === null &&
    event.permission_mode === 'bypassPermissions' &&
    Boolean(serviceDirectory(event.cwd));
}

// Старый архив не хранит transcript_path и permission_mode. Для разовой очистки
// нужны сразу пространство Codex, служебная папка и известное начало задания.
function isInternalCodexArchiveRecord(record) {
  if (!String(record?.sessionId || '').startsWith('codex:')) return false;
  const directory = serviceDirectory(record.cwd);
  const prompt = String(record.prompt || '').trim();
  if (directory === 'memory') return /^Consolidate the supplied rollout summaries\b/i.test(prompt);
  if (directory !== 'suggestions') return false;
  return /^#\s*Overview\s+Generate 0 to 3 hyperpersonalized suggestions\b/i.test(prompt) ||
    /^You are an expert at upholding safety and compliance standards for Codex ambient suggestions\./i.test(prompt);
}

module.exports = { isInternalCodexEvent, isInternalCodexArchiveRecord };
