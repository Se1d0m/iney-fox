const { app, BrowserWindow, Tray, Menu, ipcMain, shell, screen, nativeImage } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const hooks = require('./hooks');
const codexHooks = require('./codex-hooks');
const { Sessions, findInterrupt, recoverFromTranscript } = require('./sessions');
const { readTailLines } = require('./transcript');
const { watchForeground, ReadingTracker } = require('./foreground');
const { Archive } = require('./archive');
const { placeAfterResize, restoreBounds, snapToEdges, defaultBounds } = require('./geometry');
const { Prefs } = require('./prefs');
const { summaryLine } = require('./sessions');
const { startSnowBridge } = require('./snow-bridge');

// INEY_SCALE — для проверки вида при масштабе экрана 125% и 150% (условие О6),
// не меняя настройки Windows. Должно стоять до готовности приложения.
if (Number(process.env.INEY_SCALE) > 0) app.commandLine.appendSwitch('force-device-scale-factor', String(Number(process.env.INEY_SCALE)));

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const WIDTH = 340;
const HEIGHT = 120; // начальная высота; дальше окно подстраивается под содержимое
const COMPACT_MIN = 36; // компактный вид — одна строка
const COMPACT_MIN_W = 200;
const MAX_HEIGHT = 660; // с лисёнком над карточкой

let win = null;
let tray = null;
let quitting = false;
let rendererReady = false;
let archiveOnReady = false;
let snowBridge = null;

function hasWindow() {
  return Boolean(win && !win.isDestroyed());
}

const dataDir = () => app.getPath('userData');
const logFile = () => path.join(dataDir(), 'events.jsonl');
const stateFile = () => path.join(dataDir(), 'window.json');

// Законченные задачи уходят в архив (кнопка «Архив» внизу окна).
let archive = null;
// Настройки Инея: звук и пр.
let prefs = null;

// Тайм-аут карточки без событий, минуты. INEY_SESSION_TIMEOUT_MIN — для проверок.
const SESSION_TIMEOUT_MIN = Number(process.env.INEY_SESSION_TIMEOUT_MIN) || 10;
const sessions = new Sessions({
  timeoutMs: SESSION_TIMEOUT_MIN * 60 * 1000,
  onFinish: (record) => {
    archive?.add(record);
  },
});

// Запоминаем верх и низ окна: в верхней половине экрана окно растёт вниз, в нижней — вверх.
// Если монитор, где стояло окно, отключили, возвращаемся в правый нижний угол.
function loadBounds() {
  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {}
  const { x, y } = restoreBounds(
    saved,
    screen.getAllDisplays().map((d) => d.workArea),
    screen.getPrimaryDisplay().workArea,
    WIDTH,
    HEIGHT,
  );
  return { x, y };
}

function saveBounds() {
  if (!hasWindow()) return;
  const { x, y, height } = win.getBounds();
  try {
    fs.writeFileSync(stateFile(), JSON.stringify({ x, y, bottom: y + height }));
  } catch {}
}

// Окно подгоняет высоту под карточки и не выходит за края экрана.
function resizeTo(height, width = WIDTH) {
  if (!win || win.isDestroyed()) return;
  const h = Math.max(COMPACT_MIN, Math.min(MAX_HEIGHT, Math.round(height)));
  const w = Math.max(COMPACT_MIN_W, Math.min(WIDTH, Math.round(width)));
  const b = win.getBounds();
  if (b.height === h && b.width === w) return;
  win.setBounds(placeAfterResize(b, h, screen.getDisplayMatching(b).workArea, w));
}

// Компактный вид: окно в одну строку со статусом. Кнопка «–» в окне или пункт меню.
function setCompact(on) {
  prefs.set('compact', Boolean(on));
  send('iney:prefs', prefs.all());
  updateTray();
}

// Автозапуск (только у установленного Инея, не при разработке). Два пути:
// 1) запись в автозагрузке Windows — но Windows иногда пропускает её при входе (24.10);
// 2) хуки начала сессии и отправки задачи запускают Инея, если он не запущен.
function applyAutostart() {
  const on = Boolean(app.isPackaged && prefs.get('autostart'));
  hooks.setLaunchExe(on ? process.execPath : null);
  hooks.upgrade(); // переписать хуки, если путь запуска поменялся
  if (!app.isPackaged || typeof app.setLoginItemSettings !== 'function') return;
  try {
    app.setLoginItemSettings({ openAtLogin: prefs.get('autostart'), path: process.execPath });
  } catch {}
}

