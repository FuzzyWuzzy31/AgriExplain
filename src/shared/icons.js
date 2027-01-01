/* Shared SVG icon sprite. Use in HTML as: <svg><use href="#i-NAME"/></svg>, or icon('NAME') from ui.js */
const s = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const icons = {
  leaf: `<path d="M5 19c0-8 5-14 15-15-1 10-7 15-15 15Z" ${s}/><path d="M5 19c3-4 6-7 10-9" ${s}/>`,
  sun: `<circle cx="12" cy="12" r="4" ${s}/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" ${s}/>`,
  home: `<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9Z" ${s}/>`,
  camera: `<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" ${s}/><circle cx="12" cy="13.5" r="3.5" ${s}/>`,
  image: `<rect x="3" y="4" width="18" height="16" rx="2" ${s}/><circle cx="9" cy="9.5" r="1.8" fill="currentColor"/><path d="m4 18 5-5 4 4 3-3 4 4" ${s}/>`,
  pdf: `<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" ${s}/><path d="M14 3v5h5M8.5 13h7M8.5 17h5" ${s}/>`,
  chart: `<path d="M4 20h16M7 16v-5M12 16V6M17 16v-8" ${s}/>`,
  clock: `<circle cx="12" cy="12" r="8.5" ${s}/><path d="M12 7.5V12l3 2" ${s}/>`,
  user: `<circle cx="12" cy="8.5" r="4" ${s}/><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5" ${s}/>`,
  users: `<circle cx="9" cy="8.5" r="3.5" ${s}/><path d="M2.5 19.5c1-3.2 3.4-5 6.5-5s5.5 1.8 6.5 5M15.5 5.2a3.5 3.5 0 0 1 0 6.6M18 14.8c1.7.7 2.9 2.3 3.5 4.7" ${s}/>`,
  back: `<path d="M15 5 8 12l7 7" ${s} stroke-width="2.2"/>`,
  chev: `<path d="m9 5 7 7-7 7" ${s} stroke-width="2.2"/>`,
  bell: `<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Z" ${s}/><path d="M10 20.5a2 2 0 0 0 4 0" ${s}/>`,
  check: `<path d="m5 12.5 4.5 4.5L19 7.5" ${s} stroke-width="2.4"/>`,
  x: `<path d="M6 6l12 12M18 6 6 18" ${s} stroke-width="2.2"/>`,
  minus: `<path d="M6 12h12" ${s} stroke-width="2.4"/>`,
  stop: `<rect x="6.5" y="6.5" width="11" height="11" rx="2" ${s}/>`,
  speaker: `<path d="M4 10v4h4l5 4V6L8 10H4Z" ${s}/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11" ${s}/>`,
  bookmark: `<path d="M6 4h12v17l-6-4-6 4V4Z" ${s}/>`,
  share: `<circle cx="6" cy="12" r="2.5" ${s}/><circle cx="18" cy="6" r="2.5" ${s}/><circle cx="18" cy="18" r="2.5" ${s}/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6" ${s}/>`,
  search: `<circle cx="11" cy="11" r="6.5" ${s}/><path d="m16 16 4 4" ${s}/>`,
  flash: `<path d="M13 3 5 14h6l-1 7 8-11h-6l1-7Z" ${s}/>`,
  sparkle: `<path d="M12 3c.8 4.6 2.4 6.2 7 7-4.6.8-6.2 2.4-7 7-.8-4.6-2.4-6.2-7-7 4.6-.8 6.2-2.4 7-7Z" ${s}/>`,
  flag: `<path d="M5 21V4M5 4h11l-2 4 2 4H5" ${s}/>`,
  globe: `<circle cx="12" cy="12" r="8.5" ${s}/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5Z" ${s}/>`,
  text: `<path d="M4 7V5h11v2M9.5 5v14M7.5 19h4M14 12v-1.5h6V12M17 10.5V19M15.5 19h3" ${s}/>`,
  info: `<circle cx="12" cy="12" r="8.5" ${s}/><path d="M12 11v5.5M12 7.6v.2" ${s} stroke-width="2.2"/>`,
  help: `<circle cx="12" cy="12" r="8.5" ${s}/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5v.4M12 16.6v.2" ${s} stroke-width="2.2"/>`,
  scan: `<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10" ${s}/>`,
  upload: `<path d="M12 16V4M7 9l5-5 5 5M5 16v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3" ${s}/>`,
  download: `<path d="M12 4v12M7 11l5 5 5-5M5 16v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3" ${s}/>`,
  shield: `<path d="M12 3 5 6v6c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9V6l-7-3Z" ${s}/>`,
  grid: `<rect x="4" y="4" width="7" height="7" rx="1.5" ${s}/><rect x="13" y="4" width="7" height="7" rx="1.5" ${s}/><rect x="4" y="13" width="7" height="7" rx="1.5" ${s}/><rect x="13" y="13" width="7" height="7" rx="1.5" ${s}/>`,
  files: `<path d="M8 3h7l4 4v11a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" ${s}/><path d="M4 7v13a1 1 0 0 0 1 1h10" ${s}/>`,
  play: `<path d="M7 5v14l12-7L7 5Z" ${s}/>`,
  clipboard: `<rect x="5" y="4.5" width="14" height="17" rx="2" ${s}/><path d="M9 4.5V3h6v1.5M9 11l2 2 4-4M9 17h6" ${s}/>`,
  coin: `<circle cx="12" cy="12" r="8.5" ${s}/><path d="M14.5 9.2c-.5-.8-1.4-1.2-2.5-1.2-1.4 0-2.5.8-2.5 1.9 0 2.6 5 1.3 5 4 0 1.1-1.1 1.9-2.5 1.9-1.1 0-2-.5-2.5-1.2M12 6.5V8M12 16v1.5" ${s}/>`,
  logout: `<path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M15 8l4 4-4 4M19 12H9" ${s}/>`,
  lock: `<rect x="5" y="10.5" width="14" height="10" rx="2" ${s}/><path d="M8 10.5V8a4 4 0 1 1 8 0v2.5" ${s}/>`,
  menu: `<path d="M4 7h16M4 12h16M4 17h16" ${s}/>`,
};
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${
  Object.entries(icons).map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24">${v}</symbol>`).join('')}</svg>`;
export function injectIcons() {
  document.body.insertAdjacentHTML('afterbegin', sprite);
}
