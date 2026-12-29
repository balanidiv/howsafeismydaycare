import { mountMap } from "./client.js";

fetch("/map.json")
  .then((response) => {
    if (!response.ok) throw Error();
    return response.json();
  })
  .then((rows) => mountMap(rows))
  .catch(() => {
    const section = document.querySelector<HTMLElement>(".coverage");
    if (section) section.hidden = false;
    if (section)
      section.textContent =
        "The map is unavailable. Search by name, city or ZIP below.";
  });
