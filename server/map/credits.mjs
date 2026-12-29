import { readFileSync } from "node:fs";
const notices = ["d3-geo", "internmap", "us-atlas", "topojson-client"].map(
  (name) =>
    readFileSync(
      new URL("../node_modules/" + name + "/LICENSE", import.meta.url),
      "utf8",
    ),
);
export const license =
  "/*! Map data and software credits\n" + notices.join("\n") + "\n*/";
