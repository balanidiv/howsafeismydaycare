import { SITE_NAME } from "./config.js";

const iconPaths = {
  share: '<path d="M12 3v12m-5-7 5-5 5 5M5 12H3v9h18v-9h-2"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 4V3H3v12h1"/>',
  printer: '<path d="M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11.5h.1"/>',
  compare: '<rect x="2.5" y="5" width="7.5" height="14" rx="1.6"/><rect x="14" y="5" width="7.5" height="14" rx="1.6"/>',
  search: '<circle cx="10.3" cy="10.3" r="7.1"/><path d="m15.6 15.6 5.1 5.1"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  reset: '<path d="M3.5 11a8.4 8.4 0 1 1 2 6.6M3.5 4.5V11H10"/>',
  bell: '<path d="M4 17h16c-1.8-2.6-2.1-4.1-2.1-7a5.9 5.9 0 1 0-11.8 0c0 2.9-.3 4.4-2.1 7Z"/><path d="M10 20a2.5 2.5 0 0 0 4 0M12 2v2"/>',
  back: '<path d="M20 12H4m7-7-7 7 7 7"/>',
  forward: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  out: '<path d="M6 18 18 6M7 6h11v11"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.4M3 12h.4M3 19h.4"/>',
  graph:
    '<path d="M4 12h16"/><circle cx="4" cy="12" r="2.5" fill="currentColor"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><circle cx="20" cy="12" r="2.5" fill="currentColor"/>',
  info: '<circle cx="12" cy="12" r="9.4"/><path d="M12 11v5M12 7.5v.2"/>',
  check: '<path stroke-width="2.9" d="m5.4 12 4.4 4.6L18.8 7"/>',
  cross: '<path d="m6 6 12 12M18 6 6 18"/>',
  down: '<path d="m5.5 9 6.5 6.5L18.5 9"/>',
};
export const icon = (name: keyof typeof iconPaths) =>
  `<svg class="ic ${name}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${iconPaths[name]}</svg>`;
const housePaths = `
 <path d="M3 22Q1 24 1 20t3-5L19.4 2.6q4.7-3.85 9.1 0L34 7V4.7C34 2.9 35 2 37 2h2.3Q42 2 42 5v8.7l2.7 2.2Q48 18.8 46 21.5q-1.5 2-4.3 1L42 36q0 8-8.3 8H14.2Q6 44 6 36V22.3Z" fill="currentColor"/>
 <g fill="white"><rect x="15.7" y="18" width="4.1" height="6.4" rx="2"/><rect x="28.2" y="18" width="4.1" height="6.4" rx="2"/></g>
 <path d="M16.6 29q7.4 9 14.8 0" stroke="#fff" stroke-width="3.65" fill="none" stroke-linecap="round"/>`;
export const house = `<svg class="house" viewBox="0 0 48 46" aria-hidden="true">${housePaths}</svg>`;
export const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -5 56 56" color="#1c2329">
 <rect x="-4" y="-5" width="56" height="56" rx="13" fill="#ccedff"/>${housePaths}</svg>`;
export const wordmark = `<span class="brand">${house}${SITE_NAME}</span>`;
// Construct the seal as a continuous scallop, with the type baseline on a separate arc.
function rosette() {
  const at = (theta: number, r: number) =>
    [90 + r * Math.cos(theta), 90 + r * Math.sin(theta)].map((n) => n.toFixed(2)).join(",");
  const step = (2 * Math.PI) / 16;
  let d = "M" + at(0, 81);
  for (let i = 0; i < 16; i++) {
    let a = step * i;
    d += " C" + at(a + step * 0.25, 81) + " " + at(a + step * 0.22, 88) + " " + at(a + step * 0.5, 88);
    d += " S" + at(a + step * 0.75, 81) + " " + at(a + step, 81);
  }
  return d + "Z";
}
const outline = rosette();
// One path per results page, shared by up to 40 compact seals.
export const directorySeal = `<svg width="0" height="0" aria-hidden="true"><defs><path id="directory-seal" d="${outline}"/></defs></svg>`;
export function stamp(g: { letter: string | null; score: number | null }, compact = false) {
  const valid = g.score !== null;
  const spark = "M0-6 Q.5-.8 5 0Q.5.7 0 6Q-.6.6-5 0Q-.6-.6 0-6Z";
  return `<svg class="stamp ${valid ? (g.letter === "F" ? "low" : "") : "empty"}" viewBox="0 0 180 180" aria-hidden="true">
   ${compact ? "" : '<defs><path id="grade-arc" d="M25 94 a65 65 0 0 1 130 0"/></defs>'}
   ${compact ? '<use href="#directory-seal" fill="var(--badge)"/>' : `<path fill="var(--badge)" d="${outline}"/>`}
   <g fill="currentColor" text-anchor="middle">
    ${compact ? "" : `<text class="arc" dy="6"><textPath href="#grade-arc" startOffset="50%">${SITE_NAME.toUpperCase()}</textPath></text>`}
    <path d="${spark}" transform="translate(30 94) scale(1.15)"/><path d="${spark}" transform="translate(150 94) scale(1.15)"/>
    <text class="grade" x="90" y="${compact ? 110 : 123}">${valid && g.letter && /^[ABCDF]$/.test(g.letter) ? g.letter : "–"}</text>
    <text class="points" x="90" y="${compact ? 143 : 148}">${valid ? g.score + " / 100" : "No score"}</text>
   </g>
 </svg>`;
}
const starPath =
  "M10 1.2c.48 0 .84.28 1.09.89l1.92 4.66 5.07.4q1.9.22.43 1.49l-3.93 3.33 1.24 5.07q.44 1.79-1.12.91L10 15.2l-4.7 2.75q-1.56.88-1.12-.91l1.24-5.07L1.49 8.64Q.02 7.37 1.92 7.15l5.07-.4 1.92-4.66c.25-.61.61-.89 1.09-.89Z";
export function stars(value: number) {
  const symbol = `<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="${starPath}"/></svg>`;
  return `<span aria-hidden="true" class="stars">${Array.from({ length: 5 }, (_, i) => `<span>${symbol}<i style="width:${Math.round(100 * Math.max(0, Math.min(1, value - i)))}%">${symbol}</i></span>`).join("")}</span>`;
}
