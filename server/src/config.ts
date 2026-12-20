export const DAYCARE_TYPES = [
  "Licensed Center",
  "Licensed Child-Care Home",
  "Registered Child-Care Home",
  "Listed Family Home",
] as const;

export const SODA_BASE = "https://data.texas.gov/resource";
export const DATASETS = {
  operations: "bc5r-88dy",
  activities: "m5q4-3y3d",
  nonCompliance: "tqgd-mf4x",
} as const;

export const HHSC_SEARCH = "https://childcare.hhs.texas.gov/Public/childcaresearch/";
export const HHSC_RECORD = "https://childcare.hhs.texas.gov/Public/InspectionAndComplianceHistory";

export const SITEMAP_CHUNK = 45_000;
export const EMAIL_DAILY_CAP = 100;
export const CONFIRM_DAILY_CAP = 30;
export const MCP_RATE_MAX = 60;
export const MCP_RATE_WINDOW_MS = 5 * 60 * 1000;
export const SUBSCRIBE_IP_MAX = 5;
export const SUBSCRIBE_IP_WINDOW_MS = 60 * 60 * 1000;
export const SUBSCRIBE_EMAIL_MAX_PER_DAY = 3;
export const PENDING_TTL_HOURS = 48;
export const SODA_PAGE_SIZE = 5_000;
export const SODA_DELAY_MS = 1_000;
export const SODA_TIMEOUT_MS = 60_000;
export const SODA_RETRIES = 3;
export const UPSERT_CHUNK = 200;
export const LOOKUP_CHUNK = 1_000;
export const LAST_SEEN_CHUNK = 500;
export const CRON_SCHEDULE = "0 11 * * *";
export const MARK_REMOVED_MIN_RATIO = 0.8;
export const REFRESH_LOCK = 592817404;

export function publicBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.PUBLIC_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
}

export function port(env: NodeJS.ProcessEnv = process.env): number {
  return Number(env.PORT || 3000);
}

export function sodaDelayMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.SODA_DELAY_MS);
  return Number.isFinite(n) && n >= 0 ? n : SODA_DELAY_MS;
}

export function alertsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.RESEND_API_KEY && env.ALERTS_FROM && env.TOKEN_SECRET);
}

export function assertAlertSecrets(env: NodeJS.ProcessEnv = process.env): void {
  if (env.RESEND_API_KEY && env.ALERTS_FROM && !env.TOKEN_SECRET) {
    throw new Error("TOKEN_SECRET is required when RESEND_API_KEY and ALERTS_FROM are set");
  }
}

export function hhscRecordUrl(operationId: string): string {
  return `${HHSC_RECORD}?operationId=${encodeURIComponent(operationId)}`;
}

export function sodaDatasetUrl(dataset: string): string {
  return `${SODA_BASE}/${dataset}.json`;
}

export function daycareTypeWhere(): string {
  const list = DAYCARE_TYPES.map((t) => `'${t.replace(/'/g, "''")}'`).join(",");
  return `operation_type in (${list})`;
}
