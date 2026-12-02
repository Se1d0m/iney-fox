// Скрипты окна загружаем так же, как браузер: по очереди, обычными скриптами в одной
// глобальной области. Так ловятся ошибки вроде повторного объявления имени,
// из-за которых окно застревает на «Запускаюсь…».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Sessions } = require('../src/sessions');

function fakeElement(id) {
  const n = {
    id,
    hidden: false,
    textContent: '',
    className: '',
    title: '',
    dataset: {},
    style: {},
    children: [],
    listeners: {},
    offsetHeight: 100,
    append(...xs) {
      n.children.push(...xs);
    },
    replaceChildren(...xs) {
      n.children = xs;
    },
    addEventListener(type, cb) {
      n.listeners[type] = cb;
    },
    click() {
      n.listeners.click?.({ target: n });
    },
    closest: () => null,
    get lastChild() {
      return n.children[n.children.length - 1];
    },
  };
  return n;
}

function loadWindow(archiveItems = []) {
  const els = {};
  const handlers = {};
  const calls = { see: [], resize: [], menu: 0, docListeners: {} };
  const document = {
    body: { dataset: {} },
    addEventListener: (type, cb) => (calls.docListeners[type] = cb),
    getElementById: (id) => (els[id] ??= fakeElement(id)),
    createElement: (tag) => fakeElement(tag),
    querySelectorAll: () => [],
  };
  const iney = {};
  for (const name of ['onStatus', 'onError', 'onSessions', 'onPrefs', 'onShowArchive']) iney[name] = (cb) => (handlers[name] = cb);
  calls.compact = [];
  iney.compact = (on) => calls.compact.push(on);
  iney.connect = iney.hide = () => {};
  iney.onSnowActive = (cb) => { handlers.onSnowActive = cb; };
  iney.ready = () => { calls.snowListenerReady = typeof handlers.onSnowActive === 'function'; };
  iney.see = (id) => calls.see.push(id);
  iney.resize = (h, w) => calls.resize.push([h, w]);
  iney.menu = () => calls.menu++;
  calls.through = [];
  iney.through = (on) => calls.through.push(on);
  iney.archive = async () => archiveItems;
  const context = vm.createContext({ document, window: { iney }, setInterval: () => 0, Date, console });
  context.globalThis = context;
  // Порядок как в index.html.
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  for (const src of scripts) {
    const file = path.join(__dirname, '..', 'src', 'renderer', src);
    if (src === 'app.js') {
      // Звук в тесте не играем, а записываем.
      calls.sounds = [];
      context.IneyCharacter.play = (name) => calls.sounds.push(name);
    }
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  }
  return { els, handlers, calls, document };
}

test('окно слушает SNOW до запроса начального состояния', () => {
  const { calls } = loadWindow();
  assert.equal(calls.snowListenerReady, true);
});

const payload = (s) => ({ overall: s.overall(), characterState: s.characterState(), list: s.cards(), openCount: s.size, archiveCount: 0 });
const parts = (card) => {
  const [top, title, progress, now, meta] = card.children;
  return {
    project: top.children[0].textContent,
    state: top.children[1].textContent,
    title: title.textContent,
    progress: progress.textContent,
    now: now.hidden ? '' : now.textContent,
    time: meta.lastChild,
  };
};

test('прочитанный готовый ответ сохраняет статус и карточку, но убирает позу радости без нового звука', () => {
  const { els, handlers, calls, document } = loadWindow();
  handlers.onStatus({ connected: true });
  const s = new Sessions();
  s.apply({ session_id: 'read', hook_event_name: 'UserPromptSubmit', prompt: 'Проверка' }, 1000);
  handlers.onSessions(payload(s));
  s.apply({ session_id: 'read', hook_event_name: 'Stop', last_assistant_message: 'Всё готово.' }, 2000);
  handlers.onSessions(payload(s));
  assert.equal(els.fox.dataset.pose, 'done');
  assert.deepEqual(calls.sounds, ['done']);
  s.readFinished(4000, 1500, 'claude');
  handlers.onSessions(payload(s));
  assert.equal(els.fox.dataset.pose, 'idle');
  assert.equal(els.status.textContent, 'Готово');
  assert.equal(document.body.dataset.state, 'done');
  assert.equal(els.sessions.children.length, 1);
  assert.equal(parts(els.sessions.children[0]).state, 'Готово');
  assert.deepEqual(calls.sounds, ['done']);
  handlers.onPrefs({ sound: true, compact: true });
  assert.match(els.status.textContent, /Готово/);
  assert.equal(els.fox.dataset.pose, 'idle');
});

