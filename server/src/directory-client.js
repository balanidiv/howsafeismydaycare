// Normal form submission and ZIP filtering work without a location permission.
(() => {
  const form = document.querySelector(".directory form.search");
  const tools = form?.querySelector(".near-lookup");
  if (!tools) return;
  const panel = form.querySelector(".nearby");
  const zip = form.querySelector("#near");
  const device = tools.querySelector("#use-location");
  const address = tools.querySelector("#near-address");
  const lookup = tools.querySelector("#use-address");
  const status = tools.querySelector(".near-status");
  const origin = form.querySelector('[name="origin"]');
  const { hours, dropoff, pickup } = form.elements;
  let selected = "";
  let request = 0;
  tools.hidden = false;
  device.hidden = !navigator.geolocation;

  function validateHours() {
    if (!hours || !dropoff || !pickup) return;
    const custom = hours.value === "custom";
    dropoff.disabled = pickup.disabled = !custom;
    dropoff.required = pickup.required = custom;
    pickup.setCustomValidity(custom && pickup.value && pickup.value === dropoff.value
      ? "Choose different drop-off and pickup times." : "");
  }
  for (const control of [hours, dropoff, pickup].filter(Boolean)) {
    control.addEventListener("input", validateHours);
    control.addEventListener("invalid", () => { form.querySelector(".refine").open = true; });
  }
  validateHours();

  function feedback(message, busy = false) {
    status.textContent = message;
    status.classList.toggle("critical", Boolean(message) && !busy);
    device.disabled = lookup.disabled = busy;
  }

  // Never include the street field, precise coordinates or unused controls
  // in a shareable search. The street field is deliberately unnamed.
  form.addEventListener("formdata", ({ formData: data }) => {
    const near = selected || zip.value.trim() || origin?.value;
    data.delete("origin");
    if (near) data.set("near", near);
    else data.delete("radius");
    if (data.get("city") && data.get("q")?.trim() === data.get("city")) data.delete("q");
    else data.delete("city");
    for (const [name, value] of Array.from(data)) if (!value) data.delete(name);
  });

  function search(id, point) {
    if (request !== id || !panel.open) return;
    const [lng, lat] = point || [];
    if (!Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < 25.8 || lat > 36.51 || lng < -106.7 || lng > -93.45) {
      feedback("That location is outside Texas. Try a Texas ZIP code.");
      return;
    }
    selected = lat.toFixed(2) + "," + lng.toFixed(2);
    zip.value = address.value = "";
    feedback("");
    form.requestSubmit();
  }

  function cancel() {
    ++request;
    selected = "";
    feedback("");
  }
  zip.addEventListener("input", () => { zip.setCustomValidity(""); cancel(); });
  zip.addEventListener("invalid", () => { panel.open = true; });
  form.querySelector("#use-zip").addEventListener("click", () => {
    if (!origin && !zip.value.trim()) zip.setCustomValidity("Enter a five-digit Texas ZIP code.");
  });
  panel.addEventListener("toggle", () => {
    if (!panel.open) { cancel(); zip.setCustomValidity(""); }
  });

  device.addEventListener("click", () => {
    zip.setCustomValidity("");
    const id = ++request;
    feedback("Finding nearby daycares…", true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => search(id, [coords.longitude, coords.latitude]),
      () => {
        if (request === id) feedback("Location unavailable. Try a ZIP code or street address.");
      },
      { timeout: 10000, maximumAge: 60000, enableHighAccuracy: false },
    );
  });

  address.addEventListener("input", cancel);
  address.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      lookup.click();
    }
  });
  lookup.addEventListener("click", async () => {
    const value = address.value.trim();
    if (value.length < 5 || !/\d/.test(value) || !/[a-z]/i.test(value)) {
      feedback("Enter a Texas street address with city or ZIP.");
      address.focus();
      return;
    }
    zip.setCustomValidity("");
    const id = ++request;
    feedback("Looking up the address…", true);
    try {
      const response = await fetch("/nearby/address", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: value }),
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
      });
      if (request !== id) return;
      if (response.status === 400 || response.status === 422) {
        feedback("No single Texas match. Check the street and city, or use a ZIP code.");
      } else if (response.status === 429) {
        feedback("Too many lookups. Try a ZIP code or wait a minute.");
      } else if (response.ok) {
        search(id, (await response.json()).point);
      } else throw new Error();
    } catch {
      if (request === id) feedback("Address lookup unavailable. Try a ZIP code or your location.");
    }
  });

  // A restored browser-history entry must not reuse a previous lookup.
  window.addEventListener("pageshow", (event) => { if (event.persisted) cancel(); validateHours(); });
})();
