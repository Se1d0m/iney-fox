// Окно Инея: лисёнок над карточкой, карточки задач, которые идут или закончились
// и ещё не просмотрены, и архив законченных задач.

// sessions.js подключён обычным скриптом, его имена уже в общей области окна:
// берём их через IneySessions, не объявляя повторно.
const $ = (id) => document.getElementById(id);
const ui = globalThis.IneySessions;
// Персонаж: поза по состоянию и звуки (src/character.js), рисунок — скин (skins/fox.js).
const character = globalThis.IneyCharacter;
const skin = globalThis.IneySkin;
// Лисёнок над карточкой: высота 112 px, на 12 px заходит на карточку (см. index.html).
const FOX_HEIGHT = 100;
// Окно не должно сильно раздуваться: не больше трёх карточек и трёх записей архива.
const MAX_CARDS = 3;
const MAX_ARCHIVE = 3;
const WIDTH = 340;
const COMPACT_WIDTH = 270;

const OUTCOMES = {
  done: 'Готово',
  error: 'Ошибка',
  interrupted: 'Прервано',
  ended: 'Сессию закрыли',
  lost: 'Нет вестей',
};

let connected = false;
let current = { overall: 'sleeping', list: [], openCount: 0, archiveCount: 0 };
let view = 'now';
let archiveItems = [];
let showAllArchive = false;
let prefs = { sound: true, compact: false };
const openEntries = new Set();
// Состояния карточек при прошлом обновлении: звук — только при смене состояния.
let lastStates = null;

// Лисёнок: рисунок вставляется один раз, дальше меняется только поза.
const foxBox = $('fox');
if (foxBox && skin) foxBox.innerHTML = skin.svg;

function setPose(state) {
  const pose = character.poseFor(state);
  if (!foxBox) return;
  foxBox.dataset.pose = pose;
  const svg = foxBox.querySelector?.('svg');
  if (svg) svg.setAttribute('data-pose', pose);
}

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

function clock(ms) {
  const d = new Date(ms);
  const t = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const today = new Date().toDateString() === d.toDateString();
  return today ? t : `${d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })} ${t}`;
}

function sessionCard(s) {
  const finished = !s.running;
  const card = el('div', `session ${s.state}${finished ? ' finished' : ''}`);
  card.dataset.id = s.id;

  const top = el('div', 'row');
  top.append(el('span', 'project', s.project), el('span', 'state', s.stateText));
  const title = el('div', 'title', s.title);
  const progress = el('div', 'progress', s.progress);
  // Под шагом плана — что происходит прямо сейчас.
  const now = el('div', 'now', s.now || '');
  now.hidden = !s.now;

  const meta = el('div', 'meta');
  if (s.step && s.running) {
    const bar = el('div', 'bar');
    const fill = el('i');
    fill.style.width = `${Math.round((s.step.done / s.step.total) * 100)}%`;
    bar.append(fill);
    meta.append(bar);
  } else {
    meta.append(el('span', 'grow hint', finished ? 'Нажмите, чтобы убрать в архив' : ''));
  }
  const time = el('span', 'elapsed', elapsedText(s));
  // Тикает только идущая задача; законченная показывает, сколько заняла.
  if (s.running) time.dataset.since = s.taskStartedAt;
  meta.append(time);

  card.title = [s.prompt && `Запрос: ${s.prompt}`, s.cwd, `ID ${s.shortId}`].filter(Boolean).join('\n');
  card.append(top, title, progress, now, meta);
  if (finished) card.addEventListener('click', () => window.iney.see(s.id));
  return card;
}

function archiveEntry(r, i) {
  const key = `${r.sessionId}:${r.endedAt}`;
  const entry = el('div', `entry ${r.outcome}${openEntries.has(key) ? ' open' : ''}`);
  entry.dataset.index = i;
  const top = el('div', 'row');
  top.append(el('span', 'title', r.title));
  const took = r.endedAt != null && r.startedAt != null ?` · за ${ui.formatElapsed(r.endedAt - r.startedAt)}` : '';
  const sub = el('div', 'sub', `${r.project} · ${OUTCOMES[r.outcome] || r.outcome} · ${clock(r.endedAt || r.archivedAt)}${took}${r.planDone ? ` · шагов ${r.planDone}` : ''}`);
  const res = el('div', 'res', r.result || '');

  const more = el('div', 'more');
  if (r.resultFull || r.result) more.append(el('div', 'full', r.resultFull || r.result));
  if (r.plan && r.plan.length) {
    more.append(el('div', 'label', 'Шаги'));
    const ol = el('ol');
    for (const t of r.plan) ol.append(el('li', t.status, t.content));
    more.append(ol);
  }
  if (r.prompt) {
    more.append(el('div', 'label', 'Запрос'));
    more.append(el('div', '', r.prompt));
  }
  entry.append(top, sub, res, more);
  entry.addEventListener('click', (ev) => {
    if (ev.target.closest && ev.target.closest('.more')) return; // текст можно выделять
    if (openEntries.has(key)) openEntries.delete(key);
    else openEntries.add(key);
    render();
  });
  return entry;
}

