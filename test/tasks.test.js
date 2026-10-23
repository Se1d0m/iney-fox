// Понятные карточки и архив: название задачи, шаг плана, итог, «посмотрел», записи архива.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Sessions, nextPlan, planStep, summarize, activityText, findInterrupt, eventTime, recoverFromTranscript, transcriptTitle, taskText, compactLine } = require('../src/sessions');
const { Archive } = require('../src/archive');

const fixture = (name) =>
  fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));

function store() {
  const records = [];
  return { s: new Sessions({ onFinish: (r) => records.push(r) }), records };
}

test('название задачи: из названия сессии приложения, иначе из запроса; служебные сообщения не считаются', () => {
  const { s } = store();
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'Сделай, пожалуйста, презентацию про белых лис для школы' }, 0);
  assert.equal(s.get('a').title, 'Сделай, пожалуйста, презентацию про белых лис для школы');
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'дальше', session_title: 'Презентация про белых лис' }, 1);
  assert.equal(s.get('a').title, 'Презентация про белых лис');
  assert.equal(s.get('a').prompt, 'дальше');
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>готово</task-notification>' }, 2);
  assert.equal(s.get('a').prompt, 'дальше', 'служебное сообщение не подменяет запрос');
});

test('задание от другой сессии: название берётся из задачи, а не из служебной вводной', () => {
  const brief =
    'Background (from the session that started this one):\nПользователь не разработчик, пишет по-русски.\n\nTask:\nНачни этап 3 проекта «Иней».\nПодробности.';
  assert.equal(taskText(brief), 'Начни этап 3 проекта «Иней».\nПодробности.');
  assert.equal(taskText('Обычный запрос'), 'Обычный запрос');
  assert.equal(taskText('Background (x):\nвводная\n\nсама задача'), 'сама задача');
  assert.equal(taskText('Background (from the session that started this one): только вводная, обрезана…'), '');
  const { s } = store();
  s.apply({ session_id: 'n', hook_event_name: 'UserPromptSubmit', prompt: brief }, 0);
  assert.equal(s.get('n').title, 'Начни этап 3 проекта «Иней». Подробности.');
  assert.match(s.get('n').prompt, /^Начни этап 3/);
  // Приложение дописало название в файл переписки — Иней его подхватывает.
  const lines = [
    '{"type":"user","message":{"role":"user","content":"x"}}',
    '{"type":"agent-name","agentName":"Иней: этап 3 — лисёнок","sessionId":"n"}',
    '{"type":"custom-title","customTitle":"Иней: этап 3 — лисёнок (SVG)","sessionId":"n"}',
  ];
  assert.equal(transcriptTitle(lines), 'Иней: этап 3 — лисёнок (SVG)');
  assert.ok(s.refreshTitle('n', lines));
  assert.equal(s.get('n').title, 'Иней: этап 3 — лисёнок (SVG)');
  assert.equal(s.refreshTitle('n', lines), false, 'второй раз ничего не меняет');
  // Название из события приложения главнее; файл переписки его не перебивает.
  s.apply({ session_id: 'n', hook_event_name: 'UserPromptSubmit', prompt: 'дальше', session_title: 'Свежее название' }, 1);
  assert.equal(s.refreshTitle('n', lines), false);
  assert.equal(s.get('n').title, 'Свежее название');
});

test('заголовок и компактная строка показывают текущее: работа важнее «готово» прошлой задачи', () => {
  const { s } = store();
  s.apply({ session_id: 'old', hook_event_name: 'UserPromptSubmit', prompt: 'прошлая', session_title: 'Прошлая задача' }, 0);
  s.apply({ session_id: 'old', hook_event_name: 'Stop', last_assistant_message: 'Готово.' }, 1);
  s.apply({ session_id: 'cur', hook_event_name: 'UserPromptSubmit', prompt: 'текущая', session_title: 'Текущая задача' }, 2);
  s.apply({ session_id: 'cur', hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'a.js' } }, 3);
  assert.equal(s.overall(), 'working');
  assert.equal(compactLine(s.cards(4), s.size), 'Работает · Текущая задача · ещё 1');
  s.apply({ session_id: 'old', hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, 5);
  assert.equal(s.overall(), 'waiting', '«ждёт вас» по-прежнему главнее всего');
});

