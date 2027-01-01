import { license } from "../map/credits.mjs";
import { favicon } from "../src/daycareIcons.js";
import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { applicationStyles } from "../src/paths.js";
import { inlineDaycareStyles } from "../src/daycareAssets.js";
import { SITE_NAME } from "../src/config.js";

const out = resolve("../HowSafe-local");
await mkdir(out, { recursive: true });
const result = await build({
  entryPoints: ["scripts/offline.ts"],
  banner: { js: license },
  target: "es2020",
  platform: "browser",
  bundle: true,
  minify: true,
  write: false,
  define: { "process.env": "{}" },
  plugins: [{
    name: "grade-browser",
    setup(ctx) {
      // Use the same legacy helpers in browsers without importing Node's filesystem.
      ctx.onResolve({ filter: /^\.\/legacyGrade\.js$/ }, () => ({ path: resolve("../grade.js") }));
    },
  }],
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const ink = inlineDaycareStyles();
const font = ink.match(/@font-face\s*\{[^}]+\}/)?.[0];
if (!font) throw new Error("Missing Allo font");
const withoutFont = (css: string) => css.replace(/@font-face\s*\{[^}]*allo-variable\.woff2[^}]*\}/i, "");
for (const [file, start] of [["HowSafe-Texas-beta", "/"], ["HowSafe-alerts", "/alerts"]]) {
  const html = `<!doctype html>
<html lang="en"><head>
<meta name="robots" content="noindex,nofollow"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(favicon)}">
<title>${SITE_NAME} Texas preview</title><style>${font}</style><style id="site-styles">${withoutFont(applicationStyles())}</style>
<style id="daycare-styles" media="not all">${ink.replace(font, "")}</style></head>
<body data-start="${start}"><noscript>Enable JavaScript to explore this local demo.</noscript>
<script>${js}</script></body></html>`;
  await writeFile(resolve(out, file + ".html"), html);
  if (start === "/") await writeFile(resolve("demo/index.html"), html);
}
console.log("Preview files written to " + out);
