// Этап 1: карточки сессий текстом. Лисёнок и анимации появятся на этапах 2–3.

// sessions.js подключён обычным скриптом, его имена уже в общей области окна:
// берём их через IneySessions, не объявляя повторно.
const $ = (id) => document.getElementById(id);
const ui = globalThis.IneySessions;
const MAX_CARDS = 3;

let connected = false;
let current = { overall: 'sleeping', list: [] };

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function elapsedText(s) {
  if (s.taskStartedAt == null) return '';
  if (s.running) return ui.formatElapsed(Date.now() - s.taskStartedAt);
  return `за ${ui.formatElapsed(s.taskEndedAt - s.taskStartedAt)}`;
}

function render() {
  const { overall, list } = current;
  $('status').textContent = !connected
    ? 'Не подключён'
    : list.length
      ? ui.STATES[overall]
      : 'Спит, жду сессий Claude Code';
  document.body.dataset.state = overall;

  const box = $('sessions');
  box.replaceChildren();
  for (const s of list.slice(0, MAX_CARDS)) {
    const card = el('div', `session ${s.state}`);
    card.dataset.id = s.id;
    const top = el('div', 'row');
    top.append(el('span', 'project', s.project), el('span', 'state', s.stateText));
    const detail = el('div', 'detail', s.detail || s.lastEvent);
    const meta = el('div', 'meta');
    const time = el('span', 'elapsed', elapsedText(s));
    // Тикает только идущая задача; законченная показывает, сколько заняла.
    if (s.running) time.dataset.since = s.taskStartedAt;
    meta.append(el('span', '', `ID ${s.shortId}`), time);
    card.title = `${s.cwd}\n${s.lastEvent}`;
    card.append(top, detail, meta);
    box.append(card);
  }
  if (list.length > MAX_CARDS) box.append(el('div', 'more', `и ещё ${list.length - MAX_CARDS}`));
}

// Время работы тикает без новых событий.
setInterval(() => {
  for (const n of document.querySelectorAll('.elapsed[data-since]')) n.textContent = ui.formatElapsed(Date.now() - Number(n.dataset.since));
}, 1000);

window.iney.onStatus((st) => {
  connected = st.connected;
  $('setup').hidden = connected;
  render();
});

window.iney.onSessions((data) => {
  current = data;
  render();
});

window.iney.onError((msg) => {
  $('error').textContent = msg;
  $('error').hidden = false;
});

$('connect').addEventListener('click', () => window.iney.connect());
$('hide').addEventListener('click', () => window.iney.hide());

window.iney.ready();
