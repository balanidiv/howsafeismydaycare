import fs from "node:fs";
import path from "node:path";
import { getPool, closePool } from "./db.js";
import { migrationsDir } from "./paths.js";

const MIGRATE_LOCK = 592817403;

export async function migrate(): Promise<string[]> {
  const pool = getPool();
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATE_LOCK]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const dir = migrationsDir();
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      const already = await client.query("SELECT 1 FROM schema_migrations WHERE id = $1", [file]);
      if (already.rowCount) continue;
      const sql = fs.readFileSync(path.join(dir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (id) VALUES ($1)", [file]);
        await client.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
    return applied;
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATE_LOCK]);
    } catch {
      // lock is session-scoped; release() still drops it
    }
    client.release();
  }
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
