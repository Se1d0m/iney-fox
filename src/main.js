const { app, BrowserWindow, Tray, Menu, ipcMain, shell, screen, nativeImage } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const hooks = require('./hooks');
const { Sessions, findInterrupt, recoverFromTranscript } = require('./sessions');
const { readTailLines } = require('./transcript');
const { Archive } = require('./archive');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const WIDTH = 340;
const HEIGHT = 120; // начальная высота; дальше окно подстраивается под содержимое
const MIN_HEIGHT = 80;
const MAX_HEIGHT = 560;

let win = null;
let tray = null;

const dataDir = () => app.getPath('userData');
const logFile = () => path.join(dataDir(), 'events.jsonl');
const stateFile = () => path.join(dataDir(), 'window.json');

// Законченные задачи уходят в архив (кнопка «Архив» внизу окна).
let archive = null;

// Тайм-аут карточки без событий, минуты. INEY_SESSION_TIMEOUT_MIN — для проверок.
const SESSION_TIMEOUT_MIN = Number(process.env.INEY_SESSION_TIMEOUT_MIN) || 10;
const sessions = new Sessions({
  timeoutMs: SESSION_TIMEOUT_MIN * 60 * 1000,
  onFinish: (record) => {
    archive?.add(record);
  },
});

// Окно растёт вверх от нижнего края: запоминаем левый край и низ окна.
function loadBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    const bottom = b.bottom ?? b.y + 200; // в 0.1.x хранился верх окна высотой 200
    // Если монитор, где стояло окно, отключили, возвращаемся к позиции по умолчанию.
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return b.x >= a.x && bottom - 1 >= a.y && b.x < a.x + a.width && bottom - 1 < a.y + a.height;
    });
    if (visible) return { x: b.x, y: bottom - HEIGHT };
  } catch {}
  const a = screen.getPrimaryDisplay().workArea;
  return { x: a.x + a.width - WIDTH - 24, y: a.y + a.height - HEIGHT - 24 };
}

function saveBounds() {
  if (!win) return;
  const { x, y, height } = win.getBounds();
  try {
    fs.writeFileSync(stateFile(), JSON.stringify({ x, y, bottom: y + height }));
  } catch {}
}

// Окно подгоняет высоту под карточки, низ остаётся на месте.
function resizeTo(height) {
  if (!win || win.isDestroyed()) return;
  const h = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(height)));
  const b = win.getBounds();
  if (b.height === h) return;
  win.setBounds({ x: b.x, y: b.y + b.height - h, width: WIDTH, height: h });
}

function createWindow() {
  win = new BrowserWindow({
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
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.showInactive());
  win.on('moved', saveBounds);
}

function toggleWindow() {
  if (!win) return;
  if (win.isVisible()) win.hide();
  else win.showInactive();
  updateTray();
}

function setConnected(on) {
  try {
    if (on) hooks.install();
    else hooks.uninstall();
  } catch (err) {
    send('iney:error', `Не удалось изменить настройки Claude Code: ${err.message}`);
  }
  sendStatus();
  updateTray();
}

function updateTray() {
  if (!tray) return;
  const connected = hooks.installed();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: win?.isVisible() ? 'Скрыть Инея' : 'Показать Инея', click: toggleWindow },
      { type: 'separator' },
      {
        label: 'Подключён к Claude Code',
        type: 'checkbox',
        checked: connected,
        click: () => setConnected(!connected),
      },
      { label: 'Открыть журнал событий', click: () => shell.showItemInFolder(logFile()) },
      { type: 'separator' },
      { label: 'Выход', click: () => app.quit() },
    ]),
  );
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('Иней');
  tray.on('click', toggleWindow);
  updateTray();
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function sendStatus() {
  send('iney:status', { connected: hooks.installed(), settingsPath: hooks.settingsPath() });
  sendSessions();
}

function sendSessions() {
  const all = sessions.list();
  send('iney:sessions', {
    overall: sessions.overall(),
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
      const at = findInterrupt(readTailLines(t.path), t.since);
      if (at != null && sessions.interrupt(t.id, at)) {
        changed = true;
        fs.appendFile(logFile(), JSON.stringify({ received_at: new Date().toISOString(), session_id: t.id, hook_event_name: 'IneyInterruptDetected' }) + '\n', () => {});
      }
    }
    if (changed) sendSessions();
  }, 2000).unref();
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

app.on('second-instance', () => win?.showInactive());
app.on('window-all-closed', (e) => e.preventDefault());

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('com.se1d0m.iney');
  hooks.upgrade();
  archive = new Archive(path.join(dataDir(), 'archive.json'));
  createWindow();
  createTray();
  startServer();
  startSweeper();
  ipcMain.handle('iney:connect', () => setConnected(true));
  ipcMain.handle('iney:hide', () => toggleWindow());
  ipcMain.on('iney:ready', sendStatus);
  // Вы посмотрели законченную задачу — карточка уходит в архив.
  ipcMain.handle('iney:see', (_e, id) => {
    if (sessions.see(String(id))) sendSessions();
  });
  ipcMain.handle('iney:archive', () => archive.list());
  ipcMain.on('iney:resize', (_e, height) => resizeTo(Number(height) || HEIGHT));
});
