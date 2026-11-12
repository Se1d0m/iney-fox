// DOM/SVG positions already include CSS animation transforms. Sample only while
// SNOW is connected; the existing fox animation runs independently.
(() => {
  let timer, previous = '', heartbeat = 0;
  function box(element, foot = false) {
    if (!element) return null;
    const r = element.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    const x = Math.max(0, r.left), y = Math.max(0, foot ? r.bottom - Math.min(10, r.height) : r.top);
    const right = Math.min(innerWidth, r.right), bottom = Math.min(innerHeight, r.bottom);
    if (right <= x || bottom <= y) return null;
    return { x, y, w: right - x, h: bottom - y };
  }
  function sample() {
    if (document.hidden) return;
    const root = document.getElementById('root');
    const card = box(root);
    if (!card) return;
    const style = getComputedStyle(root);
    const radius = value => {
      const n = parseFloat(value) || 0;
      return Math.max(0, Math.min(card.w / 2, card.h / 2, value.includes('%') ? card.w * n / 100 : n));
    };
    const fox = document.querySelector('.iney-fox');
    const compact = document.body.classList.contains('compact');
    const masks = compact ? [] : [...document.querySelectorAll('.fx-torso, .fx-head, .fx-ear, .fx-tail-sway, .fx-curl-breath, .fx-leg')].map(e => box(e)).filter(Boolean);
    const paws = compact ? [] : [...document.querySelectorAll('.fx-leg')].map(e => box(e, true)).filter(Boolean);
    const g = { width: innerWidth, height: innerHeight, card, leftRadius: radius(style.borderTopLeftRadius), rightRadius: radius(style.borderTopRightRadius), masks, paws, pose: compact ? 'compact' : fox?.dataset.pose || 'idle' };
    const encoded = JSON.stringify(g);
    const now = performance.now();
    if (encoded !== previous || now - heartbeat >= 1000) {
      window.iney.snowGeometry(g); previous = encoded; heartbeat = now;
    }
  }
  window.iney.onSnowActive?.(on => {
    clearInterval(timer); timer = null; previous = '';
    if (on) { sample(); timer = setInterval(sample, 50); }
  });
})();
