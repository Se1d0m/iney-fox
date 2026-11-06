// Какое окно сейчас активно. Нужно, чтобы понять, что вы читаете ответ Claude:
// переключились в приложение Claude (или в терминал с Claude Code) — значит, законченную
// задачу вы увидели, и лисёнку больше не нужно прыгать «готово».
//
// Electron не знает активное окно чужих программ, поэтому рядом работает один фоновый
// PowerShell: раз в секунду смотрит активное окно и пишет строку, только когда оно сменилось.
// Он сам завершается, когда Иней закрыт.

const { spawn } = require('child_process');

// Окна, в которых вы читаете ответы Claude.
const TERMINALS = new Set(['windowsterminal', 'powershell', 'pwsh', 'cmd', 'code', 'conhost', 'alacritty', 'wezterm-gui']);
function isClaudeWindow(win) {
  if (!win) return false;
  const name = String(win.name || '').toLowerCase();
  const title = String(win.title || '');
  if (name === 'claude') return true; // приложение Claude
  return TERMINALS.has(name) && /claude/i.test(title); // Claude Code в терминале или редакторе
}

function isCodexWindow(win) {
  if (!win) return false;
  const name = String(win.name || '').toLowerCase();
  return name === 'codex' || name === 'chatgpt' ||
    /[\\/]OpenAI\.Codex_[^\\/]+[\\/]/i.test(String(win.path || '')) ||
    (TERMINALS.has(name) && /codex/i.test(String(win.title || '')));
}

// Чтение подтверждается только после непрерывного пребывания в окне помощника
// и короткой паузы после завершения ответа. Статус задачи при этом не меняется.
class ReadingTracker {
  constructor({ dwellMs = 1500 } = {}) {
    this.dwellMs = dwellMs;
    this.provider = null;
    this.since = null;
  }
  onForeground(win, now = Date.now()) {
    const provider = isCodexWindow(win) ? 'codex' : isClaudeWindow(win) ? 'claude' : null;
    if (provider !== this.provider) {
      this.provider = provider;
      this.since = provider ? now : null;
    }
  }
  readFinished(sessions, now = Date.now()) {
    if (!this.provider || now - this.since < this.dwellMs) return [];
    return sessions.readFinished(now, this.dwellMs, this.provider);
  }
}

// Строка от PowerShell: «имя процесса<TAB>заголовок окна».
function parseLine(line) {
  const text = String(line || '').replace(/\r$/, '');
  if (!text) return null;
  const [name, title = '', executable = ''] = text.split('\t');
  return executable ? { name, title, path: executable } : { name, title };
}

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class IneyFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
}
"@
$parent = [int]$args[0]
$last = $null
while ($true) {
  if (-not (Get-Process -Id $parent)) { exit }
  $h = [IneyFg]::GetForegroundWindow()
  $p = [uint32]0
  [void][IneyFg]::GetWindowThreadProcessId($h, [ref]$p)
  $sb = New-Object Text.StringBuilder 512
  [void][IneyFg]::GetWindowText($h, $sb, 512)
  $foregroundProcess = Get-Process -Id $p
  $name = $foregroundProcess.ProcessName
  $line = "$name\`t$($sb.ToString() -replace '[\\r\\n\\t]', ' ')\`t$($foregroundProcess.Path)"
  if ($line -ne $last) { [Console]::Out.WriteLine($line); [Console]::Out.Flush(); $last = $line }
  Start-Sleep -Milliseconds 1000
}
`;

// Следить за активным окном. onChange({ name, title }) — при каждой смене.
// Возвращает функцию остановки. Не на Windows — ничего не делает.
function watchForeground(onChange, { spawnFn = spawn, platform = process.platform, pid = process.pid } = {}) {
  if (platform !== 'win32') return () => {};
  let child = null;
  let stopped = false;
  let buf = '';
  const start = () => {
    if (stopped) return;
    const encoded = Buffer.from(`& { ${SCRIPT} } ${pid}`, 'utf16le').toString('base64');
    try {
      child = spawnFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return;
    }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const win = parseLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (win) onChange(win);
      }
    });
    child.on('error', () => {});
    // Если PowerShell упал — перезапускаем через минуту.
    child.on('exit', () => {
      child = null;
      if (!stopped) setTimeout(start, 60 * 1000).unref?.();
    });
  };
  start();
  return () => {
    stopped = true;
    try {
      child?.kill();
    } catch {}
  };
}

module.exports = { isClaudeWindow, isCodexWindow, ReadingTracker, parseLine, watchForeground, SCRIPT };
