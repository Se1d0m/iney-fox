// Где ставить окно Инея. Чистые функции без Electron — проверяются тестами.
// Прямоугольники: { x, y, width, height }, рабочая область экрана (без панели задач) — так же.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Окно поменяло высоту. В верхней половине экрана оно растёт вниз (верх на месте),
// в нижней — вверх (низ на месте). За края рабочей области не выходит.
function placeAfterResize(b, height, area) {
  const topHalf = b.y + b.height / 2 < area.y + area.height / 2;
  const y = topHalf ? b.y : b.y + b.height - height;
  return {
    x: clamp(b.x, area.x, area.x + area.width - b.width),
    y: clamp(y, area.y, area.y + Math.max(0, area.height - height)),
    width: b.width,
    height,
  };
}

const inside = (px, py, a) => px >= a.x && px < a.x + a.width && py >= a.y && py < a.y + a.height;

// Положение при запуске по сохранённому { x, y, bottom }. Если тот экран отключили —
// правый нижний угол основного экрана.
function restoreBounds(saved, areas, primary, width, height, margin = 24) {
  const fallback = { x: primary.x + primary.width - width - margin, y: primary.y + primary.height - height - margin, width, height };
  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return fallback;
  const bottom = Number.isFinite(saved.bottom) ? saved.bottom : saved.y + 200; // в 0.1.x хранился только верх окна высотой 200
  const midY = (saved.y + bottom) / 2;
  const area = areas.find((a) => inside(saved.x + width / 2, midY, a)) || areas.find((a) => inside(saved.x, midY, a));
  if (!area) return fallback;
  const topHalf = midY < area.y + area.height / 2;
  return placeAfterResize({ x: saved.x, y: topHalf ? saved.y : bottom - height, width, height }, height, area);
}

module.exports = { placeAfterResize, restoreBounds };
