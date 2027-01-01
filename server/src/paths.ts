import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

function firstExisting(candidates: string[]): string | null {
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

export function repoRoot(): string {
  const found = firstExisting([
    path.resolve(here, "../../grade.js"),
    path.resolve(here, "../../../grade.js"),
    path.resolve(process.cwd(), "../grade.js"),
    path.resolve(process.cwd(), "grade.js"),
  ]);
  if (found) return path.dirname(found);
  return path.resolve(here, "../..");
}

export function gradeJsPath(): string {
  return path.join(repoRoot(), "grade.js");
}

function inkStyles(...sheets: string[]): string {
  return ["ink.css", ...sheets].map((file) => fs.readFileSync(path.join(here, file), "utf8")).join("\n");
}

export function applicationStyles(): string {
  return inkStyles("directory.css", "map.css", "records.css", "alerts-ui.css", "parent.css");
}

export function daycareStyles(): string {
  return inkStyles("daycare.css", "parent.css");
}

export function migrationsDir(): string {
  return firstExisting([
    path.resolve(here, "../migrations"),
    path.resolve(process.cwd(), "migrations"),
    path.resolve(process.cwd(), "server/migrations"),
  ]) || path.resolve(here, "../migrations");
}
