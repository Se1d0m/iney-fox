// Optional local geometry bridge. No session text, network listener or animation changes.
const net = require('node:net');
const PIPE = "\\\\.\\pipe\\SNOW.Iney.v1";

function validGeometry(g) {
  if (!g || !Number.isFinite(g.width) || !Number.isFinite(g.height) || g.width < 100 || g.width > 4000 || g.height < 20 || g.height > 4000) return false;
  const rect = r => r && [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= g.width + 1 && r.y + r.h <= g.height + 1;
  const radius = n => n === undefined || (Number.isFinite(n) && n >= 0 && n <= Math.min(g.card?.w || 0, g.card?.h || 0) / 2);
  return rect(g.card) && radius(g.leftRadius) && radius(g.rightRadius) && Array.isArray(g.masks) && g.masks.length <= 12 && g.masks.every(rect) && Array.isArray(g.paws) && g.paws.length <= 4 && g.paws.every(rect) && typeof g.pose === 'string' && g.pose.length <= 24;
}

function startSnowBridge({ getWindow, notify, connect = net.createConnection, retryMs = 5000 }) {
  let socket, retry, stopped = false, active = false;
  function state(on) { active = on; notify(on); }
  function open() {
    if (stopped) return;
    socket = connect(PIPE);
    socket.on('connect', () => state(true));
    socket.on('error', () => {}); // SNOW is optional; ENOENT is normal.
    socket.on('close', () => {
      state(false);
      if (!stopped) { retry = setTimeout(open, retryMs); retry.unref?.(); }
    });
  }
  open();
  return {
    get active() { return active; },
    publish(event, geometry) {
      const win = getWindow();
      if (!active || !socket?.writable || socket.writableLength > 8192 || !win || win.isDestroyed() || !win.isVisible() || event.sender !== win.webContents || !validGeometry(geometry)) return false;
      const handle = win.getNativeWindowHandle();
      const hwnd = (handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0))).toString();
      const packet = JSON.stringify({ ...geometry, hwnd, pid: process.pid }) + '\n';
      if (Buffer.byteLength(packet) > 8192) return false;
      socket.write(packet);
      return true;
    },
    stop() { stopped = true; clearTimeout(retry); state(false); socket?.destroy(); },
  };
}
module.exports = { startSnowBridge, validGeometry, PIPE };
