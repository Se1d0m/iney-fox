// Где ставить окно Инея. Чистые функции без Electron — проверяются тестами.
// Прямоугольники: { x, y, width, height }, рабочая область экрана (без панели задач) — так же.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Окно поменяло высоту. В верхней половине экрана оно растёт вниз (верх на месте),
// в нижней — вверх (низ на месте). За края рабочей области не выходит.
// Ширина меняется так же: в правой половине экрана на месте остаётся правый край.
function placeAfterResize(b, height, area, width = b.width) {
  const topHalf = b.y + b.height / 2 < area.y + area.height / 2;
  const rightHalf = b.x + b.width / 2 > area.x + area.width / 2;
  const y = topHalf ? b.y : b.y + b.height - height;
  const x = rightHalf ? b.x + b.width - width : b.x;
  return {
    x: clamp(x, area.x, area.x + Math.max(0, area.width - width)),
    y: clamp(y, area.y, area.y + Math.max(0, area.height - height)),
    width,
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

// Окно отпустили после перетаскивания: если край окна ближе threshold к краю рабочей
// области, ставим вплотную. Заодно возвращаем окно, если его вытащили за край.
const SNAP_PX = 20;
function snapToEdges(b, area, threshold = SNAP_PX) {
  let { x, y } = b;
  const right = area.x + area.width - b.width;
  const bottom = area.y + area.height - b.height;
  if (Math.abs(x - area.x) <= threshold || x < area.x) x = area.x;
  else if (Math.abs(x - right) <= threshold || x > right) x = right;
  if (Math.abs(y - area.y) <= threshold || y < area.y) y = area.y;
  else if (Math.abs(y - bottom) <= threshold || y > bottom) y = Math.max(area.y, bottom);
  return { x, y, width: b.width, height: b.height };
}

// Положение по умолчанию: правый нижний угол основного экрана с отступом.
function defaultBounds(primary, width, height, margin = 24) {
  return { x: primary.x + primary.width - width - margin, y: primary.y + primary.height - height - margin, width, height };
}

module.exports = { placeAfterResize, restoreBounds, snapToEdges, defaultBounds, SNAP_PX };
