import { previewPins } from "./mapFixtures.js";
import { resolve } from "node:path";
// Run from server with ./node_modules/.bin/tsx scripts/preview.ts [port].
// Local-only fixture state. No data, authentication, delivery or billing clients.
import { randomUUID } from "node:crypto";
import express from "express";
import { fresh, previewRouter } from "./previewRouter.js";
import { registerDaycareAssets } from "../src/daycareAssets.js";
import { applicationStyles } from "../src/paths.js";
const port = Number(process.argv[2] || 4173);
const base = "http://127.0.0.1:" + port;
const sessions = new Map<string, ReturnType<typeof fresh>>();
const app = express();
app.use(express.urlencoded({ extended: false, limit: "4kb" }));
app.use((req, res, next) => {
  if (
    req.get("host") !== new URL(base).host ||
    (req.get("origin") && req.get("origin") !== base)
  ) {
    res.sendStatus(403);
    return;
  }
  res.set({
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
    "Referrer-Policy": "same-origin",
  });
  next();
});
registerDaycareAssets(app);
app.get("/directory-map.js", (_req, res) => res.sendFile(resolve("dist/directory-map.js")));
app.get("/map.json", (_req, res) => res.json(previewPins(fresh().rows)));
app.get("/styles.css", (_req, res) => {
  res.type("css").send(applicationStyles());
});
app.get("/favicon.ico", (_req, res) => {
  res.sendStatus(204);
});

app.use((req, res) => {
  let key = req.get("cookie")?.match(/(?:^|; *)daycare_preview=([\w-]+)/)?.[1];
  if (!key || !sessions.has(key)) {
    key = randomUUID();
    res.cookie("daycare_preview", key, { httpOnly: true, sameSite: "strict" });
    sessions.set(key, fresh());
  }

  const result = previewRouter(sessions.get(key)!, {
    base,
    method: req.method,
    path: req.path,
    args: req.method === "POST" ? req.body || {} : req.query,
    referer: req.get("referer"),
  });
  if ("redirect" in result) res.redirect(303, result.redirect);
  else res.status(result.status).send(result.html);
});
app.listen(port, "127.0.0.1", () => console.log("Local demo at " + base));