test('план приложения Claude: список, «следующий шаг», отметки по номерам', () => {
  let plan = nextPlan(null, 'mcp__ccd_turn__update_plan', {
    items: [
      { content: 'Собрать факты', status: 'in_progress' },
      { content: 'Нарисовать слайды', status: 'pending' },
      { content: 'Проверить', status: 'pending' },
    ],
  });
  assert.deepEqual(planStep(plan), { index: 1, total: 3, done: 0, text: 'Собрать факты' });
  plan = nextPlan(plan, 'mcp__ccd_turn__update_plan', { advance: true });
  assert.deepEqual(planStep(plan), { index: 2, total: 3, done: 1, text: 'Нарисовать слайды' });
  plan = nextPlan(plan, 'mcp__ccd_turn__update_plan', { done: [2], start: 3 });
  assert.deepEqual(planStep(plan), { index: 3, total: 3, done: 2, text: 'Проверить' });
  plan = nextPlan(plan, 'mcp__ccd_turn__update_plan', { advance: true });
  assert.equal(planStep(plan).text, 'Все шаги выполнены');
});

test('список задач консольного Claude Code (TodoWrite)', () => {
  const plan = nextPlan(null, 'TodoWrite', {
    todos: [
      { content: 'Write tests', activeForm: 'Пишет тесты', status: 'in_progress' },
      { content: 'Fix bug', activeForm: 'Чинит ошибку', status: 'pending' },
    ],
  });
  assert.deepEqual(planStep(plan), { index: 1, total: 2, done: 0, text: 'Пишет тесты' });
});

test('карточка показывает шаг плана, а без плана — понятное действие', () => {
  const { s } = store();
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'Почини' }, 0);
  s.apply({ session_id: 'a', hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'C:\\p\\src\\main.js' } }, 1);
  assert.equal(s.cards(2)[0].progress, 'Читает main.js');
  s.apply({ session_id: 'a', hook_event_name: 'PreToolUse', tool_name: 'mcp__ccd_turn__update_plan', tool_input: { items: [{ content: 'Найти ошибку', status: 'in_progress' }, { content: 'Исправить', status: 'pending' }] } }, 3);
  s.apply({ session_id: 'a', hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'C:\\p\\src\\main.js' } }, 4);
  assert.equal(s.cards(5)[0].progress, 'Шаг 1 из 2: Найти ошибку');
  assert.equal(s.cards(5)[0].activity, 'Правит main.js');
  assert.equal(s.cards(5)[0].now, 'Правит main.js', 'шаг долго не меняется, но видно, что идёт работа');
  // Итог хода в приложении закрывает все шаги плана.
  s.apply({ session_id: 'a', hook_event_name: 'PreToolUse', tool_name: 'mcp__ccd_turn__wrap_up', tool_input: { recap: 'x' } }, 5);
  assert.equal(s.cards(5)[0].step.done, 2);
  assert.equal(s.cards(5)[0].now, 'Подводит итог');
  // Новый запрос — старый план больше не показываем.
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'Теперь другое' }, 6);
  assert.equal(s.cards(7)[0].step, null);
});

