import { mountMap } from "../map/client.js";
import { previewPins } from "./mapFixtures.js";
import { fresh, previewRouter } from "./previewRouter.js";
import { mountDaycare } from "../src/daycare-client.js";
import { mountParentTools } from "../src/parent-client.js";

// File URLs cannot host Express. Reuse the same routes and fixture state in this tab.
const state = fresh();
const start = document.body.dataset.start || "/";
const base = "http://127.0.0.1:4173";
const path = () => location.hash.slice(1) || start;

function navigate(next: string) {
  if (next === path()) render();
  else location.hash = next;
}

let unmountMap: (() => void) | undefined;
let unmountDaycare: (() => void) | undefined;
let unmountParentTools: (() => void) | undefined;
function render(form?: HTMLFormElement) {
  const url = new URL(form?.getAttribute("action") || path(), base);
  const values = url.searchParams;
  if (form) {
    new FormData(form).forEach((value, key) => {
      if (typeof value === "string") values.set(key, value);
    });
  }
  if (form?.method === "get") {
    url.search = values.toString();
    navigate(url.pathname + url.search + url.hash);
    return;
  }
  const result = previewRouter(state, {
    method: form ? "POST" : "GET",
    path: url.pathname,
    referer: path(),
    args: Object.fromEntries(values),
  });
  if ("redirect" in result) return navigate(result.redirect);
  const page = new DOMParser().parseFromString(result.html, "text/html");
  document.title = page.title + " (preview)";
  for (const a of page.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')) {
    a.setAttribute("href", "#" + a.getAttribute("href"));
  }
  unmountMap?.();
  unmountDaycare?.();
  unmountParentTools?.();
  const record = Boolean(page.querySelector(".provider-record"));
  document.querySelector<HTMLStyleElement>("#site-styles")!.media = record ? "not all" : "all";
  document.querySelector<HTMLStyleElement>("#daycare-styles")!.media = record ? "all" : "not all";
  document.body.replaceChildren(...page.body.childNodes);
  if (document.querySelector(".coverage")) unmountMap = mountMap(previewPins(state.rows), "#");
  if (record) unmountDaycare = mountDaycare();
  unmountParentTools = mountParentTools("#");
  document.querySelector<HTMLElement>("#content")?.focus({ preventScroll: true });
  const target = url.hash ? document.getElementById(url.hash.slice(1)) : null;
  if (target) target.scrollIntoView();
  else window.scrollTo(0, 0);
}

document.addEventListener("submit", event => {
  if (event.target instanceof HTMLFormElement && event.target.method === "dialog") return;
  event.preventDefault();
  if (event.target instanceof HTMLFormElement) render(event.target);
});
document.addEventListener("click", event => {
  if (event.defaultPrevented || !(event.target instanceof Element)) return;
  const link = event.target.closest("a");
  const href = link?.getAttribute("href");
  if (!href?.startsWith("#") || href.startsWith("#/")) return;
  event.preventDefault();
  const target = document.getElementById(href.slice(1));
  target?.focus({ preventScroll: true });
  target?.scrollIntoView();
});
window.addEventListener("hashchange", () => render());
render();
