const { app, BrowserWindow, Tray, Menu, ipcMain, shell, screen, nativeImage } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const hooks = require('./hooks');
const { Sessions, findInterrupt } = require('./sessions');
const { readTailLines } = require('./transcript');

// Тайм-аут карточки без событий, минуты. INEY_SESSION_TIMEOUT_MIN — для проверок.
const SESSION_TIMEOUT_MIN = Number(process.env.INEY_SESSION_TIMEOUT_MIN) || 10;
const sessions = new Sessions({ timeoutMs: SESSION_TIMEOUT_MIN * 60 * 1000 });

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const WIDTH = 300;
const HEIGHT = 200;

let win = null;
let tray = null;

const dataDir = () => app.getPath('userData');
const logFile = () => path.join(dataDir(), 'events.jsonl');
const stateFile = () => path.join(dataDir(), 'window.json');

function loadBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    // Если монитор, где стояло окно, отключили, возвращаемся к позиции по умолчанию.
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return b.x >= a.x && b.y >= a.y && b.x < a.x + a.width && b.y < a.y + a.height;
    });
    if (visible) return { x: b.x, y: b.y };
  } catch {}
  const a = screen.getPrimaryDisplay().workArea;
  return { x: a.x + a.width - WIDTH - 24, y: a.y + a.height - HEIGHT - 24 };
}

function saveBounds() {
  if (!win) return;
  const { x, y } = win.getBounds();
  try {
    fs.writeFileSync(stateFile(), JSON.stringify({ x, y }));
  } catch {}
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
  send('iney:sessions', { overall: sessions.overall(), list: sessions.list() });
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
      if (body.length > 1_000_000) req.destroy();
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
      fs.appendFile(logFile(), JSON.stringify(record) + '\n', () => {});
      send('iney:event', record);
      if (sessions.apply(record, Date.now())) sendSessions();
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
  createWindow();
  createTray();
  startServer();
  startSweeper();
  ipcMain.handle('iney:connect', () => setConnected(true));
  ipcMain.handle('iney:hide', () => toggleWindow());
  ipcMain.on('iney:ready', sendStatus);
});
