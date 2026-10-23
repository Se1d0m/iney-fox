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
    children: [],
    append(...xs) {
      n.children.push(...xs);
    },
    replaceChildren(...xs) {
      n.children = xs;
    },
    addEventListener() {},
    get lastChild() {
      return n.children[n.children.length - 1];
    },
  };
  return n;
}

function loadWindow() {
  const els = {};
  const handlers = {};
  const document = {
    body: { dataset: {} },
    getElementById: (id) => (els[id] ??= fakeElement(id)),
    createElement: (tag) => fakeElement(tag),
    querySelectorAll: () => [],
  };
  const iney = {};
  for (const name of ['onEvent', 'onStatus', 'onError', 'onSessions']) iney[name] = (cb) => (handlers[name] = cb);
  iney.connect = iney.hide = iney.ready = () => {};
  const context = vm.createContext({ document, window: { iney }, setInterval: () => 0, Date, console });
  context.globalThis = context;
  // Порядок как в index.html.
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scripts, ['../sessions.js', 'app.js']);
  for (const src of scripts) {
    const file = path.join(__dirname, '..', 'src', 'renderer', src);
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  }
  return { els, handlers, document };
}

test('окно загружается и показывает карточки сессий', () => {
  const { els, handlers, document } = loadWindow();
  handlers.onStatus({ connected: true });
  assert.equal(els.status.textContent, 'Спит, жду сессий Claude Code');
  const s = new Sessions();
  s.apply({ session_id: 'aaaaaaaa-1', hook_event_name: 'PermissionRequest', tool_name: 'Bash', cwd: 'C:\\p\\лиса' }, Date.now());
  s.apply({ session_id: 'bbbbbbbb-2', hook_event_name: 'PreToolUse', tool_name: 'Read', cwd: 'C:\\p\\иней' }, Date.now());
  handlers.onSessions({ overall: s.overall(), list: s.list() });
  assert.equal(els.status.textContent, 'Ждёт вас');
  assert.equal(document.body.dataset.state, 'waiting');
  const cards = els.sessions.children;
  assert.equal(cards.length, 2);
  assert.equal(cards[0].children[0].children[0].textContent, 'лиса');
  assert.equal(cards[0].children[2].children[0].textContent, 'ID aaaaaaaa');
});

test('законченная задача показывает «за …» и не тикает', () => {
  const { els, handlers } = loadWindow();
  handlers.onStatus({ connected: true });
  const s = new Sessions();
  const t0 = Date.now() - 60000;
  s.apply({ session_id: 'cccccccc-3', hook_event_name: 'UserPromptSubmit', cwd: 'C:\\p\\a' }, t0);
  s.apply({ session_id: 'cccccccc-3', hook_event_name: 'Stop' }, t0 + 17000);
  handlers.onSessions({ overall: s.overall(), list: s.list() });
  const time = els.sessions.children[0].children[2].children[1];
  assert.equal(time.textContent, 'за 17 с');
  assert.equal(time.dataset.since, undefined);
});

test('без подключения окно предлагает подключиться', () => {
  const { els, handlers } = loadWindow();
  handlers.onStatus({ connected: false });
  assert.equal(els.setup.hidden, false);
  assert.equal(els.status.textContent, 'Не подключён');
});