test('окно загружается и показывает понятные карточки задач', () => {
  const { els, handlers, calls, document } = loadWindow();
  handlers.onStatus({ connected: true });
  assert.equal(els.status.textContent, 'Спит, жду сессий');
  const s = new Sessions();
  const now = Date.now();
  s.apply({ session_id: 'aaaaaaaa-1', hook_event_name: 'UserPromptSubmit', prompt: 'Сделай презентацию про лис', session_title: 'Презентация про лис', cwd: 'C:\\p\\лиса' }, now);
  s.apply({ session_id: 'aaaaaaaa-1', hook_event_name: 'PreToolUse', tool_name: 'mcp__ccd_turn__update_plan', tool_input: { items: [{ content: 'Собрать факты', status: 'completed' }, { content: 'Нарисовать слайды', status: 'in_progress' }, { content: 'Проверить', status: 'pending' }] } }, now);
  // Вторая задача новее — её карточка сверху.
  s.apply({ session_id: 'bbbbbbbb-2', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Run tests' }, cwd: 'C:\\p\\иней' }, now + 1000);
  handlers.onSessions(payload(s));
  assert.equal(els.status.textContent, 'Ждёт вас');
  assert.equal(document.body.dataset.state, 'waiting');
  const cards = els.sessions.children;
  assert.equal(cards.length, 2);
  const wait = parts(cards[0]);
  assert.equal(wait.project, 'иней');
  assert.equal(wait.progress, 'Разрешить? Команда: Run tests');
  const pres = parts(cards[1]);
  assert.equal(pres.title, 'Презентация про лис');
  assert.equal(pres.state, 'Работает');
  assert.equal(pres.progress, 'Шаг 2 из 3: Нарисовать слайды');
  assert.equal(pres.now, 'Обновляет план', 'под шагом — текущее действие');
  assert.equal(wait.now, '', 'у ждущей задачи второй строки нет');
  assert.ok(calls.resize.length > 0, 'окно подгоняет высоту');
});

test('законченная задача: итог, «за …», щелчок убирает в архив', () => {
  const { els, handlers, calls } = loadWindow();
  handlers.onStatus({ connected: true });
  const s = new Sessions();
  const t0 = Date.now() - 60000;
  s.apply({ session_id: 'cccccccc-3', hook_event_name: 'UserPromptSubmit', prompt: 'Создай файл', cwd: 'C:\\p\\a' }, t0);
  s.apply({ session_id: 'cccccccc-3', hook_event_name: 'Stop', last_assistant_message: 'Файл test.txt создан. Внутри слово «привет».' }, t0 + 17000);
  handlers.onSessions(payload(s));
  const card = els.sessions.children[0];
  const p = parts(card);
  assert.equal(p.state, 'Готово');
  assert.equal(p.progress, 'Файл test.txt создан.');
  assert.equal(p.time.textContent, 'за 17 с');
  assert.equal(p.time.dataset.since, undefined);
  card.click();
  assert.deepEqual(calls.see, ['cccccccc-3']);
});

test('компактный вид: одна строка со статусом, узкое окно, кнопка разворачивает', () => {
  const { els, handlers, calls, document } = loadWindow();
  handlers.onStatus({ connected: true });
  const s = new Sessions();
  const now = Date.now();
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'x', session_title: 'Презентация про лис' }, now);
  s.apply({ session_id: 'a', hook_event_name: 'Stop', last_assistant_message: 'Готово.' }, now + 1000);
  s.apply({ session_id: 'b', hook_event_name: 'UserPromptSubmit', prompt: 'y', session_title: 'Письмо' }, now + 2000);
  handlers.onSessions({ overall: s.overall(), list: s.cards(), openCount: 2, archiveCount: 0 });
  els.compactBtn.click();
  assert.deepEqual(calls.compact, [true], 'кнопка «–» просит свернуть');
  handlers.onPrefs({ sound: true, compact: true, autostart: true });
  assert.equal(document.body.className, 'compact');
  assert.equal(els.status.textContent, 'Принял задачу · Письмо · ещё 1', 'текущая задача, а не «готово» прошлой');
  assert.equal(els.compactBtn.textContent, '▢');
  assert.equal(calls.resize[calls.resize.length - 1][1], 270, 'окно сужается');
  els.compactBtn.click();
  assert.deepEqual(calls.compact, [true, false], 'кнопка «▢» разворачивает');
  handlers.onPrefs({ sound: true, compact: false, autostart: true });
  assert.equal(document.body.className, '');
  assert.equal(calls.resize[calls.resize.length - 1][1], 340);
});

