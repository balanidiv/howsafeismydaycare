// These are public Texas operation numbers. Keep the selection in this tab only.
let fallback = [];
export function mountParentTools(prefix = "") {
  const bar = document.querySelector(".compare-bar");
  const page = document.querySelector("[data-comparing]");
  const buttons = [...document.querySelectorAll("button[data-compare]")];
  const limit = Number(bar?.dataset.limit) || 3;
  const key = prefix ? "safe-daycares-sample" : "safe-daycares-comparison";
  function read() {
    try {
      const stored = JSON.parse(sessionStorage.getItem(key) || "[]");
      return Array.isArray(stored) ? [...new Set(stored.filter(v => typeof v === "string" && /^\d{1,12}(?:- ?\d{1,12})?$/.test(v)))].slice(0, limit) : [];
    } catch { return fallback; }
  }
  let ids = read();
  function remember() {
    fallback = ids;
    try { sessionStorage.setItem(key, JSON.stringify(ids)); } catch { /* available until navigation */ }
  }
  function update() {
    if (!bar) return;
    for (const b of buttons) {
      b.hidden = false;
      const selected = ids.includes(b.dataset.compare);
      b.setAttribute("aria-pressed", String(selected));
      b.disabled = !selected && ids.length >= limit;
      b.querySelector("span").textContent = selected ? "Selected" : "Compare";
    }
    bar.hidden = !ids.length;
    const count = bar.querySelector(".selection-count");
    const action = bar.querySelector("a");
    count.textContent = ids.length === 1 ? "1 selected" : ids.length + " of " + limit + " selected";
    const back = document.querySelector("a[data-directory]");
    action.hidden = ids.length === 1 && !back;
    if (ids.length === 1) {
      count.textContent = back ? "1 selected" : "Pick one more daycare";
      action.textContent = "Add another";
      action.href = back?.getAttribute("href") || prefix + "/";
    } else {
      action.textContent = "Compare " + ids.length;
      action.href = prefix + "/compare?ids=" + ids.map(encodeURIComponent).join(",");
    }
  }
  if (page) {
    ids = page.dataset.comparing.split(",").filter(Boolean);
    remember();
  }
  if (bar) {
    for (const b of buttons) b.addEventListener("click", () => {
      const id = b.dataset.compare;
      if (ids.includes(id)) ids = ids.filter(v => v !== id);
      else if (ids.length < limit) ids.push(id);
      remember();
      update();
    });
    bar.querySelector("button").addEventListener("click", () => {
      const b = buttons.find(b => ids.includes(b.dataset.compare)) || buttons[0];
      ids = [];
      remember();
      update();
      (b || document.querySelector("#content"))?.focus({preventScroll: true});
    });
    update();
  }

  const tools = document.querySelector("[data-share-path]");
  // Browsers differ in how they print closed details. Restore the reader's
  // exact view afterwards, including when printing from the browser menu.
  let expanded = [];
  const beforePrint = () => {
    for (const entry of document.querySelectorAll(".history .list details:not([open])")) {
      expanded.push(entry);
      entry.open = true;
    }
  };
  const afterPrint = () => {
    for (const entry of expanded) entry.open = false;
    expanded = [];
  };
  if (tools) {
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    const print = tools.querySelector("[data-print]");
    print.hidden = false;
    print.addEventListener("click", () => window.print());
    const share = tools.querySelector("[data-share]");
    const output = tools.querySelector('[role="status"]');
    const input = tools.querySelector("input");
    const url = new URL(prefix + tools.dataset.sharePath, location.href).href;
    if (/^https?:/.test(url)) share.hidden = false;
    if (!navigator.share) share.lastChild.textContent = "Copy link";
    share.addEventListener("click", async () => {
      input.hidden = true;
      if (navigator.share) {
        try { await navigator.share({ title: document.title, url }); return; }
        catch (e) { if (e.name === "AbortError") return; }
      }
      try {
        await navigator.clipboard.writeText(url);
        output.textContent = "Link copied";
        share.lastChild.textContent = "Copied";
        setTimeout(() => {
          output.textContent = "";
          share.lastChild.textContent = navigator.share ? "Share" : "Copy link";
        }, 2400);
      } catch {
        input.value = url;
        input.hidden = false;
        input.focus();
        input.select();
        output.textContent = "Copy the selected link";
      }
    });
  }

  const form = document.querySelector(".issue form");
  if (form) form.addEventListener("submit", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const button = form.querySelector("button");
    const message = form.nextElementSibling;
    if (prefix) {
      form.hidden = true;
      message.textContent = "Demo complete. No report was sent.";
      message.focus();
      return;
    }
    if (button.disabled) return;
    button.disabled = true;
    message.textContent = "Sending…";
    try {
      const response = await fetch(form.action, {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "omit",
        body: JSON.stringify({topic: new FormData(form).get("topic")}),
      });
      if (!response.ok || !(await response.json()).ok) throw new Error();
      form.hidden = true;
      message.textContent = "Report received. We’ll check this record.";
      message.focus();
    } catch {
      message.textContent = "Couldn’t send the report. Please try again later or email support.";
      button.disabled = false;
    }
  });

  // Restore the current selection after Back/Forward cache navigation.
  const sync = e => { if (e.persisted) { if (page) remember(); else { ids = read(); update(); } } };
  if (!prefix) window.addEventListener("pageshow", sync);
  return () => {
    window.removeEventListener("pageshow", sync);
    window.removeEventListener("beforeprint", beforePrint);
    window.removeEventListener("afterprint", afterPrint);
  };
}

if (document.querySelector(".compare-bar, [data-comparing]")) mountParentTools();
