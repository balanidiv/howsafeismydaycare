import pg from "pg";

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}

export function sslForUrl(url: string): boolean | { rejectUnauthorized: boolean } {
  if (/localhost|127\.0\.0\.1/i.test(url)) return false;
  return { rejectUnauthorized: false };
}

export function getPool(env: NodeJS.ProcessEnv = process.env): pg.Pool {
  if (pool) return pool;
  const url = databaseUrl(env);
  pool = new Pool({
    connectionString: url,
    ssl: sslForUrl(url),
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
