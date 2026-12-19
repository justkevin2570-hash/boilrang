// Places each numbered marker just beside the element it points to (left by default, data-pos="right" for the right side).
window.addEventListener('load', () => {
  for (const co of document.querySelectorAll('.co[data-for]')) {
    const screen = co.closest('.screen');
    const t = screen.querySelector(co.dataset.for);
    if (!t) continue;
    const s = screen.getBoundingClientRect(), r = t.getBoundingClientRect();
    const x = co.dataset.pos === 'right' ? r.right - s.left + 6 : r.left - s.left - 40;
    co.style.left = Math.max(4, x) + 'px';
    co.style.top = Math.max(4, r.top - s.top + Math.min(r.height, 44) / 2 - 17) + 'px';
  }
});
