// Этап 0: показываем последние события от Claude Code текстом.
// Настоящие состояния и лисёнок появятся на этапах 1–3.

const $ = (id) => document.getElementById(id);
const MAX_EVENTS = 5;

function projectName(cwd) {
  if (!cwd) return '?';
  const parts = String(cwd).split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || cwd;
}

function describe(e) {
  const name = e.hook_event_name || 'событие';
  return e.tool_name ? `${name} · ${e.tool_name}` : name;
}

function time(iso) {
  return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

window.iney.onStatus(({ connected }) => {
  $('setup').hidden = connected;
  $('status').textContent = connected ? 'Подключён, жду событий' : 'Не подключён';
});

window.iney.onEvent((e) => {
  $('status').textContent = `${projectName(e.cwd)}: ${describe(e)}`;
  const li = document.createElement('li');
  li.innerHTML = '<b></b> ';
  li.firstChild.textContent = time(e.received_at);
  li.append(`${projectName(e.cwd)} — ${describe(e)}`);
  const list = $('events');
  list.prepend(li);
  while (list.children.length > MAX_EVENTS) list.lastChild.remove();
});

window.iney.onError((msg) => {
  $('error').textContent = msg;
  $('error').hidden = false;
});

$('connect').addEventListener('click', () => window.iney.connect());
$('hide').addEventListener('click', () => window.iney.hide());

window.iney.ready();
