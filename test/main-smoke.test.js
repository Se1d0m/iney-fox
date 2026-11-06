// Главный процесс с поддельным Electron: запускается без ошибок, все пункты трея
// нажимаются, окно прилипает к краю после перетаскивания, IPC отвечает.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

function fakeElectron(userData) {
  const ipc = { handle: {}, on: {} };
  const sent = [];
  const popups = [];
  const loginItems = [];
  let menu = [];
  let tooltip = '';
  const area = { x: 0, y: 0, width: 2560, height: 1392 };
  class BrowserWindow {
    constructor(opts) {
      this.opts = opts;
      this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.visible = false;
      this.events = {};
      this.webContents = { send: (ch, payload) => sent.push([ch, payload]) };
      BrowserWindow.last = this;
    }
    setAlwaysOnTop() {}
    loadFile() {}
    once(ev, cb) {
      if (ev === 'ready-to-show') setImmediate(cb);
    }
    on(ev, cb) {
      this.events[ev] = cb;
    }
    showInactive() {
      this.visible = true;
    }
    hide() {
      this.visible = false;
    }
    isVisible() {
      return this.visible;
    }
    isDestroyed() {
      return false;
    }
    getBounds() {
      return { ...this.bounds };
    }
    setBounds(b) {
      this.bounds = { ...this.bounds, ...b };
    }
  }
  const electron = {
    app: {
      requestSingleInstanceLock: () => true,
      quit: () => {},
      on: () => {},
      whenReady: () => Promise.resolve(),
      getPath: () => userData,
      setAppUserModelId: () => {},
      isPackaged: true,
      setLoginItemSettings: (o) => loginItems.push(o),
      commandLine: { appendSwitch: () => {} },
    },
    BrowserWindow,
    Tray: class {
      setToolTip(t) {
        tooltip = t;
      }
      on() {}
      setContextMenu() {}
    },
    Menu: {
      buildFromTemplate: (t) => {
        menu = t;
        return Object.assign([...t], { popup: (o) => (popups.push(o), undefined) });
      },
    },
    ipcMain: {
      handle: (ch, fn) => (ipc.handle[ch] = fn),
      on: (ch, fn) => (ipc.on[ch] = fn),
    },
    shell: { showItemInFolder: () => {} },
    screen: {
      getAllDisplays: () => [{ workArea: area }],
      getPrimaryDisplay: () => ({ workArea: area }),
      getDisplayMatching: () => ({ workArea: area }),
    },
    nativeImage: { createFromPath: () => ({}) },
  };
  return { electron, ipc, sent, popups, loginItems, BrowserWindow, menu: () => menu, tooltip: () => tooltip };
}

test('главный процесс запускается, трей и окно работают', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iney-main-'));
  const fake = fakeElectron(dir);
  process.env.INEY_CLAUDE_SETTINGS = path.join(dir, 'claude-settings.json');
  process.env.INEY_CODEX_HOOKS = path.join(dir, 'codex-hooks.json');
  process.env.INEY_NO_FOREGROUND = '1'; // не запускать слежение за активным окном
  const origLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'electron') return fake.electron;
    return origLoad.call(this, request, ...rest);
  };
  const origListen = require('http').Server.prototype.listen;
  require('http').Server.prototype.listen = function () {
    return this; // не занимаем порт 47321
  };
  try {
    delete require.cache[require.resolve('../src/main.js')];
    require('../src/main.js');
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const win = fake.BrowserWindow.last;
    assert.ok(win, 'окно создано');
    assert.equal(win.opts.focusable, false, 'окно не забирает фокус');
    assert.equal(win.opts.alwaysOnTop, true);
    assert.equal(win.opts.skipTaskbar, true);
    assert.equal(win.visible, true);

    fake.ipc.on['iney:ready']();
    const channels = fake.sent.map(([ch]) => ch);
    assert.ok(channels.includes('iney:status') && channels.includes('iney:sessions') && channels.includes('iney:prefs'));
    assert.equal(fake.tooltip(), 'Иней: спит, сессий нет');

    // Все пункты трея нажимаются без ошибок.
    const labels = fake.menu().filter((i) => i.label).map((i) => i.label);
    for (const want of ['Открыть архив', 'Вернуть окно в угол', 'Звук', 'Подключён к Claude Code', 'Открыть журнал событий', 'Выход']) {
      assert.ok(labels.includes(want), `в трее есть «${want}»`);
    }
    const item = (label) => fake.menu().find((i) => i.label === label);
    const codexLabel = 'Подключён к Codex (проверьте хуки в Codex)';
    item(codexLabel).click();
    assert.equal(item(codexLabel).checked, true);
    assert.ok(fs.existsSync(process.env.INEY_CODEX_HOOKS));
    item(codexLabel).click();
    assert.equal(item(codexLabel).checked, false);
    item('Звук').click();
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'prefs.json'), 'utf8')).sound, false);
    assert.equal(item('Звук').checked, false, 'меню обновилось');
    item('Открыть архив').click();
    assert.ok(fake.sent.some(([ch]) => ch === 'iney:show-archive'));
    item('Вернуть окно в угол').click();
    assert.deepEqual([win.bounds.x, win.bounds.y + win.bounds.height], [2560 - 340 - 24, 1392 - 24]);

    // Отпустили окно в 10 px от левого верхнего угла — прилипает.
    win.setBounds({ x: 10, y: 12 });
    win.events.moved();
    assert.deepEqual([win.bounds.x, win.bounds.y], [0, 0]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'window.json'), 'utf8')).x, 0);

    // Высота подстраивается: у верха экрана окно растёт вниз.
    fake.ipc.on['iney:resize'](null, 400);
    assert.deepEqual([win.bounds.y, win.bounds.height], [0, 400]);
    assert.deepEqual(await fake.ipc.handle['iney:archive'](), []);

    // Автозапуск: включён при первом запуске, выключается галочкой.
    assert.equal(fake.loginItems[0].openAtLogin, true);
    fake.ipc.on['iney:ready']();
    item('Запускать вместе с Windows').click();
    assert.equal(fake.loginItems[fake.loginItems.length - 1].openAtLogin, false);
    item('Запускать вместе с Windows').click();
    assert.equal(fake.loginItems[fake.loginItems.length - 1].openAtLogin, true);

    // Компактный вид: из меню и кнопкой в окне; окно сужается до одной строки.
    item('Компактный вид (одна строка)').click();
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'prefs.json'), 'utf8')).compact, true);
    fake.ipc.on['iney:compact'](null, false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'prefs.json'), 'utf8')).compact, false);
    fake.ipc.on['iney:resize'](null, 40, 270);
    assert.deepEqual([win.bounds.width, win.bounds.height], [270, 40]);
    fake.ipc.on['iney:resize'](null, 300, 340);

    // Правый щелчок по окну открывает то же меню, что в трее (в игре на весь экран трея не видно).
    fake.ipc.on['iney:menu']();
    assert.equal(fake.popups.length, 1);
    assert.equal(fake.popups[0].window, win);
    assert.ok(fake.menu().some((i) => i.label === 'Вернуть окно в угол'));
  } finally {
    Module._load = origLoad;
    require('http').Server.prototype.listen = origListen;
    delete process.env.INEY_CLAUDE_SETTINGS;
    delete process.env.INEY_CODEX_HOOKS;
  }
});