function createWindow() {
  if (quitting) return null;
  if (hasWindow()) return win;
  rendererReady = false;
  const target = new BrowserWindow({
    ...loadBounds(),
    width: WIDTH,
    height: HEIGHT,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    // Окно не становится активным: не забирает фокус у вашей работы, и первый же щелчок
    // по кнопке срабатывает (иначе Windows тратит его на активацию окна).
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win = target;
  target.setAlwaysOnTop(true, 'screen-saver');
  target.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  target.once('ready-to-show', () => {
    if (!quitting && win === target && !target.isDestroyed()) {
      target.showInactive();
      updateTray();
    }
  });
  // Alt+F4 и системное «Закрыть» прячут окно; «Выход» действительно завершает Инея.
  target.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    target.hide();
    updateTray();
  });
  target.on('closed', () => {
    if (win !== target) return;
    win = null;
    rendererReady = false;
    updateTray();
  });
  // Отпустили окно после перетаскивания: у края экрана оно прилипает вплотную.
  target.on('moved', () => {
    if (target.isDestroyed() || win !== target) return;
    const b = target.getBounds();
    const snapped = snapToEdges(b, screen.getDisplayMatching(b).workArea);
    if (snapped.x !== b.x || snapped.y !== b.y) target.setBounds(snapped);
    saveBounds();
  });
  return target;
}

function showWindow() {
  const target = createWindow();
  if (!target) return;
  if (rendererReady) target.showInactive();
  updateTray();
}

// Пункт трея «Вернуть окно в угол»: если окно потерялось или мешает.
function resetPosition() {
  const target = createWindow();
  if (!target) return;
  const b = target.getBounds();
  target.setBounds(defaultBounds(screen.getPrimaryDisplay().workArea, WIDTH, b.height));
  saveBounds();
  showWindow();
}

function showArchive() {
  if (quitting) return;
  archiveOnReady = true;
  showWindow();
  if (rendererReady) {
    archiveOnReady = false;
    send('iney:show-archive');
  }
}

function toggleWindow() {
  if (quitting) return;
  if (!hasWindow()) { showWindow(); return; }
  if (win.isVisible()) win.hide();
  else showWindow();
  updateTray();
}

function setConnected(on, provider = 'claude') {
  const integration = provider === 'codex' ? codexHooks : hooks;
  try {
    if (on) integration.install();
    else integration.uninstall();
  } catch (err) {
    send('iney:error', `Не удалось изменить настройки ${provider === 'codex' ? 'Codex' : 'Claude Code'}: ${err.message}`);
  }
  sendStatus();
  updateTray();
}

// Пункты меню в трее.
function trayTemplate() {
  const connected = hooks.installed();
  return [
    { label: hasWindow() && win.isVisible() ? 'Скрыть Инея' : 'Показать Инея', click: toggleWindow },
    { label: 'Открыть архив', click: showArchive },
    { label: 'Вернуть окно в угол', click: resetPosition },
    {
      label: 'Компактный вид (одна строка)',
      type: 'checkbox',
      checked: prefs.get('compact'),
      click: () => setCompact(!prefs.get('compact')),
    },
    { type: 'separator' },
    {
      label: 'Запускать вместе с Windows',
      type: 'checkbox',
      checked: prefs.get('autostart'),
      click: () => {
        prefs.set('autostart', !prefs.get('autostart'));
        applyAutostart();
        updateTray();
      },
    },
    {
      label: 'Звук',
      type: 'checkbox',
      checked: prefs.get('sound'),
      click: () => {
        prefs.set('sound', !prefs.get('sound'));
        send('iney:prefs', prefs.all());
        updateTray();
      },
    },
    {
      label: 'Подключён к Claude Code',
      type: 'checkbox',
      checked: connected,
      click: () => setConnected(!connected),
    },
    {
      label: 'Подключён к Codex (проверьте хуки в Codex)',
      type: 'checkbox',
      checked: codexHooks.installed(),
      click: () => setConnected(!codexHooks.installed(), 'codex'),
    },
    { label: 'Открыть журнал событий', click: () => shell.showItemInFolder(logFile()) },
    { type: 'separator' },
    { label: 'Выход', click: () => app.quit() },
  ];
}