test('понятные действия по-русски', () => {
  assert.equal(activityText('Write', { file_path: 'C:\\x\\deck.pptx' }), 'Создаёт deck.pptx');
  assert.equal(activityText('WebSearch', { query: 'белые лисы' }), 'Ищет в интернете: белые лисы');
  assert.equal(activityText('WebFetch', { url: 'https://ru.wikipedia.org/wiki/Песец' }), 'Читает страницу ru.wikipedia.org');
  assert.equal(activityText('PowerShell', {}), 'Выполняет команду');
  assert.equal(activityText('Agent', { description: 'Найти примеры' }), 'Помощник: Найти примеры');
  assert.equal(activityText('mcp__github__create_issue', {}), 'Работает с github');
  assert.equal(activityText('mcp__ccd_directory__change_directory', {}), 'Работает в приложении Claude');
  assert.equal(activityText('mcp__5e74ec9d-d4c3-46ea-9b5c-17d756341138__firecrawl_search', {}), 'Работает с внешним сервисом');
  assert.equal(activityText('SendUserFile', {}), 'Отправляет вам файл');
  assert.equal(activityText('Grep', { pattern: 'x' }), 'Ищет в файлах');
});

test('итог ответа: первая содержательная фраза без разметки', () => {
  assert.equal(summarize('**Готово.** Файл создан и проверен.\n\n- пункт'), 'Готово. Файл создан и проверен.');
  assert.equal(summarize('## Итог\nПрезентация собрана: 12 слайдов. Ссылка ниже.'), 'Итог');
  assert.equal(summarize('Вы правы, это были две ошибки. Обе исправлены.'), 'Вы правы, это были две ошибки.');
  assert.equal(summarize(''), '');
});

test('законченная задача остаётся карточкой, пока вы её не посмотрите; запись уходит в архив', () => {
  const { s, records } = store();
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'Сделай презентацию', session_title: 'Презентация', cwd: 'C:\\p\\лиса' }, 1000);
  s.apply({ session_id: 'a', hook_event_name: 'Stop', last_assistant_message: 'Презентация готова: 12 слайдов.' }, 61000);
  assert.equal(records.length, 1);
  assert.deepEqual(
    { title: records[0].title, outcome: records[0].outcome, result: records[0].result, project: records[0].project, took: records[0].endedAt - records[0].startedAt },
    { title: 'Презентация', outcome: 'done', result: 'Презентация готова: 12 слайдов.', project: 'лиса', took: 60000 },
  );
  s.apply({ session_id: 'b', hook_event_name: 'UserPromptSubmit', prompt: 'x' }, 0);
  s.apply({ session_id: 'b', hook_event_name: 'Stop', last_assistant_message: 'Итог.\r\n\r\n\r\n- первое\n- второе' }, 1);
  assert.equal(records[1].resultFull, 'Итог.\n\n- первое\n- второе', 'переносы строк в полном итоге сохраняются');
  s.see('b');
  assert.equal(s.cards().length, 1, 'не просмотрена — карточка на месте');
  assert.equal(s.overall(), 'done');
  assert.ok(s.see('a'));
  assert.equal(s.cards().length, 0, 'просмотрена — карточки нет');
  assert.equal(s.overall(), 'idle', 'сессия открыта, но всё просмотрено');
  assert.equal(s.see('a'), false);
  // Новая задача снова появляется в окне.
  s.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'Ещё слайд' }, 70000);
  assert.equal(s.cards().length, 1);
  // Идущую задачу «посмотреть» нельзя.
  assert.equal(s.see('a'), false);
});

test('архив: прервано, сессию закрыли, нет вестей', () => {
  const { s, records } = store();
  s.apply({ session_id: 'i', hook_event_name: 'UserPromptSubmit', prompt: 'Долгая команда' }, 0);
  s.interrupt('i', 5000);
  s.apply({ session_id: 'e', hook_event_name: 'UserPromptSubmit', prompt: 'Брошенная' }, 0);
  s.apply({ session_id: 'e', hook_event_name: 'SessionEnd' }, 3000);
  // Опоздавший Stop прерванной задачи не дублирует запись.
  s.apply({ session_id: 'i', hook_event_name: 'Stop' }, 6000);
  s.apply({ session_id: 'l', hook_event_name: 'UserPromptSubmit', prompt: 'Тишина' }, 0);
  s.sweep(11 * 60 * 1000);
  assert.deepEqual(records.map((r) => [r.sessionId, r.outcome]), [['i', 'interrupted'], ['e', 'ended'], ['l', 'lost']]);
});

