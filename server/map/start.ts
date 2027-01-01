import { mountMap } from "./client.js";

fetch("/map.json")
  .then((response) => {
    if (!response.ok) throw Error();
    return response.json();
  })
  .then((rows) => mountMap(rows))
  .catch(() => {
    const section = document.querySelector<HTMLElement>(".coverage");
    if (!section) return;
    section.hidden = false;
    section.textContent =
      "Map unavailable. You can still search for a daycare.";
  });
