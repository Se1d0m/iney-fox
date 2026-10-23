const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { summaryLine, plural } = require('../src/sessions');
const { Prefs } = require('../src/prefs');

test('О5: подсказка у значка в трее', () => {
  const c = (state) => ({ state });
  assert.equal(summaryLine([], 0), 'Иней: спит, сессий нет');
  assert.equal(summaryLine([], 2), 'Иней: все задачи просмотрены');
  assert.equal(summaryLine([c('working')], 1), 'Иней: 1 задача');
  assert.equal(summaryLine([c('working'), c('waiting')], 2), 'Иней: 2 задачи, 1 ждёт вас');
  assert.equal(summaryLine([c('done'), c('done'), c('working'), c('working'), c('error')], 5), 'Иней: 5 задач, 2 готовы');
  assert.equal(summaryLine([c('done')], 1), 'Иней: 1 задача, 1 готова');
});

test('числа по-русски', () => {
  const t = (n) => plural(n, 'задача', 'задачи', 'задач');
  assert.deepEqual([1, 2, 5, 11, 12, 21, 22, 25, 101, 111].map(t), [
    '1 задача', '2 задачи', '5 задач', '11 задач', '12 задач', '21 задача', '22 задачи', '25 задач', '101 задача', '111 задач',
  ]);
});

test('О5: выключатель звука сохраняется между запусками', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'iney-')), 'prefs.json');
  const p = new Prefs(file);
  assert.equal(p.get('sound'), true, 'по умолчанию звук включён');
  p.set('sound', false);
  assert.equal(new Prefs(file).get('sound'), false);
  p.set('sound', 'нет');
  assert.equal(new Prefs(file).get('sound'), false, 'чужое значение не записывается');
  fs.writeFileSync(file, '{ сломан');
  assert.equal(new Prefs(file).get('sound'), true, 'повреждённый файл — значения по умолчанию');
});
