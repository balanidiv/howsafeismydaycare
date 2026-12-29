import pg from "pg";

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const parsed = new URL(url);
  // pg parses connection-string options after Pool config, overriding ssl.
  for (const key of parsed.searchParams.keys()) {
    if (/^(ssl|host$|hostaddr$)/i.test(key) && key !== "sslmode") {
      throw new Error("Use the database hostname and PG_SSL_CA instead of URL overrides");
    }
  }
  parsed.searchParams.delete("sslmode");
  return parsed.toString();
}

export function sslForUrl(url: string, ca?: string) {
  const host = new URL(url).hostname.toLowerCase();
  if (["localhost", "127.0.0.1", "[::1]"].includes(host) && !ca) return false;
  return { rejectUnauthorized: true, ...(ca ? { ca: ca.replace(/\\n/g, "\n") } : {}) };
}

export function getPool(env: NodeJS.ProcessEnv = process.env): pg.Pool {
  if (pool) return pool;
  const url = databaseUrl(env);
  pool = new Pool({
    connectionString: url,
    ssl: sslForUrl(url, env.PG_SSL_CA),
    max: 8,
  });
  pool.on("error", (err) => {
    console.error("pg pool error", err);
  });
  return pool;
}

export async function withClient<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export async function resetPool(): Promise<void> {
  await closePool();
}