function updateTray() {
  if (quitting || !tray || tray.isDestroyed?.()) return;
  tray.setContextMenu(Menu.buildFromTemplate(trayTemplate()));
  updateTrayTooltip();
}

// Подсказка при наведении на значок: «Иней: 2 задачи, 1 ждёт вас».
function updateTrayTooltip() {
  if (quitting || !tray || tray.isDestroyed?.()) return;
  const all = sessions.list();
  tray.setToolTip(summaryLine(all.filter((s) => s.card), all.length));
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('Иней');
  tray.on('click', toggleWindow);
  updateTray();
}

function send(channel, payload) {
  if (!quitting && rendererReady && hasWindow() && !win.webContents.isDestroyed?.()) win.webContents.send(channel, payload);
}

function sendStatus() {
  send('iney:status', { connected: hooks.installed() || codexHooks.installed(), codex: codexHooks.installed(), settingsPath: hooks.settingsPath() });
  send('iney:prefs', prefs.all());
  sendSessions();
}

function sendSessions() {
  const all = sessions.list();
  updateTrayTooltip();
  send('iney:sessions', {
    overall: sessions.overall(),
    characterState: sessions.characterState(),
    list: all.filter((s) => s.card),
    openCount: all.length,
    archiveCount: archive ? archive.list().length : 0,
  });
}

// Ответ инструмента бывает огромным (содержимое файла) — в журнал пишем начало.
function forLog(record) {
  if (record.tool_response === undefined) return record;
  const text = typeof record.tool_response === 'string' ? record.tool_response : JSON.stringify(record.tool_response);
  return text.length > 2000 ? { ...record, tool_response: text.slice(0, 2000) + '…' } : record;
}

// Чтение ответа гасит только праздничную позу; карточка и статус «Готово» остаются.
const reading = new ReadingTracker();
function logEvent(name, extra = {}) {
  fs.appendFile(logFile(), JSON.stringify({ received_at: new Date().toISOString(), hook_event_name: name, ...extra }) + '\n', () => {});
}
function onForeground(win) {
  const before = reading.provider;
  reading.onForeground(win);
  if (before !== reading.provider) {
    if (before) logEvent(before === 'codex' ? 'IneyCodexBlur' : 'IneyClaudeBlur', { window: win.name });
    if (reading.provider) logEvent(reading.provider === 'codex' ? 'IneyCodexFocus' : 'IneyClaudeFocus', { window: win.name });
  }
}
function seeIfReading(now = Date.now()) {
  const ids = reading.readFinished(sessions, now);
  if (!ids.length) return;
  for (const id of ids) fs.appendFile(logFile(), JSON.stringify({ received_at: new Date(now).toISOString(), session_id: id, hook_event_name: reading.provider === 'codex' ? 'IneyReadInCodex' : 'IneyReadInClaude' }) + '\n', () => {});
  sendSessions();
}

// Карточки сессий без событий убираем по тайм-ауту (условие С4).
// «Стоп» в приложении Claude не присылает событий хука, только пишет отметку
// в файл переписки — поэтому у сессий в работе заглядываем в конец этого файла.
function startSweeper() {
  setInterval(() => {
    if (sessions.sweep(Date.now()).length) sendSessions();
  }, 15 * 1000).unref();
  setInterval(() => {
    let changed = false;
    for (const t of sessions.activeTranscripts()) {
      const lines = readTailLines(t.path);
      // Настоящее название сессии приложение пишет в файл переписки чуть позже начала задачи.
      if (sessions.refreshTitle(t.id, lines)) changed = true;
      const at = findInterrupt(lines, t.since);
      if (at != null && sessions.interrupt(t.id, at)) {
        changed = true;
        fs.appendFile(logFile(), JSON.stringify({ received_at: new Date().toISOString(), session_id: t.id, hook_event_name: 'IneyInterruptDetected' }) + '\n', () => {});
      }
    }
    if (changed) sendSessions();
  }, 2000).unref();
  setInterval(() => seeIfReading(), 1000).unref();
  if (!process.env.INEY_NO_FOREGROUND) {
    const stop = watchForeground(onForeground);
    app.on('will-quit', stop);
  }
}

