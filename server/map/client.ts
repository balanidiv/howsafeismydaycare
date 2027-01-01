import { geoAlbersUsa } from "d3-geo";
import { select } from "d3-selection";
import "d3-transition";
import { zoom, zoomIdentity, type ZoomTransform } from "d3-zoom";
import shapes from "./shapes.json";
import { house } from "../src/daycareIcons.js";
import type { MapPin } from "../src/mapData.js";

type XY = [number, number];
type Site = { xy: XY; pin: MapPin };
type Group = { x: number; y: number; sites: Site[] };
const project = geoAlbersUsa().scale(1300).translate([487.5, 305]);
const cities: [string, number, number][] = [
  ["Dallas", -96.8, 32.78],
  ["Houston", -95.37, 29.76],
  ["Austin", -97.74, 30.27],
  ["San Antonio", -98.49, 29.42],
  ["El Paso", -106.45, 31.76],
  ["Amarillo", -101.83, 35.22],
  ["Lubbock", -101.85, 33.58],
  ["Midland", -102.08, 32],
  ["Corpus Christi", -97.4, 27.8],
  ["Laredo", -99.5, 27.5],
  ["Brownsville", -97.49, 25.91],
  ["Fort Worth", -97.33, 32.75],
  ["Waco", -97.15, 31.55],
  ["Tyler", -95.3, 32.35],
  ["Beaumont", -94.12, 30.08],
];

// Bucket in screen space, keeping all colocated records together at every zoom.
export function clusters(
  sites: Site[],
  t: ZoomTransform,
  w: number,
  h: number,
) {
  const buckets = new Map<number, Group>();
  const size = 51;
  for (const site of sites) {
    const [x, y] = t.apply(site.xy);
    if (x < -16 || y < -16 || x > w + 16 || y > h + 16) continue;
    const cell = Math.floor(y / size) * 10000 + Math.floor(x / size);
    let group = buckets.get(cell);
    if (!group) {
      for (const dx of [0, -1, 1]) {
        for (const dy of [0, -1, 1]) {
          const other = buckets.get(cell + dx + dy * 10000);
          if (other && Math.hypot(x - other.x, y - other.y) < size) {
            group = other;
            break;
          }
        }
        if (group) break;
      }
      if (!group) {
        group = { x, y, sites: [] };
        buckets.set(cell, group);
      }
    }
    group.sites.push(site);
  }
  // Keep clusters near the centers of dense areas without obscuring their neighbors.
  const groups = [...buckets.values()];
  for (const group of groups) {
    if (group.sites.length < 2) continue;
    const sum = group.sites.reduce(
      ([x, y], s) => [x + s.xy[0], y + s.xy[1]] as XY,
      [0, 0] as XY,
    );
    const x = t.applyX(sum[0] / group.sites.length);
    const y = t.applyY(sum[1] / group.sites.length);
    if (
      groups.every((g) => g === group || Math.hypot(g.x - x, g.y - y) >= size)
    ) {
      group.x = x;
      group.y = y;
    }
  }
  return groups;
}

