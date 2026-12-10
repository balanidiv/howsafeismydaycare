import fs from "node:fs";
import path from "node:path";
import { getPool, closePool } from "./db.js";
import { migrationsDir } from "./paths.js";

export async function migrate(): Promise<string[]> {
  const pool = getPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  const dir = migrationsDir();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];
  for (const file of files) {
    const id = file;
    const already = await pool.query("SELECT 1 FROM schema_migrations WHERE id = $1", [id]);
    if (already.rowCount) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    await pool.query("BEGIN");
    try {
      await pool.query(sql);
      await pool.query("INSERT INTO schema_migrations (id) VALUES ($1)", [id]);
      await pool.query("COMMIT");
      applied.push(id);
    } catch (err) {
      await pool.query("ROLLBACK");
      throw err;
    }
  }
  return applied;
}

const invoked = process.argv[1] && /migrate\.(js|ts)$/.test(process.argv[1].replaceAll("\\", "/"));

if (invoked) {
  migrate()
    .then((ids) => {
      console.log(ids.length ? `applied ${ids.join(", ")}` : "migrations up to date");
      return closePool();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