test('правый щелчок по окну открывает меню', () => {
  const { calls } = loadWindow();
  let prevented = false;
  calls.docListeners.contextmenu({ preventDefault: () => (prevented = true) });
  assert.equal(calls.menu, 1);
  assert.ok(prevented, 'стандартное меню браузера не показывается');
});

test('без подключения окно предлагает подключиться', () => {
  const { els, handlers } = loadWindow();
  handlers.onStatus({ connected: false });
  assert.equal(els.setup.hidden, false);
  assert.equal(els.status.textContent, 'Не подключён');
});

test('архив открывается кнопкой и показывает законченные задачи', async () => {
  const items = [
    { sessionId: 's1', project: 'лиса', title: 'Презентация', outcome: 'done', result: 'Готово, 12 слайдов.', resultFull: 'Готово, 12 слайдов.\nФайл: deck.pptx', plan: [{ content: 'Собрать', status: 'completed' }], planDone: '1 из 1', prompt: 'Сделай презентацию', startedAt: 0, endedAt: 120000 },
    { sessionId: 's2', project: 'иней', title: 'Тесты', outcome: 'interrupted', result: 'Прервано: вы нажали «Стоп»', startedAt: 0, endedAt: 5000 },
  ];
  const { els, handlers } = loadWindow(items);
  handlers.onStatus({ connected: true });
  handlers.onSessions({ overall: 'sleeping', list: [], openCount: 0, archiveCount: 2 });
  assert.equal(els.toggleArchive.textContent, 'Архив · 2');
  els.toggleArchive.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(els.archiveView.hidden, false);
  assert.equal(els.now.hidden, true);
  const entries = els.archive.children;
  assert.equal(entries.length, 2);
  assert.match(entries[0].children[1].textContent, /лиса · Готово · .* · за 2 мин 0 с · шагов 1 из 1/);
  assert.match(entries[1].children[1].textContent, /Прервано/);
  entries[0].click();
  assert.match(els.archive.children[0].className, /open/);
  els.toggleArchive.click();
  assert.equal(els.now.hidden, false);
});

test('в архиве видно 3 записи, остальные — по ссылке «Ещё»; в окне не больше 3 карточек', async () => {
  const items = Array.from({ length: 7 }, (_, i) => ({ sessionId: `s${i}`, project: 'p', title: `Задача ${i}`, outcome: 'done', result: 'ок', startedAt: 0, endedAt: 1000 }));
  const { els, handlers } = loadWindow(items);
  handlers.onStatus({ connected: true });
  handlers.onSessions({ overall: 'sleeping', list: [], openCount: 0, archiveCount: 7 });
  els.toggleArchive.click();
  await new Promise((r) => setImmediate(r));
  const kids = els.archive.children;
  assert.equal(kids.length, 4, '3 записи и ссылка');
  assert.equal(kids[3].textContent, 'Ещё 4');
  kids[3].click();
  assert.equal(els.archive.children.length, 7);
  // Вышли из архива и вернулись — снова 3.
  els.toggleArchive.click();
  els.toggleArchive.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(els.archive.children.length, 4);

  const s = new Sessions();
  for (let i = 0; i < 5; i++) s.apply({ session_id: `c${i}`, hook_event_name: 'UserPromptSubmit', prompt: `т${i}` }, Date.now() + i);
  els.toggleArchive.click();
  handlers.onSessions({ overall: s.overall(), list: s.cards(), openCount: 5, archiveCount: 7 });
  const cards = els.sessions.children;
  assert.equal(cards.filter((c) => c.className.includes('session')).length, 3);
  assert.equal(cards[cards.length - 1].textContent, 'и ещё 2');
});

