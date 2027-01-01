import { icon } from "./daycareIcons.js";
import {
  defaultRadius, defaultTimes, directorySuffix, filterOptions, radii, roundedPoint, type DirectoryQuery,
} from "./directoryQuery.js";
import { escapeHtml as esc } from "./html.js";

const labels = {
  age: ["Age group", "Any age"],
  type: ["Provider type", "All types"],
  hours: ["Hours", "Any schedule"],
  grade: ["Grade", "All grades"],
};
const fields = Object.keys(labels) as (keyof typeof labels)[];
const options = (choices: Record<string, string>, selected?: string) =>
  Object.entries(choices).map(([key, name]) =>
    `<option value="${esc(key)}"${key === selected ? " selected" : ""}>${esc(name)}</option>`).join("");

function timeLabel(value: string) {
  const [hour, minute] = value.split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "am" : "pm"}`;
}

const locationIcon = `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="2" fill="none">
  <path d="M20 10c0 5.5-8 12-8 12S4 15.5 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.75"/></svg>`;
const filterIcon = `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none">
  <path d="M3 7h9m6 0h3M3 17h3m6 0h9"/><circle cx="15" cy="7" r="3"/><circle cx="9" cy="17" r="3"/></svg>`;

export function directoryControls(d: DirectoryQuery, lookup = false) {
  const radius = d.radius ?? defaultRadius;
  const coords = roundedPoint(d.near);
  const dropoff = d.dropoff || defaultTimes.dropoff;
  const pickup = d.pickup || defaultTimes.pickup;
  const link = (patch: DirectoryQuery) => "/" + esc(directorySuffix({ ...d, page: 1, ...patch }));
  const clearLocation = link({ near: "" });
  const active = fields.filter((key) => d[key]);
  const controls = fields.map((key) => {
    const [title, any] = labels[key];
    return `<label>${title}<select name="${key}"><option value="">${any}</option>${options(filterOptions[key], d[key])}</select></label>`;
  }).join("");
  const lookupTools = lookup ? `
    <div class="near-lookup" hidden>
      <p class="near-privacy">Your search link includes a ZIP code or rounded location. Home daycares use ZIP or city areas.</p>
      <button id="use-location" type="button">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 0v4m0 16v4M0 12h4m16 0h4"/></svg>Use my location
      </button>
      <details class="street-lookup">
        <summary>Enter an address ${icon("down")}</summary>
        <p id="address-notice">Choosing “Use address” sends it to the U.S. Census Bureau for lookup.</p>
        <label>Texas street address and city or ZIP
          <input id="near-address" type="text" maxlength="170" autocomplete="off" aria-describedby="address-notice">
        </label>
        <button class="action" type="button" id="use-address">Use address</button>
      </details>
      <p class="near-status" role="status" aria-live="polite"></p>
    </div>` : "";
  const applied: string[] = [];
  if (d.near) {
    const name = coords ? `Within ${radius} mi` : `${radius} mi from ${esc(d.near)}`;
    applied.push(`<a href="${clearLocation}" aria-label="Clear location, ${name}">${name}${icon("cross")}</a>`);
  }
  for (const key of active) {
    const value = d[key]!;
    let label = (filterOptions[key] as Record<string, string>)[value];
    if (key === "grade" && value !== "none") label = "Grade " + value;
    if (key === "hours" && value === "custom") {
      label = `${timeLabel(dropoff)} – ${timeLabel(pickup)}${pickup < dropoff ? " next day" : ""}`;
    }
    applied.push(`<a href="${link({ [key]: "" })}" aria-label="Remove filter, ${esc(label)}">${esc(label)}${icon("cross")}</a>`);
  }
  return `${d.city ? `<input type="hidden" name="city" value="${esc(d.city)}">` : ""}
    <div class="search-tools">
      <details name="directory-tools" class="nearby" ${d.invalidNear ? "open" : ""}>
        <summary>${locationIcon}Nearby${icon("down")}</summary>
        <div class="search-panel">
          <div class="zip-controls">
            <label>Texas ZIP
              <input id="near" name="near" inputmode="numeric" autocomplete="off" maxlength="5" pattern="[0-9]{5}" title="Enter a five-digit Texas ZIP code" value="${coords ? "" : esc(d.near)}">
            </label>
            ${coords ? `<input type="hidden" name="origin" value="${esc(d.near)}">` : ""}
            <label>Within<select name="radius">${radii.map(n => `<option value="${n}"${n === radius ? " selected" : ""}>${n} miles</option>`).join("")}</select></label>
            <button class="action" id="use-zip" type="submit">${coords ? "Apply" : "Use ZIP"}</button>
          </div>
          ${lookupTools}
        </div>
      </details>
      <details name="directory-tools" class="refine"${!d.invalidNear && d.hours === "custom" && pickup === dropoff ? " open" : ""}>
        <summary>${filterIcon}Filters${active.length ? " (" + active.length + ")" : ""}${icon("down")}</summary>
        <div class="search-panel">
          <div class="profile-fields">
            ${controls}
            <div class="custom-hours">
              <label>Drop-off<input name="dropoff" type="time" value="${esc(dropoff)}"></label>
              <label>Pickup<input name="pickup" type="time" value="${esc(pickup)}" aria-describedby="hours-hint"></label>
              <p id="hours-hint">An earlier pickup time means the next day.</p>
            </div>
          </div>
          <div class="apply-filters">
            <button type="submit" class="action">Apply filters</button>
            ${active.length ? `<a href="${link({ age: "", hours: "", type: "", grade: "" })}">Clear filters</a>` : ""}
          </div>
        </div>
      </details>
    </div>
    ${applied.length ? `<nav class="applied" aria-label="Applied filters">${applied.join("")}</nav>` : ""}`;
}

export function distanceLabel(miles?: number, precision?: string) {
  if (miles == null || !Number.isFinite(miles)) return "";
  const area = precision === "zip" ? " to ZIP area" : precision === "city" ? " to city area" : "";
  if (miles === 0 && precision === "zip") return '<span class="distance">Same ZIP area</span>';
  return `<span class="distance">${miles < 0.5 ? "Under ½" : "≈ " + miles.toFixed(1)} mi${area}</span>`;
}
