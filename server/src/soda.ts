import { sodaDatasetUrl } from "./config.js";

export type FetchLike = (
  url: string,
  init?: RequestInit
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export type SleepFn = (ms: number) => Promise<void>;

export type PaginateOptions = {
  dataset: string;
  fetchImpl?: FetchLike;
  delayMs?: number;
  appToken?: string;
  where?: string;
  order?: string;
  limit?: number;
  maxPages?: number;
  sleep?: SleepFn;
  userAgent?: string;
};

const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function sodaHeaders(appToken?: string, userAgent?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": userAgent || "howsafeismydaycare/0.1 (Texas HHSC snapshot; crawl-delay 1)",
  };
  if (appToken) headers["X-App-Token"] = appToken;
  return headers;
}

export function sodaPageUrl(opts: {
  dataset: string;
  limit: number;
  offset: number;
  where?: string;
  order?: string;
}): string {
  const url = new URL(sodaDatasetUrl(opts.dataset));
  url.searchParams.set("$limit", String(opts.limit));
  url.searchParams.set("$offset", String(opts.offset));
  if (opts.where) url.searchParams.set("$where", opts.where);
  if (opts.order) url.searchParams.set("$order", opts.order);
  return url.toString();
}

export async function paginateSoda(opts: PaginateOptions): Promise<Record<string, unknown>[]> {
  const fetchImpl = opts.fetchImpl || fetch;
  const delayMs = opts.delayMs ?? 1000;
  const sleep = opts.sleep || defaultSleep;
  const limit = opts.limit ?? 5000;
  const rows: Record<string, unknown>[] = [];
  let offset = 0;
  let page = 0;
  let first = true;

  while (true) {
    if (opts.maxPages != null && page >= opts.maxPages) break;
    if (!first && delayMs > 0) await sleep(delayMs);
    first = false;
    const url = sodaPageUrl({
      dataset: opts.dataset,
      limit,
      offset,
      where: opts.where,
      order: opts.order,
    });
    const res = await fetchImpl(url, { headers: sodaHeaders(opts.appToken, opts.userAgent) });
    if (!res.ok) {
      throw new Error(`SODA ${opts.dataset} returned ${res.status} at offset ${offset}`);
    }
    const body = await res.json();
    if (!Array.isArray(body)) {
      throw new Error(`SODA ${opts.dataset} returned a non-array payload`);
    }
    page += 1;
    for (const row of body) {
      if (row && typeof row === "object") rows.push(row as Record<string, unknown>);
    }
    if (body.length < limit) break;
    offset += limit;
  }
  return rows;
}

export function safeSodaId(id: string): string {
  return String(id || "").replace(/[^0-9A-Za-z-]/g, "");
}

export function inListWhere(column: string, ids: string[]): string {
  const clean = ids.map(safeSodaId).filter(Boolean);
  if (!clean.length) return "1=0";
  return `${column} in (${clean.map((id) => `'${id}'`).join(",")})`;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function paginateByIds(opts: {
  dataset: string;
  ids: string[];
  idColumn?: string;
  order: string;
  batchSize?: number;
  fetchImpl?: FetchLike;
  delayMs?: number;
  appToken?: string;
  sleep?: SleepFn;
  limit?: number;
}): Promise<Record<string, unknown>[]> {
  const ids = opts.ids.map(safeSodaId).filter(Boolean);
  if (!ids.length) return [];
  const batches = chunk(ids, opts.batchSize ?? 80);
  const all: Record<string, unknown>[] = [];
  const delayMs = opts.delayMs ?? 1000;
  const sleep = opts.sleep || ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let firstBatch = true;
  for (const batch of batches) {
    if (!firstBatch && delayMs) await sleep(delayMs);
    firstBatch = false;
    const page = await paginateSoda({
      dataset: opts.dataset,
      fetchImpl: opts.fetchImpl,
      delayMs: opts.delayMs,
      appToken: opts.appToken,
      sleep: opts.sleep,
      where: inListWhere(opts.idColumn || "operation_id", batch),
      order: opts.order,
      limit: opts.limit,
    });
    all.push(...page);
  }
  return all;
}
