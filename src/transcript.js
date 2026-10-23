// Чтение конца файла переписки сессии (JSONL). Файл бывает большим, поэтому
// читаем только последние байты и отбрасываем первую, обрезанную строку.
const fs = require('fs');

function readTailLines(file, maxBytes = 64 * 1024) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split(/\r?\n/).filter((l) => l.trim());
    if (start > 0) lines.shift();
    return lines;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

module.exports = { readTailLines };