test('лисёнок в окне: поза по самому важному состоянию', () => {
  const { els, handlers } = loadWindow();
  assert.match(els.fox.innerHTML, /class="iney-fox"/, 'рисунок вставлен');
  handlers.onStatus({ connected: true });
  assert.equal(els.fox.dataset.pose, 'sleeping', 'сессий нет — спит');
  const s = new Sessions();
  const now = Date.now();
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'Тест: x' }, now);
  s.apply({ session_id: 'a', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't', tool_input: { command: 'ls' } }, now + 100);
  handlers.onSessions(payload(s));
  assert.equal(els.fox.dataset.pose, 'working');
  s.apply({ session_id: 'b', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm' } }, now + 200);
  handlers.onSessions(payload(s));
  assert.equal(els.fox.dataset.pose, 'waiting', '«ждёт вас» важнее «работает»');
});

test('звук: «ждёт вас» и «готово» звучат один раз, выключатель глушит', () => {
  const { handlers, calls } = loadWindow();
  handlers.onStatus({ connected: true });
  handlers.onPrefs({ sound: true, compact: false });
  const s = new Sessions();
  const now = Date.now();
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'Тест: x' }, now);
  handlers.onSessions(payload(s)); // первое обновление — молчит
  s.apply({ session_id: 'a', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't', tool_input: { command: 'ls' } }, now + 100);
  handlers.onSessions(payload(s));
  assert.deepEqual(calls.sounds, [], 'работа — без звука');
  s.apply({ session_id: 'a', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm' } }, now + 200);
  handlers.onSessions(payload(s));
  handlers.onSessions(payload(s));
  assert.deepEqual(calls.sounds, ['waiting'], 'один раз');
  s.apply({ session_id: 'a', hook_event_name: 'Stop', last_assistant_message: 'Готово.' }, now + 300);
  handlers.onSessions(payload(s));
  assert.deepEqual(calls.sounds, ['waiting', 'done']);
  handlers.onPrefs({ sound: false, compact: false });
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'Тест: y' }, now + 400);
  handlers.onSessions(payload(s));
  s.apply({ session_id: 'a', hook_event_name: 'StopFailure', error: 'x' }, now + 500);
  handlers.onSessions(payload(s));
  assert.deepEqual(calls.sounds, ['waiting', 'done'], 'звук выключен');
});

test('высота окна учитывает лисёнка, в компактном виде его нет', () => {
  const { els, handlers, calls } = loadWindow();
  handlers.onStatus({ connected: true });
  handlers.onPrefs({ sound: true, compact: false });
  const full = calls.resize[calls.resize.length - 1][0];
  assert.equal(full, els.root.offsetHeight + 16 + 100);
  handlers.onPrefs({ sound: true, compact: true });
  assert.equal(calls.resize[calls.resize.length - 1][0], els.root.offsetHeight + 16);
});

test('прозрачные места окна пропускают щелчки, карточка и лисёнок — нет', () => {
  const { calls } = loadWindow();
  const at = (solid) => ({ target: { closest: (sel) => (solid && sel.includes('.card') ? {} : null) } });
  calls.docListeners.mousemove(at(false));
  calls.docListeners.mousemove(at(false));
  calls.docListeners.mousemove(at(true));
  assert.deepEqual(calls.through, [true, false], 'переключается только при смене, без лишних сообщений');
});
