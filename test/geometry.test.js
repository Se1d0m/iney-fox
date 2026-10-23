const test = require('node:test');
const assert = require('node:assert');
const { placeAfterResize, restoreBounds, snapToEdges, defaultBounds } = require('../src/geometry');

// Экран 2560×1440, панель задач снизу 48 px.
const AREA = { x: 0, y: 0, width: 2560, height: 1392 };
const RIGHT = { x: 2560, y: 0, width: 1920, height: 1032 };

test('в нижней половине экрана окно растёт вверх, низ на месте', () => {
  const b = placeAfterResize({ x: 2127, y: 1000, width: 340, height: 186 }, 400, AREA);
  assert.deepEqual(b, { x: 2127, y: 786, width: 340, height: 400 });
});

test('в верхней половине экрана окно растёт вниз и не уходит за верхний край', () => {
  // Так было в 0.2.5: окно у верха экрана выросло вверх и ушло на y = -248.
  const b = placeAfterResize({ x: 2190, y: 20, width: 340, height: 186 }, 452, AREA);
  assert.deepEqual(b, { x: 2190, y: 20, width: 340, height: 452 });
});

test('компактный вид сужает окно: в правой половине экрана правый край на месте', () => {
  assert.deepEqual(placeAfterResize({ x: 2220, y: 0, width: 340, height: 300 }, 40, AREA, 270), { x: 2290, y: 0, width: 270, height: 40 });
  assert.deepEqual(placeAfterResize({ x: 0, y: 1206, width: 340, height: 186 }, 40, AREA, 270), { x: 0, y: 1352, width: 270, height: 40 });
  // И обратно.
  assert.deepEqual(placeAfterResize({ x: 2290, y: 0, width: 270, height: 40 }, 300, AREA, 340), { x: 2220, y: 0, width: 340, height: 300 });
});

test('окно не выходит за края рабочей области', () => {
  assert.equal(placeAfterResize({ x: 2400, y: 1300, width: 340, height: 80 }, 300, AREA).x, 2220);
  assert.equal(placeAfterResize({ x: -50, y: 1300, width: 340, height: 80 }, 300, AREA).x, 0);
  assert.equal(placeAfterResize({ x: 100, y: 1380, width: 340, height: 80 }, 300, AREA).y, 1092);
  assert.equal(placeAfterResize({ x: 100, y: -300, width: 340, height: 452 }, 452, AREA).y, 0);
});

test('О2: отпустили окно у края — оно прилипает вплотную', () => {
  const w = 340;
  const h = 186;
  // В 15 px от правого края и в 10 px от низа — встаёт в угол.
  assert.deepEqual(snapToEdges({ x: 2560 - w - 15, y: 1392 - h - 10, width: w, height: h }, AREA), { x: 2220, y: 1206, width: w, height: h });
  // У левого и верхнего края.
  assert.deepEqual(snapToEdges({ x: 12, y: 18, width: w, height: h }, AREA), { x: 0, y: 0, width: w, height: h });
  // Дальше 20 px — остаётся где поставили.
  assert.deepEqual(snapToEdges({ x: 500, y: 400, width: w, height: h }, AREA), { x: 500, y: 400, width: w, height: h });
  assert.deepEqual(snapToEdges({ x: 30, y: 400, width: w, height: h }, AREA), { x: 30, y: 400, width: w, height: h });
  // Вытащили за край — возвращается на экран.
  assert.deepEqual(snapToEdges({ x: 2500, y: -60, width: w, height: h }, AREA), { x: 2220, y: 0, width: w, height: h });
  // Второй монитор справа: прилипает к его краям.
  assert.deepEqual(snapToEdges({ x: 2570, y: 1032 - h - 5, width: w, height: h }, RIGHT), { x: 2560, y: 846, width: w, height: h });
});

test('«Вернуть окно в угол» — правый нижний угол основного экрана', () => {
  assert.deepEqual(defaultBounds(AREA, 340, 186), { x: 2196, y: 1182, width: 340, height: 186 });
});

test('О3: при запуске окно возвращается на видимый экран, если монитор отключили', () => {
  const saved = { x: 3000, y: 500, bottom: 700 };
  // Второй монитор подключён — окно на нём.
  assert.deepEqual(restoreBounds(saved, [AREA, RIGHT], AREA, 340, 120), { x: 3000, y: 580, width: 340, height: 120 });
  // Второй монитор отключили — правый нижний угол основного.
  assert.deepEqual(restoreBounds(saved, [AREA], AREA, 340, 120), { x: 2196, y: 1248, width: 340, height: 120 });
  // Нет сохранённой позиции или файл старого вида.
  assert.deepEqual(restoreBounds(null, [AREA], AREA, 340, 120), { x: 2196, y: 1248, width: 340, height: 120 });
  assert.deepEqual(restoreBounds({ x: 2127, y: 981 }, [AREA], AREA, 340, 120), { x: 2127, y: 1061, width: 340, height: 120 });
  // У верха экрана окно встаёт верхом на сохранённое место.
  assert.deepEqual(restoreBounds({ x: 2190, y: 30, bottom: 216 }, [AREA], AREA, 340, 120), { x: 2190, y: 30, width: 340, height: 120 });
});
