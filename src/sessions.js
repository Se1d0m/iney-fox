// Модель сессий Claude Code: из потока событий хуков получаем для каждой сессии
// папку, задачу, шаг плана, состояние, итог и время работы.
// Чистый модуль без Electron, поэтому его легко проверять тестами по записанным журналам.

// В окне этот модуль предоставляет форматирование; поток событий обрабатывает Node.
const isInternalCodexEvent = typeof module === 'object' && module.exports
  ? require('./codex-internal').isInternalCodexEvent : () => false;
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
// Пользователь хочет видеть то, что происходит сейчас: «ждёт вас», потом идущая работа,
// и только потом законченное («готово» прошлой задачи не должно заслонять текущую).
const PRIORITY = { waiting: 0, working: 1, searching: 1, thinking: 1, accepted: 1, done: 2, error: 3, idle: 4 };

// Состояния, в которых задача ещё идёт.
const ACTIVE = new Set(['accepted', 'thinking', 'searching', 'working', 'waiting']);

const SEARCH_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'WebSearch', 'WebFetch', 'ToolSearch', 'NotebookRead']);
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);
const WAIT_NOTIFICATIONS = new Set(['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);
// Инструменты плана: план приложения Claude (вкладка Code) и список задач консольного Claude Code.
const isPlanTool = (name) => name === 'TodoWrite' || /(^|__)update_plan$/.test(String(name || ''));
// Итог хода в приложении Claude: он сам закрывает все шаги плана, но не через update_plan.
const isWrapUp = (name) => /(^|__)wrap_up$/.test(String(name || ''));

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

// Как clip, но сохраняет переносы строк (полный итог в архиве).
function keepLines(text, max) {
  const s = String(text ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

const baseName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';

// Что Claude делает прямо сейчас — по-русски и коротко.
function activityText(tool, input = {}) {
  input = input && typeof input === 'object' ? input : {};
  const file = baseName(input.file_path || input.notebook_path || input.path);
  const desc = clip(input.description, 120);
  switch (tool) {
    case 'Read':
    case 'NotebookRead':
      return file ? `Читает ${file}` : 'Читает файл';
    case 'Write':
      return file ? `Создаёт ${file}` : 'Создаёт файл';
    case 'Edit':
    case 'apply_patch':
    case 'MultiEdit':
    case 'NotebookEdit':
      return file ? `Правит ${file}` : 'Правит файл';
    case 'Grep':
    case 'Glob':
    case 'LS':
      return 'Ищет в файлах';
    case 'WebSearch':
      return input.query ? `Ищет в интернете: ${clip(input.query, 80)}` : 'Ищет в интернете';
    case 'WebFetch': {
      let host = '';
      try {
        host = new URL(input.url).hostname;
      } catch {}
      return host ? `Читает страницу ${host}` : 'Читает страницу';
    }
    case 'Bash':
    case 'exec_command':
    case 'PowerShell':
      return desc ? `Команда: ${desc}` : 'Выполняет команду';
    case 'Agent':
    case 'spawn_agent':
    case 'Task':
      return desc ? `Помощник: ${desc}` : 'Запустил помощника';
    case 'ToolSearch':
      return 'Подбирает инструменты';
    case 'Skill':
      return input.skill ? `Навык: ${input.skill}` : 'Использует навык';
    case 'AskUserQuestion':
    case 'request_user_input':
    case 'request_user_input_async':
      return 'Задаёт вопрос';
    default:
      if (isPlanTool(tool)) return 'Обновляет план';
      if (isWrapUp(tool)) return 'Подводит итог';
      if (tool === 'SendUserFile') return 'Отправляет вам файл';
      // Служебные инструменты приложения Claude (mcp__ccd_…) и серверы с именем-кодом.
      if (/^mcp__ccd_/.test(tool || '')) return 'Работает в приложении Claude';
      if (/^mcp__[0-9a-f]{8}-/.test(tool || '')) return 'Работает с внешним сервисом';
      if (/^mcp__/.test(tool || '')) return `Работает с ${String(tool).split('__')[1] || 'сервисом'}`;
      return tool ? `Инструмент ${tool}` : '';
  }
}

function questionText(e) {
  const q = e.tool_input?.questions?.[0]?.question || e.tool_input?.questions?.[0]?.title;
  if (q) return clip(q);
  if (e.tool_name === 'ExitPlanMode') return 'План готов, нужно ваше одобрение';
  return e.iney_provider === 'codex' ? 'Codex задал вопрос' : 'Claude задал вопрос';
}

function deliveredCodexQuestion(event) {
  if (event.tool_name !== 'request_user_input_async') return '';
  let response = event.tool_response;
  if (typeof response === 'string') {
    try { response = JSON.parse(response); } catch { return ''; }
  }
  const question = event.tool_input?.questions?.[0]?.title;
  return response?.accepted === true && typeof question === 'string' ? clip(question.trim()) : '';
}

// Новый план после вызова инструмента плана. План — массив { content, status }.
function nextPlan(plan, tool, input) {
  input = input || {};
  if (isPlanTool(tool) && Array.isArray(input.plan)) {
    return input.plan.map(t => ({ content: clip(t.step, 160), status: t.status || 'pending' }));
  }
  if (tool === 'TodoWrite' && Array.isArray(input.todos)) {
    return input.todos.map((t) => ({
      content: clip(t.status === 'in_progress' ? t.activeForm || t.content : t.content, 160),
      status: t.status,
    }));
  }
  let items = Array.isArray(input.items)
    ? input.items.map((t) => ({ content: clip(t.content, 160), status: t.status || 'pending' }))
    : (plan || []).map((t) => ({ ...t }));
  if (!items.length) return plan;
  if (input.advance) {
    const cur = items.findIndex((t) => t.status === 'in_progress');
    if (cur >= 0) items[cur].status = 'completed';
    const next = items.findIndex((t, i) => i > cur && t.status === 'pending');
    if (next >= 0) items[next].status = 'in_progress';
  }
  for (const n of Array.isArray(input.done) ? input.done : []) if (items[n - 1]) items[n - 1].status = 'completed';
  if (Number.isInteger(input.start) && items[input.start - 1]) {
    for (const t of items) if (t.status === 'in_progress') t.status = 'pending';
    items[input.start - 1].status = 'in_progress';
  }
  return items;
}

// Текущий шаг плана: { index, total, text } или null.
function planStep(plan) {
  if (!plan || !plan.length) return null;
  const total = plan.length;
  const done = plan.filter((t) => t.status === 'completed').length;
  const cur = plan.findIndex((t) => t.status === 'in_progress');
  if (cur >= 0) return { index: cur + 1, total, done, text: plan[cur].content };
  if (done === total) return { index: total, total, done, text: 'Все шаги выполнены' };
  return null;
}

// Итог ответа Claude: первая содержательная фраза без разметки.
function summarize(message, max = 160) {
  const text = String(message || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s#>*\-\d.)]+/, '').replace(/[*_`]/g, '').trim())
    .find((l) => l.length > 0);
  if (!text) return '';
  const sentence = text.match(/^.+?[.!?…](\s|$)/);
  return clip(sentence && sentence[0].length >= 20 ? sentence[0] : text, max);
}

// Настоящий запрос пользователя, а не служебное сообщение (<task-notification>, <system-reminder>).
const realPrompt = (p) => (typeof p === 'string' && p.trim() && !p.trim().startsWith('<') ? p.trim() : '');

// Задание, которое одна сессия передала другой, начинается со служебной вводной
// «Background (from the session that started this one): …», а сама задача — после «Task:».
function taskText(prompt) {
  const p = String(prompt || '');
  if (!/^Background \(/.test(p)) return p;
  const m = p.match(/\n\s*Task:\s*\n([\s\S]*)$/);
  if (m) return m[1].trim();
  const i = p.indexOf('\n\n');
  // Одна вводная без самой задачи (например, обрезанный «last-prompt») — показывать нечего.
  return i >= 0 ? p.slice(i + 2).trim() : '';
}

// Название сессии из файла переписки: приложение пишет его туда чуть позже начала задачи.
function transcriptTitle(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l.includes('"custom-title"') && !l.includes('"agent-name"')) continue;
    try {
      const j = JSON.parse(l);
      const t = j.type === 'custom-title' ? j.customTitle : j.type === 'agent-name' ? j.agentName : '';
      if (t && String(t).trim()) return clip(t, 100);
    } catch {}
  }
  return '';
}

function eventTime(e, fallback) {
  const t = Date.parse(e?.received_at);
  return Number.isFinite(t) ? t : fallback ?? Date.now();
}

class Sessions {
  // onFinish(record) — задача закончилась (готово, ошибка, прервано, сессия закрыта): запись для архива.
  constructor({ timeoutMs = DEFAULT_TIMEOUT_MS, busyTimeoutMs = DEFAULT_BUSY_TIMEOUT_MS, onFinish = null } = {}) {
    this.timeoutMs = timeoutMs;
    this.busyTimeoutMs = Math.max(busyTimeoutMs, timeoutMs);
    this.onFinish = onFinish;
    this.map = new Map();
    this.internalCodexSessions = new Set();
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
    if (e.iney_provider === 'codex') {
      // Фильтруем до создания карточки, плана, звука и записи в архив.
      // Запоминаем ID: у SessionEnd и поздних событий могут отсутствовать признаки.
      if (e.transcript_path) this.internalCodexSessions.delete(e.session_id);
      if (isInternalCodexEvent(e) || this.internalCodexSessions.has(e.session_id)) {
        this.internalCodexSessions.add(e.session_id);
        if (this.internalCodexSessions.size > 512) this.internalCodexSessions.delete(this.internalCodexSessions.values().next().value);
        return this.map.delete(`codex:${e.session_id}`);
      }
      // Codex has turn_id instead of prompt_id. Namespacing also keeps archives independent.
      e = { ...e, session_id: `codex:${e.session_id}`, prompt_id: e.turn_id || e.prompt_id, transcript_path: null };
      if (e.agent_id) return false; // subagent completion must not finish the parent task
      // Codex invokes this hook before routing approval to the user, a hook or auto-review.
      // There is no indication here that the chat actually shows a button.
      if (e.hook_event_name === 'PermissionRequest') return false;
    }
    const name = e.hook_event_name;
    if (name === 'SessionEnd') {
      const s = this.map.get(e.session_id);
      if (!s) return false;
      if (s.taskStartedAt != null && s.taskEndedAt == null) {
        s.state = 'error';
        s.result = 'Сессию закрыли, не дождавшись конца';
        this.finishTask(s, now, null, 'ended');
      }
      return this.map.delete(e.session_id);
    }

    let s = this.map.get(e.session_id);
    if (!s) {
      s = {
        id: e.session_id,
        provider: e.iney_provider || 'claude',
        cwd: e.cwd || '',
        project: projectName(e.cwd),
        startedAt: now,
        taskStartedAt: null,
        taskEndedAt: null,
        transcriptPath: '',
        lastEventAt: now,
        lastEvent: '',
        state: 'idle',
        detail: '',
        codexQuestion: '',
        title: '',
        prompt: '',
        plan: null,
        activity: '',
        result: '',
        resultFull: '',
        outcome: null,
        seen: true,
        read: false,
        interrupted: false,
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
    if (e.transcript_path) s.transcriptPath = e.transcript_path;
    // Название сессии придумывает приложение Claude, оно точнее всего описывает задачу.
    if (typeof e.session_title === 'string' && e.session_title.trim()) {
      s.title = clip(e.session_title, 100);
      s.titleFromPrompt = false;
    }
    s.lastEventAt = Math.max(s.lastEventAt, now);
    s.lastEvent = e.tool_name ? `${name} · ${e.tool_name}` : name;

    // Хуки работают в фоне и могут прийти не по порядку: PostToolUse раньше PreToolUse,
    // события инструментов после Stop. Такие опоздавшие события состояние не меняют.
    const late =
      (e.iney_provider === 'codex' && name !== 'UserPromptSubmit' && e.prompt_id &&
        ((s.promptId && e.prompt_id !== s.promptId) || s.donePromptId === e.prompt_id)) ||
      (e.tool_use_id && name === 'PreToolUse' && s.finishedTools.has(e.tool_use_id)) ||
      (s.donePromptId && e.prompt_id === s.donePromptId && name !== 'Stop' && name !== 'UserPromptSubmit');
    if (late) return true;

    const set = (state, detail = '') => {
      s.state = state;
      s.detail = detail;
      s.interrupted = false;
    };
    // Иней запустили посреди задачи: начала не видели, считаем, что задача идёт с этой минуты.
    const ensureTask = () => {
      if (s.taskStartedAt != null && s.taskEndedAt == null) return;
      if (s.taskEndedAt != null && name !== 'PreToolUse' && name !== 'PermissionRequest' && name !== 'Notification') return;
      s.taskStartedAt = now;
      s.taskEndedAt = null;
      s.outcome = null;
      s.result = '';
      s.seen = false;
      s.read = false;
    };
    if (['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Stop', 'StopFailure'].includes(name)) ensureTask();
    if (name === 'Notification' && WAIT_NOTIFICATIONS.has(e.notification_type)) ensureTask();

    switch (name) {
      case 'SessionStart':
        set('idle');
        break;
      case 'UserPromptSubmit': {
        // An answer to the question also arrives as UserPromptSubmit from the desktop.
        s.codexQuestion = '';
        const prompt = realPrompt(e.prompt);
        if (prompt) {
          // Новая задача от вас: старый план и итог больше не относятся к делу.
          s.prompt = clip(taskText(prompt), 500);
          if (!s.title || (s.provider === 'codex' && s.titleFromPrompt)) {
            // Временное название из запроса — до настоящего названия сессии.
            s.title = clip(taskText(prompt) || 'Задача от другой сессии', 100);
            s.titleFromPrompt = true;
          }
          s.plan = null;
        }
        s.promptId = e.prompt_id || null;
        s.donePromptId = null;
        s.taskStartedAt = now;
        s.taskEndedAt = null;
        s.result = '';
        s.resultFull = '';
        s.outcome = null;
        s.activity = '';
        s.seen = false;
        s.read = false;
        s.runningTools.clear();
        set('accepted');
        break;
      }
      case 'PreToolUse':
        if (e.tool_use_id) s.runningTools.add(e.tool_use_id);
        if (isPlanTool(e.tool_name)) s.plan = nextPlan(s.plan, e.tool_name, e.tool_input);
        if (isWrapUp(e.tool_name) && s.plan) s.plan = s.plan.map((t) => ({ ...t, status: 'completed' }));
        s.activity = activityText(e.tool_name, e.tool_input);
        if (QUESTION_TOOLS.has(e.tool_name)) set('waiting', questionText(e));
        else if (SEARCH_TOOLS.has(e.tool_name)) set('searching');
        else set('working');
        break;
      case 'PostToolUse':
      case 'PostToolUseFailure': {
        if (e.tool_use_id) {
          s.runningTools.delete(e.tool_use_id);
          s.finishedTools.add(e.tool_use_id);
          if (s.finishedTools.size > 500) s.finishedTools.delete(s.finishedTools.values().next().value);
        }
        if (name === 'PostToolUseFailure' && e.is_interrupt) this.interrupt(s.id, now);
        else if (s.provider === 'codex' || e.tool_name !== 'request_user_input_async') set('thinking');
        if (s.provider === 'codex' && name === 'PostToolUse' && s.taskEndedAt == null) {
          const question = deliveredCodexQuestion(e);
          if (question) s.codexQuestion = question;
        }
        break;
      }
      case 'PermissionRequest':
        // В приложении Claude вопрос AskUserQuestion тоже приходит как PermissionRequest.
        if (QUESTION_TOOLS.has(e.tool_name)) set('waiting', questionText(e));
        else set('waiting', clip(`Разрешить? ${activityText(e.tool_name, e.tool_input)}`));
        break;
      case 'PermissionDenied':
        set('thinking');
        break;
      case 'Notification':
        // Через ~6 с после запроса разрешения приходит английское уведомление о том же —
        // если уже ждём ответа, оставляем русскую подпись из PermissionRequest.
        if (s.provider !== 'codex' && WAIT_NOTIFICATIONS.has(e.notification_type) && !(s.state === 'waiting' && s.detail)) set('waiting', clip(e.message || 'Claude ждёт вас'));
        break;
      case 'PreCompact':
        s.activity = 'Сжимает контекст';
        set('thinking');
        break;
      case 'PostCompact':
        s.activity = '';
        set('thinking');
        break;
      case 'Interrupt':
        this.interrupt(s.id, now);
        break;
      case 'Stop':
        s.resultFull = keepLines(e.last_assistant_message, 2000);
        s.result = summarize(e.last_assistant_message);
        set('done');
        this.finishTask(s, now, e.prompt_id, 'done');
        break;
      case 'StopFailure':
        set('error', clip(e.error || 'Ошибка API'));
        s.result = `Ошибка: ${clip(e.error || 'API', 80)}`;
        this.finishTask(s, now, e.prompt_id, 'error');
        break;
      default:
        break;
    }
    return true;
  }

  // Задача закончилась: время работы замирает, опоздавшие события этой задачи не учитываются,
  // запись уходит в архив.
  finishTask(s, now, promptId, outcome) {
    s.codexQuestion = '';
    s.donePromptId = promptId || s.promptId || '?';
    s.runningTools.clear();
    const wasRunning = s.taskStartedAt != null && s.taskEndedAt == null;
    if (wasRunning) s.taskEndedAt = Math.max(now, s.taskStartedAt);
    s.outcome = outcome;
    if (wasRunning && this.onFinish) this.onFinish(this.record(s));
  }

  // Запись архива о законченной задаче.
  record(s) {
    const step = planStep(s.plan);
    return {
      sessionId: s.id,
      project: s.project,
      cwd: s.cwd,
      title: s.title || 'Без названия',
      prompt: s.prompt,
      outcome: s.outcome,
      result: s.result,
      resultFull: s.resultFull,
      plan: s.plan ? s.plan.map((t) => ({ ...t })) : null,
      planDone: step ? `${step.done} из ${step.total}` : '',
      startedAt: s.taskStartedAt,
      endedAt: s.taskEndedAt,
    };
  }

  // Сессии в работе, у которых стоит проверить файл переписки на прерывание:
  // «Стоп» в приложении Claude не присылает ни одного события хука.
  activeTranscripts() {
    return [...this.map.values()]
      .filter((s) => s.transcriptPath && ACTIVE.has(s.state) && s.taskStartedAt != null && s.taskEndedAt == null)
      .map((s) => ({ id: s.id, path: s.transcriptPath, since: s.taskStartedAt }));
  }

  // Вы нажали «Стоп»: задача прервана.
  interrupt(id, at = Date.now()) {
    const s = this.map.get(id);
    if (!s || !ACTIVE.has(s.state)) return false;
    s.state = 'error';
    s.interrupted = true;
    s.detail = 'Вы нажали «Стоп»';
    s.result = 'Прервано: вы нажали «Стоп»';
    s.lastEvent = 'Прервано';
    s.lastEventAt = Math.max(s.lastEventAt, at);
    this.finishTask(s, at, s.promptId, 'interrupted');
    return true;
  }

  // Сессии, которые Иней видит впервые и ещё не дополнил из файла переписки.
  pendingRecovery() {
    return [...this.map.values()].filter((s) => s.transcriptPath && !s.recovered).map((s) => ({ id: s.id, path: s.transcriptPath }));
  }

  // Дополняет сессию тем, что нашлось в файле переписки; то, что уже пришло событиями, не трогает.
  recover(id, info) {
    const s = this.map.get(id);
    if (!s || s.recovered) return false;
    s.recovered = true;
    let changed = false;
    if (info?.title && (!s.title || s.titleFromPrompt)) (s.title = info.title), (s.titleFromPrompt = false), (changed = true);
    if (info?.prompt && !s.prompt) (s.prompt = info.prompt), (changed = true);
    if (info?.plan && !s.plan && s.taskEndedAt == null) (s.plan = info.plan), (changed = true);
    return changed;
  }

  // Пока название взято из запроса, ищем настоящее в конце файла переписки.
  refreshTitle(id, lines) {
    const s = this.map.get(id);
    if (!s || (s.title && !s.titleFromPrompt)) return false;
    const t = transcriptTitle(lines);
    if (!t || t === s.title) return false;
    s.title = t;
    s.titleFromPrompt = false;
    return true;
  }

  // Вы посмотрели законченную задачу: карточка уходит из окна (запись уже в архиве).
  see(id) {
    const s = this.map.get(id);
    if (!s || s.seen || s.taskEndedAt == null) return false;
    s.seen = true;
    return true;
  }

  // Вы читаете ответы в окне Claude: законченные не меньше minAgeMs назад задачи считаются
  // просмотренными. Возвращает ID таких сессий.
  seeFinished(now = Date.now(), minAgeMs = 0, provider = null) {
    const seen = [];
    for (const s of this.map.values()) {
      if ((provider && s.provider !== provider) || s.seen || s.taskEndedAt == null || now - s.taskEndedAt < minAgeMs) continue;
      s.seen = true;
      seen.push(s.id);
    }
    return seen;
  }

  // Прочитано — только конец праздничной анимации. Карточка и «Готово» остаются;
  // убрать карточку в архив по-прежнему можно явным щелчком (see).
  readFinished(now = Date.now(), minAgeMs = 0, provider = null) {
    const ids = [];
    for (const s of this.map.values()) {
      if ((provider && s.provider !== provider) || s.seen || s.read || s.state !== 'done' ||
        s.taskEndedAt == null || now - s.taskEndedAt < minAgeMs) continue;
      s.read = true;
      ids.push(s.id);
    }
    return ids;
  }

  // Убирает сессии, от которых давно не было событий. Возвращает ID убранных.
  sweep(now = Date.now()) {
    const removed = [];
    for (const [id, s] of this.map) {
      const busy = s.state === 'waiting' || s.codexQuestion || s.runningTools.size > 0;
      if (now - s.lastEventAt >= (busy ? this.busyTimeoutMs : this.timeoutMs)) {
        if (s.taskStartedAt != null && s.taskEndedAt == null) {
          s.result = 'Нет вестей от сессии';
          this.finishTask(s, now, null, 'lost');
        }
        this.map.delete(id);
        removed.push(id);
      }
    }
    return removed;
  }

  // Карточка в окне: задача идёт или закончилась, но вы её ещё не посмотрели.
  isCard(s) {
    return (s.taskStartedAt != null && s.taskEndedAt == null) || (s.taskEndedAt != null && !s.seen);
  }

  // Все сессии для показа: новая задача сверху, старые ниже (так попросил пользователь).
  // Порядок не прыгает от каждого события: место карточки меняется, только когда начинается новая задача.
  list(now = Date.now()) {
    const since = (s) => s.taskStartedAt ?? s.startedAt;
    return [...this.map.values()]
      .sort((a, b) => since(b) - since(a) || b.startedAt - a.startedAt)
      .map((s) => {
        const step = planStep(s.plan);
        const running = s.taskStartedAt != null && s.taskEndedAt == null;
        const state = running && s.codexQuestion ? 'waiting' : s.state;
        const detail = running && s.codexQuestion ? s.codexQuestion : s.detail;
        return {
          id: s.id,
          shortId: s.id.slice(0, 8),
          cwd: s.cwd,
          project: s.project,
          state,
          read: s.read,
          // Прерывание — то же состояние «ошибка» для лисёнка, но подпись честнее.
          stateText: s.interrupted ? 'Прервано' : STATES[state],
          card: this.isCard(s),
          title: s.title || (s.taskStartedAt != null ? 'Задача' : 'Новая сессия'),
          prompt: s.prompt,
          step,
          // Строка о ходе работы: вопрос, итог, шаг плана или текущее действие.
          progress: state === 'waiting' ? detail : !running && s.result ? s.result : step ? `Шаг ${step.index} из ${step.total}: ${step.text}` : s.activity || STATES[state],
          activity: s.activity,
          // Вторая строка под шагом плана: что Claude делает прямо сейчас — чтобы карточка
          // не выглядела застывшей, пока шаг плана долго не меняется.
          now: running && step && state !== 'waiting' && s.activity ? s.activity : '',
          detail,
          result: s.result,
          lastEvent: s.lastEvent,
          lastEventAt: s.lastEventAt,
          startedAt: s.startedAt,
          taskStartedAt: s.taskStartedAt,
          taskEndedAt: s.taskEndedAt,
          // Время текущей задачи: идёт, пока задача не закончилась, потом замирает.
          // Без задачи (только открыли сессию) времени нет.
          elapsedMs: s.taskStartedAt == null ? null : (s.taskEndedAt ?? now) - s.taskStartedAt,
          running,
        };
      });
  }

  // Карточки для окна.
  cards(now = Date.now()) {
    return this.list(now).filter((s) => s.card);
  }

  // Общее состояние Инея: самое важное среди карточек; «отдыхает», если сессии открыты,
  // но все задачи просмотрены; «спит», если сессий нет.
  // Порядок карточек тут не важен: берём самое важное состояние («ждёт вас» → «готово» → «работает»).
  overall() {
    const top = this.cards().sort((a, b) => PRIORITY[a.state] - PRIORITY[b.state])[0];
    if (top) return top.state;
    return this.map.size ? 'idle' : 'sleeping';
  }

  characterState() {
    const states = this.cards().map(s => s.state === 'done' && s.read ? 'idle' : s.state);
    return states.sort((a, b) => PRIORITY[a] - PRIORITY[b])[0] || (this.map.size ? 'idle' : 'sleeping');
  }
}

// Текст сообщения пользователя из файла переписки, если это настоящий запрос (не служебный, не ответ инструмента).
function userText(j) {
  if (j.type !== 'user') return '';
  const c = j.message?.content;
  const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((p) => p?.type === 'text').map((p) => p.text) : [];
  // Служебные вставки (<system-reminder> и т. п.) бывают первой частью сообщения — ищем настоящую.
  const t = parts.find((x) => typeof x === 'string' && x.trim() && !x.trim().startsWith('<') && !x.startsWith(INTERRUPT_MARK));
  return t ? t.trim() : '';
}

// Иней увидел сессию впервые (запустили посреди работы): достаём из конца файла переписки
// название сессии, последний запрос и план текущей задачи.
function recoverFromTranscript(lines) {
  const out = { title: '', prompt: '', plan: null };
  const parsed = [];
  for (const l of lines) {
    try {
      parsed.push(JSON.parse(l));
    } catch {}
  }
  let lastPrompt = -1;
  let savedPrompt = '';
  parsed.forEach((j, i) => {
    // Файл переписки бывает больше прочитанного конца, и само сообщение с запросом туда не попадает;
    // приложение регулярно дописывает «last-prompt» — запасной вариант.
    if (j.type === 'last-prompt' && typeof j.lastPrompt === 'string') savedPrompt = j.lastPrompt;
    if (j.type === 'custom-title' && j.customTitle) out.title = clip(j.customTitle, 100);
    else if (j.type === 'agent-name' && j.agentName && !out.title) out.title = clip(j.agentName, 100);
    const t = userText(j);
    if (t) {
      lastPrompt = i;
      out.prompt = clip(taskText(t), 500);
    }
  });
  if (!out.prompt && savedPrompt && realPrompt(savedPrompt)) out.prompt = clip(taskText(savedPrompt), 500);
  if (out.prompt === '…') out.prompt = '';
  // План — только из вызовов после последнего запроса: старый план к текущей задаче не относится.
  for (const j of parsed.slice(lastPrompt + 1)) {
    if (j.type !== 'assistant' || !Array.isArray(j.message?.content)) continue;
    for (const p of j.message.content) {
      if (p?.type === 'tool_use' && isPlanTool(p.name)) out.plan = nextPlan(out.plan, p.name, p.input);
    }
  }
  return out;
}

// Ищет в конце файла переписки (строки JSONL) отметку прерывания, сделанную не раньше since.
// Возвращает её время или null.
const INTERRUPT_MARK = '[Request interrupted by user';
function findInterrupt(lines, since) {
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 50; i--) {
    let j;
    try {
      j = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    const at = Date.parse(j.timestamp);
    if (Number.isFinite(at) && at < since) return null;
    if (j.type !== 'user') continue;
    const c = j.message?.content;
    const texts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.map((p) => (typeof p?.text === 'string' ? p.text : '')) : [];
    if (texts.some((t) => t.startsWith(INTERRUPT_MARK))) return Number.isFinite(at) ? at : since;
    // Обычное сообщение пользователя после since — значит, это уже новая задача, прерывания нет.
    if (texts.some((t) => t && !t.startsWith('<'))) return null;
  }
  return null;
}

// Число по-русски: 1 задача, 2 задачи, 5 задач.
function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} ${one}`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}

// Подсказка у значка в трее: что происходит, одной строкой.
function summaryLine(cards, openCount = 0) {
  if (!cards.length) return openCount ? 'Иней: все задачи просмотрены' : 'Иней: спит, сессий нет';
  const count = (st) => cards.filter((c) => (Array.isArray(st) ? st.includes(c.state) : c.state === st)).length;
  const parts = [plural(cards.length, 'задача', 'задачи', 'задач')];
  const wait = count('waiting');
  const done = count('done');
  if (wait) parts.push(`${wait} ждёт вас`);
  if (done) parts.push(`${done} ${done % 10 === 1 && done % 100 !== 11 ? 'готова' : 'готовы'}`);
  return `Иней: ${parts.join(', ')}`;
}

// Одна строка для компактного вида: самое важное состояние и чья это задача.
function compactLine(cards, openCount = 0) {
  if (!cards.length) return openCount ? 'Всё просмотрено' : 'Спит';
  const top = [...cards].sort((a, b) => PRIORITY[a.state] - PRIORITY[b.state])[0];
  const more = cards.length > 1 ? ` · ещё ${cards.length - 1}` : '';
  return `${top.stateText} · ${top.title}${more}`;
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

const api = {
  Sessions,
  STATES,
  PRIORITY,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_BUSY_TIMEOUT_MS,
  findInterrupt,
  recoverFromTranscript,
  transcriptTitle,
  taskText,
  nextPlan,
  planStep,
  summarize,
  activityText,
  projectName,
  summaryLine,
  compactLine,
  plural,
  formatElapsed,
  eventTime,
};
// Модуль подключается и в Node (главный процесс, тесты), и в окне как обычный скрипт.
if (typeof module === 'object' && module.exports) module.exports = api;
else globalThis.IneySessions = api;
