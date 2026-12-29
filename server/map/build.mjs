import { build } from "esbuild";
import { license } from "./credits.mjs";
await build({
  entryPoints: ["map/start.ts"],
  banner: { js: license },
  bundle: true,
  minify: true,
  target: "es2020",
  outfile: "dist/directory-map.js",
});