test('Иней запустили посреди задачи — карточка всё равно появляется', () => {
  const { s, records } = store();
  s.apply({ session_id: 'm', hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'a.txt' } }, 0);
  assert.equal(s.cards(1).length, 1);
  assert.equal(s.cards(1)[0].running, true);
  s.apply({ session_id: 'm', hook_event_name: 'Stop', last_assistant_message: 'Всё.' }, 2000);
  assert.equal(records.length, 1);
});

test('журнал приложения: прерывание по файлу переписки попадает в архив', () => {
  const QI = fixture('app-question-interrupt.jsonl');
  const { s, records } = store();
  for (const e of QI) s.apply(e);
  assert.deepEqual(records.map((r) => r.outcome), ['done', 'done', 'done']);
  const lines = fs.readFileSync(path.join(__dirname, 'fixtures', 'transcript-interrupt.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean);
  const [t] = s.activeTranscripts();
  s.interrupt(t.id, findInterrupt(lines, t.since));
  assert.equal(records[3].outcome, 'interrupted');
  assert.equal(records[3].endedAt - records[3].startedAt, Date.parse('2026-10-23T17:10:58.007Z') - eventTime(QI[QI.length - 1]));
});

test('Иней запустили посреди задачи: название, запрос и план берутся из файла переписки', () => {
  const lines = fs.readFileSync(path.join(__dirname, 'fixtures', 'transcript-recover.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean);
  const info = recoverFromTranscript(lines);
  assert.equal(info.title, 'Презентация про белых лис');
  assert.equal(info.prompt, 'Сделай презентацию про белых лис');
  assert.deepEqual(planStep(info.plan), { index: 2, total: 3, done: 1, text: 'Сделать слайды' }, 'старый план не подмешивается');

  const { s } = store();
  s.apply({ session_id: 'r', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: 'slides.pptx' }, transcript_path: 'x.jsonl' }, 0);
  assert.deepEqual(s.pendingRecovery(), [{ id: 'r', path: 'x.jsonl' }]);
  assert.ok(s.recover('r', info));
  assert.deepEqual(s.pendingRecovery(), [], 'только один раз');
  const card = s.cards(1)[0];
  assert.equal(card.title, 'Презентация про белых лис');
  assert.equal(card.progress, 'Шаг 2 из 3: Сделать слайды');
  // То, что пришло событиями, важнее восстановленного.
  const { s: s2 } = store();
  s2.apply({ session_id: 'q', hook_event_name: 'UserPromptSubmit', prompt: 'Новое', session_title: 'Свежее название', transcript_path: 'x.jsonl' }, 0);
  s2.recover('q', info);
  assert.equal(s2.get('q').title, 'Свежее название');
  assert.deepEqual(recoverFromTranscript([]), { title: '', prompt: '', plan: null });
  // Сообщение с запросом не попало в прочитанный конец файла — берём «last-prompt».
  const onlyTail = ['{"type":"last-prompt","lastPrompt":"Background (from the session that started this one):\\nвводная\\n\\nTask:\\nНачни этап 3","sessionId":"s"}'];
  assert.equal(recoverFromTranscript(onlyTail).prompt, 'Начни этап 3');
});

test('С3: журнал приложения — запрос разрешения, уведомление через 6 с, ответ хука через 10 с', () => {
  const AP = fixture('app-permission.jsonl');
  assert.deepEqual(
    AP.map((e) => e.hook_event_name),
    ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'Notification', 'PostToolUse', 'Stop'],
  );
  const at = (name) => eventTime(AP.find((e) => e.hook_event_name === name));
  assert.ok(at('PermissionRequest') - at('PreToolUse') < 1000, 'запрос разрешения сразу после PreToolUse');
  assert.ok(at('Notification') - at('PermissionRequest') > 5000, 'уведомление приходит позже');
  const { s } = store();
  for (const e of AP.slice(0, 4)) s.apply(e);
  const id = AP[0].session_id;
  const detail = s.get(id).detail;
  assert.equal(s.get(id).state, 'waiting');
  assert.match(detail, /^Разрешить\?/);
  s.apply(AP[4]);
  assert.equal(s.get(id).detail, detail, 'уведомление не затирает русскую подпись');
  s.apply(AP[5]);
  assert.equal(s.get(id).state, 'thinking');
  s.apply(AP[6]);
  assert.equal(s.get(id).state, 'done');
});

test('архив: одна запись на сессию — новый ответ обновляет её и поднимает наверх', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'iney-')), 'archive.json');
  const a = new Archive(file);
  a.add({ sessionId: 'A', title: 'Иней: этап 1', result: 'Первый ответ', startedAt: 1000, endedAt: 2000, prompt: 'начни' });
  a.add({ sessionId: 'B', title: 'Письмо', result: 'Готово', startedAt: 3000, endedAt: 4000 });
  a.add({ sessionId: 'A', title: 'Иней: этап 1', result: 'Второй ответ', startedAt: 5000, endedAt: 9000, prompt: '' });
  const list = a.list();
  assert.deepEqual(list.map((r) => r.sessionId), ['A', 'B']);
  assert.equal(list[0].result, 'Второй ответ', 'последний итог');
  assert.equal(list[0].startedAt, 1000, 'время — с самого начала задачи');
  assert.equal(list[0].endedAt, 9000);
  assert.equal(list[0].turns, 2);
  assert.equal(list[0].prompt, 'начни', 'пустой запрос не затирает прежний');
});

