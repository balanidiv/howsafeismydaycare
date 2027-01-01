// Enhance the server-rendered list. Each report remains readable without JS.
function timeline(history) {
  const select = (query) => history.querySelector(query);
  const list = select("#history-view > .list");
  if (!list) return;
  const entries = [...list.querySelectorAll(".visit")].reverse();
  const trace = select(".trace");
  const line = select(".line");
  const panel = select("#current-visit");
  const toggle = select(".layout-switch");
  const pager = select(".page-turn");
  const older = select("[data-older]");
  const newer = select("[data-newer]");
  let index = Math.max(
    0,
    entries.findIndex((e) => e.open),
  );
  let first = entries.length;
  let limit = 0;

  const tabs = entries.map((entry, i) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.id = "activity-" + i;
    tab.className = "stop";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panel.id);
    tab.setAttribute("aria-label", entry.dataset.label);
    tab.append(entry.querySelector(".spot").cloneNode(true));
    for (const key of ["day", "year"]) {
      const label = document.createElement("span");
      if (key === "year") tab.append(" ");
      label.className = key;
      label.textContent = entry.dataset[key];
      tab.append(label);
    }
    tab.addEventListener("click", () => draw(i, true));
    entry.querySelector("summary").addEventListener("click", () => {
      if (!entry.open) index = i;
    });
    return tab;
  });

  function draw(next, focus = false) {
    index = Math.max(0, Math.min(entries.length - 1, next));
    first = Math.max(0, Math.min(first, entries.length - limit, index));
    if (index >= first + limit) first = index - limit + 1;
    const visible = tabs.slice(first, first + limit);
    visible.forEach((tab) => {
      const selected = tab === tabs[index];
      tab.tabIndex = selected ? 0 : -1;
      tab.setAttribute("aria-selected", String(selected));
    });
    if (line.firstElementChild !== visible[0] || line.children.length !== visible.length) {
      line.replaceChildren(...visible);
    }
    trace.style.setProperty("--n", String(visible.length));
    trace.style.setProperty("--position", (100 * (index - first + 0.5)) / visible.length + "%");
    panel.setAttribute("aria-labelledby", tabs[index].id);
    panel.replaceChildren(entries[index].querySelector(".report").cloneNode(true));
    pager.hidden = tabs.length <= limit;
    older.disabled = first === 0;
    newer.disabled = first + limit >= tabs.length;
    pager.querySelector("span").textContent = `${first + 1}–${first + visible.length} of ${tabs.length}`;
    if (focus) tabs[index].focus({ preventScroll: true });
  }

  function fit() {
    const minWidth = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 3.75;
    const next = Math.max(1, Math.min(7, Math.floor(history.clientWidth / minWidth)));
    if (limit === next) return;
    limit = next;
    first = Math.min(index, Math.max(0, tabs.length - limit));
    draw(index, line.contains(document.activeElement));
  }
  line.addEventListener("keydown", (event) => {
    const positions = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    draw(positions[event.key], true);
  });
  older.addEventListener("click", () => {
    const end = first - 1;
    first = Math.max(0, first - limit);
    draw(end, true);
  });
  newer.addEventListener("click", () => {
    first += limit;
    draw(first, true);
  });
  toggle.addEventListener("click", () => {
    const showList = list.hidden;
    trace.hidden = showList;
    list.hidden = !showList;
    toggle.querySelector("[data-list]").hidden = showList;
    toggle.querySelector("[data-line]").hidden = !showList;
    if (showList) {
      entries.forEach((entry, i) => (entry.open = i === index));
    } else {
      draw(index);
    }
  });
  fit();
  list.hidden = true;
  trace.hidden = false;
  toggle.hidden = false;
  // Observe a stable sibling of the timeline. Changing the number of dates
  // changes the report's height, which can otherwise retrigger the observer.
  let frame;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(fit);
  });
  observer.observe(select(".section-head"));
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
}

// Native dialogs keep focus on the grade or state file and return it to the
// invoking link on Escape. Without them those same anchors lead to inline text.
function supplements() {
  const source = document.querySelector(".supplements");
  const dialog = document.querySelector("dialog");
  if (!source || !dialog?.showModal) return;
  const content = dialog.querySelector(".dialog-body");
  source.hidden = true;
  for (const link of document.querySelectorAll('a[href="#state-record"],a[href="#score"]')) {
    const section = document.getElementById(link.hash.slice(1));
    link.setAttribute("aria-haspopup", "dialog");
    link.addEventListener("click", (event) => {
      event.preventDefault();
      if (dialog.open) return;
      content.replaceChildren(section);
      dialog.setAttribute("aria-label", section.getAttribute("aria-label"));
      dialog.showModal();
      dialog.scrollTop = 0;
    });
  }
  dialog.addEventListener("close", () => {
    if (content.firstElementChild) source.append(content.firstElementChild);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    )
      dialog.close();
  });
}

export function mountDaycare() {
  const history = document.querySelector(".provider-record .history");
  if (!history) return;
  supplements();
  return timeline(history);
}
if (document.querySelector(".provider-record")) mountDaycare();