function render() {
  const { overall, list, openCount, archiveCount } = current;
  setPose(connected ? current.characterState || overall : 'sleeping');
  const compact = Boolean(prefs.compact);
  document.body.className = compact ? 'compact' : '';
  $('compactBtn').textContent = compact ? '▢' : '–';
  $('compactBtn').title = compact ? 'Развернуть' : 'Свернуть в одну строку';
  if (compact) {
    $('status').textContent = connected ? ui.compactLine(list, openCount) : 'Не подключён';
    $('root').title = list.map((s) => `${s.stateText} · ${s.title}`).join('\n');
    document.body.dataset.state = overall;
    fit();
    return;
  }
  $('root').title = '';
  const inArchive = view === 'archive';
  $('heading').textContent = inArchive ? 'Иней · архив' : 'Иней';
  $('status').textContent = !connected
    ? 'Не подключён'
    : inArchive
      ? `Законченных задач: ${archiveItems.length}`
      : list.length
        ? ui.STATES[overall]
        : openCount
          ? 'Отдыхает'
          : 'Спит, жду сессий';
  document.body.dataset.state = overall;
  $('now').hidden = inArchive;
  $('archiveView').hidden = !inArchive;

  if (!inArchive) {
    const box = $('sessions');
    box.replaceChildren(...list.slice(0, MAX_CARDS).map(sessionCard));
    if (list.length > MAX_CARDS) box.append(el('div', 'empty', `и ещё ${list.length - MAX_CARDS}`));
    $('empty').hidden = list.length > 0 || !connected;
    $('empty').textContent = openCount ? 'Все задачи просмотрены' : 'Пока нет задач';
    $('toggleArchive').textContent = archiveCount ? `Архив · ${archiveCount}` : 'Архив';
    $('footInfo').textContent = openCount ? `Открыто сессий: ${openCount}` : '';
  } else {
    const shown = showAllArchive ? archiveItems : archiveItems.slice(0, MAX_ARCHIVE);
    const box = $('archive');
    box.replaceChildren(...shown.map(archiveEntry));
    const rest = archiveItems.length - shown.length;
    if (rest > 0) {
      const more = el('button', 'link', `Ещё ${rest}`);
      more.addEventListener('click', () => {
        showAllArchive = true;
        render();
      });
      box.append(more);
    }
    $('archiveEmpty').hidden = archiveItems.length > 0;
    $('toggleArchive').textContent = '← К задачам';
    $('footInfo').textContent = '';
  }
  fit();
}

// Окно подстраивает высоту под содержимое.
function fit() {
  const root = $('root');
  const fox = prefs.compact ? 0 : FOX_HEIGHT;
  if (root && typeof root.offsetHeight === 'number') window.iney.resize(root.offsetHeight + 16 + fox, prefs.compact ? COMPACT_WIDTH : WIDTH);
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
  // Звук: «ждёт вас», «готово», тихий на ошибку — только когда задача перешла в это состояние.
  const sound = character.soundFor(lastStates, data.list, prefs.sound);
  lastStates = character.stateMap(data.list);
  if (sound) character.play(sound);
  if (view === 'archive' && data.archiveCount !== archiveItems.length) loadArchive();
  else render();
});

window.iney.onError((msg) => {
  $('error').textContent = msg;
  $('error').hidden = false;
  fit();
});

async function loadArchive() {
  archiveItems = (await window.iney.archive()) || [];
  render();
}

// Пункт трея «Открыть архив».
window.iney.onShowArchive?.(() => {
  view = 'archive';
  loadArchive();
});

// Настройки: компактный вид, звук (пригодится на этапе 3).
window.iney.onPrefs?.((p) => {
  const wasCompact = Boolean(prefs.compact);
  prefs = p;
  document.body.dataset.sound = p.sound ? 'on' : 'off';
  if (p.compact && !wasCompact) view = 'now';
  render();
});

// Кнопка «–» / «▢»: свернуть в одну строку и обратно.
$('compactBtn').addEventListener('click', () => window.iney.compact?.(!prefs.compact));

$('toggleArchive').addEventListener('click', () => {
  view = view === 'archive' ? 'now' : 'archive';
  showAllArchive = false;
  if (view === 'archive') loadArchive();
  else render();
});
// Правый щелчок в любом месте окна открывает меню (как у значка в трее).
document.addEventListener?.('contextmenu', (ev) => {
  ev.preventDefault();
  window.iney.menu?.();
});

// Прозрачные места окна (вокруг лисёнка) пропускают щелчки к окнам под ним.
let through = false;
document.addEventListener?.('mousemove', (ev) => {
  const t = ev.target;
  const solid = Boolean(t && t.closest && t.closest('.card, .fx-sit, .fx-curl'));
  if (solid === !through) return;
  through = !solid;
  window.iney.through?.(through);
});

$('connect').addEventListener('click', () => window.iney.connect());
$('connectCodex').addEventListener('click', () => window.iney.connect('codex'));
$('hide').addEventListener('click', () => window.iney.hide());

window.iney.ready();
