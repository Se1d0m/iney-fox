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
  const appEvents = {};
  const windows = [];
  let lastTray;
  let menu = [];
  let tooltip = '';
  const area = { x: 0, y: 0, width: 2560, height: 1392 };
  class BrowserWindow {
    constructor(opts) {
      this.opts = opts;
      this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.visible = false;
      this.destroyed = false;
      this.events = {};
      this.webContents = { send: (ch, payload) => { this.alive(); sent.push([ch, payload]); }, isDestroyed: () => this.destroyed };
      BrowserWindow.last = this;
      windows.push(this);
    }
    alive() { if (this.destroyed) throw new TypeError('Object has been destroyed'); }
    setAlwaysOnTop() {}
    loadFile() {}
    once(ev, cb) {
      if (ev === 'ready-to-show') setImmediate(cb);
    }
    on(ev, cb) {
      this.events[ev] = cb;
    }
    showInactive() {
      this.alive();
      this.visible = true;
    }
    hide() {
      this.alive();
      this.visible = false;
    }
    isVisible() {
      this.alive();
      return this.visible;
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() { this.destroyed = true; this.visible = false; this.events.closed?.(); }
    getBounds() {
      this.alive();
      return { ...this.bounds };
    }
    setBounds(b) {
      this.alive();
      this.bounds = { ...this.bounds, ...b };
    }
  }
  const electron = {
    app: {
      requestSingleInstanceLock: () => true,
      quit: () => { appEvents['before-quit']?.(); },
      on: (name, handler) => { appEvents[name] = handler; },
      whenReady: () => Promise.resolve(),
      getPath: () => userData,
      setAppUserModelId: () => {},
      isPackaged: true,
      setLoginItemSettings: (o) => loginItems.push(o),
      commandLine: { appendSwitch: () => {} },
    },
    BrowserWindow,
    Tray: class {
      constructor() { this.events = {}; lastTray = this; }
      setToolTip(t) {
        tooltip = t;
      }
      on(name, handler) { this.events[name] = handler; }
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
  return { electron, ipc, sent, popups, loginItems, BrowserWindow, windows, appEvents, tray: () => lastTray, menu: () => menu, tooltip: () => tooltip };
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

    // Закрытие окна прячет его в трей. Открытие возвращает то же живое окно.
    let prevented = false;
    win.events.close({ preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(win.visible, false);
    fake.tray().events.click();
    assert.equal(win.visible, true);
    assert.equal(fake.windows.length, 1);

    // Если окно всё-таки уничтожено, поздние callbacks и IPC не трогают его.
    win.destroy();
    assert.doesNotThrow(() => fake.appEvents['window-all-closed']());
    assert.doesNotThrow(() => win.events.moved());
    assert.doesNotThrow(() => fake.ipc.on['iney:resize'](null, 200));
    assert.equal(fake.menu()[0].label, 'Показать Инея');
    assert.doesNotThrow(() => fake.tray().events.click());
    const reopened = fake.BrowserWindow.last;
    assert.notEqual(reopened, win);
    await new Promise(r => setImmediate(r));
    fake.ipc.on['iney:ready']({ sender: reopened.webContents });
    assert.equal(reopened.visible, true);
    assert.equal(fake.sent.at(-1)[0], 'iney:sessions');

    // Повторный запуск EXE также восстанавливает окно и не создаёт дубликаты.
    reopened.destroy();
    assert.doesNotThrow(() => fake.appEvents['second-instance']());
    const second = fake.BrowserWindow.last;
    assert.notEqual(second, reopened);
    const count = fake.windows.length;
    fake.appEvents['second-instance']();
    assert.equal(fake.windows.length, count);
    await new Promise(r => setImmediate(r));
    fake.ipc.on['iney:ready']({ sender: second.webContents });

    // Архив открывается после готовности нового renderer, а не теряется при загрузке.
    second.destroy();
    const archiveMessages = fake.sent.filter(([ch]) => ch === 'iney:show-archive').length;
    item('Открыть архив').click();
    const archiveWindow = fake.BrowserWindow.last;
    assert.equal(fake.sent.filter(([ch]) => ch === 'iney:show-archive').length, archiveMessages);
    await new Promise(r => setImmediate(r));
    fake.ipc.on['iney:ready']({ sender: second.webContents }); // старый renderer
    assert.equal(fake.sent.filter(([ch]) => ch === 'iney:show-archive').length, archiveMessages);
    fake.ipc.on['iney:ready']({ sender: archiveWindow.webContents });
    assert.equal(fake.sent.filter(([ch]) => ch === 'iney:show-archive').length, archiveMessages + 1);
    archiveWindow.destroy();
    assert.doesNotThrow(() => item('Вернуть окно в угол').click());
    await new Promise(r => setImmediate(r));
    const finalWindow = fake.BrowserWindow.last;
    fake.ipc.on['iney:ready']({ sender: finalWindow.webContents });

    // «Выход» не превращается в скрытие, запоздалый повторный запуск не воскрешает окно.
    item('Выход').click();
    let quitPrevented = false;
    finalWindow.events.close({ preventDefault: () => { quitPrevented = true; } });
    assert.equal(quitPrevented, false);
    finalWindow.destroy();
    const quitCount = fake.windows.length;
    fake.appEvents['second-instance']();
    fake.tray().events.click();
    assert.equal(fake.windows.length, quitCount);
  } finally {
    Module._load = origLoad;
    require('http').Server.prototype.listen = origListen;
    delete process.env.INEY_CLAUDE_SETTINGS;
    delete process.env.INEY_CODEX_HOOKS;
  }
});