// Хук Claude Code присылает сюда JSON события. Отвечаем пустым телом:
// для некоторых событий Claude Code добавляет вывод хука в контекст.
function startServer() {
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/iney/event') {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 50_000_000) req.destroy();
    });
    req.on('end', () => {
      res.writeHead(204).end();
      let event;
      try {
        event = JSON.parse(body);
      } catch {
        event = { hook_event_name: 'unparsed', raw: body.slice(0, 2000) };
      }
      const record = { received_at: new Date().toISOString(), ...event };
      fs.appendFile(logFile(), JSON.stringify(forLog(record)) + '\n', () => {});
      const changed = sessions.apply(record, Date.now());
      // Сессию видим впервые (Иней запустили посреди работы) — название и план берём из файла переписки.
      for (const p of sessions.pendingRecovery()) sessions.recover(p.id, recoverFromTranscript(readTailLines(p.path, 2 * 1024 * 1024)));
      if (changed) sendSessions();
    });
  });
  server.on('error', (err) => {
    send('iney:error', `Порт ${hooks.PORT} занят, события не принимаются (${err.code})`);
  });
  server.listen(hooks.PORT, '127.0.0.1');
}

app.on('before-quit', () => { quitting = true; });
app.on('second-instance', showWindow);
// Подписка сама сохраняет приложение с треем; это событие не передаёт Event.
app.on('window-all-closed', () => {});

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('com.se1d0m.iney');
  archive = new Archive(path.join(dataDir(), 'archive.json'));
  prefs = new Prefs(path.join(dataDir(), 'prefs.json'));
  applyAutostart(); // в том числе обновляет хуки старой версии
  createWindow();
  createTray();
  startServer();
  startSweeper();
  // The fake Electron used by core tests has no native HWND.
  if (process.platform === 'win32' && typeof win?.getNativeWindowHandle === 'function') {
    snowBridge = startSnowBridge({ getWindow: () => hasWindow() ? win : null, notify: on => { if (rendererReady && hasWindow()) send('iney:snow-active', on); } });
    app.on('will-quit', () => snowBridge.stop());
  }
  ipcMain.on('iney:snow-geometry', (event, geometry) => snowBridge?.publish(event, geometry));
  ipcMain.handle('iney:connect', (_e, provider) => setConnected(true, provider));
  ipcMain.handle('iney:hide', () => toggleWindow());
  ipcMain.on('iney:ready', (event) => {
    if (quitting || !hasWindow() || (event?.sender && event.sender !== win.webContents)) return;
    rendererReady = true;
    send('iney:snow-active', Boolean(snowBridge?.active));
    sendStatus();
    if (archiveOnReady) {
      archiveOnReady = false;
      send('iney:show-archive');
    }
  });
  // Вы посмотрели законченную задачу — карточка уходит в архив.
  ipcMain.handle('iney:see', (_e, id) => {
    if (sessions.see(String(id))) sendSessions();
  });
  ipcMain.handle('iney:archive', () => archive.list());
  ipcMain.on('iney:resize', (_e, height, width) => resizeTo(Number(height) || HEIGHT, Number(width) || WIDTH));
  ipcMain.on('iney:compact', (_e, on) => setCompact(on));
  // Над прозрачными местами (вокруг лисёнка) окно пропускает щелчки к окнам под ним,
  // но продолжает получать движение мыши, чтобы вернуть щелчки над карточкой и лисёнком.
  ipcMain.on('iney:through', (_e, on) => {
    if (win && !win.isDestroyed()) win.setIgnoreMouseEvents?.(Boolean(on), { forward: true });
  });
  // Правый щелчок по окну — то же меню, что в трее: в игре на весь экран трея не видно.
  ipcMain.on('iney:menu', () => {
    if (win && !win.isDestroyed()) Menu.buildFromTemplate(trayTemplate()).popup({ window: win });
  });
});