test('архив: старый архив с повторами одной сессии склеивается при загрузке', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'iney-')), 'archive.json');
  // Так выглядел архив до 0.3.2: каждый ответ — отдельная запись, новые сверху.
  const old = [
    { sessionId: 'A', title: 'Иней', result: 'пятый', startedAt: 50, endedAt: 60 },
    { sessionId: 'A', title: 'Иней', result: 'четвёртый', startedAt: 40, endedAt: 45 },
    { sessionId: 'T', title: 'Файл test.txt', result: 'создан', startedAt: 30, endedAt: 35 },
    { sessionId: 'A', title: 'Иней', result: 'первый', startedAt: 10, endedAt: 15, prompt: 'начни' },
  ];
  fs.writeFileSync(file, JSON.stringify(old));
  const list = new Archive(file).list();
  assert.deepEqual(list.map((r) => [r.sessionId, r.result, r.startedAt, r.turns]), [['A', 'пятый', 10, 3], ['T', 'создан', 30, 1]]);
  assert.equal(list[0].prompt, 'начни');
});

test('архив сохраняется в файл, новые сверху, не больше предела', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'iney-')), 'archive.json');
  const a = new Archive(file, 3);
  for (let i = 1; i <= 5; i++) a.add({ sessionId: `s${i}`, title: `Задача ${i}` });
  assert.deepEqual(a.list().map((r) => r.sessionId), ['s5', 's4', 's3']);
  const b = new Archive(file, 3);
  assert.deepEqual(b.list().map((r) => r.title), ['Задача 5', 'Задача 4', 'Задача 3']);
  // По умолчанию — 10 последних задач, старые удаляются.
  const file10 = path.join(path.dirname(file), 'archive10.json');
  const d = new Archive(file10);
  for (let i = 1; i <= 15; i++) d.add({ sessionId: `s${i}`, title: `Задача ${i}` });
  assert.equal(d.list().length, 10);
  assert.equal(d.list()[0].sessionId, 's15');
  assert.equal(d.list()[9].sessionId, 's6');
  assert.equal(new Archive(file10).list().length, 10);
  // Старый архив на 100 записей при загрузке урезается до 10.
  fs.writeFileSync(file10, JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ sessionId: `o${i}` }))));
  assert.equal(new Archive(file10).list().length, 10);
  fs.writeFileSync(file, '{ сломан');
  assert.deepEqual(new Archive(file).list(), [], 'повреждённый архив не ломает Инея');
});