export function mountMap(pins: MapPin[], prefix = "") {
  const root = document.querySelector<HTMLElement>(".coverage")!;
  root.hidden = false;
  const view = root.querySelector<HTMLElement>(".map-view")!;
  const panel = root.querySelector<HTMLElement>(".map-panel")!;
  const jump = root.querySelector<HTMLButtonElement>(".map-jump")!;
  const caption = root.querySelector<HTMLElement>(".map-caption")!;
  const [plus, minus, reset] =
    root.querySelectorAll<HTMLButtonElement>(".map-tools button");
  const sites: Site[] = [];
  const missing: MapPin[] = [];
  for (const pin of pins) {
    const xy = pin.point && project(pin.point);
    if (xy) sites.push({ pin, xy });
    else missing.push(pin);
  }

  view.innerHTML = `<svg width="100%" height="100%" aria-hidden="true">
    <g><path class="land insets" d="${shapes.insets}"/><path class="land" d="${shapes.land}"/><path class="borders" d="${shapes.states}"/>
    <path class="texas" d="${shapes.texas}"/><path class="counties" d="${shapes.counties}"/></g>
    </svg><div class="markers"></div>`;
  const base = view.querySelector("g")!;
  const counties = view.querySelector<SVGPathElement>(".counties")!;
  const markers = view.querySelector<HTMLElement>(".markers")!;
  const selection = select(view);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let transform = zoomIdentity;
  let frame = 0;
  let wheelTarget = zoomIdentity;
  let lastFrame = 0;
  let layoutAt: ZoomTransform | undefined;
  let settled = true;
  let countryView: boolean | undefined;
  const behavior = zoom<HTMLElement, unknown>()
    .filter(
      (e) =>
        !e.button &&
        (e.type === "wheel" ||
          e.type === "touchstart" ||
          !e.target.closest("button")),
    )
    .duration(reduced.matches ? 0 : 340)
    .on("zoom", (e) => {
      if (!panel.hidden) close();
      settled = false;
      if (e.sourceEvent?.type === "wheel" && !reduced.matches) {
        wheelTarget = e.transform;
        if (!frame) {
          lastFrame = performance.now();
          frame = requestAnimationFrame(easeWheel);
        }
      } else {
        cancelAnimationFrame(frame);
        frame = 0;
        draw(e.transform, false, e.sourceEvent?.touches);
      }
    })
    .on("end", () => {
      // A simple tap also starts and ends a D3 gesture. Keep its click target intact.
      if (!settled && !frame) settle();
    });

  // D3 accumulates wheel deltas at the pointer. Interpolating x, y and k by
  // the same fraction keeps that location stationary, even on coarse wheels.
  function easeWheel(now: number) {
    const step = 1 - Math.exp(-Math.max(1, now - lastFrame) / 46);
    lastFrame = now;
    const dx = wheelTarget.x - transform.x;
    const dy = wheelTarget.y - transform.y;
    const dk = wheelTarget.k - transform.k;
    if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dk) * 975) < 0.4) {
      frame = 0;
      draw(wheelTarget, true);
      settled = true;
      return;
    }
    draw(
      zoomIdentity
        .translate(transform.x + dx * step, transform.y + dy * step)
        .scale(transform.k + dk * step),
    );
    frame = requestAnimationFrame(easeWheel);
  }
  function settle() {
    settled = true;
    if (layoutAt !== transform || markers.querySelector("[hidden]"))
      draw(transform, true);
  }
  let width = 0,
    height = 0,
    min = 1;
  const max = 460;
  const count = (n: number) => n.toLocaleString("en-US");
  const areaPins = pins.some(
    (p) => p.precision === "zip" || p.precision === "city",
  );
  caption.textContent = sites.length
    ? count(sites.length) + " mapped"
    : "No locations available.";
  if (missing.length) {
    const list = document.createElement("button");
    list.textContent = count(missing.length) + " off map";
    list.setAttribute(
      "aria-label",
      list.textContent +
        ". Show " +
        (missing.length === 1 ? "daycare" : "daycares") +
        " without locations",
    );
    list.onclick = () => show(missing);
    caption.append(" · ", list);
  }
  if (areaPins) {
    const legend = document.createElement("span");
    legend.className = "legend";
    legend.textContent = "Dashed pins mark ZIP or city areas.";
    caption.after(legend);
  }
  function close() {
    panel.hidden = true;
    panel.replaceChildren();
  }
  function show(rows: MapPin[]) {
    close();
    const dismiss = document.createElement("button");
    dismiss.setAttribute("aria-label", "Close daycare list");
    dismiss.textContent = "×";
    const opener = document.activeElement;
    dismiss.onclick = () => {
      close();
      (opener instanceof HTMLButtonElement && opener.isConnected
        ? opener
        : view
      ).focus({ preventScroll: true });
    };
    const heading = document.createElement("strong");
    heading.textContent =
      rows.length === 1 ? "Daycare record" : count(rows.length) + " daycares";
    panel.append(dismiss, heading);
    for (const row of rows) {
      const link = document.createElement("a");
      link.href = prefix + "/tx/" + encodeURIComponent(row.id);
      link.textContent = row.name + " ↗";
      const detail = document.createElement("small");
      const label = {
        site: "Approximate site",
        zip: "ZIP area",
        city: "City area",
        unknown: "Location unavailable",
        demo: "Fictional location",
      };
      detail.textContent = [row.city, row.zip, label[row.precision]]
        .filter(Boolean)
        .join(" · ");
      link.append(detail);
      panel.append(link);
    }
    panel.hidden = false;
    panel.scrollTop = 0;
    dismiss.focus({ preventScroll: true });
  }
  function center([x, y]: XY, scale: number, animate = true) {
    const k = Math.min(max, Math.max(min, scale));
    const next = zoomIdentity
      .translate(width / 2 - k * x, height / 2 - k * y)
      .scale(k);
    selection.interrupt();
    if (!animate || reduced.matches) selection.call(behavior.transform, next);
    else selection.transition().duration(490).call(behavior.transform, next);
  }
  const national = () => center([488, 310], min);
  const texas = () =>
    center([420, 475], Math.min((width - 48) / 252, (height - 44) / 247));
  function open(group: Group) {
    const [x, y] = group.sites[0].xy;
    const same = group.sites.every((s) => s.xy[0] === x && s.xy[1] === y);
    if (same || transform.k >= max) return show(group.sites.map((s) => s.pin));
    const xs = group.sites.map((s) => s.xy[0]),
      ys = group.sites.map((s) => s.xy[1]);
    const left = Math.min(...xs),
      top = Math.min(...ys);
    const dx = Math.max(...xs) - left,
      dy = Math.max(...ys) - top;
    center(
      [left + dx / 2, top + dy / 2],
      Math.min((width - 80) / dx, (height - 80) / dy),
    );
    view.focus({ preventScroll: true });
  }
  function draw(t: ZoomTransform, final = false, touches?: TouchList) {
    transform = t;
    const country = t.k < min * 1.6;
    if (country !== countryView) {
      countryView = country;
      jump.textContent = country ? "Explore Texas →" : "← United States";
      jump.onclick = country ? texas : national;
      counties.style.display = country ? "none" : "";
      root.classList.toggle("regional", !country);
    }
    minus.disabled = t.k <= min;
    plus.disabled = t.k >= max;
    base.setAttribute("transform", t.toString());
    // Reproject the existing layer while moving. Recluster on substantial
    // changes and once more at rest instead of rebuilding 14k points per frame.
    if (!final && layoutAt && country === layoutAt.k < min * 1.6) {
      const ratio = t.k / layoutAt.k;
      const dx = t.x - layoutAt.x * ratio;
      const dy = t.y - layoutAt.y * ratio;
      if (
        ratio > 0.74 &&
        ratio < 1.35 &&
        Math.abs(dx) < width / 3 &&
        Math.abs(dy) < height / 3
      ) {
        markers.style.transform = `translate(${dx}px,${dy}px) scale(${ratio})`;
        markers.style.setProperty("--counter-scale", String(1 / ratio));
        return;
      }
    }
    layoutAt = t;
    markers.style.removeProperty("transform");
    markers.style.removeProperty("--counter-scale");
    const groups =
      country && sites.length
        ? [{ x: t.applyX(432), y: t.applyY(465), sites }]
        : clusters(sites, t, width, height);
    const layer = document.createDocumentFragment();
    const labels: [number, number, number][] = [];
    if (!country) {
      for (const [name, lon, lat] of cities) {
        const [x, y] = t.apply(project([lon, lat])!);
        const half = name.length * 3.7;
        if (x < half || x > width - half || y < 0 || y > height - 39) continue;
        if (
          labels.some(
            ([u, v, r]) =>
              Math.abs(u - x) < r + half + 4 && Math.abs(v - y) < 18,
          )
        )
          continue;
        if (
          groups.some(
            (g) => Math.abs(g.x - x) < half + 25 && Math.abs(g.y - y - 28) < 26,
          )
        )
          continue;
        labels.push([x, y, half]);
        const city = document.createElement("span");
        city.style.left = x + "px";
        city.style.top = y + "px";
        city.textContent = name;
        layer.append(city);
      }
    }
    for (const g of groups) {
      const pin = document.createElement("button");
      const n = g.sites.length;
      const first = g.sites[0].pin;
      pin.style.left = g.x + "px";
      pin.style.top = g.y + "px";
      if (country) {
        pin.className = "national";
        pin.innerHTML = house;
        pin.title =
          "Explore " +
          count(n) +
          (n === 1 ? " daycare" : " daycares") +
          " in Texas";
      } else {
        pin.className = n > 1 ? "cluster" : "single " + first.precision;
        pin.textContent = n > 1 ? count(n) : "";
        pin.title = n > 1 ? count(n) + " daycares" : first.name;
      }
      pin.setAttribute("aria-label", pin.title);
      pin.onclick = () => {
        if (country) {
          texas();
          view.focus({ preventScroll: true });
        } else open(g);
      };
      layer.append(pin);
    }
    // Touch events keep their initial target throughout a pinch. Detaching a
    // touched pin mid-gesture would stop subsequent moves reaching the map.
    if (touches?.length) {
      const held = new Set(Array.from(touches, (touch) => touch.target));
      for (const child of Array.from(markers.children)) {
        if (child instanceof HTMLElement && held.has(child))
          child.hidden = true;
        else child.remove();
      }
      markers.append(layer);
    } else markers.replaceChildren(layer);
  }
  function resize() {
    if (
      !view.clientWidth ||
      (width === view.clientWidth && height === view.clientHeight)
    )
      return;
    width = view.clientWidth;
    height = view.clientHeight;
    min = Math.min((width - 22) / 975, (height - 24) / 610);
    behavior.scaleExtent([min, max]).translateExtent([
      [-85, -60],
      [1060, 660],
    ]);
    layoutAt = undefined;
    center([488, 310], min, false);
  }
  // A one-finger swipe on the overview scrolls the page. Keep D3's touchstart
  // and touchend for double taps, and let it handle pinches and zoomed pans.
  selection.on(
    "touchmove.scroll",
    (event: TouchEvent) => {
      if (event.touches.length === 1 && transform.k <= min)
        event.stopImmediatePropagation();
    },
    { passive: true },
  );
  selection.call(behavior);
  view.querySelector<SVGPathElement>(".texas")!.onclick = () => {
    if (transform.k < min * 1.6) texas();
  };
  plus.onclick = () => {
    if (transform.k < min * 1.6) texas();
    else center(transform.invert([width / 2, height / 2]), transform.k * 2);
  };
  minus.onclick = () => {
    if (transform.k / 2 < min * 1.6) national();
    else center(transform.invert([width / 2, height / 2]), transform.k / 2);
  };
  reset.onclick = national;
  root.onkeydown = (e) => {
    if (e.key === "Escape") {
      if (!panel.hidden) {
        panel.querySelector("button")?.click();
        return;
      }
      national();
      view.focus({ preventScroll: true });
      return;
    }
    if (e.target !== view) return;
    const delta: Record<string, XY> = {
      ArrowUp: [0, 65],
      ArrowDown: [0, -65],
      ArrowLeft: [65, 0],
      ArrowRight: [-65, 0],
    };
    if (e.key === "+" || e.key === "=") plus.click();
    else if (e.key === "-") minus.click();
    else if (Object.hasOwn(delta, e.key)) {
      const [x, y] = delta[e.key];
      selection.call(behavior.translateBy, x / transform.k, y / transform.k);
    } else return;
    e.preventDefault();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(view);
  resize();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    behavior.on("zoom", null).on("end", null);
    selection.interrupt().on(".zoom", null).on(".scroll", null);
  };
}
