/* Small DOM helpers shared by the Farmer and Researcher dashboards */

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/** Inline icon from the sprite in icons.js, e.g. icon('check') */
export const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;

/** Escapes text before it goes into HTML (file names, OCR text and other user content). */
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Short message at the bottom of the screen. Needs an element with id="toast". */
let toastTimer;
export function toast(msg, ms = 2400) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
