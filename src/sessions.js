// Модель сессий Claude Code: из потока событий хуков получаем для каждой сессии
// папку, ID, состояние, последнее событие и время работы.
// Чистый модуль без Electron, поэтому его легко проверять тестами по записанным журналам.

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
// Сессия занята (идёт инструмент или Claude ждёт ответа) — событий может не быть долго,
// а карточка нужна: вы вернулись через 15 минут, а вопрос всё ещё висит.
const DEFAULT_BUSY_TIMEOUT_MS = 60 * 60 * 1000;

// Состояния из docs/design.md. «Спит» — общее состояние, когда сессий нет.
const STATES = {
  sleeping: 'Спит',
  idle: 'Отдыхает',
  accepted: 'Принял задачу',
  thinking: 'Думает',
  searching: 'Ищет',
  working: 'Работает',
  waiting: 'Ждёт вас',
  done: 'Готово',
  error: 'Ошибка',
};

// Чем меньше число, тем важнее: Иней показывает самое важное состояние.
const PRIORITY = { waiting: 0, done: 1, error: 2, working: 3, searching: 3, thinking: 3, accepted: 3, idle: 4 };

const SEARCH_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'WebSearch', 'WebFetch', 'ToolSearch', 'NotebookRead']);
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);
const WAIT_NOTIFICATIONS = new Set(['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);

function projectName(cwd) {
  if (!cwd) return '?';
  // Сессия приложения Claude без выбранной папки работает во временной папке scratch-workspaces.
  if (/[\\/]scratch-workspaces[\\/]/i.test(cwd)) return 'Без папки';
  const parts = String(cwd).split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || String(cwd);
}

function clip(text, max = 300) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

// Короткое описание того, что инструмент собирается сделать: команда, файл, запрос.
function toolSummary(input) {
  if (!input || typeof input !== 'object') return '';
  const v = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.query ?? input.description;
  return v == null ? '' : clip(v, 200);
}

function questionText(e) {
  const q = e.tool_input?.questions?.[0]?.question;
  if (q) return clip(q);
  if (e.tool_name === 'ExitPlanMode') return 'План готов, нужно ваше одобрение';
  return 'Claude задал вопрос';
}

function eventTime(e, fallback) {
  const t = Date.parse(e?.received_at);
  return Number.isFinite(t) ? t : fallback ?? Date.now();
}

class Sessions {
  constructor({ timeoutMs = DEFAULT_TIMEOUT_MS, busyTimeoutMs = DEFAULT_BUSY_TIMEOUT_MS } = {}) {
    this.timeoutMs = timeoutMs;
    this.busyTimeoutMs = Math.max(busyTimeoutMs, timeoutMs);
    this.map = new Map();
  }

  get(id) {
    return this.map.get(id);
  }

  get size() {
    return this.map.size;
  }

  // Применяет одно событие хука. Возвращает true, если что-то поменялось.
  apply(e, now = eventTime(e)) {
    if (!e || !e.session_id || !e.hook_event_name) return false;
    const name = e.hook_event_name;
    if (name === 'SessionEnd') return this.map.delete(e.session_id);

    let s = this.map.get(e.session_id);
    if (!s) {
      s = {
        id: e.session_id,
        cwd: e.cwd || '',
        project: projectName(e.cwd),
        startedAt: now,
        taskStartedAt: null,
        lastEventAt: now,
        lastEvent: '',
        state: 'idle',
        detail: '',
        promptId: null,
        donePromptId: null,
        finishedTools: new Set(),
        runningTools: new Set(),
      };
      this.map.set(s.id, s);
    }
    if (e.cwd && e.cwd !== s.cwd) {
      s.cwd = e.cwd;
      s.project = projectName(e.cwd);
    }
    s.lastEventAt = Math.max(s.lastEventAt, now);
    s.lastEvent = e.tool_name ? `${name} · ${e.tool_name}` : name;

    // Хуки работают в фоне и могут прийти не по порядку: PostToolUse раньше PreToolUse,
    // события инструментов после Stop. Такие опоздавшие события состояние не меняют.
    const late =
      (e.tool_use_id && name === 'PreToolUse' && s.finishedTools.has(e.tool_use_id)) ||
      (s.donePromptId && e.prompt_id === s.donePromptId && name !== 'Stop' && name !== 'UserPromptSubmit');
    if (late) return true;

    const set = (state, detail = '') => {
      s.state = state;
      s.detail = detail;
    };

    switch (name) {
      case 'SessionStart':
        set('idle');
        break;
      case 'UserPromptSubmit':
        s.promptId = e.prompt_id || null;
        s.donePromptId = null;
        s.taskStartedAt = now;
        s.runningTools.clear();
        set('accepted');
        break;
      case 'PreToolUse':
        if (e.tool_use_id) s.runningTools.add(e.tool_use_id);
        if (QUESTION_TOOLS.has(e.tool_name)) set('waiting', questionText(e));
        else if (SEARCH_TOOLS.has(e.tool_name)) set('searching', toolSummary(e.tool_input));
        else set('working', toolSummary(e.tool_input));
        break;
      case 'PostToolUse':
      case 'PostToolUseFailure':
        if (e.tool_use_id) {
          s.runningTools.delete(e.tool_use_id);
          s.finishedTools.add(e.tool_use_id);
          if (s.finishedTools.size > 500) s.finishedTools.delete(s.finishedTools.values().next().value);
        }
        if (name === 'PostToolUseFailure' && e.is_interrupt) set('error', 'Прервано');
        else set('thinking');
        break;
      case 'PermissionRequest':
        set('waiting', clip(`Разрешить ${e.tool_name || 'действие'}? ${toolSummary(e.tool_input)}`));
        break;
      case 'PermissionDenied':
        set('thinking');
        break;
      case 'Notification':
        if (WAIT_NOTIFICATIONS.has(e.notification_type)) set('waiting', clip(e.message || 'Claude ждёт вас'));
        break;
      case 'PreCompact':
        set('thinking', 'Сжимает контекст');
        break;
      case 'Stop':
        s.donePromptId = e.prompt_id || s.promptId || '?';
        s.runningTools.clear();
        set('done');
        break;
      case 'StopFailure':
        s.donePromptId = e.prompt_id || s.promptId || '?';
        s.runningTools.clear();
        set('error', clip(e.error || 'Ошибка API'));
        break;
      default:
        break;
    }
    return true;
  }

  // Убирает сессии, от которых давно не было событий. Возвращает ID убранных.
  sweep(now = Date.now()) {
    const removed = [];
    for (const [id, s] of this.map) {
      const busy = s.state === 'waiting' || s.runningTools.size > 0;
      if (now - s.lastEventAt >= (busy ? this.busyTimeoutMs : this.timeoutMs)) {
        this.map.delete(id);
        removed.push(id);
      }
    }
    return removed;
  }

  // Сессии для показа: сначала самые важные, при равенстве — самые свежие.
  list(now = Date.now()) {
    return [...this.map.values()]
      .sort((a, b) => PRIORITY[a.state] - PRIORITY[b.state] || b.lastEventAt - a.lastEventAt)
      .map((s) => ({
        id: s.id,
        shortId: s.id.slice(0, 8),
        cwd: s.cwd,
        project: s.project,
        state: s.state,
        stateText: STATES[s.state],
        detail: s.detail,
        lastEvent: s.lastEvent,
        lastEventAt: s.lastEventAt,
        startedAt: s.startedAt,
        taskStartedAt: s.taskStartedAt,
        elapsedMs: now - (s.taskStartedAt ?? s.startedAt),
      }));
  }

  // Общее состояние Инея: самое важное среди сессий, «спит», если сессий нет.
  overall() {
    const top = this.list()[0];
    return top ? top.state : 'sleeping';
  }
}

function formatElapsed(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h} ч ${m} мин`;
  if (m) return `${m} мин ${s} с`;
  return `${s} с`;
}

const api = { Sessions, STATES, PRIORITY, DEFAULT_TIMEOUT_MS, DEFAULT_BUSY_TIMEOUT_MS, projectName, formatElapsed, eventTime };
// Модуль подключается и в Node (главный процесс, тесты), и в окне как обычный скрипт.
if (typeof module === 'object' && module.exports) module.exports = api;
else globalThis.IneySessions = api;
