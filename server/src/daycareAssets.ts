import type { Express } from "express";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { favicon } from "./daycareIcons.js";

const assets = ["daycare.css", "daycare-client.js", "fonts/allo-variable.woff2", "fonts/OFL.txt"] as const;
const local = (name: (typeof assets)[number]) => fileURLToPath(new URL(name, import.meta.url));

// Only expose the files used on the record page. The rest of src/dist stays private.
export function registerDaycareAssets(app: Express) {
  app.get(["/favicon.svg", "/favicon.ico"], (_req, res) => {
    res.set("Cache-Control", "public, max-age=86400").type("image/svg+xml").send(favicon);
  });
  for (const file of assets) {
    app.get("/" + file, (_req, res) => res.sendFile(local(file)));
  }
}

export function inlineDaycareStyles(): string {
  const license = readFileSync(local("fonts/OFL.txt"), "utf8");
  const font = readFileSync(local("fonts/allo-variable.woff2")).toString("base64");
  return (
    `/* ${license} */\n` +
    readFileSync(local("daycare.css"), "utf8").replace(
      "/fonts/allo-variable.woff2",
      "data:font/woff2;base64," + font,
    )
  );
}
